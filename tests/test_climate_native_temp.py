"""Test TDD per la migrazione di LepasClimate alle proprietà native_* (HA Core 2027.11)."""

from __future__ import annotations

import importlib
from unittest.mock import AsyncMock, MagicMock

import homeassistant.components.climate as ha_climate
import pytest
from homeassistant.const import UnitOfTemperature

import custom_components.lepas.climate as climate_mod

_DEPRECATED_CLIMATE_ATTRS = (
    "_attr_temperature_unit",
    "temperature_unit",
    "_attr_target_temperature",
    "target_temperature",
    "_attr_current_temperature",
    "current_temperature",
)


def _make_coord() -> MagicMock:
    coord = MagicMock()
    coord.climate_limits.return_value = (16.0, 30.0, 0.5)
    coord.data = {"fields": {}, "realtime": {}}
    coord.climate_target_temp = None
    coord.clima_duration = 15
    coord.async_send_command = AsyncMock()
    coord.async_add_listener.return_value = lambda: None
    return coord


@pytest.mark.asyncio
async def test_lepas_climate_uses_native_api_on_ha_2026_11_plus() -> None:
    """Su HA >= 2026.11 LepasClimate usa _attr_native_temperature_unit e native_target_temperature."""
    real_climate_entity = ha_climate.ClimateEntity
    deprecated_hits: list[tuple[str, str]] = []

    class _FakeNativeClimateEntity(real_climate_entity):
        native_temperature_unit: str | None = None

        @property
        def native_target_temperature(self) -> float | None:
            return None

        def __init_subclass__(cls, **kwargs) -> None:
            super().__init_subclass__(**kwargs)
            for attr in _DEPRECATED_CLIMATE_ATTRS:
                if attr in cls.__dict__:
                    deprecated_hits.append((cls.__name__, attr))

    ha_climate.ClimateEntity = _FakeNativeClimateEntity
    try:
        reloaded = importlib.reload(climate_mod)
        cls = reloaded.LepasClimate

        assert deprecated_hits == []
        assert "_attr_native_temperature_unit" in cls.__dict__
        assert "_attr_temperature_unit" not in cls.__dict__
        assert "native_target_temperature" in cls.__dict__
        assert "target_temperature" not in cls.__dict__

        coord = _make_coord()
        ent = cls(coord)
        ent.async_write_ha_state = MagicMock()

        assert ent._attr_native_temperature_unit == UnitOfTemperature.CELSIUS
        assert ent.native_target_temperature == 21.0

        await ent.async_set_temperature(temperature=23.5)
        assert ent.native_target_temperature == 23.5
        assert coord.climate_target_temp == 23.5

        coord.data["realtime"] = {"frontSetTempLeft": 24.0}
        ent._handle_coordinator_update()
        assert ent.native_target_temperature == 24.0
        assert coord.climate_target_temp == 24.0
    finally:
        ha_climate.ClimateEntity = real_climate_entity
        importlib.reload(climate_mod)


@pytest.mark.asyncio
async def test_lepas_climate_legacy_fallback_on_ha_pre_2026_11() -> None:
    """Su HA < 2026.11 LepasClimate mantiene il fallback compatibile."""
    reloaded = importlib.reload(climate_mod)
    cls = reloaded.LepasClimate

    assert "_attr_temperature_unit" in cls.__dict__
    assert "target_temperature" in cls.__dict__

    coord = _make_coord()
    ent = cls(coord)
    ent.async_write_ha_state = MagicMock()

    assert ent.temperature_unit == UnitOfTemperature.CELSIUS
    assert ent.target_temperature == 21.0

    await ent.async_set_temperature(temperature=22.5)
    assert ent.target_temperature == 22.5

    coord.data["realtime"] = {"frontSetTempLeft": 25.0}
    ent._handle_coordinator_update()
    assert ent.target_temperature == 25.0
