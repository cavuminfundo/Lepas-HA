"""Pure unit tests for smart charging estimation and schedule resolution."""

from __future__ import annotations

from datetime import UTC, date, datetime
from zoneinfo import ZoneInfo

import fixtures as FX
import pytest
from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.lepas.const import CONF_VIN, DOMAIN
from custom_components.lepas.coordinator import LepasCoordinator
from custom_components.lepas.scheduler import (
    CHARGE_DURATION_STEP_MINUTES,
    CHARGE_WINDOW_MODES,
    DEFAULT_HOME_CHARGE_POWER_KW,
    SMART_24H_WINDOW_MAX_MINUTES,
    SMART_AC_CV_MARGIN_MIN,
    SMART_AC_EFFICIENCY,
    SMART_DC_CV_MARGIN_MIN,
    SMART_DC_EFFICIENCY,
    SMART_MIN_DURATION_MIN,
    DesiredChargePlan,
    SmartChargeEstimate,
    estimate_smart_charge_plan,
    local_schedule_to_utc,
    resolve_desired_charge_schedule,
    select_charge_departure_occurrence,
)


def test_smart_charging_constants_match_contract():
    assert CHARGE_DURATION_STEP_MINUTES == 15
    assert CHARGE_WINDOW_MODES == ("off", "fixed", "smart_departure")
    assert SMART_AC_EFFICIENCY == 0.90
    assert SMART_AC_CV_MARGIN_MIN == 25
    assert SMART_DC_EFFICIENCY == 0.92
    assert SMART_DC_CV_MARGIN_MIN == 30
    assert SMART_MIN_DURATION_MIN == 30
    assert DEFAULT_HOME_CHARGE_POWER_KW == 2.3
    assert SMART_24H_WINDOW_MAX_MINUTES == 23 * 60 + 45


