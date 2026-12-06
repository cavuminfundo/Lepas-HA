"""Climate: clima avanzato Lepas (preclimatizzazione con temperatura impostabile).

Sostituisce il vecchio interruttore clima a 21° fisso: ora si imposta la temperatura
desiderata (16–30 °C) e l'auto la applica (riscalda o raffredda fino al setpoint).
Usa il comando `airControl` (lo stesso, verificato dal vivo, che faceva partire il
clima fisso), variando `temperature` e la durata `times` (da number.lepas_climate_duration).

Modello HA: un'unica climate entity con modi OFF / HEAT_COOL (= l'auto porta l'abitacolo
al setpoint scaldando o raffreddando) + un solo cursore di temperatura. Lo stato
acceso/spento arriva dalla telemetria `frontHVACState`; dopo un comando si mostra subito
lo stato target (ottimistico) finché non arriva un nuovo dato dall'auto.

I sedili riscaldati/ventilati e gli sbrinamenti restano interruttori separati (switch.py):
così accendere il clima NON tocca lo stato dei sedili.
"""
from __future__ import annotations

import time

from homeassistant.components.climate import (
    ENTITY_ID_FORMAT,
    ClimateEntity,
    ClimateEntityFeature,
    HVACMode,
)
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import ATTR_TEMPERATURE, UnitOfTemperature
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.entity_platform import AddEntitiesCallback
from homeassistant.helpers.restore_state import RestoreEntity

from .const import (
    CAMPO_CLIMA,
    CLIMA_MAX_DEFAULT,
    CLIMA_MIN_DEFAULT,
    CLIMA_STEP_DEFAULT,
    DOMAIN,
    OPT_MAX_S,
    entity_allowed,
)
from .entity import LepasEntity, field_on

# Ripiego di default. Il range VERO della vettura, quando il backend lo dichiara in queryList,
# arriva da `coordinator.climate_limits()`.
MIN_TEMP = CLIMA_MIN_DEFAULT
MAX_TEMP = CLIMA_MAX_DEFAULT
DEFAULT_TEMP = 21.0


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry, add: AddEntitiesCallback) -> None:
    coord = hass.data[DOMAIN][entry.entry_id]
    if entity_allowed(coord, "climate", "climate"):
        add([LepasClimate(coord)])


_HAS_NATIVE_TEMP_API = hasattr(ClimateEntity, "native_temperature_unit") and hasattr(
    ClimateEntity, "native_target_temperature"
)


