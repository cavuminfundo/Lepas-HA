/*
 * Lepas vehicle card — Matte Titanium OEM edition (Lepas Connect v1.36.1).
 *
 * Adaptive single-bundle Web Component:
 *   - Compact 4-tab layout below 680px (Overview, Climate, Charging, Security)
 *   - Multi-column Cockpit layout at 680px+ (2-col) and 960px+ (3-col)
 *   - Includes <lepas-card-editor> visual configuration element
 *
 * Compatibility constraints:
 *   - No optional chaining or nullish coalescing (older Android System WebView)
 *   - No top-level ES module import/export (passes CJS syntax checks and HA module loading)
 */
(function () {
  var CARD_VERSION = "1.39.1";
  var _socGradSeq = 0;
  var VALID_COLORS = ["grey", "teal", "violet", "black", "white"];
  var VALID_LAYOUTS = ["auto", "compact", "cockpit"];
  var VALID_TABS = ["overview", "climate", "charging", "security"];
  var VALID_STATS_SCOPES = ["all", "home", "away"];
  var VALID_STATS_CHARTS = ["7d", "30d", "12m"];
  var DAY_SLUGS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
  var CHARGE_DAY_PRESETS = {
    all_days: [1, 2, 3, 4, 5, 6, 7],
    weekdays: [1, 2, 3, 4, 5],
    weekend: [6, 7],
    mon_wed_fri: [1, 3, 5],
    tue_thu_sat: [2, 4, 6],
  };

  var ALLOWED_CLIMATE_EXTRAS = [
    "driver_seat_heating",
    "driver_seat_ventilation",
    "passenger_seat_heating",
    "passenger_seat_ventilation",
    "rear_left_seat_heating",
    "rear_left_seat_ventilation",
    "rear_right_seat_heating",
    "rear_right_seat_ventilation",
    "rear_window_heating",
    "windshield_defrost",
    "windshield_defog",
    "steering_wheel_heating",
  ];

  var CLIMATE_EXTRA_META = {
    driver_seat_heating: { icon: "flame", opposite: "driver_seat_ventilation" },
    driver_seat_ventilation: { icon: "fan", opposite: "driver_seat_heating" },
    passenger_seat_heating: { icon: "flame", opposite: "passenger_seat_ventilation" },
    passenger_seat_ventilation: { icon: "fan", opposite: "passenger_seat_heating" },
    rear_left_seat_heating: { icon: "flame", opposite: "rear_left_seat_ventilation" },
    rear_left_seat_ventilation: { icon: "fan", opposite: "rear_left_seat_heating" },
    rear_right_seat_heating: { icon: "flame", opposite: "rear_right_seat_ventilation" },
    rear_right_seat_ventilation: { icon: "fan", opposite: "rear_right_seat_heating" },
    rear_window_heating: { icon: "rear_defrost", opposite: null },
    windshield_defrost: { icon: "windshield", opposite: null },
    windshield_defog: { icon: "windshield", opposite: null },
    steering_wheel_heating: { icon: "steering", opposite: null },
  };

  var COLOR_ALIASES = {
    grey: "grey",
    gray: "grey",
    grigio: "grey",
    teal: "teal",
    verde: "teal",
    ottanio: "teal",
    petrolio: "teal",
    green: "teal",
    violet: "violet",
    viola: "violet",
    purple: "violet",
    ametista: "violet",
    black: "black",
    nero: "black",
    white: "white",
    bianco: "white",
  };

  var EXTRA_COLOR_TOKENS = {
    silver: "grey",
    cyan: "teal",
    emerald: "teal",
    zwart: "black",
    wit: "white",
    grijs: "grey",
    zeegroen: "teal",
  };
  var VEHICLE_COLOR_CODE_MAP = { KME8: "black" };

  var COLOR_SWATCHES = {
    grey: "#6B7280",
    teal: "#1B6B6B",
    violet: "#6D4C8A",
    black: "#1A1D24",
    white: "#E5E7EB",
  };

  var HERO_IMAGES = {
    grey: "/lepas_card/lepas-hero-grey.png?v=1.39.1",
    teal: "/lepas_card/lepas-hero-teal.png?v=1.39.1",
    violet: "/lepas_card/lepas-hero-violet.png?v=1.39.1",
    black: "/lepas_card/lepas-hero-black.png?v=1.39.1",
    white: "/lepas_card/lepas-hero-white.png?v=1.39.1",
  };
  var DEFAULT_HERO = "/lepas_card/lepas-hero.png?v=1.39.1";

  var CONFIRM_ACTIONS = Object.freeze({
    wake_car: true,
    refresh_location: true,
    refresh_full: true,
    locate_gps: true,
    flash_lights: true,
    sec_flash_lights: true,
    vent_windows: true,
    vent_sunroof: true,
    remote_start: true,
    apply_charging_schedule: true,
    apply_departure_schedule: true,
    disable_departure_schedule: true,
    quick_apply_departure_schedule: true,
    quick_disable_departure_schedule: true,
    unlock: true,
    quick_unlock: true,
    trunk_open: true,
    quick_trunk_open: true,
    windows_open: true,
    sunroof_open: true,
    alarm_toggle: true,
  });

  var CMD_SUCCESS_TTL_MS = 5 * 60 * 1000;
  var OPTIMISTIC_TTL_MS = 10000;
  var COOLDOWN_MS = 8000;
  var COOLDOWN_KEYS = {
    apply_charging_schedule: "charge",
    apply_departure_schedule: "departure",
    disable_departure_schedule: "departure",
    quick_apply_departure_schedule: "departure",
    quick_disable_departure_schedule: "departure",
    wake_car: "action",
    refresh_location: "action",
    refresh_full: "action",
    locate_gps: "action",
    flash_lights: "action",
    vent_windows: "action",
    vent_sunroof: "action",
    remote_start: "action",
  };
  var CMD_WAITING_STATES = ["in attesa", "waiting", "wachten"];
  var CMD_ERROR_PATTERNS = [
    "❌",
    "⚠",
    "rifiut",
    "errore",
    "error",
    "fallit",
    "failed",
    "non riuscit",
    "scadut",
    "bloccat",
    "eseguito solo in parte",
  ];

  var I18N = {
    it: {
      tabs: { overview: "Plancia", climate: "Clima", charging: "Ricarica", security: "Sicurezza" },
      weekdays: ["L", "M", "M", "G", "V", "S", "D"],
      monthsShort: ["Gen", "Feb", "Mar", "Apr", "Mag", "Giu", "Lug", "Ago", "Set", "Ott", "Nov", "Dic"],
      dayNames: { mon: "Lun", tue: "Mar", wed: "Mer", thu: "Gio", fri: "Ven", sat: "Sab", sun: "Dom" },
      colors: { auto: "Auto", grey: "Grigio", teal: "Ottanio", violet: "Viola", black: "Nero", white: "Bianco" },
      layouts: { auto: "Auto", compact: "Compatto 4-Tab", cockpit: "Cockpit Desktop" },
      online: "Online",
      offline: "Offline",
      atHome: "A casa",
      away: "Fuori",
      awake: "Sveglia",
      asleep: "A riposo",
      locked: "Bloccata",
      unlocked: "Sbloccata",
      lock: "Blocca",
      unlock: "Sblocca",
      open: "Aperto",
      closed: "Chiuso",
      openCmd: "Apri",
      closeCmd: "Chiudi",
      confirmModalTitle: "Confermare comando?",
      confirmModalHint: "Il comando verrà inviato al veicolo.",
      confirmCancel: "Annulla",
      confirmSend: "Invia",
      lastCommand: "Ultimo comando",
      commandSendError: "Errore invio comando",
      climateOn: "Clima ON",
      climateOff: "Clima OFF",
      charging: "In carica",
      chargingNormal: "In carica (AC)",
      chargingFast: "In carica rapida (DC)",
      idle: "In attesa",
      plugged: "Cavo collegato",
      unplugged: "Scollegato",
      evRange: "Autonomia EV",
      totalRange: "Autonomia tot.",
      fuelRange: "Autonomia benz.",
      chargingLbl: "Ricarica",
      powerLbl: "Potenza",
      odometer: "Odometro",
      cable: "Cavo",
      avgConsumption: "Consumi medi",
      consEv: "EV",
      consHybrid: "Carburante",
      cons50: "50 km",
      cons100: "100 km",
      cons1000: "1000 km",
      consFromStart: "Da inizio",
      consUnitToggleTitle: "Cambia unità (/100 km ↔ kWh/km, km/L)",
      quickActions: "Comandi rapidi",
      trunk: "Baule",
      windows: "Finestrini",
      sunroof: "Tetto",
      ventWindows: "Ventila finestrini",
      ventSunroof: "Ventila tetto",
      alarm: "Antifurto",
      remoteStart: "Avvio remoto",
      flashLights: "Lampeggia",
      wakeCar: "Sveglia auto",
      refreshLoc: "Aggiorna pos.",
      refreshFull: "Stato completo",
      autoUpdates: "Aggiornamento auto",
      locateGps: "Localizza GPS",
      position: "Posizione",
      updated: "Aggiornato",
      climateHub: "Climatizzazione",
      targetTemp: "Temperatura",
      leftZone: "SX",
      rightZone: "DX",
      airPurification: "Purificazione aria",
      duration: "Durata clima e comfort",
      macros: "Macro comfort",
      coolAll: "Raffredda tutto",
      heatAll: "Riscalda tutto",
      defrosts: "Sbrinamenti e volante",
      windshieldDefrost: "Sbrina parabrezza",
      windshieldDefog: "Disappanna vetro",
      rearDefrost: "Lunotto termico",
      steeringHeat: "Volante caldo",
      seats: "Sedili",
      driver: "Guida",
      passenger: "Passeggero",
      rearLeft: "Post. SX",
      rearRight: "Post. DX",
      rearCenter: "Post. Centrale",
      heat: "Risc.",
      vent: "Vent.",
      liveCharging: "Ricarica live",
      scheduledCharging: "Ricarica programmata",
      startTime: "Inizio",
      chargeDuration: "Durata",
      chargeDays: "Giorni",
      applySchedule: "Applica piano",
      disableSchedule: "Disattiva programmazione",
      draftToApply: "Da applicare",
      synced: "Sincronizzato",
      pendingSync: "Da sincronizzare",
      chargingActiveBadge: "In ricarica",
      carStatusPrefix: "Auto",
      carStatusCharging: "In ricarica",
      carStatusEndEst: "fine",
      carTimerLabel: "Timer auto",
      carStatusComplete: "Carica completa",
      carStatusTimerWaiting: "In attesa timer",
      carStatusTimerOff: "Timer spento",
      carCablePlugged: "Cavo collegato",
      carCableUnplugged: "Cavo scollegato",
      smartEstStart: "Avvio stimato",
      smartEstEndWord: "fine",
      schedOffInfo: "La programmazione sarà disattivata in Home Assistant e sul timer a bordo auto.",
      schedOffCableWarn: "Cavo collegato: disattivando il timer, la ricarica partirà immediatamente.",
      confirmDisableOffBody: "La programmazione sarà disattivata in Home Assistant e sul timer a bordo auto. Continuare?",
      confirmDisableOffPluggedBody: "Cavo collegato: disattivando il timer in Home Assistant e sull'auto, la ricarica partirà immediatamente. Continuare?",
      confirmApplyChargingPauseBody: "L'auto è attualmente in ricarica: applicando il piano ({win}) la ricarica verrà messa in pausa fino all'orario previsto. Continuare?",
      confirmApplyWindowBody: "Il piano ({win}) verrà inviato all'auto. Continuare?",
      btnSending: "Invio in corso…",
      btnSent: "Inviato…",
      daysFallback2131: "Ripiego tutti i giorni (permesso 2131)",
      departures: "Partenze programmate",
      departureStatus: "Stato",
      nextDeparture: "Prossima partenza",
      quickDeparture: "Partenza rapida",
      quickDepartureNote: "Partenza singola una tantum: dopo la partenza o la scadenza torna al piano settimanale.",
      scheduleTabsAriaLabel: "Pianificazioni ricarica e partenze",
      syncCharge: "Allinea ricarica",
      depClimateMode: "Clima partenza",
      depPreheatDuration: "Durata preriscaldamento",
      blueprintTitle: "Stato chiusure e TPMS",
      bpAriaLabel: "Vista dall'alto dello stato chiusure e pneumatici Lepas L8",
      securityControls: "Sicurezza e aperture",
      batteryLow: "Batteria bassa",
      fuelLow: "Carburante basso",
      chargeNeeded: "Ricarica necessaria",
      ajarLocked: "Chiusure aperte a veicolo bloccato",
      commandFailed: "Comando non riuscito",
      details: "Dettagli",
      more: "Altre entita",
      editorTitle: "Titolo",
      editorColor: "Colore veicolo",
      editorImage: "URL immagine (opzionale)",
      editorLayout: "Layout",
      editorDefaultTab: "Tab iniziale",
      editorShowAll: "Mostra tutte le entita",
      on: "ON",
      off: "OFF",
      active: "Attivo",
      departureActive: "Attiva",
      today: "Oggi",
      tomorrow: "Domani",
      inactive: "Spento",
      enableDay: "Attiva giorno",
      timeLbl: "Orario",
      chargeStartHint: "Avvio carica",
      homeEnergy: "Casa",
      awayEnergy: "Fuori",
      voltage: "Tensione",
      current: "Corrente",
      remaining: "Residuo",
      fastPort: "Presa rapida",
      startCharging: "Avvia ricarica",
      stopCharging: "Ferma ricarica",
      chargeModeManual: "Orario manuale",
      chargeModeDeparture: "Segui partenza",
      chargeWindowMode: "Modalità finestra",
      awayBypassBadge: "Bypass fuori casa",
      quickOverrideBadge: "Override Partenza rapida",
      immediateChargeBadge: "Ricarica immediata",
      homeChargePower: "Potenza domestica",
      powerModeAuto: "Auto",
      powerModeManual: "Manuale",
      powerSourceAutoAc: "Auto AC",
      powerSourceAutoDc: "Auto DC",
      powerSourceManual: "Manuale",
      powerSourceAutoFallback: "Auto (base)",
      followDepartureTitle: "Avvio automatico per partenza",
      noDeparturePlanned: "Nessuna partenza attiva: abilita un giorno in Partenze.",
      smartChargingActive: "Ricarica già in corso",
      smartAlreadyCharged: "Batteria già carica",
      smartLatePlugIn: "Ricarica immediata (partenza vicina)",
      smartAwayBypass: "Fuori casa: ricarica immediata",
      smartDepartureOver24h: "Partenza oltre 24h: ricarica immediata",
      smartUnknownLocation: "Posizione non nota: in attesa",
      timelineImmediateIdle: "Ricarica immediata al collegamento",
      timelineNoWindow: "Nessuna finestra attiva",
      timelineEstEnd: "Fine",
      closuresGroup: "Aperture e accessi",
      securityGroup: "Sicurezza e posizione",
      applyDeparture: "Applica su auto",
      disableOnCar: "Disattiva su auto",
      disableDeparturePlan: "Disattiva piano",
      carDeparturePlan: "Prossima partenza pianificata",
      noScheduledDeparture: "Nessuna partenza programmata",
      carInUseBanner: "Auto in uso: comandi comfort remoti disabilitati.",
      inUseShort: "Auto in uso",
      onCar: "Su auto",
      syncedDep: "Sincronizzata",
      toApplyCarPrefix: "Da applicare",
      carWord: "sull'auto ora",
      carOff: "spenta",
      depDisabled: "Disattivata",
      depClimateExtras: "Extra clima alla partenza",
      batteryPreheat: "Preriscaldamento batteria",
      batteryPreheatTime: "Orario preriscaldamento batteria",
      syncBatteryHeat: "Allinea alla partenza",
      batteryHeatHint: "Avvio batteria",
      statsCardDefaultTitle: "Statistiche",
      statsChargingTitle: "Ricarica",
      statsScopeAll: "Tutte",
      statsPeriodToday: "Oggi",
      statsPeriodMonth: "Mese",
      statsPeriodYear: "Anno",
      statsPeriodFromStart: "Da inizio",
      statsChart7d: "7g",
      statsChart30d: "30g",
      statsChart12m: "12m",
      statsChartAriaLabel: "Storico energia ricaricata",
      statsChartEmpty: "Nessuna sessione di ricarica registrata nel periodo",
      statsOtherZone: "Altro",
      statsSessionsShort: "sess.",
      statsResetBtn: "Reset",
      statsResetTitle: "Azzera Da inizio",
      statsResetChargingConfirm: "Azzerare statistiche ricarica (Da inizio)?",
      statsResetConsumptionConfirm: "Azzerare consumi medi (Da inizio)?",
      statsResetHint: "Questa azione azzera i contatori cumulativi Da inizio.",
      statsConfirmReset: "Azzera",
      statsNoData: "Nessun sensore statistiche disponibile.",
      statsBtnLabel: "Statistiche",
      statsExpandBtn: "Grafici e dettagli",
      closeDialog: "Chiudi",
      maintBtnLabel: "Manutenzione e richiami",
      maintDialogTitle: "Manutenzione e richiami",
      maintWarnRecallOne: "1 richiamo officina",
      maintWarnRecallMany: "{n} richiami officina",
      maintWarnUpdateOne: "1 aggiornamento officina",
      maintWarnUpdateMany: "{n} aggiornamenti officina",
      maintWarnCampaignOne: "1 intervento officina",
      maintWarnCampaignMany: "{n} interventi officina",
      maintWarnServiceOverdue: "Tagliando scaduto",
      maintWarnServiceDueSoon: "Tagliando in scadenza",
      maintWarnServiceKm: "Tagliando tra {km} km",
      maintWarnServiceDays: "Tagliando tra {days} giorni",
      maintRecallsTitle: "Richiami e aggiornamenti officina",
      maintRecallOkBadge: "Nessun richiamo",
      maintRecallNeverBadge: "Mai verificato",
      maintRecallDisabledBadge: "Disattivo",
      maintRecallErrorBadge: "Errore verifica",
      maintRecallRateLimited: "Limite richieste",
      maintRecallInvalidVin: "VIN non valido",
      maintRecallCountLabel: "Interventi rilevati",
      maintRecallDurationLabel: "Durata stimata",
      maintRecallNoneMsg: "Nessun richiamo o aggiornamento di officina pendente.",
      maintRecallNoCacheMsg: "Nessuna verifica completata finora.",
      maintRecallStaleWarn: "Ultimo tentativo non riuscito ({code}): mostrati gli ultimi dati salvati.",
      maintRecallLastCheck: "Ultimo controllo",
      maintOpenPortal: "Portale ufficiale",
      maintProviderNoteIt: "Dati ufficiali Lepas Italia già completi qui: il portale web non mostra dettagli aggiuntivi né accetta il VIN nell'URL.",
      maintProviderNoteGeneric: "Dati ufficiali ({country}) già completi qui: il portale esterno non accetta il VIN nell'URL.",
      maintRecallAutoLabel: "Controllo automatico",
      maintCheckNowBtn: "Verifica ora",
      maintServiceTitle: "Tagliando programmato",
      maintStatusOk: "OK",
      maintStatusDueSoon: "In scadenza",
      maintStatusOverdue: "Scaduto",
      maintStatusUnknown: "Non disponibile",
      maintKmLabel: "Chilometri",
      maintTimeLabel: "Tempo",
      maintKmRemaining: "{km} km residui",
      maintKmOverdue: "+{km} km oltre scadenza",
      maintDaysRemaining: "{days} giorni residui",
      maintDaysOverdue: "Scaduto da {days} giorni",
      maintTargetPrefix: "target",
      maintMissingDateHint: "Imposta la data dell'ultimo tagliando o immatricolazione",
      maintRecordBtn: "Segna tagliando effettuato",
      maintRecordConfirmTitle: "Confermare tagliando?",
      maintRecordConfirmHint: "Registrare il tagliando oggi a {odo}?",
      maintRecordConfirmAction: "Registra",
      maintNoOdometerNote: "Odometro non disponibile: aggiorna la telemetria o inserisci manualmente i km qui sotto.",
      maintSettingsTitle: "Impostazioni e ultimo tagliando",
      maintFieldLastKm: "Ultimo tagliando (km)",
      maintFieldLastDate: "Data ultimo tagliando",
      maintFieldIntervalKm: "Intervallo (km)",
      maintFieldIntervalMonths: "Intervallo (mesi)",
      maintFieldWarnKm: "Preavviso (km)",
      maintFieldWarnDays: "Preavviso (giorni)",
      maintSaveBtn: "Salva",
      maintSavedMsg: "Salvato ✓",
      maintInvalidInput: "Controlla i valori inseriti.",
      climateExtraLabels: {
        driver_seat_heating: "Sedile guida caldo",
        driver_seat_ventilation: "Sedile guida aria",
        passenger_seat_heating: "Sedile pass. caldo",
        passenger_seat_ventilation: "Sedile pass. aria",
        rear_left_seat_heating: "Sed. post. SX caldo",
        rear_left_seat_ventilation: "Sed. post. SX aria",
        rear_right_seat_heating: "Sed. post. DX caldo",
        rear_right_seat_ventilation: "Sed. post. DX aria",
        rear_window_heating: "Lunotto termico",
        windshield_defrost: "Sbrina parabrezza",
        windshield_defog: "Disappanna vetro",
        steering_wheel_heating: "Volante caldo",
      },
      tpmsLabels: { front_left: "ANT SX", front_right: "ANT DX", rear_left: "POST SX", rear_right: "POST DX" },
      options: {
        departure_climate_mode: { at_home: "Solo a casa", anywhere: "Ovunque", off: "Disattivato" },
        charge_window_mode: { off: "Spenta", fixed: "Orario fisso", smart_departure: "Partenza Smart" },
        charge_days: {
          all_days: "Tutti i giorni",
          weekdays: "Lun–Ven",
          weekend: "Weekend",
          mon_wed_fri: "Lun / Mer / Ven",
          tue_thu_sat: "Mar / Gio / Sab",
          custom: "Personalizzato",
        },
      },
    },
    en: {
      tabs: { overview: "Overview", climate: "Climate", charging: "Charging", security: "Security" },
      weekdays: ["M", "T", "W", "T", "F", "S", "S"],
      monthsShort: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
      dayNames: { mon: "Mon", tue: "Tue", wed: "Wed", thu: "Thu", fri: "Fri", sat: "Sat", sun: "Sun" },
      colors: { auto: "Auto", grey: "Grey", teal: "Teal", violet: "Violet", black: "Black", white: "White" },
      layouts: { auto: "Auto", compact: "Compact 4-Tab", cockpit: "Desktop Cockpit" },
      online: "Online",
      offline: "Offline",
      atHome: "At home",
      away: "Away",
      awake: "Awake",
      asleep: "Asleep",
      locked: "Locked",
      unlocked: "Unlocked",
      lock: "Lock",
      unlock: "Unlock",
      open: "Open",
      closed: "Closed",
      openCmd: "Open",
      closeCmd: "Close",
      confirmModalTitle: "Confirm command?",
      confirmModalHint: "This command will be sent to the vehicle.",
      confirmCancel: "Cancel",
      confirmSend: "Send",
      lastCommand: "Last command",
      commandSendError: "Command failed",
      climateOn: "Climate ON",
      climateOff: "Climate OFF",
      charging: "Charging",
      chargingNormal: "Charging (AC)",
      chargingFast: "Fast charging (DC)",
      idle: "Idle",
      plugged: "Plugged in",
      unplugged: "Unplugged",
      evRange: "EV Range",
      totalRange: "Total Range",
      fuelRange: "Fuel Range",
      chargingLbl: "Charging",
      powerLbl: "Power",
      odometer: "Odometer",
      cable: "Cable",
      avgConsumption: "Average consumption",
      consEv: "EV",
      consHybrid: "Fuel",
      cons50: "50 km",
      cons100: "100 km",
      cons1000: "1000 km",
      consFromStart: "From start",
      consUnitToggleTitle: "Switch units (/100 km ↔ kWh/km, km/L)",
      quickActions: "Quick controls",
      trunk: "Trunk",
      windows: "Windows",
      sunroof: "Sunroof",
      ventWindows: "Vent windows",
      ventSunroof: "Vent sunroof",
      alarm: "Alarm",
      remoteStart: "Remote start",
      flashLights: "Flash lights",
      wakeCar: "Wake car",
      refreshLoc: "Refresh pos.",
      refreshFull: "Full status",
      autoUpdates: "Auto updates",
      locateGps: "Locate GPS",
      position: "Location",
      updated: "Updated",
      climateHub: "Climate control",
      targetTemp: "Target temp",
      leftZone: "Left",
      rightZone: "Right",
      airPurification: "Air purification",
      duration: "Climate & comfort duration",
      macros: "Comfort macros",
      coolAll: "Cool everything",
      heatAll: "Heat everything",
      defrosts: "Defrost and wheel",
      windshieldDefrost: "Windshield defrost",
      windshieldDefog: "Windshield defog",
      rearDefrost: "Rear window heat",
      steeringHeat: "Steering wheel",
      seats: "Seats",
      driver: "Driver",
      passenger: "Passenger",
      rearLeft: "Rear L",
      rearRight: "Rear R",
      rearCenter: "Rear Center",
      heat: "Heat",
      vent: "Vent",
      liveCharging: "Live charging",
      scheduledCharging: "Scheduled charging",
      startTime: "Start time",
      chargeDuration: "Duration",
      chargeDays: "Days",
      applySchedule: "Apply schedule",
      disableSchedule: "Disable schedule",
      draftToApply: "To apply",
      synced: "Synced",
      pendingSync: "Pending sync",
      chargingActiveBadge: "Charging",
      carStatusPrefix: "Car",
      carStatusCharging: "Charging",
      carStatusEndEst: "ends",
      carTimerLabel: "Car timer",
      carStatusComplete: "Charge complete",
      carStatusTimerWaiting: "Timer waiting",
      carStatusTimerOff: "Timer off",
      carCablePlugged: "Cable plugged",
      carCableUnplugged: "Cable unplugged",
      smartEstStart: "Estimated start",
      smartEstEndWord: "ends",
      schedOffInfo: "Scheduled charging will be disabled in Home Assistant and on the car's onboard timer.",
      schedOffCableWarn: "Cable plugged in: disabling the timer will start charging immediately.",
      confirmDisableOffBody: "Scheduled charging will be disabled in Home Assistant and on the car's onboard timer. Continue?",
      confirmDisableOffPluggedBody: "Cable plugged in: disabling the timer in Home Assistant and on the car will start charging immediately. Continue?",
      confirmApplyChargingPauseBody: "The car is currently charging: applying the schedule ({win}) will pause charging until the scheduled time. Continue?",
      confirmApplyWindowBody: "The schedule ({win}) will be sent to the car. Continue?",
      btnSending: "Sending…",
      btnSent: "Sent…",
      daysFallback2131: "All-days fallback (permission 2131)",
      departures: "Scheduled departures",
      departureStatus: "Status",
      nextDeparture: "Next departure",
      quickDeparture: "Quick departure",
      quickDepartureNote: "One-time departure: automatically reverts to the weekly schedule after departure or expiry.",
      scheduleTabsAriaLabel: "Charging and departure schedules",
      syncCharge: "Sync charging",
      depClimateMode: "Departure climate",
      depPreheatDuration: "Pre-heating duration",
      blueprintTitle: "Closures and TPMS",
      bpAriaLabel: "Top-down view of Lepas L8 closures and tire status",
      securityControls: "Security and closures",
      batteryLow: "Battery low",
      fuelLow: "Fuel low",
      chargeNeeded: "Charge needed",
      ajarLocked: "Open closure while locked",
      commandFailed: "Command failed",
      details: "Details",
      more: "More entities",
      editorTitle: "Title",
      editorColor: "Vehicle color",
      editorImage: "Image URL (optional)",
      editorLayout: "Layout",
      editorDefaultTab: "Default tab",
      editorShowAll: "Show all entities",
      on: "ON",
      off: "OFF",
      active: "Active",
      departureActive: "Active",
      today: "Today",
      tomorrow: "Tomorrow",
      inactive: "Off",
      enableDay: "Enable day",
      timeLbl: "Time",
      chargeStartHint: "Charge start",
      homeEnergy: "Home",
      awayEnergy: "Away",
      voltage: "Voltage",
      current: "Current",
      remaining: "Remaining",
      fastPort: "Fast port",
      startCharging: "Start charging",
      stopCharging: "Stop charging",
      chargeModeManual: "Manual time",
      chargeModeDeparture: "Follow departure",
      chargeWindowMode: "Window mode",
      awayBypassBadge: "Away bypass",
      quickOverrideBadge: "Quick departure override",
      immediateChargeBadge: "Immediate charging",
      homeChargePower: "Home power",
      powerModeAuto: "Auto",
      powerModeManual: "Manual",
      powerSourceAutoAc: "Auto AC",
      powerSourceAutoDc: "Auto DC",
      powerSourceManual: "Manual",
      powerSourceAutoFallback: "Auto (fallback)",
      followDepartureTitle: "Auto-start before departure",
      noDeparturePlanned: "No active departure: enable a day in Departures.",
      smartChargingActive: "Charging in progress",
      smartAlreadyCharged: "Battery already charged",
      smartLatePlugIn: "Immediate charging (departure soon)",
      smartAwayBypass: "Away from home: immediate charging",
      smartDepartureOver24h: "Departure >24h away: immediate charging",
      smartUnknownLocation: "Location unknown: waiting",
      timelineImmediateIdle: "Immediate charging when plugged",
      timelineNoWindow: "No active window",
      timelineEstEnd: "Est.",
      closuresGroup: "Closures and access",
      securityGroup: "Security and location",
      applyDeparture: "Apply to car",
      disableOnCar: "Disable on car",
      disableDeparturePlan: "Disable schedule",
      carDeparturePlan: "Next scheduled departure",
      noScheduledDeparture: "No scheduled departure",
      carInUseBanner: "Car in use: remote comfort controls are disabled.",
      inUseShort: "Car in use",
      onCar: "On car",
      syncedDep: "Synced",
      toApplyCarPrefix: "To apply",
      carWord: "on car now",
      carOff: "off",
      depDisabled: "Disabled",
      depClimateExtras: "Departure climate extras",
      batteryPreheat: "Battery preheating",
      batteryPreheatTime: "Battery preheat time",
      syncBatteryHeat: "Align to departure",
      batteryHeatHint: "Battery heat",
      statsCardDefaultTitle: "Statistics",
      statsChargingTitle: "Charging",
      statsScopeAll: "All",
      statsPeriodToday: "Today",
      statsPeriodMonth: "Month",
      statsPeriodYear: "Year",
      statsPeriodFromStart: "From start",
      statsChart7d: "7d",
      statsChart30d: "30d",
      statsChart12m: "12m",
      statsChartAriaLabel: "Charged energy history",
      statsChartEmpty: "No charging sessions recorded in this period",
      statsOtherZone: "Other",
      statsSessionsShort: "sess.",
      statsResetBtn: "Reset",
      statsResetTitle: "Reset From start",
      statsResetChargingConfirm: "Reset charging stats (From start)?",
      statsResetConsumptionConfirm: "Reset consumption stats (From start)?",
      statsResetHint: "This resets the cumulative From start counters.",
      statsConfirmReset: "Reset",
      statsNoData: "No statistics sensors available.",
      statsBtnLabel: "Statistics",
      statsExpandBtn: "Charts & details",
      closeDialog: "Close",
      maintBtnLabel: "Maintenance & recalls",
      maintDialogTitle: "Maintenance & Recalls",
      maintWarnRecallOne: "1 dealer recall",
      maintWarnRecallMany: "{n} dealer recalls",
      maintWarnUpdateOne: "1 workshop update",
      maintWarnUpdateMany: "{n} workshop updates",
      maintWarnCampaignOne: "1 workshop campaign",
      maintWarnCampaignMany: "{n} workshop campaigns",
      maintWarnServiceOverdue: "Service overdue",
      maintWarnServiceDueSoon: "Service due soon",
      maintWarnServiceKm: "Service in {km} km",
      maintWarnServiceDays: "Service in {days} days",
      maintRecallsTitle: "Recalls & workshop updates",
      maintRecallOkBadge: "No recalls",
      maintRecallNeverBadge: "Not checked",
      maintRecallDisabledBadge: "Disabled",
      maintRecallErrorBadge: "Check error",
      maintRecallRateLimited: "Rate limited",
      maintRecallInvalidVin: "Invalid VIN",
      maintRecallCountLabel: "Campaigns found",
      maintRecallDurationLabel: "Estimated duration",
      maintRecallNoneMsg: "No pending recalls or workshop campaigns.",
      maintRecallNoCacheMsg: "No check completed yet.",
      maintRecallStaleWarn: "Last attempt failed ({code}): showing last saved data.",
      maintRecallLastCheck: "Last check",
      maintOpenPortal: "Official portal",
      maintProviderNoteIt: "Official Lepas Italy data already shown in full here: the web portal does not display extra details or accept a VIN in the URL.",
      maintProviderNoteGeneric: "Official ({country}) data already shown in full here: the external portal does not accept a VIN in the URL.",
      maintRecallAutoLabel: "Automatic check",
      maintCheckNowBtn: "Check now",
      maintServiceTitle: "Scheduled service",
      maintStatusOk: "OK",
      maintStatusDueSoon: "Due soon",
      maintStatusOverdue: "Overdue",
      maintStatusUnknown: "Unavailable",
      maintKmLabel: "Distance",
      maintTimeLabel: "Time",
      maintKmRemaining: "{km} km remaining",
      maintKmOverdue: "+{km} km overdue",
      maintDaysRemaining: "{days} days remaining",
      maintDaysOverdue: "Overdue by {days} days",
      maintTargetPrefix: "target",
      maintMissingDateHint: "Set last service or registration date",
      maintRecordBtn: "Mark service completed",
      maintRecordConfirmTitle: "Record service?",
      maintRecordConfirmHint: "Record service completed today at {odo}?",
      maintRecordConfirmAction: "Record",
      maintNoOdometerNote: "Odometer unavailable: refresh telemetry or enter km manually below.",
      maintSettingsTitle: "Settings and last service",
      maintFieldLastKm: "Last service (km)",
      maintFieldLastDate: "Last service date",
      maintFieldIntervalKm: "Interval (km)",
      maintFieldIntervalMonths: "Interval (months)",
      maintFieldWarnKm: "Warning (km)",
      maintFieldWarnDays: "Warning (days)",
      maintSaveBtn: "Save",
      maintSavedMsg: "Saved ✓",
      maintInvalidInput: "Please check the entered values.",
      climateExtraLabels: {
        driver_seat_heating: "Driver seat heat",
        driver_seat_ventilation: "Driver seat vent",
        passenger_seat_heating: "Pass. seat heat",
        passenger_seat_ventilation: "Pass. seat vent",
        rear_left_seat_heating: "Rear L seat heat",
        rear_left_seat_ventilation: "Rear L seat vent",
        rear_right_seat_heating: "Rear R seat heat",
        rear_right_seat_ventilation: "Rear R seat vent",
        rear_window_heating: "Rear defrost",
        windshield_defrost: "Windshield defrost",
        windshield_defog: "Windshield defog",
        steering_wheel_heating: "Steering wheel",
      },
      tpmsLabels: { front_left: "FL", front_right: "FR", rear_left: "RL", rear_right: "RR" },
      options: {
        departure_climate_mode: { at_home: "Home only", anywhere: "Anywhere", off: "Off" },
        charge_window_mode: { off: "Off", fixed: "Fixed schedule", smart_departure: "Smart departure" },
        charge_days: {
          all_days: "Every day",
          weekdays: "Mon–Fri",
          weekend: "Weekend",
          mon_wed_fri: "Mon / Wed / Fri",
          tue_thu_sat: "Tue / Thu / Sat",
          custom: "Custom",
        },
      },
    },
    nl: {
      tabs: { overview: "Overzicht", climate: "Klimaat", charging: "Laden", security: "Beveiliging" },
      weekdays: ["M", "D", "W", "D", "V", "Z", "Z"],
      monthsShort: ["Jan", "Feb", "Mrt", "Apr", "Mei", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dec"],
      dayNames: { mon: "Ma", tue: "Di", wed: "Wo", thu: "Do", fri: "Vr", sat: "Za", sun: "Zo" },
      colors: { auto: "Auto", grey: "Grijs", teal: "Zeegroen", violet: "Violet", black: "Zwart", white: "Wit" },
      layouts: { auto: "Auto", compact: "Compact 4-Tab", cockpit: "Desktop Cockpit" },
      online: "Online",
      offline: "Offline",
      atHome: "Thuis",
      away: "Weg",
      awake: "Wakker",
      asleep: "In rust",
      locked: "Vergrendeld",
      unlocked: "Ontgrendeld",
      lock: "Vergrendel",
      unlock: "Ontgrendel",
      open: "Open",
      closed: "Gesloten",
      openCmd: "Open",
      closeCmd: "Sluit",
      confirmModalTitle: "Opdracht bevestigen?",
      confirmModalHint: "De opdracht wordt naar het voertuig gestuurd.",
      confirmCancel: "Annuleren",
      confirmSend: "Verzenden",
      lastCommand: "Laatste opdracht",
      commandSendError: "Opdracht mislukt",
      climateOn: "Klimaat AAN",
      climateOff: "Klimaat UIT",
      charging: "Opladen",
      chargingNormal: "Opladen (AC)",
      chargingFast: "Snelladen (DC)",
      idle: "Inactief",
      plugged: "Aangesloten",
      unplugged: "Losgekoppeld",
      evRange: "EV-bereik",
      totalRange: "Totaal bereik",
      fuelRange: "Benzinebereik",
      chargingLbl: "Laden",
      powerLbl: "Vermogen",
      odometer: "Kilometerstand",
      cable: "Kabel",
      avgConsumption: "Gemiddeld verbruik",
      consEv: "EV",
      consHybrid: "Brandstof",
      cons50: "50 km",
      cons100: "100 km",
      cons1000: "1000 km",
      consFromStart: "Vanaf start",
      consUnitToggleTitle: "Eenheid wisselen (/100 km ↔ kWh/km, km/L)",
      quickActions: "Snelle bediening",
      trunk: "Kofferbak",
      windows: "Ramen",
      sunroof: "Schuifdak",
      ventWindows: "Ramen ventileren",
      ventSunroof: "Dak ventileren",
      alarm: "Alarm",
      remoteStart: "Op afstand starten",
      flashLights: "Knipperlichten",
      wakeCar: "Auto wekken",
      refreshLoc: "Locatie vernieuwen",
      refreshFull: "Volledige status",
      autoUpdates: "Auto-updates",
      locateGps: "GPS zoeken",
      position: "Locatie",
      updated: "Bijgewerkt",
      climateHub: "Klimaatregeling",
      targetTemp: "Doeltemp.",
      leftZone: "Links",
      rightZone: "Rechts",
      airPurification: "Luchtzuivering",
      duration: "Klimaat- en comfortduur",
      macros: "Comfortmacro's",
      coolAll: "Alles koelen",
      heatAll: "Alles verwarmen",
      defrosts: "Ontdooiing en stuur",
      windshieldDefrost: "Voorruit ontdooien",
      windshieldDefog: "Voorruit ontwasemen",
      rearDefrost: "Achterruitverwarming",
      steeringHeat: "Stuurverwarming",
      seats: "Stoelen",
      driver: "Bestuurder",
      passenger: "Passagier",
      rearLeft: "Achter L",
      rearRight: "Achter R",
      rearCenter: "Achter midden",
      heat: "Verw.",
      vent: "Vent.",
      liveCharging: "Live laden",
      scheduledCharging: "Gepland laden",
      startTime: "Starttijd",
      chargeDuration: "Duur",
      chargeDays: "Dagen",
      applySchedule: "Schema toepassen",
      disableSchedule: "Schema uitschakelen",
      draftToApply: "Toepassen",
      synced: "Gesynchroniseerd",
      pendingSync: "Wacht op sync",
      chargingActiveBadge: "Opladen",
      carStatusPrefix: "Auto",
      carStatusCharging: "Opladen",
      carStatusEndEst: "einde",
      carTimerLabel: "Auto-timer",
      carStatusComplete: "Laden voltooid",
      carStatusTimerWaiting: "Wacht op timer",
      carStatusTimerOff: "Timer uit",
      carCablePlugged: "Kabel aangesloten",
      carCableUnplugged: "Kabel losgekoppeld",
      smartEstStart: "Geschatte start",
      smartEstEndWord: "einde",
      schedOffInfo: "Gepland laden wordt uitgeschakeld in Home Assistant en op de timer in de auto.",
      schedOffCableWarn: "Kabel aangesloten: door de timer uit te schakelen begint het laden direct.",
      confirmDisableOffBody: "Gepland laden wordt uitgeschakeld in Home Assistant en op de timer in de auto. Doorgaan?",
      confirmDisableOffPluggedBody: "Kabel aangesloten: door de timer in Home Assistant en in de auto uit te schakelen begint het laden direct. Doorgaan?",
      confirmApplyChargingPauseBody: "De auto wordt momenteel opgeladen: door het schema ({win}) toe te passen wordt het laden gepauzeerd tot het geplande tijdstip. Doorgaan?",
      confirmApplyWindowBody: "Het schema ({win}) wordt naar het voertuig gestuurd. Doorgaan?",
      btnSending: "Verzenden…",
      btnSent: "Verzonden…",
      daysFallback2131: "Alle dagen (permissie 2131)",
      departures: "Gepland vertrek",
      departureStatus: "Status",
      nextDeparture: "Volgend vertrek",
      quickDeparture: "Snel vertrek",
      quickDepartureNote: "Eenmalig vertrek: keert na vertrek of vervaldatum automatisch terug naar het weekschema.",
      scheduleTabsAriaLabel: "Laad- en vertrekschema's",
      syncCharge: "Laden synchroniseren",
      depClimateMode: "Vertrekklimaat",
      depPreheatDuration: "Voorverwarmingsduur",
      blueprintTitle: "Sluitingen en TPMS",
      bpAriaLabel: "Bovenaanzicht van sluitingen en bandenstatus Lepas L8",
      securityControls: "Beveiliging en sluitingen",
      batteryLow: "Accu laag",
      fuelLow: "Brandstof laag",
      chargeNeeded: "Laden nodig",
      ajarLocked: "Opening open tijdens vergrendeling",
      commandFailed: "Opdracht mislukt",
      details: "Details",
      more: "Meer entiteiten",
      editorTitle: "Titel",
      editorColor: "Voertuigkleur",
      editorImage: "Afbeeldings-URL (optioneel)",
      editorLayout: "Indeling",
      editorDefaultTab: "Begintab",
      editorShowAll: "Alle entiteiten tonen",
      on: "AAN",
      off: "UIT",
      active: "Actief",
      departureActive: "Actief",
      today: "Vandaag",
      tomorrow: "Morgen",
      inactive: "Uit",
      enableDay: "Dag inschakelen",
      timeLbl: "Tijd",
      chargeStartHint: "Start laden",
      homeEnergy: "Thuis",
      awayEnergy: "Onderweg",
      voltage: "Spanning",
      current: "Stroom",
      remaining: "Resterend",
      fastPort: "Snellaadpoort",
      startCharging: "Laden starten",
      stopCharging: "Laden stoppen",
      chargeModeManual: "Handmatige tijd",
      chargeModeDeparture: "Volg vertrek",
      chargeWindowMode: "Laadvenstermodus",
      awayBypassBadge: "Buitenshuis-bypass",
      quickOverrideBadge: "Snel-vertrek override",
      immediateChargeBadge: "Direct laden",
      homeChargePower: "Thuisvermogen",
      powerModeAuto: "Auto",
      powerModeManual: "Handmatig",
      powerSourceAutoAc: "Auto AC",
      powerSourceAutoDc: "Auto DC",
      powerSourceManual: "Handmatig",
      powerSourceAutoFallback: "Auto (basis)",
      followDepartureTitle: "Automatische start voor vertrek",
      noDeparturePlanned: "Geen actief vertrek: schakel een dag in bij Vertrek.",
      smartChargingActive: "Laden al actief",
      smartAlreadyCharged: "Accu al vol",
      smartLatePlugIn: "Direct laden (vertrek dichtbij)",
      smartAwayBypass: "Niet thuis: direct laden",
      smartDepartureOver24h: "Vertrek >24u: direct laden",
      smartUnknownLocation: "Locatie onbekend: wachtend",
      timelineImmediateIdle: "Direct laden bij aansluiten",
      timelineNoWindow: "Geen actief venster",
      timelineEstEnd: "Einde",
      closuresGroup: "Sluitingen en toegang",
      securityGroup: "Beveiliging en locatie",
      applyDeparture: "Toepassen op auto",
      disableOnCar: "Uitschakelen op auto",
      disableDeparturePlan: "Schema uitschakelen",
      carDeparturePlan: "Volgend gepland vertrek",
      noScheduledDeparture: "Geen gepland vertrek",
      carInUseBanner: "Auto in gebruik: comfortbediening op afstand uitgeschakeld.",
      inUseShort: "In gebruik",
      onCar: "In auto",
      syncedDep: "Gesynchroniseerd",
      toApplyCarPrefix: "Toepassen",
      carWord: "nu in auto",
      carOff: "uit",
      depDisabled: "Uitgeschakeld",
      depClimateExtras: "Extra vertrekklimaat",
      batteryPreheat: "Batterij voorverwarming",
      batteryPreheatTime: "Tijd batterij voorverwarming",
      syncBatteryHeat: "Afstemmen op vertrek",
      batteryHeatHint: "Accu start",
      statsCardDefaultTitle: "Statistieken",
      statsChargingTitle: "Laden",
      statsScopeAll: "Alle",
      statsPeriodToday: "Vandaag",
      statsPeriodMonth: "Maand",
      statsPeriodYear: "Jaar",
      statsPeriodFromStart: "Vanaf start",
      statsChart7d: "7d",
      statsChart30d: "30d",
      statsChart12m: "12m",
      statsChartAriaLabel: "Laadenergie geschiedenis",
      statsChartEmpty: "Geen laadsessies geregistreerd in deze periode",
      statsOtherZone: "Overig",
      statsSessionsShort: "sess.",
      statsResetBtn: "Reset",
      statsResetTitle: "Reset Vanaf start",
      statsResetChargingConfirm: "Laadstatistieken (Vanaf start) resetten?",
      statsResetConsumptionConfirm: "Verbruiksstatistieken (Vanaf start) resetten?",
      statsResetHint: "Dit zet de cumulatieve Vanaf start-tellers terug op nul.",
      statsConfirmReset: "Resetten",
      statsNoData: "Geen statistieksensoren beschikbaar.",
      statsBtnLabel: "Statistieken",
      statsExpandBtn: "Grafieken & details",
      closeDialog: "Sluiten",
      maintBtnLabel: "Onderhoud & terugroepacties",
      maintDialogTitle: "Onderhoud en terugroepacties",
      maintWarnRecallOne: "1 terugroepactie",
      maintWarnRecallMany: "{n} terugroepacties",
      maintWarnUpdateOne: "1 werkplaatsupdate",
      maintWarnUpdateMany: "{n} werkplaatsupdates",
      maintWarnCampaignOne: "1 werkplaatsactie",
      maintWarnCampaignMany: "{n} werkplaatsacties",
      maintWarnServiceOverdue: "Onderhoud verlopen",
      maintWarnServiceDueSoon: "Onderhoud binnenkort",
      maintWarnServiceKm: "Onderhoud over {km} km",
      maintWarnServiceDays: "Onderhoud over {days} dagen",
      maintRecallsTitle: "Terugroepacties & werkplaatsupdates",
      maintRecallOkBadge: "Geen terugroepacties",
      maintRecallNeverBadge: "Niet gecontroleerd",
      maintRecallDisabledBadge: "Uitgeschakeld",
      maintRecallErrorBadge: "Controlefout",
      maintRecallRateLimited: "Limiet bereikt",
      maintRecallInvalidVin: "Ongeldig VIN",
      maintRecallCountLabel: "Gevonden campagnes",
      maintRecallDurationLabel: "Geschatte duur",
      maintRecallNoneMsg: "Geen openstaande terugroepacties of updates.",
      maintRecallNoCacheMsg: "Nog geen controle uitgevoerd.",
      maintRecallStaleWarn: "Laatste poging mislukt ({code}): laatst opgeslagen gegevens getoond.",
      maintRecallLastCheck: "Laatste controle",
      maintOpenPortal: "Officieel portaal",
      maintProviderNoteIt: "Officiële Lepas Italië-gegevens worden hier al volledig getoond: het webportaal toont geen extra details en accepteert geen VIN in de URL.",
      maintProviderNoteGeneric: "Officiële ({country}) gegevens worden hier al volledig getoond: het externe portaal accepteert geen VIN in de URL.",
      maintRecallAutoLabel: "Automatische controle",
      maintCheckNowBtn: "Nu controleren",
      maintServiceTitle: "Gepland onderhoud",
      maintStatusOk: "OK",
      maintStatusDueSoon: "Binnenkort",
      maintStatusOverdue: "Verlopen",
      maintStatusUnknown: "Niet beschikbaar",
      maintKmLabel: "Kilometers",
      maintTimeLabel: "Tijd",
      maintKmRemaining: "{km} km resterend",
      maintKmOverdue: "+{km} km overschreden",
      maintDaysRemaining: "{days} dagen resterend",
      maintDaysOverdue: "{days} dagen verlopen",
      maintTargetPrefix: "doel",
      maintMissingDateHint: "Stel datum laatste onderhoud of registratie in",
      maintRecordBtn: "Onderhoud registreren",
      maintRecordConfirmTitle: "Onderhoud bevestigen?",
      maintRecordConfirmHint: "Onderhoud vandaag registreren bij {odo}?",
      maintRecordConfirmAction: "Registreren",
      maintNoOdometerNote: "Kilometerstand niet beschikbaar: vernieuw telemetrie of vul km hieronder in.",
      maintSettingsTitle: "Instellingen en laatste onderhoud",
      maintFieldLastKm: "Laatste onderhoud (km)",
      maintFieldLastDate: "Datum laatste onderhoud",
      maintFieldIntervalKm: "Interval (km)",
      maintFieldIntervalMonths: "Interval (maanden)",
      maintFieldWarnKm: "Waarschuwing (km)",
      maintFieldWarnDays: "Waarschuwing (dagen)",
      maintSaveBtn: "Opslaan",
      maintSavedMsg: "Opgeslagen ✓",
      maintInvalidInput: "Controleer de ingevoerde waarden.",
      climateExtraLabels: {
        driver_seat_heating: "Stoel best. verw.",
        driver_seat_ventilation: "Stoel best. vent.",
        passenger_seat_heating: "Stoel pass. verw.",
        passenger_seat_ventilation: "Stoel pass. vent.",
        rear_left_seat_heating: "Stoel A-L verw.",
        rear_left_seat_ventilation: "Stoel A-L vent.",
        rear_right_seat_heating: "Stoel A-R verw.",
        rear_right_seat_ventilation: "Stoel A-R vent.",
        rear_window_heating: "Achterruit",
        windshield_defrost: "Voorruit ontdooien",
        windshield_defog: "Voorruit ontwasemen",
        steering_wheel_heating: "Stuurverwarming",
      },
      tpmsLabels: { front_left: "LV", front_right: "RV", rear_left: "LA", rear_right: "RA" },
      options: {
        departure_climate_mode: { at_home: "Alleen thuis", anywhere: "Overal", off: "Uitgeschakeld" },
        charge_window_mode: { off: "Uit", fixed: "Vast schema", smart_departure: "Slim vertrek" },
        charge_days: {
          all_days: "Elke dag",
          weekdays: "Ma–Vr",
          weekend: "Weekend",
          mon_wed_fri: "Ma / Wo / Vr",
          tue_thu_sat: "Di / Do / Za",
          custom: "Aangepast",
        },
      },
    },
  };

  function getLang(hass) {
    var raw = "en";
    if (hass && hass.locale && hass.locale.language) {
      raw = hass.locale.language;
    } else if (hass && hass.language) {
      raw = hass.language;
    }
    var code = String(raw || "en").slice(0, 2).toLowerCase();
    return I18N[code] ? code : "en";
  }

  function getTexts(lang) {
    return I18N[lang] || I18N.en;
  }

  function escapeHtml(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function sanitizeUrl(url) {
    if (url == null) return "";
    var s = String(url).trim();
    if (!s) return "";
    if (/^data:image\/(?:png|jpe?g|webp|gif|avif);base64,[A-Za-z0-9+/=]+$/i.test(s)) {
      return s;
    }
    if (/^(?:https?:\/\/|\/(?!\/))/i.test(s)) {
      if (/[\x00-\x1f\x7f]/.test(s)) return "";
      return s.replace(/["'()\\<>\s]/g, encodeURIComponent);
    }
    return "";
  }

  function sanitizeHttpsUrl(url) {
    if (url == null) return "";
    var s = String(url).trim();
    if (!/^https:\/\//i.test(s)) return "";
    if (/[\x00-\x1f\x7f]/.test(s)) return "";
    var rest = s.slice(8);
    if (!rest || rest.charAt(0) === "/") return "";
    return s.replace(/["'()\\<>\s]/g, encodeURIComponent);
  }

  function resolveColor(raw) {
    var norm = String(raw == null ? "" : raw).trim().toLowerCase();
    if (!norm) return "grey";
    return COLOR_ALIASES[norm] || "grey";
  }

  function getItemAttrs(item) {
    var attrs = item ? ((item.s && item.s.attributes) || item.attributes) : null;
    return (attrs && typeof attrs === "object") ? attrs : null;
  }

  function resolveColorFromText(raw) {
    if (typeof raw !== "string") return null;
    var text = raw.trim().toLowerCase();
    if (!text) return null;
    var tokens = text.match(/[a-z]+/g);
    if (!tokens) return null;
    for (var i = 0; i < tokens.length; i += 1) {
      var tok = tokens[i];
      if (Object.prototype.hasOwnProperty.call(COLOR_ALIASES, tok)) return COLOR_ALIASES[tok];
      if (Object.prototype.hasOwnProperty.call(EXTRA_COLOR_TOKENS, tok)) return EXTRA_COLOR_TOKENS[tok];
    }
    return null;
  }

  function resolveCardColor(config, items) {
    var cfg = config || {};
    var rawCfg = cfg.color == null ? "" : String(cfg.color).trim().toLowerCase();
    if (rawCfg && rawCfg !== "auto") return resolveColor(cfg.color);
    if (!Array.isArray(items)) return "grey";
    var i;
    for (i = 0; i < items.length; i += 1) {
      var a1 = getItemAttrs(items[i]);
      if (a1 && typeof a1.vehicle_color === "string") {
        var vc = a1.vehicle_color.trim().toLowerCase();
        if (VALID_COLORS.indexOf(vc) >= 0) return vc;
      }
    }
    for (i = 0; i < items.length; i += 1) {
      var a2 = getItemAttrs(items[i]);
      if (a2) {
        var fromName = resolveColorFromText(a2.vehicle_color_name);
        if (fromName) return fromName;
      }
    }
    for (i = 0; i < items.length; i += 1) {
      var a3 = getItemAttrs(items[i]);
      if (a3 && typeof a3.vehicle_color_code === "string") {
        var code = a3.vehicle_color_code.trim().toUpperCase();
        if (Object.prototype.hasOwnProperty.call(VEHICLE_COLOR_CODE_MAP, code)) {
          return VEHICLE_COLOR_CODE_MAP[code];
        }
      }
    }
    return "grey";
  }

  function resolveHeroImage(config, items) {
    var cfg = config || {};
    if (cfg.image) {
      var safeCfg = sanitizeUrl(cfg.image);
      if (safeCfg) return safeCfg;
    }
    if (Array.isArray(items)) {
      for (var i = 0; i < items.length; i += 1) {
        var r = items[i];
        var attrImg = r && r.s && r.s.attributes && r.s.attributes.vehicle_image;
        if (attrImg) {
          var safeAttr = sanitizeUrl(attrImg);
          if (safeAttr) return safeAttr;
        }
      }
    }
    var color = resolveCardColor(cfg, items);
    return HERO_IMAGES[color] || DEFAULT_HERO;
  }

  function requiresConfirmation(actionId) {
    return Boolean(CONFIRM_ACTIONS[String(actionId || "")]);
  }

  function hhmmToMinutes(hhmm) {
    if (!hhmm || typeof hhmm !== "string") return null;
    var parts = hhmm.split(":");
    if (parts.length < 2) return null;
    var hh = parseInt(parts[0], 10);
    var mm = parseInt(parts[1], 10);
    if (isNaN(hh) || isNaN(mm)) return null;
    return ((hh * 60 + mm) % 1440 + 1440) % 1440;
  }

  function minutesToHhmm(mins) {
    var norm = ((Math.round(mins) % 1440) + 1440) % 1440;
    var hh = Math.floor(norm / 60);
    var mm = norm % 60;
    return String(hh).padStart(2, "0") + ":" + String(mm).padStart(2, "0");
  }

  function parseRemainingChargeMinutes(remState) {
    if (!remState || remState.state == null) return null;
    var rawStr = String(remState.state).trim();
    var lower = rawStr.toLowerCase();
    if (!rawStr || lower === "unknown" || lower === "unavailable" || lower === "none") return null;
    var raw = parseFloat(rawStr.replace(",", "."));
    if (!Number.isFinite(raw) || raw <= 0) return null;
    var unit = (remState.attributes && remState.attributes.unit_of_measurement)
      ? String(remState.attributes.unit_of_measurement).trim().toLowerCase()
      : "";
    var mins = (unit === "h" || unit === "hr" || unit === "hrs" || unit === "hour" || unit === "hours")
      ? Math.round(raw * 60)
      : Math.round(raw);
    return (mins > 0 && mins <= 1440) ? mins : null;
  }

  function computeTimelineSegments(startMin, endMin, nextDay) {
    if (startMin === null || endMin === null) return [];
    var sPct = (startMin / 1440) * 100;
    var ePct = (endMin / 1440) * 100;
    if (nextDay || endMin <= startMin) {
      return [
        { left: sPct.toFixed(2), width: (100 - sPct).toFixed(2) },
        { left: "0", width: ePct.toFixed(2) },
      ];
    }
    return [{ left: sPct.toFixed(2), width: Math.max(2, ePct - sPct).toFixed(2) }];
  }

  function clampChargeHours(val) {
    var n = Number(val);
    if (!Number.isFinite(n)) return 6;
    return Math.max(1, Math.min(12, Math.round(n)));
  }

  function cloneChargeDraft(d) {
    var src = d || {};
    var days = normalizeDaysList(src.days) || [1, 2, 3, 4, 5, 6, 7];
    return {
      mode: typeof src.mode === "string" ? src.mode : "off",
      startTime: typeof src.startTime === "string" && src.startTime ? src.startTime : "23:00",
      durationHours: clampChargeHours(src.durationHours != null ? src.durationHours : 6),
      days: days.slice(),
    };
  }

  function areChargeDraftsEqual(a, b) {
    if (!a || !b) return false;
    if (a.mode !== b.mode || a.startTime !== b.startTime) return false;
    if (clampChargeHours(a.durationHours) !== clampChargeHours(b.durationHours)) return false;
    var da = normalizeDaysList(a.days) || [];
    var db = normalizeDaysList(b.days) || [];
    return da.join(",") === db.join(",");
  }

  function resolveChargeTimelineState(opts) {
    var o = opts || {};
    var schedWinAlive = Boolean(o.schedWinAlive);
    var swAttrs = o.swAttrs || {};
    var swState = o.swState != null ? String(o.swState) : "";
    var winMode = o.winMode ? String(o.winMode) : "";
    var t = o.t || {};

    var effectiveAction = (schedWinAlive && typeof swAttrs.effective_action === "string") ? swAttrs.effective_action : "";
    var planReason = (schedWinAlive && typeof swAttrs.plan_reason === "string") ? swAttrs.plan_reason : "";
    var backendWinMode = (schedWinAlive && typeof swAttrs.window_mode === "string") ? swAttrs.window_mode : "";
    var rawSmartAction = (schedWinAlive && typeof swAttrs.smart_preview_action === "string") ? swAttrs.smart_preview_action : "";
    var isLegacy = !winMode && !effectiveAction && !backendWinMode && !rawSmartAction;

    function makeEmpty(label) {
      return { visible: true, kind: "empty", segs: [], label: label, segKey: "empty|" + String(label || "") };
    }

    function makeWindowBar(startStr, endStr, nextDayFlag) {
      var sMin = hhmmToMinutes(startStr || "23:00");
      var eMin = hhmmToMinutes(endStr || "05:00");
      if (sMin === null || eMin === null) return makeEmpty(t.timelineNoWindow || "—");
      var nd = typeof nextDayFlag === "boolean" ? nextDayFlag : (eMin <= sMin);
      var segs = computeTimelineSegments(sMin, eMin, nd);
      var sFmt = minutesToHhmm(sMin);
      var eFmt = minutesToHhmm(eMin);
      return {
        visible: true,
        kind: "scheduled",
        segs: segs,
        label: sFmt + " → " + eFmt,
        segKey: "sched|" + sFmt + "|" + eFmt + "|" + (nd ? "1" : "0"),
      };
    }

    if (winMode === "off" || (!winMode && planReason === "mode_off")) {
      return { visible: false, kind: "hidden", segs: [], label: "", segKey: "hidden" };
    }
    if (winMode === "fixed") {
      if (typeof o.draftStartTime === "string" && hhmmToMinutes(o.draftStartTime) !== null) {
        var dStartMin = hhmmToMinutes(o.draftStartTime);
        var dHours = clampChargeHours(o.draftDurationHours != null ? o.draftDurationHours : 6);
        var dTotal = dStartMin + dHours * 60;
        return makeWindowBar(minutesToHhmm(dStartMin), minutesToHhmm(dTotal % 1440), dTotal >= 1440);
      }
      if (!schedWinAlive) return makeEmpty("—");
      return makeWindowBar(swAttrs.start_time, swAttrs.end_time, Boolean(swAttrs.next_day));
    }
    if (!schedWinAlive) {
      return makeEmpty("—");
    }
    if (isLegacy) {
      return makeWindowBar(swAttrs.start_time, swAttrs.end_time, Boolean(swAttrs.next_day));
    }
    if (winMode === "smart_departure") {
      var smartAction = rawSmartAction || (backendWinMode === "smart_departure" ? effectiveAction : "");
      var smartReason = (typeof swAttrs.smart_preview_reason === "string" && swAttrs.smart_preview_reason)
        ? swAttrs.smart_preview_reason
        : planReason;
      if (!smartAction) return makeEmpty("—");
      if (smartAction === "enable") {
        var spStart = (typeof swAttrs.smart_preview_start_time === "string" && swAttrs.smart_preview_start_time)
          ? swAttrs.smart_preview_start_time
          : (backendWinMode === "smart_departure" ? swAttrs.start_time : "");
        var spEnd = (typeof swAttrs.smart_preview_end_time === "string" && swAttrs.smart_preview_end_time)
          ? swAttrs.smart_preview_end_time
          : (backendWinMode === "smart_departure" ? swAttrs.end_time : "");
        var spNextDay = typeof swAttrs.smart_preview_next_day === "boolean"
          ? swAttrs.smart_preview_next_day
          : (backendWinMode === "smart_departure" && typeof swAttrs.next_day === "boolean" ? swAttrs.next_day : undefined);
        if (hhmmToMinutes(spStart) !== null && hhmmToMinutes(spEnd) !== null) {
          return makeWindowBar(spStart, spEnd, spNextDay);
        }
        return makeEmpty(t.timelineNoWindow || "—");
      }
      if (smartReason === "away_bypass" || swAttrs.away_bypass_active === true) {
        return makeEmpty(t.smartAwayBypass || "—");
      }
      if (smartReason === "already_charged") return makeEmpty(t.smartAlreadyCharged || "—");
      if (smartReason === "unknown_location") return makeEmpty(t.smartUnknownLocation || "—");
      if (smartReason === "charging_active") return makeEmpty(t.smartChargingActive || "—");
      if (smartReason === "late_plug_in" || smartReason === "no_departure_24h" || smartAction === "disable") {
        return makeEmpty(t.timelineImmediateIdle || "—");
      }
      return makeEmpty(t.timelineNoWindow || "—");
    }
    if (effectiveAction === "disable" || swAttrs.away_bypass_active === true) {
      if (planReason === "away_bypass" || swAttrs.away_bypass_active === true) {
        return makeEmpty(t.smartAwayBypass || "—");
      }
      return makeEmpty(t.timelineImmediateIdle || "—");
    }
    if (effectiveAction === "enable" || (swAttrs.start_time && swAttrs.end_time)) {
      return makeWindowBar(swAttrs.start_time, swAttrs.end_time, Boolean(swAttrs.next_day));
    }
    return makeEmpty(swState || t.timelineNoWindow || "—");
  }

  function formatTimestamp(raw, lang) {
    if (!raw || raw === "unknown" || raw === "unavailable") return "—";
    var dt = new Date(raw);
    if (isNaN(dt.getTime())) return String(raw);
    try {
      return dt.toLocaleTimeString(lang || "en", { hour: "2-digit", minute: "2-digit" });
    } catch (e) {
      var hh = String(dt.getHours()).padStart(2, "0");
      var mm = String(dt.getMinutes()).padStart(2, "0");
      return hh + ":" + mm;
    }
  }

  function formatMaintDateTime(raw, lang) {
    if (!raw || raw === "unknown" || raw === "unavailable") return "—";
    var dt = new Date(raw);
    if (isNaN(dt.getTime())) return String(raw);
    try {
      return dt.toLocaleString(lang || "en", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
    } catch (e) {
      return formatTimestamp(raw, lang);
    }
  }

  function parseOutcomeTsMs(raw) {
    if (raw == null || raw === "") return NaN;
    if (typeof raw === "number") return isFinite(raw) ? raw : NaN;
    var parsed = Date.parse(String(raw));
    return isNaN(parsed) ? NaN : parsed;
  }

  function isDeadStateObj(s) {
    if (!s || s.state == null) return true;
    var st = String(s.state).trim();
    return !st || st === "unavailable" || st === "unknown";
  }

  function formatCommandOutcome(cmdStateObj, localFeedback, lang, nowMs) {
    var code = String(lang || "en").slice(0, 2).toLowerCase();
    var resolvedLang = I18N[code] ? code : "en";
    var t = getTexts(resolvedLang);
    var now = (typeof nowMs === "number" && Number.isFinite(nowMs)) ? nowMs : Date.now();
    var cmdAlive = !isDeadStateObj(cmdStateObj);
    var hasLocal = Boolean(localFeedback && typeof localFeedback === "object" && typeof localFeedback.ok === "boolean");
    if (!cmdAlive && !hasLocal) return null;

    var cmdRawTs = cmdAlive ? (cmdStateObj.last_changed || cmdStateObj.last_updated || null) : null;
    var cmdMs = parseOutcomeTsMs(cmdRawTs);
    var fbRawTs = hasLocal && localFeedback.ts != null ? localFeedback.ts : null;
    var fbMs = parseOutcomeTsMs(fbRawTs);

    var useLocal = false;
    if (hasLocal) {
      if (!cmdAlive) {
        useLocal = true;
      } else if (!isNaN(fbMs)) {
        useLocal = isNaN(cmdMs) || fbMs >= cmdMs;
      }
    }

    var ok;
    var chosenTs;
    var tsMs;
    if (useLocal) {
      ok = Boolean(localFeedback.ok);
      chosenTs = fbRawTs;
      tsMs = fbMs;
    } else {
      var rawState = String(cmdStateObj.state || "");
      var trimmedLower = rawState.trim().toLowerCase();
      if (CMD_WAITING_STATES.indexOf(trimmedLower) >= 0) {
        return null;
      }
      var isErr = false;
      for (var i = 0; i < CMD_ERROR_PATTERNS.length; i += 1) {
        if (trimmedLower.indexOf(CMD_ERROR_PATTERNS[i]) >= 0) {
          isErr = true;
          break;
        }
      }
      ok = !isErr;
      chosenTs = cmdRawTs;
      tsMs = cmdMs;
    }

    if (ok) {
      if (!Number.isFinite(tsMs) || (now - tsMs) > CMD_SUCCESS_TTL_MS) {
        return null;
      }
    }

    var prefix = ok ? t.lastCommand : t.commandSendError;
    var glyph = ok ? "✓" : "✕";
    var timeStr = chosenTs != null ? formatTimestamp(chosenTs, resolvedLang) : "—";
    var text = (timeStr && timeStr !== "—")
      ? prefix + " · " + timeStr + " " + glyph
      : prefix + " " + glyph;
    return { text: text, ok: ok, tsMs: tsMs };
  }

  function resolveClimateDurationOptions(cliDurState) {
    var attrs = (cliDurState && (cliDurState.a || cliDurState.attributes)) || null;
    if (attrs && Array.isArray(attrs.allowed_durations)) {
      var seen = Object.create(null);
      var custom = [];
      for (var i = 0; i < attrs.allowed_durations.length; i += 1) {
        var d = attrs.allowed_durations[i];
        if (typeof d === "number" && Number.isInteger(d) && d > 0 && !seen[d]) {
          seen[d] = true;
          custom.push(d);
        }
      }
      if (custom.length) {
        custom.sort(function (a, b) { return a - b; });
        return custom;
      }
    }
    var cdMin = (attrs && typeof attrs.min === "number" && Number.isFinite(attrs.min)) ? attrs.min : 5;
    var cdMax = (attrs && typeof attrs.max === "number" && Number.isFinite(attrs.max)) ? attrs.max : 30;
    if (cdMax < cdMin) cdMax = cdMin;
    var base = [5, 10, 15, 20, 25, 30].filter(function (v) { return v >= cdMin && v <= cdMax; });
    if (base.length) return base;
    return cdMin === cdMax ? [cdMin] : [cdMin, cdMax];
  }

  var SVG_PATHS = {
    chart: '<rect x="3" y="3" width="18" height="18" rx="2"/><line x1="8" y1="17" x2="8" y2="11"/><line x1="12" y1="17" x2="12" y2="7"/><line x1="16" y1="17" x2="16" y2="14"/>',
    overview: '<rect x="3" y="3" width="8" height="8" rx="2"/><rect x="13" y="3" width="8" height="8" rx="2"/><rect x="3" y="13" width="8" height="8" rx="2"/><rect x="13" y="13" width="8" height="8" rx="2"/>',
    climate: '<path d="M12 12c0-3 2.5-5 5-5 1.8 0 3 1.2 3 3 0 2.2-2 3.5-5 3.5"/><path d="M12 12c3 0 5 2.5 5 5 0 1.8-1.2 3-3 3-2.2 0-3.5-2-3.5-5"/><path d="M12 12c0 3-2.5 5-5 5-1.8 0-3-1.2-3-3 0-2.2 2-3.5 5-3.5"/><path d="M12 12c-3 0-5-2.5-5-5 0-1.8 1.2-3 3-3 2.2 0 3.5 2 3.5 5"/><circle cx="12" cy="12" r="1.5"/>',
    charging: '<polygon points="13 2 4 14 11 14 10 22 20 10 13 10 13 2"/>',
    security: '<path d="M12 21s7-3.6 7-9.5V5.5L12 3 5 5.5v6C5 17.4 12 21 12 21z"/><path d="M9.5 12l1.8 1.8L15 10"/>',
    battery: '<rect x="2" y="7" width="17" height="10" rx="2"/><line x1="22" y1="10" x2="22" y2="14"/><polygon points="11 9.5 8 12.5 10.5 12.5 9.5 15 13 11.5 10.5 11.5 11 9.5"/>',
    bolt: '<polygon points="13 2 4 14 11 14 10 22 20 10 13 10 13 2"/>',
    fast_charge: '<polygon points="10.5 2 3.5 13 9 13 8 22 15.5 10.5 10.2 10.5 10.5 2"/><polygon points="18.5 4 14 11.5 17.5 11.5 16.5 18 21.5 9.5 18 9.5 18.5 4"/>',
    route: '<circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="6" r="2.5"/><path d="M8.5 18H14a3 3 0 0 0 0-6H10a3 3 0 0 1 0-6h5.5"/>',
    gauge: '<path d="M4.5 17.5A9 9 0 1 1 19.5 17.5"/><line x1="12" y1="13" x2="16" y2="9"/><circle cx="12" cy="13" r="1.5"/>',
    plug: '<path d="M9 3v4"/><path d="M15 3v4"/><path d="M7 7h10v4a5 5 0 0 1-10 0V7z"/><path d="M12 16v5"/>',
    clock: '<circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 14"/>',
    volt: '<path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z"/>',
    current: '<polyline points="3 12 7 12 10 5 14 19 17 12 21 12"/>',
    home: '<path d="M3 10.5L12 3l9 7.5"/><path d="M5 9.5V20h14V9.5"/><path d="M9.5 20v-5.5h5V20"/>',
    pin: '<path d="M12 21s-6-5.2-6-10.5a6 6 0 1 1 12 0C18 15.8 12 21 12 21z"/><circle cx="12" cy="10.5" r="2"/>',
    lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    unlock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.6-1.7"/>',
    fan: '<path d="M12 12c0-3 2.5-5 5-5 1.8 0 3 1.2 3 3 0 2.2-2 3.5-5 3.5"/><path d="M12 12c3 0 5 2.5 5 5 0 1.8-1.2 3-3 3-2.2 0-3.5-2-3.5-5"/><path d="M12 12c0 3-2.5 5-5 5-1.8 0-3-1.2-3-3 0-2.2 2-3.5 5-3.5"/><path d="M12 12c-3 0-5-2.5-5-5 0-1.8 1.2-3 3-3 2.2 0 3.5 2 3.5 5"/><circle cx="12" cy="12" r="1.5"/>',
    snow: '<line x1="12" y1="3" x2="12" y2="21"/><line x1="4.2" y1="7.5" x2="19.8" y2="16.5"/><line x1="19.8" y1="7.5" x2="4.2" y2="16.5"/>',
    flame: '<path d="M12 3c2.5 3 5 5.8 5 9.5a5 5 0 1 1-10 0c0-2.4 1.3-4.6 3-6.5.2 1.8 1.2 2.8 2 3.2.2-2.2 0-4.2 0-6.2z"/>',
    trunk: '<path d="M3 16h14l2-4.5L15 8H6L3 12v4z"/><circle cx="7" cy="17.5" r="2"/><circle cx="16.5" cy="17.5" r="2"/><path d="M17 9.5L21 6"/>',
    lights: '<path d="M9 7h4a5 5 0 0 1 0 10H9V7z"/><line x1="3" y1="9" x2="6" y2="9"/><line x1="3" y1="12" x2="6" y2="12"/><line x1="3" y1="15" x2="6" y2="15"/>',
    wake: '<path d="M12 3v7"/><path d="M7.1 5.6a8 8 0 1 0 9.8 0"/>',
    refresh: '<polyline points="20 5 20 10 15 10"/><path d="M19.5 14a7.5 7.5 0 1 1-1.8-6.4L20 10"/>',
    gps: '<circle cx="12" cy="12" r="6"/><line x1="12" y1="2" x2="12" y2="6"/><line x1="12" y1="18" x2="12" y2="22"/><line x1="2" y1="12" x2="6" y2="12"/><line x1="18" y1="12" x2="22" y2="12"/>',
    shield: '<path d="M12 21s7-3.6 7-9.5V5.5L12 3 5 5.5v6C5 17.4 12 21 12 21z"/>',
    seat: '<path d="M7 4l2 10h8l2 5"/><path d="M6 17h9"/><circle cx="7" cy="4" r="1"/>',
    windshield: '<path d="M4 16L7 7h10l3 9H4z"/><path d="M9 19c.8-.9.8-2.1 0-3"/><path d="M15 19c.8-.9.8-2.1 0-3"/>',
    rear_defrost: '<rect x="4" y="6" width="16" height="10" rx="2"/><path d="M8.5 19c.8-.9.8-2.1 0-3"/><path d="M12 19c.8-.9.8-2.1 0-3"/><path d="M15.5 19c.8-.9.8-2.1 0-3"/>',
    steering: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2"/><line x1="4.5" y1="10" x2="10" y2="11.5"/><line x1="19.5" y1="10" x2="14" y2="11.5"/><line x1="12" y1="14" x2="12" y2="20"/>',
    window: '<rect x="4" y="5" width="16" height="14" rx="2"/><line x1="4" y1="12" x2="20" y2="12"/>',
    sunroof: '<path d="M4 15h16"/><path d="M6 15l3-6h8l1 3"/>',
    tire: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="3.2"/><line x1="12" y1="3.5" x2="12" y2="8.8"/><line x1="12" y1="15.2" x2="12" y2="20.5"/><line x1="3.5" y1="12" x2="8.8" y2="12"/><line x1="15.2" y1="12" x2="20.5" y2="12"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><line x1="3" y1="10" x2="21" y2="10"/><line x1="8" y1="3" x2="8" y2="7"/><line x1="16" y1="3" x2="16" y2="7"/>',
    check: '<polyline points="4 12.5 9.5 18 20 6"/>',
    alert: '<path d="M12 3L2.5 19.5h19L12 3z"/><line x1="12" y1="10" x2="12" y2="14"/><circle cx="12" cy="17" r="0.8"/>',
    thermometer: '<path d="M14 14.8V5a2 2 0 1 0-4 0v9.8a3.5 3.5 0 1 0 4 0z"/>',
    minus: '<line x1="5" y1="12" x2="19" y2="12"/>',
    plus: '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>',
    wrench: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
  };

  function svgIcon(name, cls) {
    var body = SVG_PATHS[String(name || "")] || '<circle cx="12" cy="12" r="4"/>';
    var clsAttr = "lp-ico" + (cls ? " " + escapeHtml(cls) : "");
    return '<svg class="' + clsAttr + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + body + "</svg>";
  }

  function renderCarTopViewSvg(t) {
    var ariaLabel = escapeHtml((t && t.bpAriaLabel) ? t.bpAriaLabel : "Vehicle blueprint");
    return (
      '<svg class="bp-svg" viewBox="0 0 200 340" role="img" aria-label="' + ariaLabel + '">' +
        "<defs>" +
          '<linearGradient id="lp-bp-paint-grad" x1="0" y1="0" x2="1" y2="1">' +
            '<stop offset="0%" stop-color="var(--lp-car-paint-hi, #6B7280)"/>' +
            '<stop offset="52%" stop-color="var(--lp-car-paint, #4B5563)"/>' +
            '<stop offset="100%" stop-color="var(--lp-car-paint-lo, #333A45)"/>' +
          "</linearGradient>" +
          '<linearGradient id="lp-bp-beam-grad" x1="0" y1="1" x2="0" y2="0">' +
            '<stop offset="0%" stop-color="#F59E0B" stop-opacity="0.55"/>' +
            '<stop offset="100%" stop-color="#F59E0B" stop-opacity="0"/>' +
          "</linearGradient>" +
        "</defs>" +
        '<ellipse class="bp-shadow" cx="100" cy="172" rx="62" ry="152"/>' +
        '<rect class="bp-wheel" data-bp-wheel="front_left" x="41" y="60" width="12" height="38" rx="4"/>' +
        '<rect class="bp-wheel" data-bp-wheel="front_right" x="147" y="60" width="12" height="38" rx="4"/>' +
        '<rect class="bp-wheel" data-bp-wheel="rear_left" x="41" y="232" width="12" height="38" rx="4"/>' +
        '<rect class="bp-wheel" data-bp-wheel="rear_right" x="147" y="232" width="12" height="38" rx="4"/>' +
        '<path class="bp-body" d="M 100 22 C 126 22 144 29 149 42 C 152 50 153 60 153 74 C 156 80 156 92 153 98 L 152 228 C 156 235 156 250 152 258 C 151 278 148 296 142 306 C 135 316 119 320 100 320 C 81 320 65 316 58 306 C 52 296 49 278 48 258 C 44 250 44 235 48 228 L 47 98 C 44 92 44 80 47 74 C 47 60 48 50 51 42 C 56 29 74 22 100 22 Z"/>' +
        '<path class="bp-trim" d="M 74 26 Q 100 23 126 26 L 122 30 Q 100 28 78 30 Z"/>' +
        '<g class="bp-headlights" data-bp-part="headlights">' +
          '<path class="bp-light-beam" d="M 54 29 L 34 2 L 78 2 L 73 27 Z M 146 29 L 166 2 L 122 2 L 127 27 Z"/>' +
          '<path class="bp-light-lens" d="M 52 38 Q 60 28 76 28 L 72 34 Q 61 35 55 43 Z M 148 38 Q 140 28 124 28 L 128 34 Q 139 35 145 43 Z"/>' +
        "</g>" +
        '<g class="bp-part" data-bp-part="hood">' +
          '<path d="M 56 42 Q 100 32 144 42 L 138 96 Q 100 90 62 96 Z"/>' +
          '<path class="bp-crease" d="M 72 46 Q 74 68 70 90 M 128 46 Q 126 68 130 90"/>' +
        "</g>" +
        '<path class="bp-mirror" d="M 48 106 L 33 109 Q 29 111 31 117 Q 33 121 48 117 Z M 152 106 L 167 109 Q 171 111 169 117 Q 167 121 152 117 Z"/>' +
        '<path class="bp-glass" d="M 62 99 Q 100 92 138 99 L 133 134 Q 100 128 67 134 Z"/>' +
        '<path class="bp-glass-glint" d="M 72 103 L 88 100 L 80 128 L 68 130 Z"/>' +
        '<path class="bp-rail" d="M 60 132 L 62 252 M 140 132 L 138 252"/>' +
        '<rect class="bp-glass" x="65" y="136" width="70" height="114" rx="10"/>' +
        '<g class="bp-part bp-sunroof" data-bp-part="sunroof">' +
          '<rect class="bp-sunroof-pane" x="68" y="140" width="64" height="58" rx="7"/>' +
          '<path class="bp-sunroof-vent" d="M 72 197 L 128 197 L 124 204 L 76 204 Z"/>' +
        "</g>" +
        '<rect class="bp-part" data-bp-part="sunroof_blind" x="70" y="236" width="60" height="4" rx="2"/>' +
        '<path class="bp-part" data-bp-part="windows" d="M 52 122 L 58 124 L 58 242 L 52 246 Z M 148 122 L 142 124 L 142 242 L 148 246 Z"/>' +
        '<g class="bp-part bp-door-fl" data-bp-part="front_left_door"><path d="M 47 124 L 53 124 L 53 184 L 47 184 Z"/><line class="bp-handle" x1="49" y1="166" x2="49" y2="176"/></g>' +
        '<g class="bp-part bp-door-fr" data-bp-part="front_right_door"><path d="M 147 124 L 153 124 L 153 184 L 147 184 Z"/><line class="bp-handle" x1="151" y1="166" x2="151" y2="176"/></g>' +
        '<g class="bp-part bp-door-rl" data-bp-part="rear_left_door"><path d="M 47 188 L 53 188 L 53 246 L 48 246 Z"/><line class="bp-handle" x1="49" y1="226" x2="49" y2="236"/></g>' +
        '<g class="bp-part bp-door-rr" data-bp-part="rear_right_door"><path d="M 147 188 L 153 188 L 152 246 L 147 246 Z"/><line class="bp-handle" x1="151" y1="226" x2="151" y2="236"/></g>' +
        '<path class="bp-glass" d="M 66 254 Q 100 260 134 254 L 139 286 Q 100 293 61 286 Z"/>' +
        '<g class="bp-part" data-bp-part="trunk">' +
          '<path d="M 61 290 Q 100 296 139 290 L 143 310 Q 100 320 57 310 Z"/>' +
          '<path class="bp-taillight-bar" d="M 62 306 Q 100 313 138 306"/>' +
        "</g>" +
        '<rect class="bp-part" data-bp-part="tailgate_moving" x="76" y="317" width="48" height="5" rx="2.5"/>' +
        '<g class="bp-lock-badge" data-bp-lock transform="translate(100, 170)">' +
          '<circle class="bp-lock-ring" cx="0" cy="0" r="11"/>' +
          '<path class="bp-lock-shackle" d="M -3.5 -1 V -3.5 A 3.5 3.5 0 0 1 3.5 -3.5 V -1"/>' +
          '<rect class="bp-lock-body" x="-5" y="-1" width="10" height="7" rx="1.8"/>' +
        "</g>" +
      "</svg>"
    );
  }

  function formatMetric(s, lang) {
    if (!s || s.state == null) return "—";
    var rawStr = String(s.state).trim();
    if (!rawStr || rawStr === "unavailable" || rawStr === "unknown") return "—";
    var u = (s.attributes && s.attributes.unit_of_measurement) ? String(s.attributes.unit_of_measurement) : "";
    var n = Number(rawStr);
    if (isNaN(n) || !isFinite(n)) return u ? rawStr + " " + u : rawStr;

    var dp = (s.attributes && typeof s.attributes.suggested_display_precision === "number")
      ? s.attributes.suggested_display_precision
      : null;
    var v;
    if (dp !== null && dp >= 0 && !(dp === 0 && (u === "km" || u === "mi" || u === "min" || u === "%" || u === "W"))) {
      v = n.toFixed(dp);
    } else if (u === "km" || u === "mi" || u === "min" || u === "%" || u === "W") {
      v = String(Math.round(n));
    } else if (u === "bar") {
      v = n.toFixed(2);
    } else if (u === "kWh" || u === "Wh" || u === "MWh") {
      v = String(Math.round(n * 100) / 100);
    } else if (u === "°C" || u === "°F" || u === "A" || u === "kW") {
      v = String(Math.round(n * 10) / 10);
    } else if (Number.isInteger(n)) {
      v = String(n);
    } else {
      v = String(Math.round(n * 100) / 100);
    }
    return u ? v + " " + u : v;
  }

  function parseStateNumber(s) {
    var n = s ? parseFloat(s.state) : NaN;
    return isNaN(n) || !isFinite(n) ? null : n;
  }

  function formatEntityStateDisplay(s, hass) {
    if (isDeadStateObj(s)) return "—";
    var rawStr = String(s.state).trim();
    var lang = getLang(hass);
    var n = Number(rawStr);
    if (!isNaN(n) && isFinite(n)) {
      return formatMetric(s, lang);
    }
    if (hass && typeof hass.formatEntityState === "function" && !(s.attributes && s.attributes.unit_of_measurement)) {
      try { return hass.formatEntityState(s); } catch (e) { /* fall through */ }
    }
    return formatMetric(s, lang);
  }

  function isEntityOn(ent) {
    return Boolean(ent && ent.s && ent.s.state === "on");
  }

  function collectIntegrationItems(hass, config) {
    var c = config || {};
    var prefix = c.prefix != null ? String(c.prefix) : "lepas_";
    var integration = c.integration != null ? String(c.integration) : "lepas";
    var out = [];
    if (!hass || !hass.states) return out;
    var strip = function (o) {
      return o.indexOf(prefix) === 0 ? o.slice(prefix.length) : o;
    };
    var reg = hass.entities;
    if (reg) {
      for (var id in reg) {
        if (!Object.prototype.hasOwnProperty.call(reg, id)) continue;
        if (!reg[id] || reg[id].platform !== integration) continue;
        var s = hass.states[id];
        if (s) {
          var dot = id.indexOf(".");
          out.push({ id: id, domain: dot >= 0 ? id.slice(0, dot) : "", key: strip(id.slice(dot + 1)), s: s });
        }
      }
    }
    if (!out.length) {
      for (var sid in hass.states) {
        if (!Object.prototype.hasOwnProperty.call(hass.states, sid)) continue;
        var sdot = sid.indexOf(".");
        if (sdot < 0) continue;
        var obj = sid.slice(sdot + 1);
        if (obj.indexOf(prefix) === 0) {
          out.push({ id: sid, domain: sid.slice(0, sdot), key: strip(obj), s: hass.states[sid] });
        }
      }
    }
    return out;
  }

  function findDomainEntity(items, domain) {
    for (var i = 2; i < arguments.length; i += 1) {
      var k = arguments[i];
      for (var j = 0; j < items.length; j += 1) {
        if (items[j].domain === domain && items[j].key === k) return items[j];
      }
    }
    return null;
  }

  function dispatchMoreInfo(host, id) {
    if (!host || !id) return;
    host.dispatchEvent(new CustomEvent("hass-more-info", {
      bubbles: true,
      composed: true,
      detail: { entityId: id },
    }));
  }

  function emitEditorConfig(editor, patch, clearKeys) {
    var next = Object.assign({}, editor._config, patch);
    if (Array.isArray(clearKeys)) {
      for (var i = 0; i < clearKeys.length; i += 1) {
        if (next[clearKeys[i]] === "") delete next[clearKeys[i]];
      }
    }
    editor._config = next;
    editor.dispatchEvent(new CustomEvent("config-changed", {
      detail: { config: next },
      bubbles: true,
      composed: true,
    }));
  }

  var CONS_UNIT_STORAGE_KEYS = { ev: "lepas_card_cons_ev_unit", hybrid: "lepas_card_cons_hyb_unit" };
  function loadConsUnitModes() {
    var modes = { ev: "per_100", hybrid: "per_100" };
    try {
      if (typeof localStorage !== "undefined" && localStorage && typeof localStorage.getItem === "function") {
        if (localStorage.getItem(CONS_UNIT_STORAGE_KEYS.ev) === "per_km") modes.ev = "per_km";
        if (localStorage.getItem(CONS_UNIT_STORAGE_KEYS.hybrid) === "per_km") modes.hybrid = "per_km";
      }
    } catch (e) { /* ignore storage restrictions */ }
    return modes;
  }
  function saveConsUnitMode(kind, mode) {
    var key = CONS_UNIT_STORAGE_KEYS[kind];
    if (!key) return;
    try {
      if (typeof localStorage !== "undefined" && localStorage && typeof localStorage.setItem === "function") {
        localStorage.setItem(key, mode === "per_km" ? "per_km" : "per_100");
      }
    } catch (e) { /* ignore storage restrictions */ }
  }
  function formatConsumptionCell(hassOrCard, ent, kind, defaultUnit, mode) {
    var hass = (hassOrCard && hassOrCard._hass !== undefined) ? hassOrCard._hass : hassOrCard;
    if (!ent || isDeadStateObj(ent.s)) return "—";
    var num = parseStateNumber(ent.s);
    if (mode === "per_km") {
      if (num === null || !isFinite(num)) return "—";
      if (kind === "ev") return (Math.round(num * 10) / 1000).toFixed(3) + " kWh/km";
      if (num <= 0) return "—";
      return (Math.round((100 / num) * 10) / 10).toFixed(1) + " km/L";
    }
    var disp = formatEntityStateDisplay(ent.s, hass);
    if (disp !== "—" && !(ent.s.attributes && ent.s.attributes.unit_of_measurement) && num !== null) {
      return disp + " " + defaultUnit;
    }
    return disp;
  }

  function formatConsumptionSampleSub(ent) {
    if (!ent || !ent.s || ent.s.state === "unavailable" || !ent.s.attributes) return "";
    var attrs = ent.s.attributes;
    var sampled = safeNonNegNumber(attrs.sampled_km);
    if (sampled === null || sampled <= 0) return "";
    var rSampled = Math.round(sampled);
    if (rSampled <= 0) return "";
    var target = safeNonNegNumber(attrs.window_target_km);
    if (target !== null && target > 0) {
      var rTarget = Math.round(target);
      if (sampled >= target || rSampled >= rTarget) return "";
      return rSampled + "/" + rTarget + " km";
    }
    return rSampled + " km";
  }

  function buildConsRowHtml(opts) {
    return '<div class="cons-row' + (opts.hidden ? ' hidden" hidden' : '"') + ' data-bind="' + escapeHtml(opts.rowBind) + '">' +
      '<div class="cons-row-hdr">' +
        '<span class="cons-row-title">' + svgIcon(opts.iconName, "sec-ico") + "<span>" + escapeHtml(opts.rowLabel) + "</span></span>" +
        '<div class="seg-switch cons-unit-seg" role="group" aria-label="' + escapeHtml(opts.toggleTitle) + '" title="' + escapeHtml(opts.toggleTitle) + '">' +
          '<button type="button" class="seg-btn is-active" data-cons-kind="' + escapeHtml(opts.kind) + '" data-cons-unit="per_100" data-bind="' + escapeHtml(opts.b100) + '" aria-pressed="true">' + escapeHtml(opts.u100Lbl) + "</button>" +
          '<button type="button" class="seg-btn" data-cons-kind="' + escapeHtml(opts.kind) + '" data-cons-unit="per_km" data-bind="' + escapeHtml(opts.bKm) + '" aria-pressed="false">' + escapeHtml(opts.uKmLbl) + "</button>" +
        "</div>" +
      "</div>" +
      '<div class="cons-grid">' +
        opts.cells.map(function (c) {
          var entAttr = c.ent ? (' role="button" tabindex="0" data-e="' + escapeHtml(c.ent.id) + '"') : "";
          return '<div class="cons-cell" data-bind="' + escapeHtml(c.cellBind) + '"' + entAttr + ">" +
            '<span class="cons-cell-lbl">' + escapeHtml(c.label) + "</span>" +
            '<span class="cons-cell-val num" data-bind="' + escapeHtml(c.valBind) + '">—</span>' +
            (c.subBind ? ('<span class="stats-cell-sub num hidden" data-bind="' + escapeHtml(c.subBind) + '"></span>') : "") +
          "</div>";
        }).join("") +
      "</div>" +
    "</div>";
  }

  function syncInteractiveCellAttrs(cellEl, ent) {
    if (!cellEl) return;
    if (ent && ent.id) {
      cellEl.setAttribute("role", "button");
      cellEl.setAttribute("tabindex", "0");
      cellEl.setAttribute("data-e", ent.id);
    } else {
      cellEl.removeAttribute("role");
      cellEl.removeAttribute("tabindex");
      cellEl.removeAttribute("data-e");
    }
  }

  function formatChargingKpiValue(kEnt, hass, lang, scope) {
    if (!kEnt || isDeadStateObj(kEnt.s)) return "—";
    var kAttrs = kEnt.s.attributes || {};
    var kUnit = kAttrs.unit_of_measurement ? String(kAttrs.unit_of_measurement) : "kWh";
    var kDp = typeof kAttrs.suggested_display_precision === "number" ? kAttrs.suggested_display_precision : null;
    if (scope === "home") {
      var homeNum = safeNonNegNumber(kAttrs.home_kwh);
      return homeNum !== null
        ? formatMetric({ state: String(homeNum), attributes: { unit_of_measurement: kUnit, suggested_display_precision: kDp } }, lang)
        : "—";
    }
    if (scope === "away") {
      var awayNum = safeNonNegNumber(kAttrs.away_kwh);
      return awayNum !== null
        ? formatMetric({ state: String(awayNum), attributes: { unit_of_measurement: kUnit, suggested_display_precision: kDp } }, lang)
        : "—";
    }
    var kDisp = formatEntityStateDisplay(kEnt.s, hass);
    return (kDisp !== "—" && !(kAttrs.unit_of_measurement) && parseStateNumber(kEnt.s) !== null)
      ? (kDisp + " " + kUnit)
      : kDisp;
  }

  function applyConsumptionBindings(root, hass, modes, vm) {
    var consModes = modes || { ev: "per_100", hybrid: "per_100" };
    var toggleSync = [
      { bind100: "consEvPer100Btn", bindKm: "consEvPerKmBtn", mode: consModes.ev },
      { bind100: "consHybPer100Btn", bindKm: "consHybPerKmBtn", mode: consModes.hybrid },
    ];
    for (var ti = 0; ti < toggleSync.length; ti += 1) {
      var ts = toggleSync[ti];
      var btn100 = root.querySelector('[data-bind="' + ts.bind100 + '"]');
      var btnKm = root.querySelector('[data-bind="' + ts.bindKm + '"]');
      var isPerKm = ts.mode === "per_km";
      if (btn100) {
        btn100.classList.toggle("is-active", !isPerKm);
        btn100.setAttribute("aria-pressed", !isPerKm ? "true" : "false");
      }
      if (btnKm) {
        btnKm.classList.toggle("is-active", isPerKm);
        btnKm.setAttribute("aria-pressed", isPerKm ? "true" : "false");
      }
    }

    var rowSync = [
      { bind: "consEvRow", hidden: !vm.hasEvCons },
      { bind: "consHybridRow", hidden: !vm.hasHybridCons },
    ];
    for (var ri = 0; ri < rowSync.length; ri += 1) {
      var rs = rowSync[ri];
      var rEls = root.querySelectorAll('[data-bind="' + rs.bind + '"], [data-stats-mirror="' + rs.bind + '"]');
      for (var rj = 0; rj < rEls.length; rj += 1) {
        rEls[rj].classList.toggle("hidden", rs.hidden);
        rEls[rj].hidden = rs.hidden;
      }
    }

    var consBindings = [
      { cell: "consEv50Cell", val: "consEv50Val", ent: vm.avgEnergy50, kind: "ev", unit: "kWh/100 km" },
      { cell: "consEv100Cell", val: "consEv100Val", sub: "consEv100Sub", ent: vm.evCons100, kind: "ev", unit: "kWh/100 km" },
      { cell: "consEv1000Cell", val: "consEv1000Val", sub: "consEv1000Sub", ent: vm.evCons1000, kind: "ev", unit: "kWh/100 km" },
      { cell: "consEvStartCell", val: "consEvStartVal", sub: "consEvStartSub", ent: vm.evConsStart, kind: "ev", unit: "kWh/100 km" },
      { cell: "consHyb50Cell", val: "consHyb50Val", ent: vm.avgFuel50, kind: "hybrid", unit: "L/100 km" },
      { cell: "consHyb100Cell", val: "consHyb100Val", sub: "consHyb100Sub", ent: vm.hybCons100, kind: "hybrid", unit: "L/100 km" },
      { cell: "consHyb1000Cell", val: "consHyb1000Val", sub: "consHyb1000Sub", ent: vm.hybCons1000, kind: "hybrid", unit: "L/100 km" },
      { cell: "consHybStartCell", val: "consHybStartVal", sub: "consHybStartSub", ent: vm.hybConsStart, kind: "hybrid", unit: "L/100 km" },
    ];
    for (var csi = 0; csi < consBindings.length; csi += 1) {
      var cb = consBindings[csi];
      var cellText = formatConsumptionCell(hass, cb.ent, cb.kind, cb.unit, consModes[cb.kind]);
      var consCells = root.querySelectorAll('[data-bind="' + cb.cell + '"], [data-stats-mirror="' + cb.cell + '"]');
      for (var cj = 0; cj < consCells.length; cj += 1) {
        syncInteractiveCellAttrs(consCells[cj], cb.ent);
      }
      var consVals = root.querySelectorAll('[data-bind="' + cb.val + '"], [data-stats-mirror="' + cb.val + '"]');
      for (var vj = 0; vj < consVals.length; vj += 1) {
        consVals[vj].textContent = cellText;
      }
      if (cb.sub) {
        var subText = formatConsumptionSampleSub(cb.ent);
        var consSubs = root.querySelectorAll('[data-bind="' + cb.sub + '"]');
        for (var sj = 0; sj < consSubs.length; sj += 1) {
          consSubs[sj].textContent = subText;
          consSubs[sj].classList.toggle("hidden", !subText);
        }
      }
    }
  }

  function safeNonNegNumber(raw) {
    if (raw == null) return null;
    var n = typeof raw === "number" ? raw : parseFloat(raw);
    if (isNaN(n) || !isFinite(n)) return null;
    return n < 0 ? 0 : n;
  }

  function formatCompactNumber(n) {
    if (n == null || isNaN(n) || !isFinite(n)) return "0";
    return String(Math.round(n * 100) / 100);
  }

  function formatChartAxisLabel(rawKey, chartRange, t) {
    var s = String(rawKey || "").trim();
    if (chartRange === "12m") {
      var mm = /^\d{4}-(\d{2})$/.exec(s);
      if (mm) {
        var idx = parseInt(mm[1], 10) - 1;
        if (t && Array.isArray(t.monthsShort) && t.monthsShort[idx]) return t.monthsShort[idx];
        return mm[1];
      }
      return s.slice(0, 7);
    }
    var dm = /^\d{4}-(\d{2})-(\d{2})$/.exec(s);
    if (dm) return dm[2] + "/" + dm[1];
    return s.slice(-5);
  }

  function buildChargingChartData(chgToday, chgYear, scope, chartRange, t) {
    var rawSeries = [];
    if (chartRange === "12m") {
      rawSeries = (chgYear && chgYear.s && chgYear.s.attributes && Array.isArray(chgYear.s.attributes.monthly_series))
        ? chgYear.s.attributes.monthly_series.slice(-12)
        : [];
    } else {
      var allDaily = (chgToday && chgToday.s && chgToday.s.attributes && Array.isArray(chgToday.s.attributes.daily_series))
        ? chgToday.s.attributes.daily_series
        : [];
      rawSeries = allDaily.slice(chartRange === "30d" ? -30 : -7);
    }

    var points = [];
    var maxTotal = 0;
    for (var i = 0; i < rawSeries.length; i += 1) {
      var entry = rawSeries[i];
      if (!entry || typeof entry !== "object") continue;
      var key = chartRange === "12m" ? String(entry.month || "") : String(entry.date || "");
      var label = formatChartAxisLabel(key, chartRange, t);
      var totalRaw = safeNonNegNumber(entry.total_kwh) || 0;
      var homeRaw = safeNonNegNumber(entry.home_kwh) || 0;
      var awayRaw = safeNonNegNumber(entry.away_kwh) || 0;
      var sessions = (typeof entry.sessions_count === "number" && isFinite(entry.sessions_count))
        ? Math.max(0, Math.round(entry.sessions_count))
        : 0;
      var homeVal = 0;
      var awayVal = 0;
      var otherVal = 0;
      var barTotal = 0;
      if (scope === "home") {
        homeVal = homeRaw;
        barTotal = homeRaw;
      } else if (scope === "away") {
        awayVal = awayRaw;
        barTotal = awayRaw;
      } else {
        homeVal = homeRaw;
        awayVal = awayRaw;
        otherVal = Math.max(0, totalRaw - homeRaw - awayRaw);
        barTotal = Math.max(totalRaw, homeRaw + awayRaw);
      }
      if (barTotal > maxTotal) maxTotal = barTotal;
      points.push({
        key: key,
        label: label,
        home: homeVal,
        away: awayVal,
        other: otherVal,
        total: barTotal,
        sessions: sessions,
      });
    }
    return { points: points, maxTotal: maxTotal };
  }

  function niceChartStep(maxVal) {
    if (!(maxVal > 0)) return 1;
    var target = maxVal / 2;
    var mag = Math.pow(10, Math.floor(Math.log(target) / Math.LN10));
    var norm = target / mag;
    var steps = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];
    var nice = 10;
    for (var i = 0; i < steps.length; i += 1) {
      if (norm <= steps[i] + 1e-9) { nice = steps[i]; break; }
    }
    return Number((nice * mag).toPrecision(6));
  }

  function renderChargingChartSvg(chartData, scope, chartRange, t) {
    var points = chartData.points;
    var maxTotal = chartData.maxTotal;
    if (!points.length || maxTotal <= 0) {
      return '<div class="stats-chart-empty" data-bind="statsChartEmpty">' + escapeHtml(t.statsChartEmpty) + "</div>";
    }
    var n = points.length;
    var width = 360;
    var plotX = 42;
    var plotW = width - plotX - 6;
    var baseY = 92;
    var plotH = 76;
    var topY = baseY - plotH;
    var yStep = niceChartStep(maxTotal);
    var scaleMax = Number((yStep * 2).toPrecision(6));
    var slotW = plotW / n;
    var barW = Math.max(4, Math.min(26, slotW * 0.62));
    var labelStep = n > 12 ? Math.ceil(n / 6) : 1;

    var colsHtml = points.map(function (pt, idx) {
      var slotX = plotX + idx * slotW;
      var barX = slotX + (slotW - barW) / 2;
      var curY = baseY;
      var segs = [];

      var pushSeg = function (val, cls, segName, color) {
        if (val <= 0) return;
        var h = (val / scaleMax) * plotH;
        if (h < 1.5) h = 1.5;
        var y = curY - h;
        if (y < topY) {
          h = curY - topY;
          y = topY;
        }
        curY = y;
        segs.push(
          '<rect class="chart-bar-seg ' + cls + '" data-bar-segment="' + segName + '" x="' + barX.toFixed(1) + '" y="' + y.toFixed(1) +
          '" width="' + barW.toFixed(1) + '" height="' + h.toFixed(1) + '" rx="2" fill="' + color + '"/>'
        );
      };

      pushSeg(pt.home, "is-home", "home", "#34D399");
      pushSeg(pt.away, "is-away", "away", "#60A5FA");
      if (pt.other > 0.005) {
        pushSeg(pt.other, "is-other", "other", "#9CA3AF");
      }

      var detail;
      if (scope === "home" || scope === "away") {
        detail = pt.label + ": " + formatCompactNumber(pt.total) + " kWh";
      } else {
        detail = pt.label + ": " + formatCompactNumber(pt.total) + " kWh (" +
          t.homeEnergy + " " + formatCompactNumber(pt.home) + " · " +
          t.awayEnergy + " " + formatCompactNumber(pt.away) +
          (pt.other > 0.005 ? " · " + t.statsOtherZone + " " + formatCompactNumber(pt.other) : "") +
          ")" + (pt.sessions > 0 ? " · " + pt.sessions + " " + t.statsSessionsShort : "");
      }
      var showLabel = (idx === 0 || idx === n - 1 || idx % labelStep === 0);
      var lblHtml = showLabel
        ? '<text class="chart-axis-lbl" x="' + (slotX + slotW / 2).toFixed(1) + '" y="109" text-anchor="middle">' + escapeHtml(pt.label) + "</text>"
        : "";
      var safeDetail = escapeHtml(detail);
      return '<g class="chart-bar-col" tabindex="0" role="button" data-bar-idx="' + idx + '" data-bar-detail="' + safeDetail + '" aria-label="' + safeDetail + '">' +
        "<title>" + safeDetail + "</title>" +
        '<rect class="chart-bar-hit" x="' + slotX.toFixed(1) + '" y="' + topY + '" width="' + slotW.toFixed(1) + '" height="' + (plotH + 4) + '" fill="transparent"/>' +
        segs.join("") +
        lblHtml +
      "</g>";
    }).join("");

    var yTicks = [
      { val: 0, y: baseY, grid: false },
      { val: yStep, y: baseY - plotH / 2, grid: true },
      { val: scaleMax, y: topY, grid: true },
    ];
    var yAxisHtml = '<line class="chart-yaxis" x1="' + plotX + '" y1="' + topY + '" x2="' + plotX + '" y2="' + baseY + '"/>' +
      '<text class="chart-yaxis-unit" x="' + (plotX - 5) + '" y="8" text-anchor="end">kWh</text>' +
      yTicks.map(function (tk) {
        return (tk.grid ? '<line class="chart-gridline" x1="' + plotX + '" y1="' + tk.y + '" x2="' + (width - 6) + '" y2="' + tk.y + '"/>' : "") +
          '<text class="chart-yaxis-lbl" x="' + (plotX - 5) + '" y="' + (tk.y + 3) + '" text-anchor="end">' + escapeHtml(formatCompactNumber(tk.val)) + "</text>";
      }).join("");

    return '<svg class="stats-chart-svg" viewBox="0 0 360 118" role="img" aria-label="' + escapeHtml(t.statsChartAriaLabel) + '">' +
      yAxisHtml +
      '<line class="chart-baseline" x1="' + plotX + '" y1="' + baseY + '" x2="' + (width - 6) + '" y2="' + baseY + '"/>' +
      colsHtml +
    "</svg>";
  }

  function buildConfirmDialogHtml(t, titleId) {
    var id = escapeHtml(titleId || "lp-confirm-title");
    return '<dialog class="confirm-dialog" data-bind="confirmDialog" aria-labelledby="' + id + '">' +
      '<div class="confirm-dialog-body">' +
        '<h2 id="' + id + '" class="confirm-dialog-title" data-bind="confirmDialogTitle">' + escapeHtml(t.confirmModalTitle) + "</h2>" +
        '<p class="confirm-dialog-action" data-bind="confirmDialogAction"></p>' +
        '<p class="confirm-dialog-hint" data-bind="confirmDialogHint">' + escapeHtml(t.confirmModalHint) + "</p>" +
        '<div class="confirm-dialog-actions">' +
          '<button type="button" class="ctrl-btn" data-dialog-action="cancel" data-bind="confirmDialogCancel" autofocus>' + escapeHtml(t.confirmCancel) + "</button>" +
          '<button type="button" class="ctrl-btn is-primary" data-dialog-action="confirm" data-bind="confirmDialogConfirm">' + escapeHtml(t.confirmSend) + "</button>" +
        "</div>" +
      "</div>" +
    "</dialog>";
  }

  function createConfirmDialogController(host, opts) {
    var options = opts || {};
    var defaultCloseImmediate = Boolean(options.closeOnConfirmImmediate);
    var ctrl = {
      pendingAction: null,
      inFlight: false,
      outsidePress: false,
      boundEl: null,
      getDialog: function () {
        return host.shadowRoot ? host.shadowRoot.querySelector('[data-bind="confirmDialog"]') : null;
      },
      isOpen: function (dlg) {
        var d = dlg || ctrl.getDialog();
        return Boolean(d && (d.open || (d.hasAttribute && d.hasAttribute("open"))));
      },
      isPointerOutside: function (ev, dlg) {
        if (!ev || !dlg || typeof dlg.getBoundingClientRect !== "function") return false;
        var r = dlg.getBoundingClientRect();
        if (!r) return false;
        var x = ev.clientX;
        var y = ev.clientY;
        if (typeof x !== "number" || typeof y !== "number") return false;
        return x < r.left || x > r.right || y < r.top || y > r.bottom;
      },
      syncInFlightDisabled: function (disabled) {
        var flag = Boolean(disabled);
        var dlg = ctrl.getDialog();
        if (dlg) {
          var confirmBtn = dlg.querySelector('[data-dialog-action="confirm"]');
          var cancelBtn = dlg.querySelector('[data-dialog-action="cancel"]');
          if (confirmBtn) confirmBtn.disabled = flag;
          if (cancelBtn) cancelBtn.disabled = flag;
        }
        if (host.shadowRoot) {
          var resetBtns = host.shadowRoot.querySelectorAll("[data-stats-reset], [data-maint-record]");
          for (var i = 0; i < resetBtns.length; i += 1) {
            resetBtns[i].disabled = flag;
          }
        }
      },
      syncTexts: function (t, actionLabel) {
        var dlg = ctrl.getDialog();
        if (!dlg) return;
        var titleEl = dlg.querySelector('[data-bind="confirmDialogTitle"]');
        var actEl = dlg.querySelector('[data-bind="confirmDialogAction"]');
        var hintEl = dlg.querySelector('[data-bind="confirmDialogHint"]');
        var cancelBtn = dlg.querySelector('[data-dialog-action="cancel"]');
        var confirmBtn = dlg.querySelector('[data-dialog-action="confirm"]');
        var p = ctrl.pendingAction;
        var titleTxt = (p && p.dialogTitle) ? p.dialogTitle : t.confirmModalTitle;
        var hintTxt = (p && p.dialogHint) ? p.dialogHint : t.confirmModalHint;
        var confirmTxt = (p && p.confirmBtnText) ? p.confirmBtnText : t.confirmSend;
        if (titleEl && titleEl.textContent !== titleTxt) titleEl.textContent = titleTxt;
        if (actEl && typeof actionLabel === "string" && actEl.textContent !== actionLabel) actEl.textContent = actionLabel;
        if (hintEl && hintEl.textContent !== hintTxt) hintEl.textContent = hintTxt;
        if (cancelBtn) {
          if (cancelBtn.textContent !== t.confirmCancel) cancelBtn.textContent = t.confirmCancel;
          cancelBtn.disabled = Boolean(ctrl.inFlight);
        }
        if (confirmBtn) {
          if (confirmBtn.textContent !== confirmTxt) confirmBtn.textContent = confirmTxt;
          confirmBtn.disabled = Boolean(ctrl.inFlight);
        }
      },
      open: function (spec, t, actionEl) {
        if (ctrl.inFlight) return;
        var dlg = ctrl.getDialog();
        if (!dlg) return;
        ctrl.bind();
        var actionLabel = (spec && spec.confirmLabel)
          ? String(spec.confirmLabel)
          : ((actionEl && actionEl.textContent) ? actionEl.textContent.trim() : (spec.confirmKey || ""));
        ctrl.pendingAction = {
          domain: spec.domain,
          service: spec.service,
          data: spec.data,
          pendingKey: spec.confirmKey || spec.pendingKey || "",
          confirmLabel: actionLabel,
          dialogTitle: spec.dialogTitle || "",
          dialogHint: spec.dialogHint || "",
          confirmBtnText: spec.confirmBtnText || "",
          closeOnConfirmImmediate: (spec && typeof spec.closeOnConfirmImmediate === "boolean")
            ? spec.closeOnConfirmImmediate
            : undefined,
          execute: (spec && typeof spec.execute === "function") ? spec.execute : null,
        };
        ctrl.outsidePress = false;
        ctrl.syncTexts(t, actionLabel);
        if (!ctrl.isOpen(dlg)) {
          if (typeof dlg.showModal === "function") {
            try { dlg.showModal(); } catch (e) { dlg.setAttribute("open", ""); }
          } else {
            dlg.setAttribute("open", "");
          }
        }
      },
      close: function (returnVal, force) {
        if (ctrl.inFlight && !force) return;
        ctrl.pendingAction = null;
        ctrl.outsidePress = false;
        var dlg = ctrl.getDialog();
        if (!dlg) return;
        ctrl.syncInFlightDisabled(false);
        if (ctrl.isOpen(dlg)) {
          if (typeof dlg.close === "function") {
            try { dlg.close(returnVal || ""); } catch (e) { dlg.removeAttribute("open"); }
          } else {
            dlg.removeAttribute("open");
          }
        }
        if ("returnValue" in dlg) dlg.returnValue = "";
      },
      confirm: function (onExecute) {
        if (ctrl.inFlight) return;
        var pending = ctrl.pendingAction;
        if (!pending) return;
        var closeImmediate = (typeof pending.closeOnConfirmImmediate === "boolean")
          ? pending.closeOnConfirmImmediate
          : defaultCloseImmediate;
        var runner = (typeof pending.execute === "function") ? pending.execute : onExecute;
        if (closeImmediate) {
          ctrl.close("confirm", true);
          if (typeof runner === "function") runner(pending);
          return;
        }
        ctrl.inFlight = true;
        ctrl.syncInFlightDisabled(true);
        var settled = false;
        var finalize = function () {
          if (settled) return;
          settled = true;
          ctrl.inFlight = false;
          ctrl.syncInFlightDisabled(false);
          ctrl.close("confirm", true);
        };
        if (typeof runner === "function") {
          try {
            var res = runner(pending, finalize);
            if (res && typeof res.then === "function") {
              res.then(
                function () { finalize(); },
                function (err) {
                  if (typeof options.onError === "function") options.onError(err, pending);
                  finalize();
                }
              );
            }
          } catch (syncErr) {
            if (typeof options.onError === "function") options.onError(syncErr, pending);
            finalize();
          }
        } else {
          finalize();
        }
      },
      destroy: function () {
        ctrl.inFlight = false;
        ctrl.close("", true);
        ctrl.unbind();
      },
      onClose: function () {
        var dlg = ctrl.boundEl || ctrl.getDialog();
        if (dlg && ctrl.isOpen(dlg)) return;
        if (dlg && "returnValue" in dlg) dlg.returnValue = "";
        if (!ctrl.inFlight) {
          ctrl.pendingAction = null;
        }
        ctrl.outsidePress = false;
      },
      onCancel: function (ev) {
        if (ev && typeof ev.preventDefault === "function") ev.preventDefault();
        if (ctrl.inFlight) return;
        ctrl.close("cancel");
      },
      onPointerDown: function (ev) {
        if (ctrl.inFlight) {
          ctrl.outsidePress = false;
          return;
        }
        var dlg = ctrl.boundEl || ctrl.getDialog();
        ctrl.outsidePress = ctrl.isOpen(dlg) ? ctrl.isPointerOutside(ev, dlg) : false;
      },
      onPointerUp: function (ev) {
        var wasOutside = ctrl.outsidePress;
        ctrl.outsidePress = false;
        if (!wasOutside || ctrl.inFlight) return;
        var dlg = ctrl.boundEl || ctrl.getDialog();
        if (dlg && ctrl.isPointerOutside(ev, dlg)) {
          ctrl.close("cancel");
        }
      },
      bind: function () {
        var dlg = ctrl.getDialog();
        if (!dlg || dlg === ctrl.boundEl) return;
        ctrl.unbind();
        dlg.addEventListener("close", ctrl.onClose);
        dlg.addEventListener("cancel", ctrl.onCancel);
        dlg.addEventListener("pointerdown", ctrl.onPointerDown);
        dlg.addEventListener("pointerup", ctrl.onPointerUp);
        ctrl.boundEl = dlg;
      },
      unbind: function () {
        if (!ctrl.boundEl) return;
        ctrl.boundEl.removeEventListener("close", ctrl.onClose);
        ctrl.boundEl.removeEventListener("cancel", ctrl.onCancel);
        ctrl.boundEl.removeEventListener("pointerdown", ctrl.onPointerDown);
        ctrl.boundEl.removeEventListener("pointerup", ctrl.onPointerUp);
        ctrl.boundEl = null;
      },
    };
    return ctrl;
  }

  function translateOption(kind, val, lang) {
    var code = String(lang || "en").slice(0, 2).toLowerCase();
    var dict = I18N[code] || I18N.en;
    var key = String(val == null ? "" : val);
    if (dict && dict.options && dict.options[kind] && Object.prototype.hasOwnProperty.call(dict.options[kind], key)) {
      return dict.options[kind][key];
    }
    if (I18N.en && I18N.en.options && I18N.en.options[kind] && Object.prototype.hasOwnProperty.call(I18N.en.options[kind], key)) {
      return I18N.en.options[kind][key];
    }
    return key;
  }

  function normalizeDaysList(raw) {
    if (!Array.isArray(raw)) return null;
    var seen = Object.create(null);
    var out = [];
    for (var i = 0; i < raw.length; i += 1) {
      var n = parseInt(raw[i], 10);
      if (n >= 1 && n <= 7 && !seen[n]) {
        seen[n] = true;
        out.push(n);
      }
    }
    out.sort(function (a, b) { return a - b; });
    return out.length ? out : null;
  }

  function presetDaysForKey(key) {
    var k = String(key || "");
    if (!Object.prototype.hasOwnProperty.call(CHARGE_DAY_PRESETS, k)) return null;
    return CHARGE_DAY_PRESETS[k].slice();
  }

  function presetForDays(days) {
    var norm = normalizeDaysList(days);
    if (!norm) return "custom";
    var keys = Object.keys(CHARGE_DAY_PRESETS);
    for (var i = 0; i < keys.length; i += 1) {
      var preset = CHARGE_DAY_PRESETS[keys[i]];
      if (preset.length === norm.length && preset.join(",") === norm.join(",")) {
        return keys[i];
      }
    }
    return "custom";
  }

  function computeToggleDays(days, dayNum) {
    var cur = normalizeDaysList(days) || [];
    var d = parseInt(dayNum, 10);
    if (!(d >= 1 && d <= 7)) {
      return cur.length ? cur : [1, 2, 3, 4, 5, 6, 7];
    }
    var idx = cur.indexOf(d);
    if (idx >= 0) {
      if (cur.length <= 1) return cur.slice();
      return cur.filter(function (x) { return x !== d; });
    }
    return cur.concat([d]).sort(function (a, b) { return a - b; });
  }

  function formatCarNextDeparture(orario, giorni, now, t) {
    var m = /^(\d{1,2}):(\d{2})$/.exec(String(orario || "").trim());
    if (!m) return orario ? String(orario) : "";
    var hh = parseInt(m[1], 10);
    var mm = parseInt(m[2], 10);
    if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return String(orario);
    var hhmm = ("0" + hh).slice(-2) + ":" + m[2];
    var normDays = normalizeDaysList(giorni);
    if (!normDays) return hhmm;
    var ref = now instanceof Date && !isNaN(now.getTime()) ? now : new Date();
    var isoToday = ref.getDay() === 0 ? 7 : ref.getDay();
    var nowMin = ref.getHours() * 60 + ref.getMinutes();
    var depMin = hh * 60 + mm;
    for (var delta = 0; delta <= 7; delta += 1) {
      var wd = ((isoToday - 1 + delta) % 7) + 1;
      if (normDays.indexOf(wd) < 0) continue;
      if (delta === 0 && depMin <= nowMin) continue;
      if (delta === 0) return t.today + " " + hhmm;
      if (delta === 1) return t.tomorrow + " " + hhmm;
      var dLbl = (t.dayNames && t.dayNames[DAY_SLUGS[wd - 1]]) ? t.dayNames[DAY_SLUGS[wd - 1]] : DAY_SLUGS[wd - 1];
      return dLbl + " " + hhmm;
    }
    return hhmm;
  }

  // Filter strictly against the 12-key allowlist so untrusted attributes cannot reach the DOM.
  function filterAllowedClimateExtras(raw) {
    if (!Array.isArray(raw)) return [];
    var seen = Object.create(null);
    var out = [];
    for (var i = 0; i < raw.length; i += 1) {
      if (typeof raw[i] !== "string") continue;
      var key = raw[i].trim();
      if (!Object.prototype.hasOwnProperty.call(CLIMATE_EXTRA_META, key) || seen[key]) continue;
      seen[key] = true;
      out.push(key);
    }
    return out;
  }

  function computeToggleClimateExtras(currentExtras, toggleKey) {
    var cur = filterAllowedClimateExtras(currentExtras);
    if (!Object.prototype.hasOwnProperty.call(CLIMATE_EXTRA_META, toggleKey)) {
      return cur;
    }
    if (cur.indexOf(toggleKey) >= 0) {
      return cur.filter(function (k) { return k !== toggleKey; });
    }
    var opposite = CLIMATE_EXTRA_META[toggleKey].opposite;
    var next = opposite ? cur.filter(function (k) { return k !== opposite; }) : cur.slice();
    next.push(toggleKey);
    return next;
  }

  // Distinguish active AC/DC charging from plugged-in idle or completed states.
  function resolveSocChargingState(vm, helpers) {
    var h = helpers || {};
    var isOnFn = h.isOn || function () { return false; };
    var numFn = h.num || function () { return null; };
    var deadFn = h.dead || function (s) { return !s || s.state === "unknown" || s.state === "unavailable"; };
    var statusStr = (vm && vm.chgStatus && vm.chgStatus.s && !deadFn(vm.chgStatus.s))
      ? String(vm.chgStatus.s.state || "").trim().toLowerCase()
      : "";
    var statusSaysOff = Boolean(
      statusStr &&
      /^(?:non\s+in\s+ricaric|not\s+charg|niet(?:\s+aan\s+het)?\s+opladen|ricarica\s+completat|charge\s+complet|opladen\s+voltooid|complet|idle|off|0\b)/i.test(statusStr)
    );
    var statusSaysOn = Boolean(
      statusStr && !statusSaysOff &&
      (/^(?:in\s+ricarica|charging|opladen|1)$/i.test(statusStr) || /\bcharg(?:ing|e)\b/i.test(statusStr))
    );
    var powerKw = (vm && vm.chgPower && vm.chgPower.s && !deadFn(vm.chgPower.s))
      ? numFn(vm.chgPower.s)
      : null;
    var isCharging = Boolean(
      isOnFn(vm && vm.chgSwitch) ||
      statusSaysOn ||
      (!statusStr && !statusSaysOff && powerKw !== null && powerKw > 0.1)
    );
    if (!isCharging) {
      return { isCharging: false, isFast: false, mode: "none" };
    }
    var fastPortStr = (vm && vm.fastPort && vm.fastPort.s && !deadFn(vm.fastPort.s))
      ? String(vm.fastPort.s.state || "").trim().toLowerCase()
      : "";
    var fastByPort = Boolean(
      fastPortStr &&
      !/scolleg|disconnect|unplug|\b0\b/i.test(fastPortStr) &&
      /rapid|fast|quick|\b2\b|\bdc\b/i.test(fastPortStr)
    );
    var hvV = (vm && vm.hvVolt && vm.hvVolt.s && !deadFn(vm.hvVolt.s)) ? numFn(vm.hvVolt.s) : null;
    var hvA = (vm && vm.hvCurr && vm.hvCurr.s && !deadFn(vm.hvCurr.s)) ? numFn(vm.hvCurr.s) : null;
    var hvKw = (hvV !== null && hvA !== null) ? (Math.abs(hvV * hvA) / 1000) : null;
    var isFast = Boolean(
      fastByPort ||
      (powerKw !== null && powerKw >= 15) ||
      (hvKw !== null && hvKw >= 15)
    );
    return { isCharging: true, isFast: isFast, mode: isFast ? "fast" : "normal" };
  }

  var RECALL_TYPE_RE = /\b(richiam[oi]|recall|terugroep[a-z]*|sicurezz[a-z]*|safety)\b/i;
  var UPDATE_TYPE_RE = /\b(tsb|aggiornament[oi]|update[s]?|software|firmware|ota|bollettin[oi]|service\s+bulletin)\b/i;

  function classifyRecallCampaigns(upgrades, count) {
    var list = Array.isArray(upgrades) ? upgrades : [];
    var hasCount = typeof count === "number" && Number.isFinite(count);
    if (!list.length) {
      if (hasCount && count > 0) return { kind: "campaign", severity: "alert" };
      return { kind: "campaign", severity: "none" };
    }
    var recallCnt = 0;
    var updateCnt = 0;
    for (var i = 0; i < list.length; i += 1) {
      var it = list[i];
      var rawLbl = (it && typeof it.typeLabel === "string" && it.typeLabel.trim())
        ? it.typeLabel
        : ((it && typeof it.type_label === "string" && it.type_label.trim()) ? it.type_label : "");
      var txt = (rawLbl ? String(rawLbl) + " " : "") + ((it && it.title) ? String(it.title) : "");
      if (RECALL_TYPE_RE.test(txt)) {
        recallCnt += 1;
      } else if (UPDATE_TYPE_RE.test(txt)) {
        updateCnt += 1;
      }
    }
    if (hasCount && count > list.length) return { kind: "campaign", severity: "alert" };
    if (recallCnt === list.length) return { kind: "recall", severity: "alert" };
    if (recallCnt > 0) return { kind: "campaign", severity: "alert" };
    if (updateCnt === list.length) return { kind: "update", severity: "warn" };
    return { kind: "campaign", severity: "warn" };
  }

  function formatRecallCountText(t, kind, count) {
    var n = String(count);
    if (kind === "recall") {
      return count === 1 ? t.maintWarnRecallOne : t.maintWarnRecallMany.replace("{n}", n);
    }
    if (kind === "update") {
      return count === 1 ? t.maintWarnUpdateOne : t.maintWarnUpdateMany.replace("{n}", n);
    }
    return count === 1 ? t.maintWarnCampaignOne : t.maintWarnCampaignMany.replace("{n}", n);
  }

  function resolveMaintenanceViewModel(ents, isOnFn, numFn, deadFn) {
    var e = ents || {};
    var rp = e.recallsPending || null;
    var rc = e.recallsCount || null;
    var rSw = e.recallCheckSw || null;
    var rBtn = e.checkRecallsBtn || null;
    var sDue = e.serviceDue || null;
    var sKm = e.serviceRemKm || null;
    var sDays = e.serviceRemDays || null;
    var sBtn = e.recordServiceBtn || null;
    var odo = e.odo || null;

    var rpAttrs = (rp && rp.s && rp.s.attributes) ? rp.s.attributes : {};
    var rcAttrs = (rc && rc.s && rc.s.attributes) ? rc.s.attributes : {};
    var swAttrs = (rSw && rSw.s && rSw.s.attributes) ? rSw.s.attributes : {};
    var dueAttrs = (sDue && sDue.s && sDue.s.attributes) ? sDue.s.attributes : {};
    var kmAttrs = (sKm && sKm.s && sKm.s.attributes) ? sKm.s.attributes : {};
    var daysAttrs = (sDays && sDays.s && sDays.s.attributes) ? sDays.s.attributes : {};

    var hasRecalls = Boolean(rp || rc || rSw || rBtn);
    var hasService = Boolean(sDue || sKm || sDays || sBtn);
    var hasMaintenance = hasRecalls || hasService;

    var recallCount = null;
    if (rc && !deadFn(rc.s)) {
      var rcNum = numFn(rc.s);
      if (rcNum !== null) recallCount = Math.max(0, Math.round(rcNum));
    }
    if (recallCount === null && typeof rpAttrs.count === "number" && Number.isFinite(rpAttrs.count)) {
      recallCount = Math.max(0, Math.round(rpAttrs.count));
    }
    if (recallCount === null && rp && !deadFn(rp.s)) {
      recallCount = isOnFn(rp) ? 1 : 0;
    }

    var rawUpgrades = Array.isArray(rcAttrs.upgrades)
      ? rcAttrs.upgrades
      : (Array.isArray(rpAttrs.upgrades) ? rpAttrs.upgrades : []);
    var recallUpgrades = [];
    for (var ui = 0; ui < rawUpgrades.length && ui < 20; ui += 1) {
      var uItem = rawUpgrades[ui];
      if (!uItem || typeof uItem !== "object") continue;
      var uTitle = uItem.title != null ? String(uItem.title).trim() : "";
      if (!uTitle) continue;
      var rawType = (typeof uItem.type_label === "string" && uItem.type_label.trim())
        ? uItem.type_label
        : ((typeof uItem.typeLabel === "string" && uItem.typeLabel.trim()) ? uItem.typeLabel : "");
      var uType = rawType ? String(rawType).trim() : "";
      recallUpgrades.push({ title: uTitle, typeLabel: uType });
    }

    var recallDuration = (rcAttrs.duration != null && String(rcAttrs.duration).trim())
      ? String(rcAttrs.duration).trim()
      : ((rpAttrs.duration != null && String(rpAttrs.duration).trim()) ? String(rpAttrs.duration).trim() : null);
    var recallLastChecked = rcAttrs.last_ok_at || rpAttrs.last_checked || rcAttrs.last_attempt_at || null;
    var recallCheckStatus = rcAttrs.check_status || rpAttrs.check_status || null;
    var recallErrorCode = (rcAttrs.error_code != null && String(rcAttrs.error_code).trim())
      ? String(rcAttrs.error_code).trim()
      : null;
    var recallProviderCountry = String(rcAttrs.provider_country || rpAttrs.provider_country || swAttrs.provider_country || "IT").trim().toUpperCase() || "IT";
    var recallPortalUrl = sanitizeHttpsUrl(rcAttrs.portal_url || rpAttrs.portal_url || "");
    var recallEnabled = rSw
      ? isOnFn(rSw)
      : (typeof rcAttrs.recall_enabled === "boolean" ? rcAttrs.recall_enabled : null);

    var serviceStatus = dueAttrs.status || kmAttrs.status || daysAttrs.status || "unknown";
    var dueReason = dueAttrs.due_reason || kmAttrs.due_reason || null;
    var kmRemaining = (sKm && !deadFn(sKm.s))
      ? numFn(sKm.s)
      : (typeof dueAttrs.km_remaining === "number" && Number.isFinite(dueAttrs.km_remaining) ? dueAttrs.km_remaining : null);
    var daysRemaining = (sDays && !deadFn(sDays.s))
      ? numFn(sDays.s)
      : ((typeof kmAttrs.days_remaining === "number" && Number.isFinite(kmAttrs.days_remaining))
        ? kmAttrs.days_remaining
        : (typeof dueAttrs.days_remaining === "number" && Number.isFinite(dueAttrs.days_remaining) ? dueAttrs.days_remaining : null));
    var nextServiceKm = (typeof kmAttrs.next_service_km === "number" && Number.isFinite(kmAttrs.next_service_km)) ? kmAttrs.next_service_km : null;
    var kmProgressPct = (typeof kmAttrs.km_progress_pct === "number" && Number.isFinite(kmAttrs.km_progress_pct)) ? Math.max(0, Math.min(100, kmAttrs.km_progress_pct)) : null;
    var lastServiceKm = (typeof kmAttrs.last_service_km === "number" && Number.isFinite(kmAttrs.last_service_km)) ? kmAttrs.last_service_km : null;
    var intervalKm = (typeof kmAttrs.interval_km === "number" && Number.isFinite(kmAttrs.interval_km)) ? kmAttrs.interval_km : null;
    var warnKm = (typeof kmAttrs.warn_km === "number" && Number.isFinite(kmAttrs.warn_km)) ? kmAttrs.warn_km : null;

    var lastServiceDate = (typeof kmAttrs.last_service_date === "string" && kmAttrs.last_service_date.trim())
      ? kmAttrs.last_service_date.trim()
      : ((typeof daysAttrs.last_service_date === "string" && daysAttrs.last_service_date.trim()) ? daysAttrs.last_service_date.trim() : null);
    var nextServiceDate = (typeof kmAttrs.next_service_date === "string" && kmAttrs.next_service_date.trim())
      ? kmAttrs.next_service_date.trim()
      : ((typeof daysAttrs.next_service_date === "string" && daysAttrs.next_service_date.trim()) ? daysAttrs.next_service_date.trim() : null);
    var daysProgressPct = (typeof kmAttrs.days_progress_pct === "number" && Number.isFinite(kmAttrs.days_progress_pct)) ? Math.max(0, Math.min(100, kmAttrs.days_progress_pct)) : null;
    var intervalMonths = (typeof kmAttrs.interval_months === "number" && Number.isFinite(kmAttrs.interval_months))
      ? kmAttrs.interval_months
      : ((typeof daysAttrs.interval_months === "number" && Number.isFinite(daysAttrs.interval_months)) ? daysAttrs.interval_months : null);
    var warnDays = (typeof kmAttrs.warn_days === "number" && Number.isFinite(kmAttrs.warn_days))
      ? kmAttrs.warn_days
      : ((typeof daysAttrs.warn_days === "number" && Number.isFinite(daysAttrs.warn_days)) ? daysAttrs.warn_days : null);

    var odoNum = (odo && !deadFn(odo.s)) ? numFn(odo.s) : null;
    var odoValid = odoNum !== null && odoNum > 0;
    var recallPendingOn = isOnFn(rp);
    // Treat an active recalls_pending binary sensor as >=1 campaign even if count sensor lags at 0.
    var classCount = (recallCount !== null && recallCount > 0)
      ? recallCount
      : (recallPendingOn
        ? ((typeof rpAttrs.count === "number" && Number.isFinite(rpAttrs.count) && rpAttrs.count > 0)
          ? Math.max(1, Math.round(rpAttrs.count))
          : 1)
        : recallCount);
    var recallClass = classifyRecallCampaigns(recallUpgrades, classCount);

    return {
      hasRecalls: hasRecalls,
      hasService: hasService,
      hasMaintenance: hasMaintenance,
      recallPendingOn: recallPendingOn,
      recallCount: recallCount,
      recallKind: recallClass.kind,
      recallSeverity: recallClass.severity,
      recallUpgrades: recallUpgrades,
      recallDuration: recallDuration,
      recallLastChecked: recallLastChecked,
      recallCheckStatus: recallCheckStatus,
      recallErrorCode: recallErrorCode,
      recallProviderCountry: recallProviderCountry,
      recallPortalUrl: recallPortalUrl,
      recallEnabled: recallEnabled,
      serviceDueOn: isOnFn(sDue),
      serviceStatus: serviceStatus,
      dueReason: dueReason,
      kmRemaining: kmRemaining,
      daysRemaining: daysRemaining,
      nextServiceKm: nextServiceKm,
      kmProgressPct: kmProgressPct,
      lastServiceKm: lastServiceKm,
      intervalKm: intervalKm,
      warnKm: warnKm,
      lastServiceDate: lastServiceDate,
      nextServiceDate: nextServiceDate,
      daysProgressPct: daysProgressPct,
      intervalMonths: intervalMonths,
      warnDays: warnDays,
      odoNum: odoNum,
      odoValid: odoValid,
    };
  }

  function buildCommonCardCss() {
    return [
      ":host {",
      "  display: block;",
      "  container-type: inline-size;",
      "  overflow-anchor: none;",
      "  font-family: var(--ha-card-font-family, inherit);",
      "  --lp-canvas: #111317;",
      "  --lp-surface: #181B20;",
      "  --lp-elevated: #21252C;",
      "  --lp-elevated-hover: #262B34;",
      "  --lp-border: rgba(255, 255, 255, 0.08);",
      "  --lp-border-strong: rgba(255, 255, 255, 0.16);",
      "  --lp-text: #F3F4F6;",
      "  --lp-text-secondary: #9CA3AF;",
      "  --lp-text-muted: #6B7280;",
      "  --lp-emerald: #34D399;",
      "  --lp-glacier: #60A5FA;",
      "  --lp-amber: #F59E0B;",
      "  --lp-coral: #EF4444;",
      "}",
      "*, *::before, *::after { box-sizing: border-box; }",
      "button, input, select { font: inherit; color: inherit; }",
      ".sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }",
      ".hidden { display: none !important; }",
      ".num { font-variant-numeric: tabular-nums; }",
      ".lp-ico { width: 16px; height: 16px; flex-shrink: 0; display: block; }",
      ".kpi-ico, .sec-ico, .stat-ico, .meta-ico, .tpms-ico { width: 14px; height: 14px; color: var(--lp-text-secondary); }",
      ".btn-ico { width: 16px; height: 16px; }",
      "ha-card { display: block; width: 100%; background: var(--lp-canvas); border: 1px solid var(--lp-border); border-radius: 16px; overflow: hidden; overflow-anchor: none; color: var(--lp-text); box-shadow: none; }",
      ".error-banner { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 12px; border-radius: 10px; background: rgba(239, 68, 68, 0.16); border: 1px solid rgba(239, 68, 68, 0.4); color: #FECACA; font-size: 0.82rem; }",
      ".error-dismiss { background: transparent; border: 1px solid rgba(255, 255, 255, 0.18); border-radius: 6px; min-width: 32px; min-height: 32px; padding: 2px 8px; cursor: pointer; }",
      ".surface { background: var(--lp-surface); border: 1px solid var(--lp-border); border-radius: 12px; padding: 12px; display: flex; flex-direction: column; gap: 10px; }",
      ".sec-hdr { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 0.76rem; font-weight: 600; color: var(--lp-text-muted); letter-spacing: 0.02em; }",
      ".sec-hdr-title { display: inline-flex; align-items: center; gap: 6px; min-width: 0; }",
      ".ctrl-btn { position: relative; overflow: hidden; min-height: 44px; min-width: 44px; padding: 8px 12px; border-radius: 10px; background: var(--lp-elevated); border: 1px solid var(--lp-border); color: var(--lp-text); font-size: 0.82rem; font-weight: 600; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; gap: 6px; text-align: center; }",
      ".ctrl-btn:hover { background: var(--lp-elevated-hover); border-color: var(--lp-border-strong); }",
      ".ctrl-btn:disabled { opacity: 0.55; cursor: not-allowed; }",
      ".ctrl-btn.is-pending { opacity: 0.58; cursor: wait; }",
      ".ctrl-btn.is-cooldown { opacity: 0.68; cursor: default; }",
      ".ctrl-btn.is-primary { background: #262B34; color: var(--lp-text); border-color: rgba(52, 211, 153, 0.55); }",
      ".ctrl-btn.is-primary:hover { background: #2A313D; border-color: var(--lp-emerald); }",
      ".ctrl-btn.is-emerald { border-color: rgba(52, 211, 153, 0.45); color: var(--lp-emerald); background: rgba(52, 211, 153, 0.12); }",
      ".ctrl-btn.is-glacier { border-color: rgba(96, 165, 250, 0.45); color: var(--lp-glacier); background: rgba(96, 165, 250, 0.12); }",
      ".ctrl-btn.is-amber { border-color: rgba(245, 158, 11, 0.45); color: var(--lp-amber); background: rgba(245, 158, 11, 0.12); }",
      ".seg-switch { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px; padding: 4px; border-radius: 10px; background: var(--lp-canvas); border: 1px solid var(--lp-border); }",
      ".seg-btn { min-height: 40px; border: 1px solid transparent; border-radius: 7px; background: transparent; color: var(--lp-text-secondary); font-size: 0.78rem; font-weight: 600; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; gap: 6px; padding: 6px 8px; }",
      ".seg-btn:hover { color: var(--lp-text); }",
      ".seg-btn.is-active { background: #262B34; color: var(--lp-text); border-color: rgba(255, 255, 255, 0.16); font-weight: 700; }",
      ".cons-rows { display: flex; flex-direction: column; gap: 8px; }",
      ".cons-row { display: flex; flex-direction: column; gap: 5px; }",
      ".cons-row-hdr { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px; font-size: 0.72rem; font-weight: 600; color: var(--lp-text-secondary); }",
      ".cons-row-title { display: inline-flex; align-items: center; gap: 5px; color: var(--lp-text); }",
      ".cons-unit-seg { display: inline-grid; grid-template-columns: repeat(2, auto); gap: 2px; padding: 2px; border-radius: 9px; flex-shrink: 0; }",
      ".cons-unit-seg .seg-btn { min-height: 26px; padding: 3px 8px; border-radius: 6px; font-size: 0.68rem; line-height: 1.15; white-space: nowrap; }",
      ".cons-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; }",
      ".cons-cell { background: var(--lp-elevated); border: 1px solid var(--lp-border); border-radius: 9px; padding: 7px 6px; min-height: 52px; display: flex; flex-direction: column; justify-content: center; gap: 2px; min-width: 0; }",
      ".cons-cell[data-e] { cursor: pointer; }",
      ".cons-cell[data-e]:hover { background: var(--lp-elevated-hover); border-color: var(--lp-border-strong); }",
      ".cons-cell-lbl { font-size: 0.67rem; font-weight: 600; color: var(--lp-text-secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }",
      ".cons-cell-val { font-size: 0.76rem; font-weight: 700; color: var(--lp-text); line-height: 1.2; overflow-wrap: break-word; }",
      ".confirm-dialog { padding: 0; border: 1px solid var(--lp-border-strong); border-radius: 14px; background: var(--lp-surface); color: var(--lp-text); width: min(360px, calc(100vw - 32px)); max-width: 100%; margin: auto; box-shadow: 0 20px 48px rgba(0, 0, 0, 0.56); }",
      ".confirm-dialog[open] { display: flex; flex-direction: column; position: fixed; inset: 0; margin: auto; z-index: 999; }",
      "dialog:modal { overscroll-behavior: contain; }",
      "dialog::backdrop { overflow: hidden; overscroll-behavior: contain; background: rgba(10, 12, 16, 0.72); -webkit-backdrop-filter: blur(4px); backdrop-filter: blur(4px); }",
      ".confirm-dialog-body { padding: 16px; display: flex; flex-direction: column; gap: 8px; }",
      ".confirm-dialog-title { margin: 0; font-size: 1rem; font-weight: 700; color: var(--lp-text); }",
      ".confirm-dialog-action { margin: 0; font-size: 0.92rem; font-weight: 600; color: var(--lp-emerald); }",
      ".confirm-dialog-hint { margin: 0; font-size: 0.8rem; color: var(--lp-text-secondary); line-height: 1.35; }",
      ".confirm-dialog-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 8px; }",
      ".confirm-dialog-actions .ctrl-btn { flex: 1; }",
      "@container (max-width: 340px) { .cons-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }",
      "button:focus-visible, input:focus-visible, select:focus-visible, [role=\"button\"]:focus-visible { outline: 2px solid rgba(243, 244, 246, 0.72); outline-offset: -2px; }",
    ];
  }

  function buildStyles() {
    function desktopLayoutRules(cardSel, indent) {
      var p = indent || "";
      var s = cardSel + " ";
      return [
        p + s + ".cockpit-left, " + s + ".cockpit-right { display: flex; flex-direction: column; gap: 12px; min-width: 0; }",
        p + s + ".tabs-bar { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); }",
        p + s + '.tabs-bar [data-tab="overview"] { display: none; }',
        p + s + ".hero-region, " + s + ".tabs-bar, " + s + ".panel, " + s + ".overview-extras { order: initial; }",
        p + s + '.panel[data-panel="overview"] { display: flex; flex: 1; }',
        p + s + ".cockpit-right > .panel.is-active, " + s + ".cockpit-right > .panel.is-desktop-fallback { flex: 1; }",
        p + s + '.panel[data-panel="overview"] > .surface:last-of-type, ' + s + ".cockpit-right > .panel > .surface:last-of-type, " + s + '.panel[data-panel="charging"] > .schedule-panels-stack { flex: 1; }',
        p + s + ".cockpit-stats-surface { display: flex; flex-direction: column; gap: 8px; flex: 1; }",
        p + s + ".cockpit-stats-row { flex: 1; align-items: stretch; max-height: 152px; }",
        p + s + ".cockpit-stats-slot > .cons-cell { justify-content: center; gap: 4px; }",
        p + s + '.cockpit-left.has-cockpit-stats .panel[data-panel="overview"] { flex: 0 0 auto; }',
        p + s + '.cockpit-left.has-cockpit-stats .panel[data-panel="overview"] > .surface:last-of-type { flex: 0 0 auto; }',
        p + s + ".panel.is-desktop-fallback { display: flex; }",
        p + s + ".tab-btn.is-desktop-fallback { background: #262B34; color: var(--lp-text); border-color: rgba(255, 255, 255, 0.16); font-weight: 700; }",
        p + s + '.tab-btn.is-desktop-fallback::after { content: ""; position: absolute; left: 22%; right: 22%; bottom: 3px; height: 2.5px; border-radius: 999px; background: #E5E7EB; }',
        p + s + ".overview-extras { display: flex; flex-direction: column; gap: 12px; }",
        p + s + ".quick-actions-surface { display: none; }",
        p + s + ".cockpit-wake-btn { display: inline-flex; }",
        p + s + ".hero-stage { aspect-ratio: 16 / 9; }",
        p + s + '.panel[data-panel="security"] .bp-stage { grid-template-columns: minmax(80px, 1fr) minmax(136px, 162px) minmax(80px, 1fr); padding: 20px 6px; gap: 12px; }',
        p + s + '.panel[data-panel="security"] .tpms-col { gap: 26px; }',
        p + s + '.panel[data-panel="security"] .tpms-box { padding: 11px 12px; }',
        p + s + '.panel[data-panel="security"] > .surface:last-of-type { gap: 14px; justify-content: space-between; }',
        p + s + '.panel[data-panel="security"] .btn-grid { gap: 11px; }',
        p + s + '.panel[data-panel="security"] .ctrl-btn { min-height: 50px; }',
        p + s + '.panel[data-panel="climate"] > .surface { padding: 14px 13px; gap: 12px; }',
        p + s + '.panel[data-panel="climate"] .ctrl-btn { min-height: 48px; }',
        p + s + '.panel[data-panel="climate"] .seat-btns .ctrl-btn { min-height: 46px; }',
        p + s + '.panel[data-panel="charging"] [data-bind="schedChgSurface"] { gap: 7px; padding: 10px 12px; }',
        p + s + '.panel[data-panel="charging"] [data-bind="schedChgSurface"] .manual-charge-box { gap: 7px; }',
        p + s + '.panel[data-panel="charging"] [data-bind="schedChgSurface"] .ctrl-btn, ' + s + '.panel[data-panel="charging"] [data-bind="schedChgSurface"] .ctrl-input { min-height: 36px; }',
        p + s + '.panel[data-panel="charging"] [data-bind="schedChgSurface"] .field-row { min-height: 36px; }',
        p + s + '.panel[data-panel="charging"] [data-bind="schedChgSurface"] .charge-day-chip { min-height: 38px; }',
        p + s + '.panel[data-panel="charging"] [data-bind="depSurface"] { gap: 7px; padding: 10px 12px; }',
        p + s + '.panel[data-panel="charging"] [data-bind="depSurface"] .ctrl-btn { min-height: 36px; }',
        p + s + '.panel[data-panel="charging"] [data-bind="depSurface"] .ctrl-input, ' + s + '.panel[data-panel="charging"] [data-bind="depSurface"] .ctrl-select { min-height: 36px; }',
        p + s + '.panel[data-panel="charging"] [data-bind="quickDepSurface"] { gap: 7px; padding: 10px 12px; }',
        p + s + '.panel[data-panel="charging"] [data-bind="quickDepSurface"] .ctrl-btn { min-height: 36px; }',
        p + s + '.panel[data-panel="charging"] [data-bind="quickDepSurface"] .ctrl-input, ' + s + '.panel[data-panel="charging"] [data-bind="quickDepSurface"] .ctrl-select { min-height: 36px; }',
        p + s + '.panel[data-panel="charging"] .dep-summary-row { min-height: 38px; padding: 6px 10px; }',
        p + s + '.panel[data-panel="charging"] .day-chip { min-height: 44px; padding: 3px 2px; }',
        p + s + '.panel[data-panel="charging"] .dep-subbox { padding-top: 6px; gap: 5px; }',
        p + s + '.panel[data-panel="charging"] .climate-extras-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 5px; }',
        p + s + '.panel[data-panel="charging"] .climate-extra-chip { min-height: 34px; padding: 4px 6px; font-size: 0.7rem; }',
      ];
    }

    return buildCommonCardCss().concat([
      ".tab-ico { width: 18px; height: 18px; }",
      ".cockpit-grid { display: flex; flex-direction: column; gap: 10px; padding: 10px; }",
      ".hero-region { display: flex; flex-direction: column; gap: 8px; }",
      ".hero-card { border-radius: 12px; overflow: hidden; background: var(--lp-surface); border: 1px solid var(--lp-border); display: flex; flex-direction: column; }",
      ".hero-stage { position: relative; aspect-ratio: 2 / 1; width: 100%; background: #14171D; overflow: hidden; }",
      ".hero-img { width: 100%; height: 100%; object-fit: contain; display: block; pointer-events: none; }",
      ".hero-overlay-top { position: absolute; top: 10px; left: 10px; right: 10px; display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; pointer-events: none; z-index: 1; }",
      ".hero-overlay-top .status-pill, .hero-overlay-top .soc-btn, .hero-overlay-top .stats-btn { pointer-events: auto; }",
      ".hero-overlay-actions { display: inline-flex; align-items: center; gap: 8px; flex-shrink: 0; }",
      ".stats-btn { width: 40px; height: 40px; min-width: 40px; min-height: 40px; padding: 0; border-radius: 999px; border: 1px solid var(--lp-border); background: rgba(17, 19, 23, 0.84); -webkit-backdrop-filter: blur(8px); backdrop-filter: blur(8px); color: var(--lp-text); display: inline-flex; align-items: center; justify-content: center; cursor: pointer; flex-shrink: 0; }",
      ".stats-btn:hover { background: rgba(33, 37, 44, 0.92); border-color: var(--lp-border-strong); }",
      ".stats-btn .lp-ico { width: 18px; height: 18px; }",
      ".stats-dialog { padding: 0; border: 1px solid var(--lp-border-strong); border-radius: 16px; background: var(--lp-canvas); color: var(--lp-text); width: min(640px, calc(100vw - 24px)); max-width: 100%; max-height: calc(100dvh - 32px); margin: auto; box-shadow: 0 24px 56px rgba(0, 0, 0, 0.65); overflow: hidden; }",
      ".stats-dialog[open] { display: flex; flex-direction: column; position: fixed; inset: 0; margin: auto; z-index: 998; }",
      ".stats-dialog-header { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 12px 14px; background: var(--lp-surface); border-bottom: 1px solid var(--lp-border); flex-shrink: 0; }",
      ".stats-dialog-title { display: inline-flex; align-items: center; gap: 8px; margin: 0; font-size: 1rem; font-weight: 700; color: var(--lp-text); min-width: 0; }",
      ".stats-dialog-title span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }",
      ".stats-dialog-close { min-width: 36px; min-height: 36px; padding: 4px 10px; border-radius: 8px; border: 1px solid var(--lp-border); background: var(--lp-elevated); color: var(--lp-text); cursor: pointer; font-size: 0.95rem; font-weight: 700; display: inline-flex; align-items: center; justify-content: center; }",
      ".stats-dialog-close:hover { background: var(--lp-elevated-hover); border-color: var(--lp-border-strong); }",
      ".stats-dialog-body { padding: 12px; display: flex; flex-direction: column; gap: 10px; overflow-y: auto; overscroll-behavior: contain; }",
      ".stats-sec-hdr { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; font-size: 0.78rem; font-weight: 600; color: var(--lp-text-secondary); }",
      ".stats-sec-actions { display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap; }",
      ".stats-scope-seg { display: inline-grid; grid-template-columns: repeat(3, auto); gap: 2px; padding: 2px; border-radius: 9px; }",
      ".stats-scope-seg .seg-btn, .stats-chart-seg .seg-btn { min-height: 28px; padding: 3px 9px; border-radius: 6px; font-size: 0.7rem; line-height: 1.15; white-space: nowrap; }",
      ".stats-reset-btn { min-height: 28px; min-width: 32px; padding: 3px 9px; border-radius: 8px; background: var(--lp-elevated); border: 1px solid var(--lp-border); color: var(--lp-text-secondary); font-size: 0.7rem; font-weight: 600; cursor: pointer; display: inline-flex; align-items: center; gap: 4px; }",
      ".stats-reset-btn:hover { background: var(--lp-elevated-hover); border-color: var(--lp-border-strong); color: var(--lp-text); }",
      ".stats-reset-btn:disabled, .stats-reset-btn.is-pending { opacity: 0.55; cursor: wait; }",
      ".stats-reset-btn .lp-ico { width: 13px; height: 13px; }",
      ".stats-cell-sub { font-size: 0.64rem; color: var(--lp-text-secondary); line-height: 1.2; overflow-wrap: break-word; }",
      ".stats-chart-box { display: flex; flex-direction: column; gap: 8px; padding-top: 6px; border-top: 1px solid var(--lp-border); }",
      ".stats-chart-hdr { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px; }",
      ".stats-chart-title { font-size: 0.72rem; font-weight: 600; color: var(--lp-text-secondary); }",
      ".stats-chart-legend { display: inline-flex; align-items: center; gap: 8px; font-size: 0.68rem; color: var(--lp-text-secondary); }",
      ".legend-item { display: inline-flex; align-items: center; gap: 4px; }",
      ".legend-swatch { width: 8px; height: 8px; border-radius: 2px; display: inline-block; }",
      ".legend-swatch.is-home { background: var(--lp-emerald); }",
      ".legend-swatch.is-away { background: var(--lp-glacier); }",
      ".stats-chart-seg { display: inline-grid; grid-template-columns: repeat(3, auto); gap: 2px; padding: 2px; border-radius: 9px; }",
      ".stats-chart-stage { background: var(--lp-elevated); border: 1px solid var(--lp-border); border-radius: 10px; padding: 8px 8px 4px; min-height: 112px; display: flex; align-items: center; justify-content: center; }",
      ".stats-chart-svg { width: 100%; height: auto; display: block; overflow: visible; }",
      ".chart-baseline, .chart-yaxis { stroke: rgba(255, 255, 255, 0.14); stroke-width: 1; }",
      ".chart-gridline { stroke: rgba(255, 255, 255, 0.07); stroke-width: 1; stroke-dasharray: 2 3; }",
      ".chart-axis-lbl, .chart-yaxis-lbl { fill: #9CA3AF; font-size: 9px; font-weight: 600; }",
      ".chart-yaxis-unit { fill: #6B7280; font-size: 8px; font-weight: 700; }",
      ".chart-bar-col { cursor: pointer; outline: none; }",
      ".chart-bar-col:focus-visible .chart-bar-seg { stroke: #F3F4F6; stroke-width: 1; }",
      ".stats-chart-empty { font-size: 0.76rem; color: var(--lp-text-muted); text-align: center; padding: 20px 8px; }",
      ".stats-chart-tooltip { font-size: 0.72rem; font-weight: 600; color: var(--lp-text); background: var(--lp-elevated); border: 1px solid var(--lp-border); border-radius: 8px; padding: 5px 9px; }",
      ".stats-empty-card { font-size: 0.82rem; color: var(--lp-text-secondary); text-align: center; padding: 18px 12px; }",
      ".status-pill { display: inline-flex; align-items: center; gap: 7px; padding: 5px 10px; min-height: 30px; border-radius: 999px; background: rgba(17, 19, 23, 0.82); border: 1px solid var(--lp-border); -webkit-backdrop-filter: blur(8px); backdrop-filter: blur(8px); font-size: 0.74rem; font-weight: 600; color: var(--lp-text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 72%; }",
      ".status-pill[data-e] { cursor: pointer; }",
      ".status-dot { width: 7px; height: 7px; border-radius: 50%; flex-shrink: 0; background: var(--lp-text-muted); }",
      ".status-dot.is-online { background: var(--lp-emerald); }",
      ".status-dot.is-offline { background: var(--lp-coral); }",
      ".soc-btn { position: relative; width: 54px; height: 54px; padding: 0; border-radius: 999px; border: 1px solid var(--lp-border); background: rgba(17, 19, 23, 0.84); -webkit-backdrop-filter: blur(8px); backdrop-filter: blur(8px); display: inline-flex; align-items: center; justify-content: center; cursor: pointer; flex-shrink: 0; }",
      ".soc-btn.is-charging { border-color: rgba(52, 211, 153, 0.55); }",
      ".soc-btn.is-charging.is-fast-charge { border-color: rgba(245, 158, 11, 0.65); }",
      ".soc-btn svg.soc-svg { position: absolute; inset: 2px; width: 48px; height: 48px; transform: rotate(-90deg); }",
      ".soc-ring-bg { fill: none; stroke: rgba(255, 255, 255, 0.12); stroke-width: 3; }",
      ".soc-ring-fg { fill: none; stroke-width: 3; stroke-linecap: round; }",
      ".soc-ring-pulse { fill: none; stroke: var(--lp-emerald); stroke-width: 2.2; opacity: 0.85; }",
      ".soc-btn.is-fast-charge .soc-ring-pulse { stroke: var(--lp-amber); }",
      ".soc-viewport { position: relative; width: 38px; height: 22px; overflow: hidden; }",
      ".soc-track { display: flex; flex-direction: column; will-change: transform; }",
      ".soc-slide { height: 22px; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }",
      ".soc-val { position: relative; font-size: 0.78rem; font-weight: 700; color: var(--lp-text); line-height: 1; }",
      ".soc-mode-slide { gap: 2px; color: var(--lp-emerald); }",
      ".soc-btn.is-fast-charge .soc-mode-slide { color: var(--lp-amber); }",
      "[data-bind=\"socModeIco\"] { display: inline-flex; align-items: center; justify-content: center; }",
      ".soc-mode-ico { width: 12px; height: 12px; }",
      ".soc-mode-lbl { font-size: 0.56rem; font-weight: 700; letter-spacing: 0.02em; line-height: 1; }",
      ".soc-chg-ico { position: absolute; bottom: 4px; display: none; color: var(--lp-emerald); pointer-events: none; }",
      ".soc-btn.is-fast-charge .soc-chg-ico { color: var(--lp-amber); }",
      ".soc-chg-ico .lp-ico { width: 10px; height: 10px; }",
      ".hero-meta { padding: 12px 14px; border-top: 1px solid var(--lp-border); background: var(--lp-surface); display: flex; flex-direction: row; align-items: center; justify-content: space-between; gap: 10px; }",
      ".hero-meta[data-device] { cursor: pointer; }",
      ".hero-meta-main { display: flex; flex-direction: column; gap: 3px; min-width: 0; flex: 1; }",
      ".hero-meta-actions { display: inline-flex; align-items: center; gap: 8px; flex-shrink: 0; }",
      ".hero-meta .stats-btn { background: var(--lp-elevated); }",
      ".hero-meta .stats-btn:hover { background: var(--lp-elevated-hover); }",
      ".maint-btn { position: relative; }",
      ".maint-btn-dot { position: absolute; top: 5px; right: 5px; width: 8px; height: 8px; border-radius: 50%; border: 1.5px solid var(--lp-elevated); background: var(--lp-amber); pointer-events: none; }",
      ".maint-btn-dot.is-alert { background: var(--lp-coral); }",
      ".maint-btn-dot.is-warn { background: var(--lp-amber); }",
      ".hero-meta-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-width: 0; }",
      ".hero-title { font-size: 1.24rem; font-weight: 700; letter-spacing: -0.015em; line-height: 1.2; color: var(--lp-text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }",
      ".hero-sub { font-size: 0.8rem; color: var(--lp-text-secondary); min-height: 1.2em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }",
      ".warns-row { display: flex; flex-wrap: wrap; gap: 6px; }",
      ".warn-chip { display: inline-flex; align-items: center; gap: 6px; padding: 6px 10px; min-height: 34px; border-radius: 8px; background: rgba(239, 68, 68, 0.14); border: 1px solid rgba(239, 68, 68, 0.32); color: #FCA5A5; font-size: 0.78rem; font-weight: 600; cursor: pointer; }",
      ".warn-chip.is-amber { background: rgba(245, 158, 11, 0.14); border-color: rgba(245, 158, 11, 0.32); color: #FCD34D; }",
      ".warn-chip--action { text-align: left; }",
      ".warn-chip--action:hover { background: rgba(239, 68, 68, 0.22); border-color: rgba(239, 68, 68, 0.5); }",
      ".warn-chip--action.is-amber:hover { background: rgba(245, 158, 11, 0.22); border-color: rgba(245, 158, 11, 0.5); }",
      ".maint-dialog .stats-dialog-body { gap: 12px; }",
      ".maint-section-hdr { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }",
      ".maint-section-title { display: inline-flex; align-items: center; gap: 6px; font-size: 0.84rem; font-weight: 700; color: var(--lp-text); }",
      ".maint-summary-text { margin: 0; font-size: 0.82rem; color: var(--lp-text-secondary); line-height: 1.4; }",
      ".maint-upgrades-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }",
      ".maint-upgrade-item { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 10px; border-radius: 9px; background: var(--lp-elevated); border: 1px solid var(--lp-border); font-size: 0.8rem; color: var(--lp-text); }",
      ".maint-upgrade-title { min-width: 0; overflow-wrap: anywhere; font-weight: 600; }",
      ".maint-meta-row { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; font-size: 0.74rem; color: var(--lp-text-secondary); }",
      ".maint-portal-link { color: var(--lp-glacier); text-decoration: none; font-weight: 600; }",
      ".maint-portal-link:hover { text-decoration: underline; }",
      ".maint-provider-note { margin: 0; font-size: 0.72rem; color: var(--lp-text-muted); line-height: 1.35; }",
      ".maint-actions-row { display: flex; flex-wrap: wrap; gap: 8px; }",
      ".maint-actions-row .ctrl-btn { flex: 1 1 140px; min-width: 0; }",
      ".maint-prog-block { display: flex; flex-direction: column; gap: 5px; }",
      ".maint-prog-hdr { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 0.78rem; }",
      ".maint-prog-lbl { color: var(--lp-text-secondary); font-weight: 600; }",
      ".maint-prog-val { color: var(--lp-text); font-weight: 600; text-align: right; }",
      ".maint-prog-track { height: 6px; border-radius: 999px; background: rgba(255, 255, 255, 0.08); overflow: hidden; }",
      ".maint-prog-fill { height: 100%; border-radius: 999px; background: var(--lp-emerald); }",
      ".maint-prog-fill.is-amber { background: var(--lp-amber); }",
      ".maint-prog-fill.is-coral { background: var(--lp-coral); }",
      ".maint-helper-note { margin: 0; font-size: 0.75rem; color: var(--lp-text-secondary); line-height: 1.35; }",
      ".maint-settings { border-top: 1px solid var(--lp-border); padding-top: 8px; }",
      ".maint-settings-summary { cursor: pointer; font-size: 0.8rem; font-weight: 600; color: var(--lp-text); padding: 4px 0; }",
      ".maint-settings-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin-top: 8px; }",
      ".maint-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }",
      ".maint-field-lbl { font-size: 0.72rem; color: var(--lp-text-secondary); }",
      ".maint-field .ctrl-input { width: 100%; min-width: 0; min-height: 40px; }",
      ".maint-settings-footer { display: flex; align-items: center; justify-content: flex-end; gap: 10px; margin-top: 10px; }",
      ".maint-save-status { font-size: 0.76rem; font-weight: 600; color: var(--lp-emerald); }",
      "@container (max-width: 380px) { .maint-settings-grid { grid-template-columns: minmax(0, 1fr); } }",
      ".tabs-bar { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 4px; padding: 4px; background: var(--lp-surface); border: 1px solid var(--lp-border); border-radius: 12px; }",
      ".tab-btn { position: relative; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px; min-height: 50px; min-width: 44px; border: 1px solid transparent; border-radius: 9px; background: transparent; color: var(--lp-text-secondary); font-size: 0.74rem; font-weight: 600; cursor: pointer; padding: 6px 4px 8px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }",
      ".tab-btn:hover { color: var(--lp-text); background: rgba(255, 255, 255, 0.04); }",
      ".tab-btn.is-active, .tab-btn[aria-selected=\"true\"] { background: #262B34; color: var(--lp-text); border-color: rgba(255, 255, 255, 0.16); font-weight: 700; }",
      ".tab-btn.is-active::after, .tab-btn[aria-selected=\"true\"]::after { content: \"\"; position: absolute; left: 22%; right: 22%; bottom: 3px; height: 2.5px; border-radius: 999px; background: #E5E7EB; }",
      ".tab-lbl { max-width: 100%; overflow: hidden; text-overflow: ellipsis; line-height: 1.1; }",
      ".panel { display: none; flex-direction: column; gap: 10px; }",
      ".panel.is-active { display: flex; }",
      ".sec-subhdr { font-size: 0.72rem; font-weight: 600; color: var(--lp-text-secondary); display: flex; align-items: center; gap: 6px; padding-top: 2px; }",
      ".metrics-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }",
      ".metric-card { background: var(--lp-surface); border: 1px solid var(--lp-border); border-radius: 12px; padding: 11px 12px; cursor: pointer; display: flex; flex-direction: column; gap: 4px; min-height: 72px; }",
      ".metric-card:hover { background: var(--lp-elevated); border-color: var(--lp-border-strong); }",
      ".metric-hdr { display: inline-flex; align-items: center; gap: 6px; min-width: 0; }",
      ".metric-lbl { font-size: 0.74rem; color: var(--lp-text-secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }",
      ".metric-val { font-size: 1.08rem; font-weight: 700; color: var(--lp-text); line-height: 1.25; }",
      ".metric-bar { height: 3px; border-radius: 999px; background: rgba(255, 255, 255, 0.08); overflow: hidden; margin-top: 2px; }",
      ".metric-bar-fill { height: 100%; background: var(--lp-emerald); border-radius: 999px; }",
      ".btn-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }",
      ".btn-triple { display: grid; grid-template-columns: repeat(auto-fit, minmax(92px, 1fr)); gap: 8px; }",
      ".btn-row { display: flex; flex-wrap: wrap; gap: 8px; }",
      ".btn-row > .ctrl-btn { flex: 1 1 120px; min-width: 0; }",
      ".btn-compact { min-height: 40px; padding: 7px 8px; font-size: 0.76rem; }",
      ".stepper { display: flex; align-items: center; justify-content: space-between; gap: 8px; background: var(--lp-elevated); border: 1px solid var(--lp-border); border-radius: 10px; padding: 4px; }",
      ".step-val { font-size: 1.15rem; font-weight: 700; color: var(--lp-text); }",
      ".chip-row { display: flex; flex-wrap: wrap; gap: 6px; }",
      ".chip-btn { position: relative; overflow: hidden; min-height: 44px; min-width: 44px; padding: 6px 11px; border-radius: 9px; background: var(--lp-elevated); border: 1px solid var(--lp-border); font-size: 0.8rem; font-weight: 600; color: var(--lp-text-secondary); cursor: pointer; display: inline-flex; align-items: center; justify-content: center; gap: 4px; }",
      ".chip-btn:disabled { opacity: 0.55; cursor: not-allowed; position: relative; overflow: hidden; }",
      ".ctrl-btn.is-car-in-use, .chip-btn.is-car-in-use { position: relative; overflow: hidden; }",
      ".ctrl-btn.is-car-in-use::after, .chip-btn.is-car-in-use::after { content: \"⊘\"; position: absolute; inset: 0; background: rgba(17, 19, 23, 0.72); color: #FCD34D; display: flex; align-items: center; justify-content: center; padding: 0 6px; font-size: 0.76rem; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; pointer-events: none; }",
      ".ctrl-btn.is-car-in-use[data-in-use-label]::after, .chip-btn.is-car-in-use[data-in-use-label]::after { content: \"⊘ \" attr(data-in-use-label); }",
      ".info-banner { display: flex; align-items: center; gap: 8px; padding: 8px 12px; border-radius: 10px; background: var(--lp-elevated); border: 1px solid var(--lp-border-strong); color: var(--lp-text); font-size: 0.8rem; font-weight: 600; line-height: 1.35; }",
      ".info-banner.is-amber { background: rgba(245, 158, 11, 0.14); border-color: rgba(245, 158, 11, 0.4); color: #FCD34D; }",
      ".chip-btn:hover { background: var(--lp-elevated-hover); color: var(--lp-text); }",
      ".chip-btn.is-active { background: #2A313D; color: var(--lp-text); border-color: rgba(243, 244, 246, 0.55); }",
      ".seat-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }",
      ".seat-card { background: var(--lp-elevated); border: 1px solid var(--lp-border); border-radius: 10px; padding: 8px; display: flex; flex-direction: column; gap: 6px; }",
      ".seat-name { font-size: 0.76rem; font-weight: 600; color: var(--lp-text-secondary); }",
      ".seat-btns { display: flex; gap: 6px; }",
      ".seat-btns .ctrl-btn { flex: 1; padding: 6px; font-size: 0.76rem; }",
      ".seat-readonly { background: var(--lp-elevated); border: 1px solid var(--lp-border); border-radius: 10px; padding: 8px 10px; display: flex; align-items: center; justify-content: space-between; font-size: 0.78rem; color: var(--lp-text-secondary); }",
      ".flow-track { position: relative; height: 4px; border-radius: 999px; background: rgba(52, 211, 153, 0.14); overflow: hidden; }",
      ".flow-bar { position: absolute; top: 0; bottom: 0; width: 42%; border-radius: 999px; background: linear-gradient(90deg, transparent, var(--lp-emerald), transparent); }",
      ".chg-stats-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }",
      ".chg-stat { background: var(--lp-elevated); border: 1px solid var(--lp-border); border-radius: 9px; padding: 8px 10px; display: flex; flex-direction: column; gap: 2px; min-height: 54px; }",
      ".chg-stat-lbl { display: inline-flex; align-items: center; gap: 5px; font-size: 0.7rem; color: var(--lp-text-secondary); }",
      ".chg-stat-val { font-size: 0.88rem; font-weight: 700; color: var(--lp-text); }",
      ".manual-charge-box { display: flex; flex-direction: column; gap: 10px; }",
      ".sched-car-status-bar { display: flex; flex-direction: column; gap: 2px; padding: 8px 10px; border-radius: 10px; background: var(--lp-elevated); border: 1px solid var(--lp-border); font-size: 0.78rem; color: var(--lp-text-secondary); }",
      ".sched-car-status-bar.is-emerald { border-color: rgba(52, 211, 153, 0.4); color: var(--lp-emerald); background: rgba(52, 211, 153, 0.08); }",
      ".sched-car-status-bar.is-glacier { border-color: rgba(96, 165, 250, 0.4); color: var(--lp-glacier); background: rgba(96, 165, 250, 0.08); }",
      ".sched-car-status-main { font-weight: 600; line-height: 1.3; color: inherit; }",
      ".sched-car-status-sub { font-size: 0.72rem; color: var(--lp-text-secondary); line-height: 1.25; }",
      ".sched-off-box { display: flex; flex-direction: column; gap: 8px; }",
      ".sched-off-info { padding: 9px 11px; border-radius: 10px; background: var(--lp-elevated); border: 1px solid var(--lp-border); font-size: 0.78rem; color: var(--lp-text-secondary); line-height: 1.35; }",
      ".departure-charge-box { background: var(--lp-elevated); border: 1px solid rgba(52, 211, 153, 0.34); border-radius: 10px; padding: 10px 12px; display: flex; flex-direction: column; gap: 4px; }",
      ".dep-charge-title { display: inline-flex; align-items: center; gap: 6px; font-size: 0.78rem; font-weight: 700; color: var(--lp-emerald); }",
      ".dep-charge-val { font-size: 0.84rem; color: var(--lp-text); font-weight: 600; }",
      ".charge-window-seg { grid-template-columns: repeat(3, minmax(0, 1fr)); }",
      ".charge-window-seg .seg-btn { min-height: 36px; padding: 5px 6px; font-size: 0.74rem; line-height: 1.15; text-align: center; }",
      ".charge-window-seg .seg-btn.is-pending, .home-power-seg .seg-btn.is-pending { opacity: 0.58; cursor: wait; }",
      ".home-power-box { display: flex; flex-direction: column; gap: 6px; border-top: 1px solid var(--lp-border); padding-top: 8px; }",
      ".home-power-controls { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }",
      ".home-power-seg { flex: 1 1 140px; min-width: 0; }",
      ".home-power-seg .seg-btn { min-height: 36px; padding: 4px 8px; font-size: 0.76rem; }",
      ".home-power-seg .seg-btn.is-emerald { border-color: rgba(52, 211, 153, 0.45); color: var(--lp-emerald); background: rgba(52, 211, 153, 0.12); }",
      ".home-power-input-wrap { display: inline-flex; align-items: center; gap: 6px; flex: 0 0 auto; }",
      ".home-power-input { width: 78px; min-height: 36px; text-align: right; }",
      ".home-power-unit { font-size: 0.78rem; font-weight: 600; color: var(--lp-text-secondary); }",
      ".timeline-track { position: relative; height: 14px; border-radius: 7px; background: var(--lp-elevated); border: 1px solid var(--lp-border); overflow: hidden; }",
      ".timeline-seg { position: absolute; top: 0; bottom: 0; background: var(--lp-emerald); opacity: 0.85; border-radius: 4px; }",
      ".timeline-seg.is-live { opacity: 1; }",
      ".timeline-axis { display: flex; justify-content: space-between; gap: 6px; text-align: center; font-size: 0.68rem; color: var(--lp-text-muted); margin-top: 3px; }",
      ".field-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; min-height: 44px; }",
      ".field-subhdr { display: flex; align-items: center; justify-content: space-between; min-height: 0; padding-top: 2px; }",
      ".field-lbl { font-size: 0.82rem; color: var(--lp-text-secondary); }",
      ".ctrl-input, .ctrl-select { min-height: 44px; padding: 6px 10px; border-radius: 9px; background: var(--lp-elevated); border: 1px solid var(--lp-border); color: var(--lp-text); font-size: 0.84rem; }",
      '.ctrl-input[type="time"] { caret-color: transparent; user-select: none; cursor: pointer; }',
      ".charge-days-strip { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 4px; }",
      ".charge-day-chip { min-height: 44px; min-width: 0; padding: 4px 2px; border-radius: 9px; font-size: 0.78rem; font-weight: 700; }",
      ".charge-day-chip.is-active { background: #2A313D; color: var(--lp-emerald); border-color: rgba(52, 211, 153, 0.55); }",
      ".days-strip { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 4px; }",
      ".day-chip { min-height: 52px; min-width: 36px; border-radius: 9px; border: 1px solid var(--lp-border); background: var(--lp-elevated); color: var(--lp-text-secondary); font-size: 0.78rem; font-weight: 700; cursor: pointer; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px; padding: 4px 2px; }",
      ".day-chip.is-enabled { border-color: rgba(52, 211, 153, 0.48); color: var(--lp-text); }",
      ".day-chip.is-expanded { background: #2A313D; color: var(--lp-text); border-color: rgba(243, 244, 246, 0.65); }",
      ".day-dot { width: 5px; height: 5px; border-radius: 50%; background: var(--lp-text-muted); }",
      ".day-chip.is-enabled .day-dot { background: var(--lp-emerald); }",
      ".day-time { font-size: 0.62rem; font-weight: 600; color: var(--lp-text-secondary); line-height: 1; min-height: 0.75em; }",
      ".day-chip.is-enabled .day-time { color: var(--lp-emerald); }",
      ".day-editor { background: var(--lp-elevated); border: 1px solid var(--lp-border-strong); border-radius: 10px; padding: 10px; display: flex; flex-direction: column; gap: 8px; }",
      ".dep-hdr-badges { display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap; justify-content: flex-end; }",
      ".dep-summary { background: var(--lp-elevated); border: 1px solid var(--lp-border); border-radius: 9px; overflow: hidden; }",
      ".dep-summary-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 7px 10px; min-height: 36px; cursor: pointer; font-size: 0.81rem; }",
      ".dep-summary-row + .dep-summary-row { border-top: 1px solid var(--lp-border); }",
      ".dep-summary-row:hover { background: var(--lp-elevated-hover); }",
      ".dep-summary-row .info-val.is-emerald { color: var(--lp-emerald); }",
      ".dep-summary-row .info-val.is-amber { color: var(--lp-amber); }",
      ".dep-subbox { border-top: 1px solid var(--lp-border); padding-top: 8px; display: flex; flex-direction: column; gap: 6px; }",
      ".climate-extras-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; }",
      ".climate-extra-chip { width: 100%; justify-content: flex-start; text-align: left; font-size: 0.75rem; line-height: 1.2; padding: 6px 8px; }",
      ".chip-btn.is-pending { opacity: 0.58; cursor: wait; }",
      ".climate-extra-chip.is-active { background: #2A313D; color: var(--lp-emerald); border-color: rgba(52, 211, 153, 0.55); }",
      ".bp-stage { display: grid; grid-template-columns: minmax(64px, 1fr) minmax(96px, 148px) minmax(64px, 1fr); gap: 6px; align-items: center; --lp-car-paint-hi: #6B7280; --lp-car-paint: #4B5563; --lp-car-paint-lo: #333A45; --lp-car-stroke: rgba(255, 255, 255, 0.30); }",
      ".bp-stage[data-car-color=\"teal\"] { --lp-car-paint-hi: #267B7B; --lp-car-paint: #195C5C; --lp-car-paint-lo: #103D3D; --lp-car-stroke: rgba(167, 243, 208, 0.30); }",
      ".bp-stage[data-car-color=\"violet\"] { --lp-car-paint-hi: #7A5899; --lp-car-paint: #593E73; --lp-car-paint-lo: #3B284E; --lp-car-stroke: rgba(221, 214, 254, 0.30); }",
      ".bp-stage[data-car-color=\"black\"] { --lp-car-paint-hi: #2D3340; --lp-car-paint: #1B1F27; --lp-car-paint-lo: #111419; --lp-car-stroke: rgba(255, 255, 255, 0.38); }",
      ".bp-stage[data-car-color=\"white\"] { --lp-car-paint-hi: #E5E7EB; --lp-car-paint: #C7CCD4; --lp-car-paint-lo: #9CA3AF; --lp-car-stroke: rgba(255, 255, 255, 0.65); }",
      ".tpms-col { min-width: 0; display: flex; flex-direction: column; justify-content: space-between; gap: 24px; }",
      ".tpms-box { background: var(--lp-elevated); border: 1px solid var(--lp-border); border-radius: 9px; padding: 7px 8px; cursor: pointer; display: flex; flex-direction: column; gap: 2px; min-height: 54px; }",
      ".tpms-box.is-ok { border-color: rgba(52, 211, 153, 0.35); }",
      ".tpms-box.is-alert { border-color: rgba(239, 68, 68, 0.72); background: rgba(239, 68, 68, 0.14); color: #FECACA; }",
      ".tpms-hdr { display: inline-flex; align-items: center; gap: 4px; font-size: 0.65rem; font-weight: 700; letter-spacing: 0.03em; white-space: nowrap; color: var(--lp-text-secondary); }",
      ".tpms-box.is-alert .tpms-hdr { color: #FECACA; }",
      ".tpms-press { font-size: 0.82rem; font-weight: 700; color: var(--lp-text); }",
      ".tpms-temp { font-size: 0.72rem; color: var(--lp-text-secondary); }",
      ".bp-svg { width: 100%; max-width: 152px; height: auto; display: block; margin: 0 auto; overflow: visible; }",
      ".bp-shadow { fill: rgba(0, 0, 0, 0.42); }",
      ".bp-body { fill: url(#lp-bp-paint-grad); stroke: var(--lp-car-stroke); stroke-width: 1.5; }",
      ".bp-trim { fill: rgba(17, 19, 23, 0.55); stroke: rgba(255, 255, 255, 0.16); stroke-width: 0.9; }",
      ".bp-mirror { fill: var(--lp-car-paint); stroke: var(--lp-car-stroke); stroke-width: 1.1; }",
      ".bp-crease { fill: none; stroke: rgba(255, 255, 255, 0.14); stroke-width: 1; stroke-linecap: round; }",
      ".bp-rail { fill: none; stroke: rgba(17, 19, 23, 0.78); stroke-width: 2.2; stroke-linecap: round; }",
      ".bp-wheel { fill: #16181D; stroke: rgba(255, 255, 255, 0.24); stroke-width: 1.2; }",
      ".bp-wheel.is-alert { fill: rgba(239, 68, 68, 0.38); stroke: var(--lp-coral); stroke-width: 1.6; }",
      ".bp-glass { fill: rgba(12, 14, 18, 0.84); stroke: rgba(255, 255, 255, 0.20); stroke-width: 1; }",
      ".bp-glass-glint { fill: rgba(255, 255, 255, 0.06); stroke: none; }",
      ".bp-part { fill: rgba(255, 255, 255, 0.06); stroke: rgba(255, 255, 255, 0.26); stroke-width: 1.25; }",
      ".bp-handle { stroke: rgba(255, 255, 255, 0.38); stroke-width: 1.2; stroke-linecap: round; }",
      ".bp-taillight-bar { fill: none; stroke: rgba(239, 68, 68, 0.52); stroke-width: 1.8; stroke-linecap: round; }",
      ".bp-part.is-open { fill: rgba(245, 158, 11, 0.34); stroke: var(--lp-amber); }",
      ".bp-part.is-window-open { fill: rgba(96, 165, 250, 0.32); stroke: var(--lp-glacier); }",
      ".bp-part.is-moving { fill: rgba(96, 165, 250, 0.45); stroke: var(--lp-glacier); }",
      ".bp-sunroof-pane { fill: rgba(17, 24, 39, 0.65); stroke: rgba(255, 255, 255, 0.28); stroke-width: 1.1; }",
      ".bp-sunroof.is-open .bp-sunroof-pane { fill: rgba(96, 165, 250, 0.34); stroke: var(--lp-glacier); }",
      ".bp-sunroof.is-open:not(.is-tilted) .bp-sunroof-pane { transform: translateY(22px); }",
      ".bp-sunroof-vent { opacity: 0; fill: rgba(96, 165, 250, 0.72); stroke: var(--lp-glacier); stroke-width: 1; }",
      ".bp-sunroof.is-tilted .bp-sunroof-vent { opacity: 1; }",
      ".bp-sunroof.is-tilted .bp-sunroof-pane { stroke: var(--lp-glacier); fill: rgba(96, 165, 250, 0.22); }",
      ".bp-light-beam { opacity: 0; fill: url(#lp-bp-beam-grad); stroke: none; }",
      ".bp-light-lens { fill: rgba(243, 244, 246, 0.20); stroke: rgba(243, 244, 246, 0.42); stroke-width: 1; }",
      ".bp-headlights.is-on .bp-light-beam { opacity: 1; }",
      ".bp-headlights.is-on .bp-light-lens { fill: rgba(245, 158, 11, 0.78); stroke: var(--lp-amber); }",
      ".bp-stage[data-car-color=\"black\"] .bp-part { stroke: rgba(255, 255, 255, 0.36); }",
      ".bp-stage[data-car-color=\"white\"] .bp-part { fill: rgba(17, 24, 39, 0.08); stroke: rgba(17, 24, 39, 0.44); }",
      ".bp-stage[data-car-color=\"white\"] .bp-crease { stroke: rgba(17, 24, 39, 0.30); }",
      ".bp-stage[data-car-color=\"white\"] .bp-handle { stroke: rgba(17, 24, 39, 0.58); }",
      ".bp-stage[data-car-color=\"white\"] .bp-light-lens { fill: rgba(17, 24, 39, 0.22); stroke: rgba(17, 24, 39, 0.56); }",
      ".bp-stage[data-car-color=\"white\"] .bp-part.is-open { fill: rgba(180, 83, 9, 0.65); stroke: #92400E; }",
      ".bp-stage[data-car-color=\"white\"] .bp-part.is-window-open { fill: rgba(29, 78, 216, 0.55); stroke: #1D4ED8; }",
      ".bp-stage[data-car-color=\"white\"] .bp-headlights.is-on .bp-light-lens { fill: #D97706; stroke: #92400E; }",
      ".bp-lock-ring { fill: rgba(17, 19, 23, 0.92); stroke: var(--lp-emerald); stroke-width: 1.4; }",
      ".bp-lock-shackle { fill: none; stroke: var(--lp-emerald); stroke-width: 1.4; stroke-linecap: round; }",
      ".bp-lock-body { fill: var(--lp-emerald); }",
      ".bp-lock-badge.is-unlocked .bp-lock-ring { stroke: var(--lp-amber); }",
      ".bp-lock-badge.is-unlocked .bp-lock-shackle { stroke: var(--lp-amber); transform: translateY(-1.8px); }",
      ".bp-lock-badge.is-unlocked .bp-lock-body { fill: var(--lp-amber); }",
      ".bp-door-fl { transform-box: view-box; transform-origin: 48px 124px; }",
      ".bp-door-fr { transform-box: view-box; transform-origin: 152px 124px; }",
      ".bp-door-rl { transform-box: view-box; transform-origin: 48px 188px; }",
      ".bp-door-rr { transform-box: view-box; transform-origin: 152px 188px; }",
      ".bp-door-fl.is-open, .bp-door-rl.is-open { transform: rotate(22deg); }",
      ".bp-door-fr.is-open, .bp-door-rr.is-open { transform: rotate(-22deg); }",
      ".footer-bar { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; font-size: 0.76rem; color: var(--lp-text-secondary); }",
      ".meta-inline { display: inline-flex; align-items: center; gap: 6px; }",
      ".badge { display: inline-flex; align-items: center; gap: 4px; max-width: 100%; min-width: 0; overflow-wrap: anywhere; padding: 3px 8px; border-radius: 6px; font-size: 0.72rem; font-weight: 600; background: var(--lp-elevated); border: 1px solid var(--lp-border); color: var(--lp-text-secondary); }",
      ".badge.is-emerald { border-color: rgba(52, 211, 153, 0.4); color: var(--lp-emerald); background: rgba(52, 211, 153, 0.1); }",
      ".badge.is-glacier { border-color: rgba(96, 165, 250, 0.4); color: var(--lp-glacier); background: rgba(96, 165, 250, 0.1); }",
      ".badge.is-amber { border-color: rgba(245, 158, 11, 0.4); color: var(--lp-amber); background: rgba(245, 158, 11, 0.1); }",
      ".badge.is-coral { border-color: rgba(239, 68, 68, 0.45); color: #FCA5A5; background: rgba(239, 68, 68, 0.14); }",
      ".info-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 9px 10px; min-height: 44px; border-radius: 9px; background: var(--lp-elevated); border: 1px solid var(--lp-border); cursor: pointer; font-size: 0.84rem; }",
      ".info-row:hover { border-color: var(--lp-border-strong); }",
      ".info-val { font-weight: 600; color: var(--lp-text); }",
      ".cockpit-left, .cockpit-right { display: contents; }",
      ".hero-region { order: 1; }",
      ".tabs-bar { order: 2; }",
      ".panel { order: 3; }",
      ".overview-extras { display: none; order: 4; }",
      ".overview-extras.is-active { display: flex; flex-direction: column; gap: 12px; }",
      ".cockpit-wake-btn { display: none; }",
      ".schedule-switcher { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }",
      ".schedule-switcher.has-3-tabs { grid-template-columns: repeat(3, minmax(0, 1fr)); }",
      ".schedule-switcher .seg-btn { position: relative; min-width: 0; min-height: 44px; padding: 6px 5px; white-space: normal; overflow-wrap: break-word; text-align: center; line-height: 1.15; flex-direction: row; flex-wrap: nowrap; justify-content: center; gap: 5px; font-size: 0.76rem; }",
      ".schedule-switcher .seg-btn.is-active, .schedule-switcher .seg-btn[aria-selected=\"true\"] { background: #262B34; color: var(--lp-text); border-color: rgba(255, 255, 255, 0.16); font-weight: 600; }",
      ".schedule-switcher .seg-btn[aria-selected=\"true\"]::after { content: \"\"; position: absolute; left: 18%; right: 18%; bottom: 2px; border-bottom: 2px solid var(--lp-text); }",
      ".sched-tab-dot { width: 7px; height: 7px; border-radius: 999px; background: var(--lp-emerald); flex-shrink: 0; }",
      ".quick-dep-note { margin: 0; font-size: 0.74rem; line-height: 1.35; color: var(--lp-text-secondary); }",
      ".schedule-panels-stack { display: grid; grid-template-columns: minmax(0, 1fr); }",
      ".schedule-panels-stack > [data-schedule-panel] { grid-area: 1 / 1; min-width: 0; }",
      ".is-schedule-hidden { visibility: hidden; pointer-events: none; }",
      '.panel[data-panel="charging"] [data-bind="schedChgSurface"] { gap: 8px; padding: 10px 12px; }',
      '.panel[data-panel="charging"] [data-bind="schedChgSurface"] .manual-charge-box { gap: 8px; }',
      '.panel[data-panel="charging"] [data-bind="schedChgSurface"] .field-row { min-height: 38px; }',
      '.panel[data-panel="charging"] [data-bind="schedChgSurface"] .ctrl-btn, .panel[data-panel="charging"] [data-bind="schedChgSurface"] .ctrl-input { min-height: 38px; }',
      '.panel[data-panel="charging"] [data-bind="schedChgSurface"] .charge-day-chip { min-height: 40px; }',
      '.panel[data-panel="charging"] [data-bind="schedChgSurface"] [data-action-id="apply_charging_schedule"] { margin-top: auto; }',
      ".cockpit-stats-surface { display: none; }",
      ".cockpit-stats-hdr { display: flex; align-items: center; justify-content: space-between; gap: 8px; }",
      ".cockpit-stats-open { min-height: 28px; padding: 3px 8px; border-radius: 7px; background: var(--lp-elevated); border: 1px solid var(--lp-border); color: var(--lp-text-secondary); font-size: 0.72rem; font-weight: 600; cursor: pointer; display: inline-flex; align-items: center; gap: 4px; }",
      ".cockpit-stats-open:hover { background: var(--lp-elevated-hover); color: var(--lp-text); }",
      ".cockpit-stats-block { display: flex; flex-direction: column; gap: 5px; }",
      ".cockpit-stats-row { display: flex; gap: 6px; }",
      ".cockpit-stats-slot { flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; }",
      ".cockpit-stats-slot > .cons-cell { flex: 1; padding: 7px 8px; }",
      ".cockpit-stats-slot .cons-cell-lbl { font-size: 0.65rem; display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%; }",
      ".cockpit-stats-slot .cons-cell-val { font-size: 0.74rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%; }",
    ]).concat(
      desktopLayoutRules('ha-card[data-layout="cockpit"]', "")
    ).concat([
      "@container (min-width: 560px) {",
      "  ha-card[data-layout=\"cockpit\"] .cockpit-grid { display: grid; grid-template-columns: minmax(0, 0.92fr) minmax(0, 1.12fr); align-items: stretch; }",
      "}",
      "@container (min-width: 680px) {",
      "  ha-card[data-layout=\"auto\"] .cockpit-grid { display: grid; grid-template-columns: minmax(0, 0.92fr) minmax(0, 1.12fr); align-items: stretch; }",
    ]).concat(
      desktopLayoutRules('ha-card[data-layout="auto"]', "  ")
    ).concat([
      "}",
      "@container (max-width: 340px) { .bp-stage { grid-template-columns: minmax(60px, 1fr) minmax(92px, 120px) minmax(60px, 1fr); gap: 5px; } }",
      "@supports not (container-type: inline-size) {",
      "  @media (min-width: 560px) {",
      "    ha-card[data-layout=\"cockpit\"] .cockpit-grid { display: grid; grid-template-columns: minmax(0, 0.92fr) minmax(0, 1.12fr); align-items: stretch; }",
      "  }",
      "  @media (min-width: 680px) {",
      "    ha-card[data-layout=\"auto\"] .cockpit-grid { display: grid; grid-template-columns: minmax(0, 0.92fr) minmax(0, 1.12fr); align-items: stretch; }",
    ]).concat(
      desktopLayoutRules('ha-card[data-layout="auto"]', "    ")
    ).concat([
      "  }",
      "}",
      "@media (prefers-reduced-motion: no-preference) {",
      "  .soc-ring-fg { transition: stroke-dashoffset 0.35s ease-out, stroke 0.2s ease; }",
      "  .bp-part, .bp-sunroof-pane, .bp-sunroof-vent, .bp-light-beam, .bp-wheel, .bp-lock-shackle { transition: opacity 0.2s ease, transform 0.25s ease-out, stroke 0.2s ease, fill 0.2s ease; }",
      "  .panel.is-active { animation: lp-fade 0.18s ease-out; }",
      "  .bp-part.is-moving { animation: lp-pulse-soft 1.2s ease-in-out infinite alternate; }",
      "  .soc-btn.is-charging .soc-ring-pulse { animation: lp-soc-pulse 1.5s ease-in-out infinite alternate; }",
      "  .soc-btn.is-charging.is-fast-charge .soc-ring-pulse { animation-duration: 0.9s; }",
      "  .soc-btn.is-charging .soc-track { animation: lp-soc-slide 5.2s ease-in-out infinite; }",
      "  .ctrl-btn.is-spinning .lp-ico { animation: lp-spin 2.4s linear infinite; }",
      "  .flow-bar { animation: lp-flow 1.4s linear infinite; }",
      "}",
      "@media (prefers-reduced-motion: reduce) {",
      "  *, *::before, *::after { animation: none !important; transition: none !important; }",
      "  .soc-mode-slide { display: none !important; }",
      "  .soc-btn.is-charging .soc-chg-ico:not(.hidden) { display: inline-flex; }",
      "}",
      "@keyframes lp-fade { from { opacity: 0; transform: translateY(3px); } to { opacity: 1; transform: translateY(0); } }",
      "@keyframes lp-pulse-soft { from { opacity: 0.45; } to { opacity: 0.95; } }",
      "@keyframes lp-soc-pulse { from { opacity: 0.22; } to { opacity: 0.95; } }",
      "@keyframes lp-spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }",
      "@keyframes lp-soc-slide { 0%, 40% { transform: translateY(0); } 48%, 88% { transform: translateY(-22px); } 96%, 100% { transform: translateY(0); } }",
      "@keyframes lp-flow { from { transform: translateX(-100%); } to { transform: translateX(250%); } }",
    ]).join("\n");
  }

  function buildEditorStyles() {
    return [
      ":host { display: block; font-family: var(--ha-card-font-family, inherit); color: #F3F4F6; }",
      "*, *::before, *::after { box-sizing: border-box; }",
      "button, input, select { font: inherit; color: inherit; }",
      ".ed-wrap { display: flex; flex-direction: column; gap: 14px; padding: 12px; background: #181B20; border: 1px solid rgba(255, 255, 255, 0.08); border-radius: 12px; }",
      ".ed-field { display: flex; flex-direction: column; gap: 6px; }",
      ".ed-lbl { font-size: 0.8rem; font-weight: 600; color: #9CA3AF; }",
      ".ed-input, .ed-select { min-height: 44px; padding: 8px 10px; border-radius: 9px; background: #21252C; border: 1px solid rgba(255, 255, 255, 0.12); color: #F3F4F6; width: 100%; }",
      ".ed-swatches { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 6px; }",
      "@media (max-width: 420px) { .ed-swatches { grid-template-columns: repeat(3, minmax(0, 1fr)); } }",
      ".ed-swatch { min-height: 44px; padding: 6px 4px; border-radius: 9px; background: #21252C; border: 1px solid rgba(255, 255, 255, 0.1); cursor: pointer; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px; font-size: 0.72rem; color: #9CA3AF; }",
      ".ed-swatch.is-selected { border-color: #F3F4F6; background: #262B34; color: #F3F4F6; font-weight: 700; }",
      ".ed-dot { width: 16px; height: 16px; border-radius: 50%; border: 1px solid rgba(255, 255, 255, 0.28); }",
      ".ed-dot.is-auto { background: linear-gradient(135deg, #E5E7EB 0%, #E5E7EB 50%, #1A1D24 50%, #1A1D24 100%); border-style: dashed; border-color: rgba(243, 244, 246, 0.75); }",
      ".ed-check-row { display: flex; align-items: center; justify-content: space-between; min-height: 44px; padding: 6px 10px; border-radius: 9px; background: #21252C; border: 1px solid rgba(255, 255, 255, 0.08); cursor: pointer; }",
      "button:focus-visible, input:focus-visible, select:focus-visible { outline: 2px solid #F3F4F6; outline-offset: 2px; }",
    ].join("\n");
  }

  class LepasCardEditor extends HTMLElement {
    constructor() {
      super();
      this.attachShadow({ mode: "open" });
      this._config = {};
      this._hass = null;
      this._socGradPrefix = "lp-soc-grad-" + (++_socGradSeq);
      this._rendered = false;
      this._onEvent = this._handleFieldChange.bind(this);
    }

    setConfig(config) {
      this._config = Object.assign({}, config || {});
      this._render();
    }

    set hass(hass) {
      var prevLang = this._lang;
      this._hass = hass;
      var nextLang = getLang(hass);
      if (prevLang !== nextLang) {
        this._lang = nextLang;
        this._rendered = false;
        this._render();
      }
    }

    _emitConfig(patch) {
      emitEditorConfig(this, patch, ["title", "image", "color"]);
    }

    _handleFieldChange(ev) {
      var target = ev.target;
      if (!target) return;
      var colorBtn = target.closest ? target.closest("[data-color]") : null;
      if (ev.type === "click" && colorBtn) {
        var chosen = colorBtn.getAttribute("data-color");
        this._emitConfig({ color: chosen === "auto" ? "" : chosen });
        this._syncValues();
        return;
      }
      if (ev.type === "change" || ev.type === "input") {
        var field = target.getAttribute("data-field");
        if (!field) return;
        if (ev.type === "input" && field !== "title" && field !== "image") return;
        if (field === "show_all") {
          this._emitConfig({ show_all: Boolean(target.checked) });
        } else {
          var patch = {};
          patch[field] = String(target.value || "").trim();
          this._emitConfig(patch);
        }
      }
    }

    _syncValues() {
      if (!this.shadowRoot) return;
      var cfg = this._config || {};
      var rawColor = cfg.color == null ? "" : String(cfg.color).trim().toLowerCase();
      var color = (!rawColor || rawColor === "auto") ? "auto" : resolveColor(cfg.color);
      var swatches = this.shadowRoot.querySelectorAll("[data-color]");
      for (var i = 0; i < swatches.length; i += 1) {
        swatches[i].classList.toggle("is-selected", swatches[i].getAttribute("data-color") === color);
      }
      var titleEl = this.shadowRoot.querySelector('[data-field="title"]');
      if (titleEl && this.shadowRoot.activeElement !== titleEl) titleEl.value = cfg.title || "";
      var imgEl = this.shadowRoot.querySelector('[data-field="image"]');
      if (imgEl && this.shadowRoot.activeElement !== imgEl) imgEl.value = cfg.image || "";
      var layEl = this.shadowRoot.querySelector('[data-field="layout"]');
      if (layEl) layEl.value = VALID_LAYOUTS.indexOf(cfg.layout) >= 0 ? cfg.layout : "auto";
      var tabEl = this.shadowRoot.querySelector('[data-field="default_tab"]');
      if (tabEl) tabEl.value = VALID_TABS.indexOf(cfg.default_tab) >= 0 ? cfg.default_tab : "overview";
      var showEl = this.shadowRoot.querySelector('[data-field="show_all"]');
      if (showEl) showEl.checked = Boolean(cfg.show_all);
    }

    _render() {
      if (!this.shadowRoot) return;
      var lang = getLang(this._hass);
      this._lang = lang;
      var t = getTexts(lang);
      if (!this._rendered) {
        var autoSwatchHtml =
          '<button type="button" class="ed-swatch" data-color="auto">' +
            '<span class="ed-dot is-auto"></span>' +
            '<span>' + escapeHtml(t.colors.auto || "Auto") + "</span></button>";
        var swatchesHtml = autoSwatchHtml + VALID_COLORS.map(function (c) {
          return '<button type="button" class="ed-swatch" data-color="' + c + '">' +
            '<span class="ed-dot" style="background:' + COLOR_SWATCHES[c] + '"></span>' +
            '<span>' + escapeHtml(t.colors[c] || c) + "</span></button>";
        }).join("");

        var layoutOpts = VALID_LAYOUTS.map(function (l) {
          return '<option value="' + l + '">' + escapeHtml(t.layouts[l] || l) + "</option>";
        }).join("");

        var tabOpts = VALID_TABS.map(function (tb) {
          return '<option value="' + tb + '">' + escapeHtml(t.tabs[tb] || tb) + "</option>";
        }).join("");

        this.shadowRoot.innerHTML =
          "<style>" + buildEditorStyles() + "</style>" +
          '<div class="ed-wrap">' +
            '<div class="ed-field">' +
              '<span class="ed-lbl">' + escapeHtml(t.editorColor) + "</span>" +
              '<div class="ed-swatches">' + swatchesHtml + "</div>" +
            "</div>" +
            '<div class="ed-field">' +
              '<label class="ed-lbl">' + escapeHtml(t.editorLayout) + "</label>" +
              '<select class="ed-select" data-field="layout">' + layoutOpts + "</select>" +
            "</div>" +
            '<div class="ed-field">' +
              '<label class="ed-lbl">' + escapeHtml(t.editorDefaultTab) + "</label>" +
              '<select class="ed-select" data-field="default_tab">' + tabOpts + "</select>" +
            "</div>" +
            '<div class="ed-field">' +
              '<label class="ed-lbl">' + escapeHtml(t.editorTitle) + "</label>" +
              '<input type="text" class="ed-input" data-field="title" placeholder="Lepas">' +
            "</div>" +
            '<div class="ed-field">' +
              '<label class="ed-lbl">' + escapeHtml(t.editorImage) + "</label>" +
              '<input type="text" class="ed-input" data-field="image" placeholder="/lepas_card/lepas-hero-grey.png?v=' + CARD_VERSION + '">' +
            "</div>" +
            '<label class="ed-check-row">' +
              '<span class="ed-lbl">' + escapeHtml(t.editorShowAll) + "</span>" +
              '<input type="checkbox" data-field="show_all">' +
            "</label>" +
          "</div>";

        this.shadowRoot.addEventListener("click", this._onEvent);
        this.shadowRoot.addEventListener("change", this._onEvent);
        this.shadowRoot.addEventListener("input", this._onEvent);
        this._rendered = true;
      }
      this._syncValues();
    }
  }

  class LepasCard extends HTMLElement {
    constructor() {
      super();
      this.attachShadow({ mode: "open" });
      this.config = {
        integration: "lepas",
        prefix: "lepas_",
        show_all: false,
        color: "auto",
        layout: "auto",
        default_tab: "overview",
      };
      this._hass = null;
      this._socGradPrefix = "lp-soc-grad-" + (++_socGradSeq);
      this._activeTab = "overview";
      this._scheduleTab = "charge";
      this._expandedDay = null;
      this._lastCmdFeedback = null;
      this._pendingKeys = new Set();
      this._errorMsg = null;
      this._lastStructKey = "";
      this._lastWarnSig = "";
      this._lastDefaultTab = "overview";
      this._listenersBound = false;
      this._latestActions = Object.create(null);
      this._chargeDraft = null;
      this._chargeDraftDirty = false;
      this._chargeBaseline = null;
      this._chargeEntities = null;
      this._chargeStatusMeta = null;
      this._optimisticHomePowerAuto = null;
      this._currentChargeDays = [1, 2, 3, 4, 5, 6, 7];
      this._currentChargeDaysBaseSig = "";
      this._chargeDaysEntityId = null;
      this._syncChargeState = null;
      this._homePowerAutoState = null;
      this._optimisticClimateExtras = null;
      this._optimisticQuickClimateExtras = null;
      this._optimisticTimer = null;
      this._currentClimateExtras = [];
      this._currentClimateExtrasBaseSig = "";
      this._currentQuickClimateExtras = [];
      this._currentQuickClimateExtrasBaseSig = "";
      this._allowedClimateExtras = [];
      this._currentEntryId = null;
      this._climateExtrasReqSeq = 0;
      this._quickClimateExtrasReqSeq = 0;
      this._statsScope = "all";
      this._statsChartRange = "7d";
      this._statsOpen = false;
      this._lastStatsChartSig = "";
      this._chartMeta = null;
      this._consUnitModes = loadConsUnitModes();
      this._latestResetTargets = Object.create(null);
      this._statsOutsidePress = false;
      this._boundStatsDialog = null;
      this._maintOpen = false;
      this._maintOutsidePress = false;
      this._boundMaintDialog = null;
      this._maintErrorMsg = null;
      this._maintSaveSuccess = false;
      this._maintDirty = false;
      this._maintDraft = null;
      this._maintTargets = null;
      this._cmdTtlTimer = null;
      this._cooldowns = {};
      this._cooldownTimer = null;
      this._renderedCliDurKey = "";
      this._renderedDepCliDurKey = "";
      this._renderedQuickDepCliDurKey = "";
      var selfRef = this;
      this._dialogCtrl = createConfirmDialogController(this, {
        closeOnConfirmImmediate: true,
        onError: function (err) {
          var lang = getLang(selfRef._hass);
          var t = getTexts(lang);
          selfRef._errorMsg = (err && err.message) ? String(err.message) : t.commandFailed;
          if (selfRef._hass) selfRef._render(selfRef._hass);
        },
      });
      this._onClick = this._handleClick.bind(this);
      this._onChange = this._handleChange.bind(this);
      this._onInput = this._handleInput.bind(this);
      this._onFocusOut = this._handleFocusOut.bind(this);
      this._onKeyDown = this._handleKeyDown.bind(this);
      this._onBarFocusOrHover = this._handleBarFocusOrHover.bind(this);
      this._onStatsDialogClose = this._handleStatsDialogClose.bind(this);
      this._onStatsDialogCancel = this._handleStatsDialogCancel.bind(this);
      this._onStatsDialogPointerDown = this._handleStatsDialogPointerDown.bind(this);
      this._onStatsDialogPointerUp = this._handleStatsDialogPointerUp.bind(this);
      this._onMaintDialogClose = this._handleMaintDialogClose.bind(this);
      this._onMaintDialogCancel = this._handleMaintDialogCancel.bind(this);
      this._onMaintDialogPointerDown = this._handleMaintDialogPointerDown.bind(this);
      this._onMaintDialogPointerUp = this._handleMaintDialogPointerUp.bind(this);
      var isTimeInput = function (el) {
        return Boolean(el && el.tagName === "INPUT" && (el.type === "time" || (el.getAttribute && el.getAttribute("type") === "time")));
      };
      this._isTimeInput = isTimeInput;
      this._onBlockTimeEdit = function (ev) {
        if (ev && isTimeInput(ev.target)) ev.preventDefault();
      };
    }

    static getStubConfig() {
      return { type: "custom:lepas-card" };
    }

    static getGridOptions() {
      return { columns: 12, min_columns: 4, rows: "auto" };
    }

    static getConfigElement() {
      return document.createElement("lepas-card-editor");
    }

    getCardSize() {
      return 4;
    }

    setConfig(config) {
      var merged = Object.assign(
        {
          integration: "lepas",
          prefix: "lepas_",
          show_all: false,
          color: "auto",
          layout: "auto",
          default_tab: "overview",
        },
        config || {}
      );
      if (VALID_LAYOUTS.indexOf(merged.layout) < 0) merged.layout = "auto";
      if (VALID_TABS.indexOf(merged.default_tab) < 0) merged.default_tab = "overview";
      var prevDefault = this._lastDefaultTab;
      this.config = merged;
      if (!this._lastStructKey || merged.default_tab !== prevDefault) {
        this._activeTab = merged.default_tab;
      }
      this._lastDefaultTab = merged.default_tab;
      if (this._hass) this._render(this._hass);
    }

    connectedCallback() {
      this._ensureShellListeners();
      this._dialogCtrl.bind();
      this._bindStatsDialog();
      this._bindMaintDialog();
      if (this._hass) this._render(this._hass);
    }

    disconnectedCallback() {
      this._clearCmdTtlTimer();
      this._clearOptimisticTimer();
      this._clearCooldownTimer();
      this._cooldowns = {};
      this._chargeDraft = null;
      this._chargeDraftDirty = false;
      this._chargeBaseline = null;
      this._chargeEntities = null;
      this._chargeStatusMeta = null;
      this._optimisticHomePowerAuto = null;
      this._optimisticClimateExtras = null;
      this._optimisticQuickClimateExtras = null;
      this._dialogCtrl.destroy();
      this._pendingKeys.clear();
      this._statsOpen = false;
      this._statsOutsidePress = false;
      var statsDlg = this.shadowRoot ? this.shadowRoot.querySelector('[data-bind="statsDialog"]') : null;
      if (statsDlg) this._closeStatsDialogEl(statsDlg);
      this._unbindStatsDialog();
      this._maintOpen = false;
      this._maintOutsidePress = false;
      this._maintErrorMsg = null;
      this._maintSaveSuccess = false;
      this._maintDirty = false;
      this._maintDraft = null;
      this._maintTargets = null;
      var maintDlg = this.shadowRoot ? this.shadowRoot.querySelector('[data-bind="maintDialog"]') : null;
      if (maintDlg) this._closeStatsDialogEl(maintDlg);
      this._unbindMaintDialog();
    }

    _clearCmdTtlTimer() {
      if (this._cmdTtlTimer != null) {
        clearTimeout(this._cmdTtlTimer);
        this._cmdTtlTimer = null;
      }
    }

    _isInCooldown(key) {
      if (!key || !this._cooldowns || !Object.prototype.hasOwnProperty.call(this._cooldowns, key)) {
        return false;
      }
      var entry = this._cooldowns[key];
      if (!entry || !Number.isFinite(entry.until)) return false;
      return Date.now() < entry.until;
    }

    _clearCooldownTimer() {
      if (this._cooldownTimer != null) {
        clearTimeout(this._cooldownTimer);
        this._cooldownTimer = null;
      }
    }

    _armCooldownTimer() {
      this._clearCooldownTimer();
      if (this.isConnected === false) return;
      var keys = Object.keys(this._cooldowns);
      var now = Date.now();
      var minRem = null;
      for (var i = 0; i < keys.length; i += 1) {
        var entry = this._cooldowns[keys[i]];
        if (!entry || !Number.isFinite(entry.until)) continue;
        var rem = Math.max(1, entry.until - now);
        if (minRem === null || rem < minRem) minRem = rem;
      }
      if (minRem === null) return;
      var self = this;
      var timer = setTimeout(function () {
        self._cooldownTimer = null;
        var checkNow = Date.now();
        var curKeys = Object.keys(self._cooldowns);
        var expiredAny = false;
        var hasActive = false;
        for (var j = 0; j < curKeys.length; j += 1) {
          var k = curKeys[j];
          var cur = self._cooldowns[k];
          if (!cur || !Number.isFinite(cur.until) || checkNow >= cur.until) {
            delete self._cooldowns[k];
            expiredAny = true;
          } else {
            hasActive = true;
          }
        }
        if (hasActive) self._armCooldownTimer();
        if (expiredAny && self._hass && self.isConnected !== false) {
          self._render(self._hass);
        }
      }, minRem);
      if (timer && typeof timer.unref === "function") timer.unref();
      this._cooldownTimer = timer;
    }

    _pruneCooldowns(nowMs, cmdStateAlive, lang, schedWinAlive, swAttrs, isSynced, hasPending) {
      var keys = Object.keys(this._cooldowns);
      if (!keys.length) {
        this._clearCooldownTimer();
        return;
      }
      var curCmdChanged = cmdStateAlive ? (cmdStateAlive.last_changed || cmdStateAlive.last_updated || null) : null;
      var curCmdState = cmdStateAlive ? cmdStateAlive.state : null;
      var termOutcome = cmdStateAlive ? formatCommandOutcome(cmdStateAlive, null, lang, nowMs) : null;
      var hasRemaining = false;
      for (var i = 0; i < keys.length; i += 1) {
        var key = keys[i];
        var entry = this._cooldowns[key];
        if (!entry || !Number.isFinite(entry.until) || nowMs >= entry.until) {
          delete this._cooldowns[key];
          continue;
        }
        var cmdChanged = Boolean(
          cmdStateAlive &&
          (curCmdChanged !== entry.baseCmdChanged || curCmdState !== entry.baseCmdState)
        );
        var unlockByCmd = cmdChanged && termOutcome !== null;
        var unlockByChargeSync = entry.syncType === "charge" && !entry.wasSynced && schedWinAlive && swAttrs.synced_with_car === true;
        var unlockByDepSync = entry.syncType === "departure" && !entry.wasSynced && isSynced === true && !hasPending;
        if (unlockByCmd || unlockByChargeSync || unlockByDepSync) {
          delete this._cooldowns[key];
        } else {
          hasRemaining = true;
        }
      }
      if (hasRemaining) {
        this._armCooldownTimer();
      } else {
        this._clearCooldownTimer();
      }
    }

    _clearOptimisticTimer() {
      if (this._optimisticTimer != null) {
        clearTimeout(this._optimisticTimer);
        this._optimisticTimer = null;
      }
    }

    _armOptimisticTimer() {
      this._clearOptimisticTimer();
      if (this.isConnected === false) return;
      var keys = [
        "_optimisticHomePowerAuto",
        "_optimisticClimateExtras",
        "_optimisticQuickClimateExtras",
      ];
      var now = Date.now();
      var minRem = null;
      for (var i = 0; i < keys.length; i += 1) {
        var buf = this[keys[i]];
        if (!buf || !Number.isFinite(buf.ts)) continue;
        var rem = Math.max(1, OPTIMISTIC_TTL_MS - (now - buf.ts));
        if (minRem === null || rem < minRem) minRem = rem;
      }
      if (minRem === null) return;
      var self = this;
      var t = setTimeout(function () {
        self._optimisticTimer = null;
        var checkNow = Date.now();
        var expiredAny = false;
        var hasActive = false;
        for (var j = 0; j < keys.length; j += 1) {
          var k = keys[j];
          var cur = self[k];
          if (!cur) continue;
          if (!Number.isFinite(cur.ts) || (checkNow - cur.ts) >= OPTIMISTIC_TTL_MS) {
            self[k] = null;
            expiredAny = true;
          } else {
            hasActive = true;
          }
        }
        if (hasActive) self._armOptimisticTimer();
        if (expiredAny && self._hass && self.isConnected !== false) {
          self._render(self._hass);
        }
      }, minRem);
      if (t && typeof t.unref === "function") t.unref();
      this._optimisticTimer = t;
    }

    _dead(s) {
      return isDeadStateObj(s);
    }

    _num(s) {
      return parseStateNumber(s);
    }

    _disp(s) {
      return formatEntityStateDisplay(s, this._hass);
    }

    _h(s) {
      return escapeHtml(s);
    }

    _esc(s) {
      return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }

    _imgUrl(s) {
      return sanitizeUrl(s);
    }

    _collect(hass) {
      return collectIntegrationItems(hass, this.config);
    }

    _find(items) {
      for (var i = 1; i < arguments.length; i += 1) {
        var k = arguments[i];
        for (var j = 0; j < items.length; j += 1) {
          if (items[j].key === k) return items[j];
        }
      }
      return null;
    }

    _findDomain(items, domain) {
      return findDomainEntity.apply(null, arguments);
    }

    _deviceId(hass, items) {
      var reg = hass && hass.entities;
      if (!reg) return null;
      for (var i = 0; i < items.length; i += 1) {
        var entry = reg[items[i].id];
        if (entry && entry.device_id) return entry.device_id;
      }
      return null;
    }

    _entryId(hass, items, preferredEnt) {
      var reg = hass && hass.entities;
      if (!reg) return null;
      if (preferredEnt && reg[preferredEnt.id]) {
        var pref = reg[preferredEnt.id];
        if (pref.config_entry_id) return String(pref.config_entry_id);
        if (pref.entry_id) return String(pref.entry_id);
      }
      for (var i = 0; i < items.length; i += 1) {
        var entry = reg[items[i].id];
        if (entry && entry.config_entry_id) return String(entry.config_entry_id);
        if (entry && entry.entry_id) return String(entry.entry_id);
      }
      return null;
    }

    _moreInfo(id) {
      dispatchMoreInfo(this, id);
    }

    _navigate(path) {
      if (typeof history !== "undefined" && typeof history.pushState === "function") {
        history.pushState(null, "", path);
      }
      this.dispatchEvent(new Event("location-changed", { bubbles: true, composed: true }));
    }

    _ensureShellListeners() {
      if (this._listenersBound || !this.shadowRoot) return;
      this.shadowRoot.addEventListener("click", this._onClick);
      this.shadowRoot.addEventListener("change", this._onChange);
      this.shadowRoot.addEventListener("input", this._onInput);
      this.shadowRoot.addEventListener("focusout", this._onFocusOut);
      this.shadowRoot.addEventListener("keydown", this._onKeyDown);
      this.shadowRoot.addEventListener("beforeinput", this._onBlockTimeEdit);
      this.shadowRoot.addEventListener("paste", this._onBlockTimeEdit);
      this.shadowRoot.addEventListener("focusin", this._onBarFocusOrHover);
      this.shadowRoot.addEventListener("mouseover", this._onBarFocusOrHover);
      this._listenersBound = true;
    }

    _handleFocusOut(ev) {
      var target = ev && ev.target;
      if (!target || !target.getAttribute) return;
      var entId = target.getAttribute("data-entity-input");
      if (!entId || !this._hass || this._pendingKeys.has("input:" + entId)) return;
      if (this._chargeEntities && entId === this._chargeEntities.chgStartTimeId && this._chargeDraftDirty) {
        if (this._chargeDraft && this._chargeDraft.startTime) {
          target.value = this._chargeDraft.startTime;
        }
        return;
      }
      var st = this._hass.states && this._hass.states[entId];
      if (st && !this._dead(st)) {
        target.value = entId.indexOf("time.") === 0 ? String(st.state || "").slice(0, 5) : String(st.state || "");
      }
    }

    _isStatsDialogOpen(dlg) {
      var d = dlg || (this.shadowRoot ? this.shadowRoot.querySelector('[data-bind="statsDialog"]') : null);
      return Boolean(d && (d.open || (d.hasAttribute && d.hasAttribute("open"))));
    }

    _openStatsDialogEl(dlg) {
      if (!dlg || this._isStatsDialogOpen(dlg)) return;
      if (typeof dlg.showModal === "function") {
        try { dlg.showModal(); } catch (e) { dlg.setAttribute("open", ""); }
      } else {
        dlg.setAttribute("open", "");
      }
    }

    _closeStatsDialogEl(dlg) {
      if (!dlg || !this._isStatsDialogOpen(dlg)) return;
      if (typeof dlg.close === "function") {
        try { dlg.close(""); } catch (e) { dlg.removeAttribute("open"); }
      } else {
        dlg.removeAttribute("open");
      }
    }

    _openStatsDialog() {
      if (this._dialogCtrl.inFlight) return;
      if (this._maintOpen) this._closeMaintDialog();
      this._statsOpen = true;
      this._statsOutsidePress = false;
      this._bindStatsDialog();
      var dlg = this.shadowRoot ? this.shadowRoot.querySelector('[data-bind="statsDialog"]') : null;
      this._openStatsDialogEl(dlg);
    }

    _closeStatsDialog() {
      if (this._dialogCtrl.inFlight) return;
      this._statsOpen = false;
      this._statsOutsidePress = false;
      var dlg = this.shadowRoot ? this.shadowRoot.querySelector('[data-bind="statsDialog"]') : null;
      this._closeStatsDialogEl(dlg);
    }

    _bindStatsDialog() {
      var dlg = this.shadowRoot ? this.shadowRoot.querySelector('[data-bind="statsDialog"]') : null;
      if (!dlg || dlg === this._boundStatsDialog) return;
      this._unbindStatsDialog();
      dlg.addEventListener("close", this._onStatsDialogClose);
      dlg.addEventListener("cancel", this._onStatsDialogCancel);
      dlg.addEventListener("pointerdown", this._onStatsDialogPointerDown);
      dlg.addEventListener("pointerup", this._onStatsDialogPointerUp);
      this._boundStatsDialog = dlg;
    }

    _unbindStatsDialog() {
      if (!this._boundStatsDialog) return;
      this._boundStatsDialog.removeEventListener("close", this._onStatsDialogClose);
      this._boundStatsDialog.removeEventListener("cancel", this._onStatsDialogCancel);
      this._boundStatsDialog.removeEventListener("pointerdown", this._onStatsDialogPointerDown);
      this._boundStatsDialog.removeEventListener("pointerup", this._onStatsDialogPointerUp);
      this._boundStatsDialog = null;
    }

    _handleStatsDialogClose() {
      var dlg = this._boundStatsDialog || (this.shadowRoot ? this.shadowRoot.querySelector('[data-bind="statsDialog"]') : null);
      if (dlg && this._isStatsDialogOpen(dlg)) return;
      this._statsOpen = false;
      this._statsOutsidePress = false;
    }

    _handleStatsDialogCancel(ev) {
      if (ev && typeof ev.preventDefault === "function") ev.preventDefault();
      // Keep stats modal open when confirmation dialog is stacked on top.
      if (this._dialogCtrl.isOpen() || this._dialogCtrl.inFlight) return;
      this._closeStatsDialog();
    }

    _handleStatsDialogPointerDown(ev) {
      if (this._dialogCtrl.isOpen() || this._dialogCtrl.inFlight) {
        this._statsOutsidePress = false;
        return;
      }
      var dlg = this._boundStatsDialog || (this.shadowRoot ? this.shadowRoot.querySelector('[data-bind="statsDialog"]') : null);
      this._statsOutsidePress = this._isStatsDialogOpen(dlg) ? this._dialogCtrl.isPointerOutside(ev, dlg) : false;
    }

    _handleStatsDialogPointerUp(ev) {
      var wasOutside = this._statsOutsidePress;
      this._statsOutsidePress = false;
      if (!wasOutside || this._dialogCtrl.isOpen() || this._dialogCtrl.inFlight) return;
      var dlg = this._boundStatsDialog || (this.shadowRoot ? this.shadowRoot.querySelector('[data-bind="statsDialog"]') : null);
      if (dlg && this._dialogCtrl.isPointerOutside(ev, dlg)) {
        this._closeStatsDialog();
      }
    }

    _openMaintDialog() {
      if (this._dialogCtrl.inFlight) return;
      if (this._statsOpen) this._closeStatsDialog();
      this._maintOpen = true;
      this._maintOutsidePress = false;
      this._maintErrorMsg = null;
      this._maintSaveSuccess = false;
      this._bindMaintDialog();
      var dlg = this.shadowRoot ? this.shadowRoot.querySelector('[data-bind="maintDialog"]') : null;
      this._openStatsDialogEl(dlg);
      if (this._hass) this._render(this._hass);
    }

    _closeMaintDialog() {
      if (this._dialogCtrl.inFlight) return;
      this._maintOpen = false;
      this._maintOutsidePress = false;
      this._maintErrorMsg = null;
      this._maintSaveSuccess = false;
      this._maintDirty = false;
      this._maintDraft = null;
      var dlg = this.shadowRoot ? this.shadowRoot.querySelector('[data-bind="maintDialog"]') : null;
      this._closeStatsDialogEl(dlg);
    }

    _bindMaintDialog() {
      var dlg = this.shadowRoot ? this.shadowRoot.querySelector('[data-bind="maintDialog"]') : null;
      if (!dlg || dlg === this._boundMaintDialog) return;
      this._unbindMaintDialog();
      dlg.addEventListener("close", this._onMaintDialogClose);
      dlg.addEventListener("cancel", this._onMaintDialogCancel);
      dlg.addEventListener("pointerdown", this._onMaintDialogPointerDown);
      dlg.addEventListener("pointerup", this._onMaintDialogPointerUp);
      this._boundMaintDialog = dlg;
    }

    _unbindMaintDialog() {
      if (!this._boundMaintDialog) return;
      this._boundMaintDialog.removeEventListener("close", this._onMaintDialogClose);
      this._boundMaintDialog.removeEventListener("cancel", this._onMaintDialogCancel);
      this._boundMaintDialog.removeEventListener("pointerdown", this._onMaintDialogPointerDown);
      this._boundMaintDialog.removeEventListener("pointerup", this._onMaintDialogPointerUp);
      this._boundMaintDialog = null;
    }

    _handleMaintDialogClose() {
      var dlg = this._boundMaintDialog || (this.shadowRoot ? this.shadowRoot.querySelector('[data-bind="maintDialog"]') : null);
      if (dlg && this._isStatsDialogOpen(dlg)) return;
      if (dlg && "returnValue" in dlg) dlg.returnValue = "";
      this._maintOpen = false;
      this._maintOutsidePress = false;
      this._maintErrorMsg = null;
      this._maintSaveSuccess = false;
      this._maintDirty = false;
      this._maintDraft = null;
    }

    _handleMaintDialogCancel(ev) {
      if (ev && typeof ev.preventDefault === "function") ev.preventDefault();
      if (this._dialogCtrl.isOpen() || this._dialogCtrl.inFlight) return;
      this._closeMaintDialog();
    }

    _handleMaintDialogPointerDown(ev) {
      if (this._dialogCtrl.isOpen() || this._dialogCtrl.inFlight) {
        this._maintOutsidePress = false;
        return;
      }
      var dlg = this._boundMaintDialog || (this.shadowRoot ? this.shadowRoot.querySelector('[data-bind="maintDialog"]') : null);
      this._maintOutsidePress = this._isStatsDialogOpen(dlg) ? this._dialogCtrl.isPointerOutside(ev, dlg) : false;
    }

    _handleMaintDialogPointerUp(ev) {
      var wasOutside = this._maintOutsidePress;
      this._maintOutsidePress = false;
      if (!wasOutside || this._dialogCtrl.isOpen() || this._dialogCtrl.inFlight) return;
      var dlg = this._boundMaintDialog || (this.shadowRoot ? this.shadowRoot.querySelector('[data-bind="maintDialog"]') : null);
      if (dlg && this._dialogCtrl.isPointerOutside(ev, dlg)) {
        this._closeMaintDialog();
      }
    }

    _handleMaintFieldEdit(field, el) {
      this._maintDirty = true;
      this._maintSaveSuccess = false;
      if (!this._maintDraft) this._maintDraft = Object.create(null);
      this._maintDraft[field] = String(el.value == null ? "" : el.value);
    }

    _syncMaintButtonsState() {
      if (!this.shadowRoot) return;
      var checkBtn = this.shadowRoot.querySelector('[data-bind="maintCheckBtn"]');
      if (checkBtn) {
        var chkBusy = this._pendingKeys.has("maint_check_recalls");
        checkBtn.disabled = chkBusy;
        checkBtn.classList.toggle("is-pending", chkBusy);
      }
      var togBtn = this.shadowRoot.querySelector('[data-bind="maintRecallToggleBtn"]');
      if (togBtn) {
        var togBusy = this._pendingKeys.has("maint_recall_toggle");
        togBtn.disabled = togBusy;
        togBtn.classList.toggle("is-pending", togBusy);
      }
      var recBtn = this.shadowRoot.querySelector('[data-bind="maintRecordBtn"]');
      if (recBtn) {
        var odoInvalid = !(this._maintTargets && this._maintTargets.odoValid);
        var recBusy = this._pendingKeys.has("maint_record_service") || this._dialogCtrl.inFlight;
        recBtn.disabled = odoInvalid || recBusy;
        recBtn.classList.toggle("is-pending", recBusy);
      }
      var saveBtn = this.shadowRoot.querySelector('[data-bind="maintSaveBtn"]');
      if (saveBtn) {
        var saveBusy = this._pendingKeys.has("maint_update");
        saveBtn.disabled = saveBusy;
        saveBtn.classList.toggle("is-pending", saveBusy);
      }
    }

    _callMaintService(domain, service, data, pendingKey, onSuccess) {
      if (!this._hass || typeof this._hass.callService !== "function") return;
      if (this._pendingKeys.has(pendingKey)) return;
      var self = this;
      var lang = getLang(this._hass);
      var t = getTexts(lang);
      this._maintErrorMsg = null;
      this._maintSaveSuccess = false;
      this._pendingKeys.add(pendingKey);
      this._render(this._hass);

      var handleErr = function (err) {
        self._pendingKeys.delete(pendingKey);
        self._maintErrorMsg = (err && err.message) ? String(err.message) : t.commandFailed;
        if (self._hass) self._render(self._hass);
      };

      try {
        Promise.resolve(this._hass.callService(domain, service, data)).then(
          function () {
            self._pendingKeys.delete(pendingKey);
            if (typeof onSuccess === "function") onSuccess();
            if (self._hass) self._render(self._hass);
          },
          handleErr
        );
      } catch (syncErr) {
        handleErr(syncErr);
      }
    }

    _openMaintRecordServiceDialog(actionEl) {
      var targets = this._maintTargets;
      if (!targets || !targets.recordServiceBtnId || !targets.odoValid || !this._hass) return;
      var pendingKey = "maint_record_service";
      if (this._pendingKeys.has(pendingKey) || this._dialogCtrl.inFlight) return;
      var lang = getLang(this._hass);
      var t = getTexts(lang);
      var odoText = targets.odoDisplay || "—";
      var self = this;
      this._maintErrorMsg = null;
      this._maintSaveSuccess = false;
      this._dialogCtrl.open({
        domain: "button",
        service: "press",
        data: { entity_id: targets.recordServiceBtnId },
        confirmKey: pendingKey,
        confirmLabel: t.maintRecordBtn,
        dialogTitle: t.maintRecordConfirmTitle,
        dialogHint: t.maintRecordConfirmHint.replace("{odo}", odoText),
        confirmBtnText: t.maintRecordConfirmAction,
        closeOnConfirmImmediate: false,
        execute: function (pending, finalize) {
          if (!pending || !self._hass || typeof self._hass.callService !== "function") {
            finalize();
            return;
          }
          var execLang = getLang(self._hass);
          var execT = getTexts(execLang);
          self._maintErrorMsg = null;
          self._maintSaveSuccess = false;
          self._pendingKeys.add(pending.pendingKey);
          self._syncMaintButtonsState();

          var settle = function (err) {
            self._pendingKeys.delete(pending.pendingKey);
            if (err) {
              self._maintErrorMsg = (err && err.message) ? String(err.message) : execT.commandFailed;
            }
            finalize();
            self._syncMaintButtonsState();
            if (self._hass) self._render(self._hass);
          };

          try {
            return Promise.resolve(self._hass.callService(pending.domain, pending.service, pending.data)).then(
              function () { settle(null); },
              function (err) { settle(err || new Error(execT.commandFailed)); }
            );
          } catch (syncErr) {
            settle(syncErr);
          }
        },
      }, t, actionEl);
    }

    _saveMaintSettings() {
      if (!this._hass || !this.shadowRoot) return;
      if (this._pendingKeys.has("maint_update")) return;
      var lang = getLang(this._hass);
      var t = getTexts(lang);
      var root = this.shadowRoot;
      var payload = {};
      var targets = this._maintTargets;
      if (targets && targets.updateEntityId) {
        payload.entity_id = targets.updateEntityId;
      } else if (this._currentEntryId) {
        payload.entry_id = this._currentEntryId;
      }

      var dateEl = root.querySelector('[data-maint-input="last_service_date"]');
      if (dateEl) {
        var dateStr = String(dateEl.value == null ? "" : dateEl.value).trim();
        if (dateStr !== "" && !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
          this._maintErrorMsg = t.maintInvalidInput;
          this._maintSaveSuccess = false;
          this._render(this._hass);
          return;
        }
        payload.last_service_date = dateStr;
      }

      var numFields = ["last_service_km", "interval_km", "interval_months", "warn_km", "warn_days"];
      for (var i = 0; i < numFields.length; i += 1) {
        var f = numFields[i];
        var el = root.querySelector('[data-maint-input="' + f + '"]');
        if (!el) continue;
        var raw = String(el.value == null ? "" : el.value).trim();
        if (raw === "") continue;
        var parsed = Number(raw.replace(",", "."));
        if (!Number.isFinite(parsed)) {
          this._maintErrorMsg = t.maintInvalidInput;
          this._maintSaveSuccess = false;
          this._render(this._hass);
          return;
        }
        payload[f] = parsed;
      }

      var self = this;
      this._callMaintService("lepas", "update_maintenance", payload, "maint_update", function () {
        self._maintDirty = false;
        self._maintDraft = null;
        self._maintSaveSuccess = true;
      });
    }

    _handleChartInteraction(barEl) {
      if (!this.shadowRoot || !barEl) return;
      var tipEl = this.shadowRoot.querySelector('[data-bind="chartTooltip"]');
      if (!tipEl) return;
      var detail = barEl.getAttribute("data-bar-detail");
      if (!detail) return;
      tipEl.textContent = detail;
      tipEl.classList.remove("hidden");
    }

    _handleBarFocusOrHover(ev) {
      var target = ev.target;
      if (!target || !target.closest) return;
      var barEl = target.closest("[data-bar-idx]");
      if (barEl) this._handleChartInteraction(barEl);
    }

    _syncResetButtonsState() {
      if (!this.shadowRoot) return;
      var chgBtn = this.shadowRoot.querySelector('[data-stats-reset="charging"]');
      if (chgBtn) {
        var chgBusy = this._pendingKeys.has("reset_charging_from_start") || this._dialogCtrl.inFlight;
        chgBtn.disabled = chgBusy;
        chgBtn.classList.toggle("is-pending", chgBusy);
      }
      var consBtn = this.shadowRoot.querySelector('[data-stats-reset="consumption"]');
      if (consBtn) {
        var consBusy = this._pendingKeys.has("reset_consumption_from_start") || this._dialogCtrl.inFlight;
        consBtn.disabled = consBusy;
        consBtn.classList.toggle("is-pending", consBusy);
      }
    }

    _openStatsResetDialog(kind, actionEl) {
      var targetEnt = this._latestResetTargets ? this._latestResetTargets[kind] : null;
      if (!targetEnt || !targetEnt.id || !this._hass) return;
      var lang = getLang(this._hass);
      var t = getTexts(lang);
      var isChg = kind === "charging";
      var pendingKey = isChg ? "reset_charging_from_start" : "reset_consumption_from_start";
      if (this._pendingKeys.has(pendingKey) || this._dialogCtrl.inFlight) return;
      var self = this;
      this._dialogCtrl.open({
        domain: "button",
        service: "press",
        data: { entity_id: targetEnt.id },
        confirmKey: pendingKey,
        confirmLabel: isChg ? t.statsResetChargingConfirm : t.statsResetConsumptionConfirm,
        dialogTitle: t.statsResetTitle,
        dialogHint: t.statsResetHint,
        confirmBtnText: t.statsConfirmReset,
        closeOnConfirmImmediate: false,
        execute: function (pending, finalize) {
          if (!pending || !self._hass || typeof self._hass.callService !== "function") {
            finalize();
            return;
          }
          var execLang = getLang(self._hass);
          var execT = getTexts(execLang);
          self._errorMsg = null;
          self._pendingKeys.add(pending.pendingKey);
          self._syncResetButtonsState();

          var settle = function (err) {
            self._pendingKeys.delete(pending.pendingKey);
            if (err) {
              self._errorMsg = (err && err.message) ? String(err.message) : execT.commandFailed;
            }
            finalize();
            self._syncResetButtonsState();
            if (self._hass) self._render(self._hass);
          };

          try {
            return Promise.resolve(self._hass.callService(pending.domain, pending.service, pending.data)).then(
              function () { settle(null); },
              function (err) { settle(err || new Error(execT.commandFailed)); }
            );
          } catch (syncErr) {
            settle(syncErr);
          }
        },
      }, t, actionEl);
    }

    _handleClick(ev) {
      var target = ev.target;
      if (!target || !target.closest) return;
      var self = this;

      var dialogActEl = target.closest("[data-dialog-action]");
      if (dialogActEl) {
        ev.stopPropagation();
        var dAction = dialogActEl.getAttribute("data-dialog-action");
        if (dAction === "close-stats") {
          if (!this._dialogCtrl.isOpen() && !this._dialogCtrl.inFlight) {
            this._closeStatsDialog();
          }
        } else if (dAction === "close-maint") {
          if (!this._dialogCtrl.isOpen() && !this._dialogCtrl.inFlight) {
            this._closeMaintDialog();
          }
        } else if (dAction === "confirm") {
          if (!dialogActEl.disabled && !this._dialogCtrl.inFlight) {
            this._confirmPendingDialogAction();
          }
        } else if (!dialogActEl.disabled && !this._dialogCtrl.inFlight) {
          this._dialogCtrl.close("cancel");
        }
        return;
      }

      var dismiss = target.closest("[data-dismiss-error]");
      if (dismiss) {
        ev.stopPropagation();
        if (dismiss.getAttribute("data-dismiss-error") === "maint") {
          this._maintErrorMsg = null;
        } else {
          this._errorMsg = null;
        }
        if (this._hass) this._render(this._hass);
        return;
      }

      var scopeEl = target.closest("[data-stats-scope]");
      if (scopeEl) {
        ev.stopPropagation();
        var nextScope = scopeEl.getAttribute("data-stats-scope");
        if (VALID_STATS_SCOPES.indexOf(nextScope) >= 0 && nextScope !== this._statsScope) {
          this._statsScope = nextScope;
          this._lastStatsChartSig = "";
          if (this._hass) this._render(this._hass);
        }
        return;
      }

      var chartEl = target.closest("[data-stats-chart]");
      if (chartEl) {
        ev.stopPropagation();
        var nextChart = chartEl.getAttribute("data-stats-chart");
        if (VALID_STATS_CHARTS.indexOf(nextChart) >= 0 && nextChart !== this._statsChartRange) {
          this._statsChartRange = nextChart;
          this._lastStatsChartSig = "";
          if (this._hass) this._render(this._hass);
        }
        return;
      }

      var resetEl = target.closest("[data-stats-reset]");
      if (resetEl) {
        ev.stopPropagation();
        if (resetEl.disabled || this._dialogCtrl.inFlight) return;
        var kind = resetEl.getAttribute("data-stats-reset");
        this._openStatsResetDialog(kind, resetEl);
        return;
      }

      var consUnitEl = target.closest("[data-cons-unit]");
      if (consUnitEl) {
        ev.stopPropagation();
        var consKind = consUnitEl.getAttribute("data-cons-kind") === "hybrid" ? "hybrid" : "ev";
        var nextConsMode = consUnitEl.getAttribute("data-cons-unit") === "per_km" ? "per_km" : "per_100";
        if (!this._consUnitModes) this._consUnitModes = { ev: "per_100", hybrid: "per_100" };
        if (nextConsMode !== this._consUnitModes[consKind]) {
          this._consUnitModes[consKind] = nextConsMode;
          saveConsUnitMode(consKind, nextConsMode);
          if (this._hass) this._render(this._hass);
        }
        return;
      }

      var barEl = target.closest("[data-bar-idx]");
      if (barEl) {
        ev.stopPropagation();
        this._handleChartInteraction(barEl);
        return;
      }

      var tabEl = target.closest("[data-tab]");
      if (tabEl) {
        ev.stopPropagation();
        var nextTab = tabEl.getAttribute("data-tab");
        if (VALID_TABS.indexOf(nextTab) >= 0 && nextTab !== this._activeTab) {
          this._activeTab = nextTab;
          if (this._hass) this._render(this._hass);
        }
        return;
      }

      var schedTabEl = target.closest("[data-schedule-tab]");
      if (schedTabEl) {
        ev.stopPropagation();
        var nextSchedTab = schedTabEl.getAttribute("data-schedule-tab");
        if ((nextSchedTab === "charge" || nextSchedTab === "departure" || nextSchedTab === "quick") && nextSchedTab !== this._scheduleTab) {
          this._scheduleTab = nextSchedTab;
          this._syncScheduleTabUi(this.shadowRoot);
        }
        return;
      }

      var dayChip = target.closest("[data-day-chip]");
      if (dayChip) {
        ev.stopPropagation();
        var slug = dayChip.getAttribute("data-day-chip");
        this._expandedDay = this._expandedDay === slug ? null : slug;
        if (this._hass) this._render(this._hass);
        return;
      }

      var chgDayEl = target.closest("[data-charge-day]");
      if (chgDayEl) {
        ev.stopPropagation();
        if (this._pendingKeys.has("apply_charging_schedule")) return;
        var dayNum = parseInt(chgDayEl.getAttribute("data-charge-day"), 10);
        var curDraftDays = (this._chargeDraft && this._chargeDraft.days)
          ? this._chargeDraft.days
          : (this._currentChargeDays || [1, 2, 3, 4, 5, 6, 7]);
        var nextDays = computeToggleDays(curDraftDays, dayNum);
        this._updateChargeDraft({ days: nextDays });
        return;
      }

      var chgModeEl = target.closest("[data-charge-mode]");
      if (chgModeEl) {
        ev.stopPropagation();
        var mode = chgModeEl.getAttribute("data-charge-mode");
        var sc = this._syncChargeState;
        if (sc && sc.id) {
          if (mode === "departure" && !sc.on) {
            this._callService("switch", "turn_on", { entity_id: sc.id }, "sync_charge_toggle");
          } else if (mode === "manual" && sc.on) {
            this._callService("switch", "turn_off", { entity_id: sc.id }, "sync_charge_toggle");
          }
        }
        return;
      }

      var chgWinModeEl = target.closest("[data-charge-window-mode]");
      if (chgWinModeEl) {
        ev.stopPropagation();
        if (chgWinModeEl.disabled || this._pendingKeys.has("apply_charging_schedule")) return;
        var nextWinMode = chgWinModeEl.getAttribute("data-charge-window-mode");
        if (nextWinMode) {
          this._updateChargeDraft({ mode: nextWinMode });
        }
        return;
      }

      var homePowerAutoEl = target.closest("[data-home-power-auto]");
      if (homePowerAutoEl) {
        ev.stopPropagation();
        if (homePowerAutoEl.disabled || this._pendingKeys.has("home_charge_power_auto")) return;
        var hpMode = homePowerAutoEl.getAttribute("data-home-power-auto");
        var hpa = this._homePowerAutoState;
        if (hpa && hpa.id && (hpMode === "on" || hpMode === "off")) {
          var nextOn = hpMode === "on";
          if (nextOn ? (hpa.on !== true) : (hpa.on !== false)) {
            if (!this._hass || typeof this._hass.callService !== "function") return;
            this._optimisticHomePowerAuto = { on: nextOn, baseOn: hpa.baseOn, ts: Date.now() };
            this._armOptimisticTimer();
            this._callService(
              "switch",
              nextOn ? "turn_on" : "turn_off",
              { entity_id: hpa.id },
              "home_charge_power_auto",
              function () {
                self._optimisticHomePowerAuto = null;
                self._armOptimisticTimer();
              }
            );
          }
        }
        return;
      }

      var cliExtraEl = target.closest("[data-climate-extra]");
      if (cliExtraEl) {
        ev.stopPropagation();
        var cliScope = cliExtraEl.getAttribute("data-climate-extra-scope") || "weekly";
        this._handleClimateExtraToggle(cliExtraEl.getAttribute("data-climate-extra"), cliScope);
        return;
      }

      var actionEl = target.closest("[data-action-id]");
      if (actionEl) {
        ev.stopPropagation();
        if (actionEl.disabled || (actionEl.hasAttribute && actionEl.hasAttribute("disabled")) || target.closest("button[disabled]")) {
          return;
        }
        var actId = actionEl.getAttribute("data-action-id");
        if (actId === "charge_dur_down" || actId === "charge_dur_up") {
          if (this._pendingKeys.has("apply_charging_schedule")) return;
          var curDurH = (this._chargeDraft && typeof this._chargeDraft.durationHours === "number")
            ? this._chargeDraft.durationHours
            : ((this._chargeBaseline && typeof this._chargeBaseline.durationHours === "number") ? this._chargeBaseline.durationHours : 6);
          var delta = actId === "charge_dur_down" ? -1 : 1;
          this._updateChargeDraft({ durationHours: clampChargeHours(curDurH + delta) });
          return;
        }
        this._triggerAction(actId, actionEl);
        return;
      }

      if (this._isTimeInput(target)) {
        if (typeof target.showPicker === "function") {
          try { target.showPicker(); } catch (e) { /* ignore */ }
        }
        return;
      }

      if (target.closest("input, select, button")) return;

      var entEl = target.closest("[data-e]");
      if (entEl) {
        this._moreInfo(entEl.getAttribute("data-e"));
        return;
      }

      var devEl = target.closest("[data-device]");
      if (devEl && devEl.getAttribute("data-device")) {
        this._navigate("/config/devices/device/" + devEl.getAttribute("data-device"));
      }
    }

    _handleKeyDown(ev) {
      var target = ev.target;
      if (!target || !target.closest) return;
      if (this._isTimeInput(target)) {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          if (typeof target.showPicker === "function") {
            try { target.showPicker(); } catch (e) { /* ignore */ }
          }
          return;
        }
        if (ev.key !== "Tab" && ev.key !== "Escape" && !ev.ctrlKey && !ev.metaKey) {
          ev.preventDefault();
        }
        return;
      }
      var schedTabKeyEl = target.closest("[data-schedule-tab]");
      if (schedTabKeyEl && (ev.key === "ArrowLeft" || ev.key === "ArrowRight" || ev.key === "Home" || ev.key === "End")) {
        var tablistEl = schedTabKeyEl.closest('[role="tablist"]');
        var tabBtns = tablistEl ? tablistEl.querySelectorAll("[data-schedule-tab]") : [];
        if (tabBtns.length > 1) {
          var curIdx = -1;
          for (var kti = 0; kti < tabBtns.length; kti += 1) {
            if (tabBtns[kti] === schedTabKeyEl) {
              curIdx = kti;
              break;
            }
          }
          if (curIdx >= 0) {
            ev.preventDefault();
            var nxtIdx = curIdx;
            if (ev.key === "ArrowRight") nxtIdx = (curIdx + 1) % tabBtns.length;
            else if (ev.key === "ArrowLeft") nxtIdx = (curIdx - 1 + tabBtns.length) % tabBtns.length;
            else if (ev.key === "Home") nxtIdx = 0;
            else if (ev.key === "End") nxtIdx = tabBtns.length - 1;
            var nxtBtn = tabBtns[nxtIdx];
            var nxtTab = nxtBtn.getAttribute("data-schedule-tab");
            if (nxtTab === "charge" || nxtTab === "departure" || nxtTab === "quick") {
              this._scheduleTab = nxtTab;
              this._syncScheduleTabUi(this.shadowRoot);
            }
            if (typeof nxtBtn.focus === "function") nxtBtn.focus();
            return;
          }
        }
      }
      if (ev.key !== "Enter" && ev.key !== " ") return;
      if (target.tagName === "BUTTON" || target.tagName === "INPUT" || target.tagName === "SELECT") return;
      var barEl = target.closest("[data-bar-idx]");
      if (barEl) {
        ev.preventDefault();
        this._handleChartInteraction(barEl);
        return;
      }
      var actionKeyEl = target.closest("[data-action-id]");
      if (actionKeyEl) {
        if (actionKeyEl.disabled || (actionKeyEl.hasAttribute && actionKeyEl.hasAttribute("disabled"))) return;
        ev.preventDefault();
        this._triggerAction(actionKeyEl.getAttribute("data-action-id"), actionKeyEl);
        return;
      }
      var actionable = target.closest("[data-e], [data-device]");
      if (!actionable) return;
      ev.preventDefault();
      if (actionable.hasAttribute("data-e")) {
        this._moreInfo(actionable.getAttribute("data-e"));
      } else if (actionable.getAttribute("data-device")) {
        this._navigate("/config/devices/device/" + actionable.getAttribute("data-device"));
      }
    }

    _handleInput(ev) {
      var target = ev && ev.target;
      if (!target || !target.getAttribute) return;
      var maintField = target.getAttribute("data-maint-input");
      if (maintField) {
        this._handleMaintFieldEdit(maintField, target);
        return;
      }
      var entId = target.getAttribute("data-entity-input");
      if (!entId || !this._hass) return;
      if (this._chargeEntities && entId === this._chargeEntities.chgStartTimeId) {
        if (this._pendingKeys.has("apply_charging_schedule")) return;
        var rawVal = String(target.value || "").trim().slice(0, 5);
        var mins = hhmmToMinutes(rawVal);
        if (mins !== null) {
          this._updateChargeDraft({ startTime: minutesToHhmm(mins) });
        }
      }
    }

    _handleChange(ev) {
      var target = ev.target;
      if (!target || !target.getAttribute) return;
      var maintField = target.getAttribute("data-maint-input");
      if (maintField) {
        this._handleMaintFieldEdit(maintField, target);
        return;
      }
      var entId = target.getAttribute("data-entity-input");
      if (!entId || !this._hass) return;
      var domain = entId.slice(0, entId.indexOf("."));
      var rawVal = String(target.value || "").trim();
      if (!rawVal) return;

      if (domain === "time") {
        if (this._chargeEntities && entId === this._chargeEntities.chgStartTimeId) {
          if (this._pendingKeys.has("apply_charging_schedule")) return;
          var mins = hhmmToMinutes(rawVal.slice(0, 5));
          if (mins !== null) {
            this._updateChargeDraft({ startTime: minutesToHhmm(mins) });
          }
          return;
        }
        var formatted = rawVal.length === 5 ? rawVal + ":00" : rawVal;
        this._callService("time", "set_value", { entity_id: entId, time: formatted }, "input:" + entId);
      } else if (domain === "select") {
        this._callService("select", "select_option", { entity_id: entId, option: rawVal }, "input:" + entId);
      } else if (domain === "number") {
        var numVal = Number(rawVal.replace(",", "."));
        if (!Number.isFinite(numVal)) return;
        var entSt = (this._hass.states && this._hass.states[entId]) || null;
        var nAttrs = (entSt && entSt.attributes) || {};
        var minV = (typeof nAttrs.min === "number" && Number.isFinite(nAttrs.min)) ? nAttrs.min : parseFloat(target.getAttribute("min"));
        var maxV = (typeof nAttrs.max === "number" && Number.isFinite(nAttrs.max)) ? nAttrs.max : parseFloat(target.getAttribute("max"));
        var stepV = (typeof nAttrs.step === "number" && Number.isFinite(nAttrs.step) && nAttrs.step > 0) ? nAttrs.step : parseFloat(target.getAttribute("step"));
        if (Number.isFinite(minV) && numVal < minV) numVal = minV;
        if (Number.isFinite(maxV) && numVal > maxV) numVal = maxV;
        if (Number.isFinite(stepV) && stepV > 0) {
          var baseV = Number.isFinite(minV) ? minV : 0;
          var snapped = baseV + Math.round((numVal - baseV) / stepV) * stepV;
          if (Number.isFinite(minV) && snapped < minV) snapped = minV;
          if (Number.isFinite(maxV) && snapped > maxV) snapped = maxV;
          numVal = Math.round(snapped * 1000) / 1000;
        }
        target.value = String(numVal);
        this._callService("number", "set_value", { entity_id: entId, value: numVal }, "input:" + entId);
      }
    }

    _buildChargingPlanSnapshot() {
      var base = this._chargeBaseline
        ? cloneChargeDraft(this._chargeBaseline)
        : { mode: "off", startTime: "23:00", durationHours: 6, days: [1, 2, 3, 4, 5, 6, 7] };
      var draft = this._chargeDraft ? cloneChargeDraft(this._chargeDraft) : cloneChargeDraft(base);
      var ents = this._chargeEntities || {};
      return {
        draft: draft,
        baseline: base,
        cwmId: ents.chargeWindowModeId || null,
        applyBtnId: ents.applySchedBtnId || null,
      };
    }

    _buildApplyChargingConfirmSpec(spec, t) {
      var self = this;
      var plan = this._buildChargingPlanSnapshot();
      var draft = plan.draft;
      var meta = this._chargeStatusMeta || {};
      var winStr = "";
      if (draft.mode === "fixed") {
        var sMin = hhmmToMinutes(draft.startTime);
        if (sMin !== null) {
          var eMin = (sMin + clampChargeHours(draft.durationHours) * 60) % 1440;
          winStr = minutesToHhmm(sMin) + " → " + minutesToHhmm(eMin);
        }
      } else if (draft.mode === "smart_departure") {
        if (meta.smartPreviewAction === "enable" && meta.smartPreviewStart && meta.smartPreviewEnd) {
          winStr = meta.smartPreviewStart + " → " + meta.smartPreviewEnd;
        } else if (!meta.smartPreviewAction && meta.effectiveAction === "enable" && meta.swStartTime && meta.swEndTime) {
          winStr = meta.swStartTime + " → " + meta.swEndTime;
        }
      }
      var confirmLabel = draft.mode === "off" ? t.disableSchedule : t.applySchedule;
      var dialogHint = t.confirmModalHint;
      if (draft.mode === "off") {
        dialogHint = meta.isPlugged ? t.confirmDisableOffPluggedBody : t.confirmDisableOffBody;
      } else if (winStr) {
        dialogHint = meta.chargingNow
          ? t.confirmApplyChargingPauseBody.replace("{win}", winStr)
          : t.confirmApplyWindowBody.replace("{win}", winStr);
      }
      return Object.assign({}, spec, {
        confirmKey: "apply_charging_schedule",
        confirmLabel: confirmLabel,
        dialogHint: dialogHint,
        execute: function () {
          self._executeApplyChargingSchedule(plan);
        },
      });
    }

    _openConfirmDialog(spec, confirmKey, actionEl) {
      var lang = getLang(this._hass);
      var t = getTexts(lang);
      var effectiveSpec = confirmKey === "apply_charging_schedule"
        ? this._buildApplyChargingConfirmSpec(spec, t)
        : Object.assign({}, spec, { confirmKey: confirmKey });
      this._dialogCtrl.open(effectiveSpec, t, actionEl);
    }

    _confirmPendingDialogAction() {
      var self = this;
      this._dialogCtrl.confirm(function (pending) {
        if (pending && self._hass) {
          self._callService(pending.domain, pending.service, pending.data, pending.pendingKey);
        }
      });
    }

    _triggerAction(actionId, actionEl) {
      if (actionEl && (actionEl.disabled || (actionEl.hasAttribute && actionEl.hasAttribute("disabled")))) return;
      if (actionId === "open_stats") {
        this._openStatsDialog();
        return;
      }
      if (actionId === "open_maintenance") {
        this._openMaintDialog();
        return;
      }
      if (actionId === "maint_recall_toggle") {
        var mt = this._maintTargets;
        if (mt && mt.recallCheckId) {
          this._callMaintService(
            "switch",
            mt.recallCheckOn ? "turn_off" : "turn_on",
            { entity_id: mt.recallCheckId },
            "maint_recall_toggle"
          );
        }
        return;
      }
      if (actionId === "maint_check_recalls") {
        var mtChk = this._maintTargets;
        if (mtChk && mtChk.checkRecallsId) {
          this._callMaintService("button", "press", { entity_id: mtChk.checkRecallsId }, "maint_check_recalls");
        }
        return;
      }
      if (actionId === "maint_record_service") {
        this._openMaintRecordServiceDialog(actionEl);
        return;
      }
      if (actionId === "maint_save_settings") {
        this._saveMaintSettings();
        return;
      }
      var lookupKey = actionId;
      if (actionEl && actionEl.hasAttribute && actionEl.hasAttribute("data-value")) {
        lookupKey = actionId + "_" + actionEl.getAttribute("data-value");
      }
      var spec = this._latestActions && (this._latestActions[lookupKey] || this._latestActions[actionId]);
      if (!spec || !this._hass) return;

      var confirmKey = spec.confirmKey || actionId;
      if (spec.needsConfirm) {
        this._openConfirmDialog(spec, confirmKey, actionEl);
        return;
      }

      this._callService(spec.domain, spec.service, spec.data, confirmKey);
    }

    _captureCommandStartSnapshot(pendingKey) {
      var startItems = this._collect(this._hass);
      var startCmdEnt = this._findDomain(startItems, "sensor", "command_result");
      var cmdEntityId = startCmdEnt ? startCmdEnt.id : "sensor.lepas_command_result";
      var startCur = (this._hass.states && this._hass.states[cmdEntityId]) || (startCmdEnt && startCmdEnt.s) || null;
      var startChanged = startCur ? (startCur.last_changed || startCur.last_updated || null) : null;
      var startStateVal = startCur ? startCur.state : null;
      var cooldownType = Object.prototype.hasOwnProperty.call(COOLDOWN_KEYS, pendingKey)
        ? COOLDOWN_KEYS[pendingKey]
        : null;
      var wasSynced = false;
      if (cooldownType === "charge") {
        var startSchedWin = this._findDomain(startItems, "sensor", "scheduled_charging_window");
        wasSynced = Boolean(
          startSchedWin && startSchedWin.s && !this._dead(startSchedWin.s) &&
          startSchedWin.s.attributes && startSchedWin.s.attributes.synced_with_car === true
        );
      } else if (cooldownType === "departure") {
        var startSchedDep = this._findDomain(startItems, "sensor", "scheduled_departure", "partenza_programmata");
        wasSynced = Boolean(
          startSchedDep && startSchedDep.s && !this._dead(startSchedDep.s) &&
          startSchedDep.s.attributes && startSchedDep.s.attributes.synced_with_ha === true &&
          !startSchedDep.s.attributes.has_pending_changes
        );
      }
      if (cooldownType) {
        delete this._cooldowns[pendingKey];
      }
      return {
        cmdEntityId: cmdEntityId,
        startChanged: startChanged,
        startStateVal: startStateVal,
        cooldownType: cooldownType,
        wasSynced: wasSynced,
      };
    }

    _finishCommandSuccess(snap, pendingKey, lang) {
      this._pendingKeys.delete(pendingKey);
      var endLang = this._hass ? getLang(this._hass) : lang;
      var endCmdEnt = this._hass ? this._findDomain(this._collect(this._hass), "sensor", "command_result") : null;
      var resolvedId = endCmdEnt ? endCmdEnt.id : snap.cmdEntityId;
      var curState = (this._hass && this._hass.states && this._hass.states[resolvedId]) || (endCmdEnt && endCmdEnt.s) || null;
      var curChanged = curState ? (curState.last_changed || curState.last_updated || null) : null;
      var curStateVal = curState ? curState.state : null;
      var curOutcome = (curState && (curChanged !== snap.startChanged || curStateVal !== snap.startStateVal))
        ? formatCommandOutcome(curState, null, endLang, Date.now())
        : null;
      if (curOutcome && curOutcome.ok === false) {
        // Avoid overwriting a newer MQTT failure that arrived while callService was in flight.
        this._lastCmdFeedback = null;
        if (snap.cooldownType) {
          delete this._cooldowns[pendingKey];
          this._armCooldownTimer();
        }
      } else {
        this._lastCmdFeedback = { ok: true, ts: Date.now() };
        if (snap.cooldownType) {
          this._cooldowns[pendingKey] = {
            until: Date.now() + COOLDOWN_MS,
            baseCmdChanged: curChanged,
            baseCmdState: curStateVal,
            syncType: snap.cooldownType,
            wasSynced: snap.wasSynced,
          };
          this._armCooldownTimer();
        }
      }
      if (this._hass) this._render(this._hass);
    }

    _finishCommandError(err, pendingKey, cooldownType, t, onFail) {
      this._pendingKeys.delete(pendingKey);
      if (cooldownType) {
        delete this._cooldowns[pendingKey];
        this._armCooldownTimer();
      }
      this._errorMsg = (err && err.message) ? String(err.message) : t.commandFailed;
      this._lastCmdFeedback = { ok: false, ts: Date.now() };
      if (typeof onFail === "function") onFail(err);
      if (this._hass) this._render(this._hass);
    }

    _callService(domain, service, data, pendingKey, onFail) {
      if (!this._hass || typeof this._hass.callService !== "function") return;
      var self = this;
      var lang = getLang(this._hass);
      var t = getTexts(lang);
      var snap = this._captureCommandStartSnapshot(pendingKey);
      this._errorMsg = null;
      this._pendingKeys.add(pendingKey);
      this._render(this._hass);

      try {
        Promise.resolve(this._hass.callService(domain, service, data)).then(
          function () { self._finishCommandSuccess(snap, pendingKey, lang); },
          function (err) { self._finishCommandError(err, pendingKey, snap.cooldownType, t, onFail); }
        );
      } catch (syncErr) {
        this._finishCommandError(syncErr, pendingKey, snap.cooldownType, t, onFail);
      }
    }

    _updateChargeDraft(patch) {
      if (!this._hass) return;
      var base = this._chargeBaseline
        ? cloneChargeDraft(this._chargeBaseline)
        : { mode: "off", startTime: "23:00", durationHours: 6, days: [1, 2, 3, 4, 5, 6, 7] };
      var cur = this._chargeDraft ? cloneChargeDraft(this._chargeDraft) : cloneChargeDraft(base);
      if (patch && typeof patch.mode === "string") cur.mode = patch.mode;
      if (patch && typeof patch.startTime === "string") cur.startTime = patch.startTime;
      if (patch && typeof patch.durationHours === "number" && Number.isFinite(patch.durationHours)) {
        cur.durationHours = clampChargeHours(patch.durationHours);
      }
      if (patch && Array.isArray(patch.days) && patch.days.length) {
        var normD = normalizeDaysList(patch.days);
        if (normD) cur.days = normD;
      }
      this._chargeDraft = cur;
      this._chargeDraftDirty = !areChargeDraftsEqual(cur, base);
      this._errorMsg = null;
      this._render(this._hass);
    }

    async _executeApplyChargingSchedule(planSnapshot) {
      if (!this._hass || typeof this._hass.callService !== "function") return;
      var pendingKey = "apply_charging_schedule";
      var lang = getLang(this._hass);
      var t = getTexts(lang);
      var plan = planSnapshot || this._buildChargingPlanSnapshot();
      var draft = plan.draft;
      var base = plan.baseline;
      var cwmId = plan.cwmId;
      var applyBtnId = plan.applyBtnId;
      var entryId = this._currentEntryId;
      var snap = this._captureCommandStartSnapshot(pendingKey);
      var needMode = Boolean(cwmId && draft.mode && draft.mode !== base.mode);
      var daysChanged = (draft.days || []).join(",") !== (base.days || []).join(",");
      var needSchedule = Boolean(
        draft.mode === "fixed" &&
        (draft.startTime !== base.startTime ||
          clampChargeHours(draft.durationHours) !== clampChargeHours(base.durationHours) ||
          daysChanged)
      );

      this._errorMsg = null;
      this._pendingKeys.add(pendingKey);
      this._render(this._hass);

      try {
        if (needMode) {
          await this._hass.callService("select", "select_option", {
            entity_id: cwmId,
            option: draft.mode,
          });
        }
        if (needSchedule) {
          var schedPayload = {
            start_time: draft.startTime,
            duration_hours: clampChargeHours(draft.durationHours),
            days: draft.days.slice(),
            apply: false,
          };
          if (entryId) {
            schedPayload.entry_id = entryId;
          }
          await this._hass.callService("lepas", "set_charging_schedule", schedPayload);
        }
        if (applyBtnId) {
          await this._hass.callService("button", "press", { entity_id: applyBtnId });
        }
        this._chargeDraft = null;
        this._chargeDraftDirty = false;
        this._finishCommandSuccess(snap, pendingKey, lang);
      } catch (err) {
        this._finishCommandError(err, pendingKey, snap.cooldownType, t, null);
      }
    }

    _handleClimateExtraToggle(extraKey, scope) {
      if (!this._hass || !Object.prototype.hasOwnProperty.call(CLIMATE_EXTRA_META, extraKey)) return;
      if (!Array.isArray(this._allowedClimateExtras) || this._allowedClimateExtras.indexOf(extraKey) < 0) return;
      var normScope = scope === "quick" ? "quick" : "weekly";
      var pendingKey = "climate_extra:" + normScope + ":" + extraKey;
      if (this._pendingKeys.has(pendingKey)) return;

      var isQuick = normScope === "quick";
      var curExtras = isQuick ? (this._currentQuickClimateExtras || []) : (this._currentClimateExtras || []);
      var nextExtras = computeToggleClimateExtras(curExtras, extraKey);
      var baseSig = isQuick ? (this._currentQuickClimateExtrasBaseSig || "") : (this._currentClimateExtrasBaseSig || "");
      var self = this;
      var lang = getLang(this._hass);
      var t = getTexts(lang);

      // Sequence token prevents stale async failures from clearing newer selections.
      var reqSeq;
      if (isQuick) {
        this._quickClimateExtrasReqSeq = (this._quickClimateExtrasReqSeq || 0) + 1;
        reqSeq = this._quickClimateExtrasReqSeq;
        this._optimisticQuickClimateExtras = { extras: nextExtras.slice(), baseSig: baseSig, ts: Date.now() };
      } else {
        this._climateExtrasReqSeq = (this._climateExtrasReqSeq || 0) + 1;
        reqSeq = this._climateExtrasReqSeq;
        this._optimisticClimateExtras = { extras: nextExtras.slice(), baseSig: baseSig, ts: Date.now() };
      }

      this._errorMsg = null;
      this._armOptimisticTimer();
      this._pendingKeys.add(pendingKey);
      this._render(this._hass);

      var svcData = { extras: nextExtras.slice() };
      if (this._currentEntryId) svcData.entry_id = this._currentEntryId;
      if (isQuick) svcData.scope = "quick";

      var onFail = function (err) {
        self._pendingKeys.delete(pendingKey);
        var curSeq = isQuick ? self._quickClimateExtrasReqSeq : self._climateExtrasReqSeq;
        if (reqSeq === curSeq) {
          if (isQuick) {
            self._optimisticQuickClimateExtras = null;
          } else {
            self._optimisticClimateExtras = null;
          }
          self._armOptimisticTimer();
          self._errorMsg = (err && err.message) ? String(err.message) : t.commandFailed;
        }
        if (self._hass) self._render(self._hass);
      };

      try {
        Promise.resolve(this._hass.callService("lepas", "set_departure_climate_extras", svcData)).then(
          function () {
            self._pendingKeys.delete(pendingKey);
            if (self._hass) self._render(self._hass);
          },
          onFail
        );
      } catch (syncErr) {
        onFail(syncErr);
      }
    }

    set hass(hass) {
      this._hass = hass;
      this._ensureShellListeners();
      try {
        this._render(hass);
      } catch (e) {
        if (this.shadowRoot) {
          this.shadowRoot.innerHTML =
            "<style>" + buildStyles() + "</style>" +
            `<ha-card><div class="error-banner" role="alert">Lepas card error: ${this._h(e && e.message ? e.message : e)}</div></ha-card>`;
          this._lastStructKey = "";
          this._lastWarnSig = "";
        }
      }
    }

    _isOn(ent) {
      return Boolean(ent && ent.s && ent.s.state === "on");
    }

    _findScrollParent() {
      var node = this;
      while (node) {
        if (node.nodeType === 1 && node !== this && node.scrollHeight > node.clientHeight + 1) {
          var style = typeof getComputedStyle === "function" ? getComputedStyle(node) : null;
          var ovY = style
            ? style.overflowY
            : (node.style && node.style.getPropertyValue ? node.style.getPropertyValue("overflow-y") : "");
          if (ovY === "auto" || ovY === "scroll" || ovY === "overlay" || (!style && !ovY)) {
            return node;
          }
        }
        if (node.parentNode) {
          node = node.parentNode;
        } else {
          var root = node.getRootNode ? node.getRootNode() : null;
          node = (root && root.host) ? root.host : (node.host || null);
        }
      }
      if (typeof document !== "undefined" && document.scrollingElement) {
        return document.scrollingElement;
      }
      return null;
    }

    _captureScroll() {
      var scroller = this._findScrollParent();
      return scroller ? { el: scroller, top: scroller.scrollTop } : null;
    }

    _restoreScroll(snap) {
      if (snap && snap.el && snap.el.scrollTop !== snap.top) {
        snap.el.scrollTop = snap.top;
      }
    }

    _render(hass) {
      var scrollSnap = this._captureScroll();
      try {
        this._renderInner(hass);
      } finally {
        this._restoreScroll(scrollSnap);
      }
    }

    _renderInner(hass) {
      if (!this.shadowRoot) return;
      var cfg = this.config;
      var lang = getLang(hass);
      var t = getTexts(lang);
      var items = this._collect(hass);
      var self = this;

      var nameHolder = items.find(function (r) { return r.s && r.s.attributes && r.s.attributes.friendly_name; });
      var nameSrc = nameHolder ? nameHolder.s.attributes.friendly_name : null;
      var device = nameSrc ? nameSrc.split(" ").slice(0, 2).join(" ") : "Lepas";
      var deviceRe = new RegExp("^" + this._esc(device) + "\\s*", "i");
      var title = cfg.title || device;
      var deviceId = this._deviceId(hass, items);

      // Core entities (domain-disambiguated)
      var conn = this._findDomain(items, "binary_sensor", "connection");
      var atHome = this._findDomain(items, "binary_sensor", "at_home");
      var awake = this._findDomain(items, "binary_sensor", "car_awake");
      var hvActive = this._findDomain(items, "binary_sensor", "high_voltage_active", "rt_alta_tensione");
      var bat = this._findDomain(items, "sensor", "battery") || items.find(function (r) {
        return r.domain === "sensor" && r.s && r.s.attributes &&
          r.s.attributes.device_class === "battery" && r.s.attributes.unit_of_measurement === "%";
      });
      var evRange = this._findDomain(items, "sensor", "electric_range");
      var wltpRange = this._findDomain(items, "sensor", "wltp_range");
      var totalRange = this._findDomain(items, "sensor", "total_range");
      var fuelRange = this._findDomain(items, "sensor", "fuel_range", "petrol_range_miles", "fuel_remaining");
      var chgPower = this._findDomain(items, "sensor", "charging_power");
      var chgStatus = this._findDomain(items, "sensor", "charging_status");
      var remTime = this._findDomain(items, "sensor", "remaining_charge_time");
      var chgSwitch = this._findDomain(items, "switch", "charging");
      var plug = this._findDomain(items, "binary_sensor", "charging_cable");
      var odo = this._findDomain(items, "sensor", "odometer");
      var lock = this._findDomain(items, "lock", "lock");
      var climate = this._findDomain(items, "climate", "climate");
      var trunk = this._findDomain(items, "cover", "trunk");
      var windowsCov = this._findDomain(items, "cover", "windows");
      var sunroofCov = this._findDomain(items, "cover", "sunroof");
      var cmdResult = this._findDomain(items, "sensor", "command_result");
      var carUpdated = this._findDomain(items, "sensor", "car_data_updated", "last_seen");
      var flashBtn = this._findDomain(items, "button", "find_car_flash_lights");
      var wakeBtn = this._findDomain(items, "button", "wake_car");
      var refreshLocBtn = this._findDomain(items, "button", "refresh_location");
      var refreshFullBtn = this._findDomain(items, "button", "refresh_full_status");
      var autoUpdatesSw = this._findDomain(items, "switch", "automatic_updates");
      var locateBtn = this._findDomain(items, "button", "locate_car_gps");
      var tracker = this._findDomain(items, "device_tracker", "location");

      // Climate entities
      var cliDur = this._findDomain(items, "number", "climate_duration");
      var depCliDur = this._findDomain(items, "number", "departure_preclimate_duration");
      var quickDepCliDur = this._findDomain(items, "number", "quick_departure_preclimate_duration");
      var setTempL = this._findDomain(items, "sensor", "set_temperature_left");
      var setTempR = this._findDomain(items, "sensor", "set_temperature_right");
      var airPurif = this._findDomain(items, "binary_sensor", "air_purification");
      var coolSwitch = this._findDomain(items, "switch", "cool_everything") || this._findDomain(items, "button", "cool_everything");
      var heatSwitch = this._findDomain(items, "switch", "heat_everything") || this._findDomain(items, "button", "heat_everything");
      var defrostEntities = [
        { key: "windshield_defrost", ent: this._findDomain(items, "switch", "windshield_defrost"), label: t.windshieldDefrost },
        { key: "windshield_defog", ent: this._findDomain(items, "switch", "windshield_defog"), label: t.windshieldDefog },
        { key: "rear_window_heating", ent: this._findDomain(items, "switch", "rear_window_heating"), label: t.rearDefrost },
        { key: "steering_wheel_heating", ent: this._findDomain(items, "switch", "steering_wheel_heating"), label: t.steeringHeat },
      ].filter(function (d) { return Boolean(d.ent); });

      var seatDefs = [
        { slug: "driver", label: t.driver, heat: this._findDomain(items, "switch", "driver_seat_heating"), vent: this._findDomain(items, "switch", "driver_seat_ventilation") },
        { slug: "passenger", label: t.passenger, heat: this._findDomain(items, "switch", "passenger_seat_heating"), vent: this._findDomain(items, "switch", "passenger_seat_ventilation") },
        { slug: "rear_left", label: t.rearLeft, heat: this._findDomain(items, "switch", "rear_left_seat_heating"), vent: this._findDomain(items, "switch", "rear_left_seat_ventilation") },
        { slug: "rear_right", label: t.rearRight, heat: this._findDomain(items, "switch", "rear_right_seat_heating"), vent: this._findDomain(items, "switch", "rear_right_seat_ventilation") },
      ].filter(function (s) { return Boolean(s.heat || s.vent); });
      var rearCenterHeat = this._findDomain(items, "sensor", "rear_center_seat_heating");
      var rearCenterVent = this._findDomain(items, "sensor", "rear_center_seat_ventilation");

      // Charging & departure entities
      var hvVolt = this._findDomain(items, "sensor", "hv_battery_voltage");
      var hvCurr = this._findDomain(items, "sensor", "hv_battery_current");
      var fastPort = this._findDomain(items, "sensor", "fast_charging_port");
      var schedSwitch = this._findDomain(items, "switch", "scheduled_charging");
      var schedWindow = this._findDomain(items, "sensor", "scheduled_charging_window");
      var chargeWindowMode = this._findDomain(items, "select", "charge_window_mode");
      var homePowerAuto = this._findDomain(items, "switch", "home_charge_power_auto");
      var homePower = this._findDomain(items, "number", "home_charge_power");
      var chgStartTime = this._findDomain(items, "time", "charge_start_time");
      var chgDur = this._findDomain(items, "number", "charge_duration");
      var chgDays = this._findDomain(items, "select", "charge_days");
      var applySchedBtn = this._findDomain(items, "button", "apply_charging_schedule");

      var nextDep = this._findDomain(items, "sensor", "next_departure");
      var schedDep = this._findDomain(items, "sensor", "scheduled_departure", "partenza_programmata");
      var quickDep = this._findDomain(items, "switch", "quick_departure");
      var quickDepTime = this._findDomain(items, "time", "quick_departure_time");
      var syncCharge = this._findDomain(items, "switch", "sync_charge_to_departure");
      var depCliMode = this._findDomain(items, "select", "departure_climate_mode");
      var applyDepBtn = this._findDomain(items, "button", "apply_departure_schedule");
      var batteryHeat = this._findDomain(items, "switch", "battery_pack_heat");
      var batteryHeatTime = this._findDomain(items, "time", "battery_pack_heat_time");
      var syncBatteryHeat = this._findDomain(items, "switch", "sync_battery_heat_to_departure");
      var rawAllowedExtras = (nextDep && nextDep.s && nextDep.s.attributes)
        ? nextDep.s.attributes.allowed_climate_extras
        : null;
      var allowedClimateExtras = filterAllowedClimateExtras(rawAllowedExtras);
      this._allowedClimateExtras = allowedClimateExtras.slice();
      this._currentEntryId = this._entryId(hass, items, nextDep);
      var weekDays = DAY_SLUGS.map(function (slug, idx) {
        return {
          slug: slug,
          letter: t.weekdays[idx],
          name: t.dayNames[slug],
          sw: self._findDomain(items, "switch", "departure_" + slug + "_enabled"),
          tm: self._findDomain(items, "time", "departure_" + slug + "_time"),
        };
      });

      // Security & blueprint entities
      var doorFL = this._findDomain(items, "binary_sensor", "front_left_door");
      var doorFR = this._findDomain(items, "binary_sensor", "front_right_door");
      var doorRL = this._findDomain(items, "binary_sensor", "rear_left_door");
      var doorRR = this._findDomain(items, "binary_sensor", "rear_right_door");
      var hood = this._findDomain(items, "binary_sensor", "hood");
      var tailMoving = this._findDomain(items, "binary_sensor", "tailgate_moving");
      var winFL = this._findDomain(items, "binary_sensor", "front_left_window");
      var winFR = this._findDomain(items, "binary_sensor", "front_right_window");
      var winRL = this._findDomain(items, "binary_sensor", "rear_left_window");
      var winRR = this._findDomain(items, "binary_sensor", "rear_right_window");
      var sunroofMove = this._findDomain(items, "sensor", "sunroof_movement_state");
      var sunroofBlind = this._findDomain(items, "binary_sensor", "sunroof_blind");
      var ventWinBtn = this._findDomain(items, "button", "vent_windows");
      var ventSunBtn = this._findDomain(items, "button", "vent_sunroof");
      var alarmSw = this._findDomain(items, "switch", "alarm");
      var remoteStartBtn = this._findDomain(items, "button", "remote_start");

      var tpmsCorners = [
        { pos: "front_left", label: "FL", p: this._findDomain(items, "sensor", "tire_pressure_front_left"), temp: this._findDomain(items, "sensor", "tire_temperature_front_left"), w: this._findDomain(items, "binary_sensor", "tire_warning_front_left") },
        { pos: "front_right", label: "FR", p: this._findDomain(items, "sensor", "tire_pressure_front_right"), temp: this._findDomain(items, "sensor", "tire_temperature_front_right"), w: this._findDomain(items, "binary_sensor", "tire_warning_front_right") },
        { pos: "rear_left", label: "RL", p: this._findDomain(items, "sensor", "tire_pressure_rear_left"), temp: this._findDomain(items, "sensor", "tire_temperature_rear_left"), w: this._findDomain(items, "binary_sensor", "tire_warning_rear_left") },
        { pos: "rear_right", label: "RR", p: this._findDomain(items, "sensor", "tire_pressure_rear_right"), temp: this._findDomain(items, "sensor", "tire_temperature_rear_right"), w: this._findDomain(items, "binary_sensor", "tire_warning_rear_right") },
      ];

      // Statistics entities (charging history + EV/hybrid averages)
      var chgToday = this._findDomain(items, "sensor", "charging_energy_today");
      var chgMonth = this._findDomain(items, "sensor", "charging_energy_month");
      var chgYear = this._findDomain(items, "sensor", "charging_energy_year");
      var chgFromStart = this._findDomain(items, "sensor", "charging_energy_from_start");
      var resetChargingBtn = this._findDomain(items, "button", "reset_charging_from_start");

      var avgEnergy50 = this._findDomain(items, "sensor", "average_energy_consumption");
      var evCons100 = this._findDomain(items, "sensor", "ev_consumption_100km");
      var evCons1000 = this._findDomain(items, "sensor", "ev_consumption_1000km");
      var evConsStart = this._findDomain(items, "sensor", "ev_consumption_from_start");
      var avgFuel50 = this._findDomain(items, "sensor", "average_fuel_consumption");
      var hybCons100 = this._findDomain(items, "sensor", "hybrid_consumption_100km");
      var hybCons1000 = this._findDomain(items, "sensor", "hybrid_consumption_1000km");
      var hybConsStart = this._findDomain(items, "sensor", "hybrid_consumption_from_start");
      var resetConsBtn = this._findDomain(items, "button", "reset_consumption_from_start");

      var hasChargingStats = Boolean(chgToday || chgMonth || chgYear || chgFromStart);
      var hasEvCons = Boolean(avgEnergy50 || evCons100 || evCons1000 || evConsStart);
      var hasHybridCons = Boolean(avgFuel50 || hybCons100 || hybCons1000 || hybConsStart);
      var hasAnyCons = hasEvCons || hasHybridCons;
      this._latestResetTargets = {
        charging: resetChargingBtn,
        consumption: resetConsBtn,
      };

      // Maintenance & VIN recall entities (multi-vehicle via _findDomain)
      var recallsPending = this._findDomain(items, "binary_sensor", "recalls_pending");
      var recallsCount = this._findDomain(items, "sensor", "recalls_count");
      var recallCheckSw = this._findDomain(items, "switch", "recall_check");
      var checkRecallsBtn = this._findDomain(items, "button", "check_recalls");
      var serviceDue = this._findDomain(items, "binary_sensor", "service_due");
      var serviceRemKm = this._findDomain(items, "sensor", "service_remaining_km");
      var serviceRemDays = this._findDomain(items, "sensor", "service_remaining_days");
      var recordServiceBtn = this._findDomain(items, "button", "record_service");

      var maintVm = resolveMaintenanceViewModel(
        {
          recallsPending: recallsPending,
          recallsCount: recallsCount,
          recallCheckSw: recallCheckSw,
          checkRecallsBtn: checkRecallsBtn,
          serviceDue: serviceDue,
          serviceRemKm: serviceRemKm,
          serviceRemDays: serviceRemDays,
          recordServiceBtn: recordServiceBtn,
          odo: odo,
        },
        this._isOn.bind(this),
        this._num.bind(this),
        this._dead.bind(this)
      );
      this._maintTargets = {
        recallCheckId: recallCheckSw ? recallCheckSw.id : null,
        recallCheckOn: Boolean(recallCheckSw && this._isOn(recallCheckSw)),
        checkRecallsId: checkRecallsBtn ? checkRecallsBtn.id : null,
        recordServiceBtnId: recordServiceBtn ? recordServiceBtn.id : null,
        odoValid: maintVm.odoValid,
        odoDisplay: maintVm.odoValid && odo ? this._disp(odo.s) : null,
        updateEntityId: (serviceRemKm && serviceRemKm.id) ||
          (serviceRemDays && serviceRemDays.id) ||
          (serviceDue && serviceDue.id) ||
          (recordServiceBtn && recordServiceBtn.id) ||
          (odo && odo.id) ||
          null,
      };

      // Warnings
      var warns = [];
      if (maintVm.recallPendingOn) {
        var rCnt = (maintVm.recallCount !== null && maintVm.recallCount > 0) ? maintVm.recallCount : 1;
        warns.push({
          key: "recall:" + (recallsPending ? recallsPending.id : "recalls"),
          actionId: "open_maintenance",
          text: formatRecallCountText(t, maintVm.recallKind, rCnt),
          amber: maintVm.recallSeverity !== "alert",
        });
      }
      if (maintVm.serviceDueOn) {
        var svcWarnText = t.maintWarnServiceDueSoon;
        var svcWarnAmber = true;
        if (maintVm.serviceStatus === "overdue") {
          svcWarnText = t.maintWarnServiceOverdue;
          svcWarnAmber = false;
        } else if (maintVm.dueReason === "date" && maintVm.daysRemaining !== null) {
          svcWarnText = t.maintWarnServiceDays.replace("{days}", String(Math.max(0, Math.round(maintVm.daysRemaining))));
        } else if (maintVm.kmRemaining !== null && (maintVm.dueReason === "km" || maintVm.dueReason === "both" || maintVm.daysRemaining === null)) {
          svcWarnText = t.maintWarnServiceKm.replace("{km}", String(Math.max(0, Math.round(maintVm.kmRemaining))));
        } else if (maintVm.daysRemaining !== null) {
          svcWarnText = t.maintWarnServiceDays.replace("{days}", String(Math.max(0, Math.round(maintVm.daysRemaining))));
        }
        warns.push({
          key: "service:" + (serviceDue ? serviceDue.id : "service"),
          actionId: "open_maintenance",
          text: svcWarnText,
          amber: svcWarnAmber,
        });
      }
      items.filter(function (r) {
        return r.domain === "binary_sensor" && /tire.*warning|tyre.*warning/.test(r.key) && r.s && r.s.state === "on";
      }).forEach(function (r) {
        var nm = (r.s.attributes && r.s.attributes.friendly_name ? r.s.attributes.friendly_name : r.key)
          .replace(deviceRe, "").replace(/warning/i, "").trim();
        warns.push({ id: r.id, text: nm || r.key, amber: false });
      });
      var lowBat = this._findDomain(items, "binary_sensor", "low_battery");
      if (this._isOn(lowBat)) warns.push({ id: lowBat.id, text: t.batteryLow, amber: false });
      var lowFuel = this._findDomain(items, "binary_sensor", "low_fuel_warning");
      if (this._isOn(lowFuel)) warns.push({ id: lowFuel.id, text: t.fuelLow, amber: true });
      var chgNeed = this._findDomain(items, "binary_sensor", "charge_needed_warning");
      if (this._isOn(chgNeed)) warns.push({ id: chgNeed.id, text: t.chargeNeeded, amber: true });

      var lockIsLocked = lock && lock.s && lock.s.state === "locked";
      var anyDoorOpen = this._isOn(doorFL) || this._isOn(doorFR) || this._isOn(doorRL) || this._isOn(doorRR) || this._isOn(hood);
      var anyWinOpen = this._isOn(winFL) || this._isOn(winFR) || this._isOn(winRL) || this._isOn(winRR) || (windowsCov && windowsCov.s && windowsCov.s.state === "open");
      if (lockIsLocked && (anyDoorOpen || anyWinOpen)) {
        warns.push({ id: lock.id, text: t.ajarLocked, amber: true });
      }

      var sdRawAttrs = (schedDep && schedDep.s && !this._dead(schedDep.s) && schedDep.s.attributes) ? schedDep.s.attributes : {};
      var carActive = false;
      if (schedDep && schedDep.s && !this._dead(schedDep.s)) {
        if (typeof sdRawAttrs.attiva === "boolean") {
          carActive = sdRawAttrs.attiva;
        } else {
          var sdStateStr = String(schedDep.s.state || "").trim();
          carActive = Boolean(sdStateStr && sdStateStr !== "Disattivata");
        }
      }
      var hasDaySwitches = Boolean(quickDep) || weekDays.some(function (wd) { return Boolean(wd.sw); });
      var haHasActiveDep = hasDaySwitches
        ? (this._isOn(quickDep) || weekDays.some(function (wd) { return self._isOn(wd.sw); }))
        : Boolean(nextDep && nextDep.s && nextDep.s.attributes && nextDep.s.attributes.departure_at);

      // Build action map for the current render
      var actions = Object.create(null);
      var regAction = function (actionId, domain, service, data, needsConfirm, confirmKey, confirmLabel) {
        actions[actionId] = {
          domain: domain,
          service: service,
          data: data,
          needsConfirm: Boolean(needsConfirm),
          confirmKey: confirmKey || actionId,
          confirmLabel: confirmLabel || "",
        };
      };

      if (lock) {
        if (lockIsLocked) {
          regAction("unlock", "lock", "unlock", { entity_id: lock.id }, true, "unlock", t.unlock);
          regAction("quick_unlock", "lock", "unlock", { entity_id: lock.id }, true, "unlock", t.unlock);
        } else {
          regAction("lock_now", "lock", "lock", { entity_id: lock.id }, false, "lock_now");
          regAction("quick_lock_now", "lock", "lock", { entity_id: lock.id }, false, "lock_now");
        }
      }
      if (climate) {
        var cliOn = !this._dead(climate.s) && climate.s.state !== "off";
        var nextMode = cliOn ? "off" : "heat_cool";
        regAction("climate_toggle", "climate", "set_hvac_mode", { entity_id: climate.id, hvac_mode: nextMode }, false, "climate_toggle");
        regAction("climate_quick", "climate", "set_hvac_mode", { entity_id: climate.id, hvac_mode: nextMode }, false, "climate_toggle");
        var attrs = climate.s.attributes || {};
        var minT = typeof attrs.min_temp === "number" ? attrs.min_temp : 16;
        var maxT = typeof attrs.max_temp === "number" ? attrs.max_temp : 30;
        var stepT = typeof attrs.target_temperature_step === "number" ? attrs.target_temperature_step : 0.5;
        var curT = typeof attrs.temperature === "number" ? attrs.temperature : 21;
        var downT = Math.max(minT, Math.round((curT - stepT) * 10) / 10);
        var upT = Math.min(maxT, Math.round((curT + stepT) * 10) / 10);
        regAction("temp_down", "climate", "set_temperature", { entity_id: climate.id, temperature: downT }, false, "temp_step");
        regAction("temp_up", "climate", "set_temperature", { entity_id: climate.id, temperature: upT }, false, "temp_step");
      }
      var regDurationActions = function (ent, actionId) {
        if (!ent) return "";
        var vals = resolveClimateDurationOptions(ent.s);
        vals.forEach(function (v) {
          regAction(actionId + "_" + v, "number", "set_value", { entity_id: ent.id, value: v }, false, actionId);
        });
        return vals.join(",");
      };
      var cliDurOptsSig = regDurationActions(cliDur, "climate_duration");
      var depCliDurOptsSig = regDurationActions(depCliDur, "departure_preclimate_duration");
      var quickDepCliDurOptsSig = regDurationActions(quickDepCliDur, "quick_departure_preclimate_duration");
      if (trunk) {
        var trunkClosed = trunk.s && trunk.s.state === "closed";
        if (trunkClosed) {
          regAction("trunk_open", "cover", "open_cover", { entity_id: trunk.id }, true, "trunk_open", t.trunk + ": " + t.openCmd);
          regAction("quick_trunk_open", "cover", "open_cover", { entity_id: trunk.id }, true, "trunk_open", t.trunk + ": " + t.openCmd);
        } else {
          regAction("trunk_close", "cover", "close_cover", { entity_id: trunk.id }, false, "trunk_close");
          regAction("quick_trunk_close", "cover", "close_cover", { entity_id: trunk.id }, false, "trunk_close");
        }
      }
      if (windowsCov) {
        if (windowsCov.s && windowsCov.s.state === "closed") {
          regAction("windows_open", "cover", "open_cover", { entity_id: windowsCov.id }, true, "windows_open", t.windows + ": " + t.openCmd);
        } else {
          regAction("windows_close", "cover", "close_cover", { entity_id: windowsCov.id }, false, "windows_close");
        }
      }
      if (sunroofCov) {
        if (sunroofCov.s && sunroofCov.s.state === "closed") {
          regAction("sunroof_open", "cover", "open_cover", { entity_id: sunroofCov.id }, true, "sunroof_open", t.sunroof + ": " + t.openCmd);
        } else {
          regAction("sunroof_close", "cover", "close_cover", { entity_id: sunroofCov.id }, false, "sunroof_close");
        }
      }
      if (ventWinBtn) regAction("vent_windows", "button", "press", { entity_id: ventWinBtn.id }, true, "vent_windows", t.ventWindows);
      if (ventSunBtn) regAction("vent_sunroof", "button", "press", { entity_id: ventSunBtn.id }, true, "vent_sunroof", t.ventSunroof);
      if (alarmSw) {
        var alarmOnNow = this._isOn(alarmSw);
        var alarmSvc = alarmOnNow ? "turn_off" : "turn_on";
        regAction("alarm_toggle", "switch", alarmSvc, { entity_id: alarmSw.id }, true, "alarm_toggle", t.alarm + ": " + (alarmOnNow ? t.off : t.on));
      }
      if (remoteStartBtn) regAction("remote_start", "button", "press", { entity_id: remoteStartBtn.id }, true, "remote_start", t.remoteStart);
      if (flashBtn) {
        regAction("flash_lights", "button", "press", { entity_id: flashBtn.id }, true, "flash_lights", t.flashLights);
        regAction("sec_flash_lights", "button", "press", { entity_id: flashBtn.id }, true, "flash_lights", t.flashLights);
      }
      if (wakeBtn) regAction("wake_car", "button", "press", { entity_id: wakeBtn.id }, true, "wake_car", t.wakeCar);
      if (refreshLocBtn) regAction("refresh_location", "button", "press", { entity_id: refreshLocBtn.id }, true, "refresh_location", t.refreshLoc);
      if (refreshFullBtn) regAction("refresh_full", "button", "press", { entity_id: refreshFullBtn.id }, true, "refresh_full", t.refreshFull);
      if (locateBtn) regAction("locate_gps", "button", "press", { entity_id: locateBtn.id }, true, "locate_gps", t.locateGps);
      if (applySchedBtn) regAction("apply_charging_schedule", "button", "press", { entity_id: applySchedBtn.id }, true, "apply_charging_schedule", t.applySchedule);
      if (applyDepBtn) {
        regAction(
          "apply_departure_schedule",
          "button",
          "press",
          { entity_id: applyDepBtn.id },
          true,
          "apply_departure_schedule",
          haHasActiveDep ? t.applyDeparture : t.disableOnCar
        );
        regAction(
          "disable_departure_schedule",
          "lepas",
          "disable_departure_schedule",
          this._currentEntryId ? { entry_id: this._currentEntryId } : {},
          true,
          "disable_departure_schedule",
          t.disableDeparturePlan
        );
        regAction(
          "quick_apply_departure_schedule",
          "button",
          "press",
          { entity_id: applyDepBtn.id },
          true,
          "quick_apply_departure_schedule",
          haHasActiveDep ? t.applyDeparture : t.disableOnCar
        );
        regAction(
          "quick_disable_departure_schedule",
          "lepas",
          "disable_departure_schedule",
          this._currentEntryId ? { entry_id: this._currentEntryId } : {},
          true,
          "quick_disable_departure_schedule",
          t.disableDeparturePlan
        );
      }

      var regSwitchToggle = function (actionId, ent) {
        if (!ent) return;
        if (ent.domain === "button") {
          regAction(actionId, "button", "press", { entity_id: ent.id }, false, actionId);
        } else {
          regAction(actionId, "switch", self._isOn(ent) ? "turn_off" : "turn_on", { entity_id: ent.id }, false, actionId);
        }
      };
      regSwitchToggle("cool_everything", coolSwitch);
      regSwitchToggle("heat_everything", heatSwitch);
      defrostEntities.forEach(function (d) { regSwitchToggle(d.key, d.ent); });
      seatDefs.forEach(function (sd) {
        if (sd.heat) regSwitchToggle("seat_" + sd.slug + "_heat", sd.heat);
        if (sd.vent) regSwitchToggle("seat_" + sd.slug + "_vent", sd.vent);
      });
      regSwitchToggle("charging_toggle", chgSwitch);
      regSwitchToggle("quick_departure_toggle", quickDep);
      regSwitchToggle("sync_charge_toggle", syncCharge);
      regSwitchToggle("battery_pack_heat_toggle", batteryHeat);
      regSwitchToggle("sync_battery_heat_toggle", syncBatteryHeat);
      regSwitchToggle("auto_updates_toggle", autoUpdatesSw);

      weekDays.forEach(function (wd) {
        if (wd.sw) regSwitchToggle("day_toggle_" + wd.slug, wd.sw);
      });

      this._latestActions = actions;

      // Structural signature: rebuild DOM only when structure/entities/lang change
      var chargeWindowModeOpts = (chargeWindowMode && chargeWindowMode.s && chargeWindowMode.s.attributes && Array.isArray(chargeWindowMode.s.attributes.options) && chargeWindowMode.s.attributes.options.length)
        ? chargeWindowMode.s.attributes.options
        : ["off", "fixed", "smart_departure"];
      var chargeWindowModeOptsSig = chargeWindowMode ? chargeWindowModeOpts.join(",") : "";
      var entityIdsSig = items.map(function (r) { return r.id; }).sort().join(",");
      var extraSig = Array.isArray(cfg.entities)
        ? cfg.entities.map(function (e) { return typeof e === "string" ? e : (e && e.entity ? e.entity : ""); }).join(",")
        : "";
      var allowedExtrasSig = allowedClimateExtras.join(",");
      this._renderedCliDurKey = cliDurOptsSig;
      this._renderedDepCliDurKey = depCliDurOptsSig;
      this._renderedQuickDepCliDurKey = quickDepCliDurOptsSig;
      var structKey = [
        lang,
        cfg.layout,
        cfg.show_all ? "1" : "0",
        extraSig,
        allowedExtrasSig,
        cliDurOptsSig,
        depCliDurOptsSig,
        quickDepCliDurOptsSig,
        chargeWindowModeOptsSig,
        entityIdsSig,
      ].join("#");

      if (structKey !== this._lastStructKey && !this._dialogCtrl.inFlight) {
        var activeEl = this.shadowRoot.activeElement;
        var activeUid = activeEl && activeEl.getAttribute ? activeEl.getAttribute("data-uid") : null;
        var activeVal = (activeEl && activeEl.tagName === "INPUT") ? activeEl.value : null;
        var maintDetEl = this.shadowRoot.querySelector('[data-bind="maintSettings"]');
        var maintDetWasOpen = Boolean(maintDetEl && (maintDetEl.open || (maintDetEl.hasAttribute && maintDetEl.hasAttribute("open"))));

        this._dialogCtrl.close();
        this._dialogCtrl.unbind();
        this._unbindStatsDialog();
        this._unbindMaintDialog();
        this._lastStatsChartSig = "";
        this._lastWarnSig = "";

        this.shadowRoot.innerHTML = this._buildSkeletonHtml({
          lang: lang,
          t: t,
          cfg: cfg,
          items: items,
          deviceId: deviceId,
          deviceRe: deviceRe,
          warns: warns,
          conn: conn,
          bat: bat,
          evRange: evRange,
          totalRange: totalRange,
          fuelRange: fuelRange,
          chgPower: chgPower,
          chgStatus: chgStatus,
          chgSwitch: chgSwitch,
          plug: plug,
          odo: odo,
          lock: lock,
          climate: climate,
          trunk: trunk,
          flashBtn: flashBtn,
          wakeBtn: wakeBtn,
          refreshLocBtn: refreshLocBtn,
          refreshFullBtn: refreshFullBtn,
          autoUpdatesSw: autoUpdatesSw,
          carUpdated: carUpdated,
          cmdResult: cmdResult,
          cliDur: cliDur,
          depCliDur: depCliDur,
          quickDepCliDur: quickDepCliDur,
          setTempL: setTempL,
          setTempR: setTempR,
          airPurif: airPurif,
          coolSwitch: coolSwitch,
          heatSwitch: heatSwitch,
          defrostEntities: defrostEntities,
          seatDefs: seatDefs,
          rearCenterHeat: rearCenterHeat,
          rearCenterVent: rearCenterVent,
          remTime: remTime,
          hvVolt: hvVolt,
          hvCurr: hvCurr,
          fastPort: fastPort,
          schedSwitch: schedSwitch,
          schedWindow: schedWindow,
          chargeWindowMode: chargeWindowMode,
          chargeWindowModeOpts: chargeWindowModeOpts,
          homePowerAuto: homePowerAuto,
          homePower: homePower,
          chgStartTime: chgStartTime,
          chgDur: chgDur,
          chgDays: chgDays,
          applySchedBtn: applySchedBtn,
          nextDep: nextDep,
          schedDep: schedDep,
          quickDep: quickDep,
          quickDepTime: quickDepTime,
          syncCharge: syncCharge,
          depCliMode: depCliMode,
          applyDepBtn: applyDepBtn,
          allowedClimateExtras: allowedClimateExtras,
          batteryHeat: batteryHeat,
          batteryHeatTime: batteryHeatTime,
          syncBatteryHeat: syncBatteryHeat,
          weekDays: weekDays,
          tpmsCorners: tpmsCorners,
          windowsCov: windowsCov,
          sunroofCov: sunroofCov,
          ventWinBtn: ventWinBtn,
          ventSunBtn: ventSunBtn,
          alarmSw: alarmSw,
          remoteStartBtn: remoteStartBtn,
          locateBtn: locateBtn,
          tracker: tracker,
          hasChargingStats: hasChargingStats,
          hasEvCons: hasEvCons,
          hasHybridCons: hasHybridCons,
          hasAnyCons: hasAnyCons,
          chgToday: chgToday,
          chgMonth: chgMonth,
          chgYear: chgYear,
          chgFromStart: chgFromStart,
          resetChargingBtn: resetChargingBtn,
          avgEnergy50: avgEnergy50,
          evCons100: evCons100,
          evCons1000: evCons1000,
          evConsStart: evConsStart,
          avgFuel50: avgFuel50,
          hybCons100: hybCons100,
          hybCons1000: hybCons1000,
          hybConsStart: hybConsStart,
          resetConsBtn: resetConsBtn,
          hasMaintenance: maintVm.hasMaintenance,
          hasRecalls: maintVm.hasRecalls,
          hasService: maintVm.hasService,
          recallCheckSw: recallCheckSw,
          checkRecallsBtn: checkRecallsBtn,
          recordServiceBtn: recordServiceBtn,
        });
        this._lastStructKey = structKey;

        if (maintDetWasOpen) {
          var rebuiltMaintDet = this.shadowRoot.querySelector('[data-bind="maintSettings"]');
          if (rebuiltMaintDet) rebuiltMaintDet.setAttribute("open", "");
        }

        if (activeUid) {
          var restored = this.shadowRoot.querySelector('[data-uid="' + activeUid + '"]');
          if (restored) {
            if (typeof restored.focus === "function") {
              try { restored.focus({ preventScroll: true }); } catch (e) { restored.focus(); }
            }
            if (activeVal !== null && restored.tagName === "INPUT") restored.value = activeVal;
          }
        }
      }
      this._dialogCtrl.bind();
      this._bindStatsDialog();
      if (this._statsOpen) {
        this._openStatsDialogEl(this.shadowRoot.querySelector('[data-bind="statsDialog"]'));
      }
      this._bindMaintDialog();
      if (this._maintOpen) {
        this._openStatsDialogEl(this.shadowRoot.querySelector('[data-bind="maintDialog"]'));
      }

      // Always patch live values, classes, SVG offsets, pending states, and non-focused inputs
      this._applyBindings(hass, {
        lang: lang,
        t: t,
        cfg: cfg,
        items: items,
        title: title,
        deviceRe: deviceRe,
        warns: warns,
        maintVm: maintVm,
        recallCheckSw: recallCheckSw,
        checkRecallsBtn: checkRecallsBtn,
        recordServiceBtn: recordServiceBtn,
        conn: conn,
        atHome: atHome,
        awake: awake,
        hvActive: hvActive,
        bat: bat,
        evRange: evRange,
        wltpRange: wltpRange,
        totalRange: totalRange,
        fuelRange: fuelRange,
        chgPower: chgPower,
        chgStatus: chgStatus,
        remTime: remTime,
        chgSwitch: chgSwitch,
        plug: plug,
        odo: odo,
        lock: lock,
        climate: climate,
        trunk: trunk,
        windowsCov: windowsCov,
        sunroofCov: sunroofCov,
        carUpdated: carUpdated,
        cmdResult: cmdResult,
        autoUpdatesSw: autoUpdatesSw,
        cliDur: cliDur,
        depCliDur: depCliDur,
        quickDepCliDur: quickDepCliDur,
        setTempL: setTempL,
        setTempR: setTempR,
        airPurif: airPurif,
        coolSwitch: coolSwitch,
        heatSwitch: heatSwitch,
        defrostEntities: defrostEntities,
        seatDefs: seatDefs,
        rearCenterHeat: rearCenterHeat,
        rearCenterVent: rearCenterVent,
        hvVolt: hvVolt,
        hvCurr: hvCurr,
        fastPort: fastPort,
        schedSwitch: schedSwitch,
        schedWindow: schedWindow,
        chargeWindowMode: chargeWindowMode,
        homePowerAuto: homePowerAuto,
        homePower: homePower,
        chgStartTime: chgStartTime,
        chgDur: chgDur,
        chgDays: chgDays,
        applySchedBtn: applySchedBtn,
        nextDep: nextDep,
        schedDep: schedDep,
        quickDep: quickDep,
        quickDepTime: quickDepTime,
        syncCharge: syncCharge,
        depCliMode: depCliMode,
        applyDepBtn: applyDepBtn,
        carActive: carActive,
        haHasActiveDep: haHasActiveDep,
        allowedClimateExtras: allowedClimateExtras,
        batteryHeat: batteryHeat,
        batteryHeatTime: batteryHeatTime,
        syncBatteryHeat: syncBatteryHeat,
        weekDays: weekDays,
        doorFL: doorFL,
        doorFR: doorFR,
        doorRL: doorRL,
        doorRR: doorRR,
        hood: hood,
        tailMoving: tailMoving,
        winFL: winFL,
        winFR: winFR,
        winRL: winRL,
        winRR: winRR,
        sunroofMove: sunroofMove,
        sunroofBlind: sunroofBlind,
        alarmSw: alarmSw,
        tpmsCorners: tpmsCorners,
        tracker: tracker,
        hasChargingStats: hasChargingStats,
        hasEvCons: hasEvCons,
        hasHybridCons: hasHybridCons,
        hasAnyCons: hasAnyCons,
        chgToday: chgToday,
        chgMonth: chgMonth,
        chgYear: chgYear,
        chgFromStart: chgFromStart,
        avgEnergy50: avgEnergy50,
        evCons100: evCons100,
        evCons1000: evCons1000,
        evConsStart: evConsStart,
        avgFuel50: avgFuel50,
        hybCons100: hybCons100,
        hybCons1000: hybCons1000,
        hybConsStart: hybConsStart,
      });
    }

    _buildSkeletonHtml(ctx) {
      var t = ctx.t;
      var cfg = ctx.cfg;
      var self = this;

      var tabsHtml = '<div class="tabs-bar" role="tablist">' + VALID_TABS.map(function (tb) {
        return '<button type="button" class="tab-btn" role="tab" aria-selected="false" data-tab="' + tb + '" data-uid="tab:' + tb + '">' +
          svgIcon(tb, "tab-ico") +
          '<span class="tab-lbl">' + self._h(t.tabs[tb]) + "</span></button>";
      }).join("") + "</div>";

      // Hero region (2:1 full-car stage + dedicated meta bar below)
      var gp = self._h(self._socGradPrefix);
      var socRingHtml = ctx.bat ? (
        '<div class="soc-btn" data-bind="socBtn" role="button" tabindex="0" data-e="' + self._h(ctx.bat.id) + '">' +
          '<svg class="soc-svg" viewBox="0 0 52 52" aria-hidden="true">' +
            "<defs>" +
              '<linearGradient id="' + gp + '-ok" gradientUnits="userSpaceOnUse" x1="48" y1="20" x2="4" y2="34">' +
                '<stop offset="0%" stop-color="#6EE7B7"></stop>' +
                '<stop offset="45%" stop-color="#34D399"></stop>' +
                '<stop offset="100%" stop-color="#06B6D4"></stop>' +
              "</linearGradient>" +
              '<linearGradient id="' + gp + '-warn" gradientUnits="userSpaceOnUse" x1="48" y1="20" x2="4" y2="34">' +
                '<stop offset="0%" stop-color="#FDE047"></stop>' +
                '<stop offset="55%" stop-color="#F59E0B"></stop>' +
                '<stop offset="100%" stop-color="#EA580C"></stop>' +
              "</linearGradient>" +
              '<linearGradient id="' + gp + '-low" gradientUnits="userSpaceOnUse" x1="48" y1="20" x2="4" y2="34">' +
                '<stop offset="0%" stop-color="#FB923C"></stop>' +
                '<stop offset="55%" stop-color="#F87171"></stop>' +
                '<stop offset="100%" stop-color="#EF4444"></stop>' +
              "</linearGradient>" +
            "</defs>" +
            '<circle class="soc-ring-bg" cx="26" cy="26" r="22"/>' +
            '<circle class="soc-ring-fg" data-soc-ring cx="26" cy="26" r="22" stroke="url(#' + gp + '-ok)" stroke-dasharray="138.23" stroke-dashoffset="138.23"/>' +
            '<circle class="soc-ring-pulse hidden" data-bind="socPulse" cx="26" cy="26" r="17"/>' +
          "</svg>" +
          '<div class="soc-viewport">' +
            '<div class="soc-track">' +
              '<div class="soc-slide"><span class="soc-val num" data-bind="socText">—</span></div>' +
              '<div class="soc-slide soc-mode-slide hidden" data-bind="socModeSlide">' +
                '<span data-bind="socModeIco">' + svgIcon("bolt", "soc-mode-ico") + "</span>" +
                '<span class="soc-mode-lbl" data-bind="socModeLbl">AC</span>' +
              "</div>" +
            "</div>" +
          "</div>" +
          '<span class="soc-chg-ico hidden" data-bind="socChgIco">' + svgIcon("bolt", "soc-bolt") + "</span>" +
          '<progress class="sr-only" data-bind="socProgress" max="100" value="0"></progress>' +
        "</div>"
      ) : "";

      var heroHtml =
        '<div class="hero-region">' +
          '<div class="hero-card">' +
            '<div class="hero-stage">' +
              '<img class="hero-img" data-bind="heroImg" alt="" decoding="async" fetchpriority="high">' +
              '<div class="hero-overlay-top">' +
                '<div class="status-pill"' + (ctx.conn ? ' role="button" tabindex="0" data-e="' + self._h(ctx.conn.id) + '"' : "") + ">" +
                  '<span class="status-dot" data-bind="connDot"></span>' +
                  '<span data-bind="statusText"></span>' +
                "</div>" +
                '<div class="hero-overlay-actions">' +
                  socRingHtml +
                "</div>" +
              "</div>" +
            "</div>" +
            '<div class="hero-meta" ' + (ctx.deviceId ? 'role="button" tabindex="0" data-device="' + self._h(ctx.deviceId) + '"' : "") + ">" +
              '<div class="hero-meta-main">' +
                '<div class="hero-meta-row">' +
                  '<div class="hero-title" data-bind="heroTitle"></div>' +
                  '<span class="badge hidden" data-bind="heroStateBadge"></span>' +
                "</div>" +
                '<div class="hero-sub" data-bind="heroSub"></div>' +
              "</div>" +
              '<div class="hero-meta-actions">' +
                (ctx.hasMaintenance
                  ? ('<button type="button" class="stats-btn maint-btn" data-action-id="open_maintenance" data-bind="maintBtn" aria-label="' + self._h(t.maintBtnLabel) + '" title="' + self._h(t.maintDialogTitle) + '">' +
                      svgIcon("wrench", "btn-ico") +
                      '<span class="maint-btn-dot hidden" data-bind="maintBtnDot" aria-hidden="true" hidden></span>' +
                    "</button>")
                  : "") +
                '<button type="button" class="stats-btn" data-action-id="open_stats" data-bind="statsBtn" aria-label="' + self._h(t.statsBtnLabel) + '" title="' + self._h(t.statsCardDefaultTitle) + '">' +
                  svgIcon("chart", "btn-ico") +
                "</button>" +
              "</div>" +
            "</div>" +
          "</div>" +
          '<div class="warns-row hidden" data-bind="warnsRow" hidden></div>' +
          '<div class="error-banner hidden" role="alert" data-bind="errorBanner">' +
            '<span data-bind="errorText"></span>' +
            '<button type="button" class="error-dismiss" data-dismiss-error aria-label="Dismiss">×</button>' +
          "</div>" +
        "</div>";

      // Panel 1: Overview
      var quickPrimaryBtns = [];
      if (ctx.lock) quickPrimaryBtns.push('<button type="button" class="ctrl-btn" data-bind="quickLockBtn" data-action-id="quick_unlock"></button>');
      if (ctx.climate) quickPrimaryBtns.push('<button type="button" class="ctrl-btn" data-bind="quickClimateBtn" data-action-id="climate_quick"></button>');
      var quickSecondaryBtns = [];
      if (ctx.trunk) quickSecondaryBtns.push('<button type="button" class="ctrl-btn btn-compact" data-bind="quickTrunkBtn" data-action-id="quick_trunk_open"></button>');
      if (ctx.flashBtn) quickSecondaryBtns.push('<button type="button" class="ctrl-btn btn-compact" data-action-id="flash_lights" data-confirm-key="flash_lights">' + svgIcon("lights", "btn-ico") + "<span>" + self._h(t.flashLights) + "</span></button>");
      if (ctx.wakeBtn) quickSecondaryBtns.push('<button type="button" class="ctrl-btn btn-compact" data-action-id="wake_car" data-confirm-key="wake_car">' + svgIcon("wake", "btn-ico") + "<span>" + self._h(t.wakeCar) + "</span></button>");

      var extraRowsHtml = "";
      if (Array.isArray(cfg.entities) && cfg.entities.length) {
        extraRowsHtml = '<div class="surface"><div class="sec-hdr"><span>' + self._h(t.details) + "</span></div>" +
          cfg.entities.map(function (e) {
            var eid = typeof e === "string" ? e : (e && e.entity);
            if (!eid) return "";
            return '<div class="info-row" role="button" tabindex="0" data-e="' + self._h(eid) + '" data-extra-entity="' + self._h(eid) + '">' +
              '<span data-extra-name="' + self._h(eid) + '"></span><span class="info-val num" data-extra-val="' + self._h(eid) + '"></span></div>';
          }).join("") + "</div>";
      } else if (cfg.show_all) {
        var usedIds = new Set(
          [
            ctx.bat, ctx.evRange, ctx.totalRange, ctx.fuelRange, ctx.chgPower, ctx.chgStatus, ctx.chgSwitch, ctx.plug, ctx.odo,
            ctx.autoUpdatesSw,
          ]
            .filter(Boolean).map(function (r) { return r.id; })
        );
        var rest = ctx.items.filter(function (r) {
          return !usedIds.has(r.id) && !self._dead(r.s) && (!r.s.attributes || r.s.attributes.entity_category !== "diagnostic");
        }).sort(function (a, b) { return a.key.localeCompare(b.key); });
        if (rest.length) {
          extraRowsHtml = '<div class="surface"><div class="sec-hdr"><span>' + self._h(t.more) + "</span></div>" +
            rest.map(function (r) {
              return '<div class="info-row" role="button" tabindex="0" data-e="' + self._h(r.id) + '" data-extra-entity="' + self._h(r.id) + '">' +
                '<span data-extra-name="' + self._h(r.id) + '"></span><span class="info-val num" data-extra-val="' + self._h(r.id) + '"></span></div>';
            }).join("") + "</div>";
        }
      }

      var showCockpitWake = Boolean(ctx.wakeBtn && cfg.layout !== "compact");
      var overviewExtrasHtml = extraRowsHtml ? '<section class="overview-extras" data-bind="overviewExtras">' + extraRowsHtml + "</section>" : "";

      var overviewHtml =
        '<section class="panel" data-panel="overview">' +
          '<div class="metrics-grid">' +
            '<div class="metric-card" data-bind="mEvCard">' +
              '<span class="metric-hdr">' + svgIcon("battery", "kpi-ico") + '<span class="metric-lbl">' + self._h(t.evRange) + "</span></span>" +
              '<span class="metric-val num" data-bind="mEvVal">—</span>' +
              '<div class="metric-bar hidden" data-bind="mEvBarWrap"><div class="metric-bar-fill" data-bind="mEvBar"></div></div>' +
            "</div>" +
            '<div class="metric-card" data-bind="mFuelCard">' +
              '<span class="metric-hdr">' + svgIcon("route", "kpi-ico") + '<span class="metric-lbl" data-bind="mFuelLbl">' + self._h(t.totalRange) + "</span></span>" +
              '<span class="metric-val num" data-bind="mFuelVal">—</span>' +
            "</div>" +
            '<div class="metric-card" data-bind="mChgCard">' +
              '<span class="metric-hdr">' + svgIcon("bolt", "kpi-ico") + '<span class="metric-lbl">' + self._h(t.chargingLbl) + "</span></span>" +
              '<span class="metric-val num" data-bind="mChgVal">—</span>' +
            "</div>" +
            '<div class="metric-card" data-bind="mOdoCard">' +
              '<span class="metric-hdr">' + svgIcon("gauge", "kpi-ico") + '<span class="metric-lbl" data-bind="mOdoLbl">' + self._h(t.odometer) + "</span></span>" +
              '<span class="metric-val num" data-bind="mOdoVal">—</span>' +
            "</div>" +
          "</div>" +
          ((quickPrimaryBtns.length || quickSecondaryBtns.length)
            ? '<div class="surface quick-actions-surface" data-bind="quickActionsSurface"><div class="sec-hdr"><span>' + self._h(t.quickActions) + "</span></div>" +
                (quickPrimaryBtns.length ? '<div class="btn-grid">' + quickPrimaryBtns.join("") + "</div>" : "") +
                (quickSecondaryBtns.length ? '<div class="btn-triple">' + quickSecondaryBtns.join("") + "</div>" : "") +
              "</div>"
            : "") +
          '<div class="surface" data-bind="syncSurface">' +
            '<div class="footer-bar">' +
              '<span class="meta-inline">' + svgIcon("clock", "meta-ico") + '<span data-bind="freshnessText"></span></span>' +
              '<span class="badge hidden" data-bind="cmdResultBadge"></span>' +
            "</div>" +
            ((ctx.refreshLocBtn || ctx.refreshFullBtn || showCockpitWake)
              ? '<div class="btn-row">' +
                  (ctx.refreshLocBtn ? '<button type="button" class="ctrl-btn" data-action-id="refresh_location" data-confirm-key="refresh_location">' + svgIcon("refresh", "btn-ico") + "<span>" + self._h(t.refreshLoc) + "</span></button>" : "") +
                  (ctx.refreshFullBtn ? '<button type="button" class="ctrl-btn" data-action-id="refresh_full" data-confirm-key="refresh_full">' + svgIcon("refresh", "btn-ico") + "<span>" + self._h(t.refreshFull) + "</span></button>" : "") +
                  (showCockpitWake ? '<button type="button" class="ctrl-btn cockpit-wake-btn" data-action-id="wake_car" data-confirm-key="wake_car">' + svgIcon("wake", "btn-ico") + "<span>" + self._h(t.wakeCar) + "</span></button>" : "") +
                "</div>"
              : "") +
            (ctx.autoUpdatesSw
              ? '<div class="btn-row"><button type="button" class="ctrl-btn btn-compact" data-action-id="auto_updates_toggle" data-bind="autoUpdatesBtn"></button></div>'
              : "") +
          "</div>" +
        "</section>";

      // Panel 2: Climate
      var buildDurationChipsHtml = function (ent, label, textBind, actionId) {
        if (!ent) return "";
        var vals = resolveClimateDurationOptions(ent.s);
        return '<div class="sec-hdr"><span>' + self._h(label) + '</span><span class="num" data-bind="' + textBind + '"></span></div>' +
          '<div class="chip-row" role="group" aria-label="' + self._h(label) + '">' + vals.map(function (v) {
            return '<button type="button" class="chip-btn num" data-action-id="' + actionId + '" data-value="' + v + '" aria-pressed="false">' + v + "m</button>";
          }).join("") + "</div>";
      };
      var durHtml = buildDurationChipsHtml(ctx.cliDur, t.duration, "cliDurText", "climate_duration");

      var climateHubHtml = ctx.climate ? (
        '<div class="surface">' +
          '<div class="sec-hdr"><span class="sec-hdr-title">' + svgIcon("fan", "sec-ico") + "<span>" + self._h(t.climateHub) + '</span></span><span class="badge hidden" data-bind="airPurifBadge">' + self._h(t.airPurification) + "</span></div>" +
          '<div class="btn-row">' +
            '<button type="button" class="ctrl-btn" style="flex:1" data-action-id="climate_toggle" data-confirm-key="climate_toggle" data-bind="climateToggleBtn"></button>' +
          "</div>" +
          '<div class="stepper">' +
            '<button type="button" class="ctrl-btn" data-action-id="temp_down" aria-label="-">' + svgIcon("minus", "btn-ico") + "</button>" +
            '<span class="step-val num" data-bind="targetTempText">—</span>' +
            '<button type="button" class="ctrl-btn" data-action-id="temp_up" aria-label="+">' + svgIcon("plus", "btn-ico") + "</button>" +
          "</div>" +
          ((ctx.setTempL || ctx.setTempR)
            ? '<div class="footer-bar">' +
                (ctx.setTempL ? '<span class="num" data-bind="setTempLText"></span>' : "") +
                (ctx.setTempR ? '<span class="num" data-bind="setTempRText"></span>' : "") +
              "</div>"
            : "") +
          durHtml +
        "</div>"
      ) : "";

      var macrosHtml = (ctx.coolSwitch || ctx.heatSwitch) ? (
        '<div class="surface"><div class="sec-hdr"><span>' + self._h(t.macros) + '</span></div><div class="btn-grid">' +
          (ctx.coolSwitch ? '<button type="button" class="ctrl-btn" data-action-id="cool_everything" data-confirm-key="cool_everything" data-bind="coolAllBtn">' + svgIcon("snow", "btn-ico") + "<span>" + self._h(t.coolAll) + "</span></button>" : "") +
          (ctx.heatSwitch ? '<button type="button" class="ctrl-btn" data-action-id="heat_everything" data-confirm-key="heat_everything" data-bind="heatAllBtn">' + svgIcon("flame", "btn-ico") + "<span>" + self._h(t.heatAll) + "</span></button>" : "") +
        "</div></div>"
      ) : "";

      var defrostIconMap = {
        windshield_defrost: "windshield",
        windshield_defog: "windshield",
        rear_window_heating: "rear_defrost",
        steering_wheel_heating: "steering",
      };
      var defrostHtml = ctx.defrostEntities.length ? (
        '<div class="surface"><div class="sec-hdr"><span>' + self._h(t.defrosts) + '</span></div><div class="btn-grid">' +
          ctx.defrostEntities.map(function (d) {
            return '<button type="button" class="ctrl-btn" data-action-id="' + d.key + '" data-confirm-key="' + d.key + '" data-defrost-btn="' + d.key + '">' +
              svgIcon(defrostIconMap[d.key] || "windshield", "btn-ico") +
              "<span>" + self._h(d.label) + "</span></button>";
          }).join("") +
        "</div></div>"
      ) : "";

      var rearCenterHtml = (ctx.rearCenterHeat || ctx.rearCenterVent) ? (
        '<div class="seat-readonly" data-seat-readonly="rear_center">' +
          "<span>" + self._h(t.rearCenter) + "</span>" +
          '<span class="num" data-bind="rearCenterText"></span>' +
        "</div>"
      ) : "";

      var seatsHtml = (ctx.seatDefs.length || rearCenterHtml) ? (
        '<div class="surface"><div class="sec-hdr"><span class="sec-hdr-title">' + svgIcon("seat", "sec-ico") + "<span>" + self._h(t.seats) + "</span></span></div>" +
          '<div class="seat-grid">' +
            ctx.seatDefs.map(function (sd) {
              return '<div class="seat-card">' +
                '<div class="seat-name">' + self._h(sd.label) + "</div>" +
                '<div class="seat-btns">' +
                  (sd.heat ? '<button type="button" class="ctrl-btn" data-action-id="seat_' + sd.slug + '_heat" data-seat-btn="' + sd.slug + '_heat">' + svgIcon("flame", "btn-ico") + "<span>" + self._h(t.heat) + "</span></button>" : "") +
                  (sd.vent ? '<button type="button" class="ctrl-btn" data-action-id="seat_' + sd.slug + '_vent" data-seat-btn="' + sd.slug + '_vent">' + svgIcon("fan", "btn-ico") + "<span>" + self._h(t.vent) + "</span></button>" : "") +
                "</div>" +
              "</div>";
            }).join("") +
          "</div>" +
          rearCenterHtml +
        "</div>"
      ) : "";

      var climateHtml = '<section class="panel" data-panel="climate">' +
        '<div class="info-banner is-amber hidden" role="status" data-bind="carInUseBanner" hidden></div>' +
        climateHubHtml + macrosHtml + defrostHtml + seatsHtml + "</section>";

      // Panel 3: Charging & Departures
      var chgStatHtml = function (bind, iconName, label) {
        return '<div class="chg-stat hidden" data-bind="' + bind + '">' +
          '<span class="chg-stat-lbl">' + svgIcon(iconName, "stat-ico") + "<span>" + self._h(label) + "</span></span>" +
          '<span class="chg-stat-val num" data-stat-val="' + bind + '">—</span>' +
        "</div>";
      };
      var liveChgHtml = (ctx.chgSwitch || ctx.plug || ctx.chgPower || ctx.remTime || ctx.hvVolt || ctx.hvCurr) ? (
        '<div class="surface">' +
          '<div class="sec-hdr"><span class="sec-hdr-title">' + svgIcon("bolt", "sec-ico") + "<span>" + self._h(t.liveCharging) + '</span></span><span class="badge" data-bind="cableBadge"></span></div>' +
          (ctx.chgSwitch ? '<button type="button" class="ctrl-btn" data-action-id="charging_toggle" data-confirm-key="charging_toggle" data-bind="chgToggleBtn"></button>' : "") +
          '<div class="flow-track hidden" data-bind="chgFlowTrack"><div class="flow-bar"></div></div>' +
          '<div class="chg-stats-grid" data-bind="chgStatsRow">' +
            (ctx.chgPower ? chgStatHtml("chgPowerBadge", "bolt", t.powerLbl) : "") +
            (ctx.remTime ? chgStatHtml("remTimeBadge", "clock", t.remaining) : "") +
            (ctx.hvVolt ? chgStatHtml("hvVoltBadge", "volt", t.voltage) : "") +
            (ctx.hvCurr ? chgStatHtml("hvCurrBadge", "current", t.current) : "") +
          "</div>" +
        "</div>"
      ) : "";

      var timelineHtml = ctx.schedWindow ? (
        '<div data-bind="timelineWrap">' +
          '<div class="timeline-track" data-bind="timelineTrack"></div>' +
          '<div class="timeline-axis num"><span>00:00</span><span data-bind="schedWindowText"></span><span>24:00</span></div>' +
        "</div>"
      ) : "";

      var chargeDaysStripHtml = (ctx.chgDays || ctx.schedWindow) ? (
        '<div class="field-subhdr"><span class="field-lbl">' + self._h(t.chargeDays) + "</span></div>" +
        '<div class="charge-days-strip" role="group">' + t.weekdays.map(function (letter, idx) {
          var dayNum = idx + 1;
          return '<button type="button" class="chip-btn charge-day-chip" data-charge-day="' + dayNum + '" data-uid="chgday:' + dayNum + '">' +
            "<span>" + self._h(letter) + "</span></button>";
        }).join("") + "</div>"
      ) : "";

      var chargeModeSwitchHtml = "";
      if (ctx.chargeWindowMode) {
        var cwmOpts = Array.isArray(ctx.chargeWindowModeOpts) && ctx.chargeWindowModeOpts.length
          ? ctx.chargeWindowModeOpts
          : ["off", "fixed", "smart_departure"];
        chargeModeSwitchHtml =
          '<div class="seg-switch charge-window-seg" role="group" aria-label="' + self._h(t.chargeWindowMode) + '" data-bind="chargeWindowModeGroup">' +
            cwmOpts.map(function (opt) {
              return '<button type="button" class="seg-btn" data-charge-window-mode="' + self._h(opt) + '" data-uid="chgwin:' + self._h(opt) + '" aria-pressed="false">' +
                "<span>" + self._h(translateOption("charge_window_mode", opt, ctx.lang)) + "</span></button>";
            }).join("") +
          "</div>";
      } else if (ctx.syncCharge) {
        chargeModeSwitchHtml =
          '<div class="seg-switch" role="group">' +
            '<button type="button" class="seg-btn" data-charge-mode="manual" data-uid="chgmode:manual" aria-pressed="true">' + svgIcon("clock", "btn-ico") + "<span>" + self._h(t.chargeModeManual) + "</span></button>" +
            '<button type="button" class="seg-btn" data-charge-mode="departure" data-uid="chgmode:departure" aria-pressed="false">' + svgIcon("calendar", "btn-ico") + "<span>" + self._h(t.chargeModeDeparture) + "</span></button>" +
          "</div>";
      }

      var chargeStatusBadgesHtml = ctx.schedWindow ? (
        '<div class="chip-row charge-status-badges hidden" data-bind="chargeStatusBadges" hidden>' +
          '<span class="badge is-glacier hidden" data-bind="awayBypassBadge" hidden></span>' +
          '<span class="badge is-amber hidden" data-bind="quickOverrideBadge" hidden></span>' +
          '<span class="badge is-emerald hidden" data-bind="immediateChargeBadge" hidden></span>' +
        "</div>"
      ) : "";

      var homePowerHtml = "";
      if (ctx.homePowerAuto || ctx.homePower) {
        var hpAttrs = (ctx.homePower && ctx.homePower.s && ctx.homePower.s.attributes) || {};
        var hpMin = (typeof hpAttrs.min === "number" && Number.isFinite(hpAttrs.min)) ? hpAttrs.min : 1.4;
        var hpMax = (typeof hpAttrs.max === "number" && Number.isFinite(hpAttrs.max)) ? hpAttrs.max : 40;
        var hpStep = (typeof hpAttrs.step === "number" && Number.isFinite(hpAttrs.step) && hpAttrs.step > 0) ? hpAttrs.step : 0.1;
        homePowerHtml =
          '<div class="home-power-box" data-bind="homePowerBox">' +
            '<div class="field-subhdr">' +
              '<span class="field-lbl">' + self._h(t.homeChargePower) + "</span>" +
              '<span class="badge num hidden" data-bind="homePowerSummary" hidden></span>' +
            "</div>" +
            '<div class="home-power-controls">' +
              (ctx.homePowerAuto
                ? '<div class="seg-switch home-power-seg" role="group" aria-label="' + self._h(t.homeChargePower) + '">' +
                    '<button type="button" class="seg-btn" data-home-power-auto="on" data-uid="hppwr:auto" aria-pressed="false">' + self._h(t.powerModeAuto) + "</button>" +
                    '<button type="button" class="seg-btn" data-home-power-auto="off" data-uid="hppwr:manual" aria-pressed="false">' + self._h(t.powerModeManual) + "</button>" +
                  "</div>"
                : "") +
              (ctx.homePower
                ? '<div class="home-power-input-wrap">' +
                    '<label class="sr-only" for="lp-home-charge-power">' + self._h(t.homeChargePower) + "</label>" +
                    '<input id="lp-home-charge-power" type="number" inputmode="decimal" min="' + self._h(String(hpMin)) + '" max="' + self._h(String(hpMax)) + '" step="' + self._h(String(hpStep)) + '" class="ctrl-input num home-power-input" data-entity-input="' + self._h(ctx.homePower.id) + '" data-uid="input:' + self._h(ctx.homePower.id) + '" data-bind="homePowerInput">' +
                    '<span class="home-power-unit">kW</span>' +
                  "</div>"
                : "") +
            "</div>" +
          "</div>";
      }

      var hasSchedChg = Boolean(
        ctx.schedSwitch || ctx.schedWindow || ctx.chargeWindowMode ||
        ctx.homePowerAuto || ctx.homePower || ctx.chgStartTime ||
        ctx.chgDur || ctx.chgDays || ctx.applySchedBtn
      );
      var hasWeekDays = ctx.weekDays.some(function (w) { return Boolean(w.sw || w.tm); });
      var sortedClimateExtras = (ctx.allowedClimateExtras && ctx.allowedClimateExtras.length)
        ? ctx.allowedClimateExtras.slice().sort(function (a, b) {
            return ALLOWED_CLIMATE_EXTRAS.indexOf(a) - ALLOWED_CLIMATE_EXTRAS.indexOf(b);
          })
        : [];
      var hasDepSection = Boolean(
        ctx.nextDep || hasWeekDays || ctx.depCliMode ||
        ctx.applyDepBtn || ctx.schedDep || ctx.depCliDur ||
        (ctx.allowedClimateExtras && ctx.allowedClimateExtras.length) ||
        ctx.batteryHeat || ctx.batteryHeatTime || ctx.syncBatteryHeat
      );
      var hasQuickDepSection = Boolean(ctx.quickDep || ctx.quickDepTime || ctx.quickDepCliDur);
      var presentScheduleTabs = [];
      if (hasSchedChg) presentScheduleTabs.push("charge");
      if (hasDepSection) presentScheduleTabs.push("departure");
      if (hasQuickDepSection) presentScheduleTabs.push("quick");
      var schedulePanelCount = presentScheduleTabs.length;
      var hasScheduleSwitcher = schedulePanelCount >= 2;
      var initialSchedTab = presentScheduleTabs.indexOf(this._scheduleTab) >= 0
        ? this._scheduleTab
        : (presentScheduleTabs[0] || "charge");
      var schedPanelCls = function (name) {
        return "surface" + (hasScheduleSwitcher && name !== initialSchedTab ? " is-schedule-hidden" : "");
      };
      var schedPanelAttrs = function (name) {
        var attrs = 'data-schedule-panel="' + name + '"';
        if (!hasScheduleSwitcher) return attrs;
        var isHid = name !== initialSchedTab;
        return attrs +
          ' role="tabpanel" aria-labelledby="lp-sched-tab-' + name + '"' +
          ' aria-hidden="' + (isHid ? "true" : "false") + '"' +
          (isHid ? " inert" : "");
      };

      var schedChgHtml = hasSchedChg ? (
        '<div class="' + schedPanelCls("charge") + '" data-bind="schedChgSurface" ' + schedPanelAttrs("charge") + ">" +
          '<div class="sec-hdr"><span class="sec-hdr-title">' + svgIcon("calendar", "sec-ico") + "<span>" + self._h(t.scheduledCharging) + '</span></span><span class="badge hidden" data-bind="schedSyncBadge"></span></div>' +
          '<div class="sched-car-status-bar" data-bind="schedCarStatusBar" role="status">' +
            '<span class="sched-car-status-main num" data-bind="schedCarStatusText"></span>' +
            '<span class="sched-car-status-sub hidden" data-bind="schedCarStatusSub" hidden></span>' +
          "</div>" +
          chargeModeSwitchHtml +
          chargeStatusBadgesHtml +
          timelineHtml +
          '<div class="sched-off-box hidden" data-bind="schedOffBox" hidden>' +
            '<div class="sched-off-info" data-bind="schedOffInfo">' + self._h(t.schedOffInfo) + "</div>" +
            '<div class="info-banner is-amber hidden" role="status" data-bind="schedOffCableWarn" hidden>' + self._h(t.schedOffCableWarn) + "</div>" +
          "</div>" +
          '<div class="manual-charge-box" data-bind="manualChargeBox">' +
            (ctx.chgStartTime ? '<div class="field-row"><label class="field-lbl">' + self._h(t.startTime) + '</label><input type="time" inputmode="none" class="ctrl-input num" data-entity-input="' + self._h(ctx.chgStartTime.id) + '" data-uid="input:' + self._h(ctx.chgStartTime.id) + '"></div>' : "") +
            (ctx.chgDur ? '<div class="field-row"><span class="field-lbl">' + self._h(t.chargeDuration) + '</span><div class="stepper" style="min-width:150px"><button type="button" class="ctrl-btn" data-action-id="charge_dur_down" aria-label="-">' + svgIcon("minus", "btn-ico") + '</button><span class="num" data-bind="chgDurText">—</span><button type="button" class="ctrl-btn" data-action-id="charge_dur_up" aria-label="+">' + svgIcon("plus", "btn-ico") + "</button></div></div>" : "") +
            chargeDaysStripHtml +
          "</div>" +
          '<div class="departure-charge-box hidden" data-bind="departureChargeBox">' +
            '<div class="dep-charge-title">' + svgIcon("clock", "stat-ico") + "<span>" + self._h(t.followDepartureTitle) + "</span></div>" +
            '<div class="dep-charge-val num" data-bind="depChargeStartText"></div>' +
          "</div>" +
          homePowerHtml +
          '<span class="badge is-amber hidden" data-bind="fallback2131Badge">' + self._h(t.daysFallback2131) + "</span>" +
          (ctx.applySchedBtn ? '<button type="button" class="ctrl-btn is-primary" data-action-id="apply_charging_schedule" data-confirm-key="apply_charging_schedule" data-bind="applySchedBtn">' + svgIcon("check", "btn-ico") + "<span>" + self._h(t.applySchedule) + "</span></button>" : "") +
        "</div>"
      ) : "";

      var depModeOptsHtml = "";
      if (ctx.depCliMode) {
        var dOpts = (ctx.depCliMode.s && ctx.depCliMode.s.attributes && Array.isArray(ctx.depCliMode.s.attributes.options))
          ? ctx.depCliMode.s.attributes.options : ["at_home", "anywhere", "off"];
        depModeOptsHtml = dOpts.map(function (o) {
          return '<option value="' + self._h(o) + '">' + self._h(translateOption("departure_climate_mode", o, ctx.lang)) + "</option>";
        }).join("");
      }

      var dayEditorHtml = ctx.weekDays.map(function (wd) {
        if (!wd.sw && !wd.tm) return "";
        return (
          '<div class="day-editor hidden" data-day-editor="' + wd.slug + '" hidden>' +
            '<div class="sec-hdr"><span>' + self._h(wd.name) + "</span></div>" +
            (wd.sw ? '<button type="button" class="ctrl-btn" data-action-id="day_toggle_' + wd.slug + '" data-bind="expandedDayToggle"></button>' : "") +
            (wd.tm ? '<div class="field-row"><label class="field-lbl">' + self._h(t.timeLbl) + '</label><input type="time" inputmode="none" class="ctrl-input num" data-entity-input="' + self._h(wd.tm.id) + '" data-uid="input:' + self._h(wd.tm.id) + '"></div>' : "") +
          "</div>"
        );
      }).join("");

      var depSummaryHtml = (ctx.nextDep || ctx.schedDep) ? (
        '<div class="dep-summary">' +
          (ctx.nextDep ? '<div class="dep-summary-row" role="button" tabindex="0" data-e="' + self._h(ctx.nextDep.id) + '"><span class="meta-inline">' + svgIcon("clock", "meta-ico") + "<span>" + self._h(t.nextDeparture) + '</span></span><span class="info-val num" data-bind="nextDepText"></span></div>' : "") +
          (ctx.schedDep ? '<div class="dep-summary-row" role="button" tabindex="0" data-e="' + self._h(ctx.schedDep.id) + '"><span class="meta-inline">' + svgIcon("calendar", "meta-ico") + "<span>" + self._h(t.onCar) + '</span></span><span class="info-val num" data-bind="schedDepText"></span></div>' : "") +
        "</div>"
      ) : "";

      var depSyncBtnsHtml = ctx.applyDepBtn
        ? '<button type="button" class="ctrl-btn is-primary" data-action-id="apply_departure_schedule" data-confirm-key="apply_departure_schedule" data-bind="applyDepBtn"></button>'
        : "";

      var buildClimateExtrasHtml = function (boxBind, scope, uidPrefix) {
        if (!sortedClimateExtras.length) return "";
        return '<div class="dep-subbox" data-bind="' + boxBind + '">' +
          '<div class="sec-hdr"><span>' + self._h(t.depClimateExtras) + "</span></div>" +
          '<div class="climate-extras-grid" role="group" aria-label="' + self._h(t.depClimateExtras) + '">' +
            sortedClimateExtras.map(function (extraKey) {
              var meta = CLIMATE_EXTRA_META[extraKey];
              var extraLbl = (t.climateExtraLabels && t.climateExtraLabels[extraKey])
                ? t.climateExtraLabels[extraKey]
                : (I18N.en.climateExtraLabels[extraKey] || extraKey);
              return '<button type="button" class="chip-btn climate-extra-chip" data-climate-extra="' + self._h(extraKey) + '" data-climate-extra-scope="' + scope + '" data-uid="' + uidPrefix + self._h(extraKey) + '" aria-pressed="false">' +
                svgIcon(meta ? meta.icon : "fan", "btn-ico") +
                "<span>" + self._h(extraLbl) + "</span></button>";
            }).join("") +
          "</div>" +
        "</div>";
      };
      var depExtrasHtml = buildClimateExtrasHtml("depExtrasBox", "weekly", "cliextra:");
      var quickDepExtrasHtml = buildClimateExtrasHtml("quickDepExtrasBox", "quick", "quickcliextra:");

      var batteryHeatHtml = (ctx.batteryHeat || ctx.batteryHeatTime || ctx.syncBatteryHeat) ? (
        '<div class="dep-subbox" data-bind="batteryHeatBox">' +
          '<div class="sec-hdr"><span class="sec-hdr-title">' + svgIcon("thermometer", "sec-ico") + "<span>" + self._h(t.batteryPreheat) + '</span></span><span class="badge hidden num" data-bind="batteryHeatSyncHint"></span></div>' +
          ((ctx.batteryHeat || ctx.batteryHeatTime)
            ? '<div class="btn-row">' +
                (ctx.batteryHeat ? '<button type="button" class="ctrl-btn" style="flex:1" data-action-id="battery_pack_heat_toggle" data-confirm-key="battery_pack_heat_toggle" data-bind="batteryHeatBtn"></button>' : "") +
                (ctx.batteryHeatTime ? '<label class="sr-only" for="lp-bat-heat-time">' + self._h(t.batteryPreheatTime) + '</label><input type="time" id="lp-bat-heat-time" inputmode="none" class="ctrl-input num" data-entity-input="' + self._h(ctx.batteryHeatTime.id) + '" data-uid="input:' + self._h(ctx.batteryHeatTime.id) + '">' : "") +
              "</div>"
            : "") +
          (ctx.syncBatteryHeat
            ? '<div class="btn-row"><button type="button" class="ctrl-btn" style="flex:1" data-action-id="sync_battery_heat_toggle" data-confirm-key="sync_battery_heat_toggle" data-bind="syncBatteryHeatBtn"></button></div>'
            : "") +
        "</div>"
      ) : "";

      var depDurHtml = ctx.depCliDur ? (
        '<div class="dep-subbox" data-bind="depCliDurBox">' +
          buildDurationChipsHtml(ctx.depCliDur, t.depPreheatDuration, "depCliDurText", "departure_preclimate_duration") +
        "</div>"
      ) : "";

      var depHtml = hasDepSection ? (
        '<div class="' + schedPanelCls("departure") + '" data-bind="depSurface" ' + schedPanelAttrs("departure") + ">" +
          '<div class="sec-hdr">' +
            '<span class="sec-hdr-title">' + svgIcon("calendar", "sec-ico") + "<span>" + self._h(t.departures) + "</span></span>" +
            '<span class="dep-hdr-badges">' +
              '<span class="badge hidden num" data-bind="depChargeHint"></span>' +
            "</span>" +
          "</div>" +
          depSummaryHtml +
          (ctx.depCliMode ? '<div class="field-row"><label class="field-lbl">' + self._h(t.depClimateMode) + '</label><select class="ctrl-select" data-entity-input="' + self._h(ctx.depCliMode.id) + '" data-uid="input:' + self._h(ctx.depCliMode.id) + '">' + depModeOptsHtml + "</select></div>" : "") +
          depDurHtml +
          (hasWeekDays
            ? '<div class="days-strip">' + ctx.weekDays.map(function (wd) {
                return '<button type="button" class="day-chip" data-day-chip="' + wd.slug + '" data-uid="day:' + wd.slug + '">' +
                  "<span>" + self._h(wd.letter) + '</span><span class="day-dot"></span><span class="day-time num" data-day-time="' + wd.slug + '"></span></button>';
              }).join("") + "</div>" + dayEditorHtml
            : "") +
          depSyncBtnsHtml +
          depExtrasHtml +
          batteryHeatHtml +
        "</div>"
      ) : "";

      var quickDepSummaryHtml = (ctx.nextDep || ctx.schedDep || ctx.depCliMode) ? (
        '<div class="dep-summary">' +
          (ctx.nextDep ? '<div class="dep-summary-row" role="button" tabindex="0" data-e="' + self._h(ctx.nextDep.id) + '"><span class="meta-inline">' + svgIcon("clock", "meta-ico") + "<span>" + self._h(t.nextDeparture) + '</span></span><span class="info-val num" data-bind="quickNextDepText"></span></div>' : "") +
          (ctx.schedDep ? '<div class="dep-summary-row" role="button" tabindex="0" data-e="' + self._h(ctx.schedDep.id) + '"><span class="meta-inline">' + svgIcon("calendar", "meta-ico") + "<span>" + self._h(t.onCar) + '</span></span><span class="info-val num" data-bind="quickSchedDepText"></span></div>' : "") +
          (ctx.depCliMode ? '<div class="dep-summary-row" role="button" tabindex="0" data-e="' + self._h(ctx.depCliMode.id) + '"><span class="meta-inline">' + svgIcon("fan", "meta-ico") + "<span>" + self._h(t.depClimateMode) + '</span></span><span class="info-val" data-bind="quickDepCliModeText"></span></div>' : "") +
        "</div>"
      ) : "";
      var quickDepDurHtml = ctx.quickDepCliDur ? (
        '<div class="dep-subbox" data-bind="quickDepCliDurBox">' +
          buildDurationChipsHtml(ctx.quickDepCliDur, t.depPreheatDuration, "quickDepCliDurText", "quick_departure_preclimate_duration") +
        "</div>"
      ) : "";
      var quickDepHtml = hasQuickDepSection ? (
        '<div class="' + schedPanelCls("quick") + '" data-bind="quickDepSurface" ' + schedPanelAttrs("quick") + ">" +
          '<div class="sec-hdr">' +
            '<span class="sec-hdr-title">' + svgIcon("clock", "sec-ico") + "<span>" + self._h(t.quickDeparture) + "</span></span>" +
            '<span class="dep-hdr-badges"><span class="badge hidden num" data-bind="quickDepChargeHint"></span></span>' +
          "</div>" +
          '<p class="quick-dep-note">' + self._h(t.quickDepartureNote) + "</p>" +
          quickDepSummaryHtml +
          ((ctx.quickDep || ctx.quickDepTime)
            ? '<div class="btn-row">' +
                (ctx.quickDep ? '<button type="button" class="ctrl-btn" style="flex:1" data-action-id="quick_departure_toggle" data-confirm-key="quick_departure_toggle" data-bind="quickDepBtn"></button>' : "") +
                (ctx.quickDepTime ? '<input type="time" inputmode="none" class="ctrl-input num" data-entity-input="' + self._h(ctx.quickDepTime.id) + '" data-uid="input:' + self._h(ctx.quickDepTime.id) + '">' : "") +
              "</div>"
            : "") +
          (ctx.applyDepBtn
            ? '<button type="button" class="ctrl-btn is-primary" data-action-id="quick_apply_departure_schedule" data-confirm-key="quick_apply_departure_schedule" data-bind="quickApplyDepBtn"></button>'
            : "") +
          quickDepDurHtml +
          quickDepExtrasHtml +
        "</div>"
      ) : "";

      var schedTabMeta = {
        charge: { icon: "bolt", label: t.scheduledCharging },
        departure: { icon: "calendar", label: t.departures },
        quick: { icon: "clock", label: t.quickDeparture },
      };
      var scheduleSwitcherHtml = hasScheduleSwitcher ? (
        '<div class="seg-switch schedule-switcher' + (schedulePanelCount === 3 ? " has-3-tabs" : "") + '" role="tablist" aria-label="' + self._h(t.scheduleTabsAriaLabel) + '">' +
          presentScheduleTabs.map(function (tab) {
            var meta = schedTabMeta[tab];
            var isSel = tab === initialSchedTab;
            return '<button type="button" class="seg-btn schedule-tab-btn' + (isSel ? " is-active" : "") + '" role="tab" id="lp-sched-tab-' + tab + '" data-schedule-tab="' + tab + '" data-uid="schedtab:' + tab + '" aria-selected="' + (isSel ? "true" : "false") + '"' + (isSel ? "" : ' tabindex="-1"') + ">" +
              svgIcon(meta.icon, "btn-ico") +
              "<span>" + self._h(meta.label) + "</span>" +
              (tab === "quick" ? '<span class="sched-tab-dot hidden" data-bind="quickTabDot" aria-hidden="true"></span>' : "") +
            "</button>";
          }).join("") +
        "</div>"
      ) : "";

      var scheduleStackHtml = (schedChgHtml || depHtml || quickDepHtml)
        ? '<div class="schedule-panels-stack">' + schedChgHtml + depHtml + quickDepHtml + "</div>"
        : "";
      var chargingHtml = '<section class="panel" data-panel="charging">' + liveChgHtml + scheduleSwitcherHtml + scheduleStackHtml + "</section>";

      // Panel 4: Security & Blueprint
      var tpmsCard = function (c) {
        var tpLabel = (t.tpmsLabels && t.tpmsLabels[c.pos]) ? t.tpmsLabels[c.pos] : c.label;
        var hdrHtml = '<span class="tpms-hdr">' + svgIcon("tire", "tpms-ico") + "<span>" + self._h(tpLabel) + "</span></span>";
        if (!c.p && !c.temp && !c.w) return '<div class="tpms-box" data-tpms="' + c.pos + '">' + hdrHtml + '<span class="tpms-press num">—</span></div>';
        var entRef = c.p ? c.p.id : (c.w ? c.w.id : c.temp.id);
        return '<div class="tpms-box" role="button" tabindex="0" data-e="' + self._h(entRef) + '" data-tpms="' + c.pos + '">' +
          hdrHtml +
          '<span class="tpms-press num" data-tpms-press="' + c.pos + '">—</span>' +
          '<span class="tpms-temp num" data-tpms-temp="' + c.pos + '"></span>' +
        "</div>";
      };

      var blueprintSvg = renderCarTopViewSvg(t);
      var carColor = resolveCardColor(cfg, ctx.items);
      var blueprintHtml =
        '<div class="surface">' +
          '<div class="sec-hdr"><span class="sec-hdr-title">' + svgIcon("tire", "sec-ico") + "<span>" + self._h(t.blueprintTitle) + "</span></span></div>" +
          '<div class="bp-stage" data-car-color="' + self._h(carColor) + '">' +
            '<div class="tpms-col">' + tpmsCard(ctx.tpmsCorners[0]) + tpmsCard(ctx.tpmsCorners[2]) + "</div>" +
            blueprintSvg +
            '<div class="tpms-col">' + tpmsCard(ctx.tpmsCorners[1]) + tpmsCard(ctx.tpmsCorners[3]) + "</div>" +
          "</div>" +
        "</div>";

      var closureBtns = [];
      if (ctx.lock) closureBtns.push('<button type="button" class="ctrl-btn" data-bind="secLockBtn" data-action-id="unlock"></button>');
      if (ctx.trunk) closureBtns.push('<button type="button" class="ctrl-btn" data-bind="secTrunkBtn" data-action-id="trunk_open"></button>');
      if (ctx.windowsCov) closureBtns.push('<button type="button" class="ctrl-btn" data-bind="secWindowsBtn" data-action-id="windows_open"></button>');
      if (ctx.ventWinBtn) closureBtns.push('<button type="button" class="ctrl-btn" data-action-id="vent_windows" data-confirm-key="vent_windows" data-bind="ventWinBtn"></button>');
      if (ctx.sunroofCov) closureBtns.push('<button type="button" class="ctrl-btn" data-bind="secSunroofBtn" data-action-id="sunroof_open"></button>');
      if (ctx.ventSunBtn) closureBtns.push('<button type="button" class="ctrl-btn" data-action-id="vent_sunroof" data-confirm-key="vent_sunroof" data-bind="ventSunBtn"></button>');

      var secActionBtns = [];
      if (ctx.alarmSw) secActionBtns.push('<button type="button" class="ctrl-btn" data-action-id="alarm_toggle" data-confirm-key="alarm_toggle" data-bind="alarmBtn"></button>');
      if (ctx.remoteStartBtn) secActionBtns.push('<button type="button" class="ctrl-btn" data-action-id="remote_start" data-confirm-key="remote_start" data-bind="remoteStartBtn"></button>');
      if (ctx.locateBtn) secActionBtns.push('<button type="button" class="ctrl-btn" data-action-id="locate_gps" data-confirm-key="locate_gps">' + svgIcon("gps", "btn-ico") + "<span>" + self._h(t.locateGps) + "</span></button>");
      if (ctx.flashBtn) secActionBtns.push('<button type="button" class="ctrl-btn" data-action-id="sec_flash_lights" data-confirm-key="flash_lights">' + svgIcon("lights", "btn-ico") + "<span>" + self._h(t.flashLights) + "</span></button>");

      var secCtrlHtml = (closureBtns.length || secActionBtns.length || ctx.tracker) ? (
        '<div class="surface">' +
          '<div class="sec-hdr"><span>' + self._h(t.securityControls) + "</span></div>" +
          '<div class="info-banner is-amber hidden" role="status" data-bind="secCarInUseBanner" hidden></div>' +
          (closureBtns.length
            ? '<div class="sec-group" data-security-group="closures">' +
                '<div class="sec-subhdr">' + svgIcon("lock", "sec-ico") + "<span>" + self._h(t.closuresGroup) + "</span></div>" +
                '<div class="btn-grid" style="margin-top:6px">' + closureBtns.join("") + "</div>" +
              "</div>"
            : "") +
          ((secActionBtns.length || ctx.tracker)
            ? '<div class="sec-group" data-security-group="security">' +
                '<div class="sec-subhdr">' + svgIcon("shield", "sec-ico") + "<span>" + self._h(t.securityGroup) + "</span></div>" +
                (secActionBtns.length ? '<div class="btn-grid" style="margin-top:6px">' + secActionBtns.join("") + "</div>" : "") +
                (ctx.tracker ? '<div class="info-row" style="margin-top:8px" role="button" tabindex="0" data-e="' + self._h(ctx.tracker.id) + '"><span class="meta-inline">' + svgIcon("pin", "meta-ico") + "<span>" + self._h(t.position) + '</span></span><span class="info-val" data-bind="trackerText"></span></div>' : "") +
              "</div>"
            : "") +
        "</div>"
      ) : "";

      var securityHtml = '<section class="panel" data-panel="security">' + blueprintHtml + secCtrlHtml + "</section>";

      // Dedicated Statistics Modal (rendered before confirmDialog for top-layer stacking)
      var kpiCellsHtml = [
        { cellBind: "chgTodayCell", valBind: "chgTodayVal", subBind: "chgTodaySub", period: "today", label: t.statsPeriodToday, ent: ctx.chgToday },
        { cellBind: "chgMonthCell", valBind: "chgMonthVal", subBind: "chgMonthSub", period: "month", label: t.statsPeriodMonth, ent: ctx.chgMonth },
        { cellBind: "chgYearCell", valBind: "chgYearVal", subBind: "chgYearSub", period: "year", label: t.statsPeriodYear, ent: ctx.chgYear },
        { cellBind: "chgStartCell", valBind: "chgStartVal", subBind: "chgStartSub", period: "from_start", label: t.statsPeriodFromStart, ent: ctx.chgFromStart },
      ].map(function (k) {
        var entAttr = k.ent ? (' role="button" tabindex="0" data-e="' + self._h(k.ent.id) + '"') : "";
        return '<div class="cons-cell" data-bind="' + k.cellBind + '" data-stats-period="' + k.period + '"' + entAttr + ">" +
          '<span class="cons-cell-lbl">' + self._h(k.label) + "</span>" +
          '<span class="cons-cell-val num" data-bind="' + k.valBind + '">—</span>' +
          '<span class="stats-cell-sub num hidden" data-bind="' + k.subBind + '"></span>' +
        "</div>";
      }).join("");

      var chgResetHtml = ctx.resetChargingBtn
        ? '<button type="button" class="stats-reset-btn" data-stats-reset="charging" data-bind="resetChargingBtn" title="' +
            self._h(t.statsResetTitle) + '" aria-label="' + self._h(t.statsResetTitle) + '">' +
            svgIcon("refresh", "btn-ico") + "<span>" + self._h(t.statsResetBtn) + "</span></button>"
        : "";

      var statsChartHtml =
        '<div class="stats-chart-box" data-bind="chartBox">' +
          '<div class="stats-chart-hdr">' +
            '<span class="stats-chart-title">' + self._h(t.statsChartAriaLabel) + "</span>" +
            '<div class="stats-chart-legend" data-bind="chartLegend"></div>' +
            '<div class="seg-switch stats-chart-seg" role="group">' +
              '<button type="button" class="seg-btn" data-stats-chart="7d" aria-pressed="false">' + self._h(t.statsChart7d) + "</button>" +
              '<button type="button" class="seg-btn" data-stats-chart="30d" aria-pressed="false">' + self._h(t.statsChart30d) + "</button>" +
              '<button type="button" class="seg-btn" data-stats-chart="12m" aria-pressed="false">' + self._h(t.statsChart12m) + "</button>" +
            "</div>" +
          "</div>" +
          '<div class="stats-chart-stage" data-bind="chartStage"></div>' +
          '<div class="stats-chart-tooltip num hidden" data-bind="chartTooltip" aria-live="polite"></div>' +
        "</div>";

      var statsChargingHtml = ctx.hasChargingStats ? (
        '<div class="surface stats-charging-section" data-bind="chargingSection">' +
          '<div class="stats-sec-hdr">' +
            '<span class="sec-hdr-title">' + svgIcon("bolt", "sec-ico") + "<span>" + self._h(t.statsChargingTitle) + "</span></span>" +
            '<div class="stats-sec-actions">' +
              '<div class="seg-switch stats-scope-seg" role="group">' +
                '<button type="button" class="seg-btn" data-stats-scope="all" aria-pressed="false">' + self._h(t.statsScopeAll) + "</button>" +
                '<button type="button" class="seg-btn" data-stats-scope="home" aria-pressed="false">' + self._h(t.homeEnergy) + "</button>" +
                '<button type="button" class="seg-btn" data-stats-scope="away" aria-pressed="false">' + self._h(t.awayEnergy) + "</button>" +
              "</div>" +
              chgResetHtml +
            "</div>" +
          "</div>" +
          '<div class="cons-grid stats-chg-grid">' + kpiCellsHtml + "</div>" +
          statsChartHtml +
        "</div>"
      ) : "";

      var consResetHtml = ctx.resetConsBtn
        ? '<button type="button" class="stats-reset-btn" data-stats-reset="consumption" data-bind="resetConsBtn" title="' +
            self._h(t.statsResetTitle) + '" aria-label="' + self._h(t.statsResetTitle) + '">' +
            svgIcon("refresh", "btn-ico") + "<span>" + self._h(t.statsResetBtn) + "</span></button>"
        : "";

      var statsConsHtml = ctx.hasAnyCons ? (
        '<div class="surface cons-section" data-bind="consSection">' +
          '<div class="stats-sec-hdr">' +
            '<span class="sec-hdr-title">' + svgIcon("gauge", "sec-ico") + "<span>" + self._h(t.avgConsumption) + "</span></span>" +
            consResetHtml +
          "</div>" +
          '<div class="cons-rows">' +
            buildConsRowHtml({
              rowBind: "consEvRow",
              hidden: !ctx.hasEvCons,
              iconName: "bolt",
              rowLabel: t.consEv,
              kind: "ev",
              u100Lbl: "kWh/100",
              uKmLbl: "kWh/km",
              b100: "consEvPer100Btn",
              bKm: "consEvPerKmBtn",
              toggleTitle: t.consUnitToggleTitle,
              cells: [
                { cellBind: "consEv50Cell", valBind: "consEv50Val", label: t.cons50, ent: ctx.avgEnergy50 },
                { cellBind: "consEv100Cell", valBind: "consEv100Val", subBind: "consEv100Sub", label: t.cons100, ent: ctx.evCons100 },
                { cellBind: "consEv1000Cell", valBind: "consEv1000Val", subBind: "consEv1000Sub", label: t.cons1000, ent: ctx.evCons1000 },
                { cellBind: "consEvStartCell", valBind: "consEvStartVal", subBind: "consEvStartSub", label: t.consFromStart, ent: ctx.evConsStart },
              ],
            }) +
            buildConsRowHtml({
              rowBind: "consHybridRow",
              hidden: !ctx.hasHybridCons,
              iconName: "flame",
              rowLabel: t.consHybrid,
              kind: "hybrid",
              u100Lbl: "L/100",
              uKmLbl: "km/L",
              b100: "consHybPer100Btn",
              bKm: "consHybPerKmBtn",
              toggleTitle: t.consUnitToggleTitle,
              cells: [
                { cellBind: "consHyb50Cell", valBind: "consHyb50Val", label: t.cons50, ent: ctx.avgFuel50 },
                { cellBind: "consHyb100Cell", valBind: "consHyb100Val", subBind: "consHyb100Sub", label: t.cons100, ent: ctx.hybCons100 },
                { cellBind: "consHyb1000Cell", valBind: "consHyb1000Val", subBind: "consHyb1000Sub", label: t.cons1000, ent: ctx.hybCons1000 },
                { cellBind: "consHybStartCell", valBind: "consHybStartVal", subBind: "consHybStartSub", label: t.consFromStart, ent: ctx.hybConsStart },
              ],
            }) +
          "</div>" +
        "</div>"
      ) : "";

      var statsEmptyHtml = (!ctx.hasChargingStats && !ctx.hasAnyCons)
        ? '<div class="surface stats-empty-card" data-bind="statsEmptyCard">' + self._h(t.statsNoData) + "</div>"
        : "";

      var statsDialogHtml =
        '<dialog class="stats-dialog" data-bind="statsDialog" aria-labelledby="lp-stats-title">' +
          '<div class="stats-dialog-header">' +
            '<h2 id="lp-stats-title" class="stats-dialog-title">' +
              svgIcon("chart", "sec-ico") +
              '<span data-bind="statsTitle">' + self._h(t.statsCardDefaultTitle) + "</span>" +
            "</h2>" +
            '<button type="button" class="stats-dialog-close" data-dialog-action="close-stats" aria-label="' + self._h(t.closeDialog) + '" title="' + self._h(t.closeDialog) + '">×</button>' +
          "</div>" +
          '<div class="stats-dialog-body">' +
            '<div class="error-banner hidden" role="alert" data-bind="statsErrorBanner">' +
              '<span data-bind="statsErrorText"></span>' +
              '<button type="button" class="error-dismiss" data-dismiss-error aria-label="Dismiss">×</button>' +
            "</div>" +
            statsChargingHtml +
            statsConsHtml +
            statsEmptyHtml +
          "</div>" +
        "</dialog>";

      var cockpitStatsHtml = "";
      if (ctx.chgToday || ctx.hasAnyCons) {
        var buildMirrorSlotHtml = function (slotBind, slotHidden, cellBind, valBind, iconName, label, ent) {
          var entAttr = ent ? (' role="button" tabindex="0" data-e="' + self._h(ent.id) + '"') : "";
          var slotAttrs = slotBind
            ? (' class="cockpit-stats-slot' + (slotHidden ? " hidden" : "") + '" data-stats-mirror="' + slotBind + '"' + (slotHidden ? " hidden" : ""))
            : ' class="cockpit-stats-slot"';
          return "<div" + slotAttrs + ">" +
            '<div class="cons-cell" data-stats-mirror="' + cellBind + '"' + entAttr + ">" +
              '<span class="cons-cell-lbl">' + svgIcon(iconName, "meta-ico") + "<span>" + self._h(label) + "</span></span>" +
              '<span class="cons-cell-val num" data-stats-mirror="' + valBind + '">—</span>' +
            "</div>" +
          "</div>";
        };
        var inlineSlots = [];
        if (ctx.chgToday) {
          inlineSlots.push(buildMirrorSlotHtml(null, false, "chgTodayCell", "chgTodayVal", "bolt", t.statsChargingTitle + " · " + t.statsPeriodToday, ctx.chgToday));
        }
        if (ctx.hasAnyCons) {
          inlineSlots.push(buildMirrorSlotHtml("consEvRow", !ctx.hasEvCons, "consEv50Cell", "consEv50Val", "gauge", t.consEv + " · " + t.cons50, ctx.avgEnergy50));
          inlineSlots.push(buildMirrorSlotHtml("consHybridRow", !ctx.hasHybridCons, "consHyb50Cell", "consHyb50Val", "flame", t.consHybrid + " · " + t.cons50, ctx.avgFuel50));
        }
        if (inlineSlots.length) {
          cockpitStatsHtml =
            '<section class="surface cockpit-stats-surface" data-bind="cockpitStatsSurface">' +
              '<div class="cockpit-stats-hdr">' +
                '<span class="sec-hdr-title">' + svgIcon("chart", "sec-ico") + "<span>" + self._h(t.statsCardDefaultTitle) + "</span></span>" +
                '<button type="button" class="cockpit-stats-open" data-action-id="open_stats" aria-label="' + self._h(t.statsExpandBtn) + '" title="' + self._h(t.statsExpandBtn) + '">' +
                  svgIcon("chart", "btn-ico") + "<span>" + self._h(t.statsExpandBtn) + "</span>" +
                "</button>" +
              "</div>" +
              '<div class="cockpit-stats-row">' + inlineSlots.join("") + "</div>" +
            "</section>";
        }
      }

      var maintRecallsHtml = ctx.hasRecalls ? (
        '<section class="surface" data-bind="maintRecallsSection">' +
          '<div class="maint-section-hdr">' +
            '<span class="maint-section-title">' + svgIcon("shield", "sec-ico") + "<span>" + self._h(t.maintRecallsTitle) + "</span></span>" +
            '<span class="badge" data-bind="maintRecallBadge"></span>' +
          "</div>" +
          '<p class="maint-summary-text" data-bind="maintRecallSummary"></p>' +
          '<p class="maint-helper-note hidden" data-bind="maintRecallWarnNote" hidden></p>' +
          '<ul class="maint-upgrades-list hidden" data-bind="maintRecallUpgrades" hidden></ul>' +
          '<div class="maint-meta-row">' +
            '<span>' + self._h(t.maintRecallLastCheck) + ': <strong class="num" data-bind="maintRecallLastCheckVal">—</strong></span>' +
            '<span data-bind="maintPortalLinkWrap"></span>' +
          "</div>" +
          '<p class="maint-provider-note" data-bind="maintProviderNote"></p>' +
          ((ctx.recallCheckSw || ctx.checkRecallsBtn)
            ? ('<div class="maint-actions-row">' +
                (ctx.recallCheckSw
                  ? '<button type="button" class="ctrl-btn" data-action-id="maint_recall_toggle" data-bind="maintRecallToggleBtn" aria-pressed="false"></button>'
                  : "") +
                (ctx.checkRecallsBtn
                  ? '<button type="button" class="ctrl-btn is-primary" data-action-id="maint_check_recalls" data-bind="maintCheckBtn">' + svgIcon("refresh", "btn-ico") + "<span>" + self._h(t.maintCheckNowBtn) + "</span></button>"
                  : "") +
              "</div>")
            : "") +
        "</section>"
      ) : "";

      var maintServiceHtml = ctx.hasService ? (
        '<section class="surface" data-bind="maintServiceSection">' +
          '<div class="maint-section-hdr">' +
            '<span class="maint-section-title">' + svgIcon("wrench", "sec-ico") + "<span>" + self._h(t.maintServiceTitle) + "</span></span>" +
            '<span class="badge" data-bind="maintServiceBadge"></span>' +
          "</div>" +
          '<div class="maint-prog-block" data-bind="maintKmRow">' +
            '<div class="maint-prog-hdr">' +
              '<span class="maint-prog-lbl">' + self._h(t.maintKmLabel) + "</span>" +
              '<span class="maint-prog-val num" data-bind="maintKmText">—</span>' +
            "</div>" +
            '<div class="maint-prog-track" data-bind="maintKmBarWrap"><div class="maint-prog-fill" data-bind="maintKmBar"></div></div>' +
          "</div>" +
          '<div class="maint-prog-block" data-bind="maintDaysRow">' +
            '<div class="maint-prog-hdr">' +
              '<span class="maint-prog-lbl">' + self._h(t.maintTimeLabel) + "</span>" +
              '<span class="maint-prog-val num" data-bind="maintDaysText">—</span>' +
            "</div>" +
            '<div class="maint-prog-track" data-bind="maintDaysBarWrap"><div class="maint-prog-fill" data-bind="maintDaysBar"></div></div>' +
          "</div>" +
          (ctx.recordServiceBtn
            ? ('<button type="button" class="ctrl-btn is-primary" data-action-id="maint_record_service" data-maint-record="1" data-bind="maintRecordBtn">' +
                svgIcon("check", "btn-ico") + "<span>" + self._h(t.maintRecordBtn) + "</span>" +
              "</button>" +
              '<p class="maint-helper-note hidden" data-bind="maintRecordDisabledNote" hidden>' + self._h(t.maintNoOdometerNote) + "</p>")
            : "") +
          '<details class="maint-settings" data-bind="maintSettings">' +
            '<summary class="maint-settings-summary">' + self._h(t.maintSettingsTitle) + "</summary>" +
            '<div class="maint-settings-grid">' +
              '<label class="maint-field"><span class="maint-field-lbl">' + self._h(t.maintFieldLastKm) + '</span><input type="number" class="ctrl-input num" data-maint-input="last_service_km" data-uid="maint:last_service_km" min="0" max="2000000" step="0.1"></label>' +
              '<label class="maint-field"><span class="maint-field-lbl">' + self._h(t.maintFieldLastDate) + '</span><input type="date" class="ctrl-input num" data-maint-input="last_service_date" data-uid="maint:last_service_date"></label>' +
              '<label class="maint-field"><span class="maint-field-lbl">' + self._h(t.maintFieldIntervalKm) + '</span><input type="number" class="ctrl-input num" data-maint-input="interval_km" data-uid="maint:interval_km" min="1000" max="100000" step="500"></label>' +
              '<label class="maint-field"><span class="maint-field-lbl">' + self._h(t.maintFieldIntervalMonths) + '</span><input type="number" class="ctrl-input num" data-maint-input="interval_months" data-uid="maint:interval_months" min="1" max="60" step="1"></label>' +
              '<label class="maint-field"><span class="maint-field-lbl">' + self._h(t.maintFieldWarnKm) + '</span><input type="number" class="ctrl-input num" data-maint-input="warn_km" data-uid="maint:warn_km" min="0" max="10000" step="100"></label>' +
              '<label class="maint-field"><span class="maint-field-lbl">' + self._h(t.maintFieldWarnDays) + '</span><input type="number" class="ctrl-input num" data-maint-input="warn_days" data-uid="maint:warn_days" min="0" max="180" step="1"></label>' +
            "</div>" +
            '<div class="maint-settings-footer">' +
              '<span class="maint-save-status hidden" data-bind="maintSaveStatus" hidden>' + self._h(t.maintSavedMsg) + "</span>" +
              '<button type="button" class="ctrl-btn is-primary" data-action-id="maint_save_settings" data-bind="maintSaveBtn">' + self._h(t.maintSaveBtn) + "</button>" +
            "</div>" +
          "</details>" +
        "</section>"
      ) : "";

      var maintDialogHtml = ctx.hasMaintenance ? (
        '<dialog class="stats-dialog maint-dialog" data-bind="maintDialog" aria-labelledby="lp-maint-title">' +
          '<div class="stats-dialog-header">' +
            '<h2 id="lp-maint-title" class="stats-dialog-title">' +
              svgIcon("wrench", "sec-ico") +
              '<span data-bind="maintTitle">' + self._h(t.maintDialogTitle) + "</span>" +
            "</h2>" +
            '<button type="button" class="stats-dialog-close" data-dialog-action="close-maint" aria-label="' + self._h(t.closeDialog) + '" title="' + self._h(t.closeDialog) + '">×</button>' +
          "</div>" +
          '<div class="stats-dialog-body">' +
            '<div class="error-banner hidden" role="alert" data-bind="maintErrorBanner" hidden>' +
              '<span data-bind="maintErrorText"></span>' +
              '<button type="button" class="error-dismiss" data-dismiss-error="maint" aria-label="Dismiss">×</button>' +
            "</div>" +
            maintRecallsHtml +
            maintServiceHtml +
          "</div>" +
        "</dialog>"
      ) : "";

      var leftColClass = cockpitStatsHtml ? "cockpit-left has-cockpit-stats" : "cockpit-left";
      return "<style>" + buildStyles() + "</style>" +
        '<ha-card data-layout="' + self._h(cfg.layout) + '">' +
          '<div class="cockpit-grid">' +
            '<div class="' + leftColClass + '">' + heroHtml + overviewHtml + cockpitStatsHtml + overviewExtrasHtml + "</div>" +
            '<div class="cockpit-right">' + tabsHtml + climateHtml + chargingHtml + securityHtml + "</div>" +
          "</div>" +
          statsDialogHtml +
          maintDialogHtml +
          buildConfirmDialogHtml(t, "lp-confirm-title") +
        "</ha-card>";
    }

    _applyBtnState(btn, label, actionId, confirmKey, variantClass, t, iconName) {
      if (!btn) return;
      btn.setAttribute("data-action-id", actionId);
      btn.setAttribute("data-confirm-key", confirmKey);
      var ico = iconName || (btn.getAttribute ? btn.getAttribute("data-icon") : "") || "";
      if (iconName) btn.setAttribute("data-icon", iconName);
      var isPending = this._pendingKeys.has(confirmKey);
      var isCooldown = !isPending && this._isInCooldown(confirmKey);
      var hasCooldownCfg = Object.prototype.hasOwnProperty.call(COOLDOWN_KEYS, confirmKey);
      var displayLabel = label;
      if (isPending && hasCooldownCfg) {
        displayLabel = (t && t.btnSending) ? t.btnSending : label;
      } else if (isCooldown) {
        displayLabel = (t && t.btnSent) ? t.btnSent : label;
      }

      btn.classList.remove("is-primary", "is-emerald", "is-glacier", "is-amber", "is-pending", "is-cooldown");
      if (variantClass) btn.classList.add(variantClass);
      if (isPending) btn.classList.add("is-pending");
      else if (isCooldown) btn.classList.add("is-cooldown");
      btn.disabled = isPending || isCooldown;

      var sig = ico + "|" + displayLabel;
      if (btn.getAttribute("data-btn-sig") !== sig) {
        btn.setAttribute("data-btn-sig", sig);
        btn.innerHTML = (ico ? svgIcon(ico, "btn-ico") : "") + "<span>" + this._h(displayLabel) + "</span>";
      }
    }

    _syncScheduleTabUi(root) {
      if (!root) return;
      var panels = root.querySelectorAll("[data-schedule-panel]");
      var present = [];
      for (var pi = 0; pi < panels.length; pi += 1) {
        var pName = panels[pi].getAttribute("data-schedule-panel");
        if (pName === "charge" || pName === "departure" || pName === "quick") {
          present.push(pName);
        }
      }
      var activeSched = present.indexOf(this._scheduleTab) >= 0
        ? this._scheduleTab
        : (present[0] || "charge");
      if (panels.length < 2) {
        for (var ui = 0; ui < panels.length; ui += 1) {
          panels[ui].classList.remove("is-schedule-hidden");
          panels[ui].removeAttribute("inert");
          panels[ui].setAttribute("aria-hidden", "false");
        }
      } else {
        for (var bi = 0; bi < panels.length; bi += 1) {
          var panelName = panels[bi].getAttribute("data-schedule-panel");
          var isHidden = panelName !== activeSched;
          panels[bi].classList.toggle("is-schedule-hidden", isHidden);
          if (isHidden) {
            panels[bi].setAttribute("inert", "");
            panels[bi].setAttribute("aria-hidden", "true");
          } else {
            panels[bi].removeAttribute("inert");
            panels[bi].setAttribute("aria-hidden", "false");
          }
        }
      }
      var btns = root.querySelectorAll("[data-schedule-tab]");
      for (var ti = 0; ti < btns.length; ti += 1) {
        var bName = btns[ti].getAttribute("data-schedule-tab");
        var isSel = bName === activeSched;
        btns[ti].classList.toggle("is-active", isSel);
        btns[ti].setAttribute("aria-selected", isSel ? "true" : "false");
        if (isSel) {
          btns[ti].removeAttribute("tabindex");
        } else {
          btns[ti].setAttribute("tabindex", "-1");
        }
      }
    }

    _applyBindings(hass, vm) {
      var scrollSnap = this._captureScroll();
      try {
        this._applyBindingsInner(hass, vm);
      } finally {
        this._restoreScroll(scrollSnap);
      }
    }

    _applyBindingsInner(hass, vm) {
      var root = this.shadowRoot;
      if (!root) return;
      var t = vm.t;
      var self = this;

      var nowMs = Date.now();
      var cmdStateAlive = (vm.cmdResult && !this._dead(vm.cmdResult.s)) ? vm.cmdResult.s : null;
      var schedWinAlive = Boolean(vm.schedWindow && vm.schedWindow.s && !this._dead(vm.schedWindow.s));
      var swAttrs = (vm.schedWindow && vm.schedWindow.s && vm.schedWindow.s.attributes) ? vm.schedWindow.s.attributes : {};
      var sdRawAttrs = (vm.schedDep && vm.schedDep.s && !this._dead(vm.schedDep.s) && vm.schedDep.s.attributes)
        ? vm.schedDep.s.attributes
        : {};
      var hasPending = typeof sdRawAttrs.has_pending_changes === "boolean" ? sdRawAttrs.has_pending_changes : null;
      var isSynced = typeof sdRawAttrs.synced_with_ha === "boolean" ? sdRawAttrs.synced_with_ha : null;

      this._pruneCooldowns(nowMs, cmdStateAlive, vm.lang, schedWinAlive, swAttrs, isSynced, hasPending);

      var haCard = root.querySelector("ha-card");
      if (haCard) haCard.setAttribute("data-layout", vm.cfg.layout);

      // Tabs & Panels
      var isDesktopFallback = this._activeTab === "overview";
      for (var i = 0; i < VALID_TABS.length; i += 1) {
        var tb = VALID_TABS[i];
        var tabBtn = root.querySelector('[data-tab="' + tb + '"]');
        var panelEl = root.querySelector('[data-panel="' + tb + '"]');
        var active = tb === this._activeTab;
        var fallbackActive = isDesktopFallback && tb === "security";
        if (tabBtn) {
          tabBtn.classList.toggle("is-active", active);
          tabBtn.classList.toggle("is-desktop-fallback", fallbackActive);
          tabBtn.setAttribute("aria-selected", active ? "true" : "false");
        }
        if (panelEl) {
          panelEl.classList.toggle("is-active", active);
          panelEl.classList.toggle("is-desktop-fallback", fallbackActive);
        }
      }
      var overviewExtras = root.querySelector('[data-bind="overviewExtras"]');
      if (overviewExtras) overviewExtras.classList.toggle("is-active", this._activeTab === "overview");
      this._syncScheduleTabUi(root);

      // Incremental warnings (avoids full DOM rebuild on transient alerts)
      var warns = Array.isArray(vm.warns) ? vm.warns : [];
      var nextWarnSig = warns.map(function (w) {
        var prefix = w.actionId ? ("act:" + w.actionId + ":" + (w.key || "")) : w.id;
        return prefix + ":" + (w.amber ? "1" : "0") + ":" + w.text;
      }).join("|");
      var warnsRow = root.querySelector('[data-bind="warnsRow"]');
      if (warnsRow && nextWarnSig !== this._lastWarnSig) {
        this._lastWarnSig = nextWarnSig;
        if (warns.length) {
          warnsRow.innerHTML = warns.map(function (w) {
            if (w.actionId) {
              return '<button type="button" class="warn-chip warn-chip--action' + (w.amber ? " is-amber" : "") + '" data-action-id="' +
                self._h(w.actionId) + '">' + self._h(w.text) + "</button>";
            }
            return '<div class="warn-chip' + (w.amber ? " is-amber" : "") + '" role="button" tabindex="0" data-e="' +
              self._h(w.id) + '">' + self._h(w.text) + "</div>";
          }).join("");
          warnsRow.classList.remove("hidden");
          warnsRow.hidden = false;
        } else {
          warnsRow.innerHTML = "";
          warnsRow.classList.add("hidden");
          warnsRow.hidden = true;
        }
      }

      // Hero
      var heroImg = root.querySelector('[data-bind="heroImg"]');
      if (heroImg) {
        var imgUrl = resolveHeroImage(vm.cfg, vm.items);
        if (heroImg.getAttribute("src") !== imgUrl) heroImg.setAttribute("src", imgUrl);
      }
      var heroTitle = root.querySelector('[data-bind="heroTitle"]');
      if (heroTitle) heroTitle.textContent = vm.title;

      var chgInfo = resolveSocChargingState(vm, {
        isOn: this._isOn.bind(this),
        num: this._num.bind(this),
        dead: this._dead.bind(this),
      });
      var isCharging = chgInfo.isCharging;
      var isFastCharge = chgInfo.isFast;
      var cliActive = Boolean(vm.climate && !this._dead(vm.climate.s) && vm.climate.s.state !== "off");
      var heroBadge = root.querySelector('[data-bind="heroStateBadge"]');
      if (heroBadge) {
        if (isCharging) {
          heroBadge.classList.remove("hidden", "is-glacier");
          heroBadge.classList.add("is-emerald");
          heroBadge.textContent = (vm.chgPower && !this._dead(vm.chgPower.s) && this._num(vm.chgPower.s) > 0)
            ? t.charging + " · " + this._disp(vm.chgPower.s)
            : t.charging;
        } else if (cliActive) {
          heroBadge.classList.remove("hidden", "is-emerald");
          heroBadge.classList.add("is-glacier");
          heroBadge.textContent = t.climateOn;
        } else {
          heroBadge.classList.add("hidden");
          heroBadge.classList.remove("is-emerald", "is-glacier");
          heroBadge.textContent = "";
        }
      }

      var online = !vm.conn || (vm.conn.s && vm.conn.s.state === "on");
      var connDot = root.querySelector('[data-bind="connDot"]');
      if (connDot) {
        connDot.classList.toggle("is-online", online);
        connDot.classList.toggle("is-offline", Boolean(vm.conn && vm.conn.s && vm.conn.s.state === "off"));
      }
      var statusParts = [online ? t.online : t.offline];
      if (vm.atHome && !this._dead(vm.atHome.s)) {
        statusParts.push(this._isOn(vm.atHome) ? t.atHome : t.away);
      }
      if (vm.awake && !this._dead(vm.awake.s) && this._isOn(vm.awake)) {
        statusParts.push(t.awake);
      }
      var statusText = root.querySelector('[data-bind="statusText"]');
      if (statusText) statusText.textContent = statusParts.join(" · ");

      // SoC ring & accessible <progress>
      var socBtn = root.querySelector('[data-bind="socBtn"]');
      if (socBtn) {
        socBtn.classList.toggle("is-charging", Boolean(isCharging));
        socBtn.classList.toggle("is-fast-charge", Boolean(isFastCharge));
      }
      var socPulse = root.querySelector('[data-bind="socPulse"]');
      if (socPulse) socPulse.classList.toggle("hidden", !isCharging);
      var socModeSlide = root.querySelector('[data-bind="socModeSlide"]');
      if (socModeSlide) socModeSlide.classList.toggle("hidden", !isCharging);
      var socChgIco = root.querySelector('[data-bind="socChgIco"]');
      if (socChgIco) socChgIco.classList.toggle("hidden", !isCharging);
      var modeKey = isFastCharge ? "fast" : "normal";
      var icoName = isFastCharge ? "fast_charge" : "bolt";
      var socModeIco = root.querySelector('[data-bind="socModeIco"]');
      if (socModeIco && socModeIco.getAttribute("data-mode") !== modeKey) {
        socModeIco.setAttribute("data-mode", modeKey);
        socModeIco.innerHTML = svgIcon(icoName, "soc-mode-ico");
      }
      if (socChgIco && socChgIco.getAttribute("data-mode") !== modeKey) {
        socChgIco.setAttribute("data-mode", modeKey);
        socChgIco.innerHTML = svgIcon(icoName, "soc-bolt");
      }
      var socModeLbl = root.querySelector('[data-bind="socModeLbl"]');
      if (socModeLbl) socModeLbl.textContent = isFastCharge ? "DC" : "AC";
      if (vm.bat) {
        var batNum = this._num(vm.bat.s);
        var pct = batNum === null ? 0 : Math.max(0, Math.min(100, batNum));
        var pctText = batNum === null ? "—" : Math.round(pct) + "%";
        var socText = root.querySelector('[data-bind="socText"]');
        if (socText) socText.textContent = pctText;
        var socAria = pctText + (isCharging ? " · " + (isFastCharge ? t.chargingFast : t.chargingNormal) : "");
        if (socBtn) socBtn.setAttribute("aria-label", socAria);
        var socProg = root.querySelector('[data-bind="socProgress"]');
        if (socProg) {
          socProg.setAttribute("value", String(Math.round(pct)));
          socProg.setAttribute("aria-label", socAria);
        }
        var socRing = root.querySelector("[data-soc-ring]");
        if (socRing) {
          var circ = 138.23;
          var offset = circ * (1 - pct / 100);
          var isLow = !isCharging && pct <= 15;
          var isWarn = !isCharging && pct > 15 && pct <= 30;
          var gradSuffix = isLow ? "-low" : (isWarn ? "-warn" : "-ok");
          socRing.setAttribute("stroke-dashoffset", offset.toFixed(2));
          socRing.setAttribute("stroke", "url(#" + this._socGradPrefix + gradSuffix + ")");
          socRing.classList.toggle("is-low", isLow);
          socRing.classList.toggle("is-warn", isWarn);
        }
      }

      // Hero subtitle (never VIN or GPS)
      var subParts = [];
      if (vm.lock && !this._dead(vm.lock.s)) {
        subParts.push(vm.lock.s.state === "locked" ? t.locked : t.unlocked);
      }
      if (vm.climate && !this._dead(vm.climate.s)) {
        var cliOn = vm.climate.s.state !== "off";
        var cTemp = vm.climate.s.attributes && vm.climate.s.attributes.temperature;
        subParts.push(cliOn ? (t.climateOn + (cTemp ? " " + cTemp + "°C" : "")) : t.climateOff);
      }
      if (vm.odo && !this._dead(vm.odo.s)) {
        subParts.push(this._disp(vm.odo.s));
      } else if (vm.plug && !this._dead(vm.plug.s)) {
        subParts.push(this._isOn(vm.plug) ? t.plugged : t.unplugged);
      }
      var heroSub = root.querySelector('[data-bind="heroSub"]');
      if (heroSub) heroSub.textContent = subParts.join(" · ");

      // Error banners (main card + stats modal top-layer)
      var errBanner = root.querySelector('[data-bind="errorBanner"]');
      var errText = root.querySelector('[data-bind="errorText"]');
      if (errBanner && errText) {
        errBanner.classList.toggle("hidden", !this._errorMsg);
        errText.textContent = this._errorMsg || "";
      }
      var statsErrBanner = root.querySelector('[data-bind="statsErrorBanner"]');
      var statsErrText = root.querySelector('[data-bind="statsErrorText"]');
      if (statsErrBanner && statsErrText) {
        statsErrBanner.classList.toggle("hidden", !this._errorMsg);
        statsErrText.textContent = this._errorMsg || "";
      }

      // Overview 2x2 Metrics
      var evCard = root.querySelector('[data-bind="mEvCard"]');
      var evVal = root.querySelector('[data-bind="mEvVal"]');
      if (evCard && vm.evRange) evCard.setAttribute("data-e", vm.evRange.id);
      if (evVal) evVal.textContent = (vm.evRange && !this._dead(vm.evRange.s)) ? this._disp(vm.evRange.s) : "—";
      var evBarWrap = root.querySelector('[data-bind="mEvBarWrap"]');
      var evBar = root.querySelector('[data-bind="mEvBar"]');
      if (evBarWrap && evBar) {
        var evNum = vm.evRange ? this._num(vm.evRange.s) : null;
        var wltpNum = vm.wltpRange ? this._num(vm.wltpRange.s) : null;
        if (evNum !== null && wltpNum !== null && wltpNum > 0) {
          evBarWrap.classList.remove("hidden");
          evBar.style.setProperty("width", Math.min(100, Math.max(0, (evNum / wltpNum) * 100)).toFixed(0) + "%");
        } else {
          evBarWrap.classList.add("hidden");
        }
      }

      var rangeTarget = vm.totalRange || vm.fuelRange;
      var fuelCard = root.querySelector('[data-bind="mFuelCard"]');
      var fuelLbl = root.querySelector('[data-bind="mFuelLbl"]');
      var fuelVal = root.querySelector('[data-bind="mFuelVal"]');
      if (fuelCard && rangeTarget) fuelCard.setAttribute("data-e", rangeTarget.id);
      if (fuelLbl) fuelLbl.textContent = (rangeTarget && rangeTarget.key === "total_range") ? t.totalRange : t.fuelRange;
      if (fuelVal) fuelVal.textContent = (rangeTarget && !this._dead(rangeTarget.s)) ? this._disp(rangeTarget.s) : "—";

      var chgCard = root.querySelector('[data-bind="mChgCard"]');
      var chgVal = root.querySelector('[data-bind="mChgVal"]');
      var chgOut = t.idle;
      var chgEntId = null;
      if (isCharging) {
        if (vm.chgPower && !this._dead(vm.chgPower.s) && this._num(vm.chgPower.s) > 0) {
          chgOut = this._disp(vm.chgPower.s);
          chgEntId = vm.chgPower.id;
        } else {
          chgOut = t.charging;
          chgEntId = vm.chgSwitch ? vm.chgSwitch.id : (vm.chgStatus ? vm.chgStatus.id : null);
        }
      } else if (vm.chgStatus && !this._dead(vm.chgStatus.s)) {
        chgOut = vm.chgStatus.s.state;
        chgEntId = vm.chgStatus.id;
      } else if (vm.plug && !this._dead(vm.plug.s)) {
        chgOut = this._isOn(vm.plug) ? t.plugged : t.unplugged;
        chgEntId = vm.plug.id;
      }
      if (chgCard && chgEntId) chgCard.setAttribute("data-e", chgEntId);
      if (chgVal) chgVal.textContent = chgOut;

      var odoCard = root.querySelector('[data-bind="mOdoCard"]');
      var odoLbl = root.querySelector('[data-bind="mOdoLbl"]');
      var odoVal = root.querySelector('[data-bind="mOdoVal"]');
      if (vm.odo && !this._dead(vm.odo.s)) {
        if (odoCard) odoCard.setAttribute("data-e", vm.odo.id);
        if (odoLbl) odoLbl.textContent = t.odometer;
        if (odoVal) odoVal.textContent = this._disp(vm.odo.s);
      } else if (vm.nextDep && !this._dead(vm.nextDep.s)) {
        if (odoCard) odoCard.setAttribute("data-e", vm.nextDep.id);
        if (odoLbl) odoLbl.textContent = t.nextDeparture;
        if (odoVal) odoVal.textContent = vm.nextDep.s.state;
      } else if (vm.plug && !this._dead(vm.plug.s)) {
        if (odoCard) odoCard.setAttribute("data-e", vm.plug.id);
        if (odoLbl) odoLbl.textContent = t.cable;
        if (odoVal) odoVal.textContent = this._isOn(vm.plug) ? t.plugged : t.unplugged;
      }

      var carInUse = Boolean(
        (vm.climate && vm.climate.s && vm.climate.s.attributes && vm.climate.s.attributes.car_in_use === true) ||
        (vm.hvActive && vm.hvActive.s && vm.hvActive.s.attributes && vm.hvActive.s.attributes.car_in_use === true)
      );
      var applyCarInUseState = function (btn, isWide, isPending) {
        if (!btn) return;
        btn.disabled = Boolean(isPending) || carInUse;
        btn.classList.toggle("is-car-in-use", carInUse);
        btn.setAttribute("aria-disabled", btn.disabled ? "true" : "false");
        if (isWide) {
          if (carInUse) {
            btn.setAttribute("data-in-use-label", t.inUseShort);
          } else {
            btn.removeAttribute("data-in-use-label");
          }
        }
      };
      var bindDurationChips = function (ent, textBind, actionId, gateCarInUse) {
        if (!ent) return;
        var curDur = self._num(ent.s);
        var txtEl = root.querySelector('[data-bind="' + textBind + '"]');
        if (txtEl) txtEl.textContent = curDur === null ? "—" : Math.round(curDur) + " min";
        var chips = root.querySelectorAll('[data-action-id="' + actionId + '"]');
        for (var ci = 0; ci < chips.length; ci += 1) {
          var vNum = parseFloat(chips[ci].getAttribute("data-value"));
          var isAct = curDur !== null && Math.round(curDur) === Math.round(vNum);
          chips[ci].classList.toggle("is-active", isAct);
          chips[ci].setAttribute("aria-pressed", isAct ? "true" : "false");
          if (gateCarInUse) applyCarInUseState(chips[ci], false, false);
        }
      };

      // Overview Quick Dock + Security Action Buttons (synchronized confirmation keys!)
      if (vm.lock) {
        var isLocked = vm.lock.s && vm.lock.s.state === "locked";
        this._applyBtnState(
          root.querySelector('[data-bind="quickLockBtn"]'),
          isLocked ? t.unlock : t.lock,
          isLocked ? "quick_unlock" : "quick_lock_now",
          isLocked ? "unlock" : "lock_now",
          isLocked ? "" : "is-emerald",
          t,
          isLocked ? "unlock" : "lock"
        );
        this._applyBtnState(
          root.querySelector('[data-bind="secLockBtn"]'),
          isLocked ? t.unlock : t.lock,
          isLocked ? "unlock" : "lock_now",
          isLocked ? "unlock" : "lock_now",
          isLocked ? "" : "is-emerald",
          t,
          isLocked ? "unlock" : "lock"
        );
      }
      if (vm.climate) {
        var qCliBtn = root.querySelector('[data-bind="quickClimateBtn"]');
        var cTogBtn = root.querySelector('[data-bind="climateToggleBtn"]');
        this._applyBtnState(
          qCliBtn,
          cliActive ? t.climateOn : t.climateOff,
          "climate_quick",
          "climate_toggle",
          cliActive ? "is-glacier" : "",
          t,
          "fan"
        );
        this._applyBtnState(
          cTogBtn,
          cliActive ? t.climateOn : t.climateOff,
          "climate_toggle",
          "climate_toggle",
          cliActive ? "is-glacier" : "",
          t,
          "fan"
        );
        if (qCliBtn) qCliBtn.classList.toggle("is-spinning", cliActive);
        if (cTogBtn) cTogBtn.classList.toggle("is-spinning", cliActive);
      }
      if (vm.trunk) {
        var trunkClosed = vm.trunk.s && vm.trunk.s.state === "closed";
        this._applyBtnState(
          root.querySelector('[data-bind="quickTrunkBtn"]'),
          t.trunk + ": " + (trunkClosed ? t.openCmd : t.closeCmd),
          trunkClosed ? "quick_trunk_open" : "quick_trunk_close",
          trunkClosed ? "trunk_open" : "trunk_close",
          trunkClosed ? "" : "is-amber",
          t,
          "trunk"
        );
        this._applyBtnState(
          root.querySelector('[data-bind="secTrunkBtn"]'),
          t.trunk + ": " + (trunkClosed ? t.openCmd : t.closeCmd),
          trunkClosed ? "trunk_open" : "trunk_close",
          trunkClosed ? "trunk_open" : "trunk_close",
          trunkClosed ? "" : "is-amber",
          t,
          "trunk"
        );
      }
      if (vm.windowsCov) {
        var winClosed = vm.windowsCov.s && vm.windowsCov.s.state === "closed";
        this._applyBtnState(
          root.querySelector('[data-bind="secWindowsBtn"]'),
          t.windows + ": " + (winClosed ? t.openCmd : t.closeCmd),
          winClosed ? "windows_open" : "windows_close",
          winClosed ? "windows_open" : "windows_close",
          winClosed ? "" : "is-glacier",
          t,
          "window"
        );
      }
      if (vm.sunroofCov) {
        var sunClosed = vm.sunroofCov.s && vm.sunroofCov.s.state === "closed";
        this._applyBtnState(
          root.querySelector('[data-bind="secSunroofBtn"]'),
          t.sunroof + ": " + (sunClosed ? t.openCmd : t.closeCmd),
          sunClosed ? "sunroof_open" : "sunroof_close",
          sunClosed ? "sunroof_open" : "sunroof_close",
          sunClosed ? "" : "is-glacier",
          t,
          "sunroof"
        );
      }
      this._applyBtnState(root.querySelector('[data-bind="ventWinBtn"]'), t.ventWindows, "vent_windows", "vent_windows", "", t, "window");
      this._applyBtnState(root.querySelector('[data-bind="ventSunBtn"]'), t.ventSunroof, "vent_sunroof", "vent_sunroof", "", t, "sunroof");
      this._applyBtnState(root.querySelector('[data-bind="remoteStartBtn"]'), t.remoteStart, "remote_start", "remote_start", "", t, "bolt");
      if (vm.alarmSw) {
        var alarmOn = this._isOn(vm.alarmSw);
        this._applyBtnState(
          root.querySelector('[data-bind="alarmBtn"]'),
          t.alarm + ": " + (alarmOn ? t.on : t.off),
          "alarm_toggle",
          "alarm_toggle",
          alarmOn ? "is-emerald" : "",
          t,
          "shield"
        );
      }

      var wakeBtns = root.querySelectorAll('[data-action-id="wake_car"]');
      for (var wbi = 0; wbi < wakeBtns.length; wbi += 1) {
        this._applyBtnState(wakeBtns[wbi], t.wakeCar, "wake_car", "wake_car", "", t, "wake");
      }
      this._applyBtnState(root.querySelector('[data-action-id="refresh_location"]'), t.refreshLoc, "refresh_location", "refresh_location", "", t, "refresh");
      this._applyBtnState(root.querySelector('[data-action-id="refresh_full"]'), t.refreshFull, "refresh_full", "refresh_full", "", t, "refresh");
      this._applyBtnState(root.querySelector('[data-panel="overview"] [data-action-id="flash_lights"]'), t.flashLights, "flash_lights", "flash_lights", "", t, "lights");
      this._applyBtnState(root.querySelector('[data-panel="security"] [data-action-id="sec_flash_lights"]'), t.flashLights, "sec_flash_lights", "flash_lights", "", t, "lights");
      this._applyBtnState(root.querySelector('[data-panel="security"] [data-action-id="locate_gps"]'), t.locateGps, "locate_gps", "locate_gps", "", t, "gps");

      var secCarInUseBanner = root.querySelector('[data-bind="secCarInUseBanner"]');
      if (secCarInUseBanner) {
        secCarInUseBanner.textContent = t.carInUseBanner;
        secCarInUseBanner.classList.toggle("hidden", !carInUse);
        secCarInUseBanner.hidden = !carInUse;
      }
      var gateBtn = function (selector, isWide, primaryKey, altMap) {
        var el = root.querySelector(selector);
        if (!el) return;
        var key = primaryKey || el.getAttribute("data-confirm-key") || "";
        var altKey = altMap && key ? altMap[key] : null;
        var busy = Boolean(
          (key && (self._pendingKeys.has(key) || self._isInCooldown(key))) ||
          (altKey && (self._pendingKeys.has(altKey) || self._isInCooldown(altKey)))
        );
        applyCarInUseState(el, isWide, busy);
      };
      var lockPendingKey = vm.lock ? ((vm.lock.s && vm.lock.s.state === "locked") ? "unlock" : "lock_now") : null;
      var trunkPendingKey = vm.trunk ? ((vm.trunk.s && vm.trunk.s.state === "closed") ? "trunk_open" : "trunk_close") : null;
      var winPendingKey = vm.windowsCov ? ((vm.windowsCov.s && vm.windowsCov.s.state === "closed") ? "windows_open" : "windows_close") : null;
      var sunPendingKey = vm.sunroofCov ? ((vm.sunroofCov.s && vm.sunroofCov.s.state === "closed") ? "sunroof_open" : "sunroof_close") : null;

      // Gate rendered buttons via root selectors even when vm.* entities are temporarily absent.
      gateBtn('[data-bind="quickLockBtn"]', true, lockPendingKey, { unlock: "quick_unlock", lock_now: "quick_lock_now" });
      gateBtn('[data-bind="quickClimateBtn"]', true, "climate_toggle");
      gateBtn('[data-bind="quickTrunkBtn"]', false, trunkPendingKey, { trunk_open: "quick_trunk_open", trunk_close: "quick_trunk_close" });
      gateBtn('[data-panel="overview"] [data-action-id="flash_lights"]', false, "flash_lights");

      gateBtn('[data-bind="secLockBtn"]', true, lockPendingKey);
      gateBtn('[data-bind="secTrunkBtn"]', true, trunkPendingKey);
      gateBtn('[data-bind="secWindowsBtn"]', true, winPendingKey);
      gateBtn('[data-bind="ventWinBtn"]', true, "vent_windows");
      gateBtn('[data-bind="secSunroofBtn"]', true, sunPendingKey);
      gateBtn('[data-bind="ventSunBtn"]', true, "vent_sunroof");
      gateBtn('[data-bind="alarmBtn"]', true, "alarm_toggle");
      gateBtn('[data-bind="remoteStartBtn"]', true, "remote_start");
      gateBtn('[data-panel="security"] [data-action-id="locate_gps"]', true, "locate_gps");
      gateBtn('[data-panel="security"] [data-action-id="sec_flash_lights"]', true, "flash_lights");

      // Overview Footer & Extra rows
      var freshEl = root.querySelector('[data-bind="freshnessText"]');
      if (freshEl) {
        freshEl.textContent = vm.carUpdated && !this._dead(vm.carUpdated.s)
          ? t.updated + ": " + formatTimestamp(vm.carUpdated.s.state, vm.lang)
          : t.updated + ": —";
      }
      var outcome = formatCommandOutcome(cmdStateAlive, this._lastCmdFeedback, vm.lang, nowMs);
      var cmdBadge = root.querySelector('[data-bind="cmdResultBadge"]');
      if (cmdBadge) {
        if (outcome) {
          cmdBadge.classList.remove("hidden");
          cmdBadge.hidden = false;
          cmdBadge.classList.toggle("is-emerald", Boolean(outcome.ok));
          cmdBadge.classList.toggle("is-coral", !outcome.ok);
          cmdBadge.textContent = outcome.text;
        } else {
          cmdBadge.classList.add("hidden");
          cmdBadge.hidden = true;
          cmdBadge.classList.remove("is-emerald", "is-coral");
          cmdBadge.textContent = "";
        }
      }
      this._clearCmdTtlTimer();
      if (this.isConnected !== false && outcome && outcome.ok && Number.isFinite(outcome.tsMs)) {
        var ttlDelay = Math.max(50, CMD_SUCCESS_TTL_MS - (nowMs - outcome.tsMs) + 50);
        this._cmdTtlTimer = setTimeout(function () {
          self._cmdTtlTimer = null;
          if (self._hass && self.isConnected !== false) {
            self._render(self._hass);
          }
        }, ttlDelay);
        if (this._cmdTtlTimer && typeof this._cmdTtlTimer.unref === "function") {
          this._cmdTtlTimer.unref();
        }
      }
      var autoUpdatesBtn = root.querySelector('[data-bind="autoUpdatesBtn"]');
      if (autoUpdatesBtn && vm.autoUpdatesSw) {
        var auOn = this._isOn(vm.autoUpdatesSw);
        this._applyBtnState(autoUpdatesBtn, t.autoUpdates + ": " + (auOn ? t.on : t.off), "auto_updates_toggle", "auto_updates_toggle", auOn ? "is-emerald" : "", t, "refresh");
        autoUpdatesBtn.setAttribute("aria-pressed", auOn ? "true" : "false");
      }
      var extraValEls = root.querySelectorAll("[data-extra-entity]");
      for (var ex = 0; ex < extraValEls.length; ex += 1) {
        var rowEl = extraValEls[ex];
        var eid = rowEl.getAttribute("data-extra-entity");
        var es = hass.states[eid];
        var nmEl = rowEl.querySelector("[data-extra-name]");
        var vlEl = rowEl.querySelector("[data-extra-val]");
        if (nmEl && es) {
          var rawNm = (es.attributes && es.attributes.friendly_name) ? es.attributes.friendly_name : eid;
          nmEl.textContent = rawNm.replace(vm.deviceRe, "").trim() || eid;
        }
        if (vlEl) vlEl.textContent = es ? this._disp(es) : "—";
      }

      // Climate details
      var carInUseBanner = root.querySelector('[data-bind="carInUseBanner"]');
      if (carInUseBanner) {
        carInUseBanner.textContent = t.carInUseBanner;
        carInUseBanner.classList.toggle("hidden", !carInUse);
        carInUseBanner.hidden = !carInUse;
      }
      var cliPanel = root.querySelector('[data-panel="climate"]');
      if (vm.climate) {
        var tt = vm.climate.s.attributes && vm.climate.s.attributes.temperature;
        var ttEl = root.querySelector('[data-bind="targetTempText"]');
        if (ttEl) ttEl.textContent = (typeof tt === "number") ? tt.toFixed(1) + " °C" : "—";
      }
      applyCarInUseState(root.querySelector('[data-bind="climateToggleBtn"]'), true, this._pendingKeys.has("climate_toggle"));
      if (cliPanel) {
        applyCarInUseState(cliPanel.querySelector('[data-action-id="temp_down"]'), false, false);
        applyCarInUseState(cliPanel.querySelector('[data-action-id="temp_up"]'), false, false);
      }
      var stl = root.querySelector('[data-bind="setTempLText"]');
      if (stl && vm.setTempL) stl.textContent = t.leftZone + ": " + (this._dead(vm.setTempL.s) ? "—" : this._disp(vm.setTempL.s));
      var str = root.querySelector('[data-bind="setTempRText"]');
      if (str && vm.setTempR) str.textContent = t.rightZone + ": " + (this._dead(vm.setTempR.s) ? "—" : this._disp(vm.setTempR.s));
      var apBadge = root.querySelector('[data-bind="airPurifBadge"]');
      if (apBadge) apBadge.classList.toggle("hidden", !this._isOn(vm.airPurif));

      bindDurationChips(vm.cliDur, "cliDurText", "climate_duration", true);

      var coolBtn = root.querySelector('[data-bind="coolAllBtn"]');
      if (coolBtn) {
        coolBtn.classList.toggle("is-glacier", this._isOn(vm.coolSwitch));
        applyCarInUseState(coolBtn, true, false);
      }
      var heatBtn = root.querySelector('[data-bind="heatAllBtn"]');
      if (heatBtn) {
        heatBtn.classList.toggle("is-amber", this._isOn(vm.heatSwitch));
        applyCarInUseState(heatBtn, true, false);
      }

      for (var di = 0; di < vm.defrostEntities.length; di += 1) {
        var df = vm.defrostEntities[di];
        var dBtn = root.querySelector('[data-defrost-btn="' + df.key + '"]');
        if (dBtn) {
          dBtn.classList.toggle("is-amber", this._isOn(df.ent));
          applyCarInUseState(dBtn, true, false);
        }
      }

      for (var si = 0; si < vm.seatDefs.length; si += 1) {
        var sd = vm.seatDefs[si];
        var hBtn = root.querySelector('[data-seat-btn="' + sd.slug + '_heat"]');
        if (hBtn) {
          hBtn.classList.toggle("is-amber", this._isOn(sd.heat));
          applyCarInUseState(hBtn, false, false);
        }
        var vBtn = root.querySelector('[data-seat-btn="' + sd.slug + '_vent"]');
        if (vBtn) {
          vBtn.classList.toggle("is-glacier", this._isOn(sd.vent));
          applyCarInUseState(vBtn, false, false);
        }
      }

      var rcTxt = root.querySelector('[data-bind="rearCenterText"]');
      if (rcTxt) {
        var rcParts = [];
        if (vm.rearCenterHeat && !this._dead(vm.rearCenterHeat.s)) rcParts.push(t.heat + " " + vm.rearCenterHeat.s.state);
        if (vm.rearCenterVent && !this._dead(vm.rearCenterVent.s)) rcParts.push(t.vent + " " + vm.rearCenterVent.s.state);
        rcTxt.textContent = rcParts.length ? rcParts.join(" · ") : "0";
      }

      // Charging & Departures
      var cableBadge = root.querySelector('[data-bind="cableBadge"]');
      if (cableBadge) {
        var plugged = this._isOn(vm.plug);
        cableBadge.textContent = vm.plug ? (plugged ? t.plugged : t.unplugged) : "";
        cableBadge.classList.toggle("is-emerald", plugged);
      }
      var chgToggleBtn = root.querySelector('[data-bind="chgToggleBtn"]');
      if (chgToggleBtn && vm.chgSwitch) {
        var chgSwOn = this._isOn(vm.chgSwitch);
        this._applyBtnState(chgToggleBtn, chgSwOn ? t.stopCharging : t.startCharging, "charging_toggle", "charging_toggle", chgSwOn ? "is-emerald" : "", t, "bolt");
      }
      var flowTrack = root.querySelector('[data-bind="chgFlowTrack"]');
      if (flowTrack) flowTrack.classList.toggle("hidden", !isCharging);

      var setStat = function (bind, ent) {
        var el = root.querySelector('[data-bind="' + bind + '"]');
        if (!el) return;
        var valEl = el.querySelector('[data-stat-val="' + bind + '"]');
        if (ent && !self._dead(ent.s)) {
          el.classList.remove("hidden");
          if (valEl) valEl.textContent = self._disp(ent.s);
        } else {
          el.classList.add("hidden");
          if (valEl) valEl.textContent = "—";
        }
      };
      setStat("chgPowerBadge", vm.chgPower);
      setStat("remTimeBadge", vm.remTime);
      setStat("hvVoltBadge", vm.hvVolt);
      setStat("hvCurrBadge", vm.hvCurr);

      var rawChgStatus = (vm.chgStatus && vm.chgStatus.s && !this._dead(vm.chgStatus.s))
        ? String(vm.chgStatus.s.state || "").trim()
        : "";
      var lowChgStatus = rawChgStatus.toLowerCase();
      var csAttr = (vm.chgStatus && vm.chgStatus.s && vm.chgStatus.s.attributes) ? vm.chgStatus.s.attributes.charge_state : null;
      var chargeComplete = Boolean(
        csAttr === 2 ||
        csAttr === "2" ||
        lowChgStatus === "2" ||
        /^(?:ricarica\s+completat|charg(?:e|ing)\s+complet|opladen\s+voltooid|complet)/i.test(lowChgStatus)
      );
      var chargingNow = !chargeComplete && Boolean(isCharging || csAttr === 1 || csAttr === "1");
      var schedSwitchOn = Boolean(vm.schedSwitch && this._isOn(vm.schedSwitch));
      var hasPlug = Boolean(vm.plug && !this._dead(vm.plug.s));
      var isPlugged = Boolean(hasPlug && this._isOn(vm.plug));

      var carBar = root.querySelector('[data-bind="schedCarStatusBar"]');
      var carBarTxt = root.querySelector('[data-bind="schedCarStatusText"]');
      var carBarSub = root.querySelector('[data-bind="schedCarStatusSub"]');
      if (carBar && carBarTxt) {
        carBar.classList.remove("is-emerald", "is-glacier");
        var barMain = "";
        var barSub = "";
        if (chargingNow) {
          carBar.classList.add("is-emerald");
          var chgBarParts = [t.carStatusPrefix + ": " + t.carStatusCharging];
          if (vm.chgPower && !this._dead(vm.chgPower.s)) {
            var barPwr = this._num(vm.chgPower.s);
            if (barPwr !== null && barPwr > 0) {
              var hasPwrUnit = Boolean(vm.chgPower.s.attributes && vm.chgPower.s.attributes.unit_of_measurement);
              chgBarParts.push(this._disp(vm.chgPower.s) + (hasPwrUnit ? "" : " kW"));
            }
          }
          var barRemMins = (vm.remTime && !this._dead(vm.remTime.s)) ? parseRemainingChargeMinutes(vm.remTime.s) : null;
          if (barRemMins !== null) {
            var barNow = new Date();
            var barEndStr = minutesToHhmm(barNow.getHours() * 60 + barNow.getMinutes() + barRemMins);
            chgBarParts.push(t.carStatusEndEst + " ~" + barEndStr);
          }
          barMain = chgBarParts.join(" · ");
          if (vm.schedSwitch) {
            barSub = t.carTimerLabel + ": " + (schedSwitchOn ? t.on : t.off);
          }
        } else if (chargeComplete) {
          carBar.classList.add("is-emerald");
          barMain = t.carStatusPrefix + ": " + t.carStatusComplete;
        } else if (schedSwitchOn) {
          carBar.classList.add("is-glacier");
          var scAttrs = (vm.schedSwitch && vm.schedSwitch.s && vm.schedSwitch.s.attributes) ? vm.schedSwitch.s.attributes : {};
          var rawCarStart = scAttrs.orario_sull_auto || scAttrs.car_start_time || swAttrs.car_start_time || null;
          var carStartMin = rawCarStart ? hhmmToMinutes(String(rawCarStart)) : null;
          var carStartStr = carStartMin !== null ? minutesToHhmm(carStartMin) : "";
          var rawCarEnd = scAttrs.fine_sull_auto || scAttrs.car_end_time || swAttrs.car_end_time || null;
          var carEndMin = rawCarEnd ? hhmmToMinutes(String(rawCarEnd)) : null;
          var carEndStr = carEndMin !== null ? minutesToHhmm(carEndMin) : "";
          if (!carEndStr && carStartMin !== null) {
            var rawCarDur = scAttrs.durata_sull_auto != null ? scAttrs.durata_sull_auto : scAttrs.durata_ore_sull_auto;
            if (rawCarDur != null) {
              var parsedCarDur = parseFloat(String(rawCarDur).replace(",", "."));
              if (Number.isFinite(parsedCarDur) && parsedCarDur > 0) {
                var carDurMins = parsedCarDur > 24 ? Math.round(parsedCarDur) : Math.round(parsedCarDur * 60);
                carEndStr = minutesToHhmm(carStartMin + carDurMins);
              }
            }
          }
          var winCarPart = carStartStr ? (carEndStr ? (carStartStr + " → " + carEndStr) : carStartStr) : "";
          barMain = t.carStatusPrefix + ": " + t.carStatusTimerWaiting + (winCarPart ? (" · " + winCarPart) : "");
        } else {
          var cablePart = hasPlug ? (" · " + (isPlugged ? t.carCablePlugged : t.carCableUnplugged)) : "";
          barMain = t.carStatusPrefix + ": " + t.carStatusTimerOff + cablePart;
        }
        carBarTxt.textContent = barMain;
        if (carBarSub) {
          carBarSub.textContent = barSub;
          carBarSub.classList.toggle("hidden", !barSub);
          carBarSub.hidden = !barSub;
        }
      }

      // Reconcile local charge draft against HA baseline
      var baseWinMode = "";
      if (vm.chargeWindowMode) {
        baseWinMode = !this._dead(vm.chargeWindowMode.s) ? String(vm.chargeWindowMode.s.state || "").trim() : "";
        if (!baseWinMode && schedWinAlive && typeof swAttrs.window_mode === "string") {
          baseWinMode = swAttrs.window_mode.trim();
        }
        if (!baseWinMode && vm.syncCharge && !this._dead(vm.syncCharge.s)) {
          baseWinMode = this._isOn(vm.syncCharge) ? "smart_departure" : "off";
        }
        if (!baseWinMode) baseWinMode = "off";
      } else if (vm.syncCharge) {
        baseWinMode = this._isOn(vm.syncCharge) ? "smart_departure" : "fixed";
      } else if (schedWinAlive && typeof swAttrs.window_mode === "string" && swAttrs.window_mode.trim()) {
        baseWinMode = swAttrs.window_mode.trim();
      } else {
        baseWinMode = "fixed";
      }

      var baseStartTime = "23:00";
      if (vm.chgStartTime && vm.chgStartTime.s && !this._dead(vm.chgStartTime.s)) {
        var stMin = hhmmToMinutes(String(vm.chgStartTime.s.state || "").trim().slice(0, 5));
        if (stMin !== null) baseStartTime = minutesToHhmm(stMin);
      } else if (schedWinAlive && typeof swAttrs.start_time === "string" && hhmmToMinutes(swAttrs.start_time) !== null) {
        baseStartTime = minutesToHhmm(hhmmToMinutes(swAttrs.start_time));
      }

      var baseDurHours = 6;
      if (vm.chgDur && vm.chgDur.s && !this._dead(vm.chgDur.s) && this._num(vm.chgDur.s) !== null) {
        baseDurHours = clampChargeHours(this._num(vm.chgDur.s));
      } else if (schedWinAlive && typeof swAttrs.duration_hours === "number" && Number.isFinite(swAttrs.duration_hours)) {
        baseDurHours = clampChargeHours(swAttrs.duration_hours);
      }

      this._chargeDaysEntityId = vm.chgDays ? vm.chgDays.id : null;
      var entityDays = (vm.chgDays && vm.chgDays.s && vm.chgDays.s.attributes && normalizeDaysList(vm.chgDays.s.attributes.days)) ||
        (vm.chgDays && vm.chgDays.s && presetDaysForKey(vm.chgDays.s.state)) ||
        (vm.schedWindow && vm.schedWindow.s && vm.schedWindow.s.attributes && normalizeDaysList(vm.schedWindow.s.attributes.days)) ||
        [1, 2, 3, 4, 5, 6, 7];

      this._chargeBaseline = {
        mode: baseWinMode,
        startTime: baseStartTime,
        durationHours: baseDurHours,
        days: entityDays.slice(),
      };
      this._chargeEntities = {
        chargeWindowModeId: vm.chargeWindowMode ? vm.chargeWindowMode.id : null,
        chgStartTimeId: vm.chgStartTime ? vm.chgStartTime.id : null,
        chgDurId: vm.chgDur ? vm.chgDur.id : null,
        chgDaysId: vm.chgDays ? vm.chgDays.id : null,
        applySchedBtnId: vm.applySchedBtn ? vm.applySchedBtn.id : null,
      };
      this._chargeStatusMeta = {
        chargingNow: chargingNow,
        chargeComplete: chargeComplete,
        isPlugged: isPlugged,
        smartPreviewAction: (schedWinAlive && typeof swAttrs.smart_preview_action === "string") ? swAttrs.smart_preview_action : "",
        smartPreviewStart: (schedWinAlive && typeof swAttrs.smart_preview_start_time === "string") ? swAttrs.smart_preview_start_time.trim() : "",
        smartPreviewEnd: (schedWinAlive && typeof swAttrs.smart_preview_end_time === "string") ? swAttrs.smart_preview_end_time.trim() : "",
        effectiveAction: (schedWinAlive && typeof swAttrs.effective_action === "string") ? swAttrs.effective_action : "",
        swStartTime: (schedWinAlive && typeof swAttrs.start_time === "string") ? swAttrs.start_time.trim() : "",
        swEndTime: (schedWinAlive && typeof swAttrs.end_time === "string") ? swAttrs.end_time.trim() : "",
      };

      if (!this._chargeDraft || !this._chargeDraftDirty) {
        this._chargeDraft = cloneChargeDraft(this._chargeBaseline);
        this._chargeDraftDirty = false;
      } else {
        this._chargeDraftDirty = !areChargeDraftsEqual(this._chargeDraft, this._chargeBaseline);
        if (!this._chargeDraftDirty) {
          this._chargeDraft = cloneChargeDraft(this._chargeBaseline);
        }
      }

      var curWinMode = this._chargeDraft.mode;
      var syncBadge = root.querySelector('[data-bind="schedSyncBadge"]');
      if (syncBadge) {
        if (this._chargeDraftDirty) {
          syncBadge.classList.remove("hidden", "is-emerald");
          syncBadge.hidden = false;
          syncBadge.classList.add("is-amber");
          syncBadge.textContent = t.draftToApply;
        } else if (schedWinAlive && (swAttrs.synced_with_car === true || swAttrs.synced_with_car === false)) {
          syncBadge.classList.remove("hidden");
          syncBadge.hidden = false;
          syncBadge.classList.toggle("is-emerald", swAttrs.synced_with_car === true);
          syncBadge.classList.toggle("is-amber", swAttrs.synced_with_car === false);
          syncBadge.textContent = swAttrs.synced_with_car ? t.synced : t.pendingSync;
        } else if (schedWinAlive && swAttrs.plan_reason === "charging_active") {
          syncBadge.classList.remove("hidden", "is-amber");
          syncBadge.hidden = false;
          syncBadge.classList.add("is-emerald");
          syncBadge.textContent = t.chargingActiveBadge;
        } else {
          syncBadge.classList.add("hidden");
          syncBadge.hidden = true;
        }
      }

      var fb2131 = root.querySelector('[data-bind="fallback2131Badge"]');
      if (vm.schedWindow && vm.schedWindow.s && fb2131) {
        var isAllSeven = Array.isArray(swAttrs.days) && swAttrs.days.length === 7;
        var selectedNotAll = vm.chgDays && vm.chgDays.s && vm.chgDays.s.state !== "all_days";
        fb2131.classList.toggle("hidden", !(isAllSeven && selectedNotAll));
      }

      // Contextual charging status badges
      var awayBadge = root.querySelector('[data-bind="awayBypassBadge"]');
      var quickBadge = root.querySelector('[data-bind="quickOverrideBadge"]');
      var immBadge = root.querySelector('[data-bind="immediateChargeBadge"]');
      var badgesRow = root.querySelector('[data-bind="chargeStatusBadges"]');
      var showAway = Boolean(schedWinAlive && swAttrs.away_bypass_active === true);
      var showQuick = Boolean(schedWinAlive && swAttrs.quick_override_active === true);
      var showImmediate = Boolean(
        schedWinAlive &&
        swAttrs.effective_action === "disable" &&
        (swAttrs.plan_reason === "no_departure_24h" || swAttrs.plan_reason === "late_plug_in")
      );
      if (awayBadge) {
        awayBadge.textContent = t.awayBypassBadge;
        awayBadge.classList.toggle("hidden", !showAway);
        awayBadge.hidden = !showAway;
      }
      if (quickBadge) {
        quickBadge.textContent = t.quickOverrideBadge;
        quickBadge.classList.toggle("hidden", !showQuick);
        quickBadge.hidden = !showQuick;
      }
      if (immBadge) {
        immBadge.textContent = t.immediateChargeBadge;
        immBadge.classList.toggle("hidden", !showImmediate);
        immBadge.hidden = !showImmediate;
      }
      if (badgesRow) {
        var anyChgBadge = showAway || showQuick || showImmediate;
        badgesRow.classList.toggle("hidden", !anyChgBadge);
        badgesRow.hidden = !anyChgBadge;
      }

      // Window mode selector (Phase 2 select) or legacy sync_charge_to_departure fallback
      var manualBox = root.querySelector('[data-bind="manualChargeBox"]');
      var depBox = root.querySelector('[data-bind="departureChargeBox"]');
      var schedOffBox = root.querySelector('[data-bind="schedOffBox"]');
      var schedOffInfoEl = root.querySelector('[data-bind="schedOffInfo"]');
      var schedOffCableWarnEl = root.querySelector('[data-bind="schedOffCableWarn"]');
      var homePowerBox = root.querySelector('[data-bind="homePowerBox"]');
      var isOffMode = false;
      var resolvedWinMode = "";
      var isApplyPending = this._pendingKeys.has("apply_charging_schedule");
      if (vm.chargeWindowMode) {
        this._syncChargeState = null;
        resolvedWinMode = curWinMode;
        var cwmBtns = root.querySelectorAll("[data-charge-window-mode]");
        for (var cwi = 0; cwi < cwmBtns.length; cwi += 1) {
          var cwOpt = cwmBtns[cwi].getAttribute("data-charge-window-mode");
          var cwActive = cwOpt === curWinMode;
          cwmBtns[cwi].classList.toggle("is-active", cwActive);
          cwmBtns[cwi].classList.toggle("is-pending", isApplyPending);
          cwmBtns[cwi].setAttribute("aria-pressed", cwActive ? "true" : "false");
        }
        var isSmartMode = curWinMode === "smart_departure";
        isOffMode = curWinMode === "off";
        var showDepPreview = isSmartMode || (showQuick && !isOffMode);
        if (manualBox) manualBox.classList.toggle("hidden", isSmartMode || isOffMode);
        if (depBox) depBox.classList.toggle("hidden", !showDepPreview);
        if (homePowerBox) homePowerBox.classList.toggle("hidden", isOffMode);
        if (fb2131 && isOffMode) fb2131.classList.add("hidden");
      } else {
        this._syncChargeState = vm.syncCharge ? { id: vm.syncCharge.id, on: this._isOn(vm.syncCharge) } : null;
        resolvedWinMode = (schedWinAlive && typeof swAttrs.window_mode === "string") ? swAttrs.window_mode.trim() : "";
        var isDepMode = Boolean(this._syncChargeState && this._syncChargeState.on);
        var modeManualBtn = root.querySelector('[data-charge-mode="manual"]');
        var modeDepBtn = root.querySelector('[data-charge-mode="departure"]');
        if (modeManualBtn) {
          modeManualBtn.classList.toggle("is-active", !isDepMode);
          modeManualBtn.setAttribute("aria-pressed", !isDepMode ? "true" : "false");
        }
        if (modeDepBtn) {
          modeDepBtn.classList.toggle("is-active", isDepMode);
          modeDepBtn.setAttribute("aria-pressed", isDepMode ? "true" : "false");
        }
        if (manualBox) manualBox.classList.toggle("hidden", isDepMode);
        if (depBox) depBox.classList.toggle("hidden", !isDepMode);
      }
      if (schedOffBox) {
        schedOffBox.classList.toggle("hidden", !isOffMode);
        schedOffBox.hidden = !isOffMode;
      }
      if (schedOffInfoEl) schedOffInfoEl.textContent = t.schedOffInfo;
      if (schedOffCableWarnEl) {
        var showOffCableWarn = isOffMode && isPlugged;
        schedOffCableWarnEl.textContent = t.schedOffCableWarn;
        schedOffCableWarnEl.classList.toggle("hidden", !showOffCableWarn);
        schedOffCableWarnEl.hidden = !showOffCableWarn;
      }
      var applySchedBtnEl = root.querySelector('[data-bind="applySchedBtn"]');
      if (applySchedBtnEl) {
        var isChgNeedsApply = Boolean(this._chargeDraftDirty || (schedWinAlive && swAttrs.synced_with_car === false));
        applySchedBtnEl.classList.remove("hidden");
        applySchedBtnEl.hidden = false;
        this._applyBtnState(
          applySchedBtnEl,
          isOffMode ? t.disableSchedule : t.applySchedule,
          "apply_charging_schedule",
          "apply_charging_schedule",
          isChgNeedsApply ? "is-primary" : "",
          t,
          isOffMode ? "wake" : "check"
        );
      }
      if (vm.schedWindow && vm.schedWindow.s) {
        var wrapEl = root.querySelector('[data-bind="timelineWrap"]');
        var trackEl = root.querySelector('[data-bind="timelineTrack"]');
        var swTxt = root.querySelector('[data-bind="schedWindowText"]');
        var tl = resolveChargeTimelineState({
          schedWinAlive: schedWinAlive,
          swAttrs: swAttrs,
          swState: vm.schedWindow.s.state,
          winMode: resolvedWinMode,
          draftStartTime: this._chargeDraft.startTime,
          draftDurationHours: this._chargeDraft.durationHours,
          t: t,
        });
        if (wrapEl) {
          wrapEl.classList.toggle("hidden", !tl.visible);
          wrapEl.hidden = !tl.visible;
        }
        if (trackEl) {
          if (trackEl.getAttribute("data-seg-key") !== tl.segKey) {
            trackEl.setAttribute("data-seg-key", tl.segKey);
            trackEl.setAttribute("data-timeline-kind", tl.kind);
            trackEl.innerHTML = tl.segs.map(function (sg) {
              return '<div class="timeline-seg" data-timeline-seg style="left:' + sg.left + "%;width:" + sg.width + '%"></div>';
            }).join("");
          }
        }
        if (swTxt) {
          swTxt.textContent = tl.label;
        }
      }
      var depChargeStartEl = root.querySelector('[data-bind="depChargeStartText"]');
      if (depChargeStartEl) {
        var nextDepAlive = Boolean(vm.nextDep && !this._dead(vm.nextDep.s));
        var nextDepAttrs = (nextDepAlive && vm.nextDep.s.attributes) ? vm.nextDep.s.attributes : {};
        var pStartChg = nextDepAttrs.planned_charge_start ? String(nextDepAttrs.planned_charge_start).trim() : "";
        var nextDepRawState = (nextDepAlive && vm.nextDep.s.state != null) ? String(vm.nextDep.s.state).trim() : "";
        var nextDepSuffix = nextDepRawState ? (" · " + nextDepRawState) : "";
        var hasNextDep = Boolean(nextDepAlive && nextDepAttrs.departure_at);
        var planReason = (schedWinAlive && typeof swAttrs.plan_reason === "string") ? swAttrs.plan_reason : "";
        var spPreviewAction = (schedWinAlive && typeof swAttrs.smart_preview_action === "string") ? swAttrs.smart_preview_action : "";
        var spPreviewReason = (schedWinAlive && typeof swAttrs.smart_preview_reason === "string" && swAttrs.smart_preview_reason)
          ? swAttrs.smart_preview_reason
          : planReason;
        var spPreviewStart = (schedWinAlive && typeof swAttrs.smart_preview_start_time === "string") ? swAttrs.smart_preview_start_time.trim() : "";
        var spPreviewTarget = (schedWinAlive && typeof swAttrs.smart_preview_target_time === "string" && swAttrs.smart_preview_target_time.trim())
          ? swAttrs.smart_preview_target_time.trim()
          : ((schedWinAlive && typeof swAttrs.smart_preview_end_time === "string") ? swAttrs.smart_preview_end_time.trim() : "");
        if (spPreviewStart && (spPreviewAction === "enable" || !spPreviewAction)) {
          var estEndPart = spPreviewTarget ? (" (" + t.smartEstEndWord + " ~" + spPreviewTarget + ")") : "";
          depChargeStartEl.textContent = t.smartEstStart + ": " + spPreviewStart + estEndPart + nextDepSuffix;
        } else if (pStartChg && spPreviewAction !== "disable" && spPreviewAction !== "noop") {
          depChargeStartEl.textContent = t.chargeStartHint + ": " + pStartChg + nextDepSuffix;
        } else if (hasNextDep) {
          var reasonMap = {
            charging_active: t.smartChargingActive,
            already_charged: t.smartAlreadyCharged,
            late_plug_in: t.smartLatePlugIn,
            away_bypass: t.smartAwayBypass,
            no_departure_24h: t.smartDepartureOver24h,
            unknown_location: t.smartUnknownLocation,
          };
          var reasonLbl = Object.prototype.hasOwnProperty.call(reasonMap, spPreviewReason) ? reasonMap[spPreviewReason] : "";
          depChargeStartEl.textContent = reasonLbl
            ? (reasonLbl + nextDepSuffix)
            : (t.chargeStartHint + ": —" + nextDepSuffix);
        } else {
          depChargeStartEl.textContent = t.noDeparturePlanned;
        }
      }

      // Home charging power row (Auto/Manual + decimal input + effective summary; never gated by car_in_use)
      var effectiveHpaOn = null;
      if (vm.homePowerAuto && vm.homePowerAuto.s) {
        var hpaAlive = !this._dead(vm.homePowerAuto.s);
        var rawHpaOn = hpaAlive ? this._isOn(vm.homePowerAuto) : null;
        effectiveHpaOn = rawHpaOn;
        if (this._optimisticHomePowerAuto) {
          if ((Date.now() - this._optimisticHomePowerAuto.ts) < OPTIMISTIC_TTL_MS &&
              this._optimisticHomePowerAuto.baseOn === rawHpaOn) {
            effectiveHpaOn = this._optimisticHomePowerAuto.on;
          } else {
            this._optimisticHomePowerAuto = null;
          }
        }
        this._homePowerAutoState = { id: vm.homePowerAuto.id, on: effectiveHpaOn, baseOn: rawHpaOn };
        var isHpaPending = this._pendingKeys.has("home_charge_power_auto");
        var autoPwrBtn = root.querySelector('[data-home-power-auto="on"]');
        var manualPwrBtn = root.querySelector('[data-home-power-auto="off"]');
        if (autoPwrBtn) {
          autoPwrBtn.classList.toggle("is-active", effectiveHpaOn === true);
          autoPwrBtn.classList.toggle("is-emerald", effectiveHpaOn === true);
          autoPwrBtn.classList.toggle("is-pending", isHpaPending);
          autoPwrBtn.setAttribute("aria-pressed", effectiveHpaOn === true ? "true" : "false");
        }
        if (manualPwrBtn) {
          manualPwrBtn.classList.toggle("is-active", effectiveHpaOn === false);
          manualPwrBtn.classList.toggle("is-pending", isHpaPending);
          manualPwrBtn.setAttribute("aria-pressed", effectiveHpaOn === false ? "true" : "false");
        }
      } else {
        this._optimisticHomePowerAuto = null;
        this._homePowerAutoState = null;
      }
      var hpInputEl = root.querySelector('[data-bind="homePowerInput"]');
      if (hpInputEl && vm.homePower && vm.homePower.s) {
        var hpBindAttrs = vm.homePower.s.attributes || {};
        if (typeof hpBindAttrs.min === "number" && Number.isFinite(hpBindAttrs.min)) {
          hpInputEl.setAttribute("min", String(hpBindAttrs.min));
        }
        if (typeof hpBindAttrs.max === "number" && Number.isFinite(hpBindAttrs.max)) {
          hpInputEl.setAttribute("max", String(hpBindAttrs.max));
        }
        if (typeof hpBindAttrs.step === "number" && Number.isFinite(hpBindAttrs.step) && hpBindAttrs.step > 0) {
          hpInputEl.setAttribute("step", String(hpBindAttrs.step));
        }
        hpInputEl.disabled = false;
      }
      var homePowerSummary = root.querySelector('[data-bind="homePowerSummary"]');
      if (homePowerSummary) {
        var pSource = (schedWinAlive && typeof swAttrs.power_source === "string") ? swAttrs.power_source : "manual";
        var effKwRaw = schedWinAlive ? swAttrs.effective_power_kw : null;
        var parsedEffKw = (typeof effKwRaw === "number" && Number.isFinite(effKwRaw))
          ? effKwRaw
          : (typeof effKwRaw === "string" && effKwRaw.trim() !== "" && Number.isFinite(Number(effKwRaw)))
            ? Number(effKwRaw)
            : null;
        var manualPowerNum = (vm.homePower && !this._dead(vm.homePower.s)) ? this._num(vm.homePower.s) : null;
        var effKw = parsedEffKw !== null ? parsedEffKw : manualPowerNum;
        var srcLbl = t.powerSourceManual;
        var isSummaryEmerald = false;
        var isSummaryGlacier = false;
        if (effectiveHpaOn === false) {
          srcLbl = t.powerSourceManual;
          // Prefer manual slider value during optimistic Auto -> Manual transition before sensor settles.
          if (pSource !== "manual" && manualPowerNum !== null) {
            effKw = manualPowerNum;
          }
        } else if (pSource === "learned_ac") {
          srcLbl = t.powerSourceAutoAc;
          isSummaryEmerald = true;
        } else if (pSource === "learned_dc") {
          srcLbl = t.powerSourceAutoDc;
          isSummaryGlacier = true;
        } else if (effectiveHpaOn === true) {
          srcLbl = t.powerSourceAutoFallback;
        }
        homePowerSummary.classList.toggle("is-emerald", isSummaryEmerald);
        homePowerSummary.classList.toggle("is-glacier", isSummaryGlacier);
        if (effKw !== null) {
          homePowerSummary.textContent = srcLbl + " · " + effKw.toFixed(1) + " kW";
          homePowerSummary.classList.remove("hidden");
          homePowerSummary.hidden = false;
        } else {
          homePowerSummary.textContent = "";
          homePowerSummary.classList.add("hidden");
          homePowerSummary.hidden = true;
        }
      }

      // L-D charge days + draft inputs
      var activeChargeDays = this._chargeDraft && Array.isArray(this._chargeDraft.days)
        ? this._chargeDraft.days
        : entityDays;
      this._currentChargeDays = activeChargeDays.slice();
      this._currentChargeDaysBaseSig = entityDays.join(",");

      var activeDaySet = Object.create(null);
      for (var adi = 0; adi < activeChargeDays.length; adi += 1) {
        activeDaySet[activeChargeDays[adi]] = true;
      }
      var chgDayChips = root.querySelectorAll("[data-charge-day]");
      for (var cdi = 0; cdi < chgDayChips.length; cdi += 1) {
        var chipDay = parseInt(chgDayChips[cdi].getAttribute("data-charge-day"), 10);
        var dayOn = Boolean(activeDaySet[chipDay]);
        chgDayChips[cdi].classList.toggle("is-active", dayOn);
        chgDayChips[cdi].classList.toggle("is-pending", isApplyPending);
        chgDayChips[cdi].setAttribute("aria-pressed", dayOn ? "true" : "false");
      }

      var chgStartEl = vm.chgStartTime ? root.querySelector('[data-entity-input="' + vm.chgStartTime.id + '"]') : null;
      if (chgStartEl && root.activeElement !== chgStartEl && !this._pendingKeys.has("input:" + vm.chgStartTime.id)) {
        if (this._chargeDraftDirty && this._chargeDraft && this._chargeDraft.startTime) {
          chgStartEl.value = this._chargeDraft.startTime;
        } else if (vm.chgStartTime.s && !this._dead(vm.chgStartTime.s)) {
          chgStartEl.value = String(vm.chgStartTime.s.state || "").slice(0, 5);
        }
      }

      var syncInputVal = function (ent, slice5) {
        if (!ent || !ent.s) return;
        var el = root.querySelector('[data-entity-input="' + ent.id + '"]');
        if (!el || root.activeElement === el || self._pendingKeys.has("input:" + ent.id)) return;
        var nextV = slice5 ? String(ent.s.state || "").slice(0, 5) : String(ent.s.state || "");
        if (!self._dead(ent.s)) el.value = nextV;
      };
      syncInputVal(vm.quickDepTime, true);
      syncInputVal(vm.depCliMode, false);
      syncInputVal(vm.homePower, false);
      bindDurationChips(vm.depCliDur, "depCliDurText", "departure_preclimate_duration", false);
      bindDurationChips(vm.quickDepCliDur, "quickDepCliDurText", "quick_departure_preclimate_duration", false);

      var chgDurEl = root.querySelector('[data-bind="chgDurText"]');
      if (chgDurEl && vm.chgDur) {
        if (this._dead(vm.chgDur.s) && !this._chargeDraftDirty) {
          chgDurEl.textContent = "—";
        } else {
          var durDispVal = this._chargeDraft ? this._chargeDraft.durationHours : baseDurHours;
          var durAttrs = (vm.chgDur.s && vm.chgDur.s.attributes) ? vm.chgDur.s.attributes : {};
          chgDurEl.textContent = formatMetric({ state: String(durDispVal), attributes: durAttrs }, vm.lang);
        }
      }

      // Departures & Quick Departure
      var carActive = Boolean(vm.carActive);
      var haHasActiveDep = Boolean(vm.haHasActiveDep);

      var nextDepVal = vm.nextDep ? (this._dead(vm.nextDep.s) ? "—" : vm.nextDep.s.state) : null;
      var nextDepEl = root.querySelector('[data-bind="nextDepText"]');
      if (nextDepEl && vm.nextDep) nextDepEl.textContent = nextDepVal;
      var quickNextDepEl = root.querySelector('[data-bind="quickNextDepText"]');
      if (quickNextDepEl && vm.nextDep) quickNextDepEl.textContent = nextDepVal;

      var pStart = vm.nextDep && vm.nextDep.s && vm.nextDep.s.attributes && vm.nextDep.s.attributes.planned_charge_start;
      var syncDepHintEl = function (el) {
        if (!el) return;
        if (pStart) {
          el.classList.remove("hidden");
          el.textContent = t.chargeStartHint + ": " + pStart;
        } else {
          el.classList.add("hidden");
        }
      };
      syncDepHintEl(root.querySelector('[data-bind="depChargeHint"]'));
      syncDepHintEl(root.querySelector('[data-bind="quickDepChargeHint"]'));

      var quickDepCliModeEl = root.querySelector('[data-bind="quickDepCliModeText"]');
      if (quickDepCliModeEl && vm.depCliMode) {
        quickDepCliModeEl.textContent = this._dead(vm.depCliMode.s)
          ? "—"
          : translateOption("departure_climate_mode", String(vm.depCliMode.s.state || ""), vm.lang);
      }

      var qDepOn = Boolean(vm.quickDep && this._isOn(vm.quickDep));
      var quickTabDotEl = root.querySelector('[data-bind="quickTabDot"]');
      if (quickTabDotEl) {
        quickTabDotEl.classList.toggle("hidden", !qDepOn);
      }
      var qDepBtn = root.querySelector('[data-bind="quickDepBtn"]');
      if (qDepBtn && vm.quickDep) {
        this._applyBtnState(qDepBtn, t.quickDeparture + ": " + (qDepOn ? t.on : t.off), "quick_departure_toggle", "quick_departure_toggle", qDepOn ? "is-emerald" : "", t, "clock");
      }
      for (var wi = 0; wi < vm.weekDays.length; wi += 1) {
        var wd = vm.weekDays[wi];
        var isExp = this._expandedDay === wd.slug;
        var dChip = root.querySelector('[data-day-chip="' + wd.slug + '"]');
        var dEnabled = this._isOn(wd.sw);
        if (dChip) {
          dChip.classList.toggle("is-enabled", dEnabled);
          dChip.classList.toggle("is-expanded", isExp);
        }
        var dTimeEl = root.querySelector('[data-day-time="' + wd.slug + '"]');
        if (dTimeEl) {
          var rawTm = (dEnabled && wd.tm && !this._dead(wd.tm.s)) ? String(wd.tm.s.state || "").slice(0, 5) : "";
          dTimeEl.textContent = rawTm;
        }
        var dEditor = root.querySelector('[data-day-editor="' + wd.slug + '"]');
        if (dEditor) {
          dEditor.classList.toggle("hidden", !isExp);
          dEditor.hidden = !isExp;
          if (isExp) {
            var expBtn = dEditor.querySelector('[data-bind="expandedDayToggle"]');
            if (expBtn && wd.sw) {
              var dOn = this._isOn(wd.sw);
              this._applyBtnState(expBtn, t.enableDay + ": " + (dOn ? t.on : t.off), "day_toggle_" + wd.slug, "day_toggle_" + wd.slug, dOn ? "is-emerald" : "", t, "calendar");
            }
            syncInputVal(wd.tm, true);
          }
        }
      }

      // Car scheduled departure readout & adaptive Apply/Disable on car button
      var schedDepEls = [
        root.querySelector('[data-bind="schedDepText"]'),
        root.querySelector('[data-bind="quickSchedDepText"]'),
      ].filter(Boolean);
      if (schedDepEls.length && vm.schedDep) {
        var sdTxt = "";
        var sdCls = "";
        if (this._dead(vm.schedDep.s)) {
          sdTxt = "—";
        } else if (carActive && hasPending === false && isSynced === true) {
          sdCls = "is-emerald";
          sdTxt = t.syncedDep;
        } else if (hasPending === true || isSynced === false) {
          var rawCarTime = sdRawAttrs.orario
            ? String(sdRawAttrs.orario).trim()
            : (typeof vm.schedDep.s.state === "string" && /^\d{1,2}:\d{2}$/.test(vm.schedDep.s.state.trim())
              ? vm.schedDep.s.state.trim()
              : "");
          var carNextStr = rawCarTime
            ? formatCarNextDeparture(rawCarTime, sdRawAttrs.giorni, new Date(), t)
            : t.departureActive;
          var carStatusVal = carActive ? carNextStr : t.carOff;
          sdCls = "is-amber";
          sdTxt = t.toApplyCarPrefix + " (" + t.carWord + ": " + carStatusVal + ")";
        } else if (hasPending === null && carActive) {
          var rawOrario = sdRawAttrs.orario
            ? String(sdRawAttrs.orario)
            : (typeof vm.schedDep.s.state === "string" && /^\d{1,2}:\d{2}$/.test(vm.schedDep.s.state.trim())
              ? vm.schedDep.s.state.trim()
              : "");
          sdTxt = rawOrario
            ? formatCarNextDeparture(rawOrario, sdRawAttrs.giorni, new Date(), t)
            : (sdRawAttrs.riepilogo ? String(sdRawAttrs.riepilogo) : String(vm.schedDep.s.state));
        } else {
          sdTxt = t.depDisabled;
        }
        for (var sdi = 0; sdi < schedDepEls.length; sdi += 1) {
          schedDepEls[sdi].classList.remove("is-emerald", "is-amber");
          if (sdCls) schedDepEls[sdi].classList.add(sdCls);
          schedDepEls[sdi].textContent = sdTxt;
        }
      }
      var applyDepBtnEl = root.querySelector('[data-bind="applyDepBtn"]');
      var quickApplyDepBtnEl = root.querySelector('[data-bind="quickApplyDepBtn"]');
      if (vm.applyDepBtn && (applyDepBtnEl || quickApplyDepBtnEl)) {
        var syncApplyPair = function (btnEl, isQuickBtn) {
          if (!btnEl) return;
          var showDepBtn = function (label, baseActionId, variant, iconName) {
            var actId = isQuickBtn ? ("quick_" + baseActionId) : baseActionId;
            btnEl.classList.remove("hidden");
            btnEl.hidden = false;
            self._applyBtnState(btnEl, label, actId, actId, variant, t, iconName);
          };
          if (isQuickBtn) {
            if (hasPending !== null) {
              if (!haHasActiveDep && !carActive) {
                btnEl.classList.add("hidden");
                btnEl.hidden = true;
              } else if (hasPending || isSynced === false) {
                if (haHasActiveDep) {
                  showDepBtn(t.applyDeparture, "apply_departure_schedule", "is-primary", "check");
                } else {
                  showDepBtn(t.disableDeparturePlan, "disable_departure_schedule", "", "wake");
                }
              } else if (qDepOn && !carActive) {
                showDepBtn(t.applyDeparture, "apply_departure_schedule", "is-primary", "check");
              } else {
                btnEl.classList.add("hidden");
                btnEl.hidden = true;
              }
            } else if (qDepOn) {
              showDepBtn(t.applyDeparture, "apply_departure_schedule", "is-primary", "check");
            } else if (!haHasActiveDep && carActive) {
              showDepBtn(t.disableOnCar, "apply_departure_schedule", "", "wake");
            } else {
              btnEl.classList.add("hidden");
              btnEl.hidden = true;
            }
            return;
          }
          if (hasPending !== null) {
            if (!haHasActiveDep && !carActive) {
              btnEl.classList.add("hidden");
              btnEl.hidden = true;
            } else if (hasPending || isSynced === false) {
              if (haHasActiveDep) {
                showDepBtn(t.applyDeparture, "apply_departure_schedule", "is-primary", "check");
              } else {
                showDepBtn(t.disableDeparturePlan, "disable_departure_schedule", "", "wake");
              }
            } else if (haHasActiveDep && !hasPending && isSynced === true && carActive) {
              showDepBtn(t.disableDeparturePlan, "disable_departure_schedule", "", "wake");
            } else if (haHasActiveDep) {
              showDepBtn(t.applyDeparture, "apply_departure_schedule", "is-primary", "check");
            } else {
              showDepBtn(t.disableDeparturePlan, "disable_departure_schedule", "", "wake");
            }
          } else if (haHasActiveDep) {
            showDepBtn(t.applyDeparture, "apply_departure_schedule", "is-primary", "check");
          } else if (carActive) {
            showDepBtn(t.disableOnCar, "apply_departure_schedule", "", "wake");
          } else {
            btnEl.classList.add("hidden");
            btnEl.hidden = true;
          }
        };
        syncApplyPair(applyDepBtnEl, false);
        syncApplyPair(quickApplyDepBtnEl, true);
      }

      // Dynamic departure climate extras (weekly + quick, independently reconciled)
      var rawEntityExtras = (vm.nextDep && vm.nextDep.s && vm.nextDep.s.attributes)
        ? vm.nextDep.s.attributes.climate_extras
        : null;
      var entityExtras = filterAllowedClimateExtras(rawEntityExtras);
      var entityExtrasSig = entityExtras.join(",");
      var activeClimateExtras = entityExtras;
      if (this._optimisticClimateExtras) {
        if ((Date.now() - this._optimisticClimateExtras.ts) < OPTIMISTIC_TTL_MS &&
            this._optimisticClimateExtras.baseSig === entityExtrasSig) {
          activeClimateExtras = this._optimisticClimateExtras.extras;
        } else {
          this._optimisticClimateExtras = null;
        }
      }

      var rawQuickEntityExtras = (vm.nextDep && vm.nextDep.s && vm.nextDep.s.attributes)
        ? vm.nextDep.s.attributes.quick_climate_extras
        : null;
      var quickEntityExtras = filterAllowedClimateExtras(rawQuickEntityExtras);
      var quickEntityExtrasSig = quickEntityExtras.join(",");
      var activeQuickClimateExtras = quickEntityExtras;
      if (this._optimisticQuickClimateExtras) {
        if ((Date.now() - this._optimisticQuickClimateExtras.ts) < OPTIMISTIC_TTL_MS &&
            this._optimisticQuickClimateExtras.baseSig === quickEntityExtrasSig) {
          activeQuickClimateExtras = this._optimisticQuickClimateExtras.extras;
        } else {
          this._optimisticQuickClimateExtras = null;
        }
      }

      if (this._optimisticTimer != null &&
          !this._optimisticHomePowerAuto &&
          !this._optimisticClimateExtras &&
          !this._optimisticQuickClimateExtras) {
        this._clearOptimisticTimer();
      }
      this._currentClimateExtras = activeClimateExtras.slice();
      this._currentClimateExtrasBaseSig = entityExtrasSig;
      this._currentQuickClimateExtras = activeQuickClimateExtras.slice();
      this._currentQuickClimateExtrasBaseSig = quickEntityExtrasSig;

      var activeExtraSet = Object.create(null);
      for (var aei = 0; aei < activeClimateExtras.length; aei += 1) {
        activeExtraSet[activeClimateExtras[aei]] = true;
      }
      var activeQuickExtraSet = Object.create(null);
      for (var aqei = 0; aqei < activeQuickClimateExtras.length; aqei += 1) {
        activeQuickExtraSet[activeQuickClimateExtras[aqei]] = true;
      }
      var extraChips = root.querySelectorAll("[data-climate-extra]");
      for (var eci = 0; eci < extraChips.length; eci += 1) {
        var eKey = extraChips[eci].getAttribute("data-climate-extra");
        var eScope = extraChips[eci].getAttribute("data-climate-extra-scope") === "quick" ? "quick" : "weekly";
        var eOn = eScope === "quick" ? Boolean(activeQuickExtraSet[eKey]) : Boolean(activeExtraSet[eKey]);
        var ePending = this._pendingKeys.has("climate_extra:" + eScope + ":" + eKey);
        extraChips[eci].classList.toggle("is-active", eOn);
        extraChips[eci].classList.toggle("is-pending", ePending);
        extraChips[eci].setAttribute("aria-pressed", eOn ? "true" : "false");
      }

      // Battery pack preheating (cat. 216)
      var batHeatBtn = root.querySelector('[data-bind="batteryHeatBtn"]');
      if (batHeatBtn && vm.batteryHeat) {
        var bhOn = this._isOn(vm.batteryHeat);
        this._applyBtnState(
          batHeatBtn,
          t.batteryPreheat + ": " + (bhOn ? t.on : t.off),
          "battery_pack_heat_toggle",
          "battery_pack_heat_toggle",
          bhOn ? "is-amber" : "",
          t,
          "flame"
        );
      }
      syncInputVal(vm.batteryHeatTime, true);
      var syncBatBtn = root.querySelector('[data-bind="syncBatteryHeatBtn"]');
      if (syncBatBtn && vm.syncBatteryHeat) {
        var sbhOn = this._isOn(vm.syncBatteryHeat);
        this._applyBtnState(
          syncBatBtn,
          t.syncBatteryHeat + ": " + (sbhOn ? t.on : t.off),
          "sync_battery_heat_toggle",
          "sync_battery_heat_toggle",
          sbhOn ? "is-emerald" : "",
          t,
          "clock"
        );
      }
      var batHintEl = root.querySelector('[data-bind="batteryHeatSyncHint"]');
      if (batHintEl) {
        var bStart = vm.nextDep && vm.nextDep.s && vm.nextDep.s.attributes && vm.nextDep.s.attributes.battery_heat_start;
        if (bStart) {
          batHintEl.classList.remove("hidden");
          batHintEl.textContent = t.batteryHeatHint + ": " + bStart;
        } else {
          batHintEl.classList.add("hidden");
        }
      }

      // Blueprint SVG & TPMS
      var bpStage = root.querySelector(".bp-stage");
      if (bpStage) bpStage.setAttribute("data-car-color", resolveCardColor(vm.cfg, vm.items));
      var setBp = function (part, cls, active) {
        var el = root.querySelector('[data-bp-part="' + part + '"]');
        if (el) el.classList.toggle(cls, Boolean(active));
      };
      setBp("front_left_door", "is-open", this._isOn(vm.doorFL));
      setBp("front_right_door", "is-open", this._isOn(vm.doorFR));
      setBp("rear_left_door", "is-open", this._isOn(vm.doorRL));
      setBp("rear_right_door", "is-open", this._isOn(vm.doorRR));
      setBp("hood", "is-open", this._isOn(vm.hood));
      setBp("trunk", "is-open", vm.trunk && vm.trunk.s && vm.trunk.s.state === "open");
      setBp("tailgate_moving", "is-moving", this._isOn(vm.tailMoving));
      setBp("sunroof_blind", "is-open", this._isOn(vm.sunroofBlind));
      setBp("headlights", "is-on", Boolean(this._pendingKeys.has("flash_lights")));

      var bpLock = root.querySelector("[data-bp-lock]");
      if (bpLock) {
        bpLock.classList.toggle("is-unlocked", Boolean(vm.lock && vm.lock.s && vm.lock.s.state !== "locked"));
      }

      var winOpen = this._isOn(vm.winFL) || this._isOn(vm.winFR) || this._isOn(vm.winRL) || this._isOn(vm.winRR) ||
        (vm.windowsCov && vm.windowsCov.s && vm.windowsCov.s.state === "open");
      setBp("windows", "is-open", winOpen);
      setBp("windows", "is-window-open", winOpen);

      var sunMoveState = (vm.sunroofMove && vm.sunroofMove.s && vm.sunroofMove.s.state) ? String(vm.sunroofMove.s.state) : "";
      var sunCovOpen = Boolean(vm.sunroofCov && vm.sunroofCov.s && vm.sunroofCov.s.state === "open");
      var sunTilted = !sunCovOpen && /tilt/i.test(sunMoveState);
      var sunOpen = sunCovOpen || /open|mov|tilt/i.test(sunMoveState);
      setBp("sunroof", "is-open", sunOpen);
      setBp("sunroof", "is-window-open", sunOpen);
      setBp("sunroof", "is-tilted", sunTilted);

      for (var ti = 0; ti < vm.tpmsCorners.length; ti += 1) {
        var tp = vm.tpmsCorners[ti];
        var box = root.querySelector('[data-tpms="' + tp.pos + '"]');
        var pEl = root.querySelector('[data-tpms-press="' + tp.pos + '"]');
        var tEl = root.querySelector('[data-tpms-temp="' + tp.pos + '"]');
        var wheelEl = root.querySelector('[data-bp-wheel="' + tp.pos + '"]');
        var isAlert = this._isOn(tp.w);
        if (box) {
          box.classList.toggle("is-alert", isAlert);
          box.classList.toggle("is-ok", !isAlert && Boolean(tp.p && !this._dead(tp.p.s)));
        }
        if (wheelEl) wheelEl.classList.toggle("is-alert", isAlert);
        if (pEl) pEl.textContent = (tp.p && !this._dead(tp.p.s)) ? this._disp(tp.p.s) : "—";
        if (tEl) tEl.textContent = (tp.temp && !this._dead(tp.temp.s)) ? this._disp(tp.temp.s) : "";
      }

      // Device tracker (zone label only — NEVER raw lat/lon)
      var trkEl = root.querySelector('[data-bind="trackerText"]');
      if (trkEl && vm.tracker) {
        var st = vm.tracker.s ? vm.tracker.s.state : "unknown";
        if (st === "home") trkEl.textContent = t.atHome;
        else if (st === "not_home") trkEl.textContent = t.away;
        else trkEl.textContent = this._dead(vm.tracker.s) ? "—" : st;
      }
      // Integrated statistics modal bindings
      var statsBtnEl = root.querySelector('[data-bind="statsBtn"]');
      if (statsBtnEl) {
        statsBtnEl.setAttribute("aria-label", t.statsBtnLabel);
        statsBtnEl.setAttribute("title", t.statsCardDefaultTitle);
      }
      var statsTitleEl = root.querySelector('[data-bind="statsTitle"]');
      if (statsTitleEl) statsTitleEl.textContent = t.statsCardDefaultTitle;
      this._syncResetButtonsState();

      if (vm.hasChargingStats) {
        var scopeBtns = root.querySelectorAll("[data-stats-scope]");
        for (var scIdx = 0; scIdx < scopeBtns.length; scIdx += 1) {
          var sVal = scopeBtns[scIdx].getAttribute("data-stats-scope");
          var sOn = sVal === this._statsScope;
          scopeBtns[scIdx].classList.toggle("is-active", sOn);
          scopeBtns[scIdx].setAttribute("aria-pressed", sOn ? "true" : "false");
        }

        var kpiList = [
          { cellBind: "chgTodayCell", valBind: "chgTodayVal", subBind: "chgTodaySub", ent: vm.chgToday },
          { cellBind: "chgMonthCell", valBind: "chgMonthVal", subBind: "chgMonthSub", ent: vm.chgMonth },
          { cellBind: "chgYearCell", valBind: "chgYearVal", subBind: "chgYearSub", ent: vm.chgYear },
          { cellBind: "chgStartCell", valBind: "chgStartVal", subBind: "chgStartSub", ent: vm.chgFromStart },
        ];
        for (var ki = 0; ki < kpiList.length; ki += 1) {
          var kpi = kpiList[ki];
          var modalCell = root.querySelector('[data-bind="' + kpi.cellBind + '"]');
          var valEl = root.querySelector('[data-bind="' + kpi.valBind + '"]');
          var subEl = root.querySelector('[data-bind="' + kpi.subBind + '"]');
          var mirrorCell = root.querySelector('[data-stats-mirror="' + kpi.cellBind + '"]');
          var mirrorVal = root.querySelector('[data-stats-mirror="' + kpi.valBind + '"]');
          var kEnt = kpi.ent;
          syncInteractiveCellAttrs(modalCell, kEnt);
          syncInteractiveCellAttrs(mirrorCell, kEnt);
          if (mirrorVal) {
            mirrorVal.textContent = formatChargingKpiValue(kEnt, hass, vm.lang, "all");
          }
          if (!kEnt || isDeadStateObj(kEnt.s)) {
            if (valEl) valEl.textContent = "—";
            if (subEl) {
              subEl.classList.add("hidden");
              subEl.textContent = "";
            }
            continue;
          }
          var kAttrs = kEnt.s.attributes || {};
          var homeNum = safeNonNegNumber(kAttrs.home_kwh);
          var awayNum = safeNonNegNumber(kAttrs.away_kwh);
          var sessions = (typeof kAttrs.sessions_count === "number" && isFinite(kAttrs.sessions_count))
            ? Math.max(0, Math.round(kAttrs.sessions_count))
            : 0;
          if (valEl) {
            valEl.textContent = formatChargingKpiValue(kEnt, hass, vm.lang, this._statsScope);
          }
          if (subEl) {
            if (this._statsScope === "all" && (homeNum !== null || awayNum !== null)) {
              var subTxt = t.homeEnergy + " " + formatCompactNumber(homeNum || 0) + " · " +
                t.awayEnergy + " " + formatCompactNumber(awayNum || 0) +
                (sessions > 0 ? " · " + sessions + " " + t.statsSessionsShort : "");
              subEl.textContent = subTxt;
              subEl.classList.remove("hidden");
            } else {
              subEl.textContent = "";
              subEl.classList.add("hidden");
            }
          }
        }

        var chartBtns = root.querySelectorAll("[data-stats-chart]");
        for (var chIdx = 0; chIdx < chartBtns.length; chIdx += 1) {
          var cVal = chartBtns[chIdx].getAttribute("data-stats-chart");
          var cOn = cVal === this._statsChartRange;
          chartBtns[chIdx].classList.toggle("is-active", cOn);
          chartBtns[chIdx].setAttribute("aria-pressed", cOn ? "true" : "false");
        }

        var legendEl = root.querySelector('[data-bind="chartLegend"]');
        if (legendEl) {
          if (this._statsScope === "home") {
            legendEl.innerHTML = '<span class="legend-item"><span class="legend-swatch is-home"></span>' + escapeHtml(t.homeEnergy) + "</span>";
          } else if (this._statsScope === "away") {
            legendEl.innerHTML = '<span class="legend-item"><span class="legend-swatch is-away"></span>' + escapeHtml(t.awayEnergy) + "</span>";
          } else {
            legendEl.innerHTML =
              '<span class="legend-item"><span class="legend-swatch is-home"></span>' + escapeHtml(t.homeEnergy) + "</span>" +
              '<span class="legend-item"><span class="legend-swatch is-away"></span>' + escapeHtml(t.awayEnergy) + "</span>";
          }
        }

        var seriesRaw = this._statsChartRange === "12m"
          ? (vm.chgYear && vm.chgYear.s && vm.chgYear.s.attributes ? vm.chgYear.s.attributes.monthly_series : null)
          : (vm.chgToday && vm.chgToday.s && vm.chgToday.s.attributes ? vm.chgToday.s.attributes.daily_series : null);
        var seriesSig = "";
        try { seriesSig = JSON.stringify(seriesRaw || []); } catch (e) { seriesSig = ""; }
        var chartSig = vm.lang + "|" + this._statsScope + "|" + this._statsChartRange + "|" + seriesSig;
        if (chartSig !== this._lastStatsChartSig) {
          this._lastStatsChartSig = chartSig;
          var chartStage = root.querySelector('[data-bind="chartStage"]');
          var chartData = buildChargingChartData(vm.chgToday, vm.chgYear, this._statsScope, this._statsChartRange, t);
          this._chartMeta = {
            scope: this._statsScope,
            range: this._statsChartRange,
            pointsCount: chartData.points.length,
            maxTotal: chartData.maxTotal,
          };
          if (chartStage) {
            chartStage.innerHTML = renderChargingChartSvg(chartData, this._statsScope, this._statsChartRange, t);
          }
          var tipEl = root.querySelector('[data-bind="chartTooltip"]');
          if (tipEl) {
            tipEl.textContent = "";
            tipEl.classList.add("hidden");
          }
        }
      }

      if (vm.hasAnyCons || root.querySelector('[data-stats-mirror="consEvRow"]')) {
        applyConsumptionBindings(root, hass, this._consUnitModes, vm);
      }

      // Maintenance & VIN recall dialog bindings
      var mvm = vm.maintVm;
      if (mvm && mvm.hasMaintenance) {
        var maintBtnEl = root.querySelector('[data-bind="maintBtn"]');
        if (maintBtnEl) {
          maintBtnEl.setAttribute("aria-label", t.maintBtnLabel);
          maintBtnEl.setAttribute("title", t.maintDialogTitle);
          maintBtnEl.disabled = false;
          maintBtnEl.classList.remove("is-car-in-use");
        }
        var maintDotEl = root.querySelector('[data-bind="maintBtnDot"]');
        if (maintDotEl) {
          var mAlert = (mvm.recallPendingOn && mvm.recallSeverity === "alert") || mvm.serviceStatus === "overdue";
          var mWarn = !mAlert && (mvm.recallPendingOn || mvm.serviceStatus === "due_soon" || mvm.serviceDueOn);
          maintDotEl.classList.toggle("is-alert", mAlert);
          maintDotEl.classList.toggle("is-warn", mWarn);
          maintDotEl.classList.toggle("hidden", !(mAlert || mWarn));
          maintDotEl.hidden = !(mAlert || mWarn);
        }
        var maintErrBanner = root.querySelector('[data-bind="maintErrorBanner"]');
        var maintErrText = root.querySelector('[data-bind="maintErrorText"]');
        if (maintErrBanner && maintErrText) {
          var hasMaintErr = Boolean(this._maintErrorMsg);
          maintErrBanner.classList.toggle("hidden", !hasMaintErr);
          maintErrBanner.hidden = !hasMaintErr;
          maintErrText.textContent = this._maintErrorMsg || "";
        }

        if (mvm.hasRecalls) {
          var rcBadge = root.querySelector('[data-bind="maintRecallBadge"]');
          if (rcBadge) {
            rcBadge.className = "badge";
            if (mvm.recallCount !== null && mvm.recallCount > 0) {
              rcBadge.classList.add(mvm.recallSeverity === "alert" ? "is-coral" : "is-amber");
              rcBadge.textContent = formatRecallCountText(t, mvm.recallKind, mvm.recallCount);
            } else if (mvm.recallCount === 0) {
              rcBadge.classList.add("is-emerald");
              rcBadge.textContent = t.maintRecallOkBadge;
            } else if (mvm.recallCheckStatus === "rate_limited" || mvm.recallErrorCode === "rate_limited") {
              rcBadge.textContent = t.maintRecallRateLimited;
            } else if (mvm.recallCheckStatus === "invalid_vin" || mvm.recallErrorCode === "invalid_vin") {
              rcBadge.textContent = t.maintRecallInvalidVin;
            } else if (mvm.recallCheckStatus === "error" || mvm.recallErrorCode) {
              rcBadge.textContent = t.maintRecallErrorBadge;
            } else if (mvm.recallEnabled === false) {
              rcBadge.textContent = t.maintRecallDisabledBadge;
            } else {
              rcBadge.textContent = t.maintRecallNeverBadge;
            }
          }
          var rcSummary = root.querySelector('[data-bind="maintRecallSummary"]');
          if (rcSummary) {
            if (mvm.recallCount !== null && mvm.recallCount > 0) {
              var sParts = [t.maintRecallCountLabel + ": " + mvm.recallCount];
              if (mvm.recallDuration) sParts.push(t.maintRecallDurationLabel + ": " + mvm.recallDuration);
              rcSummary.textContent = sParts.join(" · ");
            } else if (mvm.recallCount === 0) {
              rcSummary.textContent = t.maintRecallNoneMsg;
            } else {
              rcSummary.textContent = mvm.recallErrorCode
                ? (t.maintRecallErrorBadge + " (" + mvm.recallErrorCode + ")")
                : t.maintRecallNoCacheMsg;
            }
          }
          var rcWarnNote = root.querySelector('[data-bind="maintRecallWarnNote"]');
          if (rcWarnNote) {
            var showStaleWarn = Boolean(mvm.recallCount !== null && mvm.recallCheckStatus && mvm.recallCheckStatus !== "ok");
            rcWarnNote.classList.toggle("hidden", !showStaleWarn);
            rcWarnNote.hidden = !showStaleWarn;
            rcWarnNote.textContent = showStaleWarn
              ? t.maintRecallStaleWarn.replace("{code}", mvm.recallErrorCode || mvm.recallCheckStatus)
              : "";
          }
          var upgList = root.querySelector('[data-bind="maintRecallUpgrades"]');
          if (upgList) {
            if (mvm.recallUpgrades.length) {
              upgList.innerHTML = mvm.recallUpgrades.map(function (u) {
                return '<li class="maint-upgrade-item">' +
                  '<span class="maint-upgrade-title">' + self._h(u.title) + "</span>" +
                  (u.typeLabel ? '<span class="badge maint-upgrade-type">' + self._h(u.typeLabel) + "</span>" : "") +
                "</li>";
              }).join("");
              upgList.classList.remove("hidden");
              upgList.hidden = false;
            } else {
              upgList.innerHTML = "";
              upgList.classList.add("hidden");
              upgList.hidden = true;
            }
          }
          var lastChkEl = root.querySelector('[data-bind="maintRecallLastCheckVal"]');
          if (lastChkEl) lastChkEl.textContent = formatMaintDateTime(mvm.recallLastChecked, vm.lang);
          var portalWrap = root.querySelector('[data-bind="maintPortalLinkWrap"]');
          if (portalWrap) {
            if (mvm.recallPortalUrl) {
              portalWrap.innerHTML = '<a class="maint-portal-link" data-bind="maintPortalLink" href="' +
                self._h(mvm.recallPortalUrl) + '" target="_blank" rel="noopener noreferrer">' +
                self._h(t.maintOpenPortal) + "</a>";
            } else {
              portalWrap.innerHTML = "";
            }
          }
          var provNoteEl = root.querySelector('[data-bind="maintProviderNote"]');
          if (provNoteEl) {
            provNoteEl.textContent = mvm.recallProviderCountry === "IT"
              ? t.maintProviderNoteIt
              : t.maintProviderNoteGeneric.replace("{country}", mvm.recallProviderCountry);
          }
          var rcTogBtn = root.querySelector('[data-bind="maintRecallToggleBtn"]');
          if (rcTogBtn && vm.recallCheckSw) {
            var rcOn = this._isOn(vm.recallCheckSw);
            rcTogBtn.classList.toggle("is-emerald", rcOn);
            rcTogBtn.setAttribute("aria-pressed", rcOn ? "true" : "false");
            var rcTogText = t.maintRecallAutoLabel + ": " + (rcOn ? t.on : t.off);
            if (rcTogBtn.getAttribute("data-btn-sig") !== rcTogText) {
              rcTogBtn.setAttribute("data-btn-sig", rcTogText);
              rcTogBtn.innerHTML = svgIcon("shield", "btn-ico") + "<span>" + self._h(rcTogText) + "</span>";
            }
          }
        }

        if (mvm.hasService) {
          var svcBadge = root.querySelector('[data-bind="maintServiceBadge"]');
          if (svcBadge) {
            svcBadge.className = "badge";
            if (mvm.serviceStatus === "overdue") {
              svcBadge.classList.add("is-coral");
              svcBadge.textContent = t.maintStatusOverdue;
            } else if (mvm.serviceStatus === "due_soon") {
              svcBadge.classList.add("is-amber");
              svcBadge.textContent = t.maintStatusDueSoon;
            } else if (mvm.serviceStatus === "ok") {
              svcBadge.classList.add("is-emerald");
              svcBadge.textContent = t.maintStatusOk;
            } else {
              svcBadge.textContent = t.maintStatusUnknown;
            }
          }
          var kmTxt = root.querySelector('[data-bind="maintKmText"]');
          var kmBarWrap = root.querySelector('[data-bind="maintKmBarWrap"]');
          var kmBar = root.querySelector('[data-bind="maintKmBar"]');
          if (kmTxt) {
            if (mvm.kmRemaining !== null) {
              var kmLabel = mvm.kmRemaining <= 0
                ? t.maintKmOverdue.replace("{km}", String(Math.abs(Math.round(mvm.kmRemaining))))
                : t.maintKmRemaining.replace("{km}", String(Math.round(mvm.kmRemaining)));
              kmTxt.textContent = mvm.nextServiceKm !== null
                ? (kmLabel + " · " + t.maintTargetPrefix + " " + Math.round(mvm.nextServiceKm) + " km")
                : kmLabel;
            } else {
              kmTxt.textContent = mvm.nextServiceKm !== null
                ? ("— · " + t.maintTargetPrefix + " " + Math.round(mvm.nextServiceKm) + " km")
                : "—";
            }
          }
          if (kmBarWrap && kmBar) {
            var showKmBar = mvm.kmProgressPct !== null;
            kmBarWrap.classList.toggle("hidden", !showKmBar);
            kmBarWrap.hidden = !showKmBar;
            if (showKmBar) {
              kmBar.style.setProperty("width", mvm.kmProgressPct.toFixed(0) + "%");
              var kmOver = mvm.kmRemaining !== null && mvm.kmRemaining <= 0;
              var kmWarn = !kmOver && mvm.kmRemaining !== null && mvm.warnKm !== null && mvm.kmRemaining <= mvm.warnKm;
              kmBar.classList.toggle("is-coral", kmOver);
              kmBar.classList.toggle("is-amber", kmWarn);
            }
          }

          var daysTxt = root.querySelector('[data-bind="maintDaysText"]');
          var daysBarWrap = root.querySelector('[data-bind="maintDaysBarWrap"]');
          var daysBar = root.querySelector('[data-bind="maintDaysBar"]');
          var hasDateTarget = Boolean(mvm.lastServiceDate) && mvm.daysRemaining !== null;
          if (daysTxt) {
            if (hasDateTarget) {
              var dLabel = mvm.daysRemaining <= 0
                ? t.maintDaysOverdue.replace("{days}", String(Math.abs(Math.round(mvm.daysRemaining))))
                : t.maintDaysRemaining.replace("{days}", String(Math.round(mvm.daysRemaining)));
              daysTxt.textContent = mvm.nextServiceDate ? (dLabel + " · " + mvm.nextServiceDate) : dLabel;
            } else {
              daysTxt.textContent = t.maintMissingDateHint;
            }
          }
          if (daysBarWrap && daysBar) {
            var showDaysBar = hasDateTarget && mvm.daysProgressPct !== null;
            daysBarWrap.classList.toggle("hidden", !showDaysBar);
            daysBarWrap.hidden = !showDaysBar;
            if (showDaysBar) {
              daysBar.style.setProperty("width", mvm.daysProgressPct.toFixed(0) + "%");
              var dOver = mvm.daysRemaining !== null && mvm.daysRemaining <= 0;
              var dWarn = !dOver && mvm.daysRemaining !== null && mvm.warnDays !== null && mvm.daysRemaining <= mvm.warnDays;
              daysBar.classList.toggle("is-coral", dOver);
              daysBar.classList.toggle("is-amber", dWarn);
            }
          }

          var recNote = root.querySelector('[data-bind="maintRecordDisabledNote"]');
          if (recNote) {
            recNote.classList.toggle("hidden", mvm.odoValid);
            recNote.hidden = mvm.odoValid;
          }

          var isMaintPending = this._pendingKeys.has("maint_update");
          var maintFieldDefs = [
            { field: "last_service_km", val: mvm.lastServiceKm !== null ? String(mvm.lastServiceKm) : "" },
            { field: "last_service_date", val: mvm.lastServiceDate || "" },
            { field: "interval_km", val: mvm.intervalKm !== null ? String(mvm.intervalKm) : "" },
            { field: "interval_months", val: mvm.intervalMonths !== null ? String(mvm.intervalMonths) : "" },
            { field: "warn_km", val: mvm.warnKm !== null ? String(mvm.warnKm) : "" },
            { field: "warn_days", val: mvm.warnDays !== null ? String(mvm.warnDays) : "" },
          ];
          for (var mfi = 0; mfi < maintFieldDefs.length; mfi += 1) {
            var mfd = maintFieldDefs[mfi];
            var mfEl = root.querySelector('[data-maint-input="' + mfd.field + '"]');
            if (!mfEl) continue;
            if (root.activeElement === mfEl || this._maintDirty || isMaintPending) {
              if (root.activeElement !== mfEl && this._maintDraft && Object.prototype.hasOwnProperty.call(this._maintDraft, mfd.field)) {
                mfEl.value = this._maintDraft[mfd.field];
              }
              continue;
            }
            mfEl.value = mfd.val;
          }

          var saveStatusEl = root.querySelector('[data-bind="maintSaveStatus"]');
          if (saveStatusEl) {
            saveStatusEl.classList.toggle("hidden", !this._maintSaveSuccess);
            saveStatusEl.hidden = !this._maintSaveSuccess;
          }
        }
        this._syncMaintButtonsState();
      }

      if (this._dialogCtrl.pendingAction) {
        this._dialogCtrl.syncTexts(t, this._dialogCtrl.pendingAction.confirmLabel);
      }
    }
  }

  LepasCard._helpers = {
    CARD_VERSION: CARD_VERSION,
    COLORS: VALID_COLORS.slice(),
    COLOR_ALIASES: Object.assign({}, COLOR_ALIASES),
    VALID_TABS: VALID_TABS.slice(),
    VALID_LAYOUTS: VALID_LAYOUTS.slice(),
    VALID_STATS_SCOPES: VALID_STATS_SCOPES.slice(),
    VALID_STATS_CHARTS: VALID_STATS_CHARTS.slice(),
    CONFIRM_ACTIONS: CONFIRM_ACTIONS,
    resolveColor: resolveColor,
    resolveCardColor: resolveCardColor,
    resolveHeroImage: resolveHeroImage,
    sanitizeUrl: sanitizeUrl,
    escapeHtml: escapeHtml,
    requiresConfirmation: requiresConfirmation,
    formatCommandOutcome: formatCommandOutcome,
    resolveClimateDurationOptions: resolveClimateDurationOptions,
    getTexts: getTexts,
    formatMetric: formatMetric,
    translateOption: translateOption,
    computeToggleDays: computeToggleDays,
    presetForDays: presetForDays,
    presetDaysForKey: presetDaysForKey,
    ALLOWED_CLIMATE_EXTRAS: ALLOWED_CLIMATE_EXTRAS.slice(),
    filterAllowedClimateExtras: filterAllowedClimateExtras,
    computeToggleClimateExtras: computeToggleClimateExtras,
    formatCarNextDeparture: formatCarNextDeparture,
    resolveSocChargingState: resolveSocChargingState,
    buildChargingChartData: buildChargingChartData,
    minutesToHhmm: minutesToHhmm,
    parseRemainingChargeMinutes: parseRemainingChargeMinutes,
    resolveChargeTimelineState: resolveChargeTimelineState,
    classifyRecallCampaigns: classifyRecallCampaigns,
    svgIcon: svgIcon,
  };

  if (!customElements.get("lepas-card-editor")) {
    customElements.define("lepas-card-editor", LepasCardEditor);
  }
  if (!customElements.get("lepas-card")) {
    customElements.define("lepas-card", LepasCard);
  }
  window.customCards = window.customCards || [];
  if (!window.customCards.some(function (c) { return c.type === "lepas-card"; })) {
    window.customCards.push({
      type: "lepas-card",
      name: "Lepas Card",
      preview: true,
      description: "Matte Titanium OEM dashboard card for Lepas Connect (responsive 4-tab / cockpit, blueprint SVG, TPMS, climate, charging, departures, stats modal).",
    });
  }
})();
