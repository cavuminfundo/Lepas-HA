"""Unit and coordinator tests for the vehicleMessages inbox subsystem."""

from __future__ import annotations

import asyncio
import json
import logging
import threading
import time
from datetime import UTC, datetime
from types import SimpleNamespace
from typing import Self
from unittest.mock import patch

import pytest
from homeassistant.helpers.storage import Store
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.lepas import coordinator as coord_mod
from custom_components.lepas.const import CONF_VIN, DOMAIN
from custom_components.lepas.coordinator import (
    THEFT_ALARM_ACTIVE_WINDOW_S,
    LepasCoordinator,
)
from custom_components.lepas.core import lepas_auth, wake
from custom_components.lepas.core.messages import (
    MAX_RESPONSE_BYTES,
    PATH_GET_UNREAD,
    PATH_PAGING_TOC,
    check_unread,
    classify_vehicle_message,
    fetch_vehicle_messages,
    normalize_send_time,
    parse_message_record,
    scrub_message_text,
)
from custom_components.lepas.diagnostics import async_get_config_entry_diagnostics
from custom_components.lepas.timers import (
    GRUPPO_POLL,
    THEFT_ALARM_EXPIRY,
    VEHICLE_MESSAGES,
)

SAMPLE_VIN = "LZZAAAAAA1B2C3D4E"
ALT_VIN = "WBA12345678901234"


class _FakeContent:
    def __init__(self, body: bytes) -> None:
        self._body = body

    async def read(self, n: int = -1) -> bytes:
        return self._body if n < 0 else self._body[:n]


class _FakeResponse:
    def __init__(self, status: int, body: bytes | dict | str) -> None:
        self.status = status
        if isinstance(body, dict):
            raw = json.dumps(body).encode("utf-8")
        elif isinstance(body, str):
            raw = body.encode("utf-8")
        else:
            raw = body
        self.content = _FakeContent(raw)

    async def __aenter__(self) -> Self:
        return self

    async def __aexit__(self, *_exc) -> None:
        return None


class _FakeSession:
    def __init__(self, responses: list[_FakeResponse]) -> None:
        self._responses = list(responses)
        self.calls: list[dict] = []

    def get(self, url: str, **kwargs) -> _FakeResponse:
        self.calls.append({"method": "GET", "url": url, **kwargs})
        return self._responses.pop(0)

    def post(self, url: str, **kwargs) -> _FakeResponse:
        self.calls.append({"method": "POST", "url": url, **kwargs})
        return self._responses.pop(0)


class _NestingGuardLock:
    """Thread-safe lock wrapper that fails if another guarded lock is already held."""

    def __init__(self, name: str, held_local: threading.local) -> None:
        self._name = name
        self._held_local = held_local
        self._lock = threading.Lock()

    def __enter__(self) -> Self:
        stack = getattr(self._held_local, "stack", None)
        if stack is None:
            stack = []
            self._held_local.stack = stack
        if stack:
            raise AssertionError(
                f"Forbidden lock nesting: acquiring {self._name} while holding {stack}"
            )
        self._lock.acquire()
        stack.append(self._name)
        return self

    def __exit__(self, *_exc) -> None:
        stack = self._held_local.stack
        stack.pop()
        self._lock.release()


def _make_ctx(
    bff: str = "https://eu-lepas.cheryinternational.com/api",
) -> SimpleNamespace:
    return SimpleNamespace(
        bff=bff,
        channel_id="6",
        country_id="1",
        tenant_code="3000011",
        language="it-IT",
        area_code="39",
    )


def _make_entry(hass, entry_id: str = "entry_msg_1") -> MockConfigEntry:
    entry = MockConfigEntry(
        domain=DOMAIN,
        version=2,
        entry_id=entry_id,
        data={CONF_VIN: SAMPLE_VIN},
    )
    entry.add_to_hass(hass)
    return entry


def _make_raw_record(
    msg_id: str,
    title: str,
    content: str,
    send_time: int,
    *,
    status: int = 0,
    sender_code: str = "TBOX",
    attribute_str: str | None = None,
) -> dict:
    rec = {
        "id": msg_id,
        "title": title,
        "content": content,
        "sendTime": send_time,
        "status": status,
        "senderCode": sender_code,
    }
    if attribute_str is not None:
        rec["attributeStr"] = attribute_str
    return rec


