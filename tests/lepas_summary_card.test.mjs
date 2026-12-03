import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const MANIFEST_VERSION = JSON.parse(
  fs.readFileSync(new URL("../custom_components/lepas/manifest.json", import.meta.url), "utf8"),
).version;

// ---- Minimal real-tree DOM / CustomElements / ShadowDOM / Dialog shim for Node 20+ ----
const VOID_TAGS = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input",
  "link", "meta", "param", "source", "track", "wbr",
]);

function decodeEntities(str) {
  return String(str)
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
}

function escapeAttr(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

class MiniEvent {
  constructor(type, init = {}) {
    this.type = String(type);
    this.bubbles = Boolean(init.bubbles);
    this.composed = Boolean(init.composed);
    this.cancelable = Boolean(init.cancelable);
    this.defaultPrevented = false;
    this.propagationStopped = false;
    this.target = init.target || null;
    this.currentTarget = null;
    this.key = init.key || "";
    this.clientX = init.clientX !== undefined ? init.clientX : 0;
    this.clientY = init.clientY !== undefined ? init.clientY : 0;
  }
  preventDefault() {
    if (this.cancelable) this.defaultPrevented = true;
  }
  stopPropagation() {
    this.propagationStopped = true;
  }
}

class MiniCustomEvent extends MiniEvent {
  constructor(type, init = {}) {
    super(type, init);
    this.detail = init.detail !== undefined ? init.detail : null;
  }
}

class MiniStyle {
  constructor(owner) {
    this._owner = owner;
    this._map = Object.create(null);
  }
  set cssText(val) {
    this._map = Object.create(null);
    for (const part of String(val || "").split(";")) {
      const idx = part.indexOf(":");
      if (idx > 0) {
        const k = part.slice(0, idx).trim();
        const v = part.slice(idx + 1).trim();
        if (k) this._map[k] = v;
      }
    }
  }
  get cssText() {
    return Object.entries(this._map)
      .map(([k, v]) => `${k}:${v}`)
      .join(";");
  }
  setProperty(k, v) {
    if (v == null || v === "") delete this._map[k];
    else this._map[k] = String(v);
  }
  getPropertyValue(k) {
    return this._map[k] || "";
  }
}

class MiniClassList {
  constructor(el) {
    this._el = el;
  }
  _list() {
    const raw = this._el.getAttribute("class") || "";
    return raw.trim() ? raw.trim().split(/\s+/) : [];
  }
  _save(arr) {
    if (arr.length) this._el.setAttribute("class", arr.join(" "));
    else this._el.removeAttribute("class");
  }
  contains(cls) {
    return this._list().includes(cls);
  }
  add(...tokens) {
    const arr = this._list();
    for (const t of tokens) {
      if (t && !arr.includes(t)) arr.push(t);
    }
    this._save(arr);
  }
  remove(...tokens) {
    const arr = this._list().filter((c) => !tokens.includes(c));
    this._save(arr);
  }
  toggle(token, force) {
    const has = this.contains(token);
    const shouldHave = force === undefined ? !has : Boolean(force);
    if (shouldHave) this.add(token);
    else this.remove(token);
    return shouldHave;
  }
}

function splitTopLevelSelectors(selector) {
  const out = [];
  let depth = 0;
  let quote = "";
  let start = 0;
  for (let i = 0; i < selector.length; i += 1) {
    const ch = selector[i];
    if (quote) {
      if (ch === quote && selector[i - 1] !== "\\") quote = "";
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "[" || ch === "(") depth += 1;
    else if (ch === "]" || ch === ")") depth = Math.max(0, depth - 1);
    else if (ch === "," && depth === 0) {
      out.push(selector.slice(start, i).trim());
      start = i + 1;
    }
  }
  const tail = selector.slice(start).trim();
  if (tail) out.push(tail);
  return out;
}

function tokenizeCompound(part) {
  const tokens = [];
  let i = 0;
  while (i < part.length) {
    const ch = part[i];
    if (ch === "#") {
      i += 1;
      const m = part.slice(i).match(/^[A-Za-z0-9_-]+/);
      if (!m) break;
      tokens.push({ kind: "id", value: m[0] });
      i += m[0].length;
    } else if (ch === ".") {
      i += 1;
      const m = part.slice(i).match(/^[A-Za-z0-9_-]+/);
      if (!m) break;
      tokens.push({ kind: "class", value: m[0] });
      i += m[0].length;
    } else if (ch === "[") {
      const end = part.indexOf("]", i);
      if (end < 0) break;
      const inner = part.slice(i + 1, end).trim();
      const eq = inner.indexOf("=");
      if (eq < 0) {
        tokens.push({ kind: "attr", name: inner.toLowerCase(), value: null });
      } else {
        let name = inner.slice(0, eq).trim();
        let op = "=";
        if (name.endsWith("*") || name.endsWith("^") || name.endsWith("$")) {
          op = name.slice(-1) + "=";
          name = name.slice(0, -1).trim();
        }
        let val = inner.slice(eq + 1).trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
          val = val.slice(1, -1);
        }
        tokens.push({ kind: "attr", name: name.toLowerCase(), op, value: val });
      }
      i = end + 1;
    } else {
      const m = part.slice(i).match(/^[A-Za-z0-9_*-]+/);
      if (!m) {
        i += 1;
        continue;
      }
      if (m[0] !== "*") tokens.push({ kind: "tag", value: m[0].toLowerCase() });
      i += m[0].length;
    }
  }
  return tokens;
}

function splitChain(singleSelector) {
  const segments = [];
  let buf = "";
  let depth = 0;
  let quote = "";
  for (let i = 0; i < singleSelector.length; i += 1) {
    const ch = singleSelector[i];
    if (quote) {
      buf += ch;
      if (ch === quote && singleSelector[i - 1] !== "\\") quote = "";
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      buf += ch;
    } else if (ch === "[" || ch === "(") {
      depth += 1;
      buf += ch;
    } else if (ch === "]" || ch === ")") {
      depth = Math.max(0, depth - 1);
      buf += ch;
    } else if (depth === 0 && (ch === ">" || /\s/.test(ch))) {
      if (buf.trim()) segments.push({ type: "sel", value: buf.trim() });
      buf = "";
      if (ch === ">") {
        if (segments.length && segments[segments.length - 1].type !== "comb") {
          segments.push({ type: "comb", value: ">" });
        }
      } else if (segments.length && segments[segments.length - 1].type === "sel") {
        segments.push({ type: "comb", value: " " });
      }
    } else {
      buf += ch;
    }
  }
  if (buf.trim()) segments.push({ type: "sel", value: buf.trim() });
  while (segments.length && segments[segments.length - 1].type === "comb") segments.pop();
  return segments;
}

