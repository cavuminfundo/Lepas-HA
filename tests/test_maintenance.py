"""Unit and coordinator integration tests for vehicle maintenance and recall tracking."""

from __future__ import annotations

import asyncio
import json
import logging
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from unittest.mock import patch

import pytest
import yaml
from homeassistant.const import EntityCategory, UnitOfLength, UnitOfTime
from homeassistant.exceptions import HomeAssistantError, ServiceValidationError
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.lepas import SERVICE_UPDATE_MAINTENANCE
from custom_components.lepas import coordinator as coord_mod
from custom_components.lepas.const import (
    CONF_AREA_CODE,
    CONF_LANGUAGE,
    CONF_PRESET,
    CONF_VIN,
    DOMAIN,
    PRESET_CHERY_EU,
    PRESET_LEPAS_EU,
    PRESETS,
)
from custom_components.lepas.coordinator import LepasCoordinator
from custom_components.lepas.core.recalls import (
    RECALL_CHECK_INTERVAL_S,
    RECALL_CHECK_JITTER_S,
    RECALL_ERROR_BACKOFF_STEPS_S,
    RECALL_ERROR_JITTER_S,
    RECALL_PROVIDERS,
    RECALL_RATE_LIMIT_BACKOFF_S,
    RECALL_STARTUP_DELAY_S,
    RECALL_STARTUP_JITTER_S,
    RecallCheckResult,
    RecallUpgrade,
    compute_recall_jitter_s,
)
from custom_components.lepas.maintenance import (
    DEFAULT_INTERVAL_KM,
    DEFAULT_INTERVAL_MONTHS,
    DEFAULT_WARN_DAYS,
    DEFAULT_WARN_KM,
    MAX_LAST_SERVICE_KM,
    MaintenanceSnapshot,
    MaintenanceTracker,
    RecallSnapshot,
    add_months,
)
from custom_components.lepas.timers import GRUPPO_POLL, POLL, RECALL_CHECK

SAMPLE_VIN = "LZZAAAAAA1B2C3D4E"


def _make_entry(
    hass, data: dict | None = None, entry_id: str = "entry_maint_1"
) -> MockConfigEntry:
    entry = MockConfigEntry(
        domain=DOMAIN,
        version=2,
        entry_id=entry_id,
        data={CONF_VIN: SAMPLE_VIN, **(data or {})},
    )
    entry.add_to_hass(hass)
    return entry


# ───────────────────────────── Step 1: Pure MaintenanceTracker ─────────────────────────────


def test_new_car_defaults_and_evaluation():
    tracker = MaintenanceTracker()
    today = date(2026, 12, 16)

    # No odometer, no service date -> unknown without false alarms
    snap_empty = tracker.evaluate(None, today)
    assert isinstance(snap_empty, MaintenanceSnapshot)
    assert snap_empty.next_service_km == DEFAULT_INTERVAL_KM
    assert snap_empty.km_remaining is None
    assert snap_empty.days_remaining is None
    assert snap_empty.km_progress_pct is None
    assert snap_empty.days_progress_pct is None
    assert snap_empty.status == "unknown"
    assert snap_empty.is_due is False
    assert snap_empty.due_reason is None

    # Invalid odometers (0, negative, bool, NaN)
    for bad_odo in (0, 0.0, -100, True, False, float("nan"), float("inf")):
        snap_bad = tracker.evaluate(bad_odo, today)  # type: ignore[arg-type]
        assert snap_bad.km_remaining is None
        assert snap_bad.status == "unknown"

    # New car at 5000 km with no service date
    snap_ok = tracker.evaluate(5000.0, today)
    assert snap_ok.next_service_km == 15000
    assert snap_ok.km_remaining == 10000
    assert snap_ok.km_progress_pct == pytest.approx(33.3)
    assert snap_ok.days_remaining is None
    assert snap_ok.status == "ok"
    assert snap_ok.is_due is False
    assert snap_ok.due_reason is None


def test_due_soon_overdue_and_due_reason_matrix():
    tracker = MaintenanceTracker()
    tracker.update(
        last_service_km=10000.0,
        last_service_date="2026-01-15",
        interval_km=15000,
        interval_months=12,
        warn_km=1000,
        warn_days=30,
    )
    # Next service: 25000 km / 2027-01-15

    # Only km due_soon (remaining 800)
    s_km_soon = tracker.evaluate(24200.0, date(2026, 10, 1))
    assert s_km_soon.km_remaining == 800
    assert s_km_soon.status == "due_soon"
    assert s_km_soon.is_due is True
    assert s_km_soon.due_reason == "km"

    # Only date due_soon (remaining 15 days)
    s_dt_soon = tracker.evaluate(15000.0, date(2026, 12, 31))
    assert s_dt_soon.days_remaining == 15
    assert s_dt_soon.status == "due_soon"
    assert s_dt_soon.is_due is True
    assert s_dt_soon.due_reason == "date"

    # Both due_soon
    s_both_soon = tracker.evaluate(24500.0, date(2026, 12, 20))
    assert s_both_soon.status == "due_soon"
    assert s_both_soon.is_due is True
    assert s_both_soon.due_reason == "both"

    # Overdue by km only (exact boundary 0 and negative)
    s_km_zero = tracker.evaluate(25000.0, date(2026, 10, 1))
    assert s_km_zero.km_remaining == 0
    assert s_km_zero.status == "overdue"
    assert s_km_zero.due_reason == "km"

    # Overdue by date only (negative days)
    s_dt_over = tracker.evaluate(18000.0, date(2027, 1, 20))
    assert s_dt_over.days_remaining == -5
    assert s_dt_over.status == "overdue"
    assert s_dt_over.due_reason == "date"
    assert s_dt_over.days_progress_pct == 100.0

    # Mixed: km overdue, date due_soon -> status="overdue", due_reason="both"
    s_mixed = tracker.evaluate(25300.0, date(2026, 12, 25))
    assert s_mixed.status == "overdue"
    assert s_mixed.is_due is True
    assert s_mixed.due_reason == "both"

    # Both overdue
    s_both_over = tracker.evaluate(25500.0, date(2027, 2, 1))
    assert s_both_over.status == "overdue"
    assert s_both_over.due_reason == "both"

    # No false temporal alarm when last_service_date is None
    tracker.update(last_service_date=None)
    s_no_date = tracker.evaluate(24500.0, date(2028, 1, 1))
    assert s_no_date.days_remaining is None
    assert s_no_date.status == "due_soon"
    assert s_no_date.due_reason == "km"


def test_add_months_end_of_month_and_leap_year():
    assert add_months(date(2025, 1, 31), 1) == date(2025, 2, 28)
    assert add_months(date(2024, 1, 31), 1) == date(2024, 2, 29)
    assert add_months(date(2024, 2, 29), 12) == date(2025, 2, 28)
    assert add_months(date(2024, 2, 29), 48) == date(2028, 2, 29)
    assert add_months(date(2025, 3, 31), 1) == date(2025, 4, 30)
    assert add_months(date(2025, 11, 30), 2) == date(2026, 1, 30)