# ─────────────────────────── Core auth, scrub, parse, classify ───────────────────────────


def test_normalize_sig_url_message_prefix() -> None:
    assert (
        lepas_auth._normalize_sig_url(PATH_GET_UNREAD)
        == "/v1/message/inbox/inboxs/C/getUnread"
    )
    assert (
        lepas_auth._normalize_sig_url(PATH_PAGING_TOC)
        == "/v1/message/inbox/inboxs/C/pagingToC"
    )
    assert lepas_auth._normalize_sig_url("/auth/oauth2/token") == "/auth/oauth2/token"


def test_timers_outside_gruppo_poll() -> None:
    assert VEHICLE_MESSAGES not in GRUPPO_POLL
    assert THEFT_ALARM_EXPIRY not in GRUPPO_POLL


def test_scrub_message_text_and_normalize_send_time() -> None:
    raw = (
        f"&lt;b&gt;Allarme&lt;/b&gt;\x00\n\tper <i>auto</i> "
        f"{SAMPLE_VIN.lower()} / {ALT_VIN} "
        "SUPERCALIFRAGILIS"  # 17 uppercase letters, zero digits -> kept
    )
    cleaned = scrub_message_text(raw, vin=SAMPLE_VIN)
    assert "<" not in cleaned and ">" not in cleaned
    assert "\x00" not in cleaned and "\n" not in cleaned and "\t" not in cleaned
    assert SAMPLE_VIN.lower() not in cleaned.lower()
    assert ALT_VIN not in cleaned
    assert cleaned.count("**REDACTED**") == 2
    assert "SUPERCALIFRAGILIS" in cleaned

    assert normalize_send_time(1700000000) == 1700000000
    assert normalize_send_time(1700000000123) == 1700000000
    assert normalize_send_time("1700000000456") == 1700000000
    assert normalize_send_time(True) == 0
    assert normalize_send_time(-5) == 0
    assert normalize_send_time("bad") == 0
    assert normalize_send_time(float("nan")) == 0


def test_classify_vehicle_message_multilingual() -> None:
    assert (
        classify_vehicle_message("Allarme antifurto", "Intrusione rilevata")
        == "theft_alarm"
    )
    assert (
        classify_vehicle_message("Anti-theft alert", "Burglar detected")
        == "theft_alarm"
    )
    assert classify_vehicle_message("Diebstahlalarm", "") == "theft_alarm"
    assert classify_vehicle_message("Alarme intrusion", "") == "theft_alarm"
    assert classify_vehicle_message("Alerta de robo", "") == "theft_alarm"
    assert classify_vehicle_message("Robot delivery", "Parcel ready") == "other"

    assert (
        classify_vehicle_message("Riscaldamento batteria", "Avvio completato")
        == "battery_preheat"
    )
    assert classify_vehicle_message("Pacco batteria", "Stato ok") == "battery_preheat"
    assert (
        classify_vehicle_message("Battery preheat", "Warming up") == "battery_preheat"
    )
    assert classify_vehicle_message("Batterie vorwärmen", "Aktiv") == "battery_preheat"

    assert (
        classify_vehicle_message("Aria condizionata", "Attivata") == "scheduled_climate"
    )
    assert (
        classify_vehicle_message("Climatizzatore programmato", "")
        == "scheduled_climate"
    )
    assert classify_vehicle_message("Pre-conditioning", "A/C on") == "scheduled_climate"
    assert (
        classify_vehicle_message("Partenza programmata", "Clima pronto")
        == "scheduled_climate"
    )
    assert classify_vehicle_message("Aggiornamento", "Informazione generica") == "other"