const _parsedSelectorCache = new Map();
function getParsedSelector(selector) {
  let compiled = _parsedSelectorCache.get(selector);
  if (!compiled) {
    compiled = splitTopLevelSelectors(selector).map((part) =>
      splitChain(part).map((seg) =>
        seg.type === "sel" ? { type: "sel", tokens: tokenizeCompound(seg.value) } : seg
      )
    );
    _parsedSelectorCache.set(selector, compiled);
  }
  return compiled;
}

function matchesTokens(el, tokens) {
  if (!el || el.nodeType !== 1 || !tokens.length) return false;
  for (const tok of tokens) {
    if (tok.kind === "tag" && el._tag !== tok.value) return false;
    if (tok.kind === "id" && el.getAttribute("id") !== tok.value) return false;
    if (tok.kind === "class" && !el.classList.contains(tok.value)) return false;
    if (tok.kind === "attr") {
      const attrVal = el.getAttribute(tok.name);
      if (tok.value === null) {
        if (attrVal === null) return false;
      } else if (attrVal === null) {
        return false;
      } else if (tok.op === "=" && attrVal !== tok.value) {
        return false;
      } else if (tok.op === "*=" && !attrVal.includes(tok.value)) {
        return false;
      } else if (tok.op === "^=" && !attrVal.startsWith(tok.value)) {
        return false;
      } else if (tok.op === "$=" && !attrVal.endsWith(tok.value)) {
        return false;
      }
    }
  }
  return true;
}

function matchesCompiledChain(el, segs) {
  if (!segs.length) return false;
  let idx = segs.length - 1;
  if (!matchesTokens(el, segs[idx].tokens)) return false;
  let cur = el;
  idx -= 1;
  while (idx >= 0) {
    const comb = segs[idx].value;
    const prevTokens = segs[idx - 1].tokens;
    if (comb === ">") {
      cur = cur.parentNode;
      if (!cur || !matchesTokens(cur, prevTokens)) return false;
    } else {
      let anc = cur.parentNode;
      let matched = null;
      while (anc) {
        if (anc.nodeType === 1 && matchesTokens(anc, prevTokens)) {
          matched = anc;
          break;
        }
        anc = anc.parentNode;
      }
      if (!matched) return false;
      cur = matched;
    }
    idx -= 2;
  }
  return true;
}

function matchesSelector(el, selector) {
  const compiled = getParsedSelector(selector);
  for (const chain of compiled) {
    if (matchesCompiledChain(el, chain)) return true;
  }
  return false;
}