def test_estimate_ac_and_dc_durations():
    ac_80 = estimate_smart_charge_plan(
        soc_pct=80.0,
        degraded_battery=False,
        capacity_kwh=18.4,
        power_kw=2.3,
        charge_kind="ac",
        max_duration_hours=10,
    )
    assert isinstance(ac_80, SmartChargeEstimate)
    assert ac_80.missing_kwh == pytest.approx(3.68)
    assert ac_80.raw_minutes == pytest.approx(131.6667, abs=0.01)
    assert ac_80.duration_minutes == 135
    assert ac_80.fallback_used is False
    assert ac_80.soc_used == 80.0
    assert ac_80.charge_kind == "ac"

    ac_50 = estimate_smart_charge_plan(
        soc_pct=50.0,
        degraded_battery=False,
        capacity_kwh=18.4,
        power_kw=2.3,
        charge_kind="ac",
        max_duration_hours=10,
    )
    assert ac_50.duration_minutes == 300

    ac_10_uncapped = estimate_smart_charge_plan(
        soc_pct=10.0,
        degraded_battery=False,
        capacity_kwh=18.4,
        power_kw=2.3,
        charge_kind="ac",
        max_duration_hours=10,
    )
    assert ac_10_uncapped.raw_minutes == pytest.approx(505.0, abs=0.01)
    assert ac_10_uncapped.duration_minutes == 510

    ac_10_capped = estimate_smart_charge_plan(
        soc_pct=10.0,
        degraded_battery=False,
        capacity_kwh=18.4,
        power_kw=2.3,
        charge_kind="ac",
        max_duration_hours=6,
    )
    assert ac_10_capped.duration_minutes == 510

    ac_99 = estimate_smart_charge_plan(
        soc_pct=99.0,
        degraded_battery=False,
        capacity_kwh=18.4,
        power_kw=2.3,
        charge_kind="ac",
        max_duration_hours=6,
    )
    assert ac_99.duration_minutes == 30
    assert ac_99.fallback_used is False
    assert ac_99.soc_used == 99.0

    ac_99_hour_step = estimate_smart_charge_plan(
        soc_pct=99.0,
        degraded_battery=False,
        capacity_kwh=18.4,
        power_kw=2.3,
        charge_kind="ac",
        max_duration_hours=6,
        step_minutes=60,
    )
    assert ac_99_hour_step.duration_minutes == 60
    assert ac_99_hour_step.fallback_used is False

    ac_min_clamp = estimate_smart_charge_plan(
        soc_pct=98.5,
        degraded_battery=False,
        capacity_kwh=18.4,
        power_kw=40.0,
        charge_kind="ac",
        max_duration_hours=6,
    )
    assert ac_min_clamp.duration_minutes == 30

    dc_80 = estimate_smart_charge_plan(
        soc_pct=80.0,
        degraded_battery=False,
        capacity_kwh=18.4,
        power_kw=24.0,
        charge_kind="dc",
        max_duration_hours=6,
    )
    assert dc_80.raw_minutes == pytest.approx(40.0, abs=0.01)
    assert dc_80.duration_minutes == 45
    assert dc_80.charge_kind == "dc"

    dc_50 = estimate_smart_charge_plan(
        soc_pct=50.0,
        degraded_battery=False,
        capacity_kwh=18.4,
        power_kw=24.0,
        charge_kind="dc",
        max_duration_hours=6,
    )
    assert dc_50.raw_minutes == pytest.approx(55.0, abs=0.01)
    assert dc_50.duration_minutes == 60

    dc_10 = estimate_smart_charge_plan(
        soc_pct=10.0,
        degraded_battery=False,
        capacity_kwh=18.4,
        power_kw=24.0,
        charge_kind="dc",
        max_duration_hours=6,
    )
    assert dc_10.raw_minutes == pytest.approx(75.0, abs=0.01)
    assert dc_10.duration_minutes == 75

    dc_99 = estimate_smart_charge_plan(
        soc_pct=99.5,
        degraded_battery=False,
        capacity_kwh=18.4,
        power_kw=24.0,
        charge_kind="dc",
        max_duration_hours=6,
    )
    assert dc_99.duration_minutes == 30
    assert dc_99.fallback_used is False

    ac_zero_soc = estimate_smart_charge_plan(
        soc_pct=0.0,
        degraded_battery=False,
        capacity_kwh=18.4,
        power_kw=2.3,
        charge_kind="ac",
        max_duration_hours=12,
    )
    assert ac_zero_soc.fallback_used is False
    assert ac_zero_soc.soc_used == 0.0
    assert ac_zero_soc.missing_kwh == pytest.approx(18.4)
    assert ac_zero_soc.duration_minutes == 570


def test_estimate_fallback_on_missing_or_degraded_soc():
    for bad_soc in (None, -5.0, 101.0, True, float("nan"), float("inf")):
        est = estimate_smart_charge_plan(
            soc_pct=bad_soc,  # type: ignore[arg-type]
            degraded_battery=False,
            capacity_kwh=18.4,
            power_kw=2.3,
            charge_kind="ac",
            max_duration_hours=6,
        )
        assert est.fallback_used is True
        assert est.soc_used is None
        assert est.duration_minutes == 360

    degraded = estimate_smart_charge_plan(
        soc_pct=50.0,
        degraded_battery=True,
        capacity_kwh=18.4,
        power_kw=2.3,
        charge_kind="ac",
        max_duration_hours=6,
    )
    assert degraded.fallback_used is True
    assert degraded.soc_used is None
    assert degraded.duration_minutes == 360

    clamped_high = estimate_smart_charge_plan(
        soc_pct=None,
        degraded_battery=False,
        capacity_kwh=18.4,
        power_kw=2.3,
        charge_kind="ac",
        max_duration_hours=15,
    )
    assert clamped_high.duration_minutes == 720

    clamped_low = estimate_smart_charge_plan(
        soc_pct=None,
        degraded_battery=False,
        capacity_kwh=18.4,
        power_kw=2.3,
        charge_kind="ac",
        max_duration_hours=0,
    )
    assert clamped_low.duration_minutes == 30


