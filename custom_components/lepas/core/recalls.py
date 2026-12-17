"""Async VIN recall lookup client for official dealer portals (no vehicle wake)."""

from __future__ import annotations

import asyncio
import json
import logging
import math
import random
import re
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Literal

import aiohttp

_LOGGER = logging.getLogger(__name__)

RECALL_CHECK_INTERVAL_S = 86400
RECALL_CHECK_JITTER_S = 7200
RECALL_STARTUP_DELAY_S = 30
RECALL_STARTUP_JITTER_S = 270
RECALL_MANUAL_COOLDOWN_S = 300
RECALL_RATE_LIMIT_BACKOFF_S = 21600
RECALL_ERROR_BACKOFF_STEPS_S = (3600, 10800, 21600)
RECALL_ERROR_JITTER_S = 900
RECALL_HTTP_TIMEOUT_S = 15
MAX_RECALL_RESPONSE_BYTES = 65536

_MAX_DURATION_LEN = 80
_MAX_UPGRADES = 20
_MAX_UPGRADE_TITLE_LEN = 160
_MAX_UPGRADE_TYPE_LEN = 40

VIN_RE = re.compile(r"^[A-HJ-NPR-Z0-9]{17}$")
_CTRL_CHARS_RE = re.compile(r"[\x00-\x1f\x7f]+")


@dataclass(frozen=True)
class RecallProvider:
    """Country-specific official VIN recall lookup endpoint."""

    country: str
    endpoint: str
    portal_url: str


RECALL_PROVIDERS: dict[str, RecallProvider] = {
    "IT": RecallProvider(
        country="IT",
        endpoint="https://www.lepasautoitalia.com/wp-json/oj-vin/v1/check",
        portal_url="https://www.lepasautoitalia.com/controlla-veicolo/",
    ),
}


@dataclass(frozen=True)
class RecallUpgrade:
    """Single recall or workshop campaign item."""

    title: str
    type_label: str | None = None


@dataclass(frozen=True)
class RecallCheckResult:
    """Normalized outcome of one VIN recall check."""

    status: Literal["ok", "invalid_vin", "rate_limited", "error"]
    count: int | None
    duration: str | None
    upgrades: tuple[RecallUpgrade, ...]
    checked_at: str
    error_code: str | None
    provider_country: str
    portal_url: str


def is_valid_vin(vin: str) -> bool:
    """Return True if ``vin`` is a valid 17-char ISO 3779 VIN (excluding I, O, Q)."""
    if not isinstance(vin, str):
        return False
    return bool(VIN_RE.fullmatch(vin.strip().upper()))


def compute_recall_jitter_s(max_jitter_s: float) -> float:
    """Return uniform random jitter in [0.0, max_jitter_s] seconds."""
    if (
        isinstance(max_jitter_s, bool)
        or not math.isfinite(max_jitter_s)
        or max_jitter_s <= 0
    ):
        return 0.0
    return random.uniform(0.0, float(max_jitter_s))


def _sanitize_text(
    value: object,
    max_len: int,
    vin_pattern: re.Pattern[str] | None = None,
) -> str | None:
    if not isinstance(value, str):
        return None
    text = _CTRL_CHARS_RE.sub("", value)
    if vin_pattern is not None:
        text = vin_pattern.sub("[REDACTED]", text)
    text = text.strip()[:max_len].strip()
    return text or None


def _parse_non_negative_int(value: object) -> int | None:
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, int):
        parsed = value
    elif isinstance(value, float):
        if not math.isfinite(value) or not value.is_integer():
            return None
        parsed = int(value)
    elif isinstance(value, str):
        stripped = value.strip()
        if not re.fullmatch(r"\d+", stripped):
            return None
        parsed = int(stripped)
    else:
        return None
    return parsed if parsed >= 0 else None


def _error_result(
    status: Literal["invalid_vin", "rate_limited", "error"],
    error_code: str,
    checked_at: str,
    provider: RecallProvider,
) -> RecallCheckResult:
    return RecallCheckResult(
        status=status,
        count=None,
        duration=None,
        upgrades=(),
        checked_at=checked_at,
        error_code=error_code,
        provider_country=provider.country,
        portal_url=provider.portal_url,
    )