function parseAttributes(attrStr) {
  const attrs = Object.create(null);
  const re = /([A-Za-z_:][A-Za-z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m;
  while ((m = re.exec(attrStr)) !== null) {
    const name = m[1].toLowerCase();
    const val = m[2] !== undefined ? m[2] : (m[3] !== undefined ? m[3] : (m[4] !== undefined ? m[4] : ""));
    attrs[name] = decodeEntities(val);
  }
  return attrs;
}

function parseHtmlInto(parent, html) {
  const stack = [parent];
  const src = String(html || "");
  let pos = 0;
  const tagRe = /<!--[\s\S]*?-->|<\/([A-Za-z0-9_-]+)\s*>|<([A-Za-z0-9_-]+)([^>]*?)(\/?)>/g;
  let m;
  while ((m = tagRe.exec(src)) !== null) {
    const top = stack[stack.length - 1];
    if (m.index > pos) {
      const txt = src.slice(pos, m.index);
      if (top._tag === "style" || top._tag === "script") {
        top.appendChild(new MiniText(txt));
      } else {
        top.appendChild(new MiniText(decodeEntities(txt)));
      }
    }
    pos = tagRe.lastIndex;
    if (m[0].startsWith("<!--")) continue;
    if (m[1]) {
      const closing = m[1].toLowerCase();
      for (let i = stack.length - 1; i >= 1; i -= 1) {
        if (stack[i]._tag === closing) {
          stack.length = i;
          break;
        }
      }
      continue;
    }
    const tag = m[2].toLowerCase();
    const attrs = parseAttributes(m[3] || "");
    const selfClose = Boolean(m[4]) || VOID_TAGS.has(tag);
    const el = tag === "dialog" ? new MiniHTMLDialogElement() : new MiniElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      el.setAttribute(k, v);
    }
    top.appendChild(el);
    if (tag === "style") {
      const closeIdx = src.toLowerCase().indexOf("</style>", pos);
      if (closeIdx >= 0) {
        el.appendChild(new MiniText(src.slice(pos, closeIdx)));
        pos = closeIdx + "</style>".length;
        tagRe.lastIndex = pos;
        continue;
      }
    }
    if (!selfClose) {
      stack.push(el);
    }
  }
  if (pos < src.length) {
    stack[stack.length - 1].appendChild(new MiniText(decodeEntities(src.slice(pos))));
  }
}

class MiniText {
  constructor(text) {
    this.nodeType = 3;
    this.nodeValue = String(text);
    this.parentNode = null;
  }
  get textContent() {
    return this.nodeValue;
  }
  set textContent(v) {
    this.nodeValue = String(v == null ? "" : v);
  }
}

class MiniNodeContainer {
  constructor() {
    this.childNodes = [];
    this.parentNode = null;
    this._listeners = Object.create(null);
  }
  get children() {
    return this.childNodes.filter((n) => n.nodeType === 1);
  }
  appendChild(node) {
    if (node.parentNode && typeof node.parentNode.removeChild === "function") {
      node.parentNode.removeChild(node);
    }
    node.parentNode = this;
    this.childNodes.push(node);
    return node;
  }
  removeChild(node) {
    const idx = this.childNodes.indexOf(node);
    if (idx >= 0) {
      this.childNodes.splice(idx, 1);
      node.parentNode = null;
    }
    return node;
  }
  replaceChildren(...nodes) {
    for (const child of [...this.childNodes]) this.removeChild(child);
    for (const n of nodes) this.appendChild(n);
  }
  getRootNode() {
    let cur = this;
    while (cur.parentNode) cur = cur.parentNode;
    return cur;
  }
  addEventListener(type, fn) {
    if (!this._listeners[type]) this._listeners[type] = [];
    this._listeners[type].push(fn);
  }
  removeEventListener(type, fn) {
    if (!this._listeners[type]) return;
    this._listeners[type] = this._listeners[type].filter((f) => f !== fn);
  }
  dispatchEvent(ev) {
    if (!ev.target) ev.target = this;
    let cur = this;
    while (cur) {
      ev.currentTarget = cur;
      const fns = (cur._listeners && cur._listeners[ev.type]) ? [...cur._listeners[ev.type]] : [];
      for (const fn of fns) {
        fn.call(cur, ev);
      }
      if (ev.propagationStopped || !ev.bubbles) break;
      if (cur.nodeType === 11) {
        if (!ev.composed) break;
        cur = cur.host || null;
      } else {
        cur = cur.parentNode || null;
      }
    }
    return !ev.defaultPrevented;
  }
  querySelectorAll(selector) {
    const res = [];
    const walk = (node) => {
      for (const ch of node.childNodes) {
        if (ch.nodeType === 1) {
          if (matchesSelector(ch, selector)) res.push(ch);
          walk(ch);
        }
      }
    };
    walk(this);
    return res;
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
  get textContent() {
    return this.childNodes.map((c) => c.textContent).join("");
  }
  set textContent(v) {
    this.childNodes = [];
    if (v !== null && v !== undefined && String(v) !== "") {
      this.appendChild(new MiniText(String(v)));
    }
  }
  get innerHTML() {
    const isRawText = this._tag === "style" || this._tag === "script";
    return this.childNodes.map((c) => {
      if (c.nodeType === 3) {
        if (isRawText) return c.nodeValue;
        return String(c.nodeValue)
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;");
      }
      return c.outerHTML;
    }).join("");
  }
  set innerHTML(html) {
    this.childNodes = [];
    parseHtmlInto(this, html);
  }
}

class MiniShadowRoot extends MiniNodeContainer {
  constructor(host) {
    super();
    this.nodeType = 11;
    this.host = host;
    this.activeElement = null;
  }
}

class MiniElement extends MiniNodeContainer {
  constructor(tagName) {
    super();
    this.nodeType = 1;
    this._tag = String(tagName || "div").toLowerCase();
    this.tagName = this._tag.toUpperCase();
    this._attrs = Object.create(null);
    this.style = new MiniStyle(this);
    this.classList = new MiniClassList(this);
    this.shadowRoot = null;
    this._value = "";
    this._checked = false;
    this._disabled = false;
  }
  get id() {
    return this.getAttribute("id") || "";
  }
  set id(v) {
    this.setAttribute("id", v);
  }
  get className() {
    return this.getAttribute("class") || "";
  }
  set className(v) {
    this.setAttribute("class", v);
  }
  get value() {
    if (this._tag === "select" && !this._value) {
      const opt = this.querySelector("option[selected]") || this.querySelector("option");
      return opt ? (opt.getAttribute("value") ?? opt.textContent) : "";
    }
    return this._value;
  }
  set value(v) {
    this._value = v == null ? "" : String(v);
    this._attrs.value = this._value;
  }
  get checked() {
    return this._checked;
  }
  set checked(v) {
    this._checked = Boolean(v);
    if (this._checked) this._attrs.checked = "";
    else delete this._attrs.checked;
  }
  get disabled() {
    return this._disabled;
  }
  set disabled(v) {
    this._disabled = Boolean(v);
    if (this._disabled) this._attrs.disabled = "";
    else delete this._attrs.disabled;
  }
  get hidden() {
    return this.hasAttribute("hidden");
  }
  set hidden(v) {
    if (v) this.setAttribute("hidden", "");
    else this.removeAttribute("hidden");
  }
  attachShadow() {
    if (!this.shadowRoot) {
      this.shadowRoot = new MiniShadowRoot(this);
    }
    return this.shadowRoot;
  }
  setAttribute(name, value) {
    const k = String(name).toLowerCase();
    const v = value == null ? "" : String(value);
    this._attrs[k] = v;
    if (k === "value") this._value = v;
    if (k === "checked") this._checked = true;
    if (k === "disabled") this._disabled = true;
    if (k === "style") this.style.cssText = v;
  }
  getAttribute(name) {
    const k = String(name).toLowerCase();
    if (k === "style") {
      const s = this.style.cssText;
      return s || (Object.prototype.hasOwnProperty.call(this._attrs, "style") ? this._attrs.style : null);
    }
    return Object.prototype.hasOwnProperty.call(this._attrs, k) ? this._attrs[k] : null;
  }
  hasAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this._attrs, String(name).toLowerCase());
  }
  removeAttribute(name) {
    const k = String(name).toLowerCase();
    delete this._attrs[k];
    if (k === "checked") this._checked = false;
    if (k === "disabled") this._disabled = false;
    if (k === "style") this.style.cssText = "";
  }
  closest(selector) {
    let cur = this;
    while (cur && cur.nodeType === 1) {
      if (matchesSelector(cur, selector)) return cur;
      cur = cur.parentNode;
    }
    return null;
  }
  click() {
    this.dispatchEvent(new MiniEvent("click", { bubbles: true, composed: true, cancelable: true }));
  }
  get outerHTML() {
    const attrEntries = Object.entries(this._attrs).map(([k, v]) =>
      v === "" && (k === "checked" || k === "disabled" || k === "hidden" || k === "selected" || k === "open")
        ? k
        : `${k}="${escapeAttr(v)}"`
    );
    const attrStr = attrEntries.length ? " " + attrEntries.join(" ") : "";
    if (VOID_TAGS.has(this._tag)) return `<${this._tag}${attrStr}>`;
    return `<${this._tag}${attrStr}>${this.innerHTML}</${this._tag}>`;
  }
}

class MiniHTMLDialogElement extends MiniElement {
  constructor() {
    super("dialog");
    this.returnValue = "";
    this.showModalCalls = 0;
  }
  get open() {
    return this.hasAttribute("open");
  }
  set open(v) {
    if (v) this.setAttribute("open", "");
    else this.removeAttribute("open");
  }
  showModal() {
    this.showModalCalls += 1;
    this.open = true;
  }
  close(val) {
    const wasOpen = this.open;
    if (val !== undefined) this.returnValue = String(val);
    this.open = false;
    if (wasOpen) {
      this.dispatchEvent(new MiniEvent("close", { bubbles: false, cancelable: false }));
    }
  }
  getBoundingClientRect() {
    return { left: 100, right: 300, top: 100, bottom: 240 };
  }
}

