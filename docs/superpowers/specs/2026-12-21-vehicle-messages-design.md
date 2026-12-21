# Vehicle Messages (`vehicleMessage`) Design

Date: 2026-12-21
Status: Implemented

## Goal

Expose Chery/Lepas cloud vehicle inbox notifications (`vehicleMessage`) in Home Assistant as entities and bus events without waking the vehicle (zero 12V battery drain) and without marking messages as read in the official mobile app.

## Architecture

| File | Responsibility |
| --- | --- |
| `custom_components/lepas/core/messages.py` | Pure async HTTP client (no HA imports), text sanitizer, VIN redaction, timestamp normalization, and keyword classifier. Calls `GET /message/v1/message/inbox/inboxs/C/getUnread` and `POST /message/v1/message/inbox/inboxs/C/pagingToC` (`isSetRead: False`, `pageSize: 10`, 256 KiB cap, 15 s timeout). |
| `custom_components/lepas/core/lepas_auth.py` | Extends `_normalize_sig_url()` to strip the `/message/` prefix alongside `/tsp/` and `/marketing/` before request signing. |
| `custom_components/lepas/timers.py` | Registers `VEHICLE_MESSAGES` and `THEFT_ALARM_EXPIRY` timers outside `GRUPPO_POLL` so inbox polling does not wake the car or stop when automatic vehicle polling is off. |
| `custom_components/lepas/coordinator.py` | Loads/saves `Store` (`lepas.<entry_id>.messages`), polls `getUnread` every `120 s` and `pagingToC` every `900 s` (or when unread / unseeded), guards state with dedicated locks, fires `lepas_vehicle_message` only after initial seed, manages the `1800 s` theft alarm window, and resets the alarm on subsequent unlock or engine start. |
| `custom_components/lepas/__init__.py` | Calls `await coordinator.async_start_vehicle_messages()` during setup and `await coordinator.async_flush_messages()` during unload. |
| `custom_components/lepas/diagnostics.py` | Includes `vehicle_messages` from `coordinator.messages_snapshot()` after `async_redact_data(..., TO_REDACT)` and `_scrub_vin()`. |
| `custom_components/lepas/sensor.py` | Always registers `LepasLastVehicleMessageSensor` (`sensor.lepas_last_vehicle_message`), uncapped in availability by `ENTITY_FEATURE_MAP` (`401`). |
| `custom_components/lepas/binary_sensor.py` | Always registers `LepasTheftAlarmBinary` (`binary_sensor.lepas_theft_alarm`, `BinarySensorDeviceClass.SAFETY`), never gated by `401`. |
| `custom_components/lepas/naming.py` | Maps canonical entity IDs using `ID_PREFIX`. |
| `custom_components/lepas/strings.json`, `translations/{en,it,nl}.json` | Entity names for `last_vehicle_message` and `theft_alarm` with identical `strings["entity"]` and `translations["en"]["entity"]`. |

## Contracts

### `coordinator.messages_snapshot() -> dict[str, Any]`

```python
{
    "last_message": {
        "id": str,
        "title": str,
        "content": str,
        "timestamp": str,      # ISO-8601 UTC
        "send_time": int,      # epoch seconds UTC
        "category": str,       # "theft_alarm" | "battery_preheat" | "scheduled_climate" | "other"
        "unread": bool,
        "sender_code": str,
    } | None,
    "recent_messages": list[dict[str, Any]],  # up to 10 items, newest first
    "has_unread": bool,
    "theft_alarm_active": bool,
    "theft_alarm_timestamp": str | None,      # ISO-8601 UTC while active
    "last_sync": str | None,                  # ISO-8601 UTC
}
```

### Home Assistant Event: `lepas_vehicle_message`

Fired once per unseen message discovered after initial seeding:

```python
{
    "id": str,
    "category": str,
    "title": str,
    "content": str,
    "timestamp": str,
    "unread": bool,
}
```

