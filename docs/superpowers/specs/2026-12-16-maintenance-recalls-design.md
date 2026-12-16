# Design Spec — Sezione Manutenzione, Promemoria Tagliando e Verifica Richiami VIN

- **Data**: 2026-12-16
- **Stato**: Proposta in revisione (Architectural — Approccio A approvato in brainstorming)
- **Ambito**: Backend (`core/recalls.py`, `maintenance.py`, `coordinator.py`, `timers.py`, `__init__.py`, `const.py`, `naming.py`, `diagnostics.py`, entità HA, `services.yaml`, `strings.json`, `translations/*.json`) + Lovelace Card (`custom_components/lepas/lovelace/lepas-card.js`) + Test Python/JS.

---

## 1. Obiettivo e Contesto

L'integrazione **Lepas** (`custom_components/lepas`) recupera già al login il numero di telaio (`VIN`, sempre disponibile su `coordinator.vin` / `entry.data["vin"]`) e l'odometro live (`sensor.lepas_odometer`), ma non offre ancora:

1. **Verifica automatica di richiami e aggiornamenti ufficiali in officina** tramite VIN.
   - Sul sito ufficiale **Lepas Italia** (`https://www.lepasautoitalia.com/controlla-veicolo/`, gestito da Chery Italy S.r.l.) è esposto un endpoint REST JSON pubblico senza CAPTCHA (`POST https://www.lepasautoitalia.com/wp-json/oj-vin/v1/check`, plugin `oj-vin-lookup`).
   - Al momento della stesura, nessun altro portale europeo Lepas (`lepasauto.co.uk`, `lepasauto.de`, `lepasinternational.com`, ecc.) espone un endpoint equivalente. L'architettura deve quindi essere predisposta a provider per paese (`RECALL_PROVIDERS`), attiva di default solo per il mercato italiano e sempre commutabile dall'utente.
2. **Promemoria tagliando programmato (km + tempo)** con reset rapido e parametri modificabili.
   - L'API mobile Chery EU (`com.chery.eu.lepas`) non espone endpoint o campi di scadenza/reset manutenzione. Il calcolo viene gestito localmente con persistenza su Home Assistant `Store` (stesso pattern di `consumption.py` e `charging_stats.py`) usando `sensor.lepas_odometer` e la data locale HA.
3. **Sezione Manutenzione in `lepas-card.js`**:
   - Modale dedicata `maintenanceDialog` (stesso pattern di `statsDialog`) apribile da un pulsante nell'header hero e cliccando gli avvisi automatici nella `warnsRow`.

### Fuori ambito (YAGNI)
- Nessuna modifica alla card compatta `lepas-summary-card.js`.
- Nessuna nuova piattaforma `date.py` né esplosione di 6+ entità `number`/`date` di configurazione: la modifica dei parametri avviene tramite un unico servizio HA `lepas.update_maintenance` invocato dalla modale (o dalle automazioni).
- Nessuna notifica persistente proprietaria HA: le entità `binary_sensor` e `sensor` standard coprono nativamente dashboard e notifiche mobile HA.

---

## 2. Architettura e Componenti

```
┌────────────────────────────────────────────────────────────────────────────┐
│                           LepasCoordinator                                 │
│  ┌──────────────────────────┐    ┌──────────────────────────────────────┐  │
│  │ core/recalls.py (async)  │    │ maintenance.py (pure Python)         │  │
│  │ POST /wp-json/oj-vin/v1/ │    │ MaintenanceTracker + Store v1        │  │
│  │ check via HA clientsess. │    │ (lock dedicato _maintenance_lock)    │  │
│  └────────────┬─────────────┘    └──────────────────┬───────────────────┘  │
│               │ TimerRegistry: RECALL_CHECK (24h)   │ odometer + midnight  │
│               └─────────────────┬───────────────────┘ (_departure_tick_cb) │
│                                 ▼                                          │
│          Entità HA (8) + Servizio lepas.update_maintenance                 │
└─────────────────────────────────┬──────────────────────────────────────────┘
                                  ▼
              lepas-card.js (warnsRow + header btn + maintDialog)
```

### 2.1 Client Richiami (`custom_components/lepas/core/recalls.py`)

Modulo async isolato, senza accesso al cloud Chery né al veicolo (zero impatto su sessione OAuth e batteria 12V).

