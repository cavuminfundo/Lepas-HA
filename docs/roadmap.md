# Lepas — Project Roadmap & Milestones

> **Target Platform**: Lepas L8 (`com.chery.eu.lepas` / Chery EU)  
> **Target Integration**: Home Assistant Custom Integration (`custom_components/lepas`)

---

## Phase 0: Workspace Scaffolding & Golden Rules (✅ Completed)
- [x] Initial repository structure and workspace doctor verification (`workspace_doctor.py`).
- [x] VCS exclusions: `.gitignore` and `.stignore` configured for virtualenvs, caches, secrets, and APK captures.
- [x] Archetype classification: `backend` (`python`, `homeassistant`) registered via `pyproject.toml`.
- [x] Agent router configuration: `.agents/AGENTS.md` with Ponytail Ladder, Antislop, Zero Secrets, and SDD rules.
- [x] Lessons learned repository initialized: `.agents/memory/lessons.md` with Chery EU context.
- [x] Comprehensive architectural and implementation specifications.

---

## Phase 1: Chery EU / `com.chery.eu.lepas` API Discovery & Auth Flow (✅ Completed)
- [x] Decompilation and static traffic analysis of `com.chery.eu.lepas` APK package:
  - Base API domain and regional EU gateway endpoints identified (`https://eu-lepas.cheryinternational.com/api`, Tenant `3000011`, Channel `1`, Country `1`).
  - Cryptographic signing keys, TSP console host, and mTLS client certificate bundle mapped.
  - Network security configuration and TLS pinning parameters verified.
- [x] Authentication and Session Reverse Engineering:
  - Documented login exchange (Email OTP, SMS OTP, and Username/Password via ROPC).
  - Token issuance format (JWT access token + refresh token rotation mechanism).
  - Session expiry intervals and serialized refresh request schema.
- [x] Endpoint and Telemetry Schema Mapping:
  - Vehicle status querying: battery SoC, remaining electric/fuel range, odometer, tire pressure.
  - State boundaries: door locks, windows, trunk/hood closures, charging state.
  - Remote control commands: lock, unlock, climate start/stop, defrost, seat heating, charging toggle.
  - GPS tracking telemetry schema.

---

## Phase 2: Async Python API Client & Unit Tests (✅ Completed)
- [x] Asynchronous Python client implementation (`custom_components/lepas/core/`):
  - Session injection accepting standard `aiohttp.ClientSession`.
  - Serialized token refresh mechanism guarded by `asyncio.Lock` in `session.py`.
  - Exponential backoff with jitter on HTTP 429 and transient 5xx server responses.
  - Strong typed data models for telematics states using Python standard `dataclasses`.
- [x] Unit Test Suite (`tests/`):
  - Mocked HTTP fixtures for authentication success, expired token renewal, and invalid credential handling.
  - Serialization tests verifying no parallel refresh calls are emitted.
  - Error translation tests mapping HTTP status codes to domain-specific exceptions.

---

## Phase 3: Home Assistant Custom Integration & Rebranding (✅ Completed)
- [x] Systemic Rebranding to `custom_components/lepas`:
  - `DOMAIN = "lepas"` and integration named `"Lepas Connect"`.
  - Complete rename of all classes (`LepasConfigFlow`, `LepasOptionsFlow`, `LepasCoordinator`, `LepasEntity`, `LepasOptimisticMixin`).
  - Core modules restructured: `core/login_lepas.py`, `core/lepas.py`, `core/lepas_auth.py`, `lovelace/lepas-card.js`.
- [x] Native Defaults & Preset Configuration:
  - `DEFAULT_PRESET = PRESET_LEPAS_EU` with `DEFAULTS` pointing to Lepas Europe endpoints.
  - Config flow fix: `self._apply_preset(self._data)` wired in `async_step_login_password`.
- [x] Entity Migration & Prefix Normalization:
  - `ID_PREFIX = "lepas"` established as default.
  - Support for prefix normalization in `_async_migrate_entity_ids` and `entity.py` to prevent orphaned entities across upgrades.
