# Design Spec — Distinzione Aggiornamenti/Richiami (`typeLabel`), Jitter + Backoff e Nota Portale

- **Data**: 2026-12-17
- **Stato**: Approvato in chat dall'utente (Architectural)
- **Ambito**:
  - Backend: `custom_components/lepas/core/recalls.py`, `custom_components/lepas/coordinator.py`
  - Frontend: `custom_components/lepas/lovelace/lepas-card.js` (strict ES2019, i18n `it`/`en`/`nl`)
  - Test: `tests/test_recalls.py`, `tests/test_maintenance.py`, `tests/lepas_card.test.mjs`

---

## 1. Contesto e Problemi Rilevati

Dall'analisi diretta del client ufficiale `oj-vin-lookup.js?ver=1.6.4` su `lepasautoitalia.com/controlla-veicolo/` e del codice `v1.39.0` sono emersi tre punti da migliorare:

1. **Bug parsing `typeLabel` e terminologia troppo allarmistica**:
   - L'endpoint `/wp-json/oj-vin/v1/check` restituisce `upgrades: [{ title, typeLabel }]` in **camelCase**, ma `recalls.py` leggeva solo `type_label` e `type`, scartando `typeLabel` (`None`).
   - Anche un bollettino software (`TSB - Aggiornamenti CIR, DMC e FCM T1G PHEV`) veniva etichettato in rosso come *"1 richiamo officina"*, inducendo a pensare a un richiamo meccanico/di sicurezza.
2. **Distribuzione carico server e retry automatico**:
   - Lo startup delay fisso (`30 s`) e il rinnovo esatto a `24 h` possono creare micro-picchi sincronizzati dopo release o riavvii di massa; inoltre gli errori di rete/5xx aspettavano subito `6 h` fisse come un `429 rate_limited`.