### Entity Semantics

- `sensor.lepas_last_vehicle_message`: `native_value` is `title.strip()[:255]` (HA state length limit) or `None`. Attributes: `category`, `content`, `timestamp`, `unread`, `has_unread`, `recent_messages`, `last_sync`.
- `binary_sensor.lepas_theft_alarm`: `is_on` reflects `theft_alarm_active` (`device_class: safety`). Attributes: `timestamp`, `last_title`, `last_content` (from the latest `theft_alarm` entry in `recent_messages`).
- Theft alarm auto-resets via `THEFT_ALARM_EXPIRY` after `1800 s` (`THEFT_ALARM_ACTIVE_WINDOW_S`) or in `_maybe_reset_theft_alarm()` when `doorLock` or `engineState` transitions `False -> True` with an event timestamp `>= _theft_alarm_send_time`.

## Sanitization & Classification

- Splits `content` on `|` (keeps lead segment, matching official app `dealContent`).
- Unescapes HTML entities, removes HTML tags and control characters, collapses whitespace.
- Redacts the configured VIN (case-insensitive) and generic 17-char alphanumeric VIN-shaped tokens containing both letters and digits as `**REDACTED**`.
- Normalizes epoch seconds/milliseconds (rejects booleans, non-finite, negative values).
- Classifies into `theft_alarm`, `battery_preheat`, `scheduled_climate`, or `other` (IT/EN/DE keywords plus `senderCode` / `attributeStr` values).

## Antibody Compliance & Controlled Exceptions

- **`AB-LEP-001` (controlled exception)**: As an accessory inbox endpoint, `_async_poll_vehicle_messages()` never raises `ConfigEntryAuthFailed` so core telemetry and commands keep running. Token reads/refreshes are serialized under `_messages_refresh_lock`; HTTP `403` never triggers a token refresh (treated as WAF/gateway rejection). Polling is cloud-only and never sends `wake_up` commands.
- **`AB-LEP-002`**: Canonical IDs use `ID_PREFIX = "lepas"`. All message text is VIN-redacted before storage, bus events, or entity state; diagnostics pass `messages_snapshot()` through `async_redact_data(..., TO_REDACT)` and `_scrub_vin()`.
- **`AB-LEP-003`**: `lepas_auth._normalize_sig_url()` strips `/message/` alongside `/tsp/` and `/marketing/` so request signatures match the APK contract.
- **`AB-LEP-004`**: `wake._access_token` and `wake._refresh_token_detail` execute via `hass.async_add_executor_job`, preserving `user_id` metadata and atomic `token.json` locking.
- **`AB-LEP-007`**: Uses dedicated `_messages_lock` (plus async `_messages_http_lock` / `_messages_refresh_lock`), never nested with `_state_lock` and never calling `_auto_e_sveglia()` under lock.

## Account Behavior (`authorizeType`)

- **Owner (`authorizeType: 0`)**: Cloud inbox populates `vehicleMessage` records normally.
- **Secondary / shared (`authorizeType: 1`)**: Chery/Lepas cloud does not populate `vehicleMessage` for delegated accounts; endpoints succeed with an empty inbox and zero errors.

## Test Strategy

- `tests/test_messages.py` (backend unit & coordinator integration): sanitization, VIN redaction, timestamp normalization, category classification, `/message/` signature normalization, HTTP 401 single-refresh vs HTTP 403 no-refresh, response size cap, initial seed suppression, event firing, theft alarm expiry and unlock/engine reset, store persistence, and diagnostics redaction.
- `tests/test_entity_count.py`: expects `binary_sensor = 29`, `sensor = 58`, `TOTALE_ATTESO = 162` (both source arithmetic and real setup count with no duplicate `unique_id`).
- Static/contract checks (no full suite run in worker): JSON validity, `strings["entity"] == translations["en"]["entity"]`, `naming.py` syntax/mapping, and `py_compile` / `ruff` on touched Python files.
