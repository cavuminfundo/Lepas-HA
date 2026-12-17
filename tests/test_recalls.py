"""Unit tests for the async Lepas VIN recall client."""

from __future__ import annotations

import json
import logging
from typing import Any, Self

import aiohttp
import pytest

from custom_components.lepas.core.recalls import (
    MAX_RECALL_RESPONSE_BYTES,
    RECALL_CHECK_INTERVAL_S,
    RECALL_CHECK_JITTER_S,
    RECALL_ERROR_BACKOFF_STEPS_S,
    RECALL_ERROR_JITTER_S,
    RECALL_HTTP_TIMEOUT_S,
    RECALL_MANUAL_COOLDOWN_S,
    RECALL_PROVIDERS,
    RECALL_RATE_LIMIT_BACKOFF_S,
    RECALL_STARTUP_DELAY_S,
    RECALL_STARTUP_JITTER_S,
    RecallCheckResult,
    RecallProvider,
    RecallUpgrade,
    async_check_recalls,
    compute_recall_jitter_s,
    is_valid_vin,
)

SAMPLE_VIN = "LZZAAAAAA1B2C3D4E"


class _FakeStreamReader:
    def __init__(self, body: bytes) -> None:
        self._body = body

    async def read(self, n: int = -1) -> bytes:
        if n < 0:
            return self._body
        return self._body[:n]


class _FakeResponse:
    def __init__(
        self,
        status: int = 200,
        body: bytes = b"{}",
        *,
        fail_text: bool = False,
    ) -> None:
        self.status = status
        self.content = _FakeStreamReader(body)
        self._fail_text = fail_text

    async def text(self) -> str:
        if self._fail_text:
            raise AssertionError("resp.text() should not be read")
        return self.content._body.decode("utf-8", errors="replace")

    async def __aenter__(self) -> Self:
        return self

    async def __aexit__(self, *exc: object) -> bool:
        return False


class _FakeSession:
    def __init__(self, handler) -> None:
        self._handler = handler
        self.calls: list[dict[str, Any]] = []

    def post(self, url: str, **kwargs: Any) -> _FakeResponse:
        self.calls.append({"url": url, **kwargs})
        return self._handler(url, **kwargs)


def test_recall_constants_and_provider_config():
    assert RECALL_CHECK_INTERVAL_S == 86400
    assert RECALL_STARTUP_DELAY_S == 30
    assert RECALL_MANUAL_COOLDOWN_S == 300
    assert RECALL_RATE_LIMIT_BACKOFF_S == 21600
    assert RECALL_HTTP_TIMEOUT_S == 15
    assert MAX_RECALL_RESPONSE_BYTES == 65536
    it = RECALL_PROVIDERS["IT"]
    assert isinstance(it, RecallProvider)
    assert it.country == "IT"
    assert it.endpoint == "https://www.lepasautoitalia.com/wp-json/oj-vin/v1/check"
    assert it.portal_url == "https://www.lepasautoitalia.com/controlla-veicolo/"


def test_is_valid_vin_rejects_ioq_bad_lengths_and_non_strings():
    assert is_valid_vin(SAMPLE_VIN) is True
    assert is_valid_vin(f"  {SAMPLE_VIN.lower()}  ") is True
    assert is_valid_vin("LZZAAAAAA1B2C3D4") is False
    assert is_valid_vin("LZZAAAAAA1B2C3D4E9") is False
    assert is_valid_vin("LZZAAAAAI1B2C3D4E") is False
    assert is_valid_vin("LZZAAAAAAOB2C3D4E") is False
    assert is_valid_vin("LZZAAAAAAQB2C3D4E") is False
    assert is_valid_vin("LZZAAAAAA1B2C3D4!") is False
    assert is_valid_vin("") is False
    assert is_valid_vin(None) is False  # type: ignore[arg-type]