async def async_check_recalls(
    session: aiohttp.ClientSession,
    vin: str,
    provider: RecallProvider | None = None,
    *,
    now_iso: str | None = None,
) -> RecallCheckResult:
    """Query the official recall endpoint without redirects, logging, or VIN leaks."""
    prov = provider if provider is not None else RECALL_PROVIDERS["IT"]
    checked_at = now_iso if now_iso is not None else datetime.now(UTC).isoformat()
    clean_vin = vin.strip().upper() if isinstance(vin, str) else ""
    if not is_valid_vin(clean_vin):
        return _error_result("invalid_vin", "invalid_vin", checked_at, prov)

    vin_pattern = re.compile(re.escape(clean_vin), re.IGNORECASE)
    timeout = aiohttp.ClientTimeout(total=RECALL_HTTP_TIMEOUT_S)
    headers = {
        "Content-Type": "application/json",
        "Accept": "application/json",
    }

    try:
        # allow_redirects=False prevents forwarding the VIN POST to unexpected targets on 307/308.
        async with session.post(
            prov.endpoint,
            json={"vin": clean_vin},
            headers=headers,
            timeout=timeout,
            allow_redirects=False,
        ) as resp:
            status_code = resp.status
            if status_code == 429:
                return _error_result("rate_limited", "rate_limited", checked_at, prov)
            raw = await resp.content.read(MAX_RECALL_RESPONSE_BYTES + 1)
    except asyncio.CancelledError:
        raise
    except (
        aiohttp.ServerTimeoutError,
        TimeoutError,
        aiohttp.ClientError,
        OSError,
    ) as err:
        err_code = (
            "timeout"
            if isinstance(err, (aiohttp.ServerTimeoutError, TimeoutError))
            else "network"
        )
        _LOGGER.warning("Lepas recall check request failed (%s)", type(err).__name__)
        return _error_result("error", err_code, checked_at, prov)

    if len(raw) > MAX_RECALL_RESPONSE_BYTES:
        return _error_result("error", "response_too_large", checked_at, prov)

    parsed: object = None
    json_ok = False
    try:
        parsed = json.loads(raw.decode("utf-8", errors="replace"))
        json_ok = True
    except ValueError:
        parsed = None

    if isinstance(parsed, dict):
        api_code = parsed.get("code")
        if api_code == "rate_limited":
            return _error_result("rate_limited", "rate_limited", checked_at, prov)
        if api_code == "invalid_vin":
            return _error_result("invalid_vin", "invalid_vin", checked_at, prov)

    if not (200 <= status_code < 300):
        return _error_result("error", f"http_{status_code}", checked_at, prov)
    if not json_ok:
        return _error_result("error", "invalid_json", checked_at, prov)
    if not isinstance(parsed, dict) or parsed.get("success") is not True:
        return _error_result("error", "invalid_payload", checked_at, prov)

    count = _parse_non_negative_int(parsed.get("count", 0))
    if count is None:
        return _error_result("error", "invalid_payload", checked_at, prov)

    duration = _sanitize_text(parsed.get("duration"), _MAX_DURATION_LEN, vin_pattern)
    upgrades: list[RecallUpgrade] = []
    raw_upgrades = parsed.get("upgrades")
    if isinstance(raw_upgrades, list):
        for item in raw_upgrades:
            if not isinstance(item, dict):
                continue
            title = _sanitize_text(
                item.get("title"), _MAX_UPGRADE_TITLE_LEN, vin_pattern
            )
            if not title:
                continue
            type_label = (
                _sanitize_text(
                    item.get("typeLabel"), _MAX_UPGRADE_TYPE_LEN, vin_pattern
                )
                or _sanitize_text(
                    item.get("type_label"), _MAX_UPGRADE_TYPE_LEN, vin_pattern
                )
                or _sanitize_text(item.get("type"), _MAX_UPGRADE_TYPE_LEN, vin_pattern)
            )
            upgrades.append(RecallUpgrade(title=title, type_label=type_label))
            if len(upgrades) >= _MAX_UPGRADES:
                break

    return RecallCheckResult(
        status="ok",
        count=count,
        duration=duration,
        upgrades=tuple(upgrades),
        checked_at=checked_at,
        error_code=None,
        provider_country=prov.country,
        portal_url=prov.portal_url,
    )