class MiniHTMLElement extends MiniElement {
  constructor() {
    super("div");
    const ctorTag = registeredTagsByCtor.get(this.constructor);
    if (ctorTag) {
      this._tag = ctorTag;
      this.tagName = ctorTag.toUpperCase();
    }
  }
  connectedCallback() {}
  disconnectedCallback() {}
}

const registry = new Map();
const registeredTagsByCtor = new Map();
const windowListeners = Object.create(null);

globalThis.Event = MiniEvent;
globalThis.CustomEvent = MiniCustomEvent;
globalThis.HTMLElement = MiniHTMLElement;
globalThis.HTMLDialogElement = MiniHTMLDialogElement;
globalThis.window = {
  addEventListener(type, fn) {
    if (!windowListeners[type]) windowListeners[type] = [];
    windowListeners[type].push(fn);
  },
  removeEventListener(type, fn) {
    if (!windowListeners[type]) return;
    windowListeners[type] = windowListeners[type].filter((f) => f !== fn);
  },
  dispatchEvent(ev) {
    const fns = windowListeners[ev.type] ? [...windowListeners[ev.type]] : [];
    for (const fn of fns) fn(ev);
    return !ev.defaultPrevented;
  },
  _listenerCount(type) {
    return windowListeners[type] ? windowListeners[type].length : 0;
  },
};

const historyCalls = [];
const historyBackCalls = [];
globalThis.history = {
  pushState(state, title, url) {
    historyCalls.push({ state, title, url });
  },
  back() {
    historyBackCalls.push(true);
  },
};

globalThis.customElements = {
  define(name, ctor) {
    const tag = String(name).toLowerCase();
    registry.set(tag, ctor);
    registeredTagsByCtor.set(ctor, tag);
  },
  get(name) {
    return registry.get(String(name).toLowerCase());
  },
};

globalThis.document = {
  activeElement: null,
  head: new MiniElement("head"),
  body: new MiniElement("body"),
  createElement(tag) {
    const lower = String(tag).toLowerCase();
    const Ctor = registry.get(lower);
    if (Ctor) return new Ctor();
    if (lower === "dialog") return new MiniHTMLDialogElement();
    return new MiniElement(lower);
  },
};

await import("../custom_components/lepas/lovelace/lepas-summary-card.js");

const LepasSummaryCard = globalThis.customElements.get("lepas-summary-card");
const LepasSummaryCardEditor = globalThis.customElements.get("lepas-summary-card-editor");

function makeState(entityId, state, attrs = {}) {
  return {
    entity_id: entityId,
    state: String(state),
    attributes: Object.assign({ friendly_name: entityId }, attrs),
  };
}

function makeBaseHass(overrides = {}, lang = "it", darkMode = true) {
  const states = {
    "binary_sensor.lepas_at_home": makeState("binary_sensor.lepas_at_home", "on"),
    "binary_sensor.lepas_charging_cable": makeState("binary_sensor.lepas_charging_cable", "off"),
    "binary_sensor.lepas_high_voltage_active": makeState("binary_sensor.lepas_high_voltage_active", "off", { car_in_use: false }),
    "binary_sensor.lepas_front_left_door": makeState("binary_sensor.lepas_front_left_door", "off"),
    "binary_sensor.lepas_front_right_door": makeState("binary_sensor.lepas_front_right_door", "off"),
    "binary_sensor.lepas_rear_left_door": makeState("binary_sensor.lepas_rear_left_door", "off"),
    "binary_sensor.lepas_rear_right_door": makeState("binary_sensor.lepas_rear_right_door", "off"),
    "binary_sensor.lepas_hood": makeState("binary_sensor.lepas_hood", "off"),
    "sensor.lepas_battery": makeState("sensor.lepas_battery", "78", { unit_of_measurement: "%", device_class: "battery" }),
    "sensor.lepas_total_range": makeState("sensor.lepas_total_range", "420", { unit_of_measurement: "km" }),
    "sensor.lepas_electric_range": makeState("sensor.lepas_electric_range", "112", { unit_of_measurement: "km" }),
    "sensor.lepas_fuel_range": makeState("sensor.lepas_fuel_range", "308", { unit_of_measurement: "km" }),
    "sensor.lepas_odometer": makeState("sensor.lepas_odometer", "12450", { unit_of_measurement: "km" }),
    "sensor.lepas_charging_power": makeState("sensor.lepas_charging_power", "0", { unit_of_measurement: "kW" }),
    "sensor.lepas_charging_status": makeState("sensor.lepas_charging_status", "Not charging"),
    "switch.lepas_charging": makeState("switch.lepas_charging", "off"),
    "climate.lepas_climate": makeState("climate.lepas_climate", "off", { temperature: 21 }),
    "lock.lepas_lock": makeState("lock.lepas_lock", "locked"),
    "device_tracker.lepas_location": makeState("device_tracker.lepas_location", "home", { latitude: 45.123456, longitude: 9.654321 }),
  };
  for (const [k, v] of Object.entries(overrides)) {
    if (v === null) delete states[k];
    else states[k] = v;
  }
  const entities = {};
  for (const id of Object.keys(states)) {
    entities[id] = { platform: "lepas" };
  }
  return {
    locale: { language: lang },
    language: lang,
    themes: { darkMode },
    entities,
    states,
    callService() {
      return Promise.resolve();
    },
  };
}

function resetMocks() {
  historyCalls.length = 0;
  historyBackCalls.length = 0;
  document.head.childNodes = [];
  document.body.childNodes = [];
  registry.delete("lepas-card");
  registeredTagsByCtor.forEach((tag, ctor) => {
    if (tag === "lepas-card") registeredTagsByCtor.delete(ctor);
  });
  LepasSummaryCard._test.resetLoaderForTest();
  delete MiniHTMLDialogElement.prototype.closedBy;
}

function mountCard(config = {}, hass = null) {
  const card = document.createElement("lepas-summary-card");
  card.setConfig(config);
  card.connectedCallback();
  if (hass) card.hass = hass;
  return card;
}