def test_parse_message_record_sanitizes_and_drops_raw_attr() -> None:
    rec = _make_raw_record(
        "m-1",
        f"<b>Avviso {SAMPLE_VIN}</b>",
        "Testo principale|extra_metadata_segment",
        1700000000500,
        status=0,
        sender_code="SEC",
        attribute_str=json.dumps({"event": "theft alarm", "secret_vin": SAMPLE_VIN}),
    )
    parsed = parse_message_record(rec, vin=SAMPLE_VIN)
    assert parsed is not None
    assert parsed["id"] == "m-1"
    assert parsed["title"] == "Avviso **REDACTED**"
    assert parsed["content"] == "Testo principale"
    assert parsed["send_time"] == 1700000000
    assert parsed["timestamp"] == datetime.fromtimestamp(1700000000, tz=UTC).isoformat()
    assert parsed["category"] == "theft_alarm"
    assert parsed["unread"] is True
    assert parsed["sender_code"] == "SEC"
    assert "attributeStr" not in parsed
    assert "secret_vin" not in json.dumps(parsed)
    assert parse_message_record({"id": "", "title": "x"}) is None
    assert parse_message_record("invalid") is None  # type: ignore[arg-type]


# ─────────────────────────────── HTTP client behavior ────────────────────────────────────


@pytest.mark.asyncio
async def test_http_check_unread_and_fetch_headers_body_and_sorting(caplog) -> None:
    ctx = _make_ctx()
    session = _FakeSession(
        [
            _FakeResponse(
                200, {"ok": True, "code": "0", "data": {"vehicleMessage": True}}
            ),
            _FakeResponse(
                200,
                {
                    "ok": True,
                    "code": "0",
                    "data": {
                        "records": [
                            _make_raw_record(
                                "old",
                                "Titolo sensibile",
                                "Contenuto sensibile|tail",
                                1700000100,
                                status=1,
                            ),
                            _make_raw_record(
                                "new",
                                "Allarme antifurto",
                                f"Dettaglio {SAMPLE_VIN}|tail",
                                1700000200,
                                status=0,
                            ),
                        ]
                    },
                },
            ),
        ]
    )
    with caplog.at_level(logging.DEBUG, logger="custom_components.lepas.core.messages"):
        ok, has_unread = await check_unread(session, ctx, "tok-1")
        msgs = await fetch_vehicle_messages(
            session, ctx, "tok-1", page_no=1, page_size=10, vin=SAMPLE_VIN
        )

    assert (ok, has_unread) == (True, True)
    assert msgs is not None
    assert [m["id"] for m in msgs] == ["new", "old"]
    assert msgs[0]["unread"] is True
    assert msgs[1]["unread"] is False
    assert SAMPLE_VIN not in msgs[0]["content"]
    assert "tail" not in msgs[0]["content"]

    get_call, post_call = session.calls
    assert get_call["allow_redirects"] is False
    assert get_call["headers"]["Authorization"] == "Bearer tok-1"
    assert get_call["headers"]["url"] == "/v1/message/inbox/inboxs/C/getUnread"

    assert post_call["allow_redirects"] is False
    assert post_call["headers"]["Authorization"] == "Bearer tok-1"
    assert post_call["headers"]["url"] == "/v1/message/inbox/inboxs/C/pagingToC"
    assert post_call["json"] == {
        "messageTypeCode": "vehicleMessage",
        "isSetRead": False,
        "pageNo": 1,
        "pageSize": 10,
    }
    log_text = caplog.text
    assert "Titolo sensibile" not in log_text
    assert "Contenuto sensibile" not in log_text
    assert SAMPLE_VIN not in log_text