- **Costanti e Provider**:
  - `VIN_RE = re.compile(r"^[A-HJ-NPR-Z0-9]{17}$")`
  - `RECALL_PROVIDERS: dict[str, RecallProvider]`:
    - `"IT"`: `endpoint = "https://www.lepasautoitalia.com/wp-json/oj-vin/v1/check"`, `portal_url = "https://www.lepasautoitalia.com/controlla-veicolo/"`, `country = "IT"`.
  - `RECALL_CHECK_INTERVAL_S = 86400` (24 ore)
  - `RECALL_STARTUP_DELAY_S = 30` (primo check differito solo se cache assente o più vecchia di 24h)
  - `RECALL_MANUAL_COOLDOWN_S = 300` (5 minuti tra check manuali)
  - `RECALL_RATE_LIMIT_BACKOFF_S = 21600` (6 ore su HTTP 429 o `code == "rate_limited"`)
  - `RECALL_HTTP_TIMEOUT_S = 15`
- **Dataclass `RecallUpgrade`** (`title: str`, `type_label: str | None`) e **`RecallCheckResult`**:
  - `status: Literal["ok", "invalid_vin", "rate_limited", "error"]`
  - `count: int | None` (`>= 0` quando `status == "ok"`, altrimenti `None`)
  - `duration: str | None` (stringa sanitizzata max 80 char)
  - `upgrades: tuple[RecallUpgrade, ...]` (max 20 elementi, `title` max 160 char, `type_label` max 40 char)
  - `checked_at: str` (ISO-8601 UTC)
  - `error_code: str | None` (es. `"invalid_vin"`, `"rate_limited"`, `"http_502"`, `"timeout"`, `"network"`, `"invalid_json"`)
  - `provider_country: str` (`"IT"`)
  - `portal_url: str`
- **Funzione `async_check_recalls(session: aiohttp.ClientSession, vin: str, provider: RecallProvider) -> RecallCheckResult`**:
  - Normalizza `clean_vin = vin.strip().upper()`. Se non rispetta `VIN_RE`, ritorna immediatamente `status="invalid_vin"`, `error_code="invalid_vin"` senza chiamare la rete.
  - Esegue `POST provider.endpoint` con header `{"Content-Type": "application/json", "Accept": "application/json"}` e JSON `{"vin": clean_vin}` tramite `async_get_clientsession(hass)` e `aiohttp.ClientTimeout(total=15)`.
  - Parsing fail-closed:
    - HTTP 429 oppure JSON `code == "rate_limited"` → `status="rate_limited"`, `error_code="rate_limited"`.
    - JSON `code == "invalid_vin"` → `status="invalid_vin"`, `error_code="invalid_vin"`.
    - HTTP non-2xx o `success` non booleano/False o payload non-dict → `status="error"`, `error_code=f"http_{resp.status}"` (o `"invalid_payload"`).
    - `success is True`: legge `count = int(data.get("count", 0))` (rifiuta `bool` o negativi → `status="error"`), `duration` stringa opzionale, `upgrades` lista opzionale filtrando voci con `title` non vuoto.
  - **Privacy (Invariante `AB-LEP-002`)**: nessuna riga di log o campo di `RecallCheckResult` contiene mai `vin` o parti di `vin`.

### 2.2 Tracker Manutenzione & Cache Richiami (`custom_components/lepas/maintenance.py`)

Modulo pure-Python senza dipendenze da Home Assistant (stesso pattern di `consumption.py`), testabile in totale isolamento.

- **Costanti di default e limiti validati**:
  - `DEFAULT_INTERVAL_KM = 15000` (`1000..100000`)
  - `DEFAULT_INTERVAL_MONTHS = 12` (`1..60`)
  - `DEFAULT_WARN_KM = 1000` (`0..10000`)
  - `DEFAULT_WARN_DAYS = 30` (`0..180`)
  - `MAX_LAST_SERVICE_KM = 2_000_000` (`0..2_000_000`)
- **Schema `Store` v1 (`lepas.<entry_id>.maintenance`, PII-free)**:
  ```json
  {
    "version": 1,
    "last_service_km": 0.0,
    "last_service_date": null,
    "interval_km": 15000,
    "interval_months": 12,
    "warn_km": 1000,
    "warn_days": 30,
    "recall_enabled": null,
    "recall_cache": {
      "count": 0,
      "duration": null,
      "upgrades": [],
      "last_ok_at": "2026-12-16T20:00:00+00:00",
      "last_attempt_at": "2026-12-16T20:00:00+00:00",
      "check_status": "ok",
      "error_code": null,
      "provider_country": "IT",
      "portal_url": "https://www.lepasautoitalia.com/controlla-veicolo/"
    }
  }
  ```
  - `recall_enabled: None` significa "segui il default del mercato dell'entry"; `True`/`False` è l'override esplicito dell'utente.
  - `load_dict(raw)` è totalmente resiliente: valida ogni campo indipendentemente, ignora valori corrotti o `bool` usati come `int`, applicando i default sicuri senza sollevare eccezioni.