def test_select_charge_departure_chronological_precedence():
    tz = ZoneInfo("Europe/Rome")
    now = datetime(2026, 11, 26, 20, 0, tzinfo=tz)  # Thursday
    weekly = {5: (True, 8 * 60)}  # Friday 08:00

    # Weekly (08:00) is earlier than quick (10:00) -> weekly wins
    occ_early_w, override_early_w = select_charge_departure_occurrence(
        now, weekly, quick_enabled=True, quick_minutes=10 * 60, clima_duration_min=15
    )
    assert override_early_w is False
    assert occ_early_w is not None
    assert occ_early_w.source == "weekly"
    assert occ_early_w.departure_at == datetime(2026, 11, 27, 8, 0, tzinfo=tz)

    # Quick (07:30) is earlier than weekly (08:00) -> quick wins
    occ, override_active = select_charge_departure_occurrence(
        now, weekly, quick_enabled=True, quick_minutes=7 * 60 + 30, clima_duration_min=15
    )
    assert override_active is True
    assert occ is not None
    assert occ.source == "quick"
    assert occ.departure_at == datetime(2026, 11, 27, 7, 30, tzinfo=tz)

    occ_w, override_w = select_charge_departure_occurrence(
        now, weekly, quick_enabled=False, quick_minutes=10 * 60, clima_duration_min=15
    )
    assert override_w is False
    assert occ_w is not None
    assert occ_w.source == "weekly"
    assert occ_w.departure_at == datetime(2026, 11, 27, 8, 0, tzinfo=tz)

    occ_none, override_none = select_charge_departure_occurrence(
        now, None, quick_enabled=False, quick_minutes=10 * 60, clima_duration_min=15
    )
    assert occ_none is None
    assert override_none is False


def _resolve_base(**overrides) -> DesiredChargePlan:
    tz = ZoneInfo("Europe/Rome")
    params = {
        "now": datetime(2026, 11, 26, 20, 0, tzinfo=tz),
        "mode": "smart_departure",
        "at_home": True,
        "is_plugged": True,
        "charge_state": 0,
        "charge_start_minutes": 23 * 60 + 5,
        "charge_duration_hours": 6,
        "charge_days": [1, 3, 5],
        "weekly": {5: (True, 8 * 60)},
        "quick_enabled": False,
        "quick_minutes": 10 * 60,
        "clima_duration_min": 15,
        "soc_pct": 80.0,
        "degraded_battery": False,
        "capacity_kwh": 18.4,
        "power_kw": 2.3,
        "power_source": "learned_ac",
        "charge_kind": "ac",
    }
    params.update(overrides)
    return resolve_desired_charge_schedule(**params)