@pytest.mark.asyncio
async def test_http_auth_refresh_on_401_and_code_1_only() -> None:
    ctx = _make_ctx()
    refreshes = 0

    async def _refresh() -> str:
        nonlocal refreshes
        refreshes += 1
        return "tok-refreshed"

    # HTTP 401 -> 1 refresh -> retry succeeds
    sess_401 = _FakeSession(
        [
            _FakeResponse(401, {"ok": False, "msg": "unauthorized"}),
            _FakeResponse(200, {"ok": True, "code": "0", "data": True}),
        ]
    )
    assert await check_unread(sess_401, ctx, "tok-old", refresh_token_fn=_refresh) == (
        True,
        True,
    )
    assert refreshes == 1
    assert sess_401.calls[0]["headers"]["Authorization"] == "Bearer tok-old"
    assert sess_401.calls[1]["headers"]["Authorization"] == "Bearer tok-refreshed"

    # Business code=="1" with ok==False -> 1 refresh -> retry succeeds
    refreshes = 0
    sess_c1 = _FakeSession(
        [
            _FakeResponse(200, {"ok": False, "code": "1"}),
            _FakeResponse(200, {"ok": True, "code": "0", "data": {"records": []}}),
        ]
    )
    assert (
        await fetch_vehicle_messages(sess_c1, ctx, "tok-old", refresh_token_fn=_refresh)
        == []
    )
    assert refreshes == 1
    assert sess_c1.calls[1]["headers"]["Authorization"] == "Bearer tok-refreshed"

    # HTTP 403 (WAF) -> zero refresh
    refreshes = 0
    sess_403 = _FakeSession([_FakeResponse(403, {"ok": False, "code": "1"})])
    assert await check_unread(sess_403, ctx, "tok-old", refresh_token_fn=_refresh) == (
        False,
        False,
    )
    assert refreshes == 0

    # Redirect rejected
    sess_302 = _FakeSession([_FakeResponse(302, "")])
    assert await check_unread(sess_302, ctx, "tok-old", refresh_token_fn=_refresh) == (
        False,
        False,
    )
    assert sess_302.calls[0]["allow_redirects"] is False
    assert refreshes == 0

    # Response > 256 KB discarded
    oversize = b"{" + (b" " * (MAX_RESPONSE_BYTES + 10)) + b"}"
    sess_big = _FakeSession([_FakeResponse(200, oversize)])
    assert (
        await fetch_vehicle_messages(
            sess_big, ctx, "tok-old", refresh_token_fn=_refresh
        )
        is None
    )


# ─────────────────────── Coordinator lifecycle, alarm & locking ──────────────────────────


@pytest.mark.asyncio
async def test_cold_boot_seed_new_event_once_and_restart_rearm(hass) -> None:
    entry = _make_entry(hass, "entry_msg_seed")
    coord = LepasCoordinator(hass, entry)
    fired: list[dict] = []
    hass.bus.async_listen(
        "lepas_vehicle_message", lambda ev: fired.append(dict(ev.data))
    )

    now_s = int(time.time())
    first_records = [
        _make_raw_record(
            "id-old-alarm", "Allarme antifurto", "Vecchio allarme", now_s - 60
        )
    ]

    with (
        patch.object(wake, "_access_token", return_value="tok-1"),
        patch.object(
            coord_mod,
            "async_check_messages_unread",
            return_value=(True, True),
        ),
        patch.object(
            coord_mod,
            "async_fetch_vehicle_messages",
            return_value=[parse_message_record(r, SAMPLE_VIN) for r in first_records],
        ),
    ):
        await coord.async_start_vehicle_messages()
        await coord.async_cancel_messages_task()
        await hass.async_block_till_done()

    # Cold boot must seed silently: zero historical events, alarm inactive.
    assert coord._timers.is_armed(VEHICLE_MESSAGES)
    assert not coord._timers.is_armed(THEFT_ALARM_EXPIRY)
    snap = coord.messages_snapshot()
    assert snap["last_message"]["id"] == "id-old-alarm"
    assert snap["theft_alarm_active"] is False
    assert snap["has_unread"] is True
    assert fired == []

    # Subsequent poll with a new theft_alarm emits 1 event and arms expiry timer.
    live_alarm_ts = int(time.time()) - 10
    second_records = [
        _make_raw_record(
            "id-new-alarm", "Allarme antifurto", "Nuovo evento", live_alarm_ts
        ),
        _make_raw_record(
            "id-old-alarm", "Allarme antifurto", "Vecchio allarme", now_s - 60
        ),
    ]
    parsed_second = [parse_message_record(r, SAMPLE_VIN) for r in second_records]
    with (
        patch.object(wake, "_access_token", return_value="tok-1"),
        patch.object(
            coord_mod, "async_check_messages_unread", return_value=(True, True)
        ),
        patch.object(
            coord_mod, "async_fetch_vehicle_messages", return_value=parsed_second
        ),
    ):
        await coord._async_poll_vehicle_messages()
        await coord._async_poll_vehicle_messages()  # duplicate must not re-fire
        await hass.async_block_till_done()

    assert len(fired) == 1
    assert fired[0]["id"] == "id-new-alarm"
    assert fired[0]["category"] == "theft_alarm"
    snap2 = coord.messages_snapshot()
    assert snap2["theft_alarm_active"] is True
    assert snap2["theft_alarm_timestamp"] == parsed_second[0]["timestamp"]
    assert coord._timers.is_armed(THEFT_ALARM_EXPIRY)

    # Flush & restart a new coordinator from Store -> zero duplicate events, expiry re-armed.
    await coord.async_flush_messages()
    await hass.async_add_executor_job(coord.async_stop)

    coord2 = LepasCoordinator(hass, entry)
    with (
        patch.object(wake, "_access_token", return_value="tok-1"),
        patch.object(
            coord_mod, "async_check_messages_unread", return_value=(True, True)
        ),
        patch.object(
            coord_mod, "async_fetch_vehicle_messages", return_value=parsed_second
        ),
    ):
        await coord2.async_start_vehicle_messages()
        await coord2.async_cancel_messages_task()
        await hass.async_block_till_done()

    assert len(fired) == 1
    assert coord2._timers.is_armed(THEFT_ALARM_EXPIRY)
    assert coord2.messages_snapshot()["theft_alarm_active"] is True
    await hass.async_add_executor_job(coord2.async_stop)


