# Solar / Green Surplus Charging & Safety Guardrail — Design Spec

> **Stato**: Approvata in brainstorming (`2026-11-28`) — Pronta per pianificazione implementativa  
> **Target Integration**: `custom_components/lepas` (Lepas L8 PHEV — Chery EU)  
> **Modalità finestra**: `"solar"` in `select.lepas_charge_window_mode`  
> **Card dedicata**: `custom_components/lepas/lovelace/lepas-solar-card.js` (`custom:lepas-solar-card`)

---

## 1. Obiettivo & Perimetro

Affiancare alla ricarica immediata (`switch.lepas_charging`) e alle modalità programmate (`fixed`, `smart_departure`) una nuova modalità **Solar / Green** (`"solar"`) che massimizzi l'autoconsumo fotovoltaico domestico senza mai lasciare l'utente a corto di autonomia elettrica quando ha una partenza programmata.

### Vincoli reali della piattaforma Lepas L8 (`com.chery.eu.lepas`)
- L'API cloud Chery EU espone **esclusivamente** comandi binari di avvio/arresto (`ricarica_start` / `ricarica_stop` su `chargeStartStopControl`) e di finestra programmata (`chargeAppointControl`), senza controllo di corrente (A), potenza (kW) o target SoC (%) sul veicolo.
- Di conseguenza il controllo solare opera a **potenza fissa appresa** (`effective_home_power_kw` da `ChargingStatsTracker` / `number.lepas_home_charge_power`), compensando l'assenza di modulazione continua tramite **isteresi temporale/di potenza anti-nuvole**, **media mobile** e **cooldown minimo** tra commutazioni.
- Ogni comando cloud attraversa `LepasCoordinator.async_send_command` sotto `self._cmd_gate` (settle `15s`, wake cooldown `A07900` `60s`, `smsAwaken` `300s`).
- Fuori dalla zona domestica (`in_zona_casa() is False`), la modalità `"solar"` esegue `away_bypass` e non interrompe né comanda mai ricariche su colonnine pubbliche.
- All'ingresso in modalità `"solar"`, la programmazione nativa dell'auto (`chargeAppointControl`) viene disabilitata (`action="disable"` in `scheduler.py`) per evitare conflitti fra timer di bordo e motore solare.

---

## 2. Architettura del Motore (`solar_charging.py` + `LepasCoordinator`)

### 2.1 Isolamento del modulo puro
La logica decisionale risiede in un nuovo modulo puro e deterministico `custom_components/lepas/solar_charging.py` (seguendo il pattern architetturale già adottato per `scheduler.py`, `charging_stats.py` e `consumption.py`), privo di chiamate HTTP/HA dirette e testabile in completo isolamento.

`LepasCoordinator` orchestra il motore:
1. Sottoscrive i cambi di stato dei sensori configurati tramite `async_track_state_change_event` e aggiorna periodicamente la valutazione anche sul tick da `60s`.
2. Costruisce lo snapshot immutabile di input (`SolarEvalInput`: stato `plugged`, `in_home_zone`, `soc`, `charge_state`, `home_power_kw`, `ev_consumption_kwh_100km`, `battery_capacity_kwh`, `next_departure`, letture di potenza in W, SoC accumulo domestico eventuale, timestamp monotonic/UTC).
3. Invoca `evaluate_solar_charging(...)` ottenendo `SolarDecision` (stato operativo, azione desiderata `start` / `stop` / `none`, reason, timer anti-nuvole residui, stato guardrail, `SoC_min`, `T_force`).
4. Traduce l'azione in `ricarica_start` o `ricarica_stop` tramite `async_send_command`, rispettando `_cmd_gate` e i guardrail 12V.