test("AB-LEP-008: registers window.customCards without custom: prefix and exposes grid metadata", () => {
  assert.ok(LepasSummaryCard, "lepas-summary-card must be registered");
  assert.ok(LepasSummaryCardEditor, "lepas-summary-card-editor must be registered");
  const entry = globalThis.window.customCards.find((c) => c.type === "lepas-summary-card");
  assert.ok(entry, "window.customCards must contain type: 'lepas-summary-card'");
  assert.equal(entry.preview, true);
  assert.equal(
    globalThis.window.customCards.some((c) => String(c.type || "").startsWith("custom:")),
    false,
    "AB-LEP-008: customCards entries must never start with custom:"
  );
  assert.deepEqual(LepasSummaryCard.getGridOptions(), {
    columns: 12,
    min_columns: 6,
    rows: 4,
    min_rows: 3,
  });
  const card = new LepasSummaryCard();
  assert.equal(card.getCardSize(), 4);
  const ed = LepasSummaryCard.getConfigElement();
  assert.ok(ed instanceof LepasSummaryCardEditor);
});

test("color resolution supports auto, KME8, aliases, explicit override, and strict image XSS rejection", () => {
  resetMocks();
  const hassAuto = makeBaseHass({
    "sensor.lepas_session_detail": makeState("sensor.lepas_session_detail", "ok", { vehicle_color_code: "KME8" }),
  });
  const card = mountCard({ color: "auto" }, hassAuto);
  const heroImg = card.shadowRoot.querySelector('[data-bind="heroImg"]');
  assert.equal(heroImg.getAttribute("src"), `/lepas_card/lepas-hero-black.png?v=${MANIFEST_VERSION}`);

  card.setConfig({ color: "ottanio" });
  assert.equal(heroImg.getAttribute("src"), `/lepas_card/lepas-hero-teal.png?v=${MANIFEST_VERSION}`);

  card.setConfig({ color: "viola" });
  assert.equal(heroImg.getAttribute("src"), `/lepas_card/lepas-hero-violet.png?v=${MANIFEST_VERSION}`);

  for (const badUrl of [
    "javascript:alert(1)",
    "data:image/svg+xml,<svg onload=alert(1)>",
    "data:image/png;base64,AAAA",
    "vbscript:msgbox(1)",
    "blob:https://example.com/123",
    "//evil.example/car.png",
    "/lepas_card/ok.png\njavascript:alert(1)",
  ]) {
    assert.equal(LepasSummaryCard._test.sanitizeImageUrl(badUrl), "", `Must reject unsafe image URL: ${badUrl}`);
    card.setConfig({ color: "grey", image: badUrl });
    assert.equal(
      heroImg.getAttribute("src"),
      `/lepas_card/lepas-hero-grey.png?v=${MANIFEST_VERSION}`,
      `Must fallback to safe hero when image is unsafe: ${badUrl}`
    );
  }

  card.setConfig({ image: "/local/my-lepas.png?size=lg" });
  assert.equal(heroImg.getAttribute("src"), "/local/my-lepas.png?size=lg");
});

test("renders PHEV 2A blocks with sub-line vs BEV omitting fuel sub-line and updating eyebrow", () => {
  resetMocks();
  const phevHass = makeBaseHass({}, "it");
  const card = mountCard({}, phevHass);

  assert.equal(card.shadowRoot.querySelector('[data-bind="eyebrow"]').textContent, "CASA · PHEV");
  assert.equal(card.shadowRoot.querySelector('[data-bind="rangeVal"]').textContent, "420 km");
  const rangeSub = card.shadowRoot.querySelector('[data-bind="rangeSub"]');
  assert.equal(rangeSub.hidden, false);
  assert.equal(rangeSub.textContent, "EV 112 km · Benzina 308 km");
  assert.equal(card.shadowRoot.querySelector('[data-bind="odometerVal"]').textContent, "12450 km");

  const bevHass = makeBaseHass({
    "sensor.lepas_total_range": null,
    "sensor.lepas_fuel_range": null,
    "sensor.lepas_electric_range": makeState("sensor.lepas_electric_range", "345", { unit_of_measurement: "km" }),
  }, "it");
  card.hass = bevHass;

  assert.equal(card.shadowRoot.querySelector('[data-bind="eyebrow"]').textContent, "CASA · ELECTRIC");
  assert.equal(card.shadowRoot.querySelector('[data-bind="rangeVal"]').textContent, "345 km");
  assert.equal(rangeSub.hidden, true);
  assert.equal(rangeSub.textContent, "");
});

test("status pill priority resolves charging > in use > climate active > parked and hints", () => {
  resetMocks();
  // 1. Charging beats HV active and Climate
  const card = mountCard({}, makeBaseHass({
    "switch.lepas_charging": makeState("switch.lepas_charging", "on"),
    "sensor.lepas_charging_power": makeState("sensor.lepas_charging_power", "3.4", { unit_of_measurement: "kW" }),
    "binary_sensor.lepas_high_voltage_active": makeState("binary_sensor.lepas_high_voltage_active", "on", { car_in_use: true }),
    "climate.lepas_climate": makeState("climate.lepas_climate", "heat_cool", { temperature: 21 }),
  }, "it"));

  const pill = card.shadowRoot.querySelector('[data-bind="statusPill"]');
  const statusText = card.shadowRoot.querySelector('[data-bind="statusText"]');
  const socWrap = card.shadowRoot.querySelector('[data-bind="socWrap"]');

  assert.equal(pill.getAttribute("data-status-kind"), "charging");
  assert.equal(statusText.textContent, "In carica · 3,4 kW");
  assert.equal(socWrap.getAttribute("data-soc-tone"), "charging");

  // 2. In use beats Climate
  card.hass = makeBaseHass({
    "binary_sensor.lepas_high_voltage_active": makeState("binary_sensor.lepas_high_voltage_active", "on", { car_in_use: true }),
    "climate.lepas_climate": makeState("climate.lepas_climate", "heat_cool", { temperature: 21 }),
  }, "it");
  assert.equal(pill.getAttribute("data-status-kind"), "in-use");
  assert.equal(statusText.textContent, "In uso");

  // 2b. HV active with car_in_use: false does NOT falsely show In uso
  card.hass = makeBaseHass({
    "binary_sensor.lepas_high_voltage_active": makeState("binary_sensor.lepas_high_voltage_active", "on", { car_in_use: false }),
    "climate.lepas_climate": makeState("climate.lepas_climate", "heat_cool", { temperature: 21 }),
  }, "it");
  assert.equal(pill.getAttribute("data-status-kind"), "climate");
  assert.equal(statusText.textContent, "Clima attivo · 21°C");

  // 4. Parked + plugged/unplugged + unlocked / door open hints
  card.hass = makeBaseHass({
    "binary_sensor.lepas_charging_cable": makeState("binary_sensor.lepas_charging_cable", "on"),
    "lock.lepas_lock": makeState("lock.lepas_lock", "locked"),
    "sensor.lepas_battery": makeState("sensor.lepas_battery", "22", { unit_of_measurement: "%", device_class: "battery" }),
  }, "it");
  assert.equal(pill.getAttribute("data-status-kind"), "parked");
  assert.equal(pill.getAttribute("data-status-alert"), "false");
  assert.equal(statusText.textContent, "Spenta · Collegata");
  assert.equal(socWrap.getAttribute("data-soc-tone"), "warn");

  card.hass = makeBaseHass({
    "binary_sensor.lepas_charging_cable": makeState("binary_sensor.lepas_charging_cable", "off"),
    "lock.lepas_lock": makeState("lock.lepas_lock", "unlocked"),
    "sensor.lepas_battery": makeState("sensor.lepas_battery", "12", { unit_of_measurement: "%", device_class: "battery" }),
  }, "it");
  assert.equal(pill.getAttribute("data-status-alert"), "true");
  assert.equal(statusText.textContent, "Spenta · Scollegata · Sbloccata");
  assert.equal(socWrap.getAttribute("data-soc-tone"), "low");

  card.hass = makeBaseHass({
    "binary_sensor.lepas_front_left_door": makeState("binary_sensor.lepas_front_left_door", "on"),
  }, "it");
  assert.equal(statusText.textContent, "Spenta · Scollegata · Portiere aperte");
});