def test_record_service_and_update_validation_atomic_and_rejects_bool():
    tracker = MaintenanceTracker()
    tracker.record_service(12345.64, date(2026, 12, 16))
    snap = tracker.evaluate(12345.64, date(2026, 12, 16))
    assert snap.last_service_km == 12345.6
    assert snap.last_service_date == "2026-12-16"

    for invalid_odo in (0, -1, True, False, float("nan"), float("inf")):
        with pytest.raises(ValueError):
            tracker.record_service(invalid_odo, date(2026, 12, 16))  # type: ignore[arg-type]

    # Reject bool on all numeric update fields atomically
    for field in (
        "last_service_km",
        "interval_km",
        "interval_months",
        "warn_km",
        "warn_days",
    ):
        with pytest.raises(ValueError):
            tracker.update(**{field: True})
        with pytest.raises(ValueError):
            tracker.update(**{field: False})

    # Reject out of range
    for bad_kwargs in (
        {"last_service_km": -0.1},
        {"last_service_km": MAX_LAST_SERVICE_KM + 1},
        {"interval_km": 999},
        {"interval_km": 100001},
        {"interval_km": 15000.5},
        {"interval_months": 0},
        {"interval_months": 61},
        {"warn_km": -1},
        {"warn_km": 10001},
        {"warn_days": -1},
        {"warn_days": 181},
        {"last_service_date": "20261216"},
        {"last_service_date": "2026-02-30"},
        {"last_service_date": 20261216},
    ):
        with pytest.raises(ValueError):
            tracker.update(**bad_kwargs)  # type: ignore[arg-type]

    # Cross-field constraints (warn_km < interval_km, warn_days < interval_months * 31)
    with pytest.raises(ValueError):
        tracker.update(interval_km=5000, warn_km=5000)
    with pytest.raises(ValueError):
        tracker.update(interval_months=2, warn_days=62)

    # Existing state must remain untouched after all rejected updates
    after_fail = tracker.evaluate(12345.6, date(2026, 12, 16))
    assert after_fail.last_service_km == 12345.6
    assert after_fail.last_service_date == "2026-12-16"
    assert after_fail.interval_km == DEFAULT_INTERVAL_KM
    assert after_fail.interval_months == DEFAULT_INTERVAL_MONTHS

    # Clearing last_service_date with "" and None
    tracker.update(last_service_date="")
    assert tracker.evaluate(12345.6, date(2026, 12, 16)).last_service_date is None
    tracker.update(last_service_date="2026-10-01")
    assert (
        tracker.evaluate(12345.6, date(2026, 12, 16)).last_service_date == "2026-10-01"
    )
    tracker.update(last_service_date=None)
    assert tracker.evaluate(12345.6, date(2026, 12, 16)).last_service_date is None


def test_load_dict_resilience_portal_url_https_and_recall_preservation():
    corrupt = {
        "version": 99,
        "last_service_km": True,
        "last_service_date": "not-a-date",
        "interval_km": False,
        "interval_months": 18,
        "warn_km": 999999,
        "warn_days": True,
        "recall_enabled": "yes",
        "recall_cache": {
            "count": True,
            "duration": "30 min\x00",
            "upgrades": [{"title": "  Valid\nTitle  ", "type_label": 123}, "bad"],
            "last_ok_at": "invalid-ts",
            "last_attempt_at": "2026-12-16T10:00:00+00:00",
            "check_status": "bogus",
            "provider_country": "IT",
            "portal_url": "javascript:alert(1)",
        },
    }
    tracker = MaintenanceTracker()
    tracker.load_dict(corrupt)

    snap = tracker.evaluate(5000.0, date(2026, 12, 16))
    assert snap.last_service_km == 0.0
    assert snap.last_service_date is None
    assert snap.interval_km == DEFAULT_INTERVAL_KM
    assert snap.interval_months == 18
    assert snap.warn_km == DEFAULT_WARN_KM
    assert snap.warn_days == DEFAULT_WARN_DAYS
    assert tracker.recall_enabled is None

    rc = tracker.recall_snapshot()
    assert isinstance(rc, RecallSnapshot)
    assert rc.count is None
    assert rc.duration == "30 min"
    assert rc.upgrades == (RecallUpgrade(title="ValidTitle", type_label=None),)
    assert rc.last_ok_at is None
    assert rc.last_attempt_at == "2026-12-16T10:00:00+00:00"
    assert rc.check_status is None
    assert rc.portal_url == RECALL_PROVIDERS["IT"].portal_url

    # Non-dict root never crashes
    tracker.load_dict("not-a-dict")
    assert tracker.to_dict()["version"] == 1

    # Recall preservation on rate_limited / error / invalid_vin
    tracker.record_recall_result(
        RecallCheckResult(
            status="ok",
            count=2,
            duration="60 min",
            upgrades=(RecallUpgrade(title="OBC Update", type_label="Recall"),),
            checked_at="2026-12-16T12:00:00+00:00",
            error_code=None,
            provider_country="IT",
            portal_url=RECALL_PROVIDERS["IT"].portal_url,
        )
    )
    tracker.record_recall_result(
        RecallCheckResult(
            status="rate_limited",
            count=None,
            duration=None,
            upgrades=(),
            checked_at="2026-12-16T13:00:00+00:00",
            error_code="rate_limited",
            provider_country="IT",
            portal_url=RECALL_PROVIDERS["IT"].portal_url,
        )
    )
    preserved = tracker.recall_snapshot()
    assert preserved.count == 2
    assert preserved.duration == "60 min"
    assert preserved.upgrades == (
        RecallUpgrade(title="OBC Update", type_label="Recall"),
    )
    assert preserved.last_ok_at == "2026-12-16T12:00:00+00:00"
    assert preserved.last_attempt_at == "2026-12-16T13:00:00+00:00"
    assert preserved.check_status == "rate_limited"
    assert preserved.error_code == "rate_limited"


# ───────────────────────── Step 2: Coordinator, Timers, Store, Midnight ─────────────────────────


def test_default_recall_enabled_normalization(hass):
    hass.config.country = "IT"
    assert (
        LepasCoordinator(
            hass, _make_entry(hass, {CONF_PRESET: PRESET_LEPAS_EU}, "e1")
        ).default_recall_enabled()
        is True
    )

    hass.config.country = "it"
    assert (
        LepasCoordinator(hass, _make_entry(hass, {}, "e2")).default_recall_enabled()
        is True
    )

    hass.config.country = "DE"
    assert (
        LepasCoordinator(
            hass, _make_entry(hass, {CONF_AREA_CODE: "+39"}, "e3")
        ).default_recall_enabled()
        is True
    )
    assert (
        LepasCoordinator(
            hass, _make_entry(hass, {CONF_AREA_CODE: "39"}, "e4")
        ).default_recall_enabled()
        is True
    )
    assert (
        LepasCoordinator(
            hass, _make_entry(hass, {CONF_LANGUAGE: "it-IT"}, "e5")
        ).default_recall_enabled()
        is True
    )
    assert (
        LepasCoordinator(
            hass, _make_entry(hass, {CONF_LANGUAGE: "it_IT"}, "e6")
        ).default_recall_enabled()
        is True
    )
    assert (
        LepasCoordinator(
            hass,
            _make_entry(hass, {CONF_AREA_CODE: "49", CONF_LANGUAGE: "en-GB"}, "e7"),
        ).default_recall_enabled()
        is False
    )

    hass.config.country = "IT"
    assert (
        LepasCoordinator(
            hass,
            _make_entry(
                hass,
                {
                    CONF_PRESET: PRESET_CHERY_EU,
                    CONF_AREA_CODE: "39",
                    CONF_LANGUAGE: "it-IT",
                },
                "e8",
            ),
        ).default_recall_enabled()
        is False
    )
    assert (
        LepasCoordinator(
            hass,
            _make_entry(
                hass,
                {
                    **PRESETS[PRESET_CHERY_EU],
                    CONF_AREA_CODE: "39",
                    CONF_LANGUAGE: "it-IT",
                },
                "e9",
            ),
        ).default_recall_enabled()
        is False
    )