### 2.2 Macchina a Stati (`sensor.lepas_solar_charging_state`)
| Stato | Significato | Azione sul veicolo |
| :--- | :--- | :--- |
| `idle_unplugged` | Cavo non collegato (`plugged is False`) o modalità finestra diversa da `"solar"` | Nessuna |
| `away_bypass` | Veicolo fuori da `zone.home` (`in_zona_casa() is False`) | Nessuna (non interferisce con colonnine esterne) |
| `waiting_solar` | Collegata a casa, surplus insufficiente e Guardrail non ancora al punto di non ritorno | `ricarica_stop` (se in carica automatica precedente) |
| `charging_solar` | Surplus netto confermato oltre la soglia di isteresi | `ricarica_start` (carica fino al 100% gratis finché c'è sole) |
| `forcing_grid` | Guardrail attivo: `now >= T_force` e `SoC < SoC_min` | `ricarica_start` forzato da rete solo fino a `SoC_min` (+2% isteresi) |
| `manual_boost` | L'utente ha forzato manualmente la carica (`button.lepas_solar_boost` o `switch.lepas_charging` ON) | Sospende gli stop automatici solari fino allo scollegamento cavo o stop manuale |
| `completed` | Batteria al 100% (`chargeState == "2"` o `SoC >= 100%`) | Nessuna / completata |

**Regola `manual_boost`**: se il conducente attiva manualmente la ricarica mentre è in modalità `"solar"`, il motore entra in `manual_boost` e non interrompe la sessione per mancanza di sole; lo stato si resetta automaticamente allo scollegamento del cavo (`plugged -> False`) o allo stop manuale.

---

## 3. Calcolo Surplus Netto, Isteresi Anti-Nuvole & Accumulo Domestico

### 3.1 Tre modalità sorgente sensore supportate
Tutti i valori in ingresso vengono normalizzati in **Watt (`W`)** gestendo sia `W` sia `kW` in base all'attributo `unit_of_measurement` e scartando stati `unavailable`/`unknown`/non finiti.

1. **Meter rete bidirezionale (`grid_power`)** *(Consigliato — primario)*:
   - Un solo sensore che misura lo scambio con la rete (`> 0` = prelievo/import, `< 0` = immissione/export).
   - Flag booleano `invert_sign`: se attivo (es. sensori che riportano l'export come valore positivo o usano convenzione inversa), il motore applica $P_{\text{grid}} = -P_{\text{raw}}$.
2. **Produzione FV + Consumo casa (`solar_power` + `house_power`)**:
   - Calcola $P_{\text{grid}} = P_{\text{house}} - P_{\text{solar}}$.
   - Flag `house_includes_ev_load` (default `True` se il consumo totale è misurato a monte dell'auto): quando l'auto sta caricando e il consumo casa non include la presa auto, il calcolo aggiunge $P_{\text{home}}$ al fabbisogno prima del confronto per evitare falsi stop/start.
3. **Sola produzione FV (`solar_power`)**:
   - Calcola $P_{\text{grid}} = P_{\text{baseload}} - P_{\text{solar}}$, usando un `house_baseload_w` stimato configurabile (default `400 W`).

### 3.2 Supporto opzionale Batteria di Accumulo Domestica
- Campi opzionali: `home_battery_soc_entity` (`sensor.*` con `device_class: battery`, `%`) e soglia `home_battery_min_soc` (default `80%`, intervallo `10–100%`).
- **Comportamento**: disattivo finché `home_battery_soc_entity` non è configurato (con solo meter di rete, il surplus verso rete compare naturalmente quando l'accumulo è pieno o al limite di carica). Quando configurato:
  - Se `home_battery_soc < home_battery_min_soc` e non c'è effettiva esportazione verso rete sopra soglia, il motore non avvia la carica solare (o applica il consenso allo stop) per preservare la batteria domestica.
  - Se `home_battery_soc >= home_battery_min_soc` (con isteresi `-5%` sullo stop), il motore consente il contributo dell'accumulo solo dentro i limiti del prelievo/surplus configurato, evitando comunque di scaricare la batteria di casa sotto soglia.

### 3.3 Anti-Oscillazione, Isteresi & Protezione Cloud/12V
Per evitare che l'accensione dell'auto (es. `2.3 kW`) faccia crollare istantaneamente il surplus e inneschi uno spegnimento ciclico, il motore applica regole asimmetriche sul **prelievo netto medio** $\bar{P}_{\text{grid}}$ (media mobile su finestra `60 s`):

- **Condizione START (veicolo non in carica)**:
  $$-\bar{P}_{\text{grid}} \ge P_{\text{auto\_w}} - P_{\text{max\_import}}$$
  sostenuta ininterrottamente per **`start_delay_s = 180 s`** (`3 min`).
  *(Esempio: con auto a `2300 W` e profilo `Bilanciato = 300 W`, la ricarica parte appena l'immissione media in rete è $\ge 2000\text{ W}$ per 3 minuti continui.)*
- **Condizione STOP (veicolo in carica solare)**:
  $$\bar{P}_{\text{grid}} > P_{\text{max\_import}} + P_{\text{hyst\_stop}}$$
  dove $P_{\text{hyst\_stop}} = 300\text{ W}$, sostenuta ininterrottamente per **`stop_delay_s = 300 s`** (`5 min`).
  *(Una nuvola passeggera di 2–4 minuti non spegne la ricarica; inoltre il termine $P_{\text{hyst\_stop}}$ impedisce oscillazioni sul bordo della soglia.)*
- **Cooldown minimo tra commutazioni automatiche**: **`min_switch_interval_s = 600 s`** (`10 min`) tra `ricarica_start` e `ricarica_stop` automatici (bypassato unicamente da `manual_boost`, `completed` o intervento del Guardrail di sicurezza).

### 3.4 Profili intuitivi di tolleranza prelievo (`max_grid_import_w`)
Per rendere chiaro all'utente finale l'impatto della tolleranza di import da rete:
- **`100% Sole`** (`0 W`): *"Zero prelievo da rete: carica solo quando il sole copre interamente l'auto."*
- **`Bilanciato`** (`300 W`, default): *"Non spreca il sole se mancano pochi watt rispetto alla potenza dell'auto."*
- **`Sole + Rete`** (`700 W`): *"Massimizza i kWh caricati anche nelle giornate parzialmente nuvolose."*
- **`Personalizzato`**: valore manuale `0–2000 W` tramite `number.lepas_solar_max_grid_import`.

La UI mostra sempre una **frase dinamica calcolata dal vivo** sulla potenza appresa dell'auto, es.:  
*"La tua auto carica a **2.3 kW**: partirà appena hai almeno **2.0 kW** di surplus (max 0.3 kW da rete)."*

---

## 4. Guardrail di Sicurezza PHEV (Pavimento 15% + Riserva Pre-Clima 5%)

### 4.1 Modello fisico Lepas L8 PHEV
- Sotto il **`15%` SoC** la Lepas L8 avvia il motore termico; pertanto il pavimento elettrico utilizzabile è fissato a **`PHEV_EV_FLOOR_SOC = 15%`** (costante di dominio in `const.py`, regolabile solo in parametri avanzati con default `15%`).
- Sopra il pavimento `15%` si somma una **riserva dedicata di pre-climatizzazione** (`guardrail_reserve_pct`, default **`5%`**, range `0–20%`), dimensionata per coprire il `~3–4%` di batteria consumato dal pre-riscaldamento o pre-raffreddamento prima della partenza programmata.

### 4.2 Scelta Target in `km` oppure `%` SoC
L'utente sceglie l'unità tramite `select.lepas_solar_guardrail_unit` (`km` | `percent`):
- **Modalità `km`** (default **`50 km`**, range `10–120 km`):
  - Recupera il consumo EV reale dell'auto in ordine di priorità: `sensor.lepas_ev_consumption_100km` → `avgHkPowerKwh50km` → fallback prudenziale **`18.0 kWh/100 km`**.
  - Con `battery_capacity_kwh` (default `18.4 kWh`):
    $$\text{SoC}_{\text{min}} = \text{clamp}\left(15 + \text{riserva}_{\%} + \frac{\text{target\_km} \times \text{kWh/100km}}{C_{\text{batt}}},\ 15,\ 100\right)$$
  - *(Esempio reale: `50 km` a `18.0 kWh/100 km` su `18.4 kWh` = `48.9%` + `15%` pavimento termico + `5%` pre-clima = **`69%` SoC minimo garantito**.)*
- **Modalità `percent`** (default **`65%`**, range `15–100%`):
  - Usa direttamente `number.lepas_solar_guardrail_target_soc` (sempre $\ge 15\%$) e calcola i km EV equivalenti garantiti al netto di pavimento `15%` + riserva `5%` per mostrarli in UI.

### 4.3 Scadenza legata alle Partenze Programmate (Zero sprechi da rete)
- Il Guardrail si appoggia **esclusivamente** alle partenze programmate già presenti (`next_departure_occurrence()`, comprendendo sia il calendario settimanale che la Partenza Rapida entro 24 ore). **Non** esiste un'ora limite fissa di fallback: se l'utente non ha impostato nessuna partenza programmata attiva, significa che il veicolo non è richiesto nell'immediato, quindi il Guardrail entra in pausa (*"Guardrail in pausa: nessuna partenza programmata — solo solare"*) e non preleva energia dalla rete.
- Quando è presente una partenza attiva alle $T_{\text{departure}}$:
  1. Calcola l'energia mancante $\Delta E = \max(0,\ \text{SoC}_{\text{min}} - \text{SoC}_{\text{now}}) / 100 \times C_{\text{batt}}$.
  2. Stima il tempo necessario $t_{\text{needed}}$ riusando il modello AC + efficienza + buffer di `scheduler.py` sulla potenza effettiva `effective_home_power_kw`.
  3. Determina il **Punto di Non Ritorno**:
     $$T_{\text{force}} = T_{\text{departure}} - t_{\text{needed}}$$
  4. Finché `now < T_force`, l'auto resta in `waiting_solar` / `charging_solar` sfruttando solo il fotovoltaico.
  5. Se alle $T_{\text{force}}$ (es. giornata piovosa) `SoC_now < SoC_min`, il motore passa a **`forcing_grid`** e forza `ricarica_start` da rete **esclusivamente fino al raggiungimento di $\text{SoC}_{\text{min}}$** (con isteresi di sblocco `+2%`, es. stop rete a `SoC_min + 2%` se non c'è sole; se nel frattempo torna surplus solare sufficiente, prosegue direttamente in `charging_solar` fino al 100%).

---

## 5. Auto-Discovery Sensori HA Energy, Servizio & Entità HA

### 5.1 Auto-Discovery a 3 livelli
Eseguita lato backend in modo sicuro (senza crashare se il componente `energy` non è configurato su HA):
1. **Lettura configurazione HA Energy**: interroga `homeassistant.components.energy.data.async_get_manager(hass)` per ispezionare `energy_sources` (tipi `grid`, `solar`, `battery`), rilevando eventuali sensori di potenza istantanea (`stat_power` / `power_config`) configurati nativamente.
2. **Correlazione dispositivi via `EntityRegistry`**: quando il pannello Energia espone solo contatori cumulati (`kWh`), risale al `device_id` di ciascun sensore Energy e individua automaticamente i sensori fratelli dello stesso inverter/meter aventi `device_class == "power"` (`W`/`kW`) e `device_class == "battery"` (`%`), classificandoli come candidati suggeriti per `grid`, `solar`, `house` e `home_battery`.
3. **Catalogo completo `power` con lettura live**: espone inoltre tutti i `sensor.*` di HA con `device_class == "power"` (o unità `W`/`kW`) corredati di `entity_id`, `friendly_name` e valore istantaneo in `W`, permettendo all'utente nella card di riconoscere visivamente il sensore esatto e verificare il segno (`+`/`-`).

### 5.2 Servizio dedicato & Persistenza
- Nuovo servizio **`lepas.configure_solar_charging`** definito in `custom_components/lepas/services.yaml` e registrato in `__init__.py` con schema `voluptuous`:
  - Parametri accettati: `entry_id` (opzionale se singola entry), `source_mode` (`grid_meter` | `solar_and_house` | `solar_only`), `grid_power_entity`, `solar_power_entity`, `house_power_entity`, `invert_grid_sign`, `house_includes_ev_load`, `house_baseload_w`, `home_battery_soc_entity`, `home_battery_min_soc`.
  - Aggiorna `ConfigEntry.options` tramite `hass.config_entries.async_update_entry` e applica istantaneamente la configurazione al coordinator, mantenendo piena sincronizzazione bidirezionale con `LepasOptionsFlow` e tra tutte le dashboard aperte.

### 5.3 Entità Home Assistant (`ID_PREFIX = "lepas"`)
- **Estensione esistente**:
  - `select.lepas_charge_window_mode`: aggiunge l'opzione `"solar"` alle esistenti (`"off"`, `"fixed"`, `"smart_departure"`).
- **Nuove entità**:
  - `sensor.lepas_solar_charging_state`: stato enum (`idle_unplugged`, `away_bypass`, `waiting_solar`, `charging_solar`, `forcing_grid`, `manual_boost`, `completed`) + attributi completi (`net_grid_w`, `avg_net_grid_w`, `surplus_w`, `car_power_w`, `start_threshold_w`, `stop_threshold_w`, `hysteresis_remaining_s`, `cooldown_remaining_s`, `guardrail_active`, `guardrail_reason`, `guardrail_target_soc`, `guardrail_target_km_eq`, `guardrail_force_at`, `source_mode`, `configured_sensors`, `discovered_suggestions`, `available_power_sensors`).
  - `sensor.lepas_solar_surplus`: sensore numerico in `W` (`SensorDeviceClass.POWER`, `MEASUREMENT`) del surplus netto disponibile.
  - `switch.lepas_solar_guardrail`: abilita/disabilita il guardrail partenze (default `ON`, `RestoreEntity`).
  - `select.lepas_solar_guardrail_unit`: `"km"` | `"percent"` (default `"km"`).
  - `number.lepas_solar_guardrail_target_km`: target autonomia garantita (`10–120 km`, step `5`, default `50`).
  - `number.lepas_solar_guardrail_target_soc`: target SoC garantito (`15–100%`, step `5`, default `65`).
  - `number.lepas_solar_guardrail_reserve_pct`: margine extra pre-clima sopra il 15% termico (`0–20%`, step `1`, default `5`).
  - `select.lepas_solar_grid_profile`: `"solar_only"` | `"balanced"` | `"solar_plus_grid"` | `"custom"` (default `"balanced"`).
  - `number.lepas_solar_max_grid_import`: soglia tolleranza rete in `W` (`0–2000 W`, step `50`, default `300`), sincronizzata con `select.lepas_solar_grid_profile`.
  - `button.lepas_solar_boost`: attiva il boost manuale per la sessione corrente (`manual_boost`).

---

## 6. Card Dedicata `lepas-solar-card.js` & Integrazione in `lepas-card.js`

### 6.1 Architettura & Requisiti Frontend (`lepas-solar-card.js`)
- Nuovo file `custom_components/lepas/lovelace/lepas-solar-card.js`, registrato da `__init__.py` insieme a `lepas-card.js` tramite `add_extra_js_url` con query string `?v=<manifest.version>`.
- Registrazione `window.customCards` conforme a `AB-LEP-008`: `type: "lepas-solar-card"` (mai prefisso `custom:`), accompagnato da `static getConfigElement()` (`<lepas-solar-card-editor>`) e `static getStubConfig()`.
- **Compatibilità rigorosa WebView HA (`AB-LEP-020`)**: codice ES2019 puro (vietati optional chaining `?.` e nullish coalescing `??`), localizzazione completa `it` / `en`, protezione `activeElement` su input numerici e buffer ottimistici con `OPTIMISTIC_TTL_MS = 10000` e rollback su errore servizio.

### 6.2 Layout delle 5 Sezioni della Card
1. **Header & Stato Live**:
   - Pillola stato colorata (`In carica da Sole`, `In attesa di sole`, `Guardrail da rete`, `Boost manuale`, `Fuori casa`, `Completata`, `Cavo scollegato`).
   - Switch rapido per attivare/disattivare la modalità `"solar"` (`select.lepas_charge_window_mode`) + bottone **Boost manuale** (`button.lepas_solar_boost`).
2. **Flusso Energetico Live & Anti-Nuvole**:
   - Flusso compatto **Sole / Rete ↔ Casa ↔ Lepas L8** con watt istantanei, media 60s e barra di avanzamento verso la soglia effettiva di avvio (`P_home - max_import`).
   - Indicatore di transizione live quando un timer anti-nuvole o il cooldown è in corso (es. *"Surplus ok: avvio tra 1m 40s"* oppure *"Nuvola temporanea: stop tra 3m 20s"*).
3. **Pannello Guardrail Sicurezza**:
   - Toggle `Switch Guardrail` + selettore `km` / `%` + controllo target + riserva pre-clima (`5%` default).
   - Riepilogo trasparente della composizione SoC: *"50 km + 15% pavimento termico + 5% riserva pre-clima = **69% SoC minimo**"* (e viceversa km equivalenti quando in `%`).
   - Stato temporale chiaro: *"Protetto per partenza delle **07:30**: se manca il sole forza da rete alle **04:15**"* oppure *"Guardrail in pausa: nessuna partenza programmata — ricarica solo con il sole"*.
4. **Profilo Sole / Rete**:
   - 3 pillole parlanti (`100% Sole`, `Bilanciato`, `Sole + Rete`) + opzione `Personalizzato` espandibile.
   - Sottotitolo dinamico live calcolato sulla potenza effettiva appresa dell'auto (`effective_home_power_kw`).
5. **Sezione Espandibile "Configura Sensori"**:
   - **Suggeriti da HA Energy**: badge dei sensori rilevati automaticamente con pulsante **Applica suggerimento** in 1 tap.
   - Selettore schema (`Meter bidirezionale`, `FV + Casa`, `Solo FV`).
   - Picker dei sensori con valore live in `W` mostrato in linea, toggle `Inverti segno (+/-)`, toggle `Consumo casa include auto`, baseload `W` (se Solo FV) e blocco opzionale `Batteria accumulo casa` (`entity_id` + `% minima`).
   - Salvataggio con un click su `lepas.configure_solar_charging` + feedback stato immediato.

### 6.3 Integrazione minimale in `lepas-card.js`
- Nel selettore modalità finestra (`[data-charge-window-mode]`) del Tab Ricarica, aggiunta l'opzione `"solar"` tradotta (`"Solare"` / `"Solar"`).
- Quando `"solar"` è selezionato, nasconde i box `manualChargeBox` / `departureChargeBox` e mostra un **riepilogo compatto Solare** (stato motore, surplus attuale `W`, stato Guardrail / prossima partenza protetta), invitando all'uso della card dedicata `custom:lepas-solar-card` per configurazione sensori e dettagli.

---

## 7. Invarianti di Sicurezza & Strategia di Verifica

### 7.1 Vincoli da Crash Antibodies (`.agents/memory/antibodies/lepas.md`)
- **`AB-LEP-001`**: nessun risveglio `smsAwaken` extra guidato dal ciclo solare; rispettare backoff e cooldown su `A07900`.
- **`AB-LEP-002`**: tutte le nuove entità usano `ID_PREFIX = "lepas"`; nessuna PII (coordinate, VIN, token) negli attributi dei sensori o log.
- **`AB-LEP-007` / `AB-LEP-014` / `AB-LEP-020`**: mai acquisire `_state_lock` attorno ad `_auto_e_sveglia()` o chiamate async; tutti gli aggiornamenti listener fuori dai lock.
- **`AB-LEP-008`**: `window.customCards` registra `type: "lepas-solar-card"` senza prefisso `custom:`.
- **`AB-LEP-019`**: `ricarica_start` e `ricarica_stop` emessi dal motore solare conservano l'attivazione di `CMD_PROBE` (`+25s`, `+65s`) per la verifica dello stato reale di carica.
- **`AB-LEP-020`**: ES2019 puro su `lepas-solar-card.js` e `lepas-card.js`, con TTL `10s` e rollback ottimistico.

### 7.2 Piano di Test Previsto in Fase Implementativa
1. **Unit test motore (`tests/test_solar_charging.py`)**:
   - Tutte le transizioni di stato (`idle_unplugged`, `away_bypass`, `waiting_solar`, `charging_solar`, `forcing_grid`, `manual_boost`, `completed`).
   - Isteresi anti-nuvole: verifica che brevi cali `< 300s` non interrompano la ricarica, che picchi `< 180s` non avviino la ricarica, e rispetto di `min_switch_interval_s = 600s`.
   - Tutti e 3 gli schemi sensore (`grid_meter` +/- `invert_sign`, `solar_and_house`, `solar_only`) + accumulo domestico sotto/sopra soglia.
   - Guardrail PHEV: conversione `km -> SoC` (`15%` pavimento + `5%` pre-clima), calcolo $T_{\text{force}}$, arresto forzatura rete al raggiungimento di `SoC_min`, assenza totale di prelievo da rete quando non c'è nessuna partenza programmata.
2. **Test integrazione & discovery (`tests/test_solar_integration.py`)**:
   - Auto-discovery da mock HA Energy + `EntityRegistry` (inclusa assenza totale del componente `energy`).
   - Servizio `lepas.configure_solar_charging`, `OptionsFlow`, disattivazione `chargeAppointControl` entrando in `"solar"`, e serializzazione comandi tramite `_cmd_gate`.
3. **Test Frontend JS & Packaging (`tests/lepas_solar_card.test.mjs` + `tests/test_lovelace_card.py`)**:
   - Verifica sintassi ES2019 senza `?.`/`??`, registrazione `window.customCards`, calcolo dinamico frase kW, scomposizione `15% + 5%`, flusso picker sensori e servizio `configure_solar_charging`.