async def test_invalid_vin_skips_http_call():
    session = _FakeSession(lambda *_a, **_kw: pytest.fail("HTTP must not be called"))
    res = await async_check_recalls(
        session, "BAD_VIN_I", now_iso="2026-12-16T20:00:00+00:00"
    )
    assert isinstance(res, RecallCheckResult)
    assert res.status == "invalid_vin"
    assert res.error_code == "invalid_vin"
    assert res.count is None
    assert res.upgrades == ()
    assert res.checked_at == "2026-12-16T20:00:00+00:00"
    assert res.provider_country == "IT"
    assert session.calls == []


async def test_check_recalls_ok_zero_one_two_and_sanitization():
    # count=0 with missing upgrades
    s0 = _FakeSession(
        lambda *_a, **_kw: _FakeResponse(
            200,
            json.dumps({"success": True, "count": 0}).encode("utf-8"),
        )
    )
    r0 = await async_check_recalls(
        s0, f" {SAMPLE_VIN.lower()} ", now_iso="2026-12-16T20:00:00+00:00"
    )
    assert r0.status == "ok"
    assert r0.count == 0
    assert r0.duration is None
    assert r0.upgrades == ()
    assert r0.error_code is None
    assert s0.calls[0]["json"] == {"vin": SAMPLE_VIN}
    assert s0.calls[0]["allow_redirects"] is False
    assert s0.calls[0]["headers"] == {
        "Content-Type": "application/json",
        "Accept": "application/json",
    }
    assert s0.calls[0]["timeout"].total == RECALL_HTTP_TIMEOUT_S

    # count=1 with type_label / duration
    s1 = _FakeSession(
        lambda *_a, **_kw: _FakeResponse(
            200,
            json.dumps(
                {
                    "success": True,
                    "count": 1,
                    "duration": "45 min",
                    "upgrades": [{"title": "Aggiornamento BMS", "type": "Richiamo"}],
                }
            ).encode("utf-8"),
        )
    )
    r1 = await async_check_recalls(s1, SAMPLE_VIN)
    assert r1.status == "ok"
    assert r1.count == 1
    assert r1.duration == "45 min"
    assert r1.upgrades == (
        RecallUpgrade(title="Aggiornamento BMS", type_label="Richiamo"),
    )

    # count=2 with control chars, empty titles filtered, and max truncation
    raw_upgrades = [
        {"title": ""},
        {"title": "\x00\n\t"},
        "invalid_entry",
        {"title": "T" * 200, "type_label": "L" * 60},
    ] + [{"title": f"Campaign {i}", "type_label": "OTA\x07"} for i in range(25)]
    s2 = _FakeSession(
        lambda *_a, **_kw: _FakeResponse(
            200,
            json.dumps(
                {
                    "success": True,
                    "count": 2,
                    "duration": "D" * 100 + "\x1b[31m",
                    "upgrades": raw_upgrades,
                }
            ).encode("utf-8"),
        )
    )
    r2 = await async_check_recalls(s2, SAMPLE_VIN)
    assert r2.status == "ok"
    assert r2.count == 2
    assert r2.duration is not None and len(r2.duration) <= 80
    assert "\x1b" not in r2.duration
    assert len(r2.upgrades) == 20
    assert len(r2.upgrades[0].title) == 160
    assert len(r2.upgrades[0].type_label or "") == 40
    assert r2.upgrades[1].type_label == "OTA"


async def test_vin_echo_case_insensitive_scrubbed_and_never_logged(caplog):
    caplog.set_level(logging.DEBUG)
    mixed_vin = (
        SAMPLE_VIN[:5].lower() + SAMPLE_VIN[5:10].upper() + SAMPLE_VIN[10:].lower()
    )
    payload = {
        "success": True,
        "count": 1,
        "duration": f"30 min for {SAMPLE_VIN.lower()}",
        "upgrades": [
            {
                "title": f"Fix for {mixed_vin} battery",
                "type_label": f"VIN:{SAMPLE_VIN}",
            }
        ],
    }
    session = _FakeSession(
        lambda *_a, **_kw: _FakeResponse(
            200, json.dumps(payload).encode("utf-8"), fail_text=True
        )
    )
    res = await async_check_recalls(session, SAMPLE_VIN)
    assert res.status == "ok"
    assert res.duration == "30 min for [REDACTED]"
    assert res.upgrades[0].title == "Fix for [REDACTED] battery"
    assert res.upgrades[0].type_label == "VIN:[REDACTED]"

    serialized = repr(res)
    assert SAMPLE_VIN.lower() not in serialized.lower()
    assert SAMPLE_VIN.lower() not in caplog.text.lower()