async def test_async_start_arms_recall_timer_startup_vs_remaining(hass, monkeypatch):
    hass.config.country = "IT"
    scheduled: list[float] = []

    def fake_call_later(_hass, delay, _cb):
        scheduled.append(float(delay))
        return lambda: None

    monkeypatch.setattr(coord_mod, "async_call_later", fake_call_later)
    monkeypatch.setattr(coord_mod, "compute_recall_jitter_s", lambda _m: 0.0)
    monkeypatch.setattr(LepasCoordinator, "_connect_car", lambda self: None)
    monkeypatch.setattr(
        LepasCoordinator, "async_setup_diag", lambda self: asyncio.sleep(0)
    )
    monkeypatch.setattr(
        LepasCoordinator, "async_start_departure_scheduler", lambda self: None
    )

    fixed_now = datetime(2026, 12, 16, 20, 0, 0, tzinfo=UTC)
    monkeypatch.setattr(coord_mod.dt_util, "utcnow", lambda: fixed_now)

    # 1. Empty store -> 30s
    c1 = LepasCoordinator(hass, _make_entry(hass, {}, "e_start_1"))
    await c1.async_start()
    assert c1._timers.is_armed(RECALL_CHECK)
    assert scheduled[-1] == pytest.approx(RECALL_STARTUP_DELAY_S)
    c1.async_stop()

    # 2. Fresh cache (2h old) -> 22h (79200s)
    c2 = LepasCoordinator(hass, _make_entry(hass, {}, "e_start_2"))
    await c2._maintenance_store.async_save(
        {
            "version": 1,
            "recall_cache": {
                "count": 0,
                "last_ok_at": (fixed_now - timedelta(hours=2)).isoformat(),
                "last_attempt_at": (fixed_now - timedelta(hours=2)).isoformat(),
                "check_status": "ok",
            },
        }
    )
    await c2.async_start()
    assert scheduled[-1] == pytest.approx(RECALL_CHECK_INTERVAL_S - 7200)
    c2.async_stop()

    # 3. Nearly expired cache (23h 59m 30s old -> age=86370 -> remaining=30) -> clamped to 60s
    c3 = LepasCoordinator(hass, _make_entry(hass, {}, "e_start_3"))
    await c3._maintenance_store.async_save(
        {
            "version": 1,
            "recall_cache": {
                "count": 0,
                "last_ok_at": (fixed_now - timedelta(seconds=86370)).isoformat(),
                "last_attempt_at": (fixed_now - timedelta(seconds=86370)).isoformat(),
                "check_status": "ok",
            },
        }
    )
    await c3.async_start()
    assert scheduled[-1] == pytest.approx(60.0)
    c3.async_stop()


async def test_recall_timer_survives_poll_off_and_stops_on_async_stop(
    hass, monkeypatch
):
    hass.config.country = "IT"
    assert RECALL_CHECK not in GRUPPO_POLL
    monkeypatch.setattr(coord_mod, "async_call_later", lambda *_a, **_kw: lambda: None)
    coord = LepasCoordinator(hass, _make_entry(hass))
    coord.poll_enabled = True
    coord._timers.arm(POLL, lambda: lambda: None)
    coord._arm_recall_timer(30)
    assert coord._timers.is_armed(POLL)
    assert coord._timers.is_armed(RECALL_CHECK)

    coord.set_poll_enabled(False)
    assert not coord._timers.is_armed(POLL)
    assert coord._timers.is_armed(RECALL_CHECK)

    coord.async_stop()
    assert not coord._timers.is_armed(RECALL_CHECK)
    assert coord._timers.closing is True


async def test_async_set_recall_check_enabled_persists_and_preserves_cache(
    hass, monkeypatch
):
    hass.config.country = "IT"
    scheduled: list[float] = []
    monkeypatch.setattr(
        coord_mod,
        "async_call_later",
        lambda _h, delay, _cb: scheduled.append(float(delay)) or (lambda: None),
    )
    monkeypatch.setattr(coord_mod, "compute_recall_jitter_s", lambda _m: 0.0)
    coord = LepasCoordinator(hass, _make_entry(hass))
    with coord._maintenance_lock:
        coord._maintenance_tracker.record_recall_result(
            RecallCheckResult(
                status="ok",
                count=1,
                duration="20 min",
                upgrades=(RecallUpgrade(title="ECU", type_label="Recall"),),
                checked_at="2026-12-16T19:00:00+00:00",
                error_code=None,
                provider_country="IT",
                portal_url=RECALL_PROVIDERS["IT"].portal_url,
            )
        )
    coord._arm_recall_timer(30)
    await coord.async_set_recall_check_enabled(False)
    assert coord.recall_check_enabled is False
    assert not coord._timers.is_armed(RECALL_CHECK)
    assert coord.recall_snapshot().count == 1

    # Reload into new coordinator confirms persistence
    coord2 = LepasCoordinator(hass, coord.entry)
    await coord2.async_load_maintenance()
    assert coord2.recall_check_enabled is False
    assert coord2.recall_snapshot().count == 1

    fixed_now = datetime(2026, 12, 16, 20, 0, 0, tzinfo=UTC)
    monkeypatch.setattr(coord_mod.dt_util, "utcnow", lambda: fixed_now)
    await coord2.async_set_recall_check_enabled(True)
    assert coord2.recall_check_enabled is True
    assert coord2._timers.is_armed(RECALL_CHECK)
    assert scheduled[-1] == pytest.approx(RECALL_CHECK_INTERVAL_S - 3600)
    coord.async_stop()
    coord2.async_stop()


async def test_concurrent_manual_check_serialized_cooldown_oneshot_and_negative_skew(
    hass, monkeypatch
):
    hass.config.country = "DE"  # switch OFF by default
    monkeypatch.setattr(coord_mod, "async_call_later", lambda *_a, **_kw: lambda: None)
    coord = LepasCoordinator(hass, _make_entry(hass))
    assert coord.recall_check_enabled is False

    fixed_now = datetime(2026, 12, 16, 20, 0, 0, tzinfo=UTC)
    monkeypatch.setattr(coord_mod.dt_util, "utcnow", lambda: fixed_now)

    http_calls = 0
    in_http = asyncio.Event()
    release_http = asyncio.Event()

    async def slow_check(session, vin, provider=None, *, now_iso=None):
        nonlocal http_calls
        http_calls += 1
        in_http.set()
        await release_http.wait()
        return RecallCheckResult(
            status="ok",
            count=1,
            duration="15 min",
            upgrades=(RecallUpgrade(title="Check", type_label="OTA"),),
            checked_at=now_iso or fixed_now.isoformat(),
            error_code=None,
            provider_country="IT",
            portal_url=RECALL_PROVIDERS["IT"].portal_url,
        )

    monkeypatch.setattr(coord_mod, "async_check_recalls", slow_check)
    monkeypatch.setattr(coord_mod, "async_get_clientsession", lambda _h: object())

    t1 = asyncio.create_task(coord.async_check_recalls_now())
    await in_http.wait()
    t2 = asyncio.create_task(coord.async_check_recalls_now())
    await asyncio.sleep(0)
    assert http_calls == 1
    release_http.set()

    r1, r2 = await asyncio.gather(t1, t2, return_exceptions=True)
    assert isinstance(r1, RecallCheckResult) and r1.status == "ok"
    assert isinstance(r2, coord_mod.HomeAssistantError)
    assert "300" in str(r2)
    assert http_calls == 1
    # One-shot check with switch OFF must NOT arm timer
    assert not coord._timers.is_armed(RECALL_CHECK)
    assert coord.recall_snapshot().last_attempt_at == fixed_now.isoformat()

    # Negative clock skew (now < last_attempt_at) must NOT block manual check
    monkeypatch.setattr(
        coord_mod.dt_util,
        "utcnow",
        lambda: fixed_now - timedelta(minutes=10),
    )
    r3 = await coord.async_check_recalls_now()
    assert r3.status == "ok"
    assert http_calls == 2