- **Calcolo deterministico `MaintenanceSnapshot = tracker.evaluate(odometer_km: float | None, today: date)`**:
  - **Odometro valido**: numerico finito (non `bool`) `> 0`. Se non valido/assente, `km_remaining = None`, `next_service_km = round(last_service_km + interval_km)`, `km_progress_pct = None`.
  - **Con odometro valido**:
    - `next_service_km = round(last_service_km + interval_km)`
    - `km_remaining = round(next_service_km - odometer_km)` (può essere negativo se superato)
    - `km_due_state`: `"overdue"` se `km_remaining <= 0`, `"due_soon"` se `km_remaining <= warn_km`, altrimenti `"ok"`.
    - `km_progress_pct = clamp(round(((odometer_km - last_service_km) / interval_km) * 100, 1), 0.0, 100.0)`.
  - **Tempo**:
    - Se `last_service_date` è `None`: `next_service_date = None`, `days_remaining = None`, `date_due_state = None`, `days_progress_pct = None`.
    - Se `last_service_date` è `YYYY-MM-DD` valida:
      - `next_service_date = add_months(last_date, interval_months)` (clampando il giorno a `calendar.monthrange(y, m)[1]`, es. 31 gen + 1 mese → 28/29 feb, 29 feb 2024 + 12 mesi → 28 feb 2025).
      - `days_remaining = (next_service_date - today).days` (può essere negativo se superato).
      - `date_due_state`: `"overdue"` se `days_remaining <= 0`, `"due_soon"` se `days_remaining <= warn_days`, altrimenti `"ok"`.
      - `total_days = max(1, (next_service_date - last_date).days)`; `days_progress_pct = clamp(round(((today - last_date).days / total_days) * 100, 1), 0.0, 100.0)`.
  - **Stato aggregato (`status` e `due_reason`)**:
    - Priorità: `"overdue"` > `"due_soon"` > `"ok"` > `"unknown"`.
    - `due_reason`: `"both"` se sia km che data sono in `"overdue"`/`"due_soon"` (allo stato vincente o entrambi scaduti/in scadenza), `"km"` se solo km, `"date"` se solo data, `None` se `"ok"` o `"unknown"`.
    - `is_due = status in ("due_soon", "overdue")`.
- **Conservazione ultimo esito richiami su errore**:
  - `record_recall_result(res: RecallCheckResult)` aggiorna sempre `last_attempt_at`, `check_status`, `error_code`, `provider_country`, `portal_url`.
  - Solo quando `res.status == "ok"` aggiorna `count`, `duration`, `upgrades`, `last_ok_at`. In caso di `rate_limited` o `error`, i dati dell'ultimo controllo riuscito restano preservati (nessun falso azzeramento né flicker).

### 2.3 Integrazione in `LepasCoordinator`, `TimerRegistry`, `__init__.py` e `diagnostics.py`

- **`timers.py`**:
  - Aggiunge costante `RECALL_CHECK = "recall_check"`.
  - **NON** entra in `GRUPPO_POLL`: il controllo richiami non tocca l'auto e resta governato esclusivamente da `recall_check_enabled` e da `TimerRegistry.close()` all'unload.
- **Default paese IT nel coordinator**:
  - `_default_recall_enabled() -> bool`: `True` se `preset == PRESET_LEPAS_EU` (o default) **e** almeno una tra `hass.config.country == "IT"`, `entry.data.get(CONF_AREA_CODE) == "39"`, `entry.data.get(CONF_LANGUAGE) == "it-IT"` è vera; `False` altrimenti.
  - `recall_check_enabled` legge `tracker.recall_enabled` se non `None`, altrimenti `_default_recall_enabled()`.