def test_resolve_desired_charge_schedule_all_branches():
    p_off = _resolve_base(mode="off", at_home=False, quick_enabled=True)
    assert p_off.action == "noop"
    assert p_off.reason == "mode_off"

    p_unknown = _resolve_base(at_home=None)
    assert p_unknown.action == "noop"
    assert p_unknown.reason == "unknown_location"

    p_away = _resolve_base(at_home=False)
    assert p_away.action == "disable"
    assert p_away.reason == "away_bypass"
    assert p_away.away_bypass_active is True

    p_fixed = _resolve_base(mode="fixed")
    assert p_fixed.action == "enable"
    assert p_fixed.reason == "fixed_home"
    assert p_fixed.start_minutes == 23 * 60
    assert p_fixed.duration_minutes == 360
    assert p_fixed.days == (1, 3, 5)
    assert p_fixed.target_key == "fixed"
    assert p_fixed.quick_override_active is False

    p_fixed_quick = _resolve_base(mode="fixed", quick_enabled=True, quick_minutes=7 * 60 + 30)
    assert p_fixed_quick.action == "enable"
    assert p_fixed_quick.reason == "quick_override"
    assert p_fixed_quick.quick_override_active is True
    # 07:30 - 15m clima - 135m = 05:00 (300m)
    assert p_fixed_quick.start_minutes == 5 * 60
    assert p_fixed_quick.duration_minutes == 135
    assert p_fixed_quick.target_key.startswith("quick:")

    p_smart_quick = _resolve_base(mode="smart_departure", quick_enabled=True, quick_minutes=7 * 60 + 30)
    assert p_smart_quick.action == "enable"
    assert p_smart_quick.reason == "quick_override"
    assert p_smart_quick.quick_override_active is True
    assert p_smart_quick.start_minutes == 5 * 60

    p_smart_weekly = _resolve_base(mode="smart_departure", quick_enabled=False)
    assert p_smart_weekly.action == "enable"
    assert p_smart_weekly.reason == "smart_home"
    assert p_smart_weekly.quick_override_active is False
    # 08:00 - 15m clima - 135m = 05:30 (330m)
    assert p_smart_weekly.start_minutes == 5 * 60 + 30
    assert p_smart_weekly.duration_minutes == 135
    assert p_smart_weekly.days == (5,)
    assert p_smart_weekly.ref_date == date(2026, 11, 27)
    assert p_smart_weekly.target_key.startswith("weekly:")
    assert p_smart_weekly.power_source == "learned_ac"
    assert p_smart_weekly.effective_power_kw == 2.3

    p_no_dep = _resolve_base(weekly=None, quick_enabled=False)
    assert p_no_dep.action == "disable"
    assert p_no_dep.reason == "no_departure_24h"

    tz = ZoneInfo("Europe/Rome")
    # Thursday 20:00 -> Monday 08:00 (smart_start Monday 05:45 -> > 23h45m away)
    p_far = _resolve_base(
        now=datetime(2026, 11, 26, 20, 0, tzinfo=tz),
        weekly={1: (True, 8 * 60)},
    )
    assert p_far.action == "disable"
    assert p_far.reason == "no_departure_24h"

    # Boundary: smart_start at 2026-11-27 19:45, now at 2026-11-26 20:00 -> exactly 23h45m -> allowed!
    p_boundary_ok = _resolve_base(
        now=datetime(2026, 11, 26, 20, 0, tzinfo=tz),
        weekly={5: (True, 22 * 60 + 15)},  # 22:15 - 15m clima - 135m = 19:45 (delta == 23h45m)
    )
    assert p_boundary_ok.action == "enable"
    assert p_boundary_ok.reason == "smart_home"

    # 1 minute past 23h45m -> disable
    p_boundary_over = _resolve_base(
        now=datetime(2026, 11, 26, 19, 59, tzinfo=tz),
        weekly={5: (True, 22 * 60 + 15)},
    )
    assert p_boundary_over.action == "disable"
    assert p_boundary_over.reason == "no_departure_24h"

    # Late plug-in: smart_start 05:45, departure 08:00, plugged at 06:30
    p_late = _resolve_base(now=datetime(2026, 11, 27, 6, 30, tzinfo=tz))
    assert p_late.action == "disable"
    assert p_late.reason == "late_plug_in"

    # Already charged: charge_state == 2 or (soc >= 99 and is_plugged)
    p_done_cs = _resolve_base(charge_state=2, soc_pct=80.0)
    assert p_done_cs.action == "noop"
    assert p_done_cs.reason == "already_charged"

    p_done_soc = _resolve_base(charge_state=0, soc_pct=99.5, is_plugged=True)
    assert p_done_soc.action == "noop"
    assert p_done_soc.reason == "already_charged"

    # Degraded 99.5% must NOT suppress scheduling as already_charged
    p_degraded = _resolve_base(
        charge_state=0,
        soc_pct=99.5,
        degraded_battery=True,
        is_plugged=True,
    )
    assert p_degraded.action == "enable"
    assert p_degraded.fallback_used is True
    assert p_degraded.duration_minutes == 360