async def test_recall_backoff_cancelled_error_and_closing_post_await(hass, monkeypatch):
    hass.config.country = "IT"
    scheduled: list[float] = []
    monkeypatch.setattr(
        coord_mod,
        "async_call_later",
        lambda _h, delay, _cb: scheduled.append(float(delay)) or (lambda: None),
    )
    monkeypatch.setattr(coord_mod, "compute_recall_jitter_s", lambda _m: 0.0)
    monkeypatch.setattr(coord_mod, "async_get_clientsession", lambda _h: object())

    coord = LepasCoordinator(hass, _make_entry(hass))
    with coord._maintenance_lock:
        coord._maintenance_tracker.record_recall_result(
            RecallCheckResult(
                status="ok",
                count=2,
                duration="40 min",
                upgrades=(),
                checked_at="2026-12-16T10:00:00+00:00",
                error_code=None,
                provider_country="IT",
                portal_url=RECALL_PROVIDERS["IT"].portal_url,
            )
        )

    # 1. rate_limited preserves previous count and arms +6h
    async def rl_check(session, vin, provider=None, *, now_iso=None):
        return RecallCheckResult(
            status="rate_limited",
            count=None,
            duration=None,
            upgrades=(),
            checked_at=now_iso or "2026-12-16T20:00:00+00:00",
            error_code="rate_limited",
            provider_country="IT",
            portal_url=RECALL_PROVIDERS["IT"].portal_url,
        )

    monkeypatch.setattr(coord_mod, "async_check_recalls", rl_check)
    res_rl = await coord.async_check_recalls_now(bypass_cooldown=True)
    assert res_rl.status == "rate_limited"
    assert coord.recall_snapshot().count == 2
    assert scheduled[-1] == pytest.approx(RECALL_RATE_LIMIT_BACKOFF_S)

    # 2. CancelledError releases _recall_http_lock without mutating or re-arming
    coord._timers.cancel(RECALL_CHECK)

    async def cancel_check(*_a, **_kw):
        raise asyncio.CancelledError

    monkeypatch.setattr(coord_mod, "async_check_recalls", cancel_check)
    with pytest.raises(asyncio.CancelledError):
        await coord.async_check_recalls_now(bypass_cooldown=True)
    assert not coord._recall_http_lock.locked()
    assert not coord._timers.is_armed(RECALL_CHECK)

    # 3. timers.closing becomes True during await -> no state mutation, no Store save, no re-arm
    save_calls = 0

    async def spy_save(_data):
        nonlocal save_calls
        save_calls += 1

    monkeypatch.setattr(coord._maintenance_store, "async_save", spy_save)

    async def closing_check(session, vin, provider=None, *, now_iso=None):
        coord._timers.close()
        return RecallCheckResult(
            status="ok",
            count=9,
            duration="99 min",
            upgrades=(),
            checked_at="2026-12-16T21:00:00+00:00",
            error_code=None,
            provider_country="IT",
            portal_url=RECALL_PROVIDERS["IT"].portal_url,
        )

    monkeypatch.setattr(coord_mod, "async_check_recalls", closing_check)
    await coord.async_check_recalls_now(bypass_cooldown=True)
    assert save_calls == 0
    assert coord.recall_snapshot().count == 2
    assert not coord._timers.is_armed(RECALL_CHECK)


async def test_recall_timer_delay_applies_startup_and_interval_jitter(
    hass, monkeypatch
):
    hass.config.country = "IT"
    fixed_now = datetime(2026, 12, 16, 20, 0, 0, tzinfo=UTC)
    seen_caps: list[float] = []

    def spy_real_jitter(max_j: float) -> float:
        seen_caps.append(float(max_j))
        return compute_recall_jitter_s(max_j)

    monkeypatch.setattr(coord_mod, "compute_recall_jitter_s", spy_real_jitter)
    coord = LepasCoordinator(hass, _make_entry(hass, {}, "e_jitter_delay"))

    # Missing cache -> [30, 300] with cap 270
    boot_delay = coord._compute_recall_timer_delay(fixed_now)
    assert seen_caps[-1] == RECALL_STARTUP_JITTER_S == 270
    assert RECALL_STARTUP_DELAY_S <= boot_delay <= RECALL_STARTUP_DELAY_S + 270

    # Stale cache (exact 24h) -> [30, 300] with cap 270
    with coord._maintenance_lock:
        coord._maintenance_tracker.record_recall_result(
            RecallCheckResult(
                status="ok",
                count=0,
                duration=None,
                upgrades=(),
                checked_at=(fixed_now - timedelta(hours=24)).isoformat(),
                error_code=None,
                provider_country="IT",
                portal_url=RECALL_PROVIDERS["IT"].portal_url,
            )
        )
    stale_delay = coord._compute_recall_timer_delay(fixed_now)
    assert seen_caps[-1] == RECALL_STARTUP_JITTER_S == 270
    assert RECALL_STARTUP_DELAY_S <= stale_delay <= RECALL_STARTUP_DELAY_S + 270

    # Fresh cache (2h old -> remaining=79200) -> [79200, 79200+7200] with cap 7200
    with coord._maintenance_lock:
        coord._maintenance_tracker.record_recall_result(
            RecallCheckResult(
                status="ok",
                count=0,
                duration=None,
                upgrades=(),
                checked_at=(fixed_now - timedelta(hours=2)).isoformat(),
                error_code=None,
                provider_country="IT",
                portal_url=RECALL_PROVIDERS["IT"].portal_url,
            )
        )
    fresh_delay = coord._compute_recall_timer_delay(fixed_now)
    remaining = float(RECALL_CHECK_INTERVAL_S - 7200)
    assert seen_caps[-1] == RECALL_CHECK_JITTER_S == 7200
    assert remaining <= fresh_delay <= remaining + 7200

    # Deterministic non-zero offset confirms jitter is added to both startup and remaining
    monkeypatch.setattr(coord_mod, "compute_recall_jitter_s", lambda m: float(m) * 0.5)
    assert coord._compute_recall_timer_delay(fixed_now) == pytest.approx(
        remaining + 3600.0
    )
    with coord._maintenance_lock:
        coord._maintenance_tracker.record_recall_result(
            RecallCheckResult(
                status="ok",
                count=0,
                duration=None,
                upgrades=(),
                checked_at=(fixed_now - timedelta(hours=25)).isoformat(),
                error_code=None,
                provider_country="IT",
                portal_url=RECALL_PROVIDERS["IT"].portal_url,
            )
        )
    assert coord._compute_recall_timer_delay(fixed_now) == pytest.approx(
        RECALL_STARTUP_DELAY_S + 135.0
    )


async def test_recall_progressive_error_backoff_and_reset_on_ok(hass, monkeypatch):
    hass.config.country = "IT"
    scheduled: list[float] = []
    jitter_caps: list[float] = []

    monkeypatch.setattr(
        coord_mod,
        "async_call_later",
        lambda _h, delay, _cb: scheduled.append(float(delay)) or (lambda: None),
    )
    monkeypatch.setattr(coord_mod, "async_get_clientsession", lambda _h: object())
    monkeypatch.setattr(
        coord_mod,
        "compute_recall_jitter_s",
        lambda m: jitter_caps.append(float(m)) or min(123.0, float(m)),
    )

    coord = LepasCoordinator(hass, _make_entry(hass, {}, "e_prog_backoff"))
    with coord._maintenance_lock:
        coord._maintenance_tracker.record_recall_result(
            RecallCheckResult(
                status="ok",
                count=2,
                duration="40 min",
                upgrades=(RecallUpgrade(title="Cached", type_label="TSB"),),
                checked_at="2026-12-16T10:00:00+00:00",
                error_code=None,
                provider_country="IT",
                portal_url=RECALL_PROVIDERS["IT"].portal_url,
            )
        )

    async def err_check(session, vin, provider=None, *, now_iso=None):
        return RecallCheckResult(
            status="error",
            count=None,
            duration=None,
            upgrades=(),
            checked_at=now_iso or "2026-12-16T20:00:00+00:00",
            error_code="http_502",
            provider_country="IT",
            portal_url=RECALL_PROVIDERS["IT"].portal_url,
        )

    monkeypatch.setattr(coord_mod, "async_check_recalls", err_check)
    for _ in range(4):
        res_err = await coord.async_check_recalls_now(bypass_cooldown=True)
        assert res_err.status == "error"

    assert scheduled == [
        pytest.approx(3600.0 + 123.0),
        pytest.approx(10800.0 + 123.0),
        pytest.approx(21600.0 + 123.0),
        pytest.approx(21600.0 + 123.0),
    ]
    assert jitter_caps == [RECALL_ERROR_JITTER_S] * 4
    assert coord._recall_error_streak == len(RECALL_ERROR_BACKOFF_STEPS_S)
    assert coord.recall_snapshot().count == 2
    assert coord.recall_snapshot().check_status == "error"

    async def ok_check(session, vin, provider=None, *, now_iso=None):
        return RecallCheckResult(
            status="ok",
            count=0,
            duration=None,
            upgrades=(),
            checked_at=now_iso or "2026-12-16T21:00:00+00:00",
            error_code=None,
            provider_country="IT",
            portal_url=RECALL_PROVIDERS["IT"].portal_url,
        )

    monkeypatch.setattr(coord_mod, "async_check_recalls", ok_check)
    res_ok = await coord.async_check_recalls_now(bypass_cooldown=True)
    assert res_ok.status == "ok"
    assert coord._recall_error_streak == 0
    assert coord.recall_snapshot().count == 0
    assert scheduled[-1] == pytest.approx(RECALL_CHECK_INTERVAL_S + 123.0)
    assert jitter_caps[-1] == RECALL_CHECK_JITTER_S

    # Subsequent error after reset starts back at step 0 (3600 + jitter)
    monkeypatch.setattr(coord_mod, "async_check_recalls", err_check)
    await coord.async_check_recalls_now(bypass_cooldown=True)
    assert scheduled[-1] == pytest.approx(3600.0 + 123.0)
    assert jitter_caps[-1] == RECALL_ERROR_JITTER_S
    coord.async_stop()


