"""Async client and sanitizer for Chery EU vehicle inbox messages (no HA imports)."""

from __future__ import annotations

import asyncio
import html
import json
import logging
import math
import re
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime
from typing import Any

import aiohttp

from . import lepas_auth

_LOGGER = logging.getLogger(__name__)

PATH_GET_UNREAD = "/message/v1/message/inbox/inboxs/C/getUnread"
PATH_PAGING_TOC = "/message/v1/message/inbox/inboxs/C/pagingToC"
MAX_RESPONSE_BYTES = 256 * 1024
HTTP_TIMEOUT_S = 15

_OK_CODES = frozenset({"", "None", "0", "200", "000000"})
_HTML_TAG_RE = re.compile(r"<[^>]+>")
_WS_CTRL_RE = re.compile(r"[\r\n\t]+")
_CTRL_RE = re.compile(r"[\x00-\x1f\x7f]+")
_VIN_RE = re.compile(r"\b[A-HJ-NPR-Z0-9]{17}\b", re.IGNORECASE)

_THEFT_KEYWORDS = (
    "antifurto",
    "anti-theft",
    "theft",
    "allarme",
    "alarme",
    "alarm",
    "intrusion",
    "burglar",
    "diebstahl",
)
_THEFT_ROBO_RE = re.compile(r"\brobo\b")
_AC_SHORT_RE = re.compile(r"\ba/?c\b")


def _redact_generic_vin(match: re.Match[str]) -> str:
    # Require both a letter and a digit so ordinary 17-letter words stay readable.
    val = match.group(0)
    if any(ch.isdigit() for ch in val) and any(ch.isalpha() for ch in val):
        return "**REDACTED**"
    return val


def scrub_message_text(text: str, vin: str = "") -> str:
    """Unescape HTML, strip tags/control characters, normalize whitespace, and redact VINs."""
    cleaned = html.unescape("" if text is None else str(text))
    cleaned = _HTML_TAG_RE.sub(" ", cleaned)
    cleaned = _WS_CTRL_RE.sub(" ", cleaned)
    cleaned = _CTRL_RE.sub("", cleaned)
    clean_vin = str(vin or "").strip()
    if clean_vin:
        cleaned = re.sub(
            re.escape(clean_vin), "**REDACTED**", cleaned, flags=re.IGNORECASE
        )
    cleaned = _VIN_RE.sub(_redact_generic_vin, cleaned)
    return " ".join(cleaned.split())


def normalize_send_time(raw: Any) -> int:
    """Normalize epoch seconds or milliseconds to non-negative integer seconds (0 on invalid)."""
    if raw is None or isinstance(raw, bool):
        return 0
    if isinstance(raw, int):
        val = float(raw)
    elif isinstance(raw, float):
        val = raw
    elif isinstance(raw, str):
        stripped = raw.strip()
        if not stripped:
            return 0
        try:
            val = float(stripped)
        except ValueError:
            return 0
    else:
        return 0
    if not math.isfinite(val) or val < 0:
        return 0
    if val > 10**11:
        val /= 1000.0
    return int(val)


def classify_vehicle_message(
    title: str,
    content: str,
    sender_code: str = "",
    attr: dict[str, Any] | None = None,
) -> str:
    """Classify a vehicle inbox message into a stable category."""
    parts = [str(title or ""), str(content or ""), str(sender_code or "")]
    if isinstance(attr, dict):
        parts.extend(str(v) for v in attr.values() if isinstance(v, str))
    hay = " ".join(parts).lower()

    if any(kw in hay for kw in _THEFT_KEYWORDS) or _THEFT_ROBO_RE.search(hay):
        return "theft_alarm"
    if (
        ("riscaldamento" in hay and "batteri" in hay)
        or "pacco batteria" in hay
        or ("battery" in hay and any(w in hay for w in ("heat", "preheat", "warm")))
        or ("batterie" in hay and any(w in hay for w in ("heiz", "vorwärm")))
    ):
        return "battery_preheat"
    if (
        any(
            kw in hay
            for kw in (
                "aria condizionata",
                "climatizz",
                "clima",
                "air conditioning",
                "climate",
                "pre-conditioning",
                "preconditioning",
            )
        )
        or bool(_AC_SHORT_RE.search(hay))
        or (
            "partenza programmata" in hay
            and ("aria" in hay or "clima" in hay or bool(_AC_SHORT_RE.search(hay)))
        )
    ):
        return "scheduled_climate"
    return "other"


