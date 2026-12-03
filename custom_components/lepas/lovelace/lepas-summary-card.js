/*
 * Lepas vehicle summary card — Matte Titanium OEM showroom edition (Lepas Connect v1.38.1).
 *
 * Compact status and range summary card with native top-layer <dialog> popup
 * lazy-mounting <lepas-card>, safe navigation mode, or standalone display mode.
 *
 * Compatibility constraints:
 *   - Strict ES2019: zero optional chaining or nullish coalescing operators
 *   - Zero top-level module syntax (passes CJS syntax checks and HA extra JS loading)
 */
(function () {
  var CARD_VERSION = "1.38.1";
  var _gradSeq = 0;
  var _popupSeq = 0;
  var _cardLoadPromise = null;

  var VALID_COLORS = ["grey", "teal", "violet", "black", "white"];
  var VALID_THEMES = ["dark", "light", "auto"];
  var VALID_ACTION_MODES = ["popup", "navigate", "none"];
  var VALID_TABS = ["overview", "climate", "charging", "security"];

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
    grey: "/lepas_card/lepas-hero-grey.png?v=1.38.1",
    teal: "/lepas_card/lepas-hero-teal.png?v=1.38.1",
    violet: "/lepas_card/lepas-hero-violet.png?v=1.38.1",
    black: "/lepas_card/lepas-hero-black.png?v=1.38.1",
    white: "/lepas_card/lepas-hero-white.png?v=1.38.1",
  };
  var DEFAULT_HERO = "/lepas_card/lepas-hero.png?v=1.38.1";
  var FULL_CARD_SCRIPT_URL = "/lepas_card/lepas-card.js?v=1.38.1";
  var CARD_LOAD_TIMEOUT_MS = 10000;
  var RING_CIRCUMFERENCE = 175.93;

  var I18N = {
    it: {
      colors: { auto: "Auto", grey: "Grigio", teal: "Ottanio", violet: "Viola", black: "Nero", white: "Bianco" },
      tabs: { overview: "Plancia", climate: "Clima", charging: "Ricarica", security: "Sicurezza" },
      themes: { dark: "Scuro", light: "Chiaro", auto: "Auto (Home Assistant)" },
      actionModes: {
        popup: "Popup scheda completa",
        navigate: "Naviga a vista",
        none: "Solo riepilogo (nessuna)",
      },
      eyebrowHome: "CASA",
      eyebrowAway: "FUORI CASA",
      phev: "PHEV",
      electric: "ELECTRIC",
      charging: "In carica",
      inUse: "In uso",
      climateActive: "Clima attivo",
      parked: "Spenta",
      pluggedShort: "Collegata",
      unpluggedShort: "Scollegata",
      unlockedHint: "Sbloccata",
      doorOpenHint: "Portiere aperte",
      rangeLabel: "Autonomia",
      evShort: "EV",
      fuelShort: "Benzina",
      odometerLabel: "Odometro",
      footerPopup: "Apri controlli",
      footerNavigate: "Apri vista veicolo",
      popupTitle: "Controlli veicolo",
      closeDialog: "Chiudi",
      popupLoading: "Caricamento scheda controlli…",
      popupLoadError: "Impossibile caricare la scheda controlli.",
      socAria: "Batteria",
      editorColor: "Colore veicolo",
      editorActionMode: "Azione footer",
      editorNavPath: "Percorso navigazione",
      editorPopupTab: "Tab iniziale popup",
      editorTheme: "Tema",
      editorTitle: "Titolo",
      editorEyebrow: "Entità superiore (opzionale)",
      editorImage: "URL immagine (opzionale)",
      editorFooterLabel: "Etichetta footer (opzionale)",
    },
    en: {
      colors: { auto: "Auto", grey: "Grey", teal: "Teal", violet: "Violet", black: "Black", white: "White" },
      tabs: { overview: "Overview", climate: "Climate", charging: "Charging", security: "Security" },
      themes: { dark: "Dark", light: "Light", auto: "Auto (Home Assistant)" },
      actionModes: {
        popup: "Full card popup",
        navigate: "Navigate to view",
        none: "Summary only (none)",
      },
      eyebrowHome: "HOME",
      eyebrowAway: "AWAY",
      phev: "PHEV",
      electric: "ELECTRIC",
      charging: "Charging",
      inUse: "In use",
      climateActive: "Climate active",
      parked: "Parked",
      pluggedShort: "Plugged",
      unpluggedShort: "Unplugged",
      unlockedHint: "Unlocked",
      doorOpenHint: "Doors open",
      rangeLabel: "Range",
      evShort: "EV",
      fuelShort: "Fuel",
      odometerLabel: "Odometer",
      footerPopup: "Open controls",
      footerNavigate: "Open vehicle view",
      popupTitle: "Vehicle controls",
      closeDialog: "Close",
      popupLoading: "Loading vehicle controls…",
      popupLoadError: "Unable to load vehicle controls card.",
      socAria: "Battery",
      editorColor: "Vehicle color",
      editorActionMode: "Footer action",
      editorNavPath: "Navigation path",
      editorPopupTab: "Popup default tab",
      editorTheme: "Theme",
      editorTitle: "Title",
      editorEyebrow: "Top entity (optional)",
      editorImage: "Image URL (optional)",
      editorFooterLabel: "Footer label (optional)",
    },
    nl: {
      colors: { auto: "Auto", grey: "Grijs", teal: "Zeegroen", violet: "Violet", black: "Zwart", white: "Wit" },
      tabs: { overview: "Overzicht", climate: "Klimaat", charging: "Laden", security: "Beveiliging" },
      themes: { dark: "Donker", light: "Licht", auto: "Auto (Home Assistant)" },
      actionModes: {
        popup: "Volledige kaart-pop-up",
        navigate: "Navigeer naar weergave",
        none: "Alleen overzicht (geen)",
      },
      eyebrowHome: "THUIS",
      eyebrowAway: "BUITENSHUIS",
      phev: "PHEV",
      electric: "ELECTRIC",
      charging: "Opladen",
      inUse: "In gebruik",
      climateActive: "Klimaat actief",
      parked: "Geparkeerd",
      pluggedShort: "Aangesloten",
      unpluggedShort: "Losgekoppeld",
      unlockedHint: "Ontgrendeld",
      doorOpenHint: "Portieren open",
      rangeLabel: "Bereik",
      evShort: "EV",
      fuelShort: "Benzine",
      odometerLabel: "Kilometerstand",
      footerPopup: "Bediening openen",
      footerNavigate: "Voertuigweergave openen",
      popupTitle: "Voertuigbediening",
      closeDialog: "Sluiten",
      popupLoading: "Voertuigbediening laden…",
      popupLoadError: "Kan bedieningskaart niet laden.",
      socAria: "Accu",
      editorColor: "Voertuigkleur",
      editorActionMode: "Voettekstactie",
      editorNavPath: "Navigatiepad",
      editorPopupTab: "Standaardtab pop-up",
      editorTheme: "Thema",
      editorTitle: "Titel",
      editorEyebrow: "Bovenste entiteit (optioneel)",
      editorImage: "Afbeeldings-URL (optioneel)",
      editorFooterLabel: "Voettekstlabel (optioneel)",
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

  function sanitizeImageUrl(url) {
    if (url == null) return "";
    var s = String(url).trim();
    if (!s) return "";
    if (/[\u0000-\u001F\u007F]/.test(s)) return "";
    if (/^(?:https?:\/\/|\/(?!\/))/i.test(s)) {
      return s.replace(/["'()\\<>\s]/g, encodeURIComponent);
    }
    return "";
  }

  function sanitizeNavPath(path) {
    if (path == null) return "";
    var s = String(path).trim();
    if (!s) return "";
    if (/[\u0000-\u001F\u007F]/.test(s)) return "";
    if (/^\/(?!\/)/.test(s)) {
      return s.replace(/["'\\<>\s]/g, encodeURIComponent);
    }
    return "";
  }

  function stripVin(text) {
    var s = String(text == null ? "" : text);
    return s
      .replace(/\s*\([A-HJ-NPR-Z0-9]{17}\)/gi, "")
      .replace(/\b[A-HJ-NPR-Z0-9]{17}\b/gi, "")
      .replace(/\s{2,}/g, " ")
      .trim();
  }

  function isDeadStateObj(s) {
    if (!s || s.state == null) return true;
    var v = String(s.state).trim().toLowerCase();
    return !v || v === "unknown" || v === "unavailable";
  }

  function isEntityOn(ent) {
    return Boolean(ent && ent.s && String(ent.s.state || "").toLowerCase() === "on");
  }

  function parseStateNumber(s) {
    if (isDeadStateObj(s)) return null;
    var n = parseFloat(String(s.state));
    return isNaN(n) || !isFinite(n) ? null : n;
  }

  function formatMetricInteger(s) {
    if (isDeadStateObj(s)) return "—";
    var rawStr = String(s.state).trim();
    var u = (s.attributes && s.attributes.unit_of_measurement)
      ? String(s.attributes.unit_of_measurement).trim()
      : "";
    var n = Number(rawStr);
    if (isNaN(n) || !isFinite(n)) return u ? rawStr + " " + u : rawStr;
    var v = String(Math.round(n));
    return u ? v + " " + u : v;
  }

  function formatDecimal(n, decimals, lang) {
    var factor = Math.pow(10, decimals);
    var v = String(Math.round(n * factor) / factor);
    if (lang === "it" || lang === "nl") {
      v = v.replace(".", ",");
    }
    return v;
  }

  function formatPower(s, lang) {
    var n = parseStateNumber(s);
    if (n === null) return "";
    var u = (s && s.attributes && s.attributes.unit_of_measurement)
      ? String(s.attributes.unit_of_measurement).trim()
      : "kW";
    return formatDecimal(n, 1, lang) + " " + (u || "kW");
  }

  function formatTemp(n, lang) {
    return formatDecimal(n, 1, lang);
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
      var safeCfg = sanitizeImageUrl(cfg.image);
      if (safeCfg) return safeCfg;
    }
    if (Array.isArray(items)) {
      for (var i = 0; i < items.length; i += 1) {
        var r = items[i];
        var attrImg = r && r.s && r.s.attributes && r.s.attributes.vehicle_image;
        if (attrImg) {
          var safeAttr = sanitizeImageUrl(attrImg);
          if (safeAttr) return safeAttr;
        }
      }
    }
    var color = resolveCardColor(cfg, items);
    return HERO_IMAGES[color] || DEFAULT_HERO;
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

  function resolveChargingState(chgSwitch, chgStatus, chgPower) {
    var statusStr = (chgStatus && chgStatus.s && !isDeadStateObj(chgStatus.s))
      ? String(chgStatus.s.state || "").trim().toLowerCase()
      : "";
    var statusSaysOff = Boolean(
      statusStr &&
      /^(?:non\s+in\s+ricaric|not\s+charg|niet(?:\s+aan\s+het)?\s+opladen|ricarica\s+completat|charge\s+complet|opladen\s+voltooid|complet|idle|off|0\b)/i.test(statusStr)
    );
    var statusSaysOn = Boolean(
      statusStr && !statusSaysOff &&
      (/^(?:in\s+ricarica|charging|opladen|1)$/i.test(statusStr) || /\bcharg(?:ing|e)\b/i.test(statusStr))
    );
    var powerKw = parseStateNumber(chgPower ? chgPower.s : null);
    return Boolean(
      isEntityOn(chgSwitch) ||
      statusSaysOn ||
      (!statusStr && !statusSaysOff && powerKw !== null && powerKw > 0.1)
    );
  }

  function resolveSafeLocationLabel(atHome, tracker, t) {
    if (atHome && !isDeadStateObj(atHome.s)) {
      if (isEntityOn(atHome)) return t.eyebrowHome;
    }
    if (tracker && !isDeadStateObj(tracker.s)) {
      var st = String(tracker.s.state || "").trim();
      var lower = st.toLowerCase();
      if (lower === "home") return t.eyebrowHome;
      if (lower === "not_home" || lower === "away") return t.eyebrowAway;
      var looksLikeCoords = /^-?\d+(?:\.\d+)?\s*[,;\s]\s*-?\d+(?:\.\d+)?$/.test(st);
      if (st && !looksLikeCoords) {
        var clean = stripVin(st);
        if (clean) return clean.toUpperCase();
      }
    }
    if (atHome && !isDeadStateObj(atHome.s)) {
      return isEntityOn(atHome) ? t.eyebrowHome : t.eyebrowAway;
    }
    return "";
  }

  function resolveEyebrowEntityValue(hass, entityId, t) {
    if (!hass || !hass.states || !entityId) return "";
    var s = hass.states[entityId];
    if (!s || isDeadStateObj(s)) return "";
    var raw = String(s.state || "").trim();
    if (!raw) return "";
    var looksLikeCoords = /^-?\d+(?:\.\d+)?\s*[,;\s]\s*-?\d+(?:\.\d+)?$/.test(raw);
    if (looksLikeCoords) return "";
    var domain = entityId.indexOf(".") >= 0 ? entityId.slice(0, entityId.indexOf(".")) : "";
    if (domain === "device_tracker" || domain === "person") {
      var lower = raw.toLowerCase();
      if (lower === "home") return t.eyebrowHome;
      if (lower === "not_home" || lower === "away") return t.eyebrowAway;
      return stripVin(raw);
    }
    var formatted = "";
    if (typeof hass.formatEntityState === "function") {
      try {
        formatted = String(hass.formatEntityState(s) || "").trim();
      } catch (e) {
        formatted = "";
      }
    }
    if (!formatted) {
      var unit = s.attributes && s.attributes.unit_of_measurement ? String(s.attributes.unit_of_measurement).trim() : "";
      formatted = unit ? (raw + " " + unit) : raw;
    }
    if (/^-?\d+(?:\.\d+)?\s*[,;\s]\s*-?\d+(?:\.\d+)?$/.test(formatted)) return "";
    return stripVin(formatted);
  }

  function resolveTheme(config, hass) {
    var cfg = config || {};
    var pref = VALID_THEMES.indexOf(cfg.theme) >= 0 ? cfg.theme : "dark";
    if (pref === "light") return "light";
    if (pref === "dark") return "dark";
    if (hass && hass.themes && typeof hass.themes.darkMode === "boolean") {
      return hass.themes.darkMode ? "dark" : "light";
    }
    if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
      try {
        if (window.matchMedia("(prefers-color-scheme: light)").matches) return "light";
      } catch (e) { /* default dark */ }
    }
    return "dark";
  }

  function dispatchMoreInfo(host, id) {
    if (!host || !id) return;
    host.dispatchEvent(new CustomEvent("hass-more-info", {
      bubbles: true,
      composed: true,
      detail: { entityId: id },
    }));
  }

  function clearChildren(el) {
    if (!el) return;
    if (typeof el.replaceChildren === "function") {
      el.replaceChildren();
    } else {
      el.textContent = "";
    }
  }

  function ensureLepasCardLoaded(timeoutMs) {
    if (typeof customElements !== "undefined" && typeof customElements.get === "function" && customElements.get("lepas-card")) {
      return Promise.resolve(true);
    }
    if (_cardLoadPromise) return _cardLoadPromise;
    if (typeof document === "undefined" || typeof document.createElement !== "function") {
      return Promise.resolve(false);
    }
    var effectiveTimeout = typeof timeoutMs === "number" && timeoutMs > 0 ? timeoutMs : CARD_LOAD_TIMEOUT_MS;
    _cardLoadPromise = new Promise(function (resolve) {
      var settled = false;
      var timer = null;
      var finish = function (ok) {
        if (settled) return;
        settled = true;
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        if (!ok) _cardLoadPromise = null;
        resolve(ok);
      };
      var script = document.createElement("script");
      script.async = true;
      script.setAttribute("data-lepas-card-loader", "1");
      script.onload = function () {
        var ready = Boolean(
          typeof customElements !== "undefined" &&
          typeof customElements.get === "function" &&
          customElements.get("lepas-card")
        );
        finish(ready);
      };
      script.onerror = function () {
        finish(false);
      };
      script.src = FULL_CARD_SCRIPT_URL;
      if (typeof script.setAttribute === "function") {
        script.setAttribute("src", FULL_CARD_SCRIPT_URL);
      }
      timer = setTimeout(function () {
        finish(false);
      }, effectiveTimeout);
      var parent = document.head || document.body || document.documentElement;
      if (!parent || typeof parent.appendChild !== "function") {
        finish(false);
        return;
      }
      parent.appendChild(script);
    });
    return _cardLoadPromise;
  }

  function svgIcon(name, cls) {
    var c = cls ? (' class="' + cls + '"') : ' class="lp-ico"';
    var body = "";
    if (name === "chevron") {
      body = '<polyline points="9 6 15 12 9 18"/>';
    } else if (name === "close") {
      body = '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>';
    } else if (name === "bolt") {
      body = '<polygon points="13 2 4 14 11 14 10 22 20 10 13 10 13 2"/>';
    } else {
      body = '<circle cx="12" cy="12" r="4"/>';
    }
    return '<svg' + c + ' viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + body + "</svg>";
  }

  function buildStyles() {
    return [
      ":host {",
      "  display: block;",
      "  container-type: inline-size;",
      "  overflow-anchor: none;",
      "  font-family: var(--ha-card-font-family, inherit);",
      "}",
      "*, *::before, *::after { box-sizing: border-box; }",
      ".sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }",
      ".hidden { display: none !important; }",
      ".num { font-variant-numeric: tabular-nums; }",
      ".lp-ico { width: 18px; height: 18px; flex-shrink: 0; display: block; }",
      "ha-card {",
      "  --lp-canvas: #111317;",
      "  --lp-surface: #181B20;",
      "  --lp-elevated: #21252C;",
      "  --lp-elevated-hover: #272C35;",
      "  --lp-border: rgba(255, 255, 255, 0.09);",
      "  --lp-border-strong: rgba(255, 255, 255, 0.18);",
      "  --lp-text: #F3F4F6;",
      "  --lp-text-secondary: #9CA3AF;",
      "  --lp-text-muted: #6B7280;",
      "  --lp-emerald: #34D399;",
      "  --lp-glacier: #60A5FA;",
      "  --lp-amber: #F59E0B;",
      "  --lp-coral: #EF4444;",
      "  --lp-ring-track: rgba(255, 255, 255, 0.12);",
      "  --lp-stage-shadow: radial-gradient(ellipse at 50% 84%, rgba(0, 0, 0, 0.52) 0%, rgba(0, 0, 0, 0) 70%);",
      "  display: block;",
      "  width: 100%;",
      "  border-radius: 18px;",
      "  border: 1px solid var(--lp-border);",
      "  background: linear-gradient(155deg, #11161d 0%, #171e28 100%);",
      "  color: var(--lp-text);",
      "  overflow: hidden;",
      "  box-shadow: none;",
      "}",
      'ha-card[data-theme="dark"] {',
      "  color-scheme: only dark;",
      "  background: linear-gradient(155deg, #11161d 0%, #171e28 100%);",
      "}",
      'ha-card[data-theme="light"] {',
      "  color-scheme: light;",
      "  --lp-canvas: #F8FAFC;",
      "  --lp-surface: #FFFFFF;",
      "  --lp-elevated: #F1F5F9;",
      "  --lp-elevated-hover: #E2E8F0;",
      "  --lp-border: rgba(15, 23, 42, 0.10);",
      "  --lp-border-strong: rgba(15, 23, 42, 0.20);",
      "  --lp-text: #0F172A;",
      "  --lp-text-secondary: #475569;",
      "  --lp-text-muted: #64748B;",
      "  --lp-ring-track: rgba(15, 23, 42, 0.12);",
      "  --lp-stage-shadow: radial-gradient(ellipse at 50% 84%, rgba(15, 23, 42, 0.18) 0%, rgba(15, 23, 42, 0) 70%);",
      "  background: linear-gradient(155deg, #F8FAFC 0%, #EEF2F6 100%);",
      "}",
      ".summary-shell {",
      "  display: flex;",
      "  flex-direction: column;",
      "  gap: 12px;",
      "  padding: 16px;",
      "}",
      ".summary-top {",
      "  display: flex;",
      "  align-items: flex-start;",
      "  justify-content: space-between;",
      "  gap: 12px;",
      "}",
      ".summary-head {",
      "  display: flex;",
      "  flex-direction: column;",
      "  gap: 4px;",
      "  min-width: 0;",
      "  flex: 1;",
      "}",
      ".eyebrow {",
      "  font-size: 0.68rem;",
      "  font-weight: 700;",
      "  letter-spacing: 0.08em;",
      "  text-transform: uppercase;",
      "  color: var(--lp-text-secondary);",
      "  line-height: 1.2;",
      "  white-space: nowrap;",
      "  overflow: hidden;",
      "  text-overflow: ellipsis;",
      "}",
      ".summary-title {",
      "  margin: 0;",
      "  font-size: 1.24rem;",
      "  font-weight: 700;",
      "  letter-spacing: -0.015em;",
      "  line-height: 1.2;",
      "  color: var(--lp-text);",
      "  white-space: nowrap;",
      "  overflow: hidden;",
      "  text-overflow: ellipsis;",
      "}",
      ".status-pill {",
      "  display: inline-flex;",
      "  align-items: center;",
      "  gap: 7px;",
      "  align-self: flex-start;",
      "  margin-top: 4px;",
      "  padding: 5px 10px;",
      "  border-radius: 999px;",
      "  background: var(--lp-elevated);",
      "  border: 1px solid var(--lp-border);",
      "  font-size: 0.76rem;",
      "  font-weight: 600;",
      "  line-height: 1.2;",
      "  color: var(--lp-text);",
      "  max-width: 100%;",
      "}",
      ".status-text {",
      "  white-space: nowrap;",
      "  overflow: hidden;",
      "  text-overflow: ellipsis;",
      "}",
      ".status-dot {",
      "  width: 7px;",
      "  height: 7px;",
      "  border-radius: 50%;",
      "  flex-shrink: 0;",
      "  background: var(--lp-text-muted);",
      "}",
      '.status-pill[data-status-kind="charging"] .status-dot { background: #10B981; }',
      '.status-pill[data-status-kind="charging"] { border-color: rgba(16, 185, 129, 0.36); }',
      '.status-pill[data-status-kind="in-use"] .status-dot { background: #38BDF8; }',
      '.status-pill[data-status-kind="in-use"] { border-color: rgba(56, 189, 248, 0.36); }',
      '.status-pill[data-status-kind="climate"] .status-dot { background: var(--lp-glacier); }',
      '.status-pill[data-status-kind="climate"] { border-color: rgba(96, 165, 250, 0.36); }',
      '.status-pill[data-status-alert="true"] .status-dot { background: var(--lp-amber); }',
      '.status-pill[data-status-alert="true"] { border-color: rgba(245, 158, 11, 0.42); }',
      ".soc-ring-wrap {",
      "  position: relative;",
      "  width: 68px;",
      "  height: 68px;",
      "  flex-shrink: 0;",
      "  display: inline-flex;",
      "  align-items: center;",
      "  justify-content: center;",
      "  border-radius: 50%;",
      "  background: transparent;",
      "  border: 0;",
      "  padding: 0;",
      "  font: inherit;",
      "  color: inherit;",
      "}",
      '.soc-ring-wrap[data-e] { cursor: pointer; }',
      ".soc-svg {",
      "  position: absolute;",
      "  inset: 0;",
      "  width: 100%;",
      "  height: 100%;",
      "  transform: rotate(-90deg);",
      "  overflow: visible;",
      "}",
      ".soc-track {",
      "  fill: none;",
      "  stroke: var(--lp-ring-track);",
      "  stroke-width: 5;",
      "}",
      ".soc-fg {",
      "  fill: none;",
      "  stroke-width: 5;",
      "  stroke-linecap: round;",
      "}",
      '.soc-ring-wrap[data-soc-tone="charging"] .soc-fg { filter: drop-shadow(0 0 5px rgba(34, 211, 238, 0.45)); }',
      '.soc-ring-wrap[data-soc-tone="normal"] .soc-fg { filter: drop-shadow(0 0 4px rgba(167, 139, 250, 0.36)); }',
      '.soc-ring-wrap[data-soc-tone="warn"] .soc-fg { filter: drop-shadow(0 0 4px rgba(245, 158, 11, 0.45)); }',
      '.soc-ring-wrap[data-soc-tone="low"] .soc-fg { filter: drop-shadow(0 0 5px rgba(239, 68, 68, 0.50)); }',
      ".soc-center {",
      "  position: relative;",
      "  display: flex;",
      "  flex-direction: column;",
      "  align-items: center;",
      "  justify-content: center;",
      "  line-height: 1;",
      "}",
      ".soc-pct {",
      "  font-size: 0.94rem;",
      "  font-weight: 700;",
      "  color: var(--lp-text);",
      "}",
      ".summary-body {",
      "  display: grid;",
      "  grid-template-columns: minmax(0, 1fr) minmax(0, 1.18fr);",
      "  gap: 12px;",
      "  align-items: center;",
      "}",
      ".metrics-col {",
      "  display: flex;",
      "  flex-direction: column;",
      "  gap: 8px;",
      "  min-width: 0;",
      "}",
      ".metric-block {",
      "  display: flex;",
      "  flex-direction: column;",
      "  gap: 2px;",
      "  padding: 10px 12px;",
      "  border-radius: 12px;",
      "  background: var(--lp-surface);",
      "  border: 1px solid var(--lp-border);",
      "  min-width: 0;",
      "}",
      '.metric-block[data-e] { cursor: pointer; }',
      '.metric-block[data-e]:hover { background: var(--lp-elevated); border-color: var(--lp-border-strong); }',
      ".metric-lbl {",
      "  font-size: 0.72rem;",
      "  font-weight: 600;",
      "  color: var(--lp-text-secondary);",
      "  line-height: 1.2;",
      "}",
      ".metric-val {",
      "  font-size: 1.16rem;",
      "  font-weight: 700;",
      "  color: var(--lp-text);",
      "  line-height: 1.22;",
      "  overflow-wrap: anywhere;",
      "}",
      ".metric-sub {",
      "  font-size: 0.72rem;",
      "  font-weight: 500;",
      "  color: var(--lp-text-secondary);",
      "  line-height: 1.25;",
      "  margin-top: 2px;",
      "  overflow-wrap: anywhere;",
      "}",
      ".car-stage {",
      "  position: relative;",
      "  display: flex;",
      "  align-items: center;",
      "  justify-content: center;",
      "  aspect-ratio: 16 / 10;",
      "  width: 100%;",
      "  min-width: 0;",
      "}",
      ".car-stage::after {",
      '  content: "";',
      "  position: absolute;",
      "  inset: 0;",
      "  background: var(--lp-stage-shadow);",
      "  pointer-events: none;",
      "}",
      ".hero-img {",
      "  position: relative;",
      "  z-index: 1;",
      "  width: 100%;",
      "  height: 100%;",
      "  object-fit: contain;",
      "  display: block;",
      "  pointer-events: none;",
      "}",
      ".footer-btn {",
      "  display: flex;",
      "  align-items: center;",
      "  justify-content: space-between;",
      "  gap: 8px;",
      "  width: 100%;",
      "  min-height: 48px;",
      "  padding: 10px 14px;",
      "  border-radius: 12px;",
      "  border: 1px solid var(--lp-border);",
      "  background: var(--lp-elevated);",
      "  font: inherit;",
      "  color: inherit;",
      "  font-size: 0.86rem;",
      "  font-weight: 600;",
      "  cursor: pointer;",
      "  text-align: left;",
      "}",
      ".footer-btn:hover { background: var(--lp-elevated-hover); border-color: var(--lp-border-strong); }",
      ".footer-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }",
      "dialog.lp-popup {",
      "  padding: 0;",
      "  margin: auto;",
      "  border: 1px solid var(--lp-border-strong);",
      "  border-radius: 18px;",
      "  background: var(--lp-canvas);",
      "  color: var(--lp-text);",
      "  width: min(760px, calc(100vw - 24px));",
      "  max-width: 100%;",
      "  max-height: calc(100dvh - 32px);",
      "  overflow: hidden;",
      "  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.65);",
      "}",
      "dialog.lp-popup[open] {",
      "  display: flex;",
      "  flex-direction: column;",
      "}",
      "dialog:modal { overscroll-behavior: contain; }",
      "dialog::backdrop {",
      "  overflow: hidden;",
      "  overscroll-behavior: contain;",
      "  background: rgba(10, 12, 16, 0.72);",
      "  -webkit-backdrop-filter: blur(4px);",
      "  backdrop-filter: blur(4px);",
      "}",
      ".lp-popup-hdr {",
      "  display: flex;",
      "  align-items: center;",
      "  justify-content: space-between;",
      "  gap: 10px;",
      "  padding: 12px 14px;",
      "  background: var(--lp-surface);",
      "  border-bottom: 1px solid var(--lp-border);",
      "  flex-shrink: 0;",
      "}",
      ".lp-popup-title {",
      "  margin: 0;",
      "  font-size: 1rem;",
      "  font-weight: 700;",
      "  color: var(--lp-text);",
      "  min-width: 0;",
      "  white-space: nowrap;",
      "  overflow: hidden;",
      "  text-overflow: ellipsis;",
      "}",
      ".lp-popup-close {",
      "  min-width: 44px;",
      "  min-height: 44px;",
      "  padding: 6px;",
      "  border-radius: 10px;",
      "  border: 1px solid var(--lp-border);",
      "  background: var(--lp-elevated);",
      "  font: inherit;",
      "  color: inherit;",
      "  cursor: pointer;",
      "  display: inline-flex;",
      "  align-items: center;",
      "  justify-content: center;",
      "  flex-shrink: 0;",
      "}",
      ".lp-popup-close:hover { background: var(--lp-elevated-hover); border-color: var(--lp-border-strong); }",
      ".lp-popup-body {",
      "  padding: 10px;",
      "  overflow-y: auto;",
      "  overscroll-behavior: contain;",
      "  flex: 1;",
      "  min-height: 0;",
      "}",
      ".lp-popup-state {",
      "  padding: 28px 16px;",
      "  text-align: center;",
      "  font-size: 0.88rem;",
      "  font-weight: 600;",
      "  color: var(--lp-text-secondary);",
      "}",
      ".lp-popup-state.is-error { color: var(--lp-coral); }",
      "@container (max-width: 349px) {",
      "  .summary-shell { padding: 12px; gap: 10px; }",
      "  .soc-ring-wrap { width: 56px; height: 56px; }",
      "  .soc-pct { font-size: 0.8rem; }",
      "  .summary-body { grid-template-columns: minmax(0, 1fr); gap: 8px; }",
      "  .metrics-col { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }",
      "  .metric-block { padding: 8px 10px; }",
      "  .metric-val { font-size: 1rem; }",
      "}",
      "@supports not (container-type: inline-size) {",
      "  @media (max-width: 349px) {",
      "    .summary-shell { padding: 12px; gap: 10px; }",
      "    .soc-ring-wrap { width: 56px; height: 56px; }",
      "    .soc-pct { font-size: 0.8rem; }",
      "    .summary-body { grid-template-columns: minmax(0, 1fr); gap: 8px; }",
      "    .metrics-col { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }",
      "    .metric-block { padding: 8px 10px; }",
      "    .metric-val { font-size: 1rem; }",
      "  }",
      "}",
      "@media (max-width: 600px) {",
      "  dialog.lp-popup {",
      "    width: 100%;",
      "    max-width: 100%;",
      "    height: 92dvh;",
      "    max-height: 92dvh;",
      "    margin: auto 0 0 0;",
      "    border-radius: 20px 20px 0 0;",
      "    padding-bottom: env(safe-area-inset-bottom);",
      "  }",
      "}",
      "@media (prefers-reduced-motion: no-preference) {",
      "  .soc-fg { transition: stroke-dashoffset 0.35s ease-out; }",
      "}",
      "@media (prefers-reduced-motion: reduce) {",
      "  *, *::before, *::after { animation: none !important; transition: none !important; }",
      "}",
      'button:focus-visible, [role="button"]:focus-visible { outline: 2px solid var(--lp-text); outline-offset: 2px; }',
    ].join("\n");
  }

  function buildEditorStyles() {
    return [
      ":host { display: block; font-family: var(--ha-card-font-family, inherit); color: #F3F4F6; }",
      "*, *::before, *::after { box-sizing: border-box; }",
      "button, input, select { font: inherit; color: inherit; }",
      ".hidden { display: none !important; }",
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
      "button:focus-visible, input:focus-visible, select:focus-visible { outline: 2px solid #F3F4F6; outline-offset: 2px; }",
    ].join("\n");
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

  class LepasSummaryCardEditor extends HTMLElement {
    constructor() {
      super();
      this.attachShadow({ mode: "open" });
      this._config = {};
      this._hass = null;
      this._lang = "en";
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
      } else if (this.shadowRoot) {
        var eyebrowPicker = this.shadowRoot.querySelector('[data-field="eyebrow_entity"]');
        if (eyebrowPicker && eyebrowPicker.tagName && eyebrowPicker.tagName.toLowerCase() === "ha-entity-picker") {
          eyebrowPicker.hass = hass;
        }
      }
    }

    _emitConfig(patch) {
      emitEditorConfig(this, patch, [
        "title",
        "eyebrow",
        "eyebrow_entity",
        "image",
        "color",
        "navigation_path",
        "footer_label",
      ]);
    }

    _handleFieldChange(ev) {
      var target = ev && ev.target;
      if (!target) return;
      var colorBtn = target.closest ? target.closest("[data-color]") : null;
      if (ev.type === "click" && colorBtn) {
        var chosen = colorBtn.getAttribute("data-color");
        this._emitConfig({ color: chosen === "auto" ? "" : chosen });
        this._syncValues();
        return;
      }
      if (ev.type === "value-changed") {
        var pickerField = target.getAttribute("data-field");
        if (!pickerField) return;
        var detailVal = ev.detail && ev.detail.value != null ? ev.detail.value : target.value;
        var vPatch = {};
        vPatch[pickerField] = String(detailVal || "").trim();
        this._emitConfig(vPatch);
        this._syncValues();
        return;
      }
      if (ev.type === "change" || ev.type === "input") {
        var field = target.getAttribute("data-field");
        if (!field) return;
        if (ev.type === "input" && field !== "title" && field !== "eyebrow" && field !== "eyebrow_entity" && field !== "image" && field !== "navigation_path" && field !== "footer_label") {
          return;
        }
        var patch = {};
        patch[field] = String(target.value || "").trim();
        this._emitConfig(patch);
        this._syncValues();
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

      var actionMode = VALID_ACTION_MODES.indexOf(cfg.action_mode) >= 0 ? cfg.action_mode : "popup";
      var actionEl = this.shadowRoot.querySelector('[data-field="action_mode"]');
      if (actionEl) actionEl.value = actionMode;

      var navField = this.shadowRoot.querySelector('[data-bind="navPathField"]');
      if (navField) {
        var showNav = actionMode === "navigate";
        navField.classList.toggle("hidden", !showNav);
        navField.hidden = !showNav;
      }
      var tabField = this.shadowRoot.querySelector('[data-bind="popupTabField"]');
      if (tabField) {
        var showTab = actionMode === "popup";
        tabField.classList.toggle("hidden", !showTab);
        tabField.hidden = !showTab;
      }

      var navEl = this.shadowRoot.querySelector('[data-field="navigation_path"]');
      if (navEl && this.shadowRoot.activeElement !== navEl) navEl.value = cfg.navigation_path || "";

      var tabEl = this.shadowRoot.querySelector('[data-field="popup_default_tab"]');
      if (tabEl) tabEl.value = VALID_TABS.indexOf(cfg.popup_default_tab) >= 0 ? cfg.popup_default_tab : "overview";

      var themeEl = this.shadowRoot.querySelector('[data-field="theme"]');
      if (themeEl) themeEl.value = VALID_THEMES.indexOf(cfg.theme) >= 0 ? cfg.theme : "dark";

      var titleEl = this.shadowRoot.querySelector('[data-field="title"]');
      if (titleEl && this.shadowRoot.activeElement !== titleEl) titleEl.value = cfg.title || "";

      var eyebrowEl = this.shadowRoot.querySelector('[data-field="eyebrow_entity"]');
      if (eyebrowEl) {
        if (eyebrowEl.tagName && eyebrowEl.tagName.toLowerCase() === "ha-entity-picker") {
          eyebrowEl.hass = this._hass;
        }
        if (this.shadowRoot.activeElement !== eyebrowEl) {
          eyebrowEl.value = cfg.eyebrow_entity || "";
        }
      }

      var imgEl = this.shadowRoot.querySelector('[data-field="image"]');
      if (imgEl && this.shadowRoot.activeElement !== imgEl) imgEl.value = cfg.image || "";

      var footerEl = this.shadowRoot.querySelector('[data-field="footer_label"]');
      if (footerEl && this.shadowRoot.activeElement !== footerEl) footerEl.value = cfg.footer_label || "";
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
            "<span>" + escapeHtml(t.colors.auto || "Auto") + "</span>" +
          "</button>";
        var swatchesHtml = autoSwatchHtml + VALID_COLORS.map(function (c) {
          return '<button type="button" class="ed-swatch" data-color="' + c + '">' +
            '<span class="ed-dot" style="background:' + COLOR_SWATCHES[c] + '"></span>' +
            "<span>" + escapeHtml(t.colors[c] || c) + "</span>" +
          "</button>";
        }).join("");

        var actionOpts = VALID_ACTION_MODES.map(function (m) {
          return '<option value="' + m + '">' + escapeHtml(t.actionModes[m] || m) + "</option>";
        }).join("");

        var tabOpts = VALID_TABS.map(function (tb) {
          return '<option value="' + tb + '">' + escapeHtml(t.tabs[tb] || tb) + "</option>";
        }).join("");

        var themeOpts = VALID_THEMES.map(function (th) {
          return '<option value="' + th + '">' + escapeHtml(t.themes[th] || th) + "</option>";
        }).join("");

        var hasHaEntityPicker = typeof customElements !== "undefined" && Boolean(customElements.get("ha-entity-picker"));
        var eyebrowControlHtml = hasHaEntityPicker
          ? '<ha-entity-picker data-field="eyebrow_entity" allow-custom-entity></ha-entity-picker>'
          : '<input type="text" class="ed-input" data-field="eyebrow_entity" placeholder="device_tracker.lepas_location">';

        this.shadowRoot.innerHTML =
          "<style>" + buildEditorStyles() + "</style>" +
          '<div class="ed-wrap">' +
            '<div class="ed-field">' +
              '<span class="ed-lbl">' + escapeHtml(t.editorColor) + "</span>" +
              '<div class="ed-swatches">' + swatchesHtml + "</div>" +
            "</div>" +
            '<div class="ed-field">' +
              '<label class="ed-lbl">' + escapeHtml(t.editorActionMode) + "</label>" +
              '<select class="ed-select" data-field="action_mode">' + actionOpts + "</select>" +
            "</div>" +
            '<div class="ed-field hidden" data-bind="navPathField" hidden>' +
              '<label class="ed-lbl">' + escapeHtml(t.editorNavPath) + "</label>" +
              '<input type="text" class="ed-input" data-field="navigation_path" placeholder="/lovelace/lepas">' +
            "</div>" +
            '<div class="ed-field" data-bind="popupTabField">' +
              '<label class="ed-lbl">' + escapeHtml(t.editorPopupTab) + "</label>" +
              '<select class="ed-select" data-field="popup_default_tab">' + tabOpts + "</select>" +
            "</div>" +
            '<div class="ed-field">' +
              '<label class="ed-lbl">' + escapeHtml(t.editorTheme) + "</label>" +
              '<select class="ed-select" data-field="theme">' + themeOpts + "</select>" +
            "</div>" +
            '<div class="ed-field">' +
              '<label class="ed-lbl">' + escapeHtml(t.editorTitle) + "</label>" +
              '<input type="text" class="ed-input" data-field="title" placeholder="Lepas L8">' +
            "</div>" +
            '<div class="ed-field">' +
              '<label class="ed-lbl">' + escapeHtml(t.editorEyebrow) + "</label>" +
              eyebrowControlHtml +
            "</div>" +
            '<div class="ed-field">' +
              '<label class="ed-lbl">' + escapeHtml(t.editorImage) + "</label>" +
              '<input type="text" class="ed-input" data-field="image" placeholder="/lepas_card/lepas-hero-grey.png?v=' + CARD_VERSION + '">' +
            "</div>" +
            '<div class="ed-field">' +
              '<label class="ed-lbl">' + escapeHtml(t.editorFooterLabel) + "</label>" +
              '<input type="text" class="ed-input" data-field="footer_label" placeholder="' + escapeHtml(t.footerPopup) + '">' +
            "</div>" +
          "</div>";

        this.shadowRoot.addEventListener("click", this._onEvent);
        this.shadowRoot.addEventListener("change", this._onEvent);
        this.shadowRoot.addEventListener("input", this._onEvent);
        this.shadowRoot.addEventListener("value-changed", this._onEvent);
        this._rendered = true;
      }
      this._syncValues();
    }
  }

  class LepasSummaryCard extends HTMLElement {
    constructor() {
      super();
      this.attachShadow({ mode: "open" });
      this._gradPrefix = "lp-sum-grad-" + (++_gradSeq);
      this._popupSeqId = "lp-pop-" + (++_popupSeq);
      this._config = {
        integration: "lepas",
        prefix: "lepas_",
        title: "",
        eyebrow: "",
        eyebrow_entity: "",
        color: "auto",
        image: "",
        theme: "dark",
        action_mode: "popup",
        navigation_path: "",
        footer_label: "",
        popup_default_tab: "overview",
      };
      this._hass = null;
      this._rendered = false;
      this._dialog = null;
      this._popupBody = null;
      this._popupCard = null;
      this._outsidePointerDown = false;
      this._pushedPopupHistory = false;
      this._closingFromPopstate = false;
      this._popstateBound = false;

      this._onClick = this._handleClick.bind(this);
      this._onKeyDown = this._handleKeyDown.bind(this);
      this._onDialogClose = this._handleDialogClose.bind(this);
      this._onDialogPointerDown = this._handleDialogPointerDown.bind(this);
      this._onDialogPointerUp = this._handleDialogPointerUp.bind(this);
      this._onPopState = this._handlePopState.bind(this);
    }

    static getStubConfig() {
      return { type: "custom:lepas-summary-card" };
    }

    static getGridOptions() {
      return { columns: 12, min_columns: 6, rows: 4, min_rows: 3 };
    }

    static getConfigElement() {
      return document.createElement("lepas-summary-card-editor");
    }

    getCardSize() {
      return 4;
    }

    setConfig(config) {
      var raw = config || {};
      var merged = {
        integration: raw.integration != null ? String(raw.integration) : "lepas",
        prefix: raw.prefix != null ? String(raw.prefix) : "lepas_",
        title: raw.title != null ? String(raw.title) : "",
        eyebrow: raw.eyebrow != null ? String(raw.eyebrow) : "",
        eyebrow_entity: raw.eyebrow_entity != null ? String(raw.eyebrow_entity).trim() : "",
        color: raw.color != null ? String(raw.color) : "auto",
        image: raw.image != null ? String(raw.image) : "",
        theme: VALID_THEMES.indexOf(raw.theme) >= 0 ? raw.theme : "dark",
        action_mode: VALID_ACTION_MODES.indexOf(raw.action_mode) >= 0 ? raw.action_mode : "popup",
        navigation_path: raw.navigation_path != null ? String(raw.navigation_path) : "",
        footer_label: raw.footer_label != null ? String(raw.footer_label) : "",
        popup_default_tab: VALID_TABS.indexOf(raw.popup_default_tab) >= 0 ? raw.popup_default_tab : "overview",
      };
      this._config = merged;
      if (this._popupCard && typeof this._popupCard.setConfig === "function") {
        this._popupCard.setConfig(this._buildPopupCardConfig());
      }
      if (this._hass || this._rendered) {
        this._render(this._hass);
      }
    }

    set hass(hass) {
      this._hass = hass;
      this._render(hass);
      if (this._popupCard && this._dialog && this._dialog.open) {
        this._popupCard.hass = hass;
      }
    }

    connectedCallback() {
      this._ensureShell();
      this._bindDialog();
      if (this._hass) this._render(this._hass);
    }

    disconnectedCallback() {
      this._detachPopState();
      this._pushedPopupHistory = false;
      this._closingFromPopstate = false;
      this._outsidePointerDown = false;
      if (this._dialog && this._dialog.open && typeof this._dialog.close === "function") {
        try {
          this._dialog.close("");
        } catch (e) {
          this._dialog.removeAttribute("open");
        }
      }
      this._unmountPopupCard();
      if (this._dialog) {
        this._dialog.returnValue = "";
      }
      this._unbindDialog();
    }

    _buildPopupCardConfig() {
      var cfg = this._config;
      return {
        type: "custom:lepas-card",
        integration: cfg.integration,
        prefix: cfg.prefix,
        color: cfg.color,
        title: cfg.title,
        image: sanitizeImageUrl(cfg.image),
        default_tab: cfg.popup_default_tab,
      };
    }

    _ensureShell() {
      if (!this.shadowRoot || this._rendered) return;
      var gp = escapeHtml(this._gradPrefix);
      this.shadowRoot.innerHTML =
        "<style>" + buildStyles() + "</style>" +
        '<ha-card data-theme="dark">' +
          '<div class="summary-shell">' +
            '<div class="summary-top">' +
              '<div class="summary-head">' +
                '<div class="eyebrow" data-bind="eyebrow"></div>' +
                '<h2 class="summary-title" data-bind="title"></h2>' +
                '<div class="status-pill" data-bind="statusPill" data-status-kind="parked" data-status-alert="false">' +
                  '<span class="status-dot" data-bind="statusDot"></span>' +
                  '<span class="status-text" data-bind="statusText"></span>' +
                "</div>" +
              "</div>" +
              '<button type="button" class="soc-ring-wrap" data-bind="socWrap" data-soc-tone="normal">' +
                '<svg class="soc-svg" viewBox="0 0 68 68" aria-hidden="true">' +
                  "<defs>" +
                    '<linearGradient id="' + gp + '-chg" x1="0%" y1="0%" x2="100%" y2="100%">' +
                      '<stop offset="0%" stop-color="#22D3EE"></stop>' +
                      '<stop offset="100%" stop-color="#10B981"></stop>' +
                    "</linearGradient>" +
                    '<linearGradient id="' + gp + '-norm" x1="0%" y1="0%" x2="100%" y2="100%">' +
                      '<stop offset="0%" stop-color="#A78BFA"></stop>' +
                      '<stop offset="100%" stop-color="#38BDF8"></stop>' +
                    "</linearGradient>" +
                    '<linearGradient id="' + gp + '-warn" x1="0%" y1="0%" x2="100%" y2="100%">' +
                      '<stop offset="0%" stop-color="#F59E0B"></stop>' +
                      '<stop offset="100%" stop-color="#FB923C"></stop>' +
                    "</linearGradient>" +
                    '<linearGradient id="' + gp + '-low" x1="0%" y1="0%" x2="100%" y2="100%">' +
                      '<stop offset="0%" stop-color="#EF4444"></stop>' +
                      '<stop offset="100%" stop-color="#F87171"></stop>' +
                    "</linearGradient>" +
                  "</defs>" +
                  '<circle class="soc-track" cx="34" cy="34" r="28"/>' +
                  '<circle class="soc-fg" data-bind="socRing" cx="34" cy="34" r="28" stroke="url(#' + gp + '-norm)" stroke-dasharray="' + RING_CIRCUMFERENCE + '" stroke-dashoffset="' + RING_CIRCUMFERENCE + '"/>' +
                "</svg>" +
                '<span class="soc-center">' +
                  '<span class="soc-pct num" data-bind="socText">—</span>' +
                "</span>" +
                '<progress class="sr-only" data-bind="socProgress" max="100" value="0"></progress>' +
              "</button>" +
            "</div>" +
            '<div class="summary-body">' +
              '<div class="metrics-col">' +
                '<div class="metric-block" data-bind="rangeBlock">' +
                  '<span class="metric-lbl" data-bind="rangeLbl"></span>' +
                  '<span class="metric-val num" data-bind="rangeVal">—</span>' +
                  '<span class="metric-sub num hidden" data-bind="rangeSub" hidden></span>' +
                "</div>" +
                '<div class="metric-block" data-bind="odometerBlock">' +
                  '<span class="metric-lbl" data-bind="odometerLbl"></span>' +
                  '<span class="metric-val num" data-bind="odometerVal">—</span>' +
                "</div>" +
              "</div>" +
              '<div class="car-stage">' +
                '<img class="hero-img" data-bind="heroImg" alt="" decoding="async">' +
              "</div>" +
            "</div>" +
            '<button type="button" class="footer-btn" data-bind="footerBtn">' +
              '<span class="footer-label" data-bind="footerLabel"></span>' +
              svgIcon("chevron", "lp-ico") +
            "</button>" +
          "</div>" +
          '<dialog class="lp-popup" closedby="any" aria-labelledby="lp-popup-title" data-bind="popupDialog">' +
            '<div class="lp-popup-hdr">' +
              '<h2 id="lp-popup-title" class="lp-popup-title" data-bind="popupTitle"></h2>' +
              '<button type="button" class="lp-popup-close" data-bind="popupCloseBtn">' +
                svgIcon("close", "lp-ico") +
              "</button>" +
            "</div>" +
            '<div class="lp-popup-body" data-bind="popupBody"></div>' +
          "</dialog>" +
        "</ha-card>";

      this.shadowRoot.addEventListener("click", this._onClick);
      this.shadowRoot.addEventListener("keydown", this._onKeyDown);
      this._dialog = this.shadowRoot.querySelector('[data-bind="popupDialog"]');
      this._popupBody = this.shadowRoot.querySelector('[data-bind="popupBody"]');
      this._rendered = true;
      this._bindDialog();
    }

    _bindDialog() {
      var dlg = this._dialog || (this.shadowRoot ? this.shadowRoot.querySelector('[data-bind="popupDialog"]') : null);
      if (!dlg || this._dialogBound === dlg) return;
      this._unbindDialog();
      dlg.addEventListener("close", this._onDialogClose);
      dlg.addEventListener("pointerdown", this._onDialogPointerDown);
      dlg.addEventListener("pointerup", this._onDialogPointerUp);
      this._dialogBound = dlg;
    }

    _unbindDialog() {
      if (!this._dialogBound) return;
      this._dialogBound.removeEventListener("close", this._onDialogClose);
      this._dialogBound.removeEventListener("pointerdown", this._onDialogPointerDown);
      this._dialogBound.removeEventListener("pointerup", this._onDialogPointerUp);
      this._dialogBound = null;
    }

    _needsClosedByFallback() {
      return typeof HTMLDialogElement === "undefined" || !("closedBy" in HTMLDialogElement.prototype);
    }

    _isPointerOutsideDialog(ev, dlg) {
      if (!ev || !dlg || ev.target !== dlg) return false;
      if (typeof dlg.getBoundingClientRect !== "function") return false;
      var r = dlg.getBoundingClientRect();
      if (!r) return false;
      var x = ev.clientX;
      var y = ev.clientY;
      if (typeof x !== "number" || typeof y !== "number") return false;
      return x < r.left || x > r.right || y < r.top || y > r.bottom;
    }

    _handleDialogPointerDown(ev) {
      if (!this._needsClosedByFallback()) return;
      var dlg = this._dialog;
      this._outsidePointerDown = Boolean(dlg && dlg.open && this._isPointerOutsideDialog(ev, dlg));
    }

    _handleDialogPointerUp(ev) {
      var wasOutside = this._outsidePointerDown;
      this._outsidePointerDown = false;
      if (!this._needsClosedByFallback() || !wasOutside) return;
      var dlg = this._dialog;
      if (dlg && dlg.open && this._isPointerOutsideDialog(ev, dlg)) {
        this._closePopup();
      }
    }

    _attachPopState() {
      if (this._popstateBound || typeof window === "undefined" || typeof window.addEventListener !== "function") return;
      window.addEventListener("popstate", this._onPopState);
      this._popstateBound = true;
    }

    _detachPopState() {
      if (!this._popstateBound || typeof window === "undefined" || typeof window.removeEventListener !== "function") return;
      window.removeEventListener("popstate", this._onPopState);
      this._popstateBound = false;
    }

    _handlePopState() {
      if (this._dialog && this._dialog.open) {
        this._closingFromPopstate = true;
        this._pushedPopupHistory = false;
        this._closePopup();
      }
    }

    _unmountPopupCard() {
      if (this._popupBody) {
        clearChildren(this._popupBody);
      }
      this._popupCard = null;
    }

    _mountPopupCard() {
      if (!this._dialog || !this._dialog.open || !this._popupBody) return;
      if (typeof customElements === "undefined" || typeof customElements.get !== "function" || !customElements.get("lepas-card")) {
        return;
      }
      var cardEl = document.createElement("lepas-card");
      if (typeof cardEl.setConfig === "function") {
        cardEl.setConfig(this._buildPopupCardConfig());
      }
      if (typeof this._popupBody.replaceChildren === "function") {
        this._popupBody.replaceChildren(cardEl);
      } else {
        clearChildren(this._popupBody);
        this._popupBody.appendChild(cardEl);
      }
      if (this._hass) {
        cardEl.hass = this._hass;
      }
      this._popupCard = cardEl;
    }

    _renderPopupState(msg, isError) {
      if (!this._popupBody) return;
      var box = document.createElement("div");
      box.className = "lp-popup-state" + (isError ? " is-error" : "");
      box.textContent = String(msg || "");
      if (typeof this._popupBody.replaceChildren === "function") {
        this._popupBody.replaceChildren(box);
      } else {
        clearChildren(this._popupBody);
        this._popupBody.appendChild(box);
      }
    }

    _openPopup() {
      this._ensureShell();
      this._bindDialog();
      var dlg = this._dialog;
      if (!dlg || dlg.open) return;

      dlg.returnValue = "";
      dlg.showModal();

      this._closingFromPopstate = false;
      this._pushedPopupHistory = false;
      if (typeof history !== "undefined" && typeof history.pushState === "function") {
        try {
          history.pushState({ __lepasSummaryPopup: this._popupSeqId }, "");
          this._pushedPopupHistory = true;
        } catch (e) {
          this._pushedPopupHistory = false;
        }
      }
      this._attachPopState();

      var t = getTexts(getLang(this._hass));
      if (typeof customElements !== "undefined" && typeof customElements.get === "function" && customElements.get("lepas-card")) {
        this._mountPopupCard();
        return;
      }

      this._renderPopupState(t.popupLoading, false);
      var self = this;
      ensureLepasCardLoaded().then(function (ok) {
        if (!self._dialog || !self._dialog.open) return;
        if (ok && typeof customElements !== "undefined" && typeof customElements.get === "function" && customElements.get("lepas-card")) {
          self._mountPopupCard();
        } else {
          var errTexts = getTexts(getLang(self._hass));
          self._renderPopupState(errTexts.popupLoadError, true);
        }
      });
    }

    _closePopup() {
      var dlg = this._dialog;
      if (!dlg || !dlg.open) return;
      dlg.close("");
    }

    _handleDialogClose() {
      var dlg = this._dialog;
      if (dlg && dlg.open) return;
      this._outsidePointerDown = false;
      this._detachPopState();
      this._unmountPopupCard();
      if (dlg) dlg.returnValue = "";
      var shouldRewind = this._pushedPopupHistory && !this._closingFromPopstate;
      this._pushedPopupHistory = false;
      this._closingFromPopstate = false;
      if (shouldRewind && typeof history !== "undefined" && typeof history.back === "function") {
        try {
          history.back();
        } catch (e) { /* ignore history rewind error */ }
      }
    }

    _navigate(path) {
      var safePath = sanitizeNavPath(path);
      if (!safePath) return;
      if (typeof history !== "undefined" && typeof history.pushState === "function") {
        history.pushState(null, "", safePath);
      }
      this.dispatchEvent(new Event("location-changed", { bubbles: true, composed: true }));
    }

    _handleClick(ev) {
      var target = ev && ev.target;
      if (!target || !target.closest) return;

      var closeBtn = target.closest('[data-bind="popupCloseBtn"]');
      if (closeBtn) {
        this._closePopup();
        return;
      }

      var footerBtn = target.closest('[data-bind="footerBtn"]');
      if (footerBtn) {
        var mode = this._config.action_mode;
        if (mode === "popup") {
          this._openPopup();
        } else if (mode === "navigate") {
          this._navigate(this._config.navigation_path);
        }
        return;
      }

      var entityEl = target.closest("[data-e]");
      if (entityEl) {
        dispatchMoreInfo(this, entityEl.getAttribute("data-e"));
      }
    }

    _handleKeyDown(ev) {
      if (!ev || (ev.key !== "Enter" && ev.key !== " ")) return;
      var target = ev.target;
      if (!target || !target.getAttribute) return;
      var role = target.getAttribute("role");
      var entId = target.getAttribute("data-e");
      if (role === "button" && entId) {
        ev.preventDefault();
        dispatchMoreInfo(this, entId);
      }
    }

    _render(hass) {
      this._ensureShell();
      var root = this.shadowRoot;
      if (!root) return;

      var cfg = this._config;
      var lang = getLang(hass);
      var t = getTexts(lang);
      var items = collectIntegrationItems(hass, cfg);

      var cardEl = root.querySelector("ha-card");
      if (cardEl) {
        cardEl.setAttribute("data-theme", resolveTheme(cfg, hass));
      }

      var bat = findDomainEntity(items, "sensor", "battery") || items.find(function (r) {
        return r.domain === "sensor" && r.s && r.s.attributes &&
          r.s.attributes.device_class === "battery" && r.s.attributes.unit_of_measurement === "%";
      });
      var totalRange = findDomainEntity(items, "sensor", "total_range");
      var evRange = findDomainEntity(items, "sensor", "electric_range");
      var fuelRange = findDomainEntity(items, "sensor", "fuel_range", "petrol_range_miles");
      var fuelRemaining = findDomainEntity(items, "sensor", "fuel_remaining");
      var odo = findDomainEntity(items, "sensor", "odometer");
      var atHome = findDomainEntity(items, "binary_sensor", "at_home");
      var tracker = findDomainEntity(items, "device_tracker", "location", "position") || items.find(function (r) {
        return r.domain === "device_tracker";
      });
      var chgSwitch = findDomainEntity(items, "switch", "charging");
      var chgStatus = findDomainEntity(items, "sensor", "charging_status");
      var chgPower = findDomainEntity(items, "sensor", "charging_power");
      var plug = findDomainEntity(items, "binary_sensor", "charging_cable");
      var hvActive = findDomainEntity(items, "binary_sensor", "high_voltage_active", "rt_alta_tensione");
      var carInUseBs = findDomainEntity(items, "binary_sensor", "car_in_use");
      var climate = findDomainEntity(items, "climate", "climate");
      var lock = findDomainEntity(items, "lock", "lock");
      var doorFL = findDomainEntity(items, "binary_sensor", "front_left_door");
      var doorFR = findDomainEntity(items, "binary_sensor", "front_right_door");
      var doorRL = findDomainEntity(items, "binary_sensor", "rear_left_door");
      var doorRR = findDomainEntity(items, "binary_sensor", "rear_right_door");
      var hood = findDomainEntity(items, "binary_sensor", "hood");
      var trunk = findDomainEntity(items, "cover", "trunk");

      // Eyebrow: eyebrow_entity direct value (no powertrain suffix) -> YAML eyebrow -> auto <LOCATION> · <PHEV|ELECTRIC>
      var entityEyebrow = cfg.eyebrow_entity ? resolveEyebrowEntityValue(hass, cfg.eyebrow_entity, t) : "";
      var customEyebrow = stripVin(String(cfg.eyebrow || "").trim());
      var isPhev = Boolean(fuelRange || fuelRemaining);
      var powertrain = isPhev ? t.phev : t.electric;
      var locLabel = resolveSafeLocationLabel(atHome, tracker, t);
      var eyebrowText = entityEyebrow || customEyebrow || (locLabel ? (locLabel + " · " + powertrain) : powertrain);
      var eyebrowEl = root.querySelector('[data-bind="eyebrow"]');
      if (eyebrowEl) eyebrowEl.textContent = eyebrowText;

      // Title (never expose raw VIN)
      var titleEl = root.querySelector('[data-bind="title"]');
      var cfgTitle = stripVin(String(cfg.title || "").trim());
      var titleText = cfgTitle;
      if (!titleText) {
        for (var ti = 0; ti < items.length; ti += 1) {
          var attrs = getItemAttrs(items[ti]);
          if (attrs && typeof attrs.vehicle_model === "string" && attrs.vehicle_model.trim()) {
            titleText = stripVin(attrs.vehicle_model);
            break;
          }
          if (attrs && typeof attrs.vehicle_name === "string" && attrs.vehicle_name.trim()) {
            titleText = stripVin(attrs.vehicle_name);
            break;
          }
        }
      }
      if (!titleText) {
        var prefixLower = String(cfg.prefix || "").toLowerCase();
        titleText = (prefixLower.indexOf("lepas") === 0 || String(cfg.integration || "").toLowerCase() === "lepas")
          ? "Lepas L8"
          : "Lepas";
      }
      if (titleEl) titleEl.textContent = titleText;

      // Status pill: (1) charging > (2) in use > (3) climate active > (4) parked
      var isCharging = resolveChargingState(chgSwitch, chgStatus, chgPower);
      var carInUseByAttr = Boolean(
        (climate && climate.s && !isDeadStateObj(climate.s) && climate.s.attributes && climate.s.attributes.car_in_use === true) ||
        (carInUseBs && !isDeadStateObj(carInUseBs.s) && isEntityOn(carInUseBs)) ||
        (hvActive && hvActive.s && !isDeadStateObj(hvActive.s) && (
          (hvActive.s.attributes && typeof hvActive.s.attributes.car_in_use === "boolean")
            ? hvActive.s.attributes.car_in_use
            : isEntityOn(hvActive)
        ))
      );
      var cliActive = Boolean(
        climate && climate.s && !isDeadStateObj(climate.s) &&
        String(climate.s.state || "").trim().toLowerCase() !== "off"
      );

      var statusKind = "parked";
      var statusAlert = false;
      var statusTextVal = "";
      if (isCharging) {
        statusKind = "charging";
        var pwrKw = parseStateNumber(chgPower ? chgPower.s : null);
        statusTextVal = (pwrKw !== null && pwrKw > 0)
          ? (t.charging + " · " + formatPower(chgPower.s, lang))
          : t.charging;
      } else if (carInUseByAttr) {
        statusKind = "in-use";
        statusTextVal = t.inUse;
      } else if (cliActive) {
        statusKind = "climate";
        var rawTemp = climate.s.attributes && climate.s.attributes.temperature;
        var tempNum = (typeof rawTemp === "number" && isFinite(rawTemp)) ? rawTemp : parseFloat(String(rawTemp));
        statusTextVal = (!isNaN(tempNum) && isFinite(tempNum))
          ? (t.climateActive + " · " + formatTemp(tempNum, lang) + "°C")
          : t.climateActive;
      } else {
        var parkedParts = [t.parked];
        if (plug && !isDeadStateObj(plug.s)) {
          parkedParts.push(isEntityOn(plug) ? t.pluggedShort : t.unpluggedShort);
        }
        var anyDoorOpen = Boolean(
          isEntityOn(doorFL) ||
          isEntityOn(doorFR) ||
          isEntityOn(doorRL) ||
          isEntityOn(doorRR) ||
          isEntityOn(hood) ||
          (trunk && trunk.s && !isDeadStateObj(trunk.s) && String(trunk.s.state || "").toLowerCase() === "open")
        );
        var isUnlocked = Boolean(
          lock && lock.s && !isDeadStateObj(lock.s) &&
          String(lock.s.state || "").toLowerCase() === "unlocked"
        );
        if (anyDoorOpen) {
          parkedParts.push(t.doorOpenHint);
          statusAlert = true;
        } else if (isUnlocked) {
          parkedParts.push(t.unlockedHint);
          statusAlert = true;
        }
        statusTextVal = parkedParts.join(" · ");
      }

      var statusPill = root.querySelector('[data-bind="statusPill"]');
      var statusText = root.querySelector('[data-bind="statusText"]');
      if (statusPill) {
        statusPill.setAttribute("data-status-kind", statusKind);
        statusPill.setAttribute("data-status-alert", statusAlert ? "true" : "false");
      }
      if (statusText) statusText.textContent = statusTextVal;

      // SoC circular ring gauge
      var socWrap = root.querySelector('[data-bind="socWrap"]');
      var socRing = root.querySelector('[data-bind="socRing"]');
      var socText = root.querySelector('[data-bind="socText"]');
      var socProg = root.querySelector('[data-bind="socProgress"]');
      var batNum = bat ? parseStateNumber(bat.s) : null;
      var pct = batNum === null ? 0 : Math.max(0, Math.min(100, batNum));
      var pctText = batNum === null ? "—" : (Math.round(pct) + "%");
      var tone = "normal";
      var gradSuffix = "-norm";
      if (isCharging) {
        tone = "charging";
        gradSuffix = "-chg";
      } else if (batNum === null) {
        tone = "unknown";
        gradSuffix = "-norm";
      } else if (pct < 15) {
        tone = "low";
        gradSuffix = "-low";
      } else if (pct < 25) {
        tone = "warn";
        gradSuffix = "-warn";
      }
      if (socWrap) {
        socWrap.setAttribute("data-soc-tone", tone);
        socWrap.setAttribute("aria-label", t.socAria + " " + pctText + (statusTextVal ? (" · " + statusTextVal) : ""));
        if (bat && bat.id) socWrap.setAttribute("data-e", bat.id);
        else socWrap.removeAttribute("data-e");
      }
      if (socText) socText.textContent = pctText;
      if (socProg) socProg.setAttribute("value", String(Math.round(pct)));
      if (socRing) {
        var offset = RING_CIRCUMFERENCE * (1 - pct / 100);
        socRing.setAttribute("stroke-dashoffset", offset.toFixed(2));
        socRing.setAttribute("stroke", "url(#" + this._gradPrefix + gradSuffix + ")");
      }

      // Left column (2A): Range + Odometer
      var rangeBlock = root.querySelector('[data-bind="rangeBlock"]');
      var rangeLbl = root.querySelector('[data-bind="rangeLbl"]');
      var rangeVal = root.querySelector('[data-bind="rangeVal"]');
      var rangeSub = root.querySelector('[data-bind="rangeSub"]');
      var primaryRangeEnt = (totalRange && !isDeadStateObj(totalRange.s))
        ? totalRange
        : ((evRange && !isDeadStateObj(evRange.s)) ? evRange : (totalRange || evRange));
      if (rangeLbl) rangeLbl.textContent = t.rangeLabel;
      if (rangeBlock) {
        if (primaryRangeEnt && primaryRangeEnt.id) {
          rangeBlock.setAttribute("data-e", primaryRangeEnt.id);
          rangeBlock.setAttribute("role", "button");
          rangeBlock.setAttribute("tabindex", "0");
        } else {
          rangeBlock.removeAttribute("data-e");
          rangeBlock.removeAttribute("role");
          rangeBlock.removeAttribute("tabindex");
        }
      }
      if (rangeVal) {
        rangeVal.textContent = (primaryRangeEnt && !isDeadStateObj(primaryRangeEnt.s))
          ? formatMetricInteger(primaryRangeEnt.s)
          : "—";
      }
      if (rangeSub) {
        var hasFuelAlive = Boolean(fuelRange && !isDeadStateObj(fuelRange.s));
        if (hasFuelAlive) {
          var subParts = [];
          if (evRange && !isDeadStateObj(evRange.s)) {
            subParts.push(t.evShort + " " + formatMetricInteger(evRange.s));
          }
          subParts.push(t.fuelShort + " " + formatMetricInteger(fuelRange.s));
          rangeSub.textContent = subParts.join(" · ");
          rangeSub.classList.remove("hidden");
          rangeSub.hidden = false;
        } else {
          rangeSub.textContent = "";
          rangeSub.classList.add("hidden");
          rangeSub.hidden = true;
        }
      }

      var odoBlock = root.querySelector('[data-bind="odometerBlock"]');
      var odoLbl = root.querySelector('[data-bind="odometerLbl"]');
      var odoVal = root.querySelector('[data-bind="odometerVal"]');
      if (odoLbl) odoLbl.textContent = t.odometerLabel;
      if (odoBlock) {
        if (odo && odo.id) {
          odoBlock.setAttribute("data-e", odo.id);
          odoBlock.setAttribute("role", "button");
          odoBlock.setAttribute("tabindex", "0");
        } else {
          odoBlock.removeAttribute("data-e");
          odoBlock.removeAttribute("role");
          odoBlock.removeAttribute("tabindex");
        }
      }
      if (odoVal) {
        odoVal.textContent = (odo && !isDeadStateObj(odo.s)) ? formatMetricInteger(odo.s) : "—";
      }

      // Hero image
      var heroImg = root.querySelector('[data-bind="heroImg"]');
      if (heroImg) {
        var imgUrl = resolveHeroImage(cfg, items);
        if (heroImg.getAttribute("src") !== imgUrl) heroImg.setAttribute("src", imgUrl);
        heroImg.setAttribute("alt", titleText);
      }

      // Footer CTA button (hidden when action_mode === "none")
      var footerBtn = root.querySelector('[data-bind="footerBtn"]');
      var footerLbl = root.querySelector('[data-bind="footerLabel"]');
      var hideFooter = cfg.action_mode === "none";
      var customFooter = String(cfg.footer_label || "").trim();
      var defaultFooter = cfg.action_mode === "navigate" ? t.footerNavigate : t.footerPopup;
      if (footerLbl) footerLbl.textContent = customFooter || defaultFooter;
      if (footerBtn) {
        footerBtn.classList.toggle("hidden", hideFooter);
        footerBtn.hidden = hideFooter;
      }

      // Popup header strings
      var popupTitle = root.querySelector('[data-bind="popupTitle"]');
      var popupCloseBtn = root.querySelector('[data-bind="popupCloseBtn"]');
      if (popupTitle) popupTitle.textContent = cfgTitle || titleText || t.popupTitle;
      if (popupCloseBtn) {
        popupCloseBtn.setAttribute("aria-label", t.closeDialog);
        popupCloseBtn.setAttribute("title", t.closeDialog);
      }
    }
  }

  LepasSummaryCard._test = {
    CARD_VERSION: CARD_VERSION,
    VALID_COLORS: VALID_COLORS.slice(),
    VALID_THEMES: VALID_THEMES.slice(),
    VALID_ACTION_MODES: VALID_ACTION_MODES.slice(),
    VALID_TABS: VALID_TABS.slice(),
    HERO_IMAGES: Object.assign({}, HERO_IMAGES),
    DEFAULT_HERO: DEFAULT_HERO,
    FULL_CARD_SCRIPT_URL: FULL_CARD_SCRIPT_URL,
    getLang: getLang,
    getTexts: getTexts,
    escapeHtml: escapeHtml,
    sanitizeImageUrl: sanitizeImageUrl,
    sanitizeNavPath: sanitizeNavPath,
    stripVin: stripVin,
    resolveColor: resolveColor,
    resolveCardColor: resolveCardColor,
    resolveHeroImage: resolveHeroImage,
    collectIntegrationItems: collectIntegrationItems,
    resolveChargingState: resolveChargingState,
    resolveTheme: resolveTheme,
    ensureLepasCardLoaded: ensureLepasCardLoaded,
    resetLoaderForTest: function () {
      _cardLoadPromise = null;
    },
  };

  if (!customElements.get("lepas-summary-card-editor")) {
    customElements.define("lepas-summary-card-editor", LepasSummaryCardEditor);
  }
  if (!customElements.get("lepas-summary-card")) {
    customElements.define("lepas-summary-card", LepasSummaryCard);
  }
  window.customCards = window.customCards || [];
  if (!window.customCards.some(function (c) { return c.type === "lepas-summary-card"; })) {
    window.customCards.push({
      type: "lepas-summary-card",
      name: "Lepas Summary Card",
      preview: true,
      description: "Compact Matte Titanium showroom summary card for Lepas Connect with SoC ring, range, odometer, and native full-card popup.",
    });
  }
})();