async def test_redirects_disabled_http_307_and_oversize_response():
    s_redirect = _FakeSession(lambda *_a, **_kw: _FakeResponse(307, b"Redirecting"))
    r_redir = await async_check_recalls(s_redirect, SAMPLE_VIN)
    assert s_redirect.calls[0]["allow_redirects"] is False
    assert r_redir.status == "error"
    assert r_redir.error_code == "http_307"
    assert r_redir.count is None

    oversize_body = b"{" + (b"x" * MAX_RECALL_RESPONSE_BYTES) + b"}"
    s_large = _FakeSession(lambda *_a, **_kw: _FakeResponse(200, oversize_body))
    r_large = await async_check_recalls(s_large, SAMPLE_VIN)
    assert r_large.status == "error"
    assert r_large.error_code == "response_too_large"
    assert r_large.count is None

    # Exact 64KB valid payload succeeds
    prefix = b'{"success":true,"count":0,"duration":"'
    suffix = b'"}'
    pad = b"a" * (MAX_RECALL_RESPONSE_BYTES - len(prefix) - len(suffix))
    exact_body = prefix + pad + suffix
    assert len(exact_body) == MAX_RECALL_RESPONSE_BYTES
    s_exact = _FakeSession(lambda *_a, **_kw: _FakeResponse(200, exact_body))
    r_exact = await async_check_recalls(s_exact, SAMPLE_VIN)
    assert r_exact.status == "ok"
    assert r_exact.count == 0


async def test_rate_limit_http_errors_timeouts_and_invalid_payloads(caplog):
    caplog.set_level(logging.DEBUG)

    # HTTP 429
    s_429 = _FakeSession(lambda *_a, **_kw: _FakeResponse(429, b"Too Many Requests"))
    r_429 = await async_check_recalls(s_429, SAMPLE_VIN)
    assert r_429.status == "rate_limited"
    assert r_429.error_code == "rate_limited"

    # JSON code="rate_limited"
    s_code_rl = _FakeSession(
        lambda *_a, **_kw: _FakeResponse(
            200, b'{"success":false,"code":"rate_limited"}'
        )
    )
    r_code_rl = await async_check_recalls(s_code_rl, SAMPLE_VIN)
    assert r_code_rl.status == "rate_limited"
    assert r_code_rl.error_code == "rate_limited"

    # JSON code="invalid_vin"
    s_code_vin = _FakeSession(
        lambda *_a, **_kw: _FakeResponse(400, b'{"code":"invalid_vin"}')
    )
    r_code_vin = await async_check_recalls(s_code_vin, SAMPLE_VIN)
    assert r_code_vin.status == "invalid_vin"
    assert r_code_vin.error_code == "invalid_vin"

    # HTTP 502
    s_502 = _FakeSession(lambda *_a, **_kw: _FakeResponse(502, b"Bad Gateway"))
    r_502 = await async_check_recalls(s_502, SAMPLE_VIN)
    assert r_502.status == "error"
    assert r_502.error_code == "http_502"

    # Timeout and ClientError
    def _raise_timeout(*_a, **_kw):
        raise TimeoutError("timed out")

    r_timeout = await async_check_recalls(_FakeSession(_raise_timeout), SAMPLE_VIN)
    assert r_timeout.status == "error"
    assert r_timeout.error_code == "timeout"

    def _raise_client(*_a, **_kw):
        raise aiohttp.ClientConnectionError(f"failed for {SAMPLE_VIN}")

    r_net = await async_check_recalls(_FakeSession(_raise_client), SAMPLE_VIN)
    assert r_net.status == "error"
    assert r_net.error_code == "network"

    # Malformed JSON
    s_bad_json = _FakeSession(lambda *_a, **_kw: _FakeResponse(200, b"{bad json"))
    r_bad_json = await async_check_recalls(s_bad_json, SAMPLE_VIN)
    assert r_bad_json.status == "error"
    assert r_bad_json.error_code == "invalid_json"

    # Reject bool count, negative count, and non-True success
    for bad_payload in (
        {"success": False, "count": 0},
        {"success": "yes", "count": 0},
        {"success": True, "count": True},
        {"success": True, "count": False},
        {"success": True, "count": -1},
        {"success": True, "count": 1.5},
        {"success": True, "count": None},
        [1, 2, 3],
    ):
        s_bad = _FakeSession(
            lambda *_a, p=bad_payload, **_kw: _FakeResponse(
                200, json.dumps(p).encode("utf-8")
            )
        )
        r_bad = await async_check_recalls(s_bad, SAMPLE_VIN)
        assert r_bad.status == "error"
        assert r_bad.error_code == "invalid_payload"

    assert SAMPLE_VIN.lower() not in caplog.text.lower()