test("AB-LEP-002: never renders raw GPS coordinates or VIN in eyebrow or title", () => {
  resetMocks();
  const hass = makeBaseHass({
    "binary_sensor.lepas_at_home": makeState("binary_sensor.lepas_at_home", "off"),
    "device_tracker.lepas_location": makeState("device_tracker.lepas_location", "45.123456, 9.654321", {
      latitude: 45.123456,
      longitude: 9.654321,
      friendly_name: "Lepas (LNNB1234567890123)",
    }),
    "sensor.lepas_battery": makeState("sensor.lepas_battery", "80", {
      unit_of_measurement: "%",
      device_class: "battery",
      vehicle_name: "Lepas L8 LNNB1234567890123",
    }),
  }, "it");

  const card = mountCard({}, hass);
  const html = card.shadowRoot.innerHTML;
  assert.equal(html.includes("45.123456"), false);
  assert.equal(html.includes("9.654321"), false);
  assert.equal(html.includes("LNNB1234567890123"), false);
  assert.equal(card.shadowRoot.querySelector('[data-bind="title"]').textContent, "Lepas L8");

  // Named zone is allowed safely
  card.hass = makeBaseHass({
    "binary_sensor.lepas_at_home": makeState("binary_sensor.lepas_at_home", "off"),
    "device_tracker.lepas_location": makeState("device_tracker.lepas_location", "Ufficio"),
  }, "it");
  assert.equal(card.shadowRoot.querySelector('[data-bind="eyebrow"]').textContent, "UFFICIO · PHEV");
});

test("popup lazy-mounts <lepas-card>, forwards hass, unmounts on close/popstate/disconnect, and clears returnValue", () => {
  resetMocks();
  const forwardedConfigs = [];
  const forwardedHass = [];
  class FakeLepasCard extends MiniHTMLElement {
    setConfig(cfg) {
      forwardedConfigs.push(cfg);
    }
    set hass(h) {
      forwardedHass.push(h);
    }
  }
  customElements.define("lepas-card", FakeLepasCard);

  const hass1 = makeBaseHass({}, "it");
  const card = mountCard({
    action_mode: "popup",
    color: "teal",
    title: "My Lepas",
    popup_default_tab: "charging",
  }, hass1);

  const dlg = card.shadowRoot.querySelector('[data-bind="popupDialog"]');
  const body = card.shadowRoot.querySelector('[data-bind="popupBody"]');
  const footerBtn = card.shadowRoot.querySelector('[data-bind="footerBtn"]');

  // Semantic native <dialog> invariants
  assert.equal(dlg.getAttribute("closedby"), "any");
  assert.equal(dlg.getAttribute("aria-labelledby"), "lp-popup-title");
  assert.equal(dlg.hasAttribute("role"), false);
  assert.equal(dlg.hasAttribute("aria-modal"), false);
  assert.equal(body.children.length, 0, "lepas-card must NOT be mounted before popup opens");

  // Open via footer click
  footerBtn.click();
  assert.equal(dlg.open, true);
  assert.equal(dlg.showModalCalls, 1);
  assert.equal(body.children.length, 1);
  assert.equal(body.children[0].tagName, "LEPAS-CARD");
  assert.deepEqual(forwardedConfigs[0], {
    type: "custom:lepas-card",
    integration: "lepas",
    prefix: "lepas_",
    color: "teal",
    title: "My Lepas",
    image: "",
    default_tab: "charging",
  });
  assert.equal(forwardedHass.length, 1);
  assert.equal(historyCalls.length, 1);
  assert.ok(historyCalls[0].state.__lepasSummaryPopup);
  assert.equal(window._listenerCount("popstate"), 1);

  // Forward subsequent hass updates while open
  const hass2 = makeBaseHass({ "sensor.lepas_battery": makeState("sensor.lepas_battery", "81", { unit_of_measurement: "%" }) });
  card.hass = hass2;
  assert.equal(forwardedHass.length, 2);
  assert.equal(forwardedHass[1], hass2);

  // Close via close button -> unmounts, resets returnValue, rewinds history once
  dlg.returnValue = "stale";
  card.shadowRoot.querySelector('[data-bind="popupCloseBtn"]').click();
  assert.equal(dlg.open, false);
  assert.equal(dlg.returnValue, "");
  assert.equal(body.children.length, 0);
  assert.equal(historyBackCalls.length, 1);
  assert.equal(window._listenerCount("popstate"), 0);

  // Reopen & close via popstate (Android back) -> NO recursive history.back()
  footerBtn.click();
  assert.equal(dlg.open, true);
  assert.equal(window._listenerCount("popstate"), 1);
  window.dispatchEvent(new MiniEvent("popstate"));
  assert.equal(dlg.open, false);
  assert.equal(body.children.length, 0);
  assert.equal(dlg.returnValue, "");
  assert.equal(historyBackCalls.length, 1, "popstate close must NOT call history.back()");
  assert.equal(window._listenerCount("popstate"), 0);

  // Reopen & disconnect card -> clean unmount, no history.back(), no listener leak
  footerBtn.click();
  assert.equal(dlg.open, true);
  card.disconnectedCallback();
  assert.equal(dlg.open, false);
  assert.equal(body.children.length, 0);
  assert.equal(dlg.returnValue, "");
  assert.equal(historyBackCalls.length, 1);
  assert.equal(window._listenerCount("popstate"), 0);
});