def test_smart_start_midnight_and_dst_alignment():
    tz = ZoneInfo("Europe/Rome")
    # Midnight wrap with 15-min floor alignment: departure Fri 00:20, clima 15m -> target 00:05, dur=135m -> raw 21:50 -> floor 21:45 Thu
    p_midnight = _resolve_base(
        now=datetime(2026, 11, 26, 18, 0, tzinfo=tz),
        weekly={5: (True, 20)},
        soc_pct=80.0,
    )
    assert p_midnight.action == "enable"
    assert p_midnight.start_minutes == 21 * 60 + 45
    assert p_midnight.start_minutes % 15 == 0
    assert p_midnight.duration_minutes == 135
    assert p_midnight.ref_date == date(2026, 11, 26)
    assert p_midnight.days == (4,)

    # Spring-forward DST (2026-03-29 Europe/Rome skips 02:00->03:00):
    # Sun 07:00 CEST (05:00 UTC), clima 15m -> target 06:45 CEST (04:45 UTC), soc=50% -> 300m (5h) -> 23:45 UTC Sat = Sun 00:45 CET
    p_spring = _resolve_base(
        now=datetime(2026, 3, 28, 21, 0, tzinfo=tz),
        weekly={7: (True, 7 * 60)},
        soc_pct=50.0,
    )
    assert p_spring.action == "enable"
    assert p_spring.start_minutes == 45
    assert p_spring.start_minutes % 15 == 0
    assert p_spring.ref_date == date(2026, 3, 29)
    assert p_spring.days == (7,)
    utc_min, utc_days = local_schedule_to_utc(
        p_spring.start_minutes, p_spring.days, tz, ref_date=p_spring.ref_date
    )
    assert utc_min == 23 * 60 + 45
    assert utc_days == [6]

    # Fall-back DST (2026-10-25 Europe/Rome repeats 02:00->03:00):
    # Sun 08:00 CET (07:00 UTC), clima 15m -> target 07:45 CET (06:45 UTC), soc=50% -> 300m (5h) -> 01:45 UTC = Sun 02:45 CET (165m)
    p_fall = _resolve_base(
        now=datetime(2026, 10, 24, 21, 0, tzinfo=tz),
        weekly={7: (True, 8 * 60)},
        soc_pct=50.0,
    )
    assert p_fall.action == "enable"
    assert p_fall.start_minutes == 165
    assert p_fall.start_minutes % 15 == 0
    assert p_fall.ref_date == date(2026, 10, 25)
    assert p_fall.days == (7,)
    utc_fall_min, utc_fall_days = local_schedule_to_utc(
        p_fall.start_minutes, p_fall.days, tz, ref_date=p_fall.ref_date
    )
    assert utc_fall_min == 45
    assert utc_fall_days == [7]


def test_charging_active_branch_and_precedence():
    # 1. smart_departure + charge_state=1 -> noop / charging_active by default; enable when allowed
    p_smart_chg = _resolve_base(mode="smart_departure", charge_state=1, soc_pct=60.0)
    assert p_smart_chg.action == "noop"
    assert p_smart_chg.reason == "charging_active"
    assert p_smart_chg.quick_override_active is False

    p_smart_resched = _resolve_base(
        mode="smart_departure",
        charge_state=1,
        soc_pct=60.0,
        allow_reschedule_while_charging=True,
    )
    assert p_smart_resched.action == "enable"
    assert p_smart_resched.reason == "smart_home"

    # 2. quick_override (in fixed or smart_departure) + charge_state=1 -> charging_active unless allowed
    p_quick_chg = _resolve_base(
        mode="fixed",
        quick_enabled=True,
        quick_minutes=7 * 60 + 30,
        charge_state=1,
        soc_pct=60.0,
    )
    assert p_quick_chg.action == "noop"
    assert p_quick_chg.reason == "charging_active"
    assert p_quick_chg.quick_override_active is True

    p_quick_resched = _resolve_base(
        mode="fixed",
        quick_enabled=True,
        quick_minutes=7 * 60 + 30,
        charge_state=1,
        soc_pct=60.0,
        allow_reschedule_while_charging=True,
    )
    assert p_quick_resched.action == "enable"
    assert p_quick_resched.reason == "quick_override"
    assert p_quick_resched.quick_override_active is True

    # 3. Precedence: already_charged wins over charging_active; pure fixed ignores charging_active
    p_full_soc = _resolve_base(
        mode="smart_departure",
        charge_state=1,
        soc_pct=99.0,
        is_plugged=True,
    )
    assert p_full_soc.action == "noop"
    assert p_full_soc.reason == "already_charged"

    p_done_cs2 = _resolve_base(mode="smart_departure", charge_state=2, soc_pct=75.0)
    assert p_done_cs2.action == "noop"
    assert p_done_cs2.reason == "already_charged"

    p_fixed_pure = _resolve_base(
        mode="fixed",
        quick_enabled=False,
        charge_state=1,
        soc_pct=60.0,
    )
    assert p_fixed_pure.action == "enable"
    assert p_fixed_pure.reason == "fixed_home"