- **Lock e Ciclo di Vita (`coordinator.py`)**:
  - Nuovo lock dedicato `self._maintenance_lock = threading.Lock()` (mai annidato con `_state_lock`, `_hv_lock`, `_consumption_lock`, `_charging_lock`).
  - `self._maintenance_store = Store(hass, 1, f"{DOMAIN}.{entry.entry_id}.maintenance")`.
  - `async_start()` chiama `await self.async_load_maintenance()` e poi `self._arm_recall_timer()` (se `recall_check_enabled` è `True`):
    - Se l'ultimo controllo riuscito (`last_ok_at`) è assente o vecchio di `>= 24h`, schedula un primo check one-shot tra 30s (`RECALL_STARTUP_DELAY_S`); altrimenti schedula il prossimo check al tempo residuo fino alle 24h (minimo 60s).
  - Alla fine di ogni check riuscito schedula il prossimo a +24h; su `rate_limited` schedula a +6h (`RECALL_RATE_LIMIT_BACKOFF_S`); su errore rete/HTTP schedula a +6h (evitando retry stretti).
  - `async_set_recall_check_enabled(enabled: bool)`: aggiorna `tracker`, salva immediatamente su `Store`, arma o cancella `RECALL_CHECK` in `TimerRegistry` (se abilitato e cache stale, esegue un check differito o immediato asincrono) e notifica i listener.
  - `async_check_recalls_now(force: bool = False)`: usato da `button.lepas_check_recalls`. Funziona anche se `switch.lepas_recall_check` è OFF (verifica one-shot su richiesta esplicita senza riattivare il timer 24h), protetto da un lock async `self._recall_http_lock` (evita richieste sovrapposte) e dal cooldown manuale `RECALL_MANUAL_COOLDOWN_S = 300` (se chiamato entro 5 min dall'ultimo tentativo, solleva `HomeAssistantError` con il tempo residuo).
  - `async_record_service()`: legge l'odometro live da `_current_odometer_km()`; se non disponibile (`None` o `<= 0`), solleva `HomeAssistantError` chiaro invitando a usare la modifica manuale o aggiornare la telemetria; altrimenti aggiorna `last_service_km = round(odo, 1)` e `last_service_date = local_today`, salva immediatamente su `Store` e chiama `async_update_listeners()`.
  - `async_update_maintenance(**kwargs)`: valida e applica modifiche parziali su `MaintenanceTracker`, salva immediatamente su `Store` e chiama `async_update_listeners()`.
  - **Cambio giorno a mezzanotte**: `_departure_tick_cb` include già `now.date()` in `tick_ui_sig` e notifica i listener al cambio data; `sensor.lepas_service_remaining_days` e `binary_sensor.lepas_service_due` si aggiornano quindi automaticamente a mezzanotte anche ad auto spenta e con `poll_enabled = False`.
  - **Unload (`__init__.py`)**: dopo `await coord.async_stop()`, chiama `await coord.async_flush_maintenance()`.
- **Servizio HA `lepas.update_maintenance` (`__init__.py` + `services.yaml`)**:
  - Schema Voluptuous accetta `entry_id` (opzionale), `entity_id` (opzionale, risolto via `entity_registry` → `config_entry_id` per supportare multi-veicolo dalla card senza esporre `entry_id`), e i campi opzionali `last_service_km`, `last_service_date` (stringa `YYYY-MM-DD` oppure `""`/`null` per rimuoverla), `interval_km`, `interval_months`, `warn_km`, `warn_days`.
  - Validazione esplicita nell'handler: confronta i valori effettivi risultanti (nuovo valore se passato, altrimenti valore persistito corrente) e su valori fuori range, formato data non valido, `warn_km >= interval_km` o `warn_days >= interval_months * 31` solleva `ServiceValidationError` chiaro.
  - Registrato in `_async_register_services` e rimosso in `_async_unregister_services`.
- **Diagnostica (`diagnostics.py`)**:
  - Esporta la sezione `maintenance` (parametri configurati + snapshot senza VIN + `recalls` senza VIN), comunque filtrata da `_scrub_vin` e `async_redact_data`.

### 2.4 Entità Home Assistant (8 nuove entità, tutte `ID_PREFIX = "lepas"`)

Tutte registrate in `naming.py` (`CANON_ENTITY_ID`) con `unique_id = f"{coordinator.vin}_{suffix}"` e traduzioni in `strings.json`, `translations/it.json`, `translations/en.json` (e `nl.json` se presente).

| Piattaforma | Entity ID canonico | `unique_id` suffix | Categoria | Valore / Comportamento | Attributi principali |
|---|---|---|---|---|---|
| `binary_sensor` | `binary_sensor.lepas_recalls_pending` | `recalls_pending` | `DIAGNOSTIC` (`PROBLEM`) | `True` se `count > 0`, `False` se `count == 0`, `None` (`unknown`) se attivo ma mai verificato; `available = False` se disattivo e senza cache | `count`, `duration`, `upgrades`, `last_checked`, `check_status`, `provider_country`, `portal_url` |
| `sensor` | `sensor.lepas_recalls_count` | `recalls_count` | `DIAGNOSTIC` | Intero `count` (`None` se attivo ma mai verificato; `available = False` se disattivo e senza cache) | `duration`, `upgrades`, `last_ok_at`, `last_attempt_at`, `check_status`, `error_code`, `provider_country`, `portal_url`, `recall_enabled` |
| `switch` | `switch.lepas_recall_check` | `recall_check` | `CONFIG` | ON/OFF controllo automatico richiami (default ON se IT) | `provider_country`, `default_enabled` |
| `button` | `button.lepas_check_recalls` | `check_recalls` | `CONFIG` | Esegue `async_check_recalls_now()` (cooldown 5 min) | — |
| `binary_sensor` | `binary_sensor.lepas_service_due` | `service_due` | `DIAGNOSTIC` (`PROBLEM`) | `True` se `status in ("due_soon", "overdue")`, `False` se `"ok"`, `None` se `"unknown"` | `status`, `due_reason`, `km_remaining`, `days_remaining` |
| `sensor` | `sensor.lepas_service_remaining_km` | `service_remaining_km` | — (`DISTANCE`, `km`) | `km_remaining` (anche negativo se scaduto; `None` senza odometro) | `status`, `due_reason`, `next_service_km`, `last_service_km`, `interval_km`, `warn_km`, `km_progress_pct`, `days_remaining`, `next_service_date`, `last_service_date`, `interval_months`, `warn_days`, `days_progress_pct` |
| `sensor` | `sensor.lepas_service_remaining_days` | `service_remaining_days` | — (`DURATION`, `d`) | `days_remaining` (anche negativo se scaduto; `None` se `last_service_date` assente) | `status`, `next_service_date`, `last_service_date`, `interval_months`, `warn_days` |
| `button` | `button.lepas_record_service` | `record_service` | `CONFIG` | Registra tagliando effettuato oggi all'odometro attuale | — |

---

## 3. UI Lovelace Card (`custom_components/lepas/lovelace/lepas-card.js`)

Strict ES2019 (zero `?.`, zero `??`, stesso stile/CSS custom properties di `statsDialog` e `confirmDialog`), traduzioni complete in **`it`**, **`en`** e **`nl`**.

1. **Pulsante header hero**:
   - In `.hero-meta`, accanto al pulsante `statsBtn` (`open_stats`), nuovo pulsante icona chiave inglese (`data-action-id="open_maintenance"`, `data-bind="maintBtn"`, con pallino di stato colorato ambra/rosso se `recalls_pending` o `service_due` è attivo).
   - Visibile quando almeno una delle entità di manutenzione/richiami è presente in `hass.states`.
2. **Avvisi cliccabili in `warnsRow`**:
   - Se `binary_sensor.lepas_recalls_pending == "on"`: chip di avviso rosso (es. IT: *"1 richiamo officina"* / *"N richiami officina"*, EN: *"1 dealer recall"*, NL: *"1 terugroepactie"*) con `data-action-id="open_maintenance"`.
   - Se `binary_sensor.lepas_service_due == "on"`:
     - se `status === "overdue"`: chip rosso (*"Tagliando scaduto"*),
     - se `status === "due_soon"`: chip ambra (es. *"Tagliando tra 850 km"* oppure *"Tagliando tra 18 giorni"* in base a `due_reason`),
     - con `data-action-id="open_maintenance"`.
   - Il click su chip con `data-action-id="open_maintenance"` apre `maintenanceDialog` invece di `more-info`.
   - I nuovi controlli di manutenzione **non** sono bloccati da `car_in_use` (come `open_stats`/`wake_car`, sono operazioni locali/informative, rispetto `AB-LEP-016`).
3. **Modale `<dialog class="maint-dialog" data-bind="maintDialog">`**:
   - Posizionata nel DOM **prima di `confirmDialog`** così la conferma di reset si sovrappone correttamente nel top-layer (stesso ciclo vita `_openMaintDialog` / `_closeMaintDialog` / `_bindMaintDialog` / backdrop click / `Escape` di `statsDialog`).
   - **Blocco 1 — Richiami e aggiornamenti officina**:
     - Badge stato (verde / rosso / neutro se spento, mai verificato o errore) + conteggio interventi + durata stimata + eventuale lista `upgrades` (`title` + `type_label`) con escape HTML sicuro (`textContent` / `escHtml`).
     - Meta: data/ora ultimo controllo + link sicuro (`target="_blank" rel="noopener noreferrer"`) al portale ufficiale Lepas Italia + nota esplicita se il provider attivo è IT.
     - Controlli: toggle `switch.lepas_recall_check` + pulsante **"Verifica ora"** (`button.lepas_check_recalls`) con stato pending e feedback errore inline (es. cooldown 5 min).
   - **Blocco 2 — Tagliando programmato**:
     - Header con badge stato (*OK* / *In scadenza* / *Scaduto*).
     - Due righe con barra di avanzamento:
       - **Chilometri**: km residui (o *"+X km oltre scadenza"*), target `next_service_km`, barra colorata in base allo stato.
       - **Tempo**: giorni residui (o *"Scaduto da X giorni"*) + data target `next_service_date`, oppure testo guida *"Imposta la data dell'ultimo tagliando o immatricolazione"* se `last_service_date` è assente.
     - Pulsante **"Segna tagliando effettuato"**: apre `confirmDialog` (*"Registrare il tagliando oggi a X km?"*) e alla conferma chiama `button.press` su `button.lepas_record_service` (disabilitato con nota chiara se odometro non disponibile).
     - Pannello `<details>` richiudibile **"Impostazioni e ultimo tagliando"**:
       - Campi input (`last_service_km`, `last_service_date`, `interval_km`, `interval_months`, `warn_km`, `warn_days`), protetti da `syncInputVal` quando l'input ha focus o è pending (`AB-LEP-020`), + pulsante **"Salva"** che invoca `lepas.update_maintenance` passando `entity_id: <sensor.lepas_service_remaining_km>` e feedback di salvataggio/errore.

---

## 4. Strategia di Test (Falsificabili)

1. **`tests/test_recalls.py`** (nuovo):
   - Validazione VIN (`invalid_vin` con I/O/Q o lunghezza != 17 non effettua chiamate HTTP).
   - Parsing risposta `count=0`, `count=1` con `duration` e `upgrades`, `count=2`, payload malformati/non-JSON, `bool` come `count`.
   - Gestione `HTTP 429` / `code="rate_limited"` (backoff 6h), timeout/errore rete (preserva cache precedente).
   - Privacy: verifica che il VIN non compaia mai in `caplog` né nel dict serializzato di `RecallCheckResult`.
2. **`tests/test_maintenance.py`** (nuovo):
   - Calcoli puri `MaintenanceTracker`: auto nuova (`last_service_km=0`), `due_soon` per km, `due_soon` per giorni, `overdue` per km/giorni/entrambi, `last_service_date=None` (nessun falso allarme temporale), `add_months` su fine mese (31 gen, 29 feb anno bisestile), validazione input/range, resilienza `load_dict` su JSON corrotto, `record_service` e `update`.
   - Integrazione coordinator + `Store` + entità: caricamento/salvataggio/flush all'unload, default `recall_check` per IT vs non-IT, timer `RECALL_CHECK` escluso da `GRUPPO_POLL` e cancellato su `close()`, cooldown manuale 5 min, servizio `lepas.update_maintenance` (risoluzione via `entry_id`, `entity_id` multi-auto, errori di validazione), cambio giorno in `_departure_tick_cb`, redazione VIN in `diagnostics.py`.
3. **`tests/lepas_card.test.mjs`** (estensione):
   - Presenza/apertura/chiusura `maintDialog` (pulsante header, backdrop, `Escape`, rebuild DOM).
   - Chip in `warnsRow` per richiami e tagliando (`due_soon`/`overdue`) cliccabili verso `maintDialog`, invariati anche con `car_in_use = true`.
   - Flusso conferma `Segna tagliando effettuato` (`confirmDialog` sopra `maintDialog` + `button.press`).
   - Form impostazioni: protezione focus, chiamata `lepas.update_maintenance` con `entity_id`, traduzioni `it`/`en`/`nl`, zero sintassi post-ES2019.
4. **Lint & Qualità**:
   - `uv run --with pytest pytest -q --tb=short --maxfail=2`
   - `uv run ruff check custom_components/ tests/` e `uv run ruff format --check custom_components/ tests/`
   - `node --test tests/lepas_card.test.mjs`