test("popup Safari closedby fallback requires outside pointerdown + pointerup and respects native closedBy", () => {
  resetMocks();
  class FakeLepasCard extends MiniHTMLElement {
    setConfig() {}
  }
  customElements.define("lepas-card", FakeLepasCard);

  const card = mountCard({ action_mode: "popup" }, makeBaseHass());
  const dlg = card.shadowRoot.querySelector('[data-bind="popupDialog"]');
  const footerBtn = card.shadowRoot.querySelector('[data-bind="footerBtn"]');

  footerBtn.click();
  assert.equal(dlg.open, true);

  // Down outside, up inside -> stays open
  dlg.dispatchEvent(new MiniEvent("pointerdown", { target: dlg, clientX: 10, clientY: 10 }));
  dlg.dispatchEvent(new MiniEvent("pointerup", { target: dlg, clientX: 150, clientY: 150 }));
  assert.equal(dlg.open, true);

  // Down inside, up outside -> stays open
  dlg.dispatchEvent(new MiniEvent("pointerdown", { target: dlg, clientX: 150, clientY: 150 }));
  dlg.dispatchEvent(new MiniEvent("pointerup", { target: dlg, clientX: 10, clientY: 10 }));
  assert.equal(dlg.open, true);

  // Both outside on dialog backdrop -> closes
  dlg.dispatchEvent(new MiniEvent("pointerdown", { target: dlg, clientX: 10, clientY: 10 }));
  dlg.dispatchEvent(new MiniEvent("pointerup", { target: dlg, clientX: 15, clientY: 15 }));
  assert.equal(dlg.open, false);

  // When native closedBy exists in prototype, JS fallback stays inactive
  MiniHTMLDialogElement.prototype.closedBy = "any";
  footerBtn.click();
  assert.equal(dlg.open, true);
  dlg.dispatchEvent(new MiniEvent("pointerdown", { target: dlg, clientX: 10, clientY: 10 }));
  dlg.dispatchEvent(new MiniEvent("pointerup", { target: dlg, clientX: 15, clientY: 15 }));
  assert.equal(dlg.open, true, "Must not manually close when native closedBy is supported");
});

test("popup deduplicated script loader handles missing <lepas-card>, early close race, error fallback, and success", async () => {
  resetMocks();
  const card = mountCard({ action_mode: "popup" }, makeBaseHass({}, "it"));
  const footerBtn = card.shadowRoot.querySelector('[data-bind="footerBtn"]');
  const dlg = card.shadowRoot.querySelector('[data-bind="popupDialog"]');
  const body = card.shadowRoot.querySelector('[data-bind="popupBody"]');

  // Open popup while lepas-card is NOT defined -> creates single <script>
  footerBtn.click();
  const scripts = document.head.querySelectorAll('script[data-lepas-card-loader="1"]');
  assert.equal(scripts.length, 1);
  assert.equal(scripts[0].getAttribute("src"), `/lepas_card/lepas-card.js?v=${MANIFEST_VERSION}`);

  // Second concurrent load attempt must deduplicate
  const p2 = LepasSummaryCard._test.ensureLepasCardLoaded();
  assert.equal(document.head.querySelectorAll('script[data-lepas-card-loader="1"]').length, 1);

  // Close popup BEFORE onload fires -> onload must NOT mount into closed dialog
  card.shadowRoot.querySelector('[data-bind="popupCloseBtn"]').click();
  assert.equal(dlg.open, false);
  class LateLepasCard extends MiniHTMLElement {
    setConfig() {}
  }
  customElements.define("lepas-card", LateLepasCard);
  scripts[0].onload();
  await p2;
  assert.equal(body.children.length, 0, "Must not mount lepas-card when dialog closed before onload");

  // Reset and verify onerror renders localized fallback cleanly
  resetMocks();
  footerBtn.click();
  const errScripts = document.head.querySelectorAll('script[data-lepas-card-loader="1"]');
  assert.equal(errScripts.length, 1);
  errScripts[0].onerror();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(dlg.open, true);
  assert.ok(body.textContent.includes("Impossibile caricare la scheda controlli."));

  // Retry after error succeeds once script registers lepas-card
  card.shadowRoot.querySelector('[data-bind="popupCloseBtn"]').click();
  footerBtn.click();
  const retryScripts = document.head.querySelectorAll('script[data-lepas-card-loader="1"]');
  assert.equal(retryScripts.length, 2);
  customElements.define("lepas-card", LateLepasCard);
  retryScripts[1].onload();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(body.children.length, 1);
  assert.equal(body.children[0].tagName, "LEPAS-CARD");
});

test("navigate mode enforces safe paths, standalone none hides footer, and theme tracks dark/light/auto", () => {
  resetMocks();
  const hassDark = makeBaseHass({}, "en", true);
  const card = mountCard({
    action_mode: "navigate",
    navigation_path: "/lovelace/vehicle-detail",
    theme: "auto",
  }, hassDark);

  const haCard = card.shadowRoot.querySelector("ha-card");
  assert.equal(haCard.getAttribute("data-theme"), "dark");

  card.hass = makeBaseHass({}, "en", false);
  assert.equal(haCard.getAttribute("data-theme"), "light");

  card.setConfig({ action_mode: "navigate", navigation_path: "/lovelace/vehicle-detail", theme: "dark" });
  assert.equal(haCard.getAttribute("data-theme"), "dark");

  let navEvents = 0;
  card.addEventListener("location-changed", () => { navEvents += 1; });

  const footerBtn = card.shadowRoot.querySelector('[data-bind="footerBtn"]');
  assert.equal(footerBtn.hidden, false);
  footerBtn.click();
  assert.equal(historyCalls.length, 1);
  assert.equal(historyCalls[0].url, "/lovelace/vehicle-detail");
  assert.equal(navEvents, 1);

  // Unsafe paths rejected
  for (const badPath of ["javascript:alert(1)", "https://evil.example/foo", "//evil.example", "/ok\njavascript:1"]) {
    card.setConfig({ action_mode: "navigate", navigation_path: badPath });
    footerBtn.click();
  }
  assert.equal(historyCalls.length, 1, "Unsafe navigation paths must never call history.pushState");
  assert.equal(navEvents, 1, "Unsafe navigation paths must never fire location-changed");

  // Standalone none mode hides footer
  card.setConfig({ action_mode: "none" });
  assert.equal(footerBtn.hidden, true);
  assert.equal(footerBtn.classList.contains("hidden"), true);
});