def _make_smart_charge_test_coord(
    hass: HomeAssistant,
    monkeypatch,
    *,
    entry_id: str,
) -> tuple[LepasCoordinator, list[tuple[str, dict | None]]]:
    home_lat, home_lon = 45.070312, 7.686856
    hass.states.async_set(
        "zone.home",
        "0",
        {"latitude": home_lat, "longitude": home_lon, "radius": 200},
    )
    entry = MockConfigEntry(
        domain=DOMAIN,
        data={
            CONF_VIN: FX.VIN,
            "tuserid": FX.TUSERID,
            "email": FX.EMAIL,
            "pin": FX.PIN,
        },
        entry_id=entry_id,
    )
    entry.add_to_hass(hass)
    coord = LepasCoordinator(hass, entry)
    sent: list[tuple[str, dict | None]] = []

    async def fake_send(key: str, params: dict | None = None) -> str:
        sent.append((key, params))
        return "ok"

    async def noop_probe(force: bool = False) -> None:
        return None

    monkeypatch.setattr(coord, "async_send_command", fake_send)
    monkeypatch.setattr(coord, "async_probe", noop_probe)
    monkeypatch.setattr(coord._charging_store, "async_delay_save", lambda _fn, _d: None)
    coord.position = {"lat": home_lat, "lon": home_lon}
    return coord, sent