class LepasClimate(LepasEntity, ClimateEntity, RestoreEntity):
    """Clima dell'auto: ON (HEAT_COOL) al setpoint scelto / OFF, via airControl."""

    if _HAS_NATIVE_TEMP_API:
        _attr_native_temperature_unit = UnitOfTemperature.CELSIUS
    else:
        _attr_temperature_unit = UnitOfTemperature.CELSIUS
    _attr_hvac_modes = [HVACMode.OFF, HVACMode.HEAT_COOL]
    _attr_supported_features = (
        ClimateEntityFeature.TARGET_TEMPERATURE
        | ClimateEntityFeature.TURN_ON
        | ClimateEntityFeature.TURN_OFF
    )
    # Valori di ripiego a livello di classe: le istanze li rimpiazzano con quelli dichiarati
    # dal backend per la vettura (vedi __init__), quando li dichiara.
    _attr_min_temp = MIN_TEMP
    _attr_max_temp = MAX_TEMP
    _attr_target_temperature_step = CLIMA_STEP_DEFAULT
    _attr_icon = "mdi:air-conditioner"
    _enable_turn_on_off_backwards_compatibility = False

    def __init__(self, coord) -> None:
        super().__init__(coord, "Lepas Clima", "climate", entity_id_format=ENTITY_ID_FORMAT)
        lo, hi, step = coord.climate_limits()
        self._attr_min_temp = lo
        self._attr_max_temp = hi
        self._attr_target_temperature_step = step
        self._target = min(hi, max(lo, DEFAULT_TEMP))
        self._last_rt_temp: float | None = None
        coord.climate_target_temp = self._target
        self._opt_on: bool | None = None
        self._opt_anchor = None
        self._opt_at: float | None = None

    async def async_added_to_hass(self) -> None:
        await super().async_added_to_hass()
        last = await self.async_get_last_state()
        if last is not None:
            t = last.attributes.get(ATTR_TEMPERATURE)
            try:
                if t is not None:
                    self._target = min(self._attr_max_temp, max(self._attr_min_temp, float(t)))
            except (TypeError, ValueError):
                pass
        self._sync_target_from_realtime()
        self.coordinator.climate_target_temp = self._target

    # ── stato ──
    def _live_on(self) -> bool | None:
        return field_on(self.coordinator.data.get("fields", {}).get(CAMPO_CLIMA))

    def _rt_target_temp(self) -> float | None:
        """Legge la temperatura target reale da `realtime` se valida nel range clima."""
        rt = self.coordinator.data.get("realtime")
        if not isinstance(rt, dict):
            return None
        raw = rt.get("frontSetTempLeft")
        if raw is None:
            raw = rt.get("frontSetTempRight")
        if raw is None:
            return None
        try:
            val = float(raw)
        except (TypeError, ValueError):
            return None
        if not (self._attr_min_temp <= val <= self._attr_max_temp):
            return None
        return round(val, 1)

    def _sync_target_from_realtime(self) -> None:
        """Allinea il setpoint HA quando l'auto riporta una nuova temperatura in `realtime`."""
        if self._opt_on is not None:
            return
        rt_temp = self._rt_target_temp()
        if rt_temp is not None and rt_temp != self._last_rt_temp:
            self._last_rt_temp = rt_temp
            self._target = rt_temp
            self.coordinator.climate_target_temp = rt_temp

    if _HAS_NATIVE_TEMP_API:

        @property
        def native_target_temperature(self) -> float:
            return self._target

    else:

        @property
        def target_temperature(self) -> float:
            return self._target

    @property
    def hvac_mode(self) -> HVACMode:
        on = self._opt_on
        if on is None:
            on = self._live_on()
        return HVACMode.HEAT_COOL if on else HVACMode.OFF

    @property
    def extra_state_attributes(self) -> dict[str, object] | None:
        fn = getattr(self.coordinator, "is_car_in_use", None)
        if not callable(fn):
            return None
        return {"car_in_use": bool(fn())}

    def _handle_coordinator_update(self) -> None:
        # L'ottimismo si annulla quando arriva la verità sul CAMPO del clima, non a un
        # messaggio qualsiasi: le conferme di `airControl` osservate non portano alcun campo
        # di stato, e annullando su quelle la card tornava OFF con il clima acceso — dopodiché
        # l'utente ripremeva, che è come nascono i comandi accavallati. Stessa regola del
        # mixin degli altri attuatori (`entity.LepasOptimisticMixin`), riscritta qui perché
        # questa entità non lo eredita; il tetto temporale evita che, se il campo non
        # arrivasse mai, la card resti per sempre su un valore mai confermato.
        data = self.coordinator.data or {}
        new_msg = data.get("last_seen") != self._opt_anchor
        msg = data.get("msg_fields") or {}
        rejected = data.get("cmd_rejected_fields") or ()
        climate_truth = new_msg and (
            CAMPO_CLIMA in msg
            or CAMPO_CLIMA in rejected
            or bool(data.get("cmd_rejected_other"))
        )
        expired = self._opt_at is not None and (time.monotonic() - self._opt_at) > OPT_MAX_S
        if self._opt_on is not None and (climate_truth or expired):
            self._opt_on = None
            self._opt_anchor = None
            self._opt_at = None
        self._sync_target_from_realtime()
        super()._handle_coordinator_update()

    def _set_optimistic(self, on: bool) -> None:
        self._opt_on = on
        self._opt_anchor = self.coordinator.data.get("last_seen")
        self._opt_at = time.monotonic()
        self.async_write_ha_state()

    # ── comandi ──
    def _params(self) -> dict:
        dur = int(getattr(self.coordinator, "clima_duration", 15) or 15)
        return {"temperature": f"{self._target:.1f}", "times": str(dur)}

    async def _send(self, key: str, on: bool) -> None:
        self._set_optimistic(on)
        # `finally` e non solo `except`: la cancellazione del task (`CancelledError`, che
        # deriva da `BaseException`) lasciava la card bloccata sullo stato ottimistico.
        # Stesso rimedio di `entity._run_command` e della coda comandi del coordinator.
        inviato = False
        try:
            await self.coordinator.async_send_command(key, self._params())
            inviato = True
        except Exception as err:  # noqa: BLE001
            raise HomeAssistantError(f"Comando clima non riuscito: {err}") from err
        finally:
            if not inviato:
                self._opt_on = None
                self.async_write_ha_state()

    async def async_set_hvac_mode(self, hvac_mode: HVACMode) -> None:
        if hvac_mode == HVACMode.OFF:
            await self._send("clima_off", False)
        else:
            await self._send("clima_on", True)

    async def async_turn_on(self) -> None:
        await self._send("clima_on", True)

    async def async_turn_off(self) -> None:
        await self._send("clima_off", False)

    async def async_set_temperature(self, **kwargs) -> None:
        temp = kwargs.get(ATTR_TEMPERATURE)
        if temp is None:
            return
        self._target = min(self._attr_max_temp, max(self._attr_min_temp, float(temp)))
        self.coordinator.climate_target_temp = self._target
        # se il clima è già acceso, riapplica subito il nuovo setpoint; altrimenti
        # memorizza soltanto (verrà usato alla prossima accensione).
        if self.hvac_mode != HVACMode.OFF:
            await self._send("clima_on", True)
        else:
            self.async_write_ha_state()