async def test_recall_rate_limited_uses_6h_backoff_with_jitter(hass, monkeypatch):
    hass.config.country = "IT"
    scheduled: list[float] = []
    jitter_caps: list[float] = []

    monkeypatch.setattr(
        coord_mod,
        "async_call_later",
        lambda _h, delay, _cb: scheduled.append(float(delay)) or (lambda: None),
    )
    monkeypatch.setattr(coord_mod, "async_get_clientsession", lambda _h: object())
    monkeypatch.setattr(
        coord_mod,
        "compute_recall_jitter_s",
        lambda m: jitter_caps.append(float(m)) or min(45.0, float(m)),
    )

    async def rl_check(session, vin, provider=None, *, now_iso=None):
        return RecallCheckResult(
            status="rate_limited",
            count=None,
            duration=None,
            upgrades=(),
            checked_at=now_iso or "2026-12-16T20:00:00+00:00",
            error_code="rate_limited",
            provider_country="IT",
            portal_url=RECALL_PROVIDERS["IT"].portal_url,
        )

    monkeypatch.setattr(coord_mod, "async_check_recalls", rl_check)
    coord = LepasCoordinator(hass, _make_entry(hass, {}, "e_rl_jitter"))
    res = await coord.async_check_recalls_now(bypass_cooldown=True)
    assert res.status == "rate_limited"
    assert jitter_caps == [RECALL_ERROR_JITTER_S]
    assert scheduled == [pytest.approx(RECALL_RATE_LIMIT_BACKOFF_S + 45.0)]
    assert coord._recall_error_streak == len(RECALL_ERROR_BACKOFF_STEPS_S)
    coord.async_stop()


async def test_async_record_service_store_io_error_and_flush_roundtrip(
    hass, monkeypatch, caplog
):
    caplog.set_level(logging.WARNING)
    coord = LepasCoordinator(hass, _make_entry(hass))

    # Missing/zero odometer raises HomeAssistantError without mutating
    with pytest.raises(coord_mod.HomeAssistantError):
        await coord.async_record_service()

    coord.data["realtime"] = {"odometer": 0}
    with pytest.raises(coord_mod.HomeAssistantError):
        await coord.async_record_service()

    # Valid odometer updates state & notifies listeners even if Store write fails
    coord.data["realtime"] = {"odometer": 14321.44}
    notified = 0

    def _inc_notified() -> None:
        nonlocal notified
        notified += 1

    coord.async_add_listener(_inc_notified)

    async def fail_save(_payload):
        raise OSError("disk full")

    with patch.object(coord._maintenance_store, "async_save", side_effect=fail_save):
        snap = await coord.async_record_service()
    assert snap.last_service_km == 14321.4
    assert not coord._maintenance_lock.locked()
    assert notified == 1
    assert any(r.levelno == logging.WARNING for r in caplog.records)
    assert SAMPLE_VIN.lower() not in caplog.text.lower()

    # Background _recall_task cancelled cleanly on async_flush_maintenance + roundtrip reload
    started = asyncio.Event()
    cancelled = False

    async def hang_check(*_a, **_kw):
        nonlocal cancelled
        started.set()
        try:
            await asyncio.sleep(60)
        except asyncio.CancelledError:
            cancelled = True
            raise

    monkeypatch.setattr(coord_mod, "async_check_recalls", hang_check)
    monkeypatch.setattr(coord_mod, "async_get_clientsession", lambda _h: object())
    coord._schedule_recall_check_task()
    await started.wait()
    await coord.async_flush_maintenance()
    assert cancelled is True
    assert coord._recall_task is None

    coord2 = LepasCoordinator(hass, coord.entry)
    await coord2.async_load_maintenance()
    assert coord2.maintenance_snapshot().last_service_km == 14321.4


async def test_midnight_tick_updates_days_remaining_without_lock_nesting(hass):
    coord = LepasCoordinator(hass, _make_entry(hass))
    coord.poll_enabled = False
    await coord.async_update_maintenance(
        last_service_km=10000.0,
        last_service_date="2026-12-01",
        interval_months=1,
    )
    assert coord.maintenance_snapshot(today=date(2026, 12, 16)).days_remaining == 16

    held: set[str] = set()
    nested_detected = False

    class _NestingGuardLock:
        def __init__(self, name: str, real_lock) -> None:
            self._name = name
            self._real = real_lock

        def __enter__(self):
            nonlocal nested_detected
            if held:
                nested_detected = True
            held.add(self._name)
            return self._real.__enter__()

        def __exit__(self, exc_type, exc, tb):
            held.discard(self._name)
            return self._real.__exit__(exc_type, exc, tb)

    coord._state_lock = _NestingGuardLock("state", coord._state_lock)  # type: ignore[assignment]
    coord._maintenance_lock = _NestingGuardLock("maint", coord._maintenance_lock)  # type: ignore[assignment]

    notifications = 0
    seen_days: list[int | None] = []
    cur_day = date(2026, 12, 16)

    def _on_update() -> None:
        nonlocal notifications
        notifications += 1
        seen_days.append(coord.maintenance_snapshot(today=cur_day).days_remaining)

    coord.async_add_listener(_on_update)

    tz = UTC
    await coord._departure_tick_cb(_now=datetime(2026, 12, 16, 23, 59, 0, tzinfo=tz))
    before_midnight_calls = notifications
    cur_day = date(2026, 12, 17)
    await coord._departure_tick_cb(_now=datetime(2026, 12, 17, 0, 0, 0, tzinfo=tz))

    assert nested_detected is False
    assert notifications == before_midnight_calls + 1
    assert seen_days[-1] == 15
    assert coord.maintenance_snapshot(today=date(2026, 12, 17)).days_remaining == 15


# ───────────────────────── Step 3: Entities, Service, Unload, Diagnostics, i18n ─────────────────────────


_TASK3_CANON_ENTITIES: tuple[tuple[str, str, str], ...] = (
    ("binary_sensor", "recalls_pending", "binary_sensor.lepas_recalls_pending"),
    ("binary_sensor", "service_due", "binary_sensor.lepas_service_due"),
    ("sensor", "recalls_count", "sensor.lepas_recalls_count"),
    ("sensor", "service_remaining_km", "sensor.lepas_service_remaining_km"),
    ("sensor", "service_remaining_days", "sensor.lepas_service_remaining_days"),
    ("switch", "recall_check", "switch.lepas_recall_check"),
    ("button", "check_recalls", "button.lepas_check_recalls"),
    ("button", "record_service", "button.lepas_record_service"),
)


def _patch_ha_setup_io(monkeypatch) -> None:
    async def _noop(self) -> None:
        return None

    monkeypatch.setattr(LepasCoordinator, "_provision_certs", lambda self: (True, "ok"))
    monkeypatch.setattr(LepasCoordinator, "_connect_car", lambda self: None)
    monkeypatch.setattr(LepasCoordinator, "async_start_keepalive", lambda self: None)
    monkeypatch.setattr(
        LepasCoordinator, "async_start_telemetry_poll", lambda self: None
    )
    monkeypatch.setattr(LepasCoordinator, "async_start_drive_watch", lambda self: None)
    monkeypatch.setattr(LepasCoordinator, "async_ensure_vehicle_identity", _noop)
    monkeypatch.setattr(coord_mod, "async_call_later", lambda *_a, **_kw: lambda: None)