async def test_charging_active_sensors_sync_apply_and_switch(
    hass: HomeAssistant, monkeypatch
) -> None:
    from custom_components.lepas.sensor import (
        LepasNextDepartureSensor,
        LepasScheduledChargingWindowSensor,
    )
    from custom_components.lepas.switch import LepasScheduledChargeSwitch

    rome = ZoneInfo("Europe/Rome")
    hass.config.time_zone = "Europe/Rome"
    now_local = datetime(2026, 11, 26, 20, 0, tzinfo=rome)  # Thursday CET
    monkeypatch.setattr(dt_util, "now", lambda: now_local)
    monkeypatch.setattr(dt_util, "utcnow", lambda: now_local.astimezone(UTC))

    coord, sent = _make_smart_charge_test_coord(
        hass, monkeypatch, entry_id="charging_active_e2e"
    )
    try:
        coord.departure_weekly[5] = (True, 8 * 60)  # Friday 08:00 CET
        coord.charge_duration_hours = 6
        coord.home_charge_power = 2.3
        coord.home_charge_power_auto = False
        coord.set_charge_window_mode("smart_departure", sync_charge=False)
        coord.data = {
            "fields": {
                "chargeGunState": "1",
                "chargeState": "1",
                "dumpEnergy": "60",
                "chargeAppointPlans": "[{'switchStatus': '0', 'startTime': '285', 'timeConsuming': 240, 'cycleData': [5]}]",
            },
            "realtime": {},
            "position": dict(coord.position),
        }

        # 1. Sensors reflect charging_active: _synced_with_car -> None, planned_charge_start -> None
        win_sensor = LepasScheduledChargingWindowSensor(coord)
        win_sensor.hass = hass
        win_attrs = win_sensor.extra_state_attributes
        assert win_attrs["effective_action"] == "noop"
        assert win_attrs["plan_reason"] == "charging_active"
        assert win_attrs["synced_with_car"] is None

        nd_sensor = LepasNextDepartureSensor(coord)
        nd_sensor.hass = hass
        nd_attrs = nd_sensor.extra_state_attributes
        assert nd_attrs["departure_at"] is not None
        assert nd_attrs["planned_charge_start"] is None

        assert coord._last_desired_charge_plan is not None
        assert coord._last_desired_charge_plan.reason == "charging_active"

        # 2. Ordinary tick while charging_active skips cloud commands
        did_tick = await coord._async_sync_charge_desired_locked(trigger="tick", now=now_local)
        assert did_tick is False
        assert sent == []

        # 3. plug_in_home post-bypass with chargeState="1": enable dispatches ricarica_prog_on
        #    without clobbering _last_desired_charge_plan (remains charging_active)
        coord._last_synced_charge_sig = ("disable", None, None, (), "away_bypass")
        did_plugin_enable = await coord._async_sync_charge_desired_locked(
            trigger="plug_in_home", now=now_local
        )
        assert did_plugin_enable is True
        assert len(sent) == 1
        assert sent[0][0] == "ricarica_prog_on"
        assert sent[0][1]["chargeAppointPlans"][0]["switchStatus"] == 1
        assert coord._last_desired_charge_plan.reason == "charging_active"

        # 4. plug_in_home post-bypass with chargeState="1" when plan resolves to disable
        #    (no_departure_24h) must NOT send ricarica_prog_off while actively charging
        sent.clear()
        coord.departure_weekly[5] = (False, 8 * 60)
        coord._last_synced_charge_sig = ("disable", None, None, (), "away_bypass")
        did_plugin_disable = await coord._async_sync_charge_desired_locked(
            trigger="plug_in_home", now=now_local
        )
        assert did_plugin_disable is False
        assert sent == []
        assert coord._last_desired_charge_plan.reason == "charging_active"

        # 5. async_apply_charging_schedule() without overrides evaluates underlying Smart plan
        #    while preserving _last_desired_charge_plan as charging_active
        coord.departure_weekly[5] = (True, 8 * 60)
        await coord.async_apply_charging_schedule()
        assert len(sent) == 1
        assert sent[0][0] == "ricarica_prog_on"
        wire = sent[0][1]["chargeAppointPlans"][0]
        assert wire["switchStatus"] == 1
        assert wire["cycleData"] == [5]
        # 60% -> 40% missing of 18.4 kWh = 7.36 kWh / (2.3*0.9) * 60 + 25 = 238.3m -> 240m
        # 08:00 CET - 10m clima = 07:50 - 240m = 03:50 -> floor 03:45 CET = 02:45 UTC (165m)
        assert wire["timeConsuming"] == 240
        assert wire["startTime"] == 165
        assert coord._last_desired_charge_plan.reason == "charging_active"

        # 6. LepasScheduledChargeSwitch._plan(1) also passes allow_reschedule_while_charging=True
        sw = LepasScheduledChargeSwitch(coord)
        sw.hass = hass
        sw_wire = sw._plan(1)
        assert sw_wire["timeConsuming"] == 240
        assert sw_wire["startTime"] == 165
        assert sw_wire["cycleData"] == [5]
        assert coord._last_desired_charge_plan.reason == "charging_active"

        # 7. TypeError fallback on minimal mock coordinator without kwarg
        calls = []

        class _MinimalCoord:
            vin = "TESTVIN1234567890"
            vehicle_name = "Lepas L8"
            vehicle_brand = "Lepas"
            vehicle_model = "L8"
            charge_start_minutes = 23 * 60
            charge_duration_hours = 6
            charge_days = (1, 2, 3, 4, 5, 6, 7)

            def evaluate_charge_plan(self):
                calls.append("no_kw")
                return DesiredChargePlan(
                    action="enable",
                    reason="smart_home",
                    start_minutes=4 * 60,
                    duration_minutes=240,
                    days=(5,),
                    ref_date=date(2026, 11, 27),
                    target_key="weekly:5:08:00",
                    estimated_duration_min=240,
                    soc_used=60.0,
                    charge_kind="ac",
                    effective_power_kw=2.3,
                    power_source="manual",
                    fallback_used=False,
                    away_bypass_active=False,
                    quick_override_active=False,
                )

            def effective_charge_days(self, days=None):
                return list(days) if days else [1, 2, 3, 4, 5, 6, 7]

            def build_charge_appoint_plan(self, **kwargs):
                return kwargs

        sw_min = LepasScheduledChargeSwitch(_MinimalCoord())
        min_plan = sw_min._plan(1)
        assert calls == ["no_kw"]
        assert min_plan["local_start_minutes"] == 4 * 60
        assert min_plan["duration_minutes"] == 240
        assert min_plan["local_days"] == [5]
    finally:
        coord.async_stop()