- [x] Entity Platform Implementations:
  - `sensor.py`: SoC, range, odometer, tire pressures.
  - `binary_sensor.py`: Doors, trunk, charging connection status.
  - `device_tracker.py`: Real-time vehicle GPS location.
  - `lock.py`: Remote door lock and unlock control.
  - `switch.py`: Charging control switch, seat/wheel heaters.
  - `climate.py`: Cabin HVAC pre-conditioning.
- [x] Quality Gates & Packaging:
  - Full test suite passing 100% (730/730 tests passed).
  - HACS compliance manifest (`hacs.json`).
  - Diagnostics with strict VIN and token masking.

---

## Phase 4: Field Testing & Live Vehicle Validation (Current Focus)
- [ ] Field verification with live Lepas L8 vehicle account.
- [ ] Live telemetry push monitoring and CAN-bus parameter calibration.

---

## Phase 5: Solar / Green Surplus Charging & Safety Guardrail (📋 Planned)
> **Design Spec**: [2026-11-28-solar-charging-design.md](file:///./docs/superpowers/specs/2026-11-28-solar-charging-design.md)

- [ ] **5.1 Motore Solar Charging & Guardrail PHEV (`solar_charging.py`)**:
  - Macchina a stati isolata (`idle_unplugged`, `away_bypass`, `waiting_solar`, `charging_solar`, `forcing_grid`, `manual_boost`, `completed`) su comandi nativi `ricarica_start` / `ricarica_stop` a potenza fissa appresa.
  - Calcolo surplus netto con 3 schemi sensori (`grid_meter` con `invert_sign`, `solar_and_house`, `solar_only` + baseload), supporto opzionale batteria di accumulo domestica, media mobile 60s e isteresi anti-nuvole (`180s` start / `300s` stop / `600s` cooldown).
  - Guardrail di sicurezza PHEV legato alle partenze programmate (`next_departure_occurrence`): pavimento `15%` (soglia termico) + riserva `5%` pre-clima, target in `km` EV o `%` SoC e calcolo del Punto di Non Ritorno ($T_{\text{force}}$) per forzare da rete solo l'energia mancante (nessun prelievo da rete senza partenza attiva).
- [ ] **5.2 Auto-Discovery HA Energy, Entità & Coordinator**:
  - Auto-discovery a 3 livelli da HA Energy + `EntityRegistry` (sensori `power` e `battery` fratelli sullo stesso dispositivo) + catalogo sensori `power` con lettura live in `W`.
  - Estensione di `select.lepas_charge_window_mode` con l'opzione `"solar"` (disabilitando `chargeAppointControl` nativo) e creazione entità `lepas_solar_*` (`sensor.lepas_solar_charging_state`, `sensor.lepas_solar_surplus`, `switch.lepas_solar_guardrail`, `select.lepas_solar_guardrail_unit`, `number.lepas_solar_guardrail_target_km`, `number.lepas_solar_guardrail_target_soc`, `number.lepas_solar_guardrail_reserve_pct`, `select.lepas_solar_grid_profile`, `number.lepas_solar_max_grid_import`, `button.lepas_solar_boost`).
  - Servizio validato `lepas.configure_solar_charging` sincronizzato con `LepasOptionsFlow` e `LepasCoordinator`.
- [ ] **5.3 Card dedicata `lepas-solar-card.js` & integrazione `lepas-card.js`**:
  - Card standalone ES2019 (`custom:lepas-solar-card`, registrata in `__init__.py` e `window.customCards`) con stato live, flusso FV, guardrail `km`/`%`, 3 preset parlanti Sole/Rete (`100% Sole`, `Bilanciato`, `Sole + Rete`) e sezione espandibile di configurazione/auto-discovery sensori.
  - Aggiornamento minimale di `lepas-card.js` per supportare `"solar"` nel selettore modalità con box riassuntivo compatto nel tab Ricarica.
- [ ] **5.4 Test Suite & Validazione sul campo**:
  - Unit test completi (`tests/test_solar_charging.py`), test di integrazione HA/coordinator/servizi e test JS/ES2019 (`tests/lepas_solar_card.test.mjs`, `tests/test_lovelace_card.py`).
  - Taratura dal vivo delle soglie di isteresi e del bilancio energetico su impianto fotovoltaico reale con Lepas L8.