@pytest.mark.asyncio
async def test_corrupt_store_falls_back_cleanly(hass) -> None:
    entry = _make_entry(hass, "entry_msg_corrupt")
    coord = LepasCoordinator(hass, entry)
    with (
        patch.object(Store, "async_load", side_effect=OSError("boom")),
        patch.object(wake, "_access_token", return_value="tok-1"),
        patch.object(
            coord_mod, "async_check_messages_unread", return_value=(False, False)
        ),
    ):
        await coord.async_start_vehicle_messages()
        await coord.async_cancel_messages_task()
        await hass.async_block_till_done()

    assert coord._messages_seeded is False
    assert coord._timers.is_armed(VEHICLE_MESSAGES)
    assert coord.messages_snapshot()["last_message"] is None
    await hass.async_add_executor_job(coord.async_stop)


@pytest.mark.asyncio
async def test_theft_alarm_auto_reset_transitions_stale_and_expiry(hass) -> None:
    entry = _make_entry(hass, "entry_msg_reset")
    coord = LepasCoordinator(hass, entry)
    alarm_ts = int(time.time()) - 20

    def _activate_alarm() -> None:
        coord._theft_alarm_send_time = alarm_ts
        coord._theft_alarm_active_until = float(alarm_ts + THEFT_ALARM_ACTIVE_WINDOW_S)
        coord._theft_alarm_timestamp = datetime.fromtimestamp(
            alarm_ts, tz=UTC
        ).isoformat()
        coord._arm_theft_alarm_expiry(coord._theft_alarm_active_until)

    # 1. prev is None -> ignored
    _activate_alarm()
    coord.data = {"fields": {}, "realtime": {}}
    coord._apply_update({"fields": {"doorLock": "1"}})
    assert coord.messages_snapshot()["theft_alarm_active"] is True

    # 2. Stale realtime frame (resultTime < alarm_send_time) -> ignored
    coord.data = {"fields": {"doorLock": "0"}, "realtime": {}}
    coord._apply_update(
        {"realtime": {"doorLock": "1", "resultTime": (alarm_ts - 5) * 1000}}
    )
    assert coord.messages_snapshot()["theft_alarm_active"] is True

    # 3. Strict doorLock 0 -> 1 via fresh frame resets alarm & cancels timer
    coord.data = {"fields": {}, "realtime": {"doorLock": "0"}}
    coord._apply_update(
        {"realtime": {"doorLock": "1", "resultTime": (alarm_ts + 5) * 1000}}
    )
    await hass.async_block_till_done()
    assert coord.messages_snapshot()["theft_alarm_active"] is False
    assert not coord._timers.is_armed(THEFT_ALARM_EXPIRY)

    # 4. Strict engineState 0 -> 1 resets alarm
    _activate_alarm()
    coord.data = {"fields": {"engineState": "0"}, "realtime": {}}
    coord._apply_update({"fields": {"engineState": "1"}})
    await hass.async_block_till_done()
    assert coord.messages_snapshot()["theft_alarm_active"] is False
    assert not coord._timers.is_armed(THEFT_ALARM_EXPIRY)

    # 5. Timer expiry clears alarm
    _activate_alarm()
    coord._theft_alarm_active_until = time.time() - 1.0
    await coord._theft_alarm_expiry_cb(None)
    assert coord._theft_alarm_active_until == 0.0
    assert coord.messages_snapshot()["theft_alarm_active"] is False
    await hass.async_add_executor_job(coord.async_stop)