test("visual editor emits config-changed and toggles conditional navigation_path field", () => {
  resetMocks();
  const ed = document.createElement("lepas-summary-card-editor");
  ed.setConfig({ theme: "dark", action_mode: "popup" });
  ed.hass = makeBaseHass({}, "en");

  const emitted = [];
  ed.addEventListener("config-changed", (ev) => {
    emitted.push(ev.detail.config);
  });

  const navField = ed.shadowRoot.querySelector('[data-bind="navPathField"]');
  assert.equal(navField.hidden, true);

  // Switch action_mode to navigate
  const actionSel = ed.shadowRoot.querySelector('[data-field="action_mode"]');
  actionSel.value = "navigate";
  actionSel.dispatchEvent(new MiniEvent("change", { bubbles: true, target: actionSel }));
  assert.equal(emitted[emitted.length - 1].action_mode, "navigate");
  assert.equal(navField.hidden, false);

  // Set navigation_path
  const navInput = ed.shadowRoot.querySelector('[data-field="navigation_path"]');
  navInput.value = "/lovelace/lepas-full";
  navInput.dispatchEvent(new MiniEvent("input", { bubbles: true, target: navInput }));
  assert.equal(emitted[emitted.length - 1].navigation_path, "/lovelace/lepas-full");

  // Click color swatch
  const tealSwatch = ed.shadowRoot.querySelector('[data-color="teal"]');
  tealSwatch.click();
  assert.equal(emitted[emitted.length - 1].color, "teal");

  // Change theme to light
  const themeSel = ed.shadowRoot.querySelector('[data-field="theme"]');
  themeSel.value = "light";
  themeSel.dispatchEvent(new MiniEvent("change", { bubbles: true, target: themeSel }));
  assert.equal(emitted[emitted.length - 1].theme, "light");
});

test("i18n supports it, en, and nl labels with clean fallback to en", () => {
  resetMocks();
  const card = mountCard({ action_mode: "popup" }, makeBaseHass({}, "it"));
  assert.equal(card.shadowRoot.querySelector('[data-bind="rangeLbl"]').textContent, "Autonomia");
  assert.equal(card.shadowRoot.querySelector('[data-bind="odometerLbl"]').textContent, "Odometro");
  assert.equal(card.shadowRoot.querySelector('[data-bind="footerLabel"]').textContent, "Apri controlli");

  card.hass = makeBaseHass({}, "en");
  assert.equal(card.shadowRoot.querySelector('[data-bind="eyebrow"]').textContent, "HOME · PHEV");
  assert.equal(card.shadowRoot.querySelector('[data-bind="rangeLbl"]').textContent, "Range");
  assert.equal(card.shadowRoot.querySelector('[data-bind="odometerLbl"]').textContent, "Odometer");
  assert.equal(card.shadowRoot.querySelector('[data-bind="footerLabel"]').textContent, "Open controls");

  card.hass = makeBaseHass({}, "nl");
  assert.equal(card.shadowRoot.querySelector('[data-bind="eyebrow"]').textContent, "THUIS · PHEV");
  assert.equal(card.shadowRoot.querySelector('[data-bind="rangeLbl"]').textContent, "Bereik");
  assert.equal(card.shadowRoot.querySelector('[data-bind="odometerLbl"]').textContent, "Kilometerstand");
  assert.equal(card.shadowRoot.querySelector('[data-bind="footerLabel"]').textContent, "Bediening openen");

  // Unsupported language falls back to en
  card.hass = makeBaseHass({}, "fr");
  assert.equal(card.shadowRoot.querySelector('[data-bind="rangeLbl"]').textContent, "Range");
});

test("eyebrow_entity renders entity value directly without PHEV suffix, guards coords, and falls back cleanly", () => {
  resetMocks();
  const hass = makeBaseHass({
    "sensor.car_address": { state: "Via Roma 12, Milano", attributes: {} },
    "device_tracker.custom_car": { state: "Ufficio", attributes: {} },
    "sensor.coords_leak": { state: "45.4642, 9.1900", attributes: {} },
    "sensor.dead_sensor": { state: "unavailable", attributes: {} },
  }, "it");

  // 1. Sensor entity renders directly without · PHEV
  const card = mountCard({ eyebrow_entity: "sensor.car_address" }, hass);
  assert.equal(card.shadowRoot.querySelector('[data-bind="eyebrow"]').textContent, "Via Roma 12, Milano");

  // 2. device_tracker custom zone renders directly without · PHEV
  card.setConfig({ eyebrow_entity: "device_tracker.custom_car" });
  assert.equal(card.shadowRoot.querySelector('[data-bind="eyebrow"]').textContent, "Ufficio");

  // 3. Coordinates are redacted -> falls back to auto CASA · PHEV
  card.setConfig({ eyebrow_entity: "sensor.coords_leak" });
  assert.equal(card.shadowRoot.querySelector('[data-bind="eyebrow"]').textContent, "CASA · PHEV");

  // 4. Unavailable entity -> falls back to YAML eyebrow or auto CASA · PHEV
  card.setConfig({ eyebrow_entity: "sensor.dead_sensor", eyebrow: "GARAGE NORD" });
  assert.equal(card.shadowRoot.querySelector('[data-bind="eyebrow"]').textContent, "GARAGE NORD");

  // 5. Editor emits config-changed for eyebrow_entity
  const ed = document.createElement("lepas-summary-card-editor");
  const emitted = [];
  ed.addEventListener("config-changed", (ev) => emitted.push(ev.detail.config));
  ed.hass = hass;
  ed.setConfig({});
  const eyInput = ed.shadowRoot.querySelector('[data-field="eyebrow_entity"]');
  assert.ok(eyInput);
  eyInput.value = "sensor.car_address";
  eyInput.dispatchEvent(new MiniEvent("change", { bubbles: true, target: eyInput }));
  assert.equal(emitted[emitted.length - 1].eyebrow_entity, "sensor.car_address");
});