def parse_message_record(raw: dict[str, Any], vin: str = "") -> dict[str, Any] | None:
    """Validate, sanitize, and classify a single pagingToC record."""
    if not isinstance(raw, dict):
        return None
    raw_id = raw.get("id")
    if not isinstance(raw_id, str) or not raw_id.strip():
        return None
    msg_id = raw_id.strip()

    raw_content = "" if raw.get("content") is None else str(raw.get("content"))
    # Official app dealContent keeps only the lead segment before '|'.
    if "|" in raw_content:
        raw_content = raw_content.split("|", 1)[0]

    title = scrub_message_text(
        "" if raw.get("title") is None else str(raw.get("title")), vin=vin
    )
    content = scrub_message_text(raw_content, vin=vin)
    send_time = normalize_send_time(raw.get("sendTime"))
    timestamp = ""
    if send_time > 0:
        try:
            timestamp = datetime.fromtimestamp(send_time, tz=UTC).isoformat()
        except (OSError, OverflowError, ValueError):
            timestamp = ""

    sender_code = str(raw.get("senderCode") or "").strip()
    attr: dict[str, Any] | None = None
    raw_attr = raw.get("attributeStr")
    if isinstance(raw_attr, str) and raw_attr.strip():
        try:
            loaded = json.loads(raw_attr)
            if isinstance(loaded, dict):
                attr = loaded
        except ValueError:
            attr = None

    return {
        "id": msg_id,
        "title": title,
        "content": content,
        "timestamp": timestamp,
        "send_time": send_time,
        "category": classify_vehicle_message(
            title, content, sender_code=sender_code, attr=attr
        ),
        "unread": raw.get("status") != 1,
        "sender_code": sender_code,
    }


def _extract_has_unread(data: Any) -> bool:
    if isinstance(data, bool):
        return data
    if isinstance(data, (int, float)):
        return math.isfinite(data) and data > 0
    if isinstance(data, str):
        norm = data.strip().lower()
        if norm in ("true", "yes"):
            return True
        try:
            val = float(norm)
            return math.isfinite(val) and val > 0
        except ValueError:
            return False
    if isinstance(data, dict):
        for key in ("vehicleMessage", "hasUnread", "unread", "count", "total"):
            if key in data:
                return _extract_has_unread(data[key])
        return any(_extract_has_unread(v) for v in data.values())
    return False