async def _setup_full_entry(
    hass,
    *,
    vin: str = SAMPLE_VIN,
    entry_id: str = "maint_ha_1",
    data: dict | None = None,
) -> MockConfigEntry:
    entry = MockConfigEntry(
        domain=DOMAIN,
        version=2,
        title=f"Lepas ({vin})",
        unique_id=vin,
        entry_id=entry_id,
        data={
            CONF_VIN: vin,
            "tuserid": "100000000000000001",
            "email": "test@example.com",
            "pin": "4917",
            **(data or {}),
        },
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return entry


async def test_maintenance_and_recall_entities_states_availability_and_attrs(
    hass, monkeypatch
):
    from custom_components.lepas.naming import ID_PREFIX

    _patch_ha_setup_io(monkeypatch)
    fixed_now = datetime(2026, 12, 16, 12, 0, 0, tzinfo=UTC)
    monkeypatch.setattr(coord_mod.dt_util, "utcnow", lambda: fixed_now)
    monkeypatch.setattr(dt_util, "now", lambda _tz=None: fixed_now)

    # 1. Non-IT entry without recall cache: recall entities unavailable until manual check
    hass.config.country = "DE"
    entry_de = await _setup_full_entry(
        hass,
        vin="LZZDE000000000001",
        entry_id="maint_de",
        data={CONF_AREA_CODE: "49", CONF_LANGUAGE: "en-GB"},
    )
    coord_de = hass.data[DOMAIN][entry_de.entry_id]
    assert coord_de.recall_check_enabled is False
    try:
        reg = er.async_get(hass)
        for platform, suffix, canon_eid in _TASK3_CANON_ENTITIES:
            ent = reg.async_get(canon_eid)
            assert ent is not None, f"Missing entity {canon_eid}"
            assert ent.unique_id == f"LZZDE000000000001_{suffix}"
            assert ent.entity_id.split(".", 1)[1] == f"{ID_PREFIX}_{suffix}"

        assert reg.async_get("binary_sensor.lepas_recalls_pending").entity_category == EntityCategory.DIAGNOSTIC
        assert reg.async_get("binary_sensor.lepas_service_due").entity_category == EntityCategory.DIAGNOSTIC
        assert reg.async_get("sensor.lepas_recalls_count").entity_category == EntityCategory.DIAGNOSTIC
        assert reg.async_get("switch.lepas_recall_check").entity_category == EntityCategory.CONFIG
        assert reg.async_get("button.lepas_check_recalls").entity_category == EntityCategory.CONFIG
        assert reg.async_get("button.lepas_record_service").entity_category == EntityCategory.CONFIG
        assert reg.async_get("sensor.lepas_service_remaining_km").entity_category is None
        assert reg.async_get("sensor.lepas_service_remaining_days").entity_category is None

        sw = hass.states.get("switch.lepas_recall_check")
        assert sw.state == "off"
        assert sw.attributes["provider_country"] == "IT"
        assert sw.attributes["default_enabled"] is False
        assert hass.states.get("binary_sensor.lepas_recalls_pending").state == "unavailable"
        assert hass.states.get("sensor.lepas_recalls_count").state == "unavailable"

        # Manual recall check transitions unavailable -> available even with switch OFF
        async def fake_check_recalls(session, vin, provider=None, *, now_iso=None):
            return RecallCheckResult(
                status="ok",
                count=2,
                duration="45 min",
                upgrades=(
                    RecallUpgrade(title="BMS Firmware", type_label="Recall"),
                    RecallUpgrade(title="Infotainment", type_label="OTA"),
                ),
                checked_at=now_iso or fixed_now.isoformat(),
                error_code=None,
                provider_country="IT",
                portal_url=RECALL_PROVIDERS["IT"].portal_url,
            )

        monkeypatch.setattr(coord_mod, "async_check_recalls", fake_check_recalls)
        monkeypatch.setattr(coord_mod, "async_get_clientsession", lambda _h: object())
        await hass.services.async_call(
            "button",
            "press",
            {"entity_id": "button.lepas_check_recalls"},
            blocking=True,
        )
        await hass.async_block_till_done()

        rp = hass.states.get("binary_sensor.lepas_recalls_pending")
        rc = hass.states.get("sensor.lepas_recalls_count")
        assert rp.state == "on"
        assert rp.attributes["device_class"] == "problem"
        assert rp.attributes["count"] == 2
        assert rp.attributes["duration"] == "45 min"
        assert rp.attributes["upgrades"] == [
            {"title": "BMS Firmware", "type_label": "Recall"},
            {"title": "Infotainment", "type_label": "OTA"},
        ]
        assert rp.attributes["last_checked"] == fixed_now.isoformat()
        assert rp.attributes["check_status"] == "ok"
        assert rp.attributes["provider_country"] == "IT"
        assert rp.attributes["portal_url"] == RECALL_PROVIDERS["IT"].portal_url

        assert rc.state == "2"
        assert rc.attributes["duration"] == "45 min"
        assert rc.attributes["upgrades"] == rp.attributes["upgrades"]
        assert rc.attributes["last_ok_at"] == fixed_now.isoformat()
        assert rc.attributes["last_attempt_at"] == fixed_now.isoformat()
        assert rc.attributes["check_status"] == "ok"
        assert rc.attributes["error_code"] is None
        assert rc.attributes["provider_country"] == "IT"
        assert rc.attributes["portal_url"] == RECALL_PROVIDERS["IT"].portal_url
        assert rc.attributes["recall_enabled"] is False
    finally:
        await hass.config_entries.async_remove(entry_de.entry_id)
        await hass.async_block_till_done()

    # 2. IT entry: recall entities available=True ("unknown" before check), switch ON, service lifecycle
    hass.config.country = "IT"
    entry_it = await _setup_full_entry(
        hass,
        vin="LZZIT000000000002",
        entry_id="maint_it",
    )
    coord_it = hass.data[DOMAIN][entry_it.entry_id]
    try:
        assert hass.states.get("switch.lepas_recall_check").state == "on"
        assert hass.states.get("switch.lepas_recall_check").attributes["default_enabled"] is True
        assert hass.states.get("binary_sensor.lepas_recalls_pending").state == "unknown"
        assert hass.states.get("sensor.lepas_recalls_count").state == "unknown"

        # Toggle switch OFF then ON via HA switch service
        await hass.services.async_call(
            "switch",
            "turn_off",
            {"entity_id": "switch.lepas_recall_check"},
            blocking=True,
        )
        assert coord_it.recall_check_enabled is False
        assert hass.states.get("switch.lepas_recall_check").state == "off"
        await hass.services.async_call(
            "switch",
            "turn_on",
            {"entity_id": "switch.lepas_recall_check"},
            blocking=True,
        )
        assert coord_it.recall_check_enabled is True
        assert hass.states.get("switch.lepas_recall_check").state == "on"

        # Service sensors start unknown before odometer / date
        sd = hass.states.get("binary_sensor.lepas_service_due")
        skm = hass.states.get("sensor.lepas_service_remaining_km")
        sdays = hass.states.get("sensor.lepas_service_remaining_days")
        assert sd.state == "unknown"
        assert sd.attributes["status"] == "unknown"
        assert skm.state == "unknown"
        assert skm.attributes["device_class"] == "distance"
        assert skm.attributes["unit_of_measurement"] == UnitOfLength.KILOMETERS
        assert sdays.state == "unknown"
        assert sdays.attributes["device_class"] == "duration"
        assert sdays.attributes["unit_of_measurement"] == UnitOfTime.DAYS

        # Record service via button at 10000 km -> status ok, remaining 15000 km & 365 days
        coord_it._update({"realtime": {"odometer": 10000.0}})
        await hass.async_block_till_done()
        await hass.services.async_call(
            "button",
            "press",
            {"entity_id": "button.lepas_record_service"},
            blocking=True,
        )
        await hass.async_block_till_done()

        sd = hass.states.get("binary_sensor.lepas_service_due")
        skm = hass.states.get("sensor.lepas_service_remaining_km")
        sdays = hass.states.get("sensor.lepas_service_remaining_days")
        assert sd.state == "off"
        assert sd.attributes["status"] == "ok"
        assert sd.attributes["due_reason"] is None
        assert sd.attributes["km_remaining"] == 15000
        assert sd.attributes["days_remaining"] == 365

        assert int(float(skm.state)) == 15000
        for attr in (
            "status",
            "due_reason",
            "next_service_km",
            "last_service_km",
            "interval_km",
            "warn_km",
            "km_progress_pct",
            "days_remaining",
            "next_service_date",
            "last_service_date",
            "interval_months",
            "warn_days",
            "days_progress_pct",
        ):
            assert attr in skm.attributes, f"Missing km attr {attr}"
        assert skm.attributes["next_service_km"] == 25000
        assert skm.attributes["last_service_km"] == 10000.0
        assert skm.attributes["next_service_date"] == "2027-12-16"

        assert int(float(sdays.state)) == 365
        for attr in (
            "status",
            "next_service_date",
            "last_service_date",
            "interval_months",
            "warn_days",
        ):
            assert attr in sdays.attributes, f"Missing days attr {attr}"

        # Overdue odometer -> negative remaining km and service_due=on
        coord_it._update({"realtime": {"odometer": 25400.0}})
        await hass.async_block_till_done()
        sd_over = hass.states.get("binary_sensor.lepas_service_due")
        skm_over = hass.states.get("sensor.lepas_service_remaining_km")
        assert sd_over.state == "on"
        assert sd_over.attributes["status"] == "overdue"
        assert sd_over.attributes["due_reason"] == "km"
        assert int(float(skm_over.state)) == -400
    finally:
        await hass.config_entries.async_unload(entry_it.entry_id)
        await hass.async_block_till_done()


async def test_action_button_error_propagation_only_when_opted_in(
    hass, monkeypatch, caplog
):
    from custom_components.lepas.button import LepasActionButton

    _patch_ha_setup_io(monkeypatch)
    hass.config.country = "IT"
    entry = await _setup_full_entry(hass, vin="LZZBTN00000000001", entry_id="btn_err")
    coord = hass.data[DOMAIN][entry.entry_id]

    try:
        # record_service propagates HomeAssistantError when odometer is absent
        with pytest.raises(HomeAssistantError):
            await hass.services.async_call(
                "button",
                "press",
                {"entity_id": "button.lepas_record_service"},
                blocking=True,
            )

        # check_recalls propagates HomeAssistantError on cooldown
        fixed_now = datetime(2026, 12, 16, 12, 0, 0, tzinfo=UTC)
        monkeypatch.setattr(coord_mod.dt_util, "utcnow", lambda: fixed_now)
        monkeypatch.setattr(coord_mod, "async_get_clientsession", lambda _h: object())

        async def ok_check(*_a, **_kw):
            return RecallCheckResult(
                status="ok",
                count=0,
                duration=None,
                upgrades=(),
                checked_at=fixed_now.isoformat(),
                error_code=None,
                provider_country="IT",
                portal_url=RECALL_PROVIDERS["IT"].portal_url,
            )

        monkeypatch.setattr(coord_mod, "async_check_recalls", ok_check)
        await hass.services.async_call(
            "button",
            "press",
            {"entity_id": "button.lepas_check_recalls"},
            blocking=True,
        )
        with pytest.raises(HomeAssistantError):
            await hass.services.async_call(
                "button",
                "press",
                {"entity_id": "button.lepas_check_recalls"},
                blocking=True,
            )

        # Existing buttons (wake / refresh_location / refresh_full_status) must NOT propagate HomeAssistantError
        async def fail_ha_err(*_a, **_kw):
            raise HomeAssistantError("action failed")

        monkeypatch.setattr(coord, "async_wake", fail_ha_err)
        monkeypatch.setattr(coord, "async_probe", fail_ha_err)
        monkeypatch.setattr(coord, "async_refresh_full_status", fail_ha_err)

        caplog.set_level(logging.ERROR)
        for btn_eid in (
            "button.lepas_wake_car",
            "button.lepas_refresh_location",
            "button.lepas_refresh_full_status",
        ):
            await hass.services.async_call(
                "button",
                "press",
                {"entity_id": btn_eid},
                blocking=True,
            )

        # Direct unit check: propagate_ha_error=True re-raises HomeAssistantError, catches non-HA Exception
        async def fail_runtime():
            raise RuntimeError("unexpected")

        btn_prop_rt = LepasActionButton(
            coord,
            "Lepas Check recalls",
            "check_recalls",
            fail_runtime,
            propagate_ha_error=True,
        )
        await btn_prop_rt.async_press()
    finally:
        await hass.config_entries.async_unload(entry.entry_id)
        await hass.async_block_till_done()


async def test_service_update_maintenance_single_multi_entity_and_validation(
    hass, monkeypatch
):
    _patch_ha_setup_io(monkeypatch)
    hass.config.country = "IT"
    entry1 = await _setup_full_entry(
        hass, vin="LZZSVC00000000001", entry_id="svc_entry_1"
    )
    coord1 = hass.data[DOMAIN][entry1.entry_id]

    try:
        # 1. Single entry without entry_id/entity_id updates and clears last_service_date=""
        await hass.services.async_call(
            DOMAIN,
            SERVICE_UPDATE_MAINTENANCE,
            {
                "last_service_km": 12000,
                "last_service_date": "2026-06-01",
                "interval_km": 20000,
                "interval_months": 24,
                "warn_km": 1500,
                "warn_days": 45,
            },
            blocking=True,
        )
        snap1 = coord1.maintenance_snapshot()
        assert snap1.last_service_km == 12000.0
        assert snap1.last_service_date == "2026-06-01"
        assert snap1.interval_km == 20000
        assert snap1.interval_months == 24
        assert snap1.warn_km == 1500
        assert snap1.warn_days == 45

        await hass.services.async_call(
            DOMAIN,
            SERVICE_UPDATE_MAINTENANCE,
            {"last_service_date": ""},
            blocking=True,
        )
        assert coord1.maintenance_snapshot().last_service_date is None

        # Reject bool on numeric fields and cross-field violations
        for field in (
            "last_service_km",
            "interval_km",
            "interval_months",
            "warn_km",
            "warn_days",
        ):
            with pytest.raises(ServiceValidationError):
                await hass.services.async_call(
                    DOMAIN,
                    SERVICE_UPDATE_MAINTENANCE,
                    {field: True},
                    blocking=True,
                )

        with pytest.raises(ServiceValidationError):
            await hass.services.async_call(
                DOMAIN,
                SERVICE_UPDATE_MAINTENANCE,
                {"interval_km": 5000, "warn_km": 5000},
                blocking=True,
            )

        with pytest.raises(ServiceValidationError):
            await hass.services.async_call(
                DOMAIN,
                SERVICE_UPDATE_MAINTENANCE,
                {"last_service_date": "not-a-date"},
                blocking=True,
            )

        # 2. Multi-entry: resolve by entry_id and entity_id
        entry2 = await _setup_full_entry(
            hass, vin="LZZSVC00000000002", entry_id="svc_entry_2"
        )
        coord2 = hass.data[DOMAIN][entry2.entry_id]
        try:
            reg = er.async_get(hass)
            ent2 = next(
                e
                for e in er.async_entries_for_config_entry(reg, entry2.entry_id)
                if e.domain == "sensor" and e.unique_id.endswith("_service_remaining_km")
            )
            other_ent = reg.async_get_or_create(
                "sensor", "other_domain", "foreign_uid", suggested_object_id="foreign"
            )

            # Ambiguous when >1 vehicle without entry_id/entity_id
            with pytest.raises(ServiceValidationError):
                await hass.services.async_call(
                    DOMAIN,
                    SERVICE_UPDATE_MAINTENANCE,
                    {"interval_km": 15000},
                    blocking=True,
                )

            # Target entry2 via entity_id
            await hass.services.async_call(
                DOMAIN,
                SERVICE_UPDATE_MAINTENANCE,
                {"entity_id": ent2.entity_id, "last_service_km": 3333},
                blocking=True,
            )
            assert coord2.maintenance_snapshot().last_service_km == 3333.0
            assert coord1.maintenance_snapshot().last_service_km == 12000.0

            # Target entry1 via entry_id
            await hass.services.async_call(
                DOMAIN,
                SERVICE_UPDATE_MAINTENANCE,
                {"entry_id": entry1.entry_id, "last_service_km": 4444},
                blocking=True,
            )
            assert coord1.maintenance_snapshot().last_service_km == 4444.0
            assert coord2.maintenance_snapshot().last_service_km == 3333.0

            # Invalid entity_id / foreign domain / entry_id conflict
            for bad_target in (
                {"entity_id": ""},
                {"entity_id": 123},
                {"entity_id": "sensor.does_not_exist"},
                {"entity_id": other_ent.entity_id},
                {"entity_id": ent2.entity_id, "entry_id": entry1.entry_id},
            ):
                with pytest.raises(ServiceValidationError):
                    await hass.services.async_call(
                        DOMAIN,
                        SERVICE_UPDATE_MAINTENANCE,
                        {**bad_target, "interval_km": 16000},
                        blocking=True,
                    )
        finally:
            await hass.config_entries.async_unload(entry2.entry_id)
            await hass.async_block_till_done()
    finally:
        if entry1.entry_id in hass.data.get(DOMAIN, {}):
            await hass.config_entries.async_unload(entry1.entry_id)
            await hass.async_block_till_done()


async def test_unload_entry_stops_executor_flushes_maintenance_and_unregisters_service(
    hass, monkeypatch
):
    _patch_ha_setup_io(monkeypatch)
    hass.config.country = "IT"
    entry1 = await _setup_full_entry(
        hass, vin="LZZUNL00000000001", entry_id="unl_1"
    )
    entry2 = await _setup_full_entry(
        hass, vin="LZZUNL00000000002", entry_id="unl_2"
    )
    coord1 = hass.data[DOMAIN][entry1.entry_id]
    coord2 = hass.data[DOMAIN][entry2.entry_id]

    assert hass.services.has_service(DOMAIN, SERVICE_UPDATE_MAINTENANCE)

    executor_targets: list[object] = []
    orig_exec = hass.async_add_executor_job

    async def spy_exec(target, *args):
        executor_targets.append(target)
        return await orig_exec(target, *args)

    flush_calls: list[str] = []
    orig_flush1 = coord1.async_flush_maintenance
    orig_flush2 = coord2.async_flush_maintenance

    async def spy_flush1():
        flush_calls.append(entry1.entry_id)
        await orig_flush1()

    async def spy_flush2():
        flush_calls.append(entry2.entry_id)
        await orig_flush2()

    monkeypatch.setattr(hass, "async_add_executor_job", spy_exec)
    monkeypatch.setattr(coord1, "async_flush_maintenance", spy_flush1)
    monkeypatch.setattr(coord2, "async_flush_maintenance", spy_flush2)

    # Unload 1 of 2: flushes & stops via executor, keeps service registered
    assert await hass.config_entries.async_unload(entry1.entry_id)
    await hass.async_block_till_done()
    assert coord1.async_stop in executor_targets
    assert entry1.entry_id in flush_calls
    assert hass.services.has_service(DOMAIN, SERVICE_UPDATE_MAINTENANCE)

    # Unload 2 of 2: removes service
    assert await hass.config_entries.async_unload(entry2.entry_id)
    await hass.async_block_till_done()
    assert coord2.async_stop in executor_targets
    assert entry2.entry_id in flush_calls
    assert not hass.services.has_service(DOMAIN, SERVICE_UPDATE_MAINTENANCE)


async def test_diagnostics_maintenance_section_and_case_insensitive_vin_scrub(
    hass, monkeypatch
):
    from custom_components.lepas.diagnostics import async_get_config_entry_diagnostics

    _patch_ha_setup_io(monkeypatch)
    hass.config.country = "IT"
    vin_upper = "LZZDIAG0000000099"
    vin_lower = vin_upper.lower()
    entry = await _setup_full_entry(hass, vin=vin_upper, entry_id="diag_maint")
    coord = hass.data[DOMAIN][entry.entry_id]

    try:
        await coord.async_update_maintenance(
            last_service_km=15000.0,
            last_service_date="2026-10-01",
            interval_km=20000,
        )
        # Inject synthetic upper+lower VIN echoes in recall fields to verify diagnostics scrub
        with coord._maintenance_lock:
            coord._maintenance_tracker.record_recall_result(
                RecallCheckResult(
                    status="ok",
                    count=1,
                    duration=f"30 min ({vin_upper})",
                    upgrades=(
                        RecallUpgrade(
                            title=f"Campaign {vin_lower}",
                            type_label=f"Recall {vin_upper}",
                        ),
                    ),
                    checked_at="2026-12-16T12:00:00+00:00",
                    error_code=None,
                    provider_country="IT",
                    portal_url=RECALL_PROVIDERS["IT"].portal_url,
                )
            )

        diag = await async_get_config_entry_diagnostics(hass, entry)
        assert "maintenance" in diag
        maint = diag["maintenance"]
        assert maint["service"]["last_service_km"] == 15000.0
        assert maint["service"]["interval_km"] == 20000
        assert maint["recalls"]["recall_check_enabled"] is True
        assert maint["recalls"]["default_recall_enabled"] is True
        assert maint["recalls"]["count"] == 1
        assert isinstance(maint["recalls"]["upgrades"], list)
        assert isinstance(maint["recalls"]["upgrades"][0], dict)

        blob = json.dumps(diag)
        assert vin_upper not in blob
        assert vin_lower not in blob
    finally:
        await hass.config_entries.async_unload(entry.entry_id)
        await hass.async_block_till_done()


def test_translations_services_and_canon_entity_ids_coherence():
    from custom_components.lepas.naming import CANON_ENTITY_ID, ID_PREFIX

    pkg = Path(__file__).resolve().parents[1] / "custom_components" / "lepas"
    for platform, suffix, canon_eid in _TASK3_CANON_ENTITIES:
        assert CANON_ENTITY_ID[(platform, suffix)] == canon_eid
        assert canon_eid == f"{platform}.{ID_PREFIX}_{suffix}"

    strings = json.loads((pkg / "strings.json").read_text(encoding="utf-8"))
    translations = {
        lang: json.loads(
            (pkg / "translations" / f"{lang}.json").read_text(encoding="utf-8")
        )
        for lang in ("it", "en", "nl")
    }
    assert strings["entity"] == translations["en"]["entity"]

    expected_fields = {
        "entry_id",
        "entity_id",
        "last_service_km",
        "last_service_date",
        "interval_km",
        "interval_months",
        "warn_km",
        "warn_days",
    }

    for source_name, payload in [("strings.json", strings), *translations.items()]:
        for platform, suffix, _ in _TASK3_CANON_ENTITIES:
            entry_t = payload["entity"][platform].get(suffix)
            assert isinstance(entry_t, dict) and entry_t.get("name"), (
                f"Missing entity translation {platform}.{suffix} in {source_name}"
            )
        svc = payload["services"].get(SERVICE_UPDATE_MAINTENANCE)
        assert isinstance(svc, dict) and svc.get("name") and svc.get("description")
        assert set(svc.get("fields", {})) == expected_fields

    services_yaml = yaml.safe_load((pkg / "services.yaml").read_text(encoding="utf-8"))
    assert SERVICE_UPDATE_MAINTENANCE in services_yaml
    assert set(services_yaml[SERVICE_UPDATE_MAINTENANCE]["fields"]) == expected_fields