3. **Portale ufficiale e aspettativa changelog**:
   - `oj-vin-lookup.js` non legge parametri URL (`?vin=` non supportato, oltre al rischio privacy di esporre il VIN nella cronologia/log HTTP) e la pagina ha `data-show-details="0"` (mostra meno dettagli dell'API). La modale HA espone già l'intero payload ufficiale: serve chiarirlo brevemente accanto al link esterno.

---

## 2. Requisiti Funzionali e Tecnici

### 2.1 Parser `typeLabel` e costanti jitter/backoff (`custom_components/lepas/core/recalls.py`)

- In `async_check_recalls`, risolvere il tipo con priorità:
  1. `item.get("typeLabel")` (camelCase reale dell'API `oj-vin/v1/check`),
  2. fallback `item.get("type_label")`,
  3. fallback `item.get("type")`.
  Sanitizzare sempre con `_sanitize_text(..., _MAX_UPGRADE_TYPE_LEN, vin_pattern)` (`AB-LEP-002`).
- Costanti di scheduling e retry:
  - `RECALL_CHECK_INTERVAL_S = 86400` (invariata)
  - `RECALL_CHECK_JITTER_S = 7200` (jitter `0..2 h` sul ciclo 24h)
  - `RECALL_STARTUP_DELAY_S = 30` (invariata, minimo allo startup)
  - `RECALL_STARTUP_JITTER_S = 270` (jitter `0..270 s` → finestra `30 s .. 5 min`)
  - `RECALL_ERROR_BACKOFF_STEPS_S = (3600, 10800, 21600)` (retry progressivo `1 h → 3 h → 6 h` su errori transienti `status == "error"`)
  - `RECALL_RATE_LIMIT_BACKOFF_S = 21600` (invariata, `6 h` base su `rate_limited`)
  - `RECALL_ERROR_JITTER_S = 900` (jitter `0..15 min` sui backoff di errore/rate-limit)
- Helper puro `compute_recall_jitter_s(max_jitter_s: float) -> float`:
  - Restituisce `0.0` se `max_jitter_s <= 0`, altrimenti `random.uniform(0.0, float(max_jitter_s))`.

### 2.2 Jitter e Retry Progressivo (`custom_components/lepas/coordinator.py`)

- Stato in-memory in `LepasCoordinator.__init__`: `self._recall_error_streak: int = 0` (non persistito nello `Store`, YAGNI/Ponytail).
- `_compute_recall_timer_delay(self, now: datetime | None = None) -> float`:
  - Se `last_ok_dt is None` o `age >= RECALL_CHECK_INTERVAL_S`:
    `float(RECALL_STARTUP_DELAY_S) + compute_recall_jitter_s(RECALL_STARTUP_JITTER_S)`.
  - Altrimenti:
    `max(60.0, float(RECALL_CHECK_INTERVAL_S) - max(0.0, age)) + compute_recall_jitter_s(RECALL_CHECK_JITTER_S)`.
- In `async_check_recalls_now(...)`:
  - Su `res.status in ("ok", "invalid_vin")`: azzera `self._recall_error_streak = 0` e arma `RECALL_CHECK` a `RECALL_CHECK_INTERVAL_S + compute_recall_jitter_s(RECALL_CHECK_JITTER_S)`.
  - Su `res.status == "rate_limited"`: imposta `self._recall_error_streak = len(RECALL_ERROR_BACKOFF_STEPS_S)` e arma `RECALL_CHECK` a `RECALL_RATE_LIMIT_BACKOFF_S + compute_recall_jitter_s(RECALL_ERROR_JITTER_S)`.
  - Su `res.status == "error"`: seleziona `step = RECALL_ERROR_BACKOFF_STEPS_S[min(self._recall_error_streak, len(RECALL_ERROR_BACKOFF_STEPS_S) - 1)]`, incrementa `self._recall_error_streak` fino a `len(RECALL_ERROR_BACKOFF_STEPS_S)`, e arma `RECALL_CHECK` a `step + compute_recall_jitter_s(RECALL_ERROR_JITTER_S)`.
- **Lock & Teardown invariants**: nessun nuovo lock; `_recall_http_lock` e `_maintenance_lock` restano separati e mai annidati con `_state_lock`/`_hv_lock`; su `self._timers.closing` nessun timer viene armato; l'ultimo risultato valido in cache resta preservato in caso di errore/rate-limit.

### 2.3 Classificazione UI e Nota Portale (`custom_components/lepas/lovelace/lepas-card.js`)

Strict ES2019 (zero `?.`, zero `??`), i18n completa in `it`, `en`, `nl`.

- **Helper puro `classifyRecallCampaigns(upgrades, count)`**:
  - Per ogni voce `{ title, typeLabel }`, valuta `typeLabel` (con fallback su `type_label`) e `title` in minuscolo:
    - `"recall"` se matcha `/\b(richiam[oi]|recall|terugroep[a-z]*|sicurezz[a-z]*|safety)\b/i`
    - altrimenti `"update"` se matcha `/\b(tsb|aggiornament[oi]|update[s]?|software|firmware|ota|bollettin[oi]|service\s+bulletin)\b/i`
    - altrimenti `"campaign"`.
  - Aggregazione (fail-safe):
    - Se `upgrades.length === 0`:
      - se `count > 0` → `{ kind: "campaign", severity: "alert" }` (rosso/coral prudenziale);
      - se `count === 0` o `count == null` (nessun dato / cache assente) → `{ kind: "campaign", severity: "none" }`.
    - Se `count > upgrades.length` (lista parziale o troncata a 20 voci) → `{ kind: "campaign", severity: "alert" }` (impedisce il downgrade ad ambra se esistono campagne non classificate).
    - Se tutte le voci sono `"recall"` → `{ kind: "recall", severity: "alert" }` (rosso/coral).
    - Se almeno una voce è `"recall"` (mix) → `{ kind: "campaign", severity: "alert" }` (rosso/coral).
    - Se tutte le voci sono `"update"` → `{ kind: "update", severity: "warn" }` (ambra).
    - Altrimenti (voci non-recall generiche o mix update+generico) → `{ kind: "campaign", severity: "warn" }` (ambra).
- **Coerenza visiva** (`warnsRow`, `maintBtnDot`, `maintRecallBadge`):
  - `resolveMaintenanceViewModel` legge `uItem.type_label` con fallback difensivo `uItem.typeLabel`, calcola `recallKind` e `recallSeverity`.
  - Chip `warnsRow`:
    - `kind === "recall"` → `maintWarnRecallOne` / `maintWarnRecallMany` (`amber: false`, rosso)
    - `kind === "update"` → `maintWarnUpdateOne` / `maintWarnUpdateMany` (`amber: true`, ambra)
    - `kind === "campaign"` → `maintWarnCampaignOne` / `maintWarnCampaignMany` (`amber: severity !== "alert"`)
  - `maintBtnDot` (pallino su chiave inglese): `is-alert` (rosso) se `(recallPendingOn && recallSeverity === "alert") || serviceStatus === "overdue"`, altrimenti `is-warn` (ambra) se `recallPendingOn || serviceDueOn`.
  - `maintRecallBadge` nella modale: `is-coral` se `recallSeverity === "alert"`, `is-amber` se `recallSeverity === "warn"`, con testo coerente con `recallKind`.
- **Nota portale ufficiale (`maintProviderNoteIt` / `maintProviderNoteGeneric`)**:
  - Chiarisce in una frase concisa (IT/EN/NL) che i dettagli mostrati nella modale sono già l'intero output dell'API ufficiale e che il portale web non mostra changelog aggiuntivi né accetta il VIN nell'URL.

---

## 3. Vincoli e Fuori Ambito (YAGNI)

- Nessuna modifica allo schema `Store` v1 in `maintenance.py` né alle entità HA (`unique_id`, `entity_id` invariati).
- Nessun iframe, nessun VIN nell'URL del portale, nessun pulsante copia VIN negli appunti (non richiesto).
- Nessuna modifica a `lepas-summary-card.js` (salvo bump versione al release).
- Tutti i test devono essere falsificabili (verifica diretta su `async_check_recalls`, `LepasCoordinator`, `classifyRecallCampaigns` e DOM della card, zero mock tautologici).