async def _request_json(
    session: aiohttp.ClientSession,
    method: str,
    url: str,
    build_headers: Callable[[str], dict[str, str]],
    token: str,
    *,
    json_body: dict[str, Any] | None = None,
    refresh_token_fn: Callable[[], Awaitable[str | None]] | None = None,
) -> tuple[int, dict[str, Any]] | None:
    current_token = token
    timeout = aiohttp.ClientTimeout(total=HTTP_TIMEOUT_S)
    req_fn = session.get if method == "GET" else session.post

    for attempt in range(2):
        headers = build_headers(current_token)
        kwargs: dict[str, Any] = {
            "headers": headers,
            "timeout": timeout,
            "allow_redirects": False,
        }
        if json_body is not None:
            kwargs["json"] = json_body

        try:
            async with req_fn(url, **kwargs) as resp:
                status = resp.status
                raw = await resp.content.read(MAX_RESPONSE_BYTES + 1)
        except asyncio.CancelledError:
            raise
        except (
            aiohttp.ServerTimeoutError,
            TimeoutError,
            aiohttp.ClientError,
            OSError,
        ) as err:
            _LOGGER.warning("Lepas messages request failed (%s)", type(err).__name__)
            return None

        if len(raw) > MAX_RESPONSE_BYTES:
            _LOGGER.warning(
                "Lepas messages response exceeded byte cap (http=%s)", status
            )
            return None

        payload: dict[str, Any] | None = None
        try:
            parsed = json.loads(raw.decode("utf-8", errors="replace"))
            if isinstance(parsed, dict):
                payload = parsed
        except ValueError:
            payload = None

        # Never refresh on HTTP 403 (gateway/WAF block, not an expired OAuth token).
        auth_expired = status == 401 or (
            status == 200
            and payload is not None
            and payload.get("ok") is False
            and str(payload.get("code")) == "1"
        )
        if auth_expired and attempt == 0 and refresh_token_fn is not None:
            new_token = await refresh_token_fn()
            if new_token:
                current_token = new_token
                continue

        if not (200 <= status < 300) or payload is None:
            code = payload.get("code") if payload is not None else None
            _LOGGER.debug(
                "Lepas messages non-ok response (http=%s code=%s)", status, code
            )
            return None

        if payload.get("ok") is False:
            _LOGGER.debug(
                "Lepas messages api error (http=%s code=%s)",
                status,
                payload.get("code"),
            )
            return None

        code = str(
            payload.get("code") if payload.get("code") is not None else ""
        ).strip()
        if code not in _OK_CODES:
            _LOGGER.debug(
                "Lepas messages unexpected code (http=%s code=%s)", status, code
            )
            return None

        return status, payload

    return None


async def check_unread(
    session: aiohttp.ClientSession,
    ctx: Any,
    access_token: str,
    *,
    refresh_token_fn: Callable[[], Awaitable[str | None]] | None = None,
) -> tuple[bool, bool]:
    """Query inbox unread state without marking anything read."""
    if not access_token:
        return False, False
    url = f"{str(ctx.bff).rstrip('/')}{PATH_GET_UNREAD}"
    res = await _request_json(
        session,
        "GET",
        url,
        lambda tok: lepas_auth.headers_get(
            PATH_GET_UNREAD,
            None,
            extra={"Authorization": f"Bearer {tok}"},
            ctx=ctx,
        ),
        access_token,
        refresh_token_fn=refresh_token_fn,
    )
    if res is None:
        return False, False
    _status, payload = res
    return True, _extract_has_unread(payload.get("data"))


async def fetch_vehicle_messages(
    session: aiohttp.ClientSession,
    ctx: Any,
    access_token: str,
    *,
    page_no: int = 1,
    page_size: int = 10,
    vin: str = "",
    refresh_token_fn: Callable[[], Awaitable[str | None]] | None = None,
) -> list[dict[str, Any]] | None:
    """Fetch and sanitize vehicle inbox messages without setting read status."""
    if not access_token:
        return None
    url = f"{str(ctx.bff).rstrip('/')}{PATH_PAGING_TOC}"
    body = {
        "messageTypeCode": "vehicleMessage",
        "isSetRead": False,
        "pageNo": page_no,
        "pageSize": page_size,
    }
    res = await _request_json(
        session,
        "POST",
        url,
        lambda tok: lepas_auth.headers_post(
            PATH_PAGING_TOC,
            extra={
                "Content-Type": "application/json; charset=UTF-8",
                "Authorization": f"Bearer {tok}",
            },
            ctx=ctx,
        ),
        access_token,
        json_body=body,
        refresh_token_fn=refresh_token_fn,
    )
    if res is None:
        return None
    status, payload = res
    data = payload.get("data")
    records = data.get("records") if isinstance(data, dict) else None
    if not isinstance(records, list):
        _LOGGER.debug("Lepas messages missing records list (http=%s)", status)
        return None

    messages: list[dict[str, Any]] = []
    for raw_rec in records:
        parsed = parse_message_record(raw_rec, vin=vin)
        if parsed is not None:
            messages.append(parsed)
    messages.sort(key=lambda msg: msg["send_time"], reverse=True)
    _LOGGER.debug("Lepas messages fetched (http=%s count=%d)", status, len(messages))
    return messages