async def test_check_recalls_parses_camel_case_type_label_and_priority(caplog):
    caplog.set_level(logging.DEBUG)
    mixed_vin = (
        SAMPLE_VIN[:5].lower() + SAMPLE_VIN[5:10].upper() + SAMPLE_VIN[10:].lower()
    )
    payload = {
        "success": True,
        "count": 5,
        "upgrades": [
            {"title": "TSB - Aggiornamenti CIR", "typeLabel": "TSB"},
            {
                "title": "Precedence check",
                "typeLabel": "Camel",
                "type_label": "Snake",
                "type": "Legacy",
            },
            {
                "title": "Fallback from empty/control typeLabel to type_label",
                "typeLabel": "\x00\n  ",
                "type_label": "SnakeFallback",
                "type": "Legacy",
            },
            {
                "title": "Fallback to legacy type",
                "typeLabel": "   ",
                "type_label": "\x07",
                "type": "LegacyFallback",
            },
            {
                "title": "VIN in camelCase typeLabel",
                "typeLabel": f"TSB {mixed_vin}",
            },
        ],
    }
    session = _FakeSession(
        lambda *_a, **_kw: _FakeResponse(200, json.dumps(payload).encode("utf-8"))
    )
    res = await async_check_recalls(session, SAMPLE_VIN)
    assert res.status == "ok"
    assert res.upgrades == (
        RecallUpgrade(title="TSB - Aggiornamenti CIR", type_label="TSB"),
        RecallUpgrade(title="Precedence check", type_label="Camel"),
        RecallUpgrade(
            title="Fallback from empty/control typeLabel to type_label",
            type_label="SnakeFallback",
        ),
        RecallUpgrade(title="Fallback to legacy type", type_label="LegacyFallback"),
        RecallUpgrade(title="VIN in camelCase typeLabel", type_label="TSB [REDACTED]"),
    )
    assert SAMPLE_VIN.lower() not in repr(res).lower()
    assert SAMPLE_VIN.lower() not in caplog.text.lower()


def test_jitter_and_backoff_constants_and_helper():
    assert RECALL_CHECK_JITTER_S == 7200
    assert RECALL_STARTUP_JITTER_S == 270
    assert RECALL_ERROR_BACKOFF_STEPS_S == (3600, 10800, 21600)
    assert RECALL_ERROR_JITTER_S == 900

    assert compute_recall_jitter_s(0) == 0.0
    assert compute_recall_jitter_s(-5) == 0.0
    assert compute_recall_jitter_s(True) == 0.0
    assert compute_recall_jitter_s(False) == 0.0
    assert compute_recall_jitter_s(float("nan")) == 0.0
    assert compute_recall_jitter_s(float("inf")) == 0.0
    assert compute_recall_jitter_s(float("-inf")) == 0.0

    for _ in range(25):
        val = compute_recall_jitter_s(270)
        assert isinstance(val, float)
        assert 0.0 <= val <= 270.0