@pytest.mark.asyncio
async def test_no_lock_nesting_between_state_and_messages_lock(hass) -> None:
    entry = _make_entry(hass, "entry_msg_locks")
    coord = LepasCoordinator(hass, entry)
    held = threading.local()
    coord._state_lock = _NestingGuardLock("_state_lock", held)  # type: ignore[assignment]
    coord._messages_lock = _NestingGuardLock("_messages_lock", held)  # type: ignore[assignment]

    now_s = int(time.time())
    rec = parse_message_record(
        _make_raw_record("id-lock-1", "Allarme antifurto", "Test", now_s - 5),
        SAMPLE_VIN,
    )
    coord._messages_seeded = True
    coord.data = {"fields": {"doorLock": "0"}, "realtime": {}}

    with (
        patch.object(wake, "_access_token", return_value="tok-1"),
        patch.object(
            coord_mod, "async_check_messages_unread", return_value=(True, True)
        ),
        patch.object(coord_mod, "async_fetch_vehicle_messages", return_value=[rec]),
    ):
        await coord._async_poll_vehicle_messages()
        assert coord.messages_snapshot()["theft_alarm_active"] is True
        coord._apply_update({"fields": {"doorLock": "1"}})
        await hass.async_block_till_done()
        assert coord.messages_snapshot()["theft_alarm_active"] is False

    await hass.async_add_executor_job(coord.async_stop)


@pytest.mark.asyncio
async def test_async_stop_thread_safe_cancels_inflight_task(hass) -> None:
    entry = _make_entry(hass, "entry_msg_stop")
    coord = LepasCoordinator(hass, entry)
    started = asyncio.Event()
    cancelled = asyncio.Event()

    async def _slow_poll() -> None:
        started.set()
        try:
            await asyncio.sleep(60)
        except asyncio.CancelledError:
            cancelled.set()
            raise

    with patch.object(coord, "_async_poll_vehicle_messages", side_effect=_slow_poll):
        coord._schedule_vehicle_messages_task()
        await asyncio.wait_for(started.wait(), timeout=2.0)
        await hass.async_add_executor_job(coord.async_stop)
        await asyncio.wait_for(cancelled.wait(), timeout=2.0)

    assert coord._timers.closing is True
    await coord.async_flush_messages()


@pytest.mark.asyncio
async def test_diagnostics_redacts_vehicle_messages(hass) -> None:
    entry = _make_entry(hass, "entry_msg_diag")
    coord = LepasCoordinator(hass, entry)
    hass.data.setdefault(DOMAIN, {})[entry.entry_id] = coord

    fake_snap = {
        "last_message": {
            "id": "m-9",
            "title": f"Alert {SAMPLE_VIN.lower()}",
            "content": f"Check {SAMPLE_VIN} user@example.com",
            "timestamp": "2026-12-21T19:00:00+00:00",
            "category": "theft_alarm",
            "unread": True,
            "vin": SAMPLE_VIN,
            "lat": 45.4642,
        },
        "recent_messages": [],
        "has_unread": True,
        "theft_alarm_active": True,
        "theft_alarm_timestamp": "2026-12-21T19:00:00+00:00",
        "last_sync": "2026-12-21T19:01:00+00:00",
    }
    with patch.object(coord, "messages_snapshot", return_value=fake_snap):
        diag = await async_get_config_entry_diagnostics(hass, entry)

    vm = diag["vehicle_messages"]
    dump = json.dumps(vm)
    assert SAMPLE_VIN not in dump
    assert SAMPLE_VIN.lower() not in dump.lower()
    assert "user@example.com" not in dump
    assert "45.4642" not in dump
    assert vm["last_message"]["vin"] == "**REDACTED**"
    assert vm["last_message"]["lat"] == "**REDACTED**"
    assert vm["theft_alarm_active"] is True
