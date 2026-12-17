import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";

// ---- Minimal real-tree DOM / CustomElements / ShadowDOM shim for Node 20+ ----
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
    this.target = null;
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
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "[" || ch === "(") {
      depth += 1;
    } else if (ch === "]" || ch === ")") {
      depth = Math.max(0, depth - 1);
    } else if (ch === "," && depth === 0) {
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
    const el = new MiniElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      el.setAttribute(k, v);
    }
    top.appendChild(el);
    if (tag === "style") {
      // Capture raw style block until </style>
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
    this.returnValue = "";
    this.clientWidth = 400;
    this.offsetWidth = 400;
    this.scrollTop = 0;
    this.scrollHeight = 0;
    this.clientHeight = 0;
  }
  get open() {
    return this.hasAttribute("open");
  }
  set open(v) {
    if (v) this.setAttribute("open", "");
    else this.removeAttribute("open");
  }
  showModal() {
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
  focus() {
    let root = this.parentNode;
    while (root && root.parentNode) root = root.parentNode;
    if (root && root.nodeType === 11) {
      root.activeElement = this;
      globalThis.document.activeElement = root.host;
    } else {
      globalThis.document.activeElement = this;
    }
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

globalThis.Event = MiniEvent;
globalThis.CustomEvent = MiniCustomEvent;
globalThis.HTMLElement = MiniHTMLElement;
globalThis.window = globalThis;
globalThis.history = {
  calls: [],
  pushState(state, title, url) {
    this.calls.push({ state, title, url });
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
  body: new MiniElement("body"),
  createElement(tag) {
    const lower = String(tag).toLowerCase();
    const Ctor = registry.get(lower);
    if (Ctor) return new Ctor();
    return new MiniElement(lower);
  },
};

// Dynamically import the card AFTER all DOM shims are installed
await import("../custom_components/lepas/lovelace/lepas-card.js");

const LepasCard = globalThis.customElements.get("lepas-card");
const LepasCardEditor = globalThis.customElements.get("lepas-card-editor");

function makeState(entityId, state, attrs = {}) {
  return {
    entity_id: entityId,
    state: String(state),
    attributes: Object.assign({ friendly_name: entityId }, attrs),
  };
}

function makeFullHass(overrides = {}, lang = "it") {
  const calls = [];
  const states = {
    "binary_sensor.lepas_connection": makeState("binary_sensor.lepas_connection", "on", { friendly_name: "Lepas Connection" }),
    "binary_sensor.lepas_at_home": makeState("binary_sensor.lepas_at_home", "on", { friendly_name: "Lepas At home" }),
    "binary_sensor.lepas_car_awake": makeState("binary_sensor.lepas_car_awake", "off", { friendly_name: "Lepas Car awake" }),
    "binary_sensor.lepas_charging_cable": makeState("binary_sensor.lepas_charging_cable", "on", { friendly_name: "Lepas Charging cable" }),
    "binary_sensor.lepas_air_purification": makeState("binary_sensor.lepas_air_purification", "on", { friendly_name: "Lepas Air purification" }),
    "binary_sensor.lepas_front_left_door": makeState("binary_sensor.lepas_front_left_door", "off"),
    "binary_sensor.lepas_front_right_door": makeState("binary_sensor.lepas_front_right_door", "off"),
    "binary_sensor.lepas_rear_left_door": makeState("binary_sensor.lepas_rear_left_door", "off"),
    "binary_sensor.lepas_rear_right_door": makeState("binary_sensor.lepas_rear_right_door", "off"),
    "binary_sensor.lepas_hood": makeState("binary_sensor.lepas_hood", "off"),
    "binary_sensor.lepas_tailgate_moving": makeState("binary_sensor.lepas_tailgate_moving", "off"),
    "binary_sensor.lepas_front_left_window": makeState("binary_sensor.lepas_front_left_window", "off"),
    "binary_sensor.lepas_front_right_window": makeState("binary_sensor.lepas_front_right_window", "off"),
    "binary_sensor.lepas_rear_left_window": makeState("binary_sensor.lepas_rear_left_window", "off"),
    "binary_sensor.lepas_rear_right_window": makeState("binary_sensor.lepas_rear_right_window", "off"),
    "binary_sensor.lepas_sunroof_blind": makeState("binary_sensor.lepas_sunroof_blind", "off"),
    "binary_sensor.lepas_tire_warning_front_left": makeState("binary_sensor.lepas_tire_warning_front_left", "off"),
    "binary_sensor.lepas_tire_warning_front_right": makeState("binary_sensor.lepas_tire_warning_front_right", "off"),
    "binary_sensor.lepas_tire_warning_rear_left": makeState("binary_sensor.lepas_tire_warning_rear_left", "off"),
    "binary_sensor.lepas_tire_warning_rear_right": makeState("binary_sensor.lepas_tire_warning_rear_right", "off"),
    "binary_sensor.lepas_low_battery": makeState("binary_sensor.lepas_low_battery", "off"),
    "sensor.lepas_battery": makeState("sensor.lepas_battery", "78", { unit_of_measurement: "%", device_class: "battery" }),
    "sensor.lepas_electric_range": makeState("sensor.lepas_electric_range", "112", { unit_of_measurement: "km" }),
    "sensor.lepas_total_range": makeState("sensor.lepas_total_range", "420", { unit_of_measurement: "km" }),
    "sensor.lepas_fuel_range": makeState("sensor.lepas_fuel_range", "308", { unit_of_measurement: "km" }),
    "sensor.lepas_charging_power": makeState("sensor.lepas_charging_power", "6.6", { unit_of_measurement: "kW" }),
    "sensor.lepas_charging_status": makeState("sensor.lepas_charging_status", "Charging"),
    "sensor.lepas_remaining_charge_time": makeState("sensor.lepas_remaining_charge_time", "95", { unit_of_measurement: "min" }),
    "sensor.lepas_hv_battery_voltage": makeState("sensor.lepas_hv_battery_voltage", "398", { unit_of_measurement: "V" }),
    "sensor.lepas_hv_battery_current": makeState("sensor.lepas_hv_battery_current", "16.5", { unit_of_measurement: "A" }),
    "sensor.lepas_home_charging_energy": makeState("sensor.lepas_home_charging_energy", "142.3", { unit_of_measurement: "kWh" }),
    "sensor.lepas_away_charging_energy": makeState("sensor.lepas_away_charging_energy", "38.1", { unit_of_measurement: "kWh" }),
    "sensor.lepas_charging_energy_today": makeState("sensor.lepas_charging_energy_today", "12.50", {
      unit_of_measurement: "kWh",
      suggested_display_precision: 2,
      home_kwh: 8.2,
      away_kwh: 4.3,
      sessions_count: 2,
      period_key: "2026-11-19",
      daily_series: [
        { date: "2026-11-11", total_kwh: 4.0, home_kwh: 4.0, away_kwh: 0.0, sessions_count: 1 },
        { date: "2026-11-12", total_kwh: 0.0, home_kwh: 0.0, away_kwh: 0.0, sessions_count: 0 },
        { date: "2026-11-13", total_kwh: 11.2, home_kwh: 6.2, away_kwh: 5.0, sessions_count: 2 },
        { date: "2026-11-14", total_kwh: 7.5, home_kwh: 7.5, away_kwh: 0.0, sessions_count: 1 },
        { date: "2026-11-15", total_kwh: 9.0, home_kwh: 0.0, away_kwh: 9.0, sessions_count: 1 },
        { date: "2026-11-16", total_kwh: 5.4, home_kwh: 3.4, away_kwh: 2.0, sessions_count: 1 },
        { date: "2026-11-17", total_kwh: 6.0, home_kwh: 4.0, away_kwh: 1.5, sessions_count: 1 },
        { date: "2026-11-18", total_kwh: 14.0, home_kwh: 10.0, away_kwh: 4.0, sessions_count: 2 },
        { date: "2026-11-19", total_kwh: 12.5, home_kwh: 8.2, away_kwh: 4.3, sessions_count: 2 },
      ],
    }),
    "sensor.lepas_charging_energy_month": makeState("sensor.lepas_charging_energy_month", "84.20", {
      unit_of_measurement: "kWh",
      suggested_display_precision: 2,
      home_kwh: 60.1,
      away_kwh: 24.1,
      sessions_count: 11,
      period_key: "2026-11",
    }),
    "sensor.lepas_charging_energy_year": makeState("sensor.lepas_charging_energy_year", "412.60", {
      unit_of_measurement: "kWh",
      suggested_display_precision: 2,
      home_kwh: 310.4,
      away_kwh: 102.2,
      sessions_count: 52,
      period_key: "2026",
      monthly_series: [
        { month: "2026-09", total_kwh: 95.0, home_kwh: 70.0, away_kwh: 25.0, sessions_count: 12 },
        { month: "2026-10", total_kwh: 120.4, home_kwh: 88.2, away_kwh: 32.2, sessions_count: 15 },
        { month: "2026-11", total_kwh: 84.2, home_kwh: 60.1, away_kwh: 24.1, sessions_count: 11 },
      ],
    }),
    "sensor.lepas_charging_energy_from_start": makeState("sensor.lepas_charging_energy_from_start", "610.80", {
      unit_of_measurement: "kWh",
      suggested_display_precision: 2,
      home_kwh: 455.3,
      away_kwh: 155.5,
      sessions_count: 78,
      period_key: "from_start",
    }),
    "sensor.lepas_fast_charging_port": makeState("sensor.lepas_fast_charging_port", "Disconnected"),
    "sensor.lepas_odometer": makeState("sensor.lepas_odometer", "12450", { unit_of_measurement: "km" }),
    "sensor.lepas_average_energy_consumption": makeState("sensor.lepas_average_energy_consumption", "18.2", { unit_of_measurement: "kWh/100 km" }),
    "sensor.lepas_ev_consumption_100km": makeState("sensor.lepas_ev_consumption_100km", "17.45", { unit_of_measurement: "kWh/100 km", suggested_display_precision: 2 }),
    "sensor.lepas_ev_consumption_1000km": makeState("sensor.lepas_ev_consumption_1000km", "16.80", { unit_of_measurement: "kWh/100 km", suggested_display_precision: 2 }),
    "sensor.lepas_ev_consumption_from_start": makeState("sensor.lepas_ev_consumption_from_start", "16.95", { unit_of_measurement: "kWh/100 km", suggested_display_precision: 2 }),
    "sensor.lepas_average_fuel_consumption": makeState("sensor.lepas_average_fuel_consumption", "6.4", { unit_of_measurement: "L/100 km" }),
    "sensor.lepas_hybrid_consumption_100km": makeState("sensor.lepas_hybrid_consumption_100km", "6.15", { unit_of_measurement: "L/100 km", suggested_display_precision: 2 }),
    "sensor.lepas_hybrid_consumption_1000km": makeState("sensor.lepas_hybrid_consumption_1000km", "5.90", { unit_of_measurement: "L/100 km", suggested_display_precision: 2 }),
    "sensor.lepas_hybrid_consumption_from_start": makeState("sensor.lepas_hybrid_consumption_from_start", "6.05", { unit_of_measurement: "L/100 km", suggested_display_precision: 2 }),
    "sensor.lepas_car_data_updated": makeState("sensor.lepas_car_data_updated", "2026-11-17T20:15:00Z"),
    "sensor.lepas_command_result": makeState("sensor.lepas_command_result", "OK"),
    "sensor.lepas_set_temperature_left": makeState("sensor.lepas_set_temperature_left", "21.5", { unit_of_measurement: "°C" }),
    "sensor.lepas_set_temperature_right": makeState("sensor.lepas_set_temperature_right", "22.0", { unit_of_measurement: "°C" }),
    "sensor.lepas_rear_center_seat_heating": makeState("sensor.lepas_rear_center_seat_heating", "0"),
    "sensor.lepas_rear_center_seat_ventilation": makeState("sensor.lepas_rear_center_seat_ventilation", "0"),
    "sensor.lepas_tire_pressure_front_left": makeState("sensor.lepas_tire_pressure_front_left", "2.50", { unit_of_measurement: "bar" }),
    "sensor.lepas_tire_pressure_front_right": makeState("sensor.lepas_tire_pressure_front_right", "2.51", { unit_of_measurement: "bar" }),
    "sensor.lepas_tire_pressure_rear_left": makeState("sensor.lepas_tire_pressure_rear_left", "2.48", { unit_of_measurement: "bar" }),
    "sensor.lepas_tire_pressure_rear_right": makeState("sensor.lepas_tire_pressure_rear_right", "2.49", { unit_of_measurement: "bar" }),
    "sensor.lepas_tire_temperature_front_left": makeState("sensor.lepas_tire_temperature_front_left", "24", { unit_of_measurement: "°C" }),
    "sensor.lepas_tire_temperature_front_right": makeState("sensor.lepas_tire_temperature_front_right", "24", { unit_of_measurement: "°C" }),
    "sensor.lepas_tire_temperature_rear_left": makeState("sensor.lepas_tire_temperature_rear_left", "23", { unit_of_measurement: "°C" }),
    "sensor.lepas_tire_temperature_rear_right": makeState("sensor.lepas_tire_temperature_rear_right", "23", { unit_of_measurement: "°C" }),
    "sensor.lepas_sunroof_movement_state": makeState("sensor.lepas_sunroof_movement_state", "idle"),
    "sensor.lepas_scheduled_charging_window": makeState("sensor.lepas_scheduled_charging_window", "23:00 → (+1g) 05:00 · Lun–Ven", {
      start_time: "23:00",
      end_time: "05:00",
      next_day: true,
      duration_hours: 6,
      days: [1, 2, 3, 4, 5],
      synced_with_car: true,
    }),
    "sensor.lepas_next_departure": makeState("sensor.lepas_next_departure", "Domani mer 07:30 (Clima 07:15)", {
      departure_at: "2026-11-18T07:30:00+01:00",
      climate_start_at: "2026-11-18T07:15:00+01:00",
      source: "weekly",
      weekday: 3,
      climate_mode: "at_home",
      sync_charging: true,
      planned_charge_start: "01:30",
    }),
    "lock.lepas_lock": makeState("lock.lepas_lock", "locked"),
    "climate.lepas_climate": makeState("climate.lepas_climate", "off", {
      temperature: 21.0,
      min_temp: 16,
      max_temp: 30,
      target_temperature_step: 0.5,
      hvac_modes: ["off", "heat_cool"],
    }),
    "cover.lepas_trunk": makeState("cover.lepas_trunk", "closed"),
    "cover.lepas_windows": makeState("cover.lepas_windows", "closed"),
    "cover.lepas_sunroof": makeState("cover.lepas_sunroof", "closed"),
    "switch.lepas_charging": makeState("switch.lepas_charging", "on"),
    "switch.lepas_scheduled_charging": makeState("switch.lepas_scheduled_charging", "on"),
    "switch.lepas_alarm": makeState("switch.lepas_alarm", "on"),
    "switch.lepas_cool_everything": makeState("switch.lepas_cool_everything", "off"),
    "switch.lepas_heat_everything": makeState("switch.lepas_heat_everything", "off"),
    "switch.lepas_windshield_defrost": makeState("switch.lepas_windshield_defrost", "off"),
    "switch.lepas_windshield_defog": makeState("switch.lepas_windshield_defog", "off"),
    "switch.lepas_rear_window_heating": makeState("switch.lepas_rear_window_heating", "off"),
    "switch.lepas_steering_wheel_heating": makeState("switch.lepas_steering_wheel_heating", "off"),
    "switch.lepas_driver_seat_heating": makeState("switch.lepas_driver_seat_heating", "off"),
    "switch.lepas_driver_seat_ventilation": makeState("switch.lepas_driver_seat_ventilation", "off"),
    "switch.lepas_passenger_seat_heating": makeState("switch.lepas_passenger_seat_heating", "off"),
    "switch.lepas_passenger_seat_ventilation": makeState("switch.lepas_passenger_seat_ventilation", "off"),
    "switch.lepas_rear_left_seat_heating": makeState("switch.lepas_rear_left_seat_heating", "off"),
    "switch.lepas_rear_left_seat_ventilation": makeState("switch.lepas_rear_left_seat_ventilation", "off"),
    "switch.lepas_rear_right_seat_heating": makeState("switch.lepas_rear_right_seat_heating", "off"),
    "switch.lepas_rear_right_seat_ventilation": makeState("switch.lepas_rear_right_seat_ventilation", "off"),
    "switch.lepas_quick_departure": makeState("switch.lepas_quick_departure", "off"),
    "switch.lepas_sync_charge_to_departure": makeState("switch.lepas_sync_charge_to_departure", "on"),
    "switch.lepas_departure_mon_enabled": makeState("switch.lepas_departure_mon_enabled", "on"),
    "switch.lepas_departure_tue_enabled": makeState("switch.lepas_departure_tue_enabled", "off"),
    "switch.lepas_departure_wed_enabled": makeState("switch.lepas_departure_wed_enabled", "on"),
    "switch.lepas_departure_thu_enabled": makeState("switch.lepas_departure_thu_enabled", "off"),
    "switch.lepas_departure_fri_enabled": makeState("switch.lepas_departure_fri_enabled", "on"),
    "switch.lepas_departure_sat_enabled": makeState("switch.lepas_departure_sat_enabled", "off"),
    "switch.lepas_departure_sun_enabled": makeState("switch.lepas_departure_sun_enabled", "off"),
    "number.lepas_climate_duration": makeState("number.lepas_climate_duration", "15", { min: 5, max: 30, step: 5 }),
    "number.lepas_departure_preclimate_duration": makeState("number.lepas_departure_preclimate_duration", "15", { min: 5, max: 15, step: 5, allowed_durations: [5, 10, 15] }),
    "number.lepas_charge_duration": makeState("number.lepas_charge_duration", "6", { min: 1, max: 12, step: 1 }),
    "time.lepas_charge_start_time": makeState("time.lepas_charge_start_time", "23:00:00"),
    "time.lepas_quick_departure_time": makeState("time.lepas_quick_departure_time", "07:30:00"),
    "time.lepas_departure_mon_time": makeState("time.lepas_departure_mon_time", "07:30:00"),
    "time.lepas_departure_tue_time": makeState("time.lepas_departure_tue_time", "07:30:00"),
    "time.lepas_departure_wed_time": makeState("time.lepas_departure_wed_time", "07:30:00"),
    "time.lepas_departure_thu_time": makeState("time.lepas_departure_thu_time", "07:30:00"),
    "time.lepas_departure_fri_time": makeState("time.lepas_departure_fri_time", "07:30:00"),
    "time.lepas_departure_sat_time": makeState("time.lepas_departure_sat_time", "09:00:00"),
    "time.lepas_departure_sun_time": makeState("time.lepas_departure_sun_time", "09:00:00"),
    "select.lepas_charge_days": makeState("select.lepas_charge_days", "weekdays", {
      options: ["all_days", "weekdays", "weekend", "mon_wed_fri", "tue_thu_sat", "custom"],
      days: [1, 2, 3, 4, 5],
    }),
    "select.lepas_departure_climate_mode": makeState("select.lepas_departure_climate_mode", "at_home", {
      options: ["at_home", "anywhere", "off"],
    }),
    "button.lepas_find_car_flash_lights": makeState("button.lepas_find_car_flash_lights", "unknown"),
    "button.lepas_wake_car": makeState("button.lepas_wake_car", "unknown"),
    "button.lepas_refresh_location": makeState("button.lepas_refresh_location", "unknown"),
    "button.lepas_locate_car_gps": makeState("button.lepas_locate_car_gps", "unknown"),
    "button.lepas_vent_windows": makeState("button.lepas_vent_windows", "unknown"),
    "button.lepas_vent_sunroof": makeState("button.lepas_vent_sunroof", "unknown"),
    "button.lepas_apply_charging_schedule": makeState("button.lepas_apply_charging_schedule", "unknown"),
    "button.lepas_reset_charging_from_start": makeState("button.lepas_reset_charging_from_start", "unknown"),
    "button.lepas_reset_consumption_from_start": makeState("button.lepas_reset_consumption_from_start", "unknown"),
    "device_tracker.lepas_location": makeState("device_tracker.lepas_location", "home", {
      latitude: 45.464211,
      longitude: 9.189982,
      vin: "L1234567890ABCDEF",
    }),
  };

  Object.assign(states, overrides);
  for (const [k, v] of Object.entries(states)) {
    if (v === null) delete states[k];
  }

  const entities = {};
  for (const id of Object.keys(states)) {
    entities[id] = { platform: "lepas", device_id: "dev_lepas_1" };
  }

  return {
    locale: { language: lang },
    language: lang,
    states,
    entities,
    calls,
    callService(domain, service, data) {
      calls.push({ domain, service, data });
      return Promise.resolve();
    },
  };
}

function createCard(config = {}, hass = null) {
  const card = document.createElement("lepas-card");
  card.setConfig(config);
  if (hass) card.hass = hass;
  return card;
}

function createStatsOpenCard(config = {}, hass = null) {
  const card = createCard(config, hass);
  const statsBtn = card.shadowRoot.querySelector('[data-action-id="open_stats"]');
  if (statsBtn) statsBtn.click();
  return card;
}

test("LepasCard metadata, registration, Shadow DOM, and container queries", () => {
  assert.ok(LepasCard, "LepasCard custom element must be registered");
  assert.ok(LepasCardEditor, "LepasCardEditor custom element must be registered");
  assert.equal(globalThis.customElements.get("lepas-stats-card"), undefined, "lepas-stats-card must be removed");
  assert.equal(globalThis.customElements.get("lepas-stats-card-editor"), undefined, "lepas-stats-card-editor must be removed");
  assert.deepEqual(LepasCard.getStubConfig(), { type: "custom:lepas-card" });
  assert.deepEqual(LepasCard.getGridOptions(), { columns: 12, min_columns: 4, rows: "auto" });

  const editor = LepasCard.getConfigElement();
  assert.equal(editor.tagName, "LEPAS-CARD-EDITOR");

  const cardRegs = window.customCards.filter((c) => c.type === "lepas-card");
  assert.equal(cardRegs.length, 1, "window.customCards must register exactly one 'lepas-card' entry");
  assert.ok(
    !window.customCards.some((c) => c.type === "custom:lepas-card"),
    "window.customCards must NOT include 'custom:' prefix in type"
  );
  assert.equal(
    window.customCards.some((c) => c.type === "lepas-stats-card" || c.type === "custom:lepas-stats-card"),
    false,
    "window.customCards must NOT register lepas-stats-card"
  );

  const card = createCard({}, makeFullHass());
  assert.ok(card.shadowRoot, "LepasCard must use Shadow DOM");
  const styleText = card.shadowRoot.querySelector("style")?.textContent || "";
  assert.ok(styleText.includes("container-type: inline-size"), "Must declare container-type: inline-size");
  assert.ok(!styleText.includes(":host-context("), "Must NOT use :host-context()");
  assert.ok(!styleText.toUpperCase().includes("#00D2FF"), "Must NOT use neon cyan #00D2FF");
});

test("Color and hero image resolution, aliases, and precedence", () => {
  const h = LepasCard._helpers;
  assert.ok(h, "LepasCard._helpers must be exposed");
  const expectedVer = JSON.parse(
    readFileSync(new URL("../custom_components/lepas/manifest.json", import.meta.url), "utf8")
  ).version;
  assert.equal(h.CARD_VERSION, expectedVer);

  // Default grey
  assert.equal(h.resolveHeroImage({}, []), `/lepas_card/lepas-hero-grey.png?v=${expectedVer}`);

  // All 5 canonical colors
  for (const c of ["grey", "teal", "violet", "black", "white"]) {
    assert.equal(
      h.resolveHeroImage({ color: c }, []),
      `/lepas_card/lepas-hero-${c}.png?v=${expectedVer}`
    );
  }

  // Tolerant aliases
  const aliases = [
    ["grigio", "grey"],
    ["viola", "violet"],
    ["purple", "violet"],
    ["nero", "black"],
    ["bianco", "white"],
    ["verde", "teal"],
    ["ottanio", "teal"],
    ["green", "teal"],
    [" VIOLA ", "violet"],
  ];
  for (const [alias, expected] of aliases) {
    assert.equal(
      h.resolveHeroImage({ color: alias }, []),
      `/lepas_card/lepas-hero-${expected}.png?v=${expectedVer}`
    );
  }

  // Precedence: config.image > vehicle_image > color
  const itemsWithAttr = [
    { id: "sensor.lepas_battery", s: makeState("sensor.lepas_battery", "80", { vehicle_image: "/local/from_attr.png" }) },
  ];
  assert.equal(
    h.resolveHeroImage({ color: "teal", image: "https://cdn.example.com/custom.png" }, itemsWithAttr),
    "https://cdn.example.com/custom.png"
  );
  assert.equal(
    h.resolveHeroImage({ color: "teal" }, itemsWithAttr),
    "/local/from_attr.png"
  );
});

test("Auto vehicle color resolution, AB-HA-001 word-boundary safety, and 3-pass precedence", () => {
  const h = LepasCard._helpers;
  const expectedVer = JSON.parse(
    readFileSync(new URL("../custom_components/lepas/manifest.json", import.meta.url), "utf8")
  ).version;

  assert.deepEqual(h.COLORS, ["grey", "teal", "violet", "black", "white"]);
  assert.deepEqual(LepasCard.getStubConfig(), { type: "custom:lepas-card" });
  assert.equal(typeof h.resolveCardColor, "function", "resolveCardColor must be exported in _helpers");

  const itemsWithBlackAttr = [
    {
      id: "sensor.lepas_session_status",
      s: makeState("sensor.lepas_session_status", "idle", { vehicle_color: "black" }),
    },
  ];
  assert.equal(
    h.resolveHeroImage({}, itemsWithBlackAttr),
    `/lepas_card/lepas-hero-black.png?v=${expectedVer}`
  );

  const itemsWithNameOnly = [
    {
      id: "sensor.lepas_session_status",
      s: makeState("sensor.lepas_session_status", "idle", { vehicle_color_name: "New Carbon Black" }),
    },
  ];
  assert.equal(
    h.resolveHeroImage({ color: "auto" }, itemsWithNameOnly),
    `/lepas_card/lepas-hero-black.png?v=${expectedVer}`
  );

  const itemsWithCodeOnly = [
    {
      id: "sensor.lepas_session_status",
      s: makeState("sensor.lepas_session_status", "idle", { vehicle_color_code: "KME8" }),
    },
  ];
  assert.equal(
    h.resolveHeroImage({ color: "auto" }, itemsWithCodeOnly),
    `/lepas_card/lepas-hero-black.png?v=${expectedVer}`
  );
  assert.equal(
    h.resolveCardColor({ color: " AUTO " }, [{ attributes: { vehicle_color_code: "kme8" } }]),
    "black"
  );

  // Direct item.attributes support & extra tokens
  assert.equal(h.resolveCardColor({}, [{ attributes: { vehicle_color: "violet" } }]), "violet");
  for (const [rawName, expectedColor] of [
    ["Silver Metallic", "grey"],
    ["Cyan Mist", "teal"],
    ["Emerald Green", "teal"],
    ["Zwart", "black"],
    ["Wit", "white"],
    ["Grijs", "grey"],
    ["Zeegroen", "teal"],
  ]) {
    assert.equal(
      h.resolveCardColor({}, [{ attributes: { vehicle_color_name: rawName } }]),
      expectedColor,
      `Expected ${rawName} -> ${expectedColor}`
    );
  }

  // Anti-AB-HA-001 word-boundary safety, deterministic token order, and fail-open fallbacks
  assert.equal(
    h.resolveCardColor({}, [{ attributes: { vehicle_color_name: "whiten" } }]),
    "grey",
    "Must NOT substring-match 'white' inside 'whiten'"
  );
  assert.equal(
    h.resolveHeroImage({}, [{ attributes: { vehicle_color_name: "whiten" } }]),
    `/lepas_card/lepas-hero-grey.png?v=${expectedVer}`
  );
  assert.equal(
    h.resolveCardColor({}, [{ attributes: { vehicle_color_name: "Silver Black" } }]),
    "grey",
    "Must match first token in text order ('Silver' -> 'grey')"
  );
  assert.equal(
    h.resolveCardColor({}, [{ attributes: { vehicle_color: "magenta", vehicle_color_name: "Unknown Hue", vehicle_color_code: "ZZ99" } }]),
    "grey"
  );
  assert.equal(
    h.resolveCardColor({}, [{ attributes: { vehicle_color_name: "constructor", vehicle_color_code: "toString" } }]),
    "grey"
  );
  for (const badItems of [null, undefined, {}, "sensor.lepas_session_status"]) {
    assert.equal(h.resolveCardColor({}, badItems), "grey");
    assert.equal(h.resolveHeroImage({}, badItems), `/lepas_card/lepas-hero-grey.png?v=${expectedVer}`);
  }

  // 3-pass multi-entity precedence: vehicle_color > vehicle_color_name > vehicle_color_code
  const multiEntityItems = [
    { id: "sensor.lepas_battery", s: makeState("sensor.lepas_battery", "80", { vehicle_color_name: "Silver" }) },
    { id: "sensor.lepas_session_status", s: makeState("sensor.lepas_session_status", "idle", { vehicle_color: "teal" }) },
  ];
  assert.equal(h.resolveCardColor({}, multiEntityItems), "teal");
  assert.equal(h.resolveHeroImage({}, multiEntityItems), `/lepas_card/lepas-hero-teal.png?v=${expectedVer}`);

  const nameBeatsCodeItems = [
    { id: "sensor.lepas_battery", s: makeState("sensor.lepas_battery", "80", { vehicle_color_code: "KME8" }) },
    { id: "sensor.lepas_session_status", s: makeState("sensor.lepas_session_status", "idle", { vehicle_color_name: "Pearl White" }) },
  ];
  assert.equal(h.resolveCardColor({ color: "auto" }, nameBeatsCodeItems), "white");

  // Manual override beats detected attribute, and image overrides beat color
  assert.equal(h.resolveCardColor({ color: "teal" }, itemsWithBlackAttr), "teal");
  assert.equal(h.resolveHeroImage({ color: "teal" }, itemsWithBlackAttr), `/lepas_card/lepas-hero-teal.png?v=${expectedVer}`);
  assert.equal(h.resolveCardColor({ color: "invalid-color" }, itemsWithBlackAttr), "grey");
  assert.equal(
    h.resolveHeroImage(
      { color: "auto" },
      [{ id: "sensor.lepas_session_status", s: makeState("sensor.lepas_session_status", "idle", { vehicle_color: "black", vehicle_image: "/local/custom.png" }) }]
    ),
    "/local/custom.png"
  );
});

test("URL sanitization rejects dangerous schemes and accepts safe image URLs", () => {
  const h = LepasCard._helpers;
  const card = createCard({});

  const rejected = [
    "javascript:alert(1)",
    "JAVASCRIPT:alert(1)",
    "//evil.example/x.png",
    "data:image/svg+xml;base64,PHN2Zz4=",
    "data:text/html;base64,PHNjcmlwdD4=",
  ];
  for (const bad of rejected) {
    assert.equal(h.sanitizeUrl(bad), "", `Should reject ${bad}`);
    assert.equal(card._imgUrl(bad), "", `_imgUrl should reject ${bad}`);
  }

  const accepted = [
    "https://example.com/car.png?v=1",
    "http://homeassistant.local:8123/local/car.jpg",
    "/lepas_card/x.png",
    "data:image/png;base64,AAA",
  ];
  for (const ok of accepted) {
    assert.equal(h.sanitizeUrl(ok), ok, `Should accept ${ok}`);
    assert.equal(card._imgUrl(ok), ok, `_imgUrl should accept ${ok}`);
  }
});

test("LepasCardEditor renders controls and preserves extra YAML keys on config-changed", () => {
  const editor = LepasCard.getConfigElement();
  editor.hass = makeFullHass({}, "en");
  editor.setConfig({
    type: "custom:lepas-card",
    color: "grey",
    layout: "auto",
    default_tab: "overview",
    title: "My SUV",
    image: "/local/my.png",
    show_all: false,
    entities: ["sensor.custom_extra"],
    prefix: "mycar_",
    integration: "lepas",
  });

  const events = [];
  editor.addEventListener("config-changed", (ev) => events.push(ev.detail.config));

  assert.ok(editor.shadowRoot, "Editor must use Shadow DOM");
  const tealSwatch = editor.shadowRoot.querySelector('[data-color="teal"]');
  assert.ok(tealSwatch, "Color swatch for teal missing");
  tealSwatch.click();

  assert.equal(events.length, 1);
  assert.equal(events[0].color, "teal");
  assert.deepEqual(events[0].entities, ["sensor.custom_extra"]);
  assert.equal(events[0].prefix, "mycar_");
  assert.equal(events[0].integration, "lepas");

  const layoutSelect = editor.shadowRoot.querySelector('[data-field="layout"]');
  assert.ok(layoutSelect, "Layout select missing");
  layoutSelect.value = "cockpit";
  layoutSelect.dispatchEvent(new Event("change", { bubbles: true }));
  assert.equal(events[1].layout, "cockpit");

  const tabSelect = editor.shadowRoot.querySelector('[data-field="default_tab"]');
  assert.ok(tabSelect, "Default tab select missing");
  tabSelect.value = "charging";
  tabSelect.dispatchEvent(new Event("change", { bubbles: true }));
  assert.equal(events[2].default_tab, "charging");

  const showAll = editor.shadowRoot.querySelector('[data-field="show_all"]');
  assert.ok(showAll, "show_all checkbox missing");
  showAll.checked = true;
  showAll.dispatchEvent(new Event("change", { bubbles: true }));
  assert.equal(events[3].show_all, true);
  assert.equal(events[3].prefix, "mycar_");
});

test("LepasCardEditor supports Auto swatch selection, sync, and deleting color key", () => {
  for (const lang of ["it", "en", "nl"]) {
    const editor = LepasCard.getConfigElement();
    editor.hass = makeFullHass({}, lang);
    editor.setConfig({ type: "custom:lepas-card", prefix: "mycar_" });

    const swatches = Array.from(editor.shadowRoot.querySelectorAll("[data-color]"));
    assert.equal(swatches.length, 6, "Editor must render Auto + 5 paint swatches");
    assert.equal(swatches[0].getAttribute("data-color"), "auto");
    assert.equal(swatches[0].textContent.trim(), "Auto");
  }

  const editor = LepasCard.getConfigElement();
  editor.hass = makeFullHass({}, "en");
  const events = [];
  editor.addEventListener("config-changed", (ev) => events.push(ev.detail.config));

  for (const autoCfg of [
    { type: "custom:lepas-card" },
    { type: "custom:lepas-card", color: "" },
    { type: "custom:lepas-card", color: "auto" },
    { type: "custom:lepas-card", color: " AUTO " },
  ]) {
    editor.setConfig(autoCfg);
    editor._syncValues();
    const autoBtn = editor.shadowRoot.querySelector('[data-color="auto"]');
    const greyBtn = editor.shadowRoot.querySelector('[data-color="grey"]');
    assert.equal(autoBtn.classList.contains("is-selected"), true, `Auto swatch must be selected for ${JSON.stringify(autoCfg)}`);
    assert.equal(greyBtn.classList.contains("is-selected"), false, `Grey swatch must NOT be selected for ${JSON.stringify(autoCfg)}`);
  }

  editor.setConfig({ type: "custom:lepas-card", color: "invalid-color", prefix: "mycar_" });
  editor._syncValues();
  assert.equal(editor.shadowRoot.querySelector('[data-color="grey"]').classList.contains("is-selected"), true);
  assert.equal(editor.shadowRoot.querySelector('[data-color="auto"]').classList.contains("is-selected"), false);

  editor.shadowRoot.querySelector('[data-color="teal"]').click();
  assert.equal(events.length, 1);
  assert.equal(events[0].color, "teal");

  editor.shadowRoot.querySelector('[data-color="auto"]').click();
  assert.equal(events.length, 2);
  assert.equal(Object.prototype.hasOwnProperty.call(events[1], "color"), false, "Clicking Auto must delete color key from detail.config");
  assert.equal(events[1].prefix, "mycar_");
  assert.equal(editor.shadowRoot.querySelector('[data-color="auto"]').classList.contains("is-selected"), true);
  assert.equal(editor.shadowRoot.querySelector('[data-color="grey"]').classList.contains("is-selected"), false);
});

test("Layout modes and default_tab switching", () => {
  const hass = makeFullHass({}, "it");
  const compact = createCard({ layout: "compact", default_tab: "climate" }, hass);
  const haCard = compact.shadowRoot.querySelector("ha-card");
  assert.equal(haCard.getAttribute("data-layout"), "compact");
  assert.equal(compact.shadowRoot.querySelector('[data-tab="climate"]').classList.contains("is-active"), true);
  assert.equal(compact.shadowRoot.querySelector('[data-panel="climate"]').classList.contains("is-active"), true);

  const cockpit = createCard({ layout: "cockpit" }, hass);
  assert.equal(cockpit.shadowRoot.querySelector("ha-card").getAttribute("data-layout"), "cockpit");

  // Switching tab updates active tab and panel
  compact.shadowRoot.querySelector('[data-tab="security"]').click();
  assert.equal(compact.shadowRoot.querySelector('[data-tab="security"]').classList.contains("is-active"), true);
  assert.equal(compact.shadowRoot.querySelector('[data-panel="security"]').classList.contains("is-active"), true);
});

test("v1.22.0 Native <dialog> modal confirmation for all 10 stateless + 5 sensitive stateful actions", async () => {
  const hass = makeFullHass({
    "button.lepas_remote_start": makeState("button.lepas_remote_start", "unknown"),
    "button.lepas_refresh_full_status": makeState("button.lepas_refresh_full_status", "unknown"),
    "button.lepas_apply_departure_schedule": makeState("button.lepas_apply_departure_schedule", "unknown"),
    "switch.lepas_quick_departure": makeState("switch.lepas_quick_departure", "on"),
    "sensor.lepas_scheduled_departure": makeState("sensor.lepas_scheduled_departure", "Disattivata", {
      attiva: false,
    }),
  }, "en");
  const card = createCard({ default_tab: "security" }, hass);
  const styleText = card.shadowRoot.querySelector("style")?.textContent || "";

  // Obsolete 4s inline confirmation styles must be removed; dialog rules must obey modern-web-guidance
  assert.equal(styleText.includes(".is-confirming"), false, "Obsolete .is-confirming style must be removed");
  assert.equal(styleText.includes(".confirm-bar"), false, "Obsolete .confirm-bar style must be removed");
  assert.ok(styleText.includes("dialog:modal"), "CSS must include dialog:modal");
  assert.ok(styleText.includes("dialog::backdrop"), "CSS must include dialog::backdrop");
  assert.ok(styleText.includes("overscroll-behavior: contain"), "CSS must contain scroll on modal/backdrop");
  assert.ok(styleText.includes("overflow: hidden"), "CSS must set overflow: hidden on dialog::backdrop");
  assert.ok(styleText.includes(".badge.is-coral"), "CSS must include .badge.is-coral");

  const dlg = card.shadowRoot.querySelector('dialog[data-bind="confirmDialog"]');
  assert.ok(dlg, "Native <dialog data-bind='confirmDialog'> must exist inside Shadow DOM");
  assert.equal(dlg.getAttribute("aria-labelledby"), "lp-confirm-title");
  assert.equal(dlg.hasAttribute("role"), false, "Native <dialog> must NOT have role='dialog'");
  assert.equal(dlg.hasAttribute("aria-modal"), false, "Native <dialog> must NOT have aria-modal");
  assert.equal(dlg.querySelector("form"), null, "Dialog must use explicit buttons instead of <form method='dialog'>");
  assert.equal(dlg.open, false, "Dialog must start closed");

  const cancelBtn = dlg.querySelector('button[type="button"][data-dialog-action="cancel"]');
  const confirmBtn = dlg.querySelector('button[type="button"][data-dialog-action="confirm"]');
  const actionTxtEl = dlg.querySelector('[data-bind="confirmDialogAction"]');
  assert.ok(cancelBtn && confirmBtn && actionTxtEl, "Dialog action controls and label must exist");
  assert.equal(cancelBtn.hasAttribute("autofocus"), true, "Safe Cancel button must carry autofocus");

  const modalCases = [
    // 5 sensitive stateful actions (+ quick variants)
    { selector: '[data-action-id="unlock"]', domain: "lock", service: "unlock", entityId: "lock.lepas_lock", label: "Unlock" },
    { selector: '[data-action-id="quick_unlock"]', domain: "lock", service: "unlock", entityId: "lock.lepas_lock", label: "Unlock" },
    { selector: '[data-action-id="trunk_open"]', domain: "cover", service: "open_cover", entityId: "cover.lepas_trunk", label: "Trunk: Open" },
    { selector: '[data-action-id="quick_trunk_open"]', domain: "cover", service: "open_cover", entityId: "cover.lepas_trunk", label: "Trunk: Open" },
    { selector: '[data-action-id="windows_open"]', domain: "cover", service: "open_cover", entityId: "cover.lepas_windows", label: "Windows: Open" },
    { selector: '[data-action-id="sunroof_open"]', domain: "cover", service: "open_cover", entityId: "cover.lepas_sunroof", label: "Sunroof: Open" },
    { selector: '[data-action-id="alarm_toggle"]', domain: "switch", service: "turn_off", entityId: "switch.lepas_alarm", label: "Alarm: OFF" },
    // 10 stateless commands (+ sec_flash_lights alias)
    { selector: '[data-action-id="wake_car"]', domain: "button", service: "press", entityId: "button.lepas_wake_car", label: "Wake car" },
    { selector: '[data-action-id="refresh_location"]', domain: "button", service: "press", entityId: "button.lepas_refresh_location", label: "Refresh pos." },
    { selector: '[data-action-id="refresh_full"]', domain: "button", service: "press", entityId: "button.lepas_refresh_full_status", label: "Full status" },
    { selector: '[data-action-id="locate_gps"]', domain: "button", service: "press", entityId: "button.lepas_locate_car_gps", label: "Locate GPS" },
    { selector: '[data-action-id="flash_lights"]', domain: "button", service: "press", entityId: "button.lepas_find_car_flash_lights", label: "Flash lights" },
    { selector: '[data-action-id="sec_flash_lights"]', domain: "button", service: "press", entityId: "button.lepas_find_car_flash_lights", label: "Flash lights" },
    { selector: '[data-action-id="vent_windows"]', domain: "button", service: "press", entityId: "button.lepas_vent_windows", label: "Vent windows" },
    { selector: '[data-action-id="vent_sunroof"]', domain: "button", service: "press", entityId: "button.lepas_vent_sunroof", label: "Vent sunroof" },
    { selector: '[data-action-id="remote_start"]', domain: "button", service: "press", entityId: "button.lepas_remote_start", label: "Remote start" },
    { selector: '[data-action-id="apply_charging_schedule"]', domain: "button", service: "press", entityId: "button.lepas_apply_charging_schedule", label: "Apply schedule" },
    { selector: '[data-action-id="apply_departure_schedule"]', domain: "button", service: "press", entityId: "button.lepas_apply_departure_schedule", label: "Apply to car" },
  ];

  for (const mc of modalCases) {
    if (mc.selector.includes("sec_flash_lights")) {
      card.disconnectedCallback();
      card.connectedCallback();
    }
    const beforeCalls = hass.calls.length;
    const btn = card.shadowRoot.querySelector(mc.selector);
    assert.ok(btn, `Missing modal-confirmed button ${mc.selector}`);

    // 1st click opens modal without calling service or adding inline confirming state
    btn.click();
    assert.equal(hass.calls.length, beforeCalls, `Clicking ${mc.selector} must NOT callService before modal confirm`);
    assert.equal(dlg.open, true, `Dialog must open on ${mc.selector}`);
    assert.equal(btn.getAttribute("data-confirming"), null, `${mc.selector} must NOT set data-confirming`);
    assert.equal(btn.querySelector(".confirm-bar"), null, `${mc.selector} must NOT render .confirm-bar`);
    assert.equal(actionTxtEl.textContent, mc.label);

    // Cancel button closes dialog without calling service and resets returnValue
    cancelBtn.click();
    assert.equal(dlg.open, false, `Cancel must close dialog for ${mc.selector}`);
    assert.equal(dlg.returnValue, "", "Dialog returnValue must reset to '' on close");
    assert.equal(hass.calls.length, beforeCalls, `Cancel must NOT callService for ${mc.selector}`);

    // Re-open and confirm -> closes dialog, resets returnValue, calls service ONCE
    btn.click();
    assert.equal(dlg.open, true);
    confirmBtn.click();
    await Promise.resolve();
    assert.equal(dlg.open, false);
    assert.equal(dlg.returnValue, "");
    assert.equal(hass.calls.length, beforeCalls + 1, `Confirm must callService once for ${mc.selector}`);
    assert.equal(hass.calls[beforeCalls].domain, mc.domain);
    assert.equal(hass.calls[beforeCalls].service, mc.service);
    assert.equal(hass.calls[beforeCalls].data.entity_id, mc.entityId);
  }

  // Esc ('cancel' event) dismisses dialog without calling service
  const beforeEsc = hass.calls.length;
  card.shadowRoot.querySelector('[data-action-id="unlock"]').click();
  assert.equal(dlg.open, true);
  const cancelEv = new MiniEvent("cancel", { cancelable: true });
  dlg.dispatchEvent(cancelEv);
  assert.equal(cancelEv.defaultPrevented, true);
  assert.equal(dlg.open, false);
  assert.equal(hass.calls.length, beforeEsc);

  // Drag-safe light dismiss: pointerdown inside + pointerup outside stays open; outside + outside closes
  card.shadowRoot.querySelector('[data-action-id="unlock"]').click();
  assert.equal(dlg.open, true);
  dlg.dispatchEvent(new MiniEvent("pointerdown", { clientX: 150, clientY: 150 }));
  dlg.dispatchEvent(new MiniEvent("pointerup", { clientX: 10, clientY: 10 }));
  assert.equal(dlg.open, true, "Selection drag ending outside dialog must NOT dismiss");

  dlg.dispatchEvent(new MiniEvent("pointerdown", { clientX: 10, clientY: 10 }));
  dlg.dispatchEvent(new MiniEvent("pointerup", { clientX: 150, clientY: 150 }));
  assert.equal(dlg.open, true, "Pointer press outside releasing inside must NOT dismiss");

  dlg.dispatchEvent(new MiniEvent("pointerdown", { clientX: 10, clientY: 10 }));
  dlg.dispatchEvent(new MiniEvent("pointerup", { clientX: 10, clientY: 10 }));
  assert.equal(dlg.open, false, "Backdrop click outside dialog rect must dismiss");
  assert.equal(hass.calls.length, beforeEsc);

  // Older Android WebView fallback (no showModal / no close)
  const fallbackCard = createCard({ default_tab: "security" }, makeFullHass({}, "it"));
  const fbDlg = fallbackCard.shadowRoot.querySelector('dialog[data-bind="confirmDialog"]');
  fbDlg.showModal = undefined;
  fbDlg.close = undefined;
  fallbackCard.shadowRoot.querySelector('[data-action-id="unlock"]').click();
  assert.equal(fbDlg.hasAttribute("open"), true, "Fallback must set open attribute when showModal is missing");
  assert.equal(fbDlg.open, true);
  fbDlg.querySelector('[data-dialog-action="confirm"]').click();
  await Promise.resolve();
  assert.equal(fbDlg.hasAttribute("open"), false, "Fallback confirm must remove open attribute");
  assert.equal(fallbackCard._hass.calls.length, 1);
  assert.equal(fallbackCard._hass.calls[0].service, "unlock");
});

test("Direct 1-tap actions call hass.callService immediately (non-destructive stateful controls)", async () => {
  const hass = makeFullHass({
    "lock.lepas_lock": makeState("lock.lepas_lock", "unlocked"),
    "cover.lepas_trunk": makeState("cover.lepas_trunk", "open"),
  }, "en");
  const card = createCard({}, hass);
  const dlg = card.shadowRoot.querySelector('dialog[data-bind="confirmDialog"]');

  // Lock (when unlocked)
  card.shadowRoot.querySelector('[data-action-id="lock_now"]').click();
  // Climate toggle
  card.shadowRoot.querySelector('[data-action-id="climate_toggle"]').click();
  // Climate temp +
  card.shadowRoot.querySelector('[data-action-id="temp_up"]').click();
  // Seat toggle
  card.shadowRoot.querySelector('[data-action-id="seat_driver_heat"]').click();
  // Quick departure toggle
  card.shadowRoot.querySelector('[data-action-id="quick_departure_toggle"]').click();
  // Number set_value (climate duration 20 or 30)
  card.shadowRoot.querySelector('[data-action-id="climate_duration"][data-value="30"]').click();
  // Immediate time set_value (non-draft departure time)
  const quickDepInput = card.shadowRoot.querySelector('[data-entity-input="time.lepas_quick_departure_time"]');
  quickDepInput.value = "08:15";
  quickDepInput.dispatchEvent(new Event("change", { bubbles: true }));
  // Draft charging controls stay local (0 service calls until apply_charging_schedule confirm)
  const startInput = card.shadowRoot.querySelector('[data-entity-input="time.lepas_charge_start_time"]');
  startInput.value = "01:30";
  startInput.dispatchEvent(new Event("change", { bubbles: true }));
  const daySatChip = card.shadowRoot.querySelector('[data-charge-day="6"]');
  assert.ok(daySatChip, "Saturday charge-day chip missing");
  daySatChip.click();

  await Promise.resolve();
  assert.equal(dlg.open, false, "Non-destructive 1-tap actions must NEVER open confirm modal");

  const sigs = hass.calls.map((c) => `${c.domain}.${c.service}:${c.data.entity_id || ""}`);
  assert.ok(sigs.includes("lock.lock:lock.lepas_lock"));
  assert.ok(sigs.includes("climate.set_hvac_mode:climate.lepas_climate"));
  assert.ok(sigs.includes("climate.set_temperature:climate.lepas_climate"));
  assert.ok(sigs.includes("switch.turn_on:switch.lepas_driver_seat_heating"));
  assert.ok(sigs.includes("switch.turn_on:switch.lepas_quick_departure"));
  assert.ok(sigs.includes("number.set_value:number.lepas_climate_duration"));
  assert.ok(sigs.includes("time.set_value:time.lepas_quick_departure_time"));
  assert.equal(sigs.includes("time.set_value:time.lepas_charge_start_time"), false);
  assert.equal(hass.calls.some((c) => c.domain === "lepas" && c.service === "set_charging_schedule"), false);
  assert.equal(card._chargeDraftDirty, true);
  assert.equal(card._chargeDraft.startTime, "01:30");
  assert.equal(card._chargeDraft.days.join(","), "1,2,3,4,5,6");
});

test("State, focus preservation on set hass(), and rejected callService error banner", async () => {
  let shouldReject = false;
  const hass = makeFullHass({}, "en");
  hass.callService = (domain, service, data) => {
    hass.calls.push({ domain, service, data });
    if (shouldReject) return Promise.reject(new Error("Vehicle timeout"));
    return Promise.resolve();
  };

  const card = createCard({ layout: "compact", default_tab: "overview" }, hass);
  // Switch to charging tab and expand Friday
  card.shadowRoot.querySelector('[data-tab="charging"]').click();
  card.shadowRoot.querySelector('[data-day-chip="fri"]').click();

  // Open unlock modal
  card.shadowRoot.querySelector('[data-action-id="unlock"]').click();
  const dlg = card.shadowRoot.querySelector('dialog[data-bind="confirmDialog"]');
  assert.equal(dlg.open, true);
  assert.equal(card.shadowRoot.querySelector('[data-action-id="unlock"]').getAttribute("data-confirming"), null);

  // Focus time input
  const timeInput = card.shadowRoot.querySelector('[data-entity-input="time.lepas_charge_start_time"]');
  timeInput.focus();
  timeInput.value = "04:15";

  // Trigger unrelated hass update
  const nextHass = makeFullHass({
    "sensor.lepas_battery": makeState("sensor.lepas_battery", "79", { unit_of_measurement: "%", device_class: "battery" }),
  }, "en");
  nextHass.callService = hass.callService;
  card.hass = nextHass;

  // Preserved activeTab, expandedDay, open modal, focus, and in-progress input value
  assert.equal(card.shadowRoot.querySelector('[data-tab="charging"]').classList.contains("is-active"), true);
  assert.ok(card.shadowRoot.querySelector('[data-day-editor="fri"]'), "Expanded Friday must survive set hass()");
  assert.equal(card.shadowRoot.querySelector('dialog[data-bind="confirmDialog"]').open, true);
  assert.equal(card.shadowRoot.activeElement, timeInput);
  assert.equal(timeInput.value, "04:15");

  // Dismiss modal before proceeding
  card.shadowRoot.querySelector('[data-dialog-action="cancel"]').click();
  assert.equal(dlg.open, false);

  // Toggle Friday departure switch and time inside expanded day editor
  card.shadowRoot.querySelector('[data-action-id="day_toggle_fri"]').click();
  const friTime = card.shadowRoot.querySelector('[data-entity-input="time.lepas_departure_fri_time"]');
  friTime.value = "08:45";
  friTime.dispatchEvent(new Event("change", { bubbles: true }));
  await Promise.resolve();
  assert.ok(hass.calls.some((c) => c.domain === "switch" && c.service === "turn_off" && c.data.entity_id === "switch.lepas_departure_fri_enabled"));
  assert.ok(hass.calls.some((c) => c.domain === "time" && c.service === "set_value" && c.data.entity_id === "time.lepas_departure_fri_time" && c.data.time === "08:45:00"));

  // Rejected service call clears pending and shows inline non-blocking error banner + coral cmdResultBadge
  shouldReject = true;
  card.shadowRoot.querySelector('[data-action-id="apply_charging_schedule"]').click();
  assert.equal(dlg.open, true);
  card.shadowRoot.querySelector('[data-dialog-action="confirm"]').click();
  await Promise.resolve();
  await Promise.resolve();

  const errBanner = card.shadowRoot.querySelector('[role="alert"].error-banner');
  assert.ok(errBanner, "Error banner must render on rejected callService");
  assert.ok(errBanner.textContent.includes("Vehicle timeout"));
  const cmdBadge = card.shadowRoot.querySelector('[data-bind="cmdResultBadge"]');
  assert.equal(cmdBadge.classList.contains("hidden"), false);
  assert.equal(cmdBadge.classList.contains("is-coral"), true);
  assert.equal(cmdBadge.classList.contains("is-emerald"), false);
  assert.ok(cmdBadge.textContent.startsWith("Command failed · "));
  assert.ok(cmdBadge.textContent.endsWith("✕"));

  // Cleanup dialog/pending state on disconnect
  card.shadowRoot.querySelector('[data-action-id="unlock"]').click();
  assert.equal(dlg.open, true);
  card.disconnectedCallback();
  assert.equal(dlg.open, false, "disconnectedCallback must close open dialog");
});

test("Entity mapping: SVG blueprint, TPMS, SoC ring + progress, 4+1 seats, charging timeline, departure strip, graceful omission", () => {
  const hass = makeFullHass({
    "binary_sensor.lepas_front_left_door": makeState("binary_sensor.lepas_front_left_door", "on"),
    "binary_sensor.lepas_tailgate_moving": makeState("binary_sensor.lepas_tailgate_moving", "on"),
    "binary_sensor.lepas_sunroof_blind": makeState("binary_sensor.lepas_sunroof_blind", "on"),
    "cover.lepas_sunroof": makeState("cover.lepas_sunroof", "open"),
    "cover.lepas_windows": makeState("cover.lepas_windows", "open"),
    "cover.lepas_trunk": makeState("cover.lepas_trunk", "open"),
    "binary_sensor.lepas_tire_warning_rear_right": makeState("binary_sensor.lepas_tire_warning_rear_right", "on"),
  }, "it");
  const card = createCard({}, hass);

  // SVG blueprint state classes
  assert.ok(card.shadowRoot.querySelector('[data-bp-part="front_left_door"].is-open'));
  assert.ok(card.shadowRoot.querySelector('[data-bp-part="sunroof"].is-open'));
  assert.ok(card.shadowRoot.querySelector('[data-bp-part="windows"].is-open'));
  assert.ok(card.shadowRoot.querySelector('[data-bp-part="trunk"].is-open'));
  assert.ok(card.shadowRoot.querySelector('[data-bp-part="tailgate_moving"].is-moving'));
  assert.ok(card.shadowRoot.querySelector('[data-bp-part="sunroof_blind"].is-open'));

  // 4 corner TPMS + rear right warning
  const rrTpms = card.shadowRoot.querySelector('[data-tpms="rear_right"]');
  assert.ok(rrTpms.classList.contains("is-alert"));
  assert.ok(rrTpms.textContent.includes("2.49"));

  // SoC ring + accessible <progress>
  const prog = card.shadowRoot.querySelector('progress[max="100"]');
  assert.ok(prog);
  assert.equal(prog.getAttribute("value"), "78");
  const ring = card.shadowRoot.querySelector('[data-soc-ring]');
  assert.ok(ring);
  assert.ok(ring.getAttribute("stroke-dashoffset"));

  // 4+1 seats: rear center is read-only (no button/action)
  assert.ok(card.shadowRoot.querySelector('[data-seat-readonly="rear_center"]'));
  assert.equal(card.shadowRoot.querySelector('[data-action-id="seat_rear_center_heat"]'), null);

  // Scheduled charging timeline (crosses midnight -> 2 bars)
  const timelineSegs = card.shadowRoot.querySelectorAll('[data-timeline-seg]');
  assert.equal(timelineSegs.length, 2);

  // 7-day departure strip (Italian L M M G V S D)
  const dayChips = card.shadowRoot.querySelectorAll('[data-day-chip]');
  assert.equal(dayChips.length, 7);
  assert.equal(dayChips[0].textContent.trim().slice(0, 1), "L");
  assert.equal(dayChips[6].textContent.trim().slice(0, 1), "D");

  // Graceful omission when optional entities missing
  const sparseHass = makeFullHass({
    "sensor.lepas_rear_center_seat_heating": null,
    "sensor.lepas_rear_center_seat_ventilation": null,
    "button.lepas_vent_sunroof": null,
    "button.lepas_remote_start": null,
    "switch.lepas_windshield_defrost": null,
  }, "nl");
  const sparseCard = createCard({}, sparseHass);
  assert.equal(sparseCard.shadowRoot.querySelector('[data-action-id="remote_start"]'), null);
  assert.equal(sparseCard.shadowRoot.querySelector('[data-action-id="vent_sunroof"]'), null);
  assert.equal(sparseCard.shadowRoot.querySelector('[data-seat-readonly="rear_center"]'), null);
  // Dutch weekday strip (M D W D V Z Z)
  const nlChips = sparseCard.shadowRoot.querySelectorAll('[data-day-chip]');
  assert.equal(nlChips[2].textContent.trim().slice(0, 1), "W");
  assert.equal(nlChips[6].textContent.trim().slice(0, 1), "Z");
});

test("OEM top-down SVG: proportions, dynamic car color, TPMS wheels, and sunroof open vs tilt", () => {
  const openHass = makeFullHass({
    "cover.lepas_sunroof": makeState("cover.lepas_sunroof", "open"),
    "sensor.lepas_sunroof_movement_state": makeState("sensor.lepas_sunroof_movement_state", "open"),
    "binary_sensor.lepas_tire_warning_rear_right": makeState("binary_sensor.lepas_tire_warning_rear_right", "on"),
  }, "it");
  const openCard = createCard({ color: "teal" }, openHass);

  const stage = openCard.shadowRoot.querySelector(".bp-stage");
  assert.ok(stage);
  assert.equal(stage.getAttribute("data-car-color"), "teal");

  const svg = openCard.shadowRoot.querySelector(".bp-svg");
  assert.ok(svg);
  assert.equal(svg.getAttribute("viewBox"), "0 0 200 340");
  assert.equal(svg.getAttribute("role"), "img");
  assert.ok((svg.getAttribute("aria-label") || "").length > 5);

  // Headlights render after .bp-body so lenses are never occluded by opaque body paint
  const paintOrderEls = Array.from(svg.querySelectorAll('.bp-body, [data-bp-part="headlights"]'));
  assert.equal(paintOrderEls.length, 2);
  assert.ok(paintOrderEls[0].classList.contains("bp-body"));
  assert.equal(paintOrderEls[1].getAttribute("data-bp-part"), "headlights");

  // 4 corner wheels mirror TPMS alert state
  const wheels = openCard.shadowRoot.querySelectorAll("[data-bp-wheel]");
  assert.equal(wheels.length, 4);
  assert.ok(openCard.shadowRoot.querySelector('[data-bp-wheel="rear_right"].is-alert'));
  assert.equal(openCard.shadowRoot.querySelector('[data-bp-wheel="front_left"].is-alert'), null);

  // Sunroof full open has .is-open without .is-tilted
  const openSunroof = openCard.shadowRoot.querySelector('[data-bp-part="sunroof"]');
  assert.ok(openSunroof.classList.contains("is-open"));
  assert.equal(openSunroof.classList.contains("is-tilted"), false);

  // Sunroof tilt (ventilation) activates .is-tilted + .is-open + unlocked lock badge
  const tiltHass = makeFullHass({
    "cover.lepas_sunroof": makeState("cover.lepas_sunroof", "closed"),
    "sensor.lepas_sunroof_movement_state": makeState("sensor.lepas_sunroof_movement_state", "tilt"),
    "lock.lepas_lock": makeState("lock.lepas_lock", "unlocked"),
  }, "en");
  const tiltCard = createCard({ color: "invalid-color" }, tiltHass);
  assert.equal(tiltCard.shadowRoot.querySelector(".bp-stage").getAttribute("data-car-color"), "grey");
  assert.ok(tiltCard.shadowRoot.querySelector("[data-bp-lock].is-unlocked"));
  const tiltSunroof = tiltCard.shadowRoot.querySelector('[data-bp-part="sunroof"]');
  assert.ok(tiltSunroof.classList.contains("is-open"));
  assert.ok(tiltSunroof.classList.contains("is-window-open"));
  assert.ok(tiltSunroof.classList.contains("is-tilted"));

  // Closed sunroof baseline + live hass re-binding on the same card instances
  const closedHass = makeFullHass({
    "cover.lepas_sunroof": makeState("cover.lepas_sunroof", "closed"),
    "sensor.lepas_sunroof_movement_state": makeState("sensor.lepas_sunroof_movement_state", "closed"),
    "binary_sensor.lepas_tire_warning_rear_right": makeState("binary_sensor.lepas_tire_warning_rear_right", "off"),
  }, "it");
  tiltCard.hass = closedHass;
  const reboundSunroof = tiltCard.shadowRoot.querySelector('[data-bp-part="sunroof"]');
  assert.equal(reboundSunroof.classList.contains("is-open"), false);
  assert.equal(reboundSunroof.classList.contains("is-window-open"), false);
  assert.equal(reboundSunroof.classList.contains("is-tilted"), false);

  openCard.hass = closedHass;
  assert.equal(openCard.shadowRoot.querySelector('[data-bp-wheel="rear_right"].is-alert'), null);

  // All 5 VALID_COLORS propagate to .bp-stage[data-car-color]
  for (const col of ["grey", "teal", "violet", "black", "white"]) {
    const colCard = createCard({ color: col }, closedHass);
    assert.equal(colCard.shadowRoot.querySelector(".bp-stage").getAttribute("data-car-color"), col);
  }
});

test("Rendered card auto-detects vehicle_color for heroImg and .bp-stage, updates live, and obeys manual override + zero XSS", () => {
  const expectedVer = JSON.parse(
    readFileSync(new URL("../custom_components/lepas/manifest.json", import.meta.url), "utf8")
  ).version;

  const blackHass = makeFullHass({
    "sensor.lepas_session_status": makeState("sensor.lepas_session_status", "idle", {
      vehicle_color: "black",
      vehicle_color_name: '<img src=x onerror=alert(1)>New Carbon Black',
      vehicle_color_code: 'KME8"<script>alert(1)</script>',
    }),
  }, "it");

  const card = createCard({ show_all: true }, blackHass);
  const heroImg = card.shadowRoot.querySelector('[data-bind="heroImg"]');
  const bpStage = card.shadowRoot.querySelector(".bp-stage");
  assert.equal(heroImg.getAttribute("src"), `/lepas_card/lepas-hero-black.png?v=${expectedVer}`);
  assert.equal(bpStage.getAttribute("data-car-color"), "black");

  const html = card.shadowRoot.innerHTML;
  assert.ok(!html.includes("onerror=alert"), "Raw vehicle_color_name must NEVER be interpolated into DOM");
  assert.ok(!html.includes("<script>"), "Raw vehicle_color_code must NEVER be interpolated into DOM");

  // Live update via card.hass propagates to both heroImg and .bp-stage
  card.hass = makeFullHass({
    "sensor.lepas_session_status": makeState("sensor.lepas_session_status", "idle", {
      vehicle_color: "teal",
    }),
  }, "it");
  assert.equal(
    card.shadowRoot.querySelector('[data-bind="heroImg"]').getAttribute("src"),
    `/lepas_card/lepas-hero-teal.png?v=${expectedVer}`
  );
  assert.equal(card.shadowRoot.querySelector(".bp-stage").getAttribute("data-car-color"), "teal");

  // Live fallback to vehicle_color_name when vehicle_color is absent
  card.hass = makeFullHass({
    "sensor.lepas_session_status": makeState("sensor.lepas_session_status", "idle", {
      vehicle_color_name: "Pearl White",
    }),
  }, "it");
  assert.equal(
    card.shadowRoot.querySelector('[data-bind="heroImg"]').getAttribute("src"),
    `/lepas_card/lepas-hero-white.png?v=${expectedVer}`
  );
  assert.equal(card.shadowRoot.querySelector(".bp-stage").getAttribute("data-car-color"), "white");

  // Manual override config.color: "teal" beats vehicle_color: "black" on both heroImg and .bp-stage
  const overrideCard = createCard({ color: "teal" }, blackHass);
  assert.equal(
    overrideCard.shadowRoot.querySelector('[data-bind="heroImg"]').getAttribute("src"),
    `/lepas_card/lepas-hero-teal.png?v=${expectedVer}`
  );
  assert.equal(overrideCard.shadowRoot.querySelector(".bp-stage").getAttribute("data-car-color"), "teal");
});

test("Security & Privacy: XSS escaping and ZERO VIN or raw GPS coordinates in DOM", () => {
  const hass = makeFullHass({
    "sensor.lepas_battery": makeState("sensor.lepas_battery", "85", {
      friendly_name: '<img src=x onerror=alert(1)>Battery',
      unit_of_measurement: "%",
      device_class: "battery",
      vin: "L1234567890SECRET",
    }),
  }, "en");
  const card = createCard({
    title: '<script>alert("xss")</script>Lepas L8',
    show_all: true,
  }, hass);

  const html = card.shadowRoot.innerHTML;
  assert.equal(card.shadowRoot.querySelector("script"), null, "No injected <script> tag allowed");
  assert.equal(card.shadowRoot.querySelector("img[onerror]"), null, "No injected <img> tag allowed");
  assert.ok(!html.includes("L1234567890ABCDEF"), "VIN from tracker must NEVER appear in DOM");
  assert.ok(!html.includes("L1234567890SECRET"), "VIN from battery must NEVER appear in DOM");
  assert.ok(!html.includes("45.464211"), "Raw latitude must NEVER appear in DOM");
  assert.ok(!html.includes("9.189982"), "Raw longitude must NEVER appear in DOM");
});

test("v1.20.0 Hero 2:1 stage, separate .hero-meta with data-device, and heroStateBadge DOM stability", () => {
  const hass = makeFullHass({}, "it");
  const card = createCard({ title: "Lepas L8" }, hass);
  const styleText = card.shadowRoot.querySelector("style")?.textContent || "";

  const heroStage = card.shadowRoot.querySelector(".hero-stage");
  const heroMeta = card.shadowRoot.querySelector(".hero-meta");
  assert.ok(heroStage, ".hero-stage must exist");
  assert.ok(heroMeta, ".hero-meta must exist");
  assert.ok(styleText.includes("aspect-ratio: 2 / 1"), "Hero stage CSS must declare aspect-ratio: 2 / 1");
  assert.ok(styleText.includes("object-fit: contain"), "Hero image CSS must declare object-fit: contain");

  const heroTitle = heroMeta.querySelector('[data-bind="heroTitle"]');
  const heroSub = heroMeta.querySelector('[data-bind="heroSub"]');
  assert.ok(heroTitle, "heroTitle must reside inside .hero-meta");
  assert.ok(heroSub, "heroSub must reside inside .hero-meta");
  assert.equal(heroStage.querySelector('[data-bind="heroTitle"]'), null, "heroTitle must NOT overlay .hero-stage");
  assert.equal(heroMeta.getAttribute("data-device"), "dev_lepas_1", ".hero-meta must keep data-device");

  const badge = heroMeta.querySelector('[data-bind="heroStateBadge"]');
  assert.ok(badge, "[data-bind='heroStateBadge'] must always exist in DOM");
  assert.equal(badge.classList.contains("hidden"), false, "Active charging shows heroStateBadge");

  // Switching charging & climate off hides badge via .hidden without rebuilding .hero-stage
  const nextHass = makeFullHass({
    "switch.lepas_charging": makeState("switch.lepas_charging", "off"),
    "sensor.lepas_charging_status": makeState("sensor.lepas_charging_status", "Idle"),
    "climate.lepas_climate": makeState("climate.lepas_climate", "off", { temperature: 21 }),
  }, "it");
  card.hass = nextHass;
  assert.equal(card.shadowRoot.querySelector(".hero-stage"), heroStage, "DOM skeleton must NOT rebuild on state change");
  assert.equal(card.shadowRoot.querySelector('[data-bind="heroStateBadge"]').classList.contains("hidden"), true);
});

test("v1.20.0 SVG icons on tabs & 4 panels, aria-selected sync, and zero stark white active fills", () => {
  const hass = makeFullHass({}, "it");
  const card = createCard({ layout: "compact", default_tab: "overview" }, hass);
  const styleText = card.shadowRoot.querySelector("style")?.textContent || "";

  assert.ok(!styleText.includes(".tab-btn.is-active { background: var(--lp-text)"), "Tab active must NOT use stark white var(--lp-text) background");
  assert.ok(!styleText.includes(".day-chip.is-expanded { background: var(--lp-text)"), "Expanded day chip must NOT use stark white var(--lp-text) background");
  assert.ok(!/background:\s*var\(--lp-text\)/.test(styleText), "No element may use background: var(--lp-text)");

  const tabBtns = card.shadowRoot.querySelectorAll("[data-tab]");
  assert.equal(tabBtns.length, 4);
  for (const tb of tabBtns) {
    assert.ok(tb.querySelector("svg"), `Tab ${tb.getAttribute("data-tab")} must contain inline <svg>`);
    const expectedSelected = tb.getAttribute("data-tab") === "overview" ? "true" : "false";
    assert.equal(tb.getAttribute("aria-selected"), expectedSelected);
  }

  for (const panelName of ["overview", "climate", "charging", "security"]) {
    const panel = card.shadowRoot.querySelector(`[data-panel="${panelName}"]`);
    assert.ok(panel, `Panel ${panelName} missing`);
    assert.ok(panel.querySelector("svg"), `Panel ${panelName} must render inline SVG icons`);
  }

  // Tab switch updates aria-selected
  card.shadowRoot.querySelector('[data-tab="charging"]').click();
  assert.equal(card.shadowRoot.querySelector('[data-tab="overview"]').getAttribute("aria-selected"), "false");
  assert.equal(card.shadowRoot.querySelector('[data-tab="charging"]').getAttribute("aria-selected"), "true");

  // Dynamic button preserves icon & exact textContent across _applyBindings and opens modal without mutating button label
  const unlockBtn = card.shadowRoot.querySelector('[data-action-id="unlock"]');
  assert.ok(unlockBtn.querySelector("svg"), "Dynamic unlock button must keep SVG icon after _applyBindings");
  assert.equal(unlockBtn.textContent, "Sblocca");
  unlockBtn.click();
  assert.ok(unlockBtn.querySelector("svg"), "Dynamic unlock button must keep SVG icon when modal opens");
  assert.equal(unlockBtn.textContent, "Sblocca");
  assert.equal(unlockBtn.getAttribute("data-confirming"), null);
  assert.equal(card.shadowRoot.querySelector('dialog[data-bind="confirmDialog"]').open, true);
  assert.equal(card.shadowRoot.querySelector('[data-bind="confirmDialogAction"]').textContent, "Sblocca");
  card.shadowRoot.querySelector('[data-dialog-action="cancel"]').click();
  card.disconnectedCallback();
});

test("v1.20.0 formatMetric strips .00 on odometer km even with hass.formatEntityState while preserving bar/kWh decimals", () => {
  const h = LepasCard._helpers;
  assert.equal(typeof h.formatMetric, "function");

  assert.equal(h.formatMetric(makeState("sensor.lepas_odometer", "551.0", { unit_of_measurement: "km" }), "it"), "551 km");
  assert.equal(h.formatMetric(makeState("sensor.lepas_tire_pressure_front_left", "2.55", { unit_of_measurement: "bar" }), "it"), "2.55 bar");
  assert.equal(h.formatMetric(makeState("sensor.lepas_home_charging_energy", "34.94", { unit_of_measurement: "kWh" }), "it"), "34.94 kWh");

  const hass = makeFullHass({
    "sensor.lepas_odometer": makeState("sensor.lepas_odometer", "551.0", { unit_of_measurement: "km" }),
    "sensor.lepas_tire_pressure_front_left": makeState("sensor.lepas_tire_pressure_front_left", "2.55", { unit_of_measurement: "bar" }),
    "sensor.lepas_home_charging_energy": makeState("sensor.lepas_home_charging_energy", "34.94", { unit_of_measurement: "kWh" }),
    "sensor.lepas_away_charging_energy": makeState("sensor.lepas_away_charging_energy", "0.53", { unit_of_measurement: "kWh" }),
  }, "it");
  hass.formatEntityState = (stateObj) => {
    if (stateObj && stateObj.entity_id === "sensor.lepas_odometer") return "551,00 km";
    return `${stateObj.state} ${stateObj.attributes?.unit_of_measurement || ""}`.trim();
  };

  const card = createCard({}, hass);
  const odoVal = card.shadowRoot.querySelector('[data-bind="mOdoVal"]');
  assert.equal(odoVal.textContent, "551 km");
  assert.ok(card.shadowRoot.querySelector('[data-bind="heroSub"]').textContent.includes("551 km"));
  assert.ok(card.shadowRoot.querySelector('[data-tpms="front_left"]').textContent.includes("2.55 bar"));
  assert.equal(card.shadowRoot.querySelector('[data-bind="homeEnergyBadge"]'), null);
  assert.equal(card.shadowRoot.querySelector('[data-bind="awayEnergyBadge"]'), null);
});

test("v1.20.0 Scheduled Charging L-D chips, single-day guard, draft badge, confirm apply + error preserve, and manual vs departure mode", async () => {
  const h = LepasCard._helpers;
  assert.deepEqual(h.computeToggleDays([3], 3), [3], "computeToggleDays single-day guard must keep [3]");
  assert.equal(h.presetForDays([6, 7]), "weekend");
  assert.deepEqual(h.presetDaysForKey("weekdays"), [1, 2, 3, 4, 5]);

  let rejectError = null;
  const hass = makeFullHass({
    "switch.lepas_sync_charge_to_departure": makeState("switch.lepas_sync_charge_to_departure", "off"),
    "sensor.lepas_next_departure": makeState("sensor.lepas_next_departure", "Domani mer 07:30", {
      planned_charge_start: "01:00",
    }),
  }, "it");
  hass.callService = (domain, service, data) => {
    hass.calls.push({ domain, service, data });
    if (rejectError && domain === "lepas" && service === "set_charging_schedule") {
      return Promise.reject(rejectError);
    }
    return Promise.resolve();
  };

  const card = createCard({ layout: "compact", default_tab: "charging" }, hass);
  const dayChips = card.shadowRoot.querySelectorAll("[data-charge-day]");
  assert.equal(dayChips.length, 7);
  for (let d = 1; d <= 5; d += 1) {
    assert.equal(card.shadowRoot.querySelector(`[data-charge-day="${d}"]`).classList.contains("is-active"), true);
  }
  assert.equal(card.shadowRoot.querySelector('[data-charge-day="6"]').classList.contains("is-active"), false);
  assert.equal(card.shadowRoot.querySelector('[data-charge-day="7"]').classList.contains("is-active"), false);

  const heroStageBefore = card.shadowRoot.querySelector(".hero-stage");
  const syncBadge = card.shadowRoot.querySelector('[data-bind="schedSyncBadge"]');

  // Tap day 6 -> draft update only (0 callService), badge becomes amber "Da applicare", no DOM rebuild or tab reset
  card.shadowRoot.querySelector('[data-charge-day="6"]').click();
  assert.equal(card.shadowRoot.querySelector(".hero-stage"), heroStageBefore);
  assert.equal(card.shadowRoot.querySelector('[data-tab="charging"]').classList.contains("is-active"), true);
  assert.equal(card.shadowRoot.querySelector('[data-charge-day="6"]').classList.contains("is-active"), true);
  assert.equal(hass.calls.length, 0);
  assert.equal(card._chargeDraftDirty, true);
  assert.equal(syncBadge.textContent, "Da applicare");
  assert.equal(syncBadge.classList.contains("is-amber"), true);

  // Reverting day 6 back clears _chargeDraftDirty and restores "Sincronizzato"
  card.shadowRoot.querySelector('[data-charge-day="6"]').click();
  assert.equal(card._chargeDraftDirty, false);
  assert.equal(syncBadge.textContent, "Sincronizzato");
  assert.equal(syncBadge.classList.contains("is-emerald"), true);

  // Preset buttons (.preset-row / [data-charge-preset]) must NOT exist; day 6 + day 7 draft -> all_days on confirm
  assert.equal(card.shadowRoot.querySelectorAll("[data-charge-preset]").length, 0);
  assert.equal(card.shadowRoot.querySelector(".preset-row"), null);
  card.shadowRoot.querySelector('[data-charge-day="6"]').click();
  card.shadowRoot.querySelector('[data-charge-day="7"]').click();
  assert.equal(hass.calls.length, 0);

  card.shadowRoot.querySelector('[data-bind="applySchedBtn"]').click();
  card.shadowRoot.querySelector('[data-dialog-action="confirm"]').click();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(hass.calls[0], {
    domain: "lepas",
    service: "set_charging_schedule",
    data: { start_time: "23:00", duration_hours: 6, days: [1, 2, 3, 4, 5, 6, 7], apply: false },
  });
  assert.deepEqual(hass.calls[1], {
    domain: "button",
    service: "press",
    data: { entity_id: "button.lepas_apply_charging_schedule" },
  });
  assert.equal(card._chargeDraftDirty, false);

  // Error on set_charging_schedule stops before button.press, preserves _chargeDraft, and shows error banner
  const cardErr = createCard({ default_tab: "charging" }, makeFullHass({
    "switch.lepas_sync_charge_to_departure": makeState("switch.lepas_sync_charge_to_departure", "off"),
  }, "it"));
  cardErr._hass.callService = (domain, service, data) => {
    cardErr._hass.calls.push({ domain, service, data });
    if (domain === "lepas") return Promise.reject(new Error("Gateway busy"));
    return Promise.resolve();
  };
  cardErr.shadowRoot.querySelector('[data-charge-day="6"]').click();
  cardErr.shadowRoot.querySelector('[data-bind="applySchedBtn"]').click();
  cardErr.shadowRoot.querySelector('[data-dialog-action="confirm"]').click();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(cardErr._hass.calls.length, 1);
  assert.equal(cardErr.shadowRoot.querySelector('[data-charge-day="6"]').classList.contains("is-active"), true);
  assert.equal(cardErr._chargeDraftDirty, true);
  const errEl = cardErr.shadowRoot.querySelector('[role="alert"].error-banner');
  assert.equal(errEl.classList.contains("hidden"), false);
  assert.ok(errEl.textContent.includes("Gateway busy"));

  // Single-day guard in DOM: tapping the sole active day [3] never empties days
  const singleHass = makeFullHass({
    "switch.lepas_sync_charge_to_departure": makeState("switch.lepas_sync_charge_to_departure", "off"),
    "select.lepas_charge_days": makeState("select.lepas_charge_days", "custom", {
      options: ["all_days", "weekdays", "weekend", "mon_wed_fri", "tue_thu_sat", "custom"],
      days: [3],
    }),
  }, "it");
  const singleCard = createCard({ default_tab: "charging" }, singleHass);
  singleCard.shadowRoot.querySelector('[data-charge-day="3"]').click();
  assert.equal(singleCard.shadowRoot.querySelector('[data-charge-day="3"]').classList.contains("is-active"), true);
  assert.deepEqual(singleCard._chargeDraft.days, [3]);

  // Legacy segmented mode: manual vs departure when charge_window_mode is absent
  const manualBox = card.shadowRoot.querySelector(".manual-charge-box");
  const depBox = card.shadowRoot.querySelector(".departure-charge-box");
  assert.ok(manualBox && depBox);
  assert.equal(manualBox.classList.contains("hidden"), false);
  assert.equal(depBox.classList.contains("hidden"), true);

  const beforeManualCalls = hass.calls.length;
  card.shadowRoot.querySelector('[data-charge-mode="manual"]').click();
  assert.equal(hass.calls.length, beforeManualCalls);

  card.shadowRoot.querySelector('[data-charge-mode="departure"]').click();
  await Promise.resolve();
  assert.deepEqual(hass.calls[beforeManualCalls], {
    domain: "switch",
    service: "turn_on",
    data: { entity_id: "switch.lepas_sync_charge_to_departure" },
  });

  const depHass = makeFullHass({
    "switch.lepas_sync_charge_to_departure": makeState("switch.lepas_sync_charge_to_departure", "on"),
    "sensor.lepas_next_departure": makeState("sensor.lepas_next_departure", "Domani mer 07:30", {
      planned_charge_start: "01:00",
    }),
  }, "it");
  card.hass = depHass;
  assert.equal(card.shadowRoot.querySelector(".manual-charge-box").classList.contains("hidden"), true);
  assert.equal(card.shadowRoot.querySelector(".departure-charge-box").classList.contains("hidden"), false);
  assert.ok(card.shadowRoot.querySelector(".departure-charge-box").textContent.includes("01:00"));

  card.shadowRoot.querySelector('[data-charge-mode="manual"]').click();
  await Promise.resolve();
  assert.deepEqual(depHass.calls[0], {
    domain: "switch",
    service: "turn_off",
    data: { entity_id: "switch.lepas_sync_charge_to_departure" },
  });
});

test("v1.20.0 Translated departure_climate_mode options in it, en, nl", () => {
  const h = LepasCard._helpers;
  assert.equal(h.translateOption("departure_climate_mode", "at_home", "it"), "Solo a casa");
  assert.equal(h.translateOption("departure_climate_mode", "anywhere", "it"), "Ovunque");
  assert.equal(h.translateOption("departure_climate_mode", "off", "it"), "Disattivato");
  assert.equal(h.translateOption("departure_climate_mode", "at_home", "en"), "Home only");
  assert.equal(h.translateOption("departure_climate_mode", "at_home", "nl"), "Alleen thuis");

  for (const [lang, expected] of [
    ["it", ["Solo a casa", "Ovunque", "Disattivato"]],
    ["en", ["Home only", "Anywhere", "Off"]],
    ["nl", ["Alleen thuis", "Overal", "Uitgeschakeld"]],
  ]) {
    const card = createCard({ default_tab: "charging" }, makeFullHass({}, lang));
    const sel = card.shadowRoot.querySelector('[data-entity-input="select.lepas_departure_climate_mode"]');
    assert.ok(sel, `departure_climate_mode select missing for ${lang}`);
    const optionTexts = sel.querySelectorAll("option").map((o) => o.textContent.trim());
    assert.deepEqual(optionTexts, expected);
    assert.equal(optionTexts.includes("at_home"), false);
  }
});

test("v1.20.0 TPMS localized wheel labels and grouped security/closures buttons", () => {
  const cardIt = createCard({ default_tab: "security" }, makeFullHass({}, "it"));
  assert.ok(cardIt.shadowRoot.querySelector('[data-tpms="front_left"]').textContent.includes("ANT SX"));
  assert.ok(cardIt.shadowRoot.querySelector('[data-tpms="front_right"]').textContent.includes("ANT DX"));
  assert.ok(cardIt.shadowRoot.querySelector('[data-tpms="rear_left"]').textContent.includes("POST SX"));
  assert.ok(cardIt.shadowRoot.querySelector('[data-tpms="rear_right"]').textContent.includes("POST DX"));

  const cardEn = createCard({ default_tab: "security" }, makeFullHass({}, "en"));
  assert.ok(cardEn.shadowRoot.querySelector('[data-tpms="front_left"]').textContent.includes("FL"));
  assert.ok(cardEn.shadowRoot.querySelector('[data-tpms="front_right"]').textContent.includes("FR"));
  assert.ok(cardEn.shadowRoot.querySelector('[data-tpms="rear_left"]').textContent.includes("RL"));
  assert.ok(cardEn.shadowRoot.querySelector('[data-tpms="rear_right"]').textContent.includes("RR"));

  const closuresGrp = cardIt.shadowRoot.querySelector('[data-security-group="closures"]');
  const securityGrp = cardIt.shadowRoot.querySelector('[data-security-group="security"]');
  assert.ok(closuresGrp, "Closures group missing");
  assert.ok(securityGrp, "Security group missing");
  assert.ok(closuresGrp.querySelector('[data-action-id="unlock"]'));
  assert.ok(closuresGrp.querySelector('[data-action-id="trunk_open"]'));
  assert.ok(securityGrp.querySelector('[data-action-id="alarm_toggle"]'));
  assert.ok(securityGrp.querySelector('[data-action-id="locate_gps"]'));
});

test("v1.20.1 Time inputs block manual keyboard typing and open picker on click", () => {
  const card = createCard({ default_tab: "charging" }, makeFullHass({}, "it"));
  const timeInputs = card.shadowRoot.querySelectorAll('input[type="time"]');
  assert.ok(timeInputs.length >= 2, "Expected scheduled charge and quick departure time inputs");

  for (const inp of timeInputs) {
    assert.equal(inp.getAttribute("inputmode"), "none", "Time input must disable mobile keyboard via inputmode=none");
    assert.equal(inp.hasAttribute("readonly"), false, "Time input must NOT set readonly so showPicker() stays valid");
  }

  const target = timeInputs[0];
  let pickerCalls = 0;
  target.showPicker = () => {
    pickerCalls += 1;
  };

  // Typing digits or Backspace must be prevented
  for (const key of ["1", "5", "Backspace", "Delete", "a"]) {
    const ev = new Event("keydown", { bubbles: true, cancelable: true });
    ev.key = key;
    target.dispatchEvent(ev);
    assert.equal(ev.defaultPrevented, true, `Key ${key} must be blocked on time input`);
  }

  // beforeinput / paste must also be prevented
  const bi = new Event("beforeinput", { bubbles: true, cancelable: true });
  target.dispatchEvent(bi);
  assert.equal(bi.defaultPrevented, true);
  const pasteEv = new Event("paste", { bubbles: true, cancelable: true });
  target.dispatchEvent(pasteEv);
  assert.equal(pasteEv.defaultPrevented, true);

  // Navigation keys Tab / Escape stay allowed
  for (const allowed of ["Tab", "Escape"]) {
    const ev = new Event("keydown", { bubbles: true, cancelable: true });
    ev.key = allowed;
    target.dispatchEvent(ev);
    assert.equal(ev.defaultPrevented, false, `Key ${allowed} must NOT be blocked`);
  }

  // Clicking or pressing Enter/Space opens the picker via showPicker()
  target.click();
  assert.equal(pickerCalls, 1, "Clicking time input must open picker");
  const enterEv = new Event("keydown", { bubbles: true, cancelable: true });
  enterEv.key = "Enter";
  target.dispatchEvent(enterEv);
  assert.equal(enterEv.defaultPrevented, true);
  assert.equal(pickerCalls, 2, "Pressing Enter on time input must open picker");
});

test("v1.21.2 Scheduled car departure readout & adaptive Apply/Disable on car button", async () => {
  // When car has an active plan and HA has no departures -> shows car time & "Disattiva su auto"
  const hassOff = makeFullHass({
    "switch.lepas_quick_departure": makeState("switch.lepas_quick_departure", "off"),
    "switch.lepas_departure_mon_enabled": makeState("switch.lepas_departure_mon_enabled", "off"),
    "switch.lepas_departure_wed_enabled": makeState("switch.lepas_departure_wed_enabled", "off"),
    "switch.lepas_departure_fri_enabled": makeState("switch.lepas_departure_fri_enabled", "off"),
    "sensor.lepas_next_departure": makeState("sensor.lepas_next_departure", "Disattivata", {
      departure_at: null,
    }),
    "switch.lepas_native_departure_sync": makeState("switch.lepas_native_departure_sync", "off"),
    "button.lepas_apply_departure_schedule": makeState("button.lepas_apply_departure_schedule", "unknown"),
    "sensor.lepas_scheduled_departure": makeState("sensor.lepas_scheduled_departure", "06:35", {
      attiva: true,
      orario: "06:35",
      giorni: [1, 2, 3, 4, 5, 6, 7],
      riepilogo: "06:35 · lun, mar, mer, gio, ven, sab, dom",
      synced_with_ha: false,
    }),
  }, "it");

  const card = createCard({ layout: "compact", default_tab: "charging" }, hassOff);

  assert.equal(card.shadowRoot.querySelector('[data-action-id="native_departure_sync_toggle"]'), null, "Sync su auto toggle must be omitted from card");
  assert.equal(card.shadowRoot.querySelector('[data-bind="depSyncBadge"]'), null, "Ambiguous sync badge must be omitted from card");

  const nextTxt = card.shadowRoot.querySelector('[data-bind="nextDepText"]');
  const schedTxt = card.shadowRoot.querySelector('[data-bind="schedDepText"]');
  const applyBtn = card.shadowRoot.querySelector('[data-action-id="apply_departure_schedule"]');
  assert.ok(nextTxt && schedTxt && applyBtn);
  assert.equal(nextTxt.textContent, "Disattivata", "Prossima partenza must preserve sensor.lepas_next_departure state without overriding to 'Attiva'");
  assert.equal(applyBtn.classList.contains("hidden"), false);
  const expectedCarNext = LepasCard._helpers.formatCarNextDeparture("06:35", [1, 2, 3, 4, 5, 6, 7], new Date(), LepasCard._helpers.getTexts("it"));
  assert.ok(/^(Oggi|Domani) 06:35$/.test(expectedCarNext), `Expected Oggi/Domani + 06:35, got: ${expectedCarNext}`);
  assert.equal(schedTxt.textContent, `Da applicare (sull'auto ora: ${expectedCarNext})`, `Expected Option 1 pending car day+time readout, got: ${schedTxt.textContent}`);
  assert.equal(schedTxt.classList.contains("is-amber"), true);
  assert.equal(schedTxt.textContent.includes("lun, mar"), false, `Car departure readout must not render full weekday list, got: ${schedTxt.textContent}`);
  assert.ok(applyBtn.textContent.includes("Disattiva su auto"), `Expected 'Disattiva su auto' when HA has no active departures, got: ${applyBtn.textContent}`);

  // Clicking button opens confirm dialog with "Disattiva su auto", then confirming calls button.press
  const dlg = card.shadowRoot.querySelector('dialog[data-bind="confirmDialog"]');
  applyBtn.click();
  assert.equal(hassOff.calls.length, 0);
  assert.equal(dlg.open, true);
  assert.equal(card.shadowRoot.querySelector('[data-bind="confirmDialogAction"]').textContent, "Disattiva su auto");
  card.shadowRoot.querySelector('[data-dialog-action="confirm"]').click();
  await Promise.resolve();
  assert.equal(dlg.open, false);
  assert.deepEqual(hassOff.calls[0], {
    domain: "button",
    service: "press",
    data: { entity_id: "button.lepas_apply_departure_schedule" },
  });

  // When BOTH HA and car have no active departure -> button is hidden and schedDepText shows depDisabled
  card.hass = makeFullHass({
    "switch.lepas_quick_departure": makeState("switch.lepas_quick_departure", "off"),
    "switch.lepas_departure_mon_enabled": makeState("switch.lepas_departure_mon_enabled", "off"),
    "switch.lepas_departure_wed_enabled": makeState("switch.lepas_departure_wed_enabled", "off"),
    "switch.lepas_departure_fri_enabled": makeState("switch.lepas_departure_fri_enabled", "off"),
    "sensor.lepas_next_departure": makeState("sensor.lepas_next_departure", "Disattivata", {
      departure_at: null,
    }),
    "button.lepas_apply_departure_schedule": makeState("button.lepas_apply_departure_schedule", "unknown"),
    "sensor.lepas_scheduled_departure": makeState("sensor.lepas_scheduled_departure", "Disattivata", {
      attiva: false,
      orario: "06:35",
      riepilogo: "Disattivata (06:35 · lun)",
    }),
  }, "it");
  const bothOffBtn = card.shadowRoot.querySelector('[data-action-id="apply_departure_schedule"]');
  assert.ok(bothOffBtn);
  assert.equal(bothOffBtn.classList.contains("hidden"), true, "Button must be hidden when both HA and car have no active plan");
  assert.equal(card.shadowRoot.querySelector('[data-bind="nextDepText"]').textContent, "Disattivata");
  assert.equal(card.shadowRoot.querySelector('[data-bind="schedDepText"]').textContent, "Disattivata");

  // When HA has an active departure & car plan is disabled (legacy without pending attrs) -> shows "Disattivata" & "Applica su auto"
  card.disconnectedCallback();
  card.connectedCallback();
  card.hass = makeFullHass({
    "switch.lepas_quick_departure": makeState("switch.lepas_quick_departure", "on"),
    "button.lepas_apply_departure_schedule": makeState("button.lepas_apply_departure_schedule", "unknown"),
    "sensor.lepas_scheduled_departure": makeState("sensor.lepas_scheduled_departure", "Disattivata", {
      attiva: false,
      orario: "06:35",
      riepilogo: "Disattivata (06:35 · lun)",
    }),
  }, "it");
  const schedOffTxt = card.shadowRoot.querySelector('[data-bind="schedDepText"]');
  const applyOnBtn = card.shadowRoot.querySelector('[data-action-id="apply_departure_schedule"]');
  assert.equal(schedOffTxt.textContent, "Disattivata");
  assert.equal(applyOnBtn.classList.contains("hidden"), false);
  assert.ok(applyOnBtn.textContent.includes("Applica su auto"), `Expected 'Applica su auto' when HA has active departure, got: ${applyOnBtn.textContent}`);

  // Also works with IT entity alias sensor.lepas_partenza_programmata in nl
  const nlCard = createCard({ default_tab: "charging" }, makeFullHass({
    "sensor.lepas_partenza_programmata": makeState("sensor.lepas_partenza_programmata", "Disattivata", {
      attiva: false,
    }),
  }, "nl"));
  assert.equal(nlCard.shadowRoot.querySelector('[data-bind="schedDepText"]').textContent, "Uitgeschakeld");

  // Graceful omission when entities absent
  const minimalCard = createCard({ default_tab: "charging" }, makeFullHass({}, "it"));
  assert.equal(minimalCard.shadowRoot.querySelector('[data-action-id="apply_departure_schedule"]'), null);
  assert.equal(minimalCard.shadowRoot.querySelector('[data-bind="schedDepText"]'), null);
});

test("v1.21.0 Dynamic departure climate extras: strict allowlist, XSS escaping, service call, mutual exclusion, and failure rollback", async () => {
  const h = LepasCard._helpers;
  assert.ok(Array.isArray(h.ALLOWED_CLIMATE_EXTRAS), "ALLOWED_CLIMATE_EXTRAS helper must exist");
  assert.equal(h.ALLOWED_CLIMATE_EXTRAS.length, 12);
  assert.equal(typeof h.filterAllowedClimateExtras, "function");
  assert.deepEqual(
    h.filterAllowedClimateExtras(["steering_wheel_heating", "<img onerror=alert(1)>", "toString", "__proto__", "windshield_defog"]),
    ["steering_wheel_heating", "windshield_defog"]
  );

  const initialExtras = ["driver_seat_heating", "<img onerror=alert(1)>"];
  const hass = makeFullHass({
    "sensor.lepas_next_departure": makeState("sensor.lepas_next_departure", "Domani mer 07:30", {
      departure_at: "2026-11-18T07:30:00+01:00",
      allowed_climate_extras: [
        "steering_wheel_heating",
        "driver_seat_heating",
        "driver_seat_ventilation",
        "<img onerror=alert(1)>",
        "injected_unknown_extra",
      ],
      climate_extras: initialExtras,
    }),
  }, "it");

  const card = createCard({ layout: "compact", default_tab: "charging" }, hass);
  const depSurf = card.shadowRoot.querySelector('[data-bind="depSurface"]');
  const quickSurf = card.shadowRoot.querySelector('[data-bind="quickDepSurface"]');
  const chips = depSurf.querySelectorAll("[data-climate-extra]");
  const quickChips = quickSurf.querySelectorAll("[data-climate-extra]");
  assert.equal(chips.length, 3, "Only allowlisted weekly climate extras may render");
  assert.equal(quickChips.length, 3, "Only allowlisted quick climate extras may render");
  assert.equal(card.shadowRoot.querySelectorAll("[data-climate-extra]").length, 6);
  assert.equal(card.shadowRoot.querySelector("img[onerror]"), null);
  assert.equal(card.shadowRoot.innerHTML.includes("onerror=alert"), false);

  const heatChip = card.shadowRoot.querySelector('[data-climate-extra="driver_seat_heating"]');
  const ventChip = card.shadowRoot.querySelector('[data-climate-extra="driver_seat_ventilation"]');
  const steerChip = card.shadowRoot.querySelector('[data-climate-extra="steering_wheel_heating"]');
  assert.ok(heatChip && ventChip && steerChip);
  assert.equal(heatChip.classList.contains("is-active"), true);
  assert.equal(heatChip.getAttribute("aria-pressed"), "true");
  assert.equal(ventChip.classList.contains("is-active"), false);

  // Clicking ventilation chip with config_entry_id present sends { entry_id, extras } and resolves seat mutual exclusion
  const entryHass = makeFullHass({
    "sensor.lepas_next_departure": makeState("sensor.lepas_next_departure", "Domani mer 07:30", {
      allowed_climate_extras: ["steering_wheel_heating", "driver_seat_heating", "driver_seat_ventilation"],
      climate_extras: ["driver_seat_heating", "steering_wheel_heating"],
    }),
  }, "it");
  entryHass.entities["sensor.lepas_next_departure"].config_entry_id = "entry_lepas_1";
  const entryCard = createCard({ default_tab: "charging" }, entryHass);
  entryCard.shadowRoot.querySelector('[data-climate-extra="driver_seat_ventilation"]').click();
  await Promise.resolve();
  assert.deepEqual(entryHass.calls[0], {
    domain: "lepas",
    service: "set_departure_climate_extras",
    data: {
      entry_id: "entry_lepas_1",
      extras: ["steering_wheel_heating", "driver_seat_ventilation"],
    },
  });

  // When config_entry_id is absent, entry_id is omitted gracefully; on rejection pending clears & HA state stays unmutated
  let rejectPending;
  const cachedArr = ["driver_seat_heating"];
  const failHass = makeFullHass({
    "sensor.lepas_next_departure": makeState("sensor.lepas_next_departure", "Domani mer 07:30", {
      allowed_climate_extras: ["steering_wheel_heating", "driver_seat_heating", "driver_seat_ventilation"],
      climate_extras: cachedArr,
    }),
  }, "en");
  failHass.callService = (domain, service, data) => {
    failHass.calls.push({ domain, service, data });
    return new Promise((_, reject) => {
      rejectPending = reject;
    });
  };
  const failCard = createCard({ default_tab: "charging" }, failHass);
  const steerFailChip = failCard.shadowRoot.querySelector('[data-climate-extra="steering_wheel_heating"]');
  steerFailChip.click();

  // While in flight: pending class is set and entry_id omitted
  assert.equal(failCard.shadowRoot.querySelector('[data-climate-extra="steering_wheel_heating"]').classList.contains("is-pending"), true);
  assert.equal(Object.prototype.hasOwnProperty.call(failHass.calls[0].data, "entry_id"), false);
  assert.deepEqual(failHass.calls[0], {
    domain: "lepas",
    service: "set_departure_climate_extras",
    data: { extras: ["driver_seat_heating", "steering_wheel_heating"] },
  });

  // Reject service call -> clears pending, reverts active state, shows error, leaves cached HA state unmutated
  rejectPending(new Error("Vehicle asleep"));
  await Promise.resolve();
  await Promise.resolve();

  const settledSteer = failCard.shadowRoot.querySelector('[data-climate-extra="steering_wheel_heating"]');
  assert.equal(settledSteer.classList.contains("is-pending"), false, "Pending class must clear on failure");
  assert.equal(settledSteer.classList.contains("is-active"), false, "Failed chip must revert to un-activated state");
  assert.equal(failCard.shadowRoot.querySelector('[data-climate-extra="driver_seat_heating"]').classList.contains("is-active"), true);
  assert.deepEqual(cachedArr, ["driver_seat_heating"], "Cached HA state attribute array must NEVER be mutated");
  assert.equal(failCard.shadowRoot.querySelector('[role="alert"].error-banner').classList.contains("hidden"), false);

  // Absent / empty allowed_climate_extras hides the climate extras sub-box
  const noExtrasCard = createCard({ default_tab: "charging" }, makeFullHass({}, "it"));
  assert.equal(noExtrasCard.shadowRoot.querySelector('[data-bind="depExtrasBox"]'), null);
});

test("v1.21.0 Battery preheat sub-box visibility and controls (cat. 216)", async () => {
  // Hidden when cat. 216 entities are absent
  const noBatCard = createCard({ default_tab: "charging" }, makeFullHass({}, "it"));
  assert.equal(noBatCard.shadowRoot.querySelector('[data-bind="batteryHeatBox"]'), null);

  // Visible when cat. 216 entities are present
  const hass = makeFullHass({
    "switch.lepas_battery_pack_heat": makeState("switch.lepas_battery_pack_heat", "off"),
    "time.lepas_battery_pack_heat_time": makeState("time.lepas_battery_pack_heat_time", "07:00:00"),
    "switch.lepas_sync_battery_heat_to_departure": makeState("switch.lepas_sync_battery_heat_to_departure", "on"),
    "sensor.lepas_next_departure": makeState("sensor.lepas_next_departure", "Domani mer 07:30", {
      battery_heat_start: "07:00",
    }),
  }, "it");

  const card = createCard({ layout: "compact", default_tab: "charging" }, hass);
  const box = card.shadowRoot.querySelector('[data-bind="batteryHeatBox"]');
  assert.ok(box, "Battery preheat sub-box must render when cat. 216 entities exist");

  const hint = box.querySelector('[data-bind="batteryHeatSyncHint"]');
  assert.ok(hint);
  assert.equal(hint.classList.contains("hidden"), false);
  assert.ok(hint.textContent.includes("07:00"));

  const heatBtn = box.querySelector('[data-action-id="battery_pack_heat_toggle"]');
  const syncBtn = box.querySelector('[data-action-id="sync_battery_heat_toggle"]');
  const timeInput = box.querySelector('[data-entity-input="time.lepas_battery_pack_heat_time"]');
  assert.ok(heatBtn && syncBtn && timeInput);
  assert.equal(timeInput.getAttribute("inputmode"), "none");
  assert.equal(timeInput.value, "07:00");

  heatBtn.click();
  await Promise.resolve();
  assert.deepEqual(hass.calls[0], {
    domain: "switch",
    service: "turn_on",
    data: { entity_id: "switch.lepas_battery_pack_heat" },
  });

  syncBtn.click();
  await Promise.resolve();
  assert.deepEqual(hass.calls[1], {
    domain: "switch",
    service: "turn_off",
    data: { entity_id: "switch.lepas_sync_battery_heat_to_departure" },
  });

  timeInput.value = "06:30";
  timeInput.dispatchEvent(new Event("change", { bubbles: true }));
  await Promise.resolve();
  assert.deepEqual(hass.calls[2], {
    domain: "time",
    service: "set_value",
    data: { entity_id: "time.lepas_battery_pack_heat_time", time: "06:30:00" },
  });
});

test("v1.21.3 formatCarNextDeparture computes concise next occurrence (Oggi/Domani/Weekday) across IT/EN/NL", () => {
  const h = LepasCard._helpers;
  assert.equal(typeof h.formatCarNextDeparture, "function");

  const wedMorning = new Date(2026, 10, 18, 5, 30, 0); // Wed 05:30 local
  const wedEvening = new Date(2026, 10, 18, 20, 10, 0); // Wed 20:10 local

  assert.equal(h.formatCarNextDeparture("06:35", [1, 2, 3, 4, 5, 6, 7], wedMorning, h.getTexts("it")), "Oggi 06:35");
  assert.equal(h.formatCarNextDeparture("06:35", [1, 2, 3, 4, 5, 6, 7], wedEvening, h.getTexts("it")), "Domani 06:35");
  assert.equal(h.formatCarNextDeparture("06:35", [1, 2, 3, 4, 5, 6, 7], wedEvening, h.getTexts("en")), "Tomorrow 06:35");
  assert.equal(h.formatCarNextDeparture("06:35", [1, 2, 3, 4, 5, 6, 7], wedEvening, h.getTexts("nl")), "Morgen 06:35");
  assert.equal(h.formatCarNextDeparture("06:35", [5], wedEvening, h.getTexts("it")), "Ven 06:35");
  assert.equal(h.formatCarNextDeparture("06:35", [3], wedEvening, h.getTexts("it")), "Mer 06:35");
  assert.equal(h.formatCarNextDeparture("06:35", [], wedEvening, h.getTexts("it")), "06:35");
});

test("v1.21.0 IT/EN/NL i18n labels for native departure, battery heat, and all 12 climate extras", () => {
  const h = LepasCard._helpers;
  const requiredKeys = [
    "today",
    "tomorrow",
    "departureActive",
    "noScheduledDeparture",
    "departureStatus",
    "disableDeparturePlan",
    "disableOnCar",
    "applyDeparture",
    "carDeparturePlan",
    "onCar",
    "syncedDep",
    "toApplyCarPrefix",
    "carWord",
    "carOff",
    "depDisabled",
    "carInUseBanner",
    "inUseShort",
    "depClimateExtras",
    "batteryPreheat",
    "batteryPreheatTime",
    "syncBatteryHeat",
    "batteryHeatHint",
  ];
  const extraKeys = [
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

  for (const lang of ["it", "en", "nl"]) {
    const dict = h.getTexts(lang);
    for (const k of requiredKeys) {
      assert.equal(typeof dict[k], "string", `Missing I18N.${lang}.${k}`);
      assert.ok(dict[k].trim().length > 0, `Empty I18N.${lang}.${k}`);
    }
    assert.ok(dict.climateExtraLabels && typeof dict.climateExtraLabels === "object", `Missing I18N.${lang}.climateExtraLabels`);
    for (const ek of extraKeys) {
      assert.equal(typeof dict.climateExtraLabels[ek], "string", `Missing I18N.${lang}.climateExtraLabels.${ek}`);
      assert.ok(dict.climateExtraLabels[ek].trim().length > 0, `Empty I18N.${lang}.climateExtraLabels.${ek}`);
    }
  }
  assert.notEqual(h.getTexts("it").batteryPreheat, h.getTexts("en").batteryPreheat);
  assert.notEqual(h.getTexts("en").batteryPreheat, h.getTexts("nl").batteryPreheat);
});

test("v1.21.1 Compact departure panel: unified header, compact summary, 2-col sorted seat climate extras", () => {
  const hass = makeFullHass({
    "sensor.lepas_next_departure": makeState("sensor.lepas_next_departure", "Disattivata", {
      allowed_climate_extras: [
        "windshield_defog",
        "passenger_seat_ventilation",
        "driver_seat_heating",
        "rear_window_heating",
        "passenger_seat_heating",
        "driver_seat_ventilation",
      ],
      climate_extras: [],
    }),
    "sensor.lepas_scheduled_departure": makeState("sensor.lepas_scheduled_departure", "06:35", {
      attiva: true,
      riepilogo: "06:35 · lun, mar, mer, gio, ven, sab, dom",
      synced_with_ha: false,
    }),
    "switch.lepas_native_departure_sync": makeState("switch.lepas_native_departure_sync", "off"),
    "button.lepas_apply_departure_schedule": makeState("button.lepas_apply_departure_schedule", "unknown"),
  }, "it");

  const card = createCard({ layout: "compact", default_tab: "charging" }, hass);
  const depSurface = card.shadowRoot.querySelector('[data-bind="depSurface"]');
  assert.ok(depSurface, "Departure surface must expose data-bind='depSurface'");

  // Unified header: depSurface renders top .sec-hdr without ambiguous depSyncBadge
  const topHdr = depSurface.querySelector(".sec-hdr");
  assert.ok(topHdr, "depSurface must render top .sec-hdr");
  assert.equal(topHdr.querySelector('[data-bind="depSyncBadge"]'), null);

  // Compact summary holds both nextDepText and schedDepText inside one .dep-summary container
  const summary = depSurface.querySelector(".dep-summary");
  assert.ok(summary, "Departure summary must group nextDep and schedDep into .dep-summary");
  assert.ok(summary.querySelector('[data-bind="nextDepText"]'));
  assert.ok(summary.querySelector('[data-bind="schedDepText"]'));

  // 2-column grid with canonical seat-first ordering and explicit seat labels
  const grid = depSurface.querySelector(".climate-extras-grid");
  assert.ok(grid, "Climate extras must render inside .climate-extras-grid");
  const keys = Array.from(grid.querySelectorAll("[data-climate-extra]")).map((el) => el.getAttribute("data-climate-extra"));
  assert.deepEqual(keys, [
    "driver_seat_heating",
    "driver_seat_ventilation",
    "passenger_seat_heating",
    "passenger_seat_ventilation",
    "rear_window_heating",
    "windshield_defog",
  ]);
  const driverHeatLbl = grid.querySelector('[data-climate-extra="driver_seat_heating"] span').textContent.toLowerCase();
  assert.ok(driverHeatLbl.includes("sedile"), `Expected 'sedile' in Italian seat label, got: ${driverHeatLbl}`);

  const h = LepasCard._helpers;
  assert.ok(h.getTexts("en").climateExtraLabels.driver_seat_heating.toLowerCase().includes("seat"));
  assert.ok(h.getTexts("nl").climateExtraLabels.driver_seat_heating.toLowerCase().includes("stoel"));
});

test("v1.22.0 CONFIRM_ACTIONS helper contract, dynamic departure label, fail-closed rebuild, and 1-tap non-destructive controls", async () => {
  const h = LepasCard._helpers;
  assert.ok(h.CONFIRM_ACTIONS && typeof h.CONFIRM_ACTIONS === "object", "CONFIRM_ACTIONS must be exported on _helpers");
  assert.equal(Object.isFrozen(h.CONFIRM_ACTIONS), true, "CONFIRM_ACTIONS must be immutable");
  assert.equal(h.isSensitiveAction, undefined, "Obsolete isSensitiveAction must be removed");

  const expectedModalActions = [
    "wake_car",
    "refresh_location",
    "refresh_full",
    "locate_gps",
    "flash_lights",
    "sec_flash_lights",
    "vent_windows",
    "vent_sunroof",
    "remote_start",
    "apply_charging_schedule",
    "apply_departure_schedule",
    "disable_departure_schedule",
    "quick_apply_departure_schedule",
    "quick_disable_departure_schedule",
    "unlock",
    "quick_unlock",
    "trunk_open",
    "quick_trunk_open",
    "windows_open",
    "sunroof_open",
    "alarm_toggle",
  ];
  assert.deepEqual(Object.keys(h.CONFIRM_ACTIONS).sort(), expectedModalActions.slice().sort());

  for (const lang of ["it", "en", "nl"]) {
    const dict = h.getTexts(lang);
    for (const key of ["confirmModalTitle", "confirmModalHint", "confirmCancel", "confirmSend", "lastCommand", "commandSendError"]) {
      assert.equal(typeof dict[key], "string", `Missing I18N.${lang}.${key}`);
      assert.ok(dict[key].trim().length > 0, `Empty I18N.${lang}.${key}`);
    }
  }

  // Dynamic apply_departure_schedule modal label when HA has active departure -> "Applica su auto"
  const hassDepOn = makeFullHass({
    "switch.lepas_quick_departure": makeState("switch.lepas_quick_departure", "on"),
    "button.lepas_apply_departure_schedule": makeState("button.lepas_apply_departure_schedule", "unknown"),
    "sensor.lepas_scheduled_departure": makeState("sensor.lepas_scheduled_departure", "Disattivata", { attiva: false }),
  }, "it");
  const depCard = createCard({ default_tab: "charging" }, hassDepOn);
  const depDlg = depCard.shadowRoot.querySelector('dialog[data-bind="confirmDialog"]');
  depCard.shadowRoot.querySelector('[data-action-id="apply_departure_schedule"]').click();
  assert.equal(depDlg.open, true);
  assert.equal(depCard.shadowRoot.querySelector('[data-bind="confirmDialogAction"]').textContent, "Applica su auto");

  // structKey rebuild while modal is open (e.g. language change or new entity) clears modal fail-closed
  depCard.hass = makeFullHass({
    "switch.lepas_quick_departure": makeState("switch.lepas_quick_departure", "on"),
    "button.lepas_apply_departure_schedule": makeState("button.lepas_apply_departure_schedule", "unknown"),
    "sensor.lepas_scheduled_departure": makeState("sensor.lepas_scheduled_departure", "Disattivata", { attiva: false }),
  }, "en");
  assert.equal(depCard.shadowRoot.querySelector('dialog[data-bind="confirmDialog"]').open, false, "structKey rebuild must fail-closed close modal");
  assert.equal(hassDepOn.calls.length, 0);

  // Remaining non-destructive stateful switches/macros stay 1-tap immediate; scheduled_charging_toggle is replaced by read-only schedCarStatusBar
  const hassStateful = makeFullHass({
    "switch.lepas_battery_pack_heat": makeState("switch.lepas_battery_pack_heat", "off"),
    "switch.lepas_sync_battery_heat_to_departure": makeState("switch.lepas_sync_battery_heat_to_departure", "off"),
  }, "it");
  const stCard = createCard({}, hassStateful);
  const stDlg = stCard.shadowRoot.querySelector('dialog[data-bind="confirmDialog"]');
  assert.equal(stCard.shadowRoot.querySelector('[data-bind="schedToggleBtn"]'), null);
  assert.equal(stCard.shadowRoot.querySelector('[data-action-id="scheduled_charging_toggle"]'), null);
  const carBar = stCard.shadowRoot.querySelector('[data-bind="schedCarStatusBar"]');
  assert.ok(carBar && !carBar.hasAttribute("data-action-id"));
  stCard.shadowRoot.querySelector('[data-action-id="cool_everything"]').click();
  stCard.shadowRoot.querySelector('[data-action-id="heat_everything"]').click();
  stCard.shadowRoot.querySelector('[data-action-id="charging_toggle"]').click();
  stCard.shadowRoot.querySelector('[data-action-id="battery_pack_heat_toggle"]').click();
  stCard.shadowRoot.querySelector('[data-action-id="sync_battery_heat_toggle"]').click();
  await Promise.resolve();
  assert.equal(stDlg.open, false);
  assert.equal(hassStateful.calls.length, 5);
});

test("v1.22.0 formatCommandOutcome and cmdResultBadge concise outcome in IT/EN/NL without raw debug strings + 5m TTL", async () => {
  const h = LepasCard._helpers;
  assert.equal(typeof h.formatCommandOutcome, "function", "formatCommandOutcome must be exported on _helpers");

  const tsIso = new Date(2026, 10, 18, 20, 10, 0).toISOString();
  const tsMs = Date.parse(tsIso);
  const withinTtlNow = tsMs + 60 * 1000;
  const tsNewerIso = new Date(2026, 10, 18, 20, 15, 0).toISOString();
  const tsNewerMs = Date.parse(tsNewerIso);
  const enTime = new Date(tsIso).toLocaleTimeString("en", { hour: "2-digit", minute: "2-digit" });

  // Absent / dead state with no local feedback -> null
  assert.equal(h.formatCommandOutcome(null, null, "it", withinTtlNow), null);
  assert.equal(h.formatCommandOutcome(makeState("sensor.lepas_command_result", "unavailable"), null, "it", withinTtlNow), null);
  assert.equal(h.formatCommandOutcome(makeState("sensor.lepas_command_result", "unknown"), null, "en", withinTtlNow), null);

  // Waiting placeholder states return null when cmdStateObj is active
  for (const waitState of ["In attesa", "in attesa", "Waiting", "  waiting  ", "Wachten"]) {
    assert.equal(
      h.formatCommandOutcome({ state: waitState, last_changed: tsIso }, null, "it", withinTtlNow),
      null,
      `Waiting state '${waitState}' must be hidden`
    );
  }

  // Success backend states across IT/EN/NL within 5-minute TTL
  const okObj = { state: "Comando eseguito e confermato dall'auto ✅", last_changed: tsIso };
  assert.deepEqual(h.formatCommandOutcome(okObj, null, "it", withinTtlNow), { text: "Ultimo comando · 20:10 ✓", ok: true, tsMs });
  assert.deepEqual(h.formatCommandOutcome(okObj, null, "en", withinTtlNow), { text: `Last command · ${enTime} ✓`, ok: true, tsMs });
  assert.deepEqual(h.formatCommandOutcome(okObj, null, "nl", withinTtlNow), { text: "Laatste opdracht · 20:10 ✓", ok: true, tsMs });

  // Single-climate notice is explicitly non-fatal per backend contract
  const climateNotice = {
    state: "Comando ricevuto dall'auto — unica segnalazione: clima. Da sola non indica un guasto.",
    last_changed: tsIso,
  };
  assert.deepEqual(h.formatCommandOutcome(climateNotice, null, "it", withinTtlNow), { text: "Ultimo comando · 20:10 ✓", ok: true, tsMs });

  // Pending ⏳ counts as non-error within TTL
  const inProgress = { state: "Comando in esecuzione sull'auto… ⏳", last_changed: tsIso };
  assert.deepEqual(h.formatCommandOutcome(inProgress, null, "it", withinTtlNow), { text: "Ultimo comando · 20:10 ✓", ok: true, tsMs });

  // 5-minute TTL boundary for success: visible at exactly 300000 ms, hidden at 300001 ms or missing tsMs
  assert.ok(h.formatCommandOutcome(okObj, null, "it", tsMs + 300000));
  assert.equal(h.formatCommandOutcome(okObj, null, "it", tsMs + 300001), null);
  assert.equal(h.formatCommandOutcome({ state: "OK" }, null, "it", withinTtlNow), null);

  // Backend errors / partial failures / rejections across IT/EN/NL (persistent past 5 minutes & without tsMs)
  for (const errState of [
    "Eseguito solo in parte ⚠️ — l'auto segnala un problema su: sedili",
    "Comando rifiutato dal backend ❌",
    "Errore di connessione",
    "Command failed",
    "Richiesta scaduta",
    "Veicolo bloccato",
  ]) {
    const resIt = h.formatCommandOutcome({ state: errState, last_changed: tsIso }, null, "it", tsMs + 3600 * 1000);
    assert.deepEqual(resIt, { text: "Errore invio comando · 20:10 ✕", ok: false, tsMs }, `Expected persistent failure for '${errState}'`);
  }
  assert.deepEqual(
    h.formatCommandOutcome({ state: "Comando rifiutato ❌", last_changed: tsIso }, null, "en", tsMs + 3600 * 1000),
    { text: `Command failed · ${enTime} ✕`, ok: false, tsMs }
  );
  assert.deepEqual(
    h.formatCommandOutcome({ state: "Comando rifiutato ❌", last_changed: tsIso }, null, "nl", tsMs + 3600 * 1000),
    { text: "Opdracht mislukt · 20:10 ✕", ok: false, tsMs }
  );
  assert.deepEqual(
    h.formatCommandOutcome({ state: "Command failed" }, null, "en", withinTtlNow),
    { text: "Command failed ✕", ok: false, tsMs: NaN }
  );

  // Local feedback overrides older backend state (including older "In attesa"), and yields once newer backend state (including newer "In attesa") arrives
  const localErr = { ok: false, ts: new Date(2026, 10, 18, 20, 12, 0).getTime() };
  assert.deepEqual(
    h.formatCommandOutcome(okObj, localErr, "it", localErr.ts + 1000),
    { text: "Errore invio comando · 20:12 ✕", ok: false, tsMs: localErr.ts }
  );
  const newerBackendOk = { state: "Comando eseguito e confermato dall'auto ✅", last_changed: tsNewerIso };
  assert.deepEqual(
    h.formatCommandOutcome(newerBackendOk, localErr, "it", tsNewerMs + 60 * 1000),
    { text: "Ultimo comando · 20:15 ✓", ok: true, tsMs: tsNewerMs }
  );
  const olderWaiting = { state: "In attesa", last_changed: tsIso };
  const newerLocalOk = { ok: true, ts: tsMs + 30 * 1000 };
  assert.deepEqual(
    h.formatCommandOutcome(olderWaiting, newerLocalOk, "it", newerLocalOk.ts + 1000),
    { text: `Ultimo comando · ${new Date(newerLocalOk.ts).toLocaleTimeString("it", { hour: "2-digit", minute: "2-digit" })} ✓`, ok: true, tsMs: newerLocalOk.ts }
  );
  const newerWaiting = { state: "In attesa", last_changed: new Date(newerLocalOk.ts + 5000).toISOString() };
  assert.equal(
    h.formatCommandOutcome(newerWaiting, newerLocalOk, "it", newerLocalOk.ts + 10000),
    null,
    "Newer waiting backend state must supersede older localFeedback and return null"
  );

  // DOM cmdResultBadge test: hides raw debug text, toggles .is-emerald/.is-coral, Plancia-only, and shows local rejection even when sensor is unavailable
  const freshIso = new Date(Date.now() - 30 * 1000).toISOString();
  const freshItTime = new Date(freshIso).toLocaleTimeString("it", { hour: "2-digit", minute: "2-digit" });
  const hassOk = makeFullHass({
    "sensor.lepas_command_result": Object.assign(
      makeState("sensor.lepas_command_result", "Comando eseguito e confermato dall'auto ✅"),
      { last_changed: freshIso }
    ),
  }, "it");
  const card = createCard({}, hassOk);
  const allBadges = card.shadowRoot.querySelectorAll('[data-bind="cmdResultBadge"]');
  assert.equal(allBadges.length, 1, "cmdResultBadge must exist only once (in Overview/Plancia)");
  assert.ok(card.shadowRoot.querySelector('[data-panel="overview"] [data-bind="cmdResultBadge"]'));
  assert.equal(card.shadowRoot.querySelector('[data-panel="climate"] [data-bind="cmdResultBadge"]'), null);
  assert.equal(card.shadowRoot.querySelector('[data-bind="climateCmdBar"]'), null);

  const badge = allBadges[0];
  assert.equal(badge.classList.contains("hidden"), false);
  assert.equal(badge.classList.contains("is-emerald"), true);
  assert.equal(badge.classList.contains("is-coral"), false);
  assert.equal(badge.textContent, `Ultimo comando · ${freshItTime} ✓`);
  assert.equal(card.shadowRoot.innerHTML.includes("Comando eseguito e confermato dall'auto"), false, "Raw debug text must NEVER render in DOM");
  card.disconnectedCallback();

  // When sensor is unavailable/absent and a command fails locally -> badge still renders in coral
  let rejectCmd = true;
  const hassUnavail = makeFullHass({
    "sensor.lepas_command_result": makeState("sensor.lepas_command_result", "unavailable"),
  }, "it");
  hassUnavail.callService = (domain, service, data) => {
    hassUnavail.calls.push({ domain, service, data });
    if (rejectCmd) return Promise.reject(new Error("PIN error"));
    return Promise.resolve();
  };
  const cardUnavail = createCard({}, hassUnavail);
  const badgeUnavail = cardUnavail.shadowRoot.querySelector('[data-bind="cmdResultBadge"]');
  assert.equal(badgeUnavail.classList.contains("hidden"), true, "Badge hidden when sensor unavailable and no local feedback");

  cardUnavail.shadowRoot.querySelector('[data-action-id="flash_lights"]').click();
  cardUnavail.shadowRoot.querySelector('[data-dialog-action="confirm"]').click();
  await Promise.resolve();
  await Promise.resolve();

  assert.equal(badgeUnavail.classList.contains("hidden"), false, "Local failure feedback must show badge even if sensor unavailable");
  assert.equal(badgeUnavail.classList.contains("is-coral"), true);
  assert.equal(badgeUnavail.classList.contains("is-emerald"), false);
  assert.ok(badgeUnavail.textContent.startsWith("Errore invio comando · "));
  assert.ok(badgeUnavail.textContent.endsWith("✕"));

  // Subsequent resolved command flips badge back to emerald
  rejectCmd = false;
  cardUnavail.shadowRoot.querySelector('[data-action-id="climate_quick"]').click();
  await Promise.resolve();
  assert.equal(badgeUnavail.classList.contains("is-emerald"), true);
  assert.equal(badgeUnavail.classList.contains("is-coral"), false);
  assert.ok(badgeUnavail.textContent.startsWith("Ultimo comando · "));
  assert.ok(badgeUnavail.textContent.endsWith("✓"));
  cardUnavail.disconnectedCallback();
});

test("cmdResultBadge 5-minute TTL auto-hide timer calls _render() and cleans up on disconnectedCallback()", () => {
  const origSetTimeout = globalThis.setTimeout;
  const origClearTimeout = globalThis.clearTimeout;
  const origDateNow = Date.now;
  let fakeNow = Date.parse("2026-11-19T12:00:00.000Z");
  let nextTimerId = 1;
  const scheduled = new Map();
  const clearedIds = [];

  Date.now = () => fakeNow;
  globalThis.setTimeout = (fn, ms) => {
    const id = nextTimerId++;
    scheduled.set(id, { fn, ms });
    return {
      id,
      unref() {},
      valueOf() { return id; },
    };
  };
  globalThis.clearTimeout = (handle) => {
    const id = (handle && typeof handle === "object" && "id" in handle) ? handle.id : handle;
    clearedIds.push(id);
    scheduled.delete(id);
  };

  try {
    const freshIso = new Date(fakeNow - 10 * 1000).toISOString();
    const hass = makeFullHass({
      "sensor.lepas_command_result": Object.assign(
        makeState("sensor.lepas_command_result", "OK ✅"),
        { last_changed: freshIso }
      ),
    }, "it");
    const card = createCard({}, hass);
    const badge = card.shadowRoot.querySelector('[data-bind="cmdResultBadge"]');
    assert.equal(badge.classList.contains("hidden"), false, "Fresh success badge must be visible initially");
    assert.equal(scheduled.size, 1, "Fresh success badge must schedule one _cmdTtlTimer");
    const [timerId, entry] = [...scheduled.entries()][0];
    assert.ok(entry.ms >= 290000 && entry.ms <= 290100, `Expected remaining TTL ~290050ms, got ${entry.ms}`);

    // Advance past 5 minutes and trigger timer callback -> _render() hides badge
    fakeNow += 290100;
    scheduled.delete(timerId);
    entry.fn();
    assert.equal(badge.classList.contains("hidden"), true, "Expired success badge must hide when timer fires");
    assert.equal(badge.textContent, "");
    assert.equal(scheduled.size, 0, "Expired outcome must not reschedule timer");

    // Re-arm timer with new fresh success, then verify disconnectedCallback clears it
    const freshIso2 = new Date(fakeNow).toISOString();
    card.hass = makeFullHass({
      "sensor.lepas_command_result": Object.assign(
        makeState("sensor.lepas_command_result", "OK ✅"),
        { last_changed: freshIso2 }
      ),
    }, "it");
    assert.equal(scheduled.size, 1);
    const [timerId2] = [...scheduled.entries()][0];
    card.disconnectedCallback();
    assert.ok(clearedIds.includes(timerId2), "disconnectedCallback must clear active _cmdTtlTimer");
    assert.equal(scheduled.size, 0);
  } finally {
    globalThis.setTimeout = origSetTimeout;
    globalThis.clearTimeout = origClearTimeout;
    Date.now = origDateNow;
  }
});

test("v1.22.1 stopPropagation on internal controls, incremental dayEditor without rebuild, scrollTop preservation, overflow-anchor", async () => {
  const hass = makeFullHass({
    "switch.lepas_sync_charge_to_departure": makeState("switch.lepas_sync_charge_to_departure", "off"),
    "sensor.lepas_next_departure": makeState("sensor.lepas_next_departure", "Disattivata", {
      climate_extras: ["driver_seat_heating"],
      allowed_climate_extras: ["driver_seat_heating", "steering_wheel_heating"],
    }),
  }, "it");

  const outerHost = new MiniElement("div");
  outerHost.scrollHeight = 1400;
  outerHost.clientHeight = 600;
  outerHost.scrollTop = 360;
  const outerShadow = outerHost.attachShadow({ mode: "open" });
  const wrapper = new MiniElement("div");
  outerShadow.appendChild(wrapper);

  const card = createCard({ layout: "compact", default_tab: "overview" }, hass);
  wrapper.appendChild(card);

  let leakedClicks = 0;
  outerHost.addEventListener("click", () => { leakedClicks += 1; });

  // 1. overflow-anchor: none on :host and ha-card
  const styleText = card.shadowRoot.querySelector("style")?.textContent || "";
  assert.match(styleText, /:host\s*\{[^}]*overflow-anchor:\s*none/);
  assert.match(styleText, /ha-card\s*\{[^}]*overflow-anchor:\s*none/);

  // 2. stopPropagation on tabEl, dayChip, chgDayEl, chgModeEl, cliExtraEl (no preset buttons)
  assert.equal(card.shadowRoot.querySelector('[data-charge-preset]'), null);
  card.shadowRoot.querySelector('[data-tab="charging"]').click();
  card.shadowRoot.querySelector('[data-day-chip="fri"]').click();
  card.shadowRoot.querySelector('[data-charge-day="2"]').click();
  card.shadowRoot.querySelector('[data-charge-mode="departure"]').click();
  card.shadowRoot.querySelector('[data-climate-extra="steering_wheel_heating"]').click();
  assert.equal(leakedClicks, 0, "Internal card clicks must NOT propagate out of shadow DOM");

  // 3. Incremental dayEditor toggle (same ha-card & editor node reference, zero innerHTML rebuild)
  const haCardBefore = card.shadowRoot.querySelector("ha-card");
  const friEditor = card.shadowRoot.querySelector('[data-day-editor="fri"]');
  const monEditor = card.shadowRoot.querySelector('[data-day-editor="mon"]');
  assert.ok(friEditor && monEditor, "Day editor panels must be pre-mounted");
  assert.equal(friEditor.classList.contains("hidden"), false, "Expanded fri editor must be visible");
  assert.equal(monEditor.classList.contains("hidden"), true, "Collapsed mon editor must stay hidden");

  card.shadowRoot.querySelector('[data-day-chip="mon"]').click();
  assert.equal(card.shadowRoot.querySelector("ha-card"), haCardBefore, "dayChip toggle must NOT rebuild ha-card DOM");
  assert.equal(friEditor.classList.contains("hidden"), true);
  assert.equal(monEditor.classList.contains("hidden"), false);

  card.shadowRoot.querySelector('[data-day-chip="mon"]').click();
  assert.equal(monEditor.classList.contains("hidden"), true);

  // 4. scrollTop preserved across Shadow DOM ancestor even when innerHTML resets scrollTop
  let proto = card.shadowRoot;
  let targetDesc = null;
  while (proto && !targetDesc) {
    targetDesc = Object.getOwnPropertyDescriptor(proto, "innerHTML");
    proto = Object.getPrototypeOf(proto);
  }
  Object.defineProperty(card.shadowRoot, "innerHTML", {
    configurable: true,
    get() { return targetDesc.get.call(this); },
    set(v) {
      targetDesc.set.call(this, v);
      outerHost.scrollTop = 0; // Simulate browser resetting ancestor scroll on DOM wipe
    },
  });
  outerHost.scrollTop = 415;
  card.hass = makeFullHass({}, "en"); // Triggers structKey rebuild
  assert.equal(outerHost.scrollTop, 415, "scrollTop of Shadow DOM scrollable ancestor must be preserved across _render");
  await Promise.resolve();
});

test("v1.24.0 Departure status label vs Overview nextDeparture, 3-state button machine, hidden a11y, and null-safe schedDep", async () => {
  const h = LepasCard._helpers;
  assert.equal(h.getTexts("it").departureStatus, "Stato");
  assert.equal(h.getTexts("en").departureStatus, "Status");
  assert.equal(h.getTexts("nl").departureStatus, "Status");
  assert.equal(h.getTexts("it").disableDeparturePlan, "Disattiva piano");
  assert.equal(h.getTexts("en").disableDeparturePlan, "Disable schedule");
  assert.equal(h.getTexts("nl").disableDeparturePlan, "Schema uitschakelen");
  assert.equal(h.CONFIRM_ACTIONS.disable_departure_schedule, true);

  // (a) dep-summary rows use nextDeparture ("Prossima partenza"/"Next departure") + onCar ("Su auto"/"On car") while Overview mOdoCard fallback keeps nextDeparture
  const hassOverviewAndDep = makeFullHass({
    "sensor.lepas_odometer": null,
    "sensor.lepas_scheduled_departure": makeState("sensor.lepas_scheduled_departure", "06:35", {
      attiva: true,
      orario: "06:35",
      giorni: [5],
      synced_with_ha: true,
      has_pending_changes: true,
    }),
    "button.lepas_apply_departure_schedule": makeState("button.lepas_apply_departure_schedule", "unknown"),
  }, "it");
  const cardIt = createCard({ layout: "compact", default_tab: "overview" }, hassOverviewAndDep);
  const depSummaryRows = cardIt.shadowRoot.querySelectorAll('[data-bind="depSurface"] .dep-summary .dep-summary-row');
  assert.equal(depSummaryRows.length, 2);
  assert.equal(depSummaryRows[0].querySelector(".meta-inline span").textContent, "Prossima partenza");
  assert.equal(depSummaryRows[1].querySelector(".meta-inline span").textContent, "Su auto");
  assert.equal(cardIt.shadowRoot.querySelector('[data-bind="mOdoLbl"]').textContent, "Prossima partenza");

  const cardEn = createCard({ layout: "compact", default_tab: "overview" }, makeFullHass({
    "sensor.lepas_odometer": null,
    "sensor.lepas_scheduled_departure": makeState("sensor.lepas_scheduled_departure", "06:35", {
      attiva: true,
      orario: "06:35",
      giorni: [5],
      synced_with_ha: true,
      has_pending_changes: true,
    }),
    "button.lepas_apply_departure_schedule": makeState("button.lepas_apply_departure_schedule", "unknown"),
  }, "en"));
  const depSummaryRowsEn = cardEn.shadowRoot.querySelectorAll('[data-bind="depSurface"] .dep-summary .dep-summary-row');
  assert.equal(depSummaryRowsEn[0].querySelector(".meta-inline span").textContent, "Next departure");
  assert.equal(depSummaryRowsEn[1].querySelector(".meta-inline span").textContent, "On car");
  assert.equal(cardEn.shadowRoot.querySelector('[data-bind="mOdoLbl"]').textContent, "Next departure");

  // (b) has_pending_changes: true (even when synced_with_ha: true) + haHasActiveDep -> "Applica su auto"
  const applyBtn = cardIt.shadowRoot.querySelector('[data-bind="applyDepBtn"]');
  assert.ok(applyBtn);
  assert.equal(applyBtn.hidden, false);
  assert.equal(applyBtn.classList.contains("hidden"), false);
  assert.equal(applyBtn.classList.contains("is-primary"), true);
  assert.equal(applyBtn.getAttribute("data-action-id"), "apply_departure_schedule");
  assert.ok(applyBtn.textContent.includes("Applica su auto"));

  // (c) has_pending_changes: false && synced_with_ha: true && carActive && haHasActiveDep -> "Disattiva piano" + lepas.disable_departure_schedule
  const hassSynced = makeFullHass({
    "sensor.lepas_scheduled_departure": makeState("sensor.lepas_scheduled_departure", "06:35", {
      attiva: true,
      orario: "06:35",
      giorni: [5],
      synced_with_ha: true,
      has_pending_changes: false,
    }),
    "button.lepas_apply_departure_schedule": makeState("button.lepas_apply_departure_schedule", "unknown"),
  }, "it");
  for (const ent of Object.values(hassSynced.entities)) {
    ent.config_entry_id = "entry_dep_123";
  }
  const card3State = createCard({ layout: "compact", default_tab: "charging" }, hassSynced);
  const btn3 = card3State.shadowRoot.querySelector('[data-bind="applyDepBtn"]');
  assert.equal(btn3.hidden, false);
  assert.equal(btn3.classList.contains("hidden"), false);
  assert.equal(btn3.classList.contains("is-primary"), false);
  assert.equal(btn3.getAttribute("data-action-id"), "disable_departure_schedule");
  assert.equal(btn3.getAttribute("data-confirm-key"), "disable_departure_schedule");
  assert.ok(btn3.textContent.includes("Disattiva piano"));

  const dlg = card3State.shadowRoot.querySelector('dialog[data-bind="confirmDialog"]');
  btn3.click();
  assert.equal(hassSynced.calls.length, 0, "Confirmation dialog must block immediate disable service call");
  assert.equal(dlg.open, true);
  assert.equal(card3State.shadowRoot.querySelector('[data-bind="confirmDialogAction"]').textContent, "Disattiva piano");
  card3State.shadowRoot.querySelector('[data-dialog-action="confirm"]').click();
  await Promise.resolve();
  assert.equal(dlg.open, false);
  assert.deepEqual(hassSynced.calls[0], {
    domain: "lepas",
    service: "disable_departure_schedule",
    data: { entry_id: "entry_dep_123" },
  });

  // (c2) !haHasActiveDep && carActive && has_pending_changes: true -> "Disattiva piano" (disable_departure_schedule)
  card3State.disconnectedCallback();
  card3State.connectedCallback();
  card3State.hass = makeFullHass({
    "switch.lepas_quick_departure": makeState("switch.lepas_quick_departure", "off"),
    "switch.lepas_departure_mon_enabled": makeState("switch.lepas_departure_mon_enabled", "off"),
    "switch.lepas_departure_wed_enabled": makeState("switch.lepas_departure_wed_enabled", "off"),
    "switch.lepas_departure_fri_enabled": makeState("switch.lepas_departure_fri_enabled", "off"),
    "sensor.lepas_next_departure": makeState("sensor.lepas_next_departure", "Disattivata", { departure_at: null }),
    "sensor.lepas_scheduled_departure": makeState("sensor.lepas_scheduled_departure", "06:35", {
      attiva: true,
      orario: "06:35",
      giorni: [5],
      synced_with_ha: false,
      has_pending_changes: true,
    }),
    "button.lepas_apply_departure_schedule": makeState("button.lepas_apply_departure_schedule", "unknown"),
  }, "it");
  const btnCarOnly = card3State.shadowRoot.querySelector('[data-bind="applyDepBtn"]');
  assert.equal(btnCarOnly.hidden, false);
  assert.equal(btnCarOnly.classList.contains("hidden"), false);
  assert.equal(btnCarOnly.getAttribute("data-action-id"), "disable_departure_schedule");
  assert.ok(btnCarOnly.textContent.includes("Disattiva piano"));

  // (d) Transition hidden=true <-> hidden=false (and .hidden class synced)
  card3State.hass = makeFullHass({
    "switch.lepas_quick_departure": makeState("switch.lepas_quick_departure", "off"),
    "switch.lepas_departure_mon_enabled": makeState("switch.lepas_departure_mon_enabled", "off"),
    "switch.lepas_departure_wed_enabled": makeState("switch.lepas_departure_wed_enabled", "off"),
    "switch.lepas_departure_fri_enabled": makeState("switch.lepas_departure_fri_enabled", "off"),
    "sensor.lepas_next_departure": makeState("sensor.lepas_next_departure", "Disattivata", { departure_at: null }),
    "sensor.lepas_scheduled_departure": makeState("sensor.lepas_scheduled_departure", "Disattivata", {
      attiva: false,
      synced_with_ha: true,
      has_pending_changes: false,
    }),
    "button.lepas_apply_departure_schedule": makeState("button.lepas_apply_departure_schedule", "unknown"),
  }, "it");
  const btnAfterHide = card3State.shadowRoot.querySelector('[data-bind="applyDepBtn"]');
  assert.equal(btnAfterHide.hidden, true);
  assert.equal(btnAfterHide.classList.contains("hidden"), true);

  card3State.hass = makeFullHass({
    "switch.lepas_departure_fri_enabled": makeState("switch.lepas_departure_fri_enabled", "on"),
    "sensor.lepas_scheduled_departure": makeState("sensor.lepas_scheduled_departure", "Disattivata", {
      attiva: false,
      synced_with_ha: false,
      has_pending_changes: true,
    }),
    "button.lepas_apply_departure_schedule": makeState("button.lepas_apply_departure_schedule", "unknown"),
  }, "it");
  const btnAfterShow = card3State.shadowRoot.querySelector('[data-bind="applyDepBtn"]');
  assert.equal(btnAfterShow.hidden, false);
  assert.equal(btnAfterShow.classList.contains("hidden"), false);
  assert.equal(btnAfterShow.getAttribute("data-action-id"), "apply_departure_schedule");
  assert.ok(btnAfterShow.textContent.includes("Applica su auto"));

  // (e) schedDep absent or unavailable/unknown without TypeError (legacy fallback preserved)
  const cardNoSchedDep = createCard({ layout: "compact", default_tab: "charging" }, makeFullHass({
    "switch.lepas_quick_departure": makeState("switch.lepas_quick_departure", "on"),
    "button.lepas_apply_departure_schedule": makeState("button.lepas_apply_departure_schedule", "unknown"),
  }, "it"));
  const btnNoSched = cardNoSchedDep.shadowRoot.querySelector('[data-bind="applyDepBtn"]');
  assert.equal(btnNoSched.hidden, false);
  assert.equal(btnNoSched.classList.contains("hidden"), false);
  assert.equal(btnNoSched.getAttribute("data-action-id"), "apply_departure_schedule");

  const unavailSchedState = makeState("sensor.lepas_scheduled_departure", "unavailable");
  delete unavailSchedState.attributes;
  const cardUnavailSched = createCard({ layout: "compact", default_tab: "charging" }, makeFullHass({
    "switch.lepas_quick_departure": makeState("switch.lepas_quick_departure", "off"),
    "switch.lepas_departure_mon_enabled": makeState("switch.lepas_departure_mon_enabled", "off"),
    "switch.lepas_departure_wed_enabled": makeState("switch.lepas_departure_wed_enabled", "off"),
    "switch.lepas_departure_fri_enabled": makeState("switch.lepas_departure_fri_enabled", "off"),
    "sensor.lepas_next_departure": makeState("sensor.lepas_next_departure", "Disattivata", { departure_at: null }),
    "sensor.lepas_scheduled_departure": unavailSchedState,
    "button.lepas_apply_departure_schedule": makeState("button.lepas_apply_departure_schedule", "unknown"),
  }, "it"));
  assert.equal(cardUnavailSched.shadowRoot.querySelector('[data-bind="schedDepText"]').textContent, "—");
  const btnUnavail = cardUnavailSched.shadowRoot.querySelector('[data-bind="applyDepBtn"]');
  assert.equal(btnUnavail.hidden, true);
  assert.equal(btnUnavail.classList.contains("hidden"), true);
});

test("v1.25.0 Climate tab car_in_use banner + disabled comfort controls + Plancia-only cmdResultBadge + open_stats always enabled", async () => {
  const h = LepasCard._helpers;
  const tsIso = "2026-11-19T11:13:05Z";
  const climateInUseHass = makeFullHass({
    "climate.lepas_climate": makeState("climate.lepas_climate", "heat_cool", {
      temperature: 23.0,
      min_temp: 16,
      max_temp: 30,
      target_temperature_step: 0.5,
      hvac_modes: ["off", "heat_cool"],
      car_in_use: true,
    }),
    "binary_sensor.lepas_high_voltage_active": makeState("binary_sensor.lepas_high_voltage_active", "on", {
      car_in_use: true,
    }),
    "sensor.lepas_command_result": Object.assign(
      makeState("sensor.lepas_command_result", "Eseguito solo in parte ⚠️ — sedile guida riscaldato (codici 0:95, 4:95)"),
      { last_changed: tsIso }
    ),
  }, "it");

  const card = createCard({ layout: "compact", default_tab: "climate" }, climateInUseHass);
  const cliPanel = card.shadowRoot.querySelector('[data-panel="climate"]');
  assert.ok(cliPanel);

  // Banner visible
  const banner = cliPanel.querySelector('[data-bind="carInUseBanner"]');
  assert.ok(banner);
  assert.equal(banner.hidden, false);
  assert.equal(banner.classList.contains("hidden"), false);
  assert.equal(banner.getAttribute("role"), "status");
  assert.equal(banner.textContent, h.getTexts("it").carInUseBanner);

  // Plancia-only cmdResultBadge (errors stay visible past 5m TTL) and climateCmdBar removed
  const badges = card.shadowRoot.querySelectorAll('[data-bind="cmdResultBadge"]');
  assert.equal(badges.length, 1, "cmdResultBadge must exist only in Overview/Plancia");
  assert.equal(cliPanel.querySelector('[data-bind="climateCmdBar"]'), null, "climateCmdBar must be removed");
  assert.equal(cliPanel.querySelector('[data-bind="cmdResultBadge"]'), null, "Climate panel must not render cmdResultBadge");
  assert.equal(badges[0].classList.contains("hidden"), false);
  assert.equal(badges[0].classList.contains("is-coral"), true);
  assert.equal(badges[0].classList.contains("is-emerald"), false);
  assert.ok(badges[0].textContent.startsWith("Errore invio comando · "));
  assert.ok(badges[0].textContent.endsWith("✕"));

  // AB-LEP-014: [data-action-id="open_stats"] must NEVER be disabled by car_in_use
  const openStatsBtn = card.shadowRoot.querySelector('[data-action-id="open_stats"]');
  assert.ok(openStatsBtn, "Hero stats button [data-action-id='open_stats'] must exist");
  assert.equal(openStatsBtn.disabled, false, "open_stats must remain enabled when car_in_use is true");
  assert.equal(openStatsBtn.classList.contains("is-car-in-use"), false);
  openStatsBtn.click();
  const statsDlg = card.shadowRoot.querySelector('dialog[data-bind="statsDialog"]');
  assert.ok(statsDlg && statsDlg.open, "Clicking open_stats while car_in_use is true must open statsDialog");
  card.shadowRoot.querySelector('[data-dialog-action="close-stats"]').click();
  assert.equal(statsDlg.open, false);

  // All comfort buttons in Climate tab disabled + aria-disabled + .is-car-in-use
  const wideControls = [
    cliPanel.querySelector('[data-bind="climateToggleBtn"]'),
    cliPanel.querySelector('[data-bind="coolAllBtn"]'),
    cliPanel.querySelector('[data-bind="heatAllBtn"]'),
    ...cliPanel.querySelectorAll("[data-defrost-btn]"),
  ];
  const narrowControls = [
    cliPanel.querySelector('[data-action-id="temp_down"]'),
    cliPanel.querySelector('[data-action-id="temp_up"]'),
    ...cliPanel.querySelectorAll('[data-action-id="climate_duration"]'),
    ...cliPanel.querySelectorAll("[data-seat-btn]"),
  ];
  assert.ok(wideControls.length >= 6);
  assert.ok(narrowControls.length >= 10);

  for (const btn of wideControls) {
    assert.ok(btn);
    assert.equal(btn.disabled, true);
    assert.equal(btn.getAttribute("aria-disabled"), "true");
    assert.equal(btn.classList.contains("is-car-in-use"), true);
    assert.equal(btn.getAttribute("data-in-use-label"), "Auto in uso");
  }
  for (const btn of narrowControls) {
    assert.ok(btn);
    assert.equal(btn.disabled, true);
    assert.equal(btn.getAttribute("aria-disabled"), "true");
    assert.equal(btn.classList.contains("is-car-in-use"), true);
    assert.equal(btn.getAttribute("data-in-use-label"), null);
  }

  // Clicks on disabled comfort buttons must emit zero service calls
  for (const btn of [...wideControls, ...narrowControls]) {
    btn.click();
  }
  await Promise.resolve();
  assert.equal(climateInUseHass.calls.length, 0, "Disabled climate controls must ignore clicks");

  // Also works when car_in_use: true comes only from binary_sensor.lepas_high_voltage_active
  const hvOnlyCard = createCard({ layout: "compact", default_tab: "climate" }, makeFullHass({
    "binary_sensor.lepas_high_voltage_active": makeState("binary_sensor.lepas_high_voltage_active", "on", {
      car_in_use: true,
    }),
  }, "en"));
  const hvBanner = hvOnlyCard.shadowRoot.querySelector('[data-bind="carInUseBanner"]');
  assert.equal(hvBanner.hidden, false);
  const hvToggle = hvOnlyCard.shadowRoot.querySelector('[data-bind="climateToggleBtn"]');
  assert.equal(hvToggle.disabled, true);
  assert.equal(hvToggle.getAttribute("data-in-use-label"), "Car in use");
  assert.equal(hvOnlyCard.shadowRoot.querySelector('[data-action-id="temp_up"]').disabled, true);

  // Transition car_in_use: true -> false on the SAME rendered instance restores all controls
  const parkedHass = makeFullHass({
    "climate.lepas_climate": makeState("climate.lepas_climate", "off", {
      temperature: 21.0,
      min_temp: 16,
      max_temp: 30,
      target_temperature_step: 0.5,
      hvac_modes: ["off", "heat_cool"],
      car_in_use: false,
    }),
    "binary_sensor.lepas_high_voltage_active": makeState("binary_sensor.lepas_high_voltage_active", "off", {
      car_in_use: false,
    }),
    "sensor.lepas_command_result": makeState("sensor.lepas_command_result", "unavailable"),
  }, "it");
  card.hass = parkedHass;

  assert.equal(banner.hidden, true);
  assert.equal(banner.classList.contains("hidden"), true);
  assert.equal(badges[0].classList.contains("hidden"), true);
  for (const btn of [...wideControls, ...narrowControls]) {
    assert.equal(btn.disabled, false);
    assert.equal(btn.getAttribute("aria-disabled"), "false");
    assert.equal(btn.classList.contains("is-car-in-use"), false);
    assert.equal(btn.getAttribute("data-in-use-label"), null);
  }

  // Clicks work again after car_in_use transitions to false
  cliPanel.querySelector('[data-bind="climateToggleBtn"]').click();
  cliPanel.querySelector('[data-seat-btn="driver_heat"]').click();
  await Promise.resolve();
  assert.equal(parkedHass.calls.length, 2);
  assert.deepEqual(parkedHass.calls[0], {
    domain: "climate",
    service: "set_hvac_mode",
    data: { entity_id: "climate.lepas_climate", hvac_mode: "heat_cool" },
  });
  assert.deepEqual(parkedHass.calls[1], {
    domain: "switch",
    service: "turn_on",
    data: { entity_id: "switch.lepas_driver_seat_heating" },
  });
});

test("v1.25.0 Departure UX Option 1: Prossima partenza + Su auto states (Sincronizzata / Da applicare / Disattivata)", async () => {
  // 1. Synced state
  const card = createCard({ layout: "compact", default_tab: "charging" }, makeFullHass({
    "sensor.lepas_next_departure": makeState("sensor.lepas_next_departure", "Oggi 13:25 (clima 13:10)", {
      departure_at: "2026-11-19T13:25:00+01:00",
    }),
    "sensor.lepas_scheduled_departure": makeState("sensor.lepas_scheduled_departure", "13:25", {
      attiva: true,
      orario: "13:25",
      giorni: [4],
      has_pending_changes: false,
      synced_with_ha: true,
    }),
  }, "it"));

  const depRows = card.shadowRoot.querySelectorAll('[data-bind="depSurface"] .dep-summary .dep-summary-row');
  assert.equal(depRows.length, 2);
  assert.equal(depRows[0].querySelector(".meta-inline span").textContent, "Prossima partenza");
  assert.equal(depRows[1].querySelector(".meta-inline span").textContent, "Su auto");

  const nextEl = card.shadowRoot.querySelector('[data-bind="nextDepText"]');
  const schedEl = card.shadowRoot.querySelector('[data-bind="schedDepText"]');
  assert.equal(nextEl.textContent, "Oggi 13:25 (clima 13:10)");
  assert.equal(schedEl.textContent, "Sincronizzata");
  assert.equal(schedEl.classList.contains("is-emerald"), true);
  assert.equal(schedEl.classList.contains("is-amber"), false);

  // 2. Pending with car active -> amber "Da applicare (sull'auto ora: <Giorno> 06:35)" and .is-emerald reset
  const isoToday = new Date().getDay() === 0 ? 7 : new Date().getDay();
  const farWeekday = ((isoToday - 1 + 3) % 7) + 1;
  const farDayLabel = LepasCard._helpers.getTexts("it").dayNames[["mon", "tue", "wed", "thu", "fri", "sat", "sun"][farWeekday - 1]];
  card.hass = makeFullHass({
    "sensor.lepas_next_departure": makeState("sensor.lepas_next_departure", "Oggi 13:25 (clima 13:10)", {
      departure_at: "2026-11-19T13:25:00+01:00",
    }),
    "sensor.lepas_scheduled_departure": makeState("sensor.lepas_scheduled_departure", "06:35", {
      attiva: true,
      orario: "06:35",
      giorni: [farWeekday],
      has_pending_changes: true,
      synced_with_ha: false,
    }),
  }, "it");
  assert.equal(schedEl.textContent, `Da applicare (sull'auto ora: ${farDayLabel} 06:35)`);
  assert.equal(schedEl.classList.contains("is-amber"), true);
  assert.equal(schedEl.classList.contains("is-emerald"), false);

  // 3. Pending with car off -> amber "Da applicare (sull'auto ora: spenta)"
  card.hass = makeFullHass({
    "sensor.lepas_next_departure": makeState("sensor.lepas_next_departure", "Oggi 13:25 (clima 13:10)", {
      departure_at: "2026-11-19T13:25:00+01:00",
    }),
    "sensor.lepas_scheduled_departure": makeState("sensor.lepas_scheduled_departure", "Disattivata", {
      attiva: false,
      has_pending_changes: true,
      synced_with_ha: false,
    }),
  }, "it");
  assert.equal(schedEl.textContent, "Da applicare (sull'auto ora: spenta)");
  assert.equal(schedEl.classList.contains("is-amber"), true);
  assert.equal(schedEl.classList.contains("is-emerald"), false);

  // 4. All off -> "Disattivata" on both rows, no emerald/amber class
  card.hass = makeFullHass({
    "switch.lepas_quick_departure": makeState("switch.lepas_quick_departure", "off"),
    "switch.lepas_departure_mon_enabled": makeState("switch.lepas_departure_mon_enabled", "off"),
    "switch.lepas_departure_wed_enabled": makeState("switch.lepas_departure_wed_enabled", "off"),
    "switch.lepas_departure_fri_enabled": makeState("switch.lepas_departure_fri_enabled", "off"),
    "sensor.lepas_next_departure": makeState("sensor.lepas_next_departure", "Disattivata", {
      departure_at: null,
    }),
    "sensor.lepas_scheduled_departure": makeState("sensor.lepas_scheduled_departure", "Disattivata", {
      attiva: false,
      has_pending_changes: false,
      synced_with_ha: true,
    }),
  }, "it");
  assert.equal(nextEl.textContent, "Disattivata");
  assert.equal(schedEl.textContent, "Disattivata");
  assert.equal(schedEl.classList.contains("is-emerald"), false);
  assert.equal(schedEl.classList.contains("is-amber"), false);

  // 5. EN & NL localization spot checks
  const enCard = createCard({ layout: "compact", default_tab: "charging" }, makeFullHass({
    "sensor.lepas_scheduled_departure": makeState("sensor.lepas_scheduled_departure", "06:35", {
      attiva: true,
      orario: "06:35",
      has_pending_changes: false,
      synced_with_ha: true,
    }),
  }, "en"));
  const enRows = enCard.shadowRoot.querySelectorAll('[data-bind="depSurface"] .dep-summary .dep-summary-row');
  assert.equal(enRows[0].querySelector(".meta-inline span").textContent, "Next departure");
  assert.equal(enRows[1].querySelector(".meta-inline span").textContent, "On car");
  assert.equal(enCard.shadowRoot.querySelector('[data-bind="schedDepText"]').textContent, "Synced");

  const nlCard = createCard({ layout: "compact", default_tab: "charging" }, makeFullHass({
    "sensor.lepas_scheduled_departure": makeState("sensor.lepas_scheduled_departure", "Disattivata", {
      attiva: false,
      has_pending_changes: true,
      synced_with_ha: false,
    }),
  }, "nl"));
  const nlRows = nlCard.shadowRoot.querySelectorAll('[data-bind="depSurface"] .dep-summary .dep-summary-row');
  assert.equal(nlRows[0].querySelector(".meta-inline span").textContent, "Volgend vertrek");
  assert.equal(nlRows[1].querySelector(".meta-inline span").textContent, "In auto");
  assert.equal(nlCard.shadowRoot.querySelector('[data-bind="schedDepText"]').textContent, "Toepassen (nu in auto: uit)");

  const enFarDayLabel = LepasCard._helpers.getTexts("en").dayNames[["mon", "tue", "wed", "thu", "fri", "sat", "sun"][farWeekday - 1]];
  const enPendingCard = createCard({ layout: "compact", default_tab: "charging" }, makeFullHass({
    "sensor.lepas_scheduled_departure": makeState("sensor.lepas_scheduled_departure", "06:35", {
      attiva: true,
      orario: "06:35",
      giorni: [farWeekday],
      has_pending_changes: true,
      synced_with_ha: false,
    }),
  }, "en"));
  assert.equal(
    enPendingCard.shadowRoot.querySelector('[data-bind="schedDepText"]').textContent,
    `To apply (on car now: ${enFarDayLabel} 06:35)`,
  );
});

test("resolveSocChargingState distinguishes active AC/DC charging from plugged-in waiting", () => {
  const fn = LepasCard._helpers.resolveSocChargingState;
  assert.equal(typeof fn, "function");

  const helpers = {
    isOn: (ent) => Boolean(ent && ent.s && ent.s.state === "on"),
    num: (s) => {
      if (!s || s.state === "unknown" || s.state === "unavailable") return null;
      const n = Number(s.state);
      return Number.isFinite(n) ? n : null;
    },
    dead: (s) => !s || s.state === "unknown" || s.state === "unavailable",
  };

  // Plugged in & waiting for schedule ("Non in ricarica", switch off) -> NOT charging
  const waiting = fn({
    chgSwitch: { s: makeState("switch.lepas_charging", "off") },
    chgStatus: { s: makeState("sensor.lepas_charging_status", "Non in ricarica") },
    fastPort: { s: makeState("sensor.lepas_fast_charging_port", "Collegata") },
    chgPower: { s: makeState("sensor.lepas_charging_power", "0") },
  }, helpers);
  assert.deepEqual(waiting, { isCharging: false, isFast: false, mode: "none" });

  // Charge completed -> NOT charging
  const completed = fn({
    chgSwitch: { s: makeState("switch.lepas_charging", "off") },
    chgStatus: { s: makeState("sensor.lepas_charging_status", "Ricarica completata") },
    fastPort: { s: makeState("sensor.lepas_fast_charging_port", "Collegata (ricarica rapida)") },
  }, helpers);
  assert.deepEqual(completed, { isCharging: false, isFast: false, mode: "none" });

  // Italian active normal AC charging
  const acIt = fn({
    chgSwitch: { s: makeState("switch.lepas_charging", "off") },
    chgStatus: { s: makeState("sensor.lepas_charging_status", "In ricarica") },
    fastPort: { s: makeState("sensor.lepas_fast_charging_port", "Scollegata") },
    hvVolt: { s: makeState("sensor.lepas_hv_battery_voltage", "380") },
    hvCurr: { s: makeState("sensor.lepas_hv_battery_current", "16") },
  }, helpers);
  assert.deepEqual(acIt, { isCharging: true, isFast: false, mode: "normal" });

  // Fast DC charging via fastPort "Collegata (ricarica rapida)"
  const dcPort = fn({
    chgSwitch: { s: makeState("switch.lepas_charging", "on") },
    chgStatus: { s: makeState("sensor.lepas_charging_status", "In ricarica") },
    fastPort: { s: makeState("sensor.lepas_fast_charging_port", "Collegata (ricarica rapida)") },
  }, helpers);
  assert.deepEqual(dcPort, { isCharging: true, isFast: true, mode: "fast" });

  // Fast DC charging via high power >= 15 kW fallback
  const dcPower = fn({
    chgSwitch: { s: makeState("switch.lepas_charging", "on") },
    chgStatus: { s: makeState("sensor.lepas_charging_status", "Charging") },
    fastPort: { s: makeState("sensor.lepas_fast_charging_port", "Connected") },
    chgPower: { s: makeState("sensor.lepas_charging_power", "42.5") },
  }, helpers);
  assert.deepEqual(dcPower, { isCharging: true, isFast: true, mode: "fast" });
});

test("SoC ring animates only during active charging, differentiates AC/DC, and resets cleanly", () => {
  // 1. Plugged in & waiting ("Non in ricarica", switch off) -> static ring
  const card = createCard({ layout: "compact" }, makeFullHass({
    "switch.lepas_charging": makeState("switch.lepas_charging", "off"),
    "sensor.lepas_charging_status": makeState("sensor.lepas_charging_status", "Non in ricarica"),
    "sensor.lepas_charging_power": makeState("sensor.lepas_charging_power", "0"),
    "sensor.lepas_fast_charging_port": makeState("sensor.lepas_fast_charging_port", "Collegata"),
  }, "it"));
  const socBtn = card.shadowRoot.querySelector('[data-bind="socBtn"]');
  const socRing = card.shadowRoot.querySelector("[data-soc-ring]");
  const socPulse = card.shadowRoot.querySelector('[data-bind="socPulse"]');
  const socModeSlide = card.shadowRoot.querySelector('[data-bind="socModeSlide"]');
  const socModeLbl = card.shadowRoot.querySelector('[data-bind="socModeLbl"]');
  const socChgIco = card.shadowRoot.querySelector('[data-bind="socChgIco"]');
  const socText = card.shadowRoot.querySelector('[data-bind="socText"]');
  const socProg = card.shadowRoot.querySelector('[data-bind="socProgress"]');
  const heroBadge = card.shadowRoot.querySelector('[data-bind="heroStateBadge"]');

  assert.ok(socBtn && socRing && socPulse && socModeSlide && socModeLbl && socChgIco && socText && socProg && heroBadge);
  assert.notEqual(socRing.getAttribute("r"), socPulse.getAttribute("r"), "Outer SoC ring and inner charging pulse ring must have distinct radii");
  assert.equal(socText.textContent, "78%");
  assert.equal(socBtn.classList.contains("is-charging"), false);
  assert.equal(socBtn.classList.contains("is-fast-charge"), false);
  assert.equal(socPulse.classList.contains("hidden"), true);
  assert.equal(socModeSlide.classList.contains("hidden"), true);
  assert.equal(socChgIco.classList.contains("hidden"), true);
  assert.equal(heroBadge.classList.contains("hidden"), true);

  // 2. Active normal AC charging ("In ricarica")
  card.hass = makeFullHass({
    "switch.lepas_charging": makeState("switch.lepas_charging", "off"),
    "sensor.lepas_charging_status": makeState("sensor.lepas_charging_status", "In ricarica"),
    "sensor.lepas_charging_power": makeState("sensor.lepas_charging_power", "6.6"),
    "sensor.lepas_fast_charging_port": makeState("sensor.lepas_fast_charging_port", "Scollegata"),
  }, "it");
  assert.equal(socBtn.classList.contains("is-charging"), true);
  assert.equal(socBtn.classList.contains("is-fast-charge"), false);
  assert.equal(socPulse.classList.contains("hidden"), false);
  assert.equal(socModeSlide.classList.contains("hidden"), false);
  assert.equal(socModeLbl.textContent, "AC");
  assert.equal(socChgIco.classList.contains("hidden"), false);
  assert.equal(heroBadge.classList.contains("hidden"), false);
  assert.match(heroBadge.textContent || "", /^In carica/);
  assert.match(socBtn.getAttribute("aria-label") || "", /78%.*AC/);
  assert.equal(socProg.getAttribute("aria-label"), socBtn.getAttribute("aria-label"));

  // 3. Switch to active fast DC charging on same card instance
  card.hass = makeFullHass({
    "switch.lepas_charging": makeState("switch.lepas_charging", "on"),
    "sensor.lepas_charging_status": makeState("sensor.lepas_charging_status", "In ricarica"),
    "sensor.lepas_charging_power": makeState("sensor.lepas_charging_power", "45.0"),
    "sensor.lepas_fast_charging_port": makeState("sensor.lepas_fast_charging_port", "Collegata (ricarica rapida)"),
  }, "it");
  assert.equal(socBtn.classList.contains("is-charging"), true);
  assert.equal(socBtn.classList.contains("is-fast-charge"), true);
  assert.equal(socModeLbl.textContent, "DC");
  assert.match(socBtn.getAttribute("aria-label") || "", /78%.*DC/);

  // 4. Unplugged -> clean rollback on same rendered DOM
  card.hass = makeFullHass({
    "binary_sensor.lepas_charging_cable": makeState("binary_sensor.lepas_charging_cable", "off"),
    "switch.lepas_charging": makeState("switch.lepas_charging", "off"),
    "sensor.lepas_charging_status": makeState("sensor.lepas_charging_status", "Non in ricarica"),
    "sensor.lepas_charging_power": makeState("sensor.lepas_charging_power", "0"),
    "sensor.lepas_fast_charging_port": makeState("sensor.lepas_fast_charging_port", "Scollegata"),
  }, "it");
  assert.equal(socBtn.classList.contains("is-charging"), false);
  assert.equal(socBtn.classList.contains("is-fast-charge"), false);
  assert.equal(socPulse.classList.contains("hidden"), true);
  assert.equal(socModeSlide.classList.contains("hidden"), true);
  assert.equal(socChgIco.classList.contains("hidden"), true);
  assert.equal(socBtn.getAttribute("aria-label"), "78%");
  assert.equal(socProg.getAttribute("aria-label"), "78%");

  // 5. EN & NL localized aria-label checks
  const enCard = createCard({ layout: "compact" }, makeFullHass({}, "en"));
  assert.equal(enCard.shadowRoot.querySelector('[data-bind="socBtn"]').getAttribute("aria-label"), "78% · Charging (AC)");
  const nlCard = createCard({ layout: "compact" }, makeFullHass({
    "sensor.lepas_fast_charging_port": makeState("sensor.lepas_fast_charging_port", "Collegata (ricarica rapida)"),
  }, "nl"));
  assert.equal(nlCard.shadowRoot.querySelector('[data-bind="socBtn"]').getAttribute("aria-label"), "78% · Snelladen (DC)");

  // 6. CSS contract: GPU keyframes & reduced-motion static fallback
  const styleEl = card.shadowRoot.querySelector("style");
  const cssText = styleEl ? styleEl.textContent : "";
  assert.match(cssText, /@keyframes lp-soc-slide/);
  assert.match(cssText, /@keyframes lp-soc-pulse/);
  assert.match(cssText, /prefers-reduced-motion:\s*no-preference[\s\S]*?\.soc-btn\.is-charging\s+\.soc-ring-pulse/);
  assert.match(cssText, /prefers-reduced-motion:\s*no-preference[\s\S]*?\.soc-btn\.is-charging\s+\.soc-track/);
  assert.match(cssText, /prefers-reduced-motion:\s*reduce[\s\S]*?\.soc-mode-slide[\s\S]*?\.soc-chg-ico:not\(\.hidden\)/);
});

test("SoC outer percentage ring applies per-instance SVG gradients across OK, warn, low, and charging states", () => {
  const cardA = createCard({ layout: "compact" }, makeFullHass({
    "switch.lepas_charging": makeState("switch.lepas_charging", "off"),
    "sensor.lepas_charging_status": makeState("sensor.lepas_charging_status", "Non in ricarica"),
    "sensor.lepas_charging_power": makeState("sensor.lepas_charging_power", "0"),
    "sensor.lepas_battery": makeState("sensor.lepas_battery", "78"),
  }, "it"));
  const cardB = createCard({ layout: "compact" }, makeFullHass({}, "it"));

  const svgA = cardA.shadowRoot.querySelector("svg.soc-svg");
  const svgB = cardB.shadowRoot.querySelector("svg.soc-svg");
  const ringA = cardA.shadowRoot.querySelector("[data-soc-ring]");
  assert.ok(svgA && svgB && ringA);

  const gradsA = svgA.querySelectorAll("defs linearGradient");
  const gradsB = svgB.querySelectorAll("defs linearGradient");
  assert.equal(gradsA.length, 3, "SoC SVG must define ok, warn, and low linearGradients");
  assert.notEqual(gradsA[0].getAttribute("id"), gradsB[0].getAttribute("id"), "Gradient IDs must be unique per card instance");
  for (const g of gradsA) {
    assert.ok(g.querySelectorAll("stop").length >= 2, "Each SoC gradient must define at least 2 color stops");
  }

  const okId = gradsA[0].getAttribute("id");
  const warnId = gradsA[1].getAttribute("id");
  const lowId = gradsA[2].getAttribute("id");
  assert.equal(ringA.getAttribute("stroke"), `url(#${okId})`);

  // Warning range (16..30% when not charging)
  cardA.hass = makeFullHass({
    "switch.lepas_charging": makeState("switch.lepas_charging", "off"),
    "sensor.lepas_charging_status": makeState("sensor.lepas_charging_status", "Non in ricarica"),
    "sensor.lepas_charging_power": makeState("sensor.lepas_charging_power", "0"),
    "sensor.lepas_battery": makeState("sensor.lepas_battery", "24"),
  }, "it");
  assert.equal(ringA.getAttribute("stroke"), `url(#${warnId})`);
  assert.equal(ringA.classList.contains("is-warn"), true);

  // Low range (<= 15% when not charging)
  cardA.hass = makeFullHass({
    "switch.lepas_charging": makeState("switch.lepas_charging", "off"),
    "sensor.lepas_charging_status": makeState("sensor.lepas_charging_status", "Non in ricarica"),
    "sensor.lepas_charging_power": makeState("sensor.lepas_charging_power", "0"),
    "sensor.lepas_battery": makeState("sensor.lepas_battery", "12"),
  }, "it");
  assert.equal(ringA.getAttribute("stroke"), `url(#${lowId})`);
  assert.equal(ringA.classList.contains("is-low"), true);

  // Active charging at 12% restores OK gradient
  cardA.hass = makeFullHass({
    "switch.lepas_charging": makeState("switch.lepas_charging", "on"),
    "sensor.lepas_charging_status": makeState("sensor.lepas_charging_status", "In ricarica"),
    "sensor.lepas_charging_power": makeState("sensor.lepas_charging_power", "6.6"),
    "sensor.lepas_battery": makeState("sensor.lepas_battery", "12"),
  }, "it");
  assert.equal(ringA.getAttribute("stroke"), `url(#${okId})`);
  assert.equal(ringA.classList.contains("is-low"), false);
});

test("Horizontal 2-column Cockpit places Hero+Overview on left, 3-tab operational switcher on right, hides duplicate quick actions, and toggles schedules without rebuild", () => {
  const h = LepasCard._helpers;
  const card = createCard({ layout: "cockpit", default_tab: "overview" }, makeFullHass({
    "switch.lepas_automatic_updates": null,
    "binary_sensor.lepas_high_voltage_active": makeState("binary_sensor.lepas_high_voltage_active", "on", { car_in_use: true }),
    "climate.lepas_climate": makeState("climate.lepas_climate", "off", { car_in_use: true }),
  }, "it"));
  const root = card.shadowRoot;
  const cssText = root.querySelector("style").textContent;

  // Desktop 2-column split (auto >= 680px, cockpit >= 560px) in @container and @supports not fallback, with equal-height stretch
  const idx680 = cssText.indexOf("@container (min-width: 680px)");
  const idx340 = cssText.indexOf("@container (max-width: 340px)", idx680);
  assert.ok(idx680 >= 0 && idx340 > idx680);
  const block680 = cssText.slice(idx680, idx340);
  assert.ok(block680.includes('ha-card[data-layout="auto"] .cockpit-grid { display: grid; grid-template-columns: minmax(0, 0.92fr) minmax(0, 1.12fr); align-items: stretch; }'));
  assert.ok(block680.includes('ha-card[data-layout="auto"] .tabs-bar [data-tab="overview"] { display: none; }'));
  assert.ok(block680.includes('ha-card[data-layout="auto"] .quick-actions-surface { display: none; }'));
  assert.ok(block680.includes('ha-card[data-layout="auto"] .cockpit-wake-btn { display: inline-flex; }'));
  assert.ok(block680.includes('ha-card[data-layout="auto"] .panel[data-panel="charging"] > .schedule-panels-stack { flex: 1; }'));

  const idxSupports = cssText.indexOf("@supports not (container-type: inline-size)");
  const idxMotion = cssText.indexOf("@media (prefers-reduced-motion: no-preference)");
  assert.ok(idxSupports >= 0 && idxMotion > idxSupports);
  const blockSupports = cssText.slice(idxSupports, idxMotion);
  assert.ok(blockSupports.includes("@media (min-width: 560px)"));
  assert.ok(blockSupports.includes("@media (min-width: 680px)"));
  assert.ok(blockSupports.includes('ha-card[data-layout="auto"] .cockpit-grid { display: grid; grid-template-columns: minmax(0, 0.92fr) minmax(0, 1.12fr); align-items: stretch; }'));
  assert.ok(blockSupports.includes('ha-card[data-layout="auto"] .quick-actions-surface { display: none; }'));
  assert.ok(cssText.includes('ha-card[data-layout="cockpit"] .tabs-bar [data-tab="overview"] { display: none; }'));

  // Shared global rules: quick-actions stay visible on mobile, schedule switcher + equal-height grid stack work across mobile & desktop
  const beforeDesktop = cssText.slice(0, cssText.indexOf('ha-card[data-layout="cockpit"]'));
  assert.ok(!/^\s*\.quick-actions-surface\s*\{\s*display:\s*none/m.test(beforeDesktop));
  assert.ok(!/\.is-schedule-hidden\s*\{\s*display:\s*none/m.test(cssText));
  assert.ok(beforeDesktop.includes(".schedule-switcher { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }"));
  assert.ok(beforeDesktop.includes(".schedule-switcher.has-3-tabs { grid-template-columns: repeat(3, minmax(0, 1fr)); }"));
  assert.ok(beforeDesktop.includes(".sched-tab-dot { width: 7px; height: 7px; border-radius: 999px; background: var(--lp-emerald); flex-shrink: 0; }"));
  assert.ok(beforeDesktop.includes(".quick-dep-note { margin: 0; font-size: 0.74rem; line-height: 1.35; color: var(--lp-text-secondary); }"));
  assert.ok(beforeDesktop.includes(".schedule-panels-stack { display: grid; grid-template-columns: minmax(0, 1fr); }"));
  assert.ok(beforeDesktop.includes(".schedule-panels-stack > [data-schedule-panel] { grid-area: 1 / 1; min-width: 0; }"));
  assert.ok(beforeDesktop.includes(".is-schedule-hidden { visibility: hidden; pointer-events: none; }"));
  assert.ok(beforeDesktop.includes('.panel[data-panel="charging"] [data-bind="schedChgSurface"] [data-action-id="apply_charging_schedule"] { margin-top: auto; }'));

  // Structural DOM placement: left col holds hero + overview, right col holds tabs-bar + operational panels
  const leftCol = root.querySelector(".cockpit-left");
  const rightCol = root.querySelector(".cockpit-right");
  assert.ok(leftCol && rightCol);
  assert.ok(leftCol.querySelector(".hero-region"));
  assert.ok(leftCol.querySelector('[data-panel="overview"]'));
  assert.ok(rightCol.querySelector(".tabs-bar"));
  assert.ok(rightCol.querySelector('[data-panel="climate"]'));
  assert.ok(rightCol.querySelector('[data-panel="charging"]'));
  assert.ok(rightCol.querySelector('[data-panel="security"]'));

  // When default_tab is "overview", desktop fallback activates Security on the right without losing overview tab state
  const secTab = root.querySelector('[data-tab="security"]');
  const secPanel = root.querySelector('[data-panel="security"]');
  const cliTab = root.querySelector('[data-tab="climate"]');
  const cliPanel = root.querySelector('[data-panel="climate"]');
  const ovTab = root.querySelector('[data-tab="overview"]');
  assert.equal(secTab.classList.contains("is-desktop-fallback"), true);
  assert.equal(secPanel.classList.contains("is-desktop-fallback"), true);
  assert.equal(ovTab.classList.contains("is-active"), true);
  cliTab.click();
  assert.equal(secTab.classList.contains("is-desktop-fallback"), false);
  assert.equal(secPanel.classList.contains("is-desktop-fallback"), false);
  assert.equal(cliTab.classList.contains("is-active"), true);
  assert.equal(cliPanel.classList.contains("is-active"), true);

  // Localized 3-tab schedule switcher toggles without DOM rebuild and obeys WAI-ARIA tabs rules
  const itTexts = h.getTexts("it");
  const schedTablist = root.querySelector(".schedule-switcher");
  const chgBtn = root.querySelector('[data-schedule-tab="charge"]');
  const depBtn = root.querySelector('[data-schedule-tab="departure"]');
  const quickBtn = root.querySelector('[data-schedule-tab="quick"]');
  const chgPanel = root.querySelector('[data-bind="schedChgSurface"]');
  const depPanel = root.querySelector('[data-bind="depSurface"]');
  const quickPanel = root.querySelector('[data-bind="quickDepSurface"]');
  const heroBefore = root.querySelector('[data-bind="heroImg"]');
  assert.ok(schedTablist && chgBtn && depBtn && quickBtn && chgPanel && depPanel && quickPanel && heroBefore);
  assert.equal(schedTablist.classList.contains("has-3-tabs"), true);
  assert.equal(schedTablist.getAttribute("role"), "tablist");
  assert.equal(chgBtn.getAttribute("role"), "tab");
  assert.equal(depBtn.getAttribute("role"), "tab");
  assert.equal(quickBtn.getAttribute("role"), "tab");
  assert.equal(chgBtn.hasAttribute("aria-controls"), false);
  assert.equal(depBtn.hasAttribute("aria-controls"), false);
  assert.equal(quickBtn.hasAttribute("aria-controls"), false);
  assert.ok(chgBtn.textContent.includes(itTexts.scheduledCharging));
  assert.ok(depBtn.textContent.includes(itTexts.departures));
  assert.ok(quickBtn.textContent.includes(itTexts.quickDeparture));
  depBtn.click();
  assert.ok(root.querySelector('[data-bind="heroImg"]') === heroBefore, "Schedule tab toggle must not rebuild shadowRoot");
  assert.equal(chgBtn.getAttribute("aria-selected"), "false");
  assert.equal(depBtn.getAttribute("aria-selected"), "true");
  assert.equal(quickBtn.getAttribute("aria-selected"), "false");
  assert.equal(chgPanel.classList.contains("is-schedule-hidden"), true);
  assert.equal(chgPanel.hasAttribute("inert"), true);
  assert.equal(chgPanel.getAttribute("aria-hidden"), "true");
  assert.equal(depPanel.classList.contains("is-schedule-hidden"), false);
  assert.equal(depPanel.hasAttribute("inert"), false);
  assert.equal(depPanel.getAttribute("aria-hidden"), "false");
  assert.equal(quickPanel.classList.contains("is-schedule-hidden"), true);
  assert.equal(quickPanel.hasAttribute("inert"), true);
  assert.equal(quickPanel.getAttribute("aria-hidden"), "true");
  quickBtn.click();
  assert.equal(quickBtn.getAttribute("aria-selected"), "true");
  assert.equal(depBtn.getAttribute("aria-selected"), "false");
  assert.equal(quickPanel.classList.contains("is-schedule-hidden"), false);
  assert.equal(quickPanel.hasAttribute("inert"), false);
  assert.equal(quickPanel.getAttribute("aria-hidden"), "false");
  assert.equal(depPanel.classList.contains("is-schedule-hidden"), true);
  assert.equal(depPanel.hasAttribute("inert"), true);
  assert.ok(chgPanel.closest(".schedule-panels-stack") === depPanel.closest(".schedule-panels-stack"));
  assert.ok(chgPanel.closest(".schedule-panels-stack") === quickPanel.closest(".schedule-panels-stack"));
  assert.ok(chgPanel.querySelector(".field-subhdr"), "Charge days label must use compact .field-subhdr instead of 44px .field-row");

  // Wake button inside sync surface is gated strictly by wakeBtn and stays exempt from car_in_use gating
  const cockpitWake = root.querySelector('[data-panel="overview"] .btn-row .cockpit-wake-btn');
  assert.ok(cockpitWake);
  assert.equal(cockpitWake.disabled, false);
  assert.equal(cockpitWake.classList.contains("is-car-in-use"), false);
  const noWakeCard = createCard({ layout: "cockpit" }, makeFullHass({ "button.lepas_wake_car": null }, "en"));
  assert.equal(noWakeCard.shadowRoot.querySelector(".cockpit-wake-btn"), null);

  // Single-panel schedule guard (omits switcher, role="tabpanel", and aria-labelledby)
  const cardChargeOnly = createCard({ layout: "cockpit" }, makeFullHass({
    "sensor.lepas_next_departure": null,
    "sensor.lepas_scheduled_departure": null,
    "switch.lepas_quick_departure": null,
    "time.lepas_quick_departure_time": null,
    "number.lepas_quick_departure_preclimate_duration": null,
    "switch.lepas_departure_mon_enabled": null,
    "switch.lepas_departure_tue_enabled": null,
    "switch.lepas_departure_wed_enabled": null,
    "switch.lepas_departure_thu_enabled": null,
    "switch.lepas_departure_fri_enabled": null,
    "switch.lepas_departure_sat_enabled": null,
    "switch.lepas_departure_sun_enabled": null,
    "time.lepas_departure_mon_time": null,
    "time.lepas_departure_tue_time": null,
    "time.lepas_departure_wed_time": null,
    "time.lepas_departure_thu_time": null,
    "time.lepas_departure_fri_time": null,
    "time.lepas_departure_sat_time": null,
    "time.lepas_departure_sun_time": null,
    "select.lepas_departure_climate_mode": null,
    "button.lepas_apply_departure_schedule": null,
    "number.lepas_departure_preclimate_duration": null,
    "switch.lepas_battery_pack_heat": null,
    "time.lepas_battery_pack_heat_time": null,
    "switch.lepas_sync_battery_heat_to_departure": null,
  }, "it"));
  assert.equal(cardChargeOnly.shadowRoot.querySelector(".schedule-switcher"), null);
  const chargeOnlyPanel = cardChargeOnly.shadowRoot.querySelector('[data-schedule-panel="charge"]');
  assert.ok(chargeOnlyPanel);
  assert.equal(chargeOnlyPanel.classList.contains("is-schedule-hidden"), false);
  assert.equal(chargeOnlyPanel.hasAttribute("role"), false);
  assert.equal(chargeOnlyPanel.hasAttribute("aria-labelledby"), false);

  // Compact layout preserves quick actions, overview-extras tab isolation, and 3-tab equal-height schedule switcher on mobile
  const compactCard = createCard({ layout: "compact", show_all: true, default_tab: "climate" }, makeFullHass({}, "it"));
  const cRoot = compactCard.shadowRoot;
  assert.ok(cRoot.querySelector('[data-bind="quickActionsSurface"]'));
  const cSchedSwitcher = cRoot.querySelector(".schedule-switcher");
  const cSchedStack = cRoot.querySelector(".schedule-panels-stack");
  assert.ok(cSchedSwitcher && cSchedStack, "Mobile/compact layout must render 3-tab schedule switcher and equal-height stack");
  assert.equal(cSchedSwitcher.classList.contains("has-3-tabs"), true);
  const cChgPanel = cSchedStack.querySelector('[data-schedule-panel="charge"]');
  const cDepPanel = cSchedStack.querySelector('[data-schedule-panel="departure"]');
  const cQuickPanel = cSchedStack.querySelector('[data-schedule-panel="quick"]');
  assert.ok(cChgPanel && cDepPanel && cQuickPanel);
  assert.equal(cChgPanel.classList.contains("is-schedule-hidden"), false);
  assert.equal(cDepPanel.classList.contains("is-schedule-hidden"), true);
  assert.equal(cDepPanel.hasAttribute("inert"), true);
  assert.equal(cQuickPanel.classList.contains("is-schedule-hidden"), true);
  assert.equal(cQuickPanel.hasAttribute("inert"), true);
  cRoot.querySelector('[data-schedule-tab="departure"]').click();
  assert.equal(cChgPanel.classList.contains("is-schedule-hidden"), true);
  assert.equal(cChgPanel.hasAttribute("inert"), true);
  assert.equal(cDepPanel.classList.contains("is-schedule-hidden"), false);
  assert.equal(cDepPanel.hasAttribute("inert"), false);
  cRoot.querySelector('[data-schedule-tab="quick"]').click();
  assert.equal(cDepPanel.classList.contains("is-schedule-hidden"), true);
  assert.equal(cDepPanel.hasAttribute("inert"), true);
  assert.equal(cQuickPanel.classList.contains("is-schedule-hidden"), false);
  assert.equal(cQuickPanel.hasAttribute("inert"), false);
  const extras = cRoot.querySelector('[data-bind="overviewExtras"]');
  assert.ok(extras);
  assert.equal(extras.closest('[data-panel="overview"]'), null);
  assert.equal(extras.classList.contains("is-active"), false);
  cRoot.querySelector('.tab-btn[data-tab="overview"]').click();
  assert.equal(extras.classList.contains("is-active"), true);
});

test("warnsRow updates incrementally without shadowRoot rebuild and escapes XSS; editor placeholder tracks CARD_VERSION", () => {
  const card = createCard({ layout: "cockpit" }, makeFullHass({}, "it"));
  const root = card.shadowRoot;
  const heroImgBefore = root.querySelector('[data-bind="heroImg"]');
  const warnsRow = root.querySelector('[data-bind="warnsRow"]');
  assert.ok(warnsRow);
  assert.equal(warnsRow.classList.contains("hidden"), true);

  card.hass = makeFullHass({
    "binary_sensor.lepas_tire_warning_front_left": makeState("binary_sensor.lepas_tire_warning_front_left", "on", { friendly_name: "Tire <img src=x onerror=alert(1)>" }),
  }, "it");
  assert.ok(root.querySelector('[data-bind="heroImg"]') === heroImgBefore, "Warning addition must NOT rebuild shadowRoot");
  assert.equal(warnsRow.classList.contains("hidden"), false);
  assert.equal(warnsRow.querySelectorAll(".warn-chip").length, 1);
  assert.ok(!warnsRow.innerHTML.includes("<img"), "Raw <img tag must not appear in warnsRow");
  assert.ok(warnsRow.innerHTML.includes("&lt;img"), "Warning text must be HTML-escaped");

  // Amber warning flag updates incrementally too (door open while locked -> ajarLocked amber warning)
  card.hass = makeFullHass({
    "binary_sensor.lepas_front_left_door": makeState("binary_sensor.lepas_front_left_door", "on"),
  }, "it");
  assert.ok(root.querySelector('[data-bind="heroImg"]') === heroImgBefore, "Amber warning transition must NOT rebuild shadowRoot");
  const amberChips = warnsRow.querySelectorAll(".warn-chip.is-amber");
  assert.equal(amberChips.length, 1);

  card.hass = makeFullHass({
    "binary_sensor.lepas_tire_warning_front_left": makeState("binary_sensor.lepas_tire_warning_front_left", "off"),
    "binary_sensor.lepas_front_left_door": makeState("binary_sensor.lepas_front_left_door", "off"),
  }, "it");
  assert.ok(root.querySelector('[data-bind="heroImg"]') === heroImgBefore, "Warning removal must NOT rebuild shadowRoot");
  assert.equal(warnsRow.classList.contains("hidden"), true);
  assert.equal(warnsRow.querySelectorAll(".warn-chip").length, 0);

  const ed = LepasCard.getConfigElement();
  ed.hass = makeFullHass({}, "it");
  ed.setConfig({ type: "custom:lepas-card" });
  const imgInput = ed.shadowRoot.querySelector('input[data-field="image"]');
  assert.ok(imgInput);
  assert.ok(imgInput.getAttribute("placeholder").includes(`?v=${LepasCard._helpers.CARD_VERSION}`));
});

test("LepasCard Overview omits consSection and Live charging omits fastPortBadge while keeping AC/DC detection", () => {
  const hass = makeFullHass({
    "sensor.lepas_fast_charging_port": makeState("sensor.lepas_fast_charging_port", "Collegata (ricarica rapida)"),
    "sensor.lepas_charging_status": makeState("sensor.lepas_charging_status", "In ricarica"),
  }, "it");
  const card = createCard({ layout: "compact", default_tab: "overview" }, hass);
  const overviewPanel = card.shadowRoot.querySelector('[data-panel="overview"]');
  assert.ok(overviewPanel);
  assert.equal(overviewPanel.querySelector('[data-bind="consSection"]'), null, "LepasCard Overview must not render consSection");
  assert.equal(overviewPanel.querySelector(".cons-section"), null, "LepasCard Overview must not render .cons-section");
  assert.ok(card.shadowRoot.querySelector('dialog[data-bind="statsDialog"] [data-bind="consSection"]'), "Stats modal must host consSection");
  assert.equal(card.shadowRoot.querySelector('[data-bind="fastPortBadge"]'), null, "LepasCard Live charging must not render fastPortBadge");
  assert.equal(card.shadowRoot.querySelector('[data-bind="chgDaysPresetLbl"]'), null, "Scheduled charging must not render chgDaysPresetLbl");

  const socBtn = card.shadowRoot.querySelector('[data-bind="socBtn"]');
  const socModeLbl = card.shadowRoot.querySelector('[data-bind="socModeLbl"]');
  assert.equal(socBtn.classList.contains("is-charging"), true);
  assert.equal(socBtn.classList.contains("is-fast-charge"), true);
  assert.equal(socModeLbl.textContent, "DC");
});

test("LepasCard stats modal consumption section renders EV and Hybrid metrics, dispatches hass-more-info, handles BEV, empty stats and translations", () => {
  // 1. Italian (default makeFullHass) EV + Hybrid values inside statsDialog
  const hassIt = makeFullHass({}, "it");
  const card = createStatsOpenCard({}, hassIt);
  const statsDlg = card.shadowRoot.querySelector('dialog[data-bind="statsDialog"]');
  assert.ok(statsDlg && statsDlg.open, "statsDialog must open via [data-action-id='open_stats']");
  const consSection = statsDlg.querySelector('[data-bind="consSection"]');
  const consEvRow = consSection.querySelector('[data-bind="consEvRow"]');
  const consHybridRow = consSection.querySelector('[data-bind="consHybridRow"]');
  assert.ok(consSection && consEvRow && consHybridRow, "Consumption section and rows must exist inside statsDialog");
  assert.equal(consSection.classList.contains("hidden"), false);
  assert.equal(consEvRow.classList.contains("hidden"), false);
  assert.equal(consHybridRow.classList.contains("hidden"), false);

  assert.equal(statsDlg.querySelector('[data-bind="consEv50Val"]').textContent, "18.2 kWh/100 km");
  assert.equal(statsDlg.querySelector('[data-bind="consEv100Val"]').textContent, "17.45 kWh/100 km");
  assert.equal(statsDlg.querySelector('[data-bind="consEv1000Val"]').textContent, "16.80 kWh/100 km");
  assert.equal(statsDlg.querySelector('[data-bind="consEvStartVal"]').textContent, "16.95 kWh/100 km");
  assert.equal(statsDlg.querySelector('[data-bind="consHyb50Val"]').textContent, "6.4 L/100 km");
  assert.equal(statsDlg.querySelector('[data-bind="consHyb100Val"]').textContent, "6.15 L/100 km");
  assert.equal(statsDlg.querySelector('[data-bind="consHyb1000Val"]').textContent, "5.90 L/100 km");
  assert.equal(statsDlg.querySelector('[data-bind="consHybStartVal"]').textContent, "6.05 L/100 km");

  // 2. Click (including inner child span) and Enter key dispatch hass-more-info with exact entityId
  const moreInfoEvents = [];
  card.addEventListener("hass-more-info", (ev) => {
    moreInfoEvents.push(ev.detail.entityId);
  });
  const ev100Cell = statsDlg.querySelector('[data-bind="consEv100Cell"]');
  const ev100ValSpan = statsDlg.querySelector('[data-bind="consEv100Val"]');
  const hybStartCell = statsDlg.querySelector('[data-bind="consHybStartCell"]');
  assert.equal(ev100Cell.tagName, "DIV");
  assert.equal(ev100Cell.getAttribute("role"), "button");
  assert.equal(ev100Cell.getAttribute("tabindex"), "0");
  assert.equal(ev100Cell.getAttribute("data-e"), "sensor.lepas_ev_consumption_100km");
  assert.equal(hybStartCell.getAttribute("data-e"), "sensor.lepas_hybrid_consumption_from_start");

  ev100ValSpan.click();
  hybStartCell.dispatchEvent(new MiniEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  assert.deepEqual(moreInfoEvents, [
    "sensor.lepas_ev_consumption_100km",
    "sensor.lepas_hybrid_consumption_from_start",
  ]);

  // 3. unknown/unavailable state renders "—" while keeping data-e; missing entity removes data-e and renders "—"
  card.hass = makeFullHass({
    "sensor.lepas_ev_consumption_100km": makeState("sensor.lepas_ev_consumption_100km", "unknown", { unit_of_measurement: "kWh/100 km" }),
    "sensor.lepas_ev_consumption_1000km": null,
  }, "it");
  assert.equal(card.shadowRoot.querySelector('[data-bind="consEv100Val"]').textContent, "—");
  assert.equal(card.shadowRoot.querySelector('[data-bind="consEv100Cell"]').getAttribute("data-e"), "sensor.lepas_ev_consumption_100km");
  const ev1000Cell = card.shadowRoot.querySelector('[data-bind="consEv1000Cell"]');
  assert.equal(card.shadowRoot.querySelector('[data-bind="consEv1000Val"]').textContent, "—");
  assert.equal(ev1000Cell.getAttribute("data-e"), null);
  ev1000Cell.click();
  assert.equal(moreInfoEvents.length, 2, "Clicking missing entity cell without data-e must not fire hass-more-info");

  // 4. BEV case (no hybrid_* and no average_fuel_consumption) hides Hybrid row while keeping EV row visible
  card.hass = makeFullHass({
    "sensor.lepas_average_fuel_consumption": null,
    "sensor.lepas_hybrid_consumption_100km": null,
    "sensor.lepas_hybrid_consumption_1000km": null,
    "sensor.lepas_hybrid_consumption_from_start": null,
  }, "it");
  assert.equal(card.shadowRoot.querySelector('[data-bind="consSection"]').classList.contains("hidden"), false);
  assert.equal(card.shadowRoot.querySelector('[data-bind="consEvRow"]').classList.contains("hidden"), false);
  assert.equal(card.shadowRoot.querySelector('[data-bind="consHybridRow"]').classList.contains("hidden"), true);
  assert.equal(card.shadowRoot.querySelector('[data-bind="consHybridRow"]').hidden, true);

  // No consumption entities at all hides entire consSection
  card.hass = makeFullHass({
    "sensor.lepas_average_energy_consumption": null,
    "sensor.lepas_ev_consumption_100km": null,
    "sensor.lepas_ev_consumption_1000km": null,
    "sensor.lepas_ev_consumption_from_start": null,
    "sensor.lepas_average_fuel_consumption": null,
    "sensor.lepas_hybrid_consumption_100km": null,
    "sensor.lepas_hybrid_consumption_1000km": null,
    "sensor.lepas_hybrid_consumption_from_start": null,
  }, "it");
  assert.equal(card.shadowRoot.querySelector('[data-bind="consSection"]'), null);

  // Neither charging nor consumption sensors renders statsEmptyCard with t.statsNoData
  card.hass = makeFullHass({
    "sensor.lepas_charging_energy_today": null,
    "sensor.lepas_charging_energy_month": null,
    "sensor.lepas_charging_energy_year": null,
    "sensor.lepas_charging_energy_from_start": null,
    "sensor.lepas_average_energy_consumption": null,
    "sensor.lepas_ev_consumption_100km": null,
    "sensor.lepas_ev_consumption_1000km": null,
    "sensor.lepas_ev_consumption_from_start": null,
    "sensor.lepas_average_fuel_consumption": null,
    "sensor.lepas_hybrid_consumption_100km": null,
    "sensor.lepas_hybrid_consumption_1000km": null,
    "sensor.lepas_hybrid_consumption_from_start": null,
  }, "it");
  const emptyCard = card.shadowRoot.querySelector('[data-bind="statsEmptyCard"]');
  assert.ok(emptyCard, "statsEmptyCard must render when no stats sensors exist");
  assert.equal(emptyCard.textContent, LepasCard._helpers.getTexts("it").statsNoData);

  // 5. Translations across it / en / nl and responsive CSS check
  const expectedByLang = {
    it: { title: "Consumi medi", ev: "EV", hybrid: "Carburante", start: "Da inizio" },
    en: { title: "Average consumption", ev: "EV", hybrid: "Fuel", start: "From start" },
    nl: { title: "Gemiddeld verbruik", ev: "EV", hybrid: "Brandstof", start: "Vanaf start" },
  };
  for (const [lang, exp] of Object.entries(expectedByLang)) {
    const locCard = createStatsOpenCard({}, makeFullHass({}, lang));
    const sec = locCard.shadowRoot.querySelector('[data-bind="consSection"]');
    const text = sec.textContent;
    assert.ok(text.includes(exp.title), `[${lang}] missing section title ${exp.title}`);
    assert.ok(text.includes(exp.ev), `[${lang}] missing EV label ${exp.ev}`);
    assert.ok(text.includes(exp.hybrid), `[${lang}] missing Hybrid label ${exp.hybrid}`);
    assert.ok(text.includes("50 km"), `[${lang}] missing 50 km label`);
    assert.ok(text.includes("100 km"), `[${lang}] missing 100 km label`);
    assert.ok(text.includes("1000 km"), `[${lang}] missing 1000 km label`);
    assert.ok(text.includes(exp.start), `[${lang}] missing from-start label ${exp.start}`);
  }

  const css = card.shadowRoot.querySelector("style")?.textContent || "";
  assert.match(css, /\.cons-grid\s*\{[^}]*repeat\(4,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(css, /@container\s*\(max-width:\s*340px\)[\s\S]*?\.cons-grid\s*\{\s*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
});

test("Overview footer refresh buttons stretch evenly across .btn-row and badge stays bounded", () => {
  const card = createCard(
    { layout: "compact", default_tab: "overview" },
    makeFullHass({ "button.lepas_refresh_full_status": makeState("button.lepas_refresh_full_status", "unknown") }, "it"),
  );
  const css = card.shadowRoot.querySelector("style")?.textContent || "";
  assert.match(css, /\.btn-row\s*>\s*\.ctrl-btn\s*\{[^}]*flex:\s*1\b/);
  assert.match(css, /\.badge\s*\{[^}]*max-width:\s*100%/);
  const row = card.shadowRoot.querySelector('[data-panel="overview"] .btn-row');
  assert.ok(row, "Overview refresh .btn-row should exist");
  const btns = row.querySelectorAll("button.ctrl-btn");
  assert.equal(btns.length, 2);
});

test("Overview automatic_updates switch renders 1-tap toggle, reflects ON/OFF state across languages, and omits when absent", async () => {
  const offHass = makeFullHass({ "switch.lepas_automatic_updates": makeState("switch.lepas_automatic_updates", "off") }, "it");
  const offCard = createCard({ layout: "compact", default_tab: "overview" }, offHass);
  const offBtn = offCard.shadowRoot.querySelector('[data-bind="autoUpdatesBtn"]');
  assert.ok(offBtn, "autoUpdatesBtn should render when switch.lepas_automatic_updates exists");
  assert.ok(offBtn.textContent.includes("Aggiornamento auto: OFF"));
  assert.equal(offBtn.getAttribute("aria-pressed"), "false");
  assert.equal(offBtn.classList.contains("is-emerald"), false);
  offBtn.click();
  await Promise.resolve();
  assert.equal(offHass.calls.length, 1);
  assert.deepEqual(offHass.calls[0], { domain: "switch", service: "turn_on", data: { entity_id: "switch.lepas_automatic_updates" } });

  const onHass = makeFullHass({ "switch.lepas_automatic_updates": makeState("switch.lepas_automatic_updates", "on") }, "en");
  const onCard = createCard({ layout: "compact", default_tab: "overview" }, onHass);
  const onBtn = onCard.shadowRoot.querySelector('[data-bind="autoUpdatesBtn"]');
  assert.ok(onBtn.textContent.includes("Auto updates: ON"));
  assert.equal(onBtn.getAttribute("aria-pressed"), "true");
  assert.equal(onBtn.classList.contains("is-emerald"), true);
  onBtn.click();
  await Promise.resolve();
  assert.equal(onHass.calls.length, 1);
  assert.deepEqual(onHass.calls[0], { domain: "switch", service: "turn_off", data: { entity_id: "switch.lepas_automatic_updates" } });

  const nlCard = createCard(
    { layout: "compact", default_tab: "overview" },
    makeFullHass({ "switch.lepas_automatic_updates": makeState("switch.lepas_automatic_updates", "on") }, "nl"),
  );
  assert.ok(nlCard.shadowRoot.querySelector('[data-bind="autoUpdatesBtn"]').textContent.includes("Auto-updates: AAN"));

  const absentCard = createCard({ layout: "compact", default_tab: "overview" }, makeFullHass({}, "it"));
  assert.equal(absentCard.shadowRoot.querySelector('[data-bind="autoUpdatesBtn"]'), null);
});

test("LepasCard stats modal consumption unit toggles switch EV (kWh/100 <-> kWh/km) and Hybrid (L/100 <-> km/L) independently with zero-guard and persistence", () => {
  const store = new Map();
  const prevStorage = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
  };
  try {
    const hass = makeFullHass({}, "it");
    const card = createStatsOpenCard({}, hass);
    const moreInfoIds = [];
    card.addEventListener("hass-more-info", (ev) => moreInfoIds.push(ev.detail.entityId));

    const ev100Btn = card.shadowRoot.querySelector('[data-bind="consEvPer100Btn"]');
    const evKmBtn = card.shadowRoot.querySelector('[data-bind="consEvPerKmBtn"]');
    const hyb100Btn = card.shadowRoot.querySelector('[data-bind="consHybPer100Btn"]');
    const hybKmBtn = card.shadowRoot.querySelector('[data-bind="consHybPerKmBtn"]');
    assert.ok(ev100Btn && evKmBtn && hyb100Btn && hybKmBtn, "Both EV and Hybrid segmented controls must exist");
    assert.equal(ev100Btn.textContent, "kWh/100");
    assert.equal(evKmBtn.textContent, "kWh/km");
    assert.equal(hyb100Btn.textContent, "L/100");
    assert.equal(hybKmBtn.textContent, "km/L");
    assert.equal(ev100Btn.getAttribute("aria-pressed"), "true");
    assert.equal(hyb100Btn.getAttribute("aria-pressed"), "true");

    // Toggle EV only -> Hybrid stays in L/100 km
    ev100Btn.click();
    assert.equal(ev100Btn.getAttribute("aria-pressed"), "true");
    evKmBtn.click();
    assert.equal(moreInfoIds.length, 0, "Clicking unit segment must not trigger hass-more-info");
    assert.equal(evKmBtn.getAttribute("aria-pressed"), "true");
    assert.equal(evKmBtn.classList.contains("is-active"), true);
    assert.equal(ev100Btn.getAttribute("aria-pressed"), "false");
    assert.equal(hyb100Btn.getAttribute("aria-pressed"), "true", "Hybrid must stay independent in L/100 km");
    assert.equal(card.shadowRoot.querySelector('[data-bind="consEv50Val"]').textContent, "0.182 kWh/km");
    assert.equal(card.shadowRoot.querySelector('[data-bind="consEv100Val"]').textContent, "0.175 kWh/km");
    assert.equal(card.shadowRoot.querySelector('[data-bind="consEv1000Val"]').textContent, "0.168 kWh/km");
    assert.equal(card.shadowRoot.querySelector('[data-bind="consEvStartVal"]').textContent, "0.170 kWh/km");
    assert.equal(card.shadowRoot.querySelector('[data-bind="consHyb50Val"]').textContent, "6.4 L/100 km");

    // Toggle Hybrid independently -> km/L
    hybKmBtn.click();
    assert.equal(hybKmBtn.getAttribute("aria-pressed"), "true");
    assert.equal(hybKmBtn.classList.contains("is-active"), true);
    assert.equal(hyb100Btn.getAttribute("aria-pressed"), "false");
    assert.equal(card.shadowRoot.querySelector('[data-bind="consHyb50Val"]').textContent, "15.6 km/L");
    assert.equal(card.shadowRoot.querySelector('[data-bind="consHyb100Val"]').textContent, "16.3 km/L");
    assert.equal(card.shadowRoot.querySelector('[data-bind="consHyb1000Val"]').textContent, "16.9 km/L");
    assert.equal(card.shadowRoot.querySelector('[data-bind="consHybStartVal"]').textContent, "16.5 km/L");

    // Zero fuel consumption must render "—" in km/L mode (no Infinity), while 0 EV renders "0.000 kWh/km"
    card.hass = makeFullHass({
      "sensor.lepas_average_fuel_consumption": makeState("sensor.lepas_average_fuel_consumption", "0", { unit_of_measurement: "L/100 km" }),
      "sensor.lepas_average_energy_consumption": makeState("sensor.lepas_average_energy_consumption", "0", { unit_of_measurement: "kWh/100 km" }),
    }, "it");
    assert.equal(card.shadowRoot.querySelector('[data-bind="consHyb50Val"]').textContent, "—");
    assert.equal(card.shadowRoot.querySelector('[data-bind="consEv50Val"]').textContent, "0.000 kWh/km");

    // Independent persistence across new card instance + reverting Hybrid only
    const card2 = createStatsOpenCard({}, makeFullHass({}, "en"));
    assert.equal(card2.shadowRoot.querySelector('[data-bind="consEvPerKmBtn"]').getAttribute("aria-pressed"), "true");
    assert.equal(card2.shadowRoot.querySelector('[data-bind="consHybPerKmBtn"]').getAttribute("aria-pressed"), "true");
    card2.shadowRoot.querySelector('[data-bind="consHybPer100Btn"]').click();
    assert.equal(card2.shadowRoot.querySelector('[data-bind="consEv50Val"]').textContent, "0.182 kWh/km");
    assert.equal(card2.shadowRoot.querySelector('[data-bind="consHyb50Val"]').textContent, "6.4 L/100 km");
  } finally {
    if (prevStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = prevStorage;
  }
});

test("LepasCard stats modal fuel consumption cells render single metric without electric sub-line", () => {
  const hass = makeFullHass({
    "sensor.lepas_hybrid_consumption_100km": makeState("sensor.lepas_hybrid_consumption_100km", "6.15", {
      unit_of_measurement: "L/100 km",
      electric_consumption_kwh_100km: 2.4,
    }),
  }, "it");
  const card = createStatsOpenCard({}, hass);
  assert.equal(card.shadowRoot.querySelector(".cons-cell-sub"), null);
  assert.equal(card.shadowRoot.querySelector('[data-bind="consHyb100Val"]').textContent, "6.15 L/100 km");
});

test("LepasCard stats modal renders sample-progress subtitles for partial and from-start consumption windows", () => {
  const hass = makeFullHass({
    "sensor.lepas_ev_consumption_100km": makeState("sensor.lepas_ev_consumption_100km", "17.45", {
      unit_of_measurement: "kWh/100 km",
      suggested_display_precision: 2,
      sampled_km: 100,
      window_target_km: 100,
    }),
    "sensor.lepas_ev_consumption_1000km": makeState("sensor.lepas_ev_consumption_1000km", "16.80", {
      unit_of_measurement: "kWh/100 km",
      suggested_display_precision: 2,
      sampled_km: 371.4,
      window_target_km: 1000,
    }),
    "sensor.lepas_ev_consumption_from_start": makeState("sensor.lepas_ev_consumption_from_start", "16.95", {
      unit_of_measurement: "kWh/100 km",
      suggested_display_precision: 2,
      sampled_km: 371.4,
      window_target_km: null,
    }),
    "sensor.lepas_hybrid_consumption_100km": makeState("sensor.lepas_hybrid_consumption_100km", "0.0", {
      unit_of_measurement: "L/100 km",
      suggested_display_precision: 2,
      sampled_km: 37,
      window_target_km: 100,
    }),
    "sensor.lepas_hybrid_consumption_1000km": makeState("sensor.lepas_hybrid_consumption_1000km", "unknown", {
      unit_of_measurement: "L/100 km",
      suggested_display_precision: 2,
      sampled_km: 6,
      window_target_km: 1000,
    }),
    "sensor.lepas_hybrid_consumption_from_start": makeState("sensor.lepas_hybrid_consumption_from_start", "6.05", {
      unit_of_measurement: "L/100 km",
      suggested_display_precision: 2,
      sampled_km: 120,
      window_target_km: null,
    }),
  }, "it");

  const card = createStatsOpenCard({}, hass);
  const root = card.shadowRoot;
  const statsDlg = root.querySelector('dialog[data-bind="statsDialog"]');

  // 1. Exact target reached -> hidden empty subtitle
  const ev100Sub = statsDlg.querySelector('[data-bind="consEv100Sub"]');
  assert.ok(ev100Sub);
  assert.equal(ev100Sub.textContent, "");
  assert.equal(ev100Sub.classList.contains("hidden"), true);

  // 3. Partial 1000 km window -> rounded integer ratio
  const ev1000Sub = statsDlg.querySelector('[data-bind="consEv1000Sub"]');
  assert.ok(ev1000Sub);
  assert.equal(ev1000Sub.textContent, "371/1000 km");
  assert.equal(ev1000Sub.classList.contains("hidden"), false);

  // 4. From-start window (window_target_km: null) -> "<N> km"
  const evStartSub = statsDlg.querySelector('[data-bind="consEvStartSub"]');
  assert.ok(evStartSub);
  assert.equal(evStartSub.textContent, "371 km");
  assert.equal(evStartSub.classList.contains("hidden"), false);

  const hybStartSub = statsDlg.querySelector('[data-bind="consHybStartSub"]');
  assert.ok(hybStartSub);
  assert.equal(hybStartSub.textContent, "120 km");
  assert.equal(hybStartSub.classList.contains("hidden"), false);

  // 5. Hybrid 100 km state "0.0" in km/L mode -> val "—", sub "37/100 km" visible
  root.querySelector('[data-bind="consHybPerKmBtn"]').click();
  assert.equal(statsDlg.querySelector('[data-bind="consHyb100Val"]').textContent, "—");
  const hyb100Sub = statsDlg.querySelector('[data-bind="consHyb100Sub"]');
  assert.ok(hyb100Sub);
  assert.equal(hyb100Sub.textContent, "37/100 km");
  assert.equal(hyb100Sub.classList.contains("hidden"), false);

  // 6a. Hybrid 1000 km state "unknown" with sampled_km: 6 -> "6/1000 km" visible
  const hyb1000Sub = statsDlg.querySelector('[data-bind="consHyb1000Sub"]');
  assert.ok(hyb1000Sub);
  assert.equal(hyb1000Sub.textContent, "6/1000 km");
  assert.equal(hyb1000Sub.classList.contains("hidden"), false);

  // 7. 50 km modal cells and cockpit mirror slots MUST NOT contain any .stats-cell-sub
  for (const sel of [
    '[data-bind="consEv50Cell"]',
    '[data-bind="consHyb50Cell"]',
    '[data-stats-mirror="consEv50Cell"]',
    '[data-stats-mirror="consHyb50Cell"]',
  ]) {
    const cell = root.querySelector(sel);
    assert.ok(cell, `${sel} must exist`);
    assert.equal(cell.querySelector(".stats-cell-sub"), null, `${sel} must not render .stats-cell-sub`);
  }

  // 2 & 6b. Rounding boundary (99.6/100 must hide instead of "100/100 km") and sampled_km: 0 hides sub
  card.hass = makeFullHass({
    "sensor.lepas_ev_consumption_100km": makeState("sensor.lepas_ev_consumption_100km", "17.45", {
      unit_of_measurement: "kWh/100 km",
      suggested_display_precision: 2,
      sampled_km: 99.6,
      window_target_km: 100,
    }),
    "sensor.lepas_hybrid_consumption_1000km": makeState("sensor.lepas_hybrid_consumption_1000km", "unknown", {
      unit_of_measurement: "L/100 km",
      suggested_display_precision: 2,
      sampled_km: 0,
      window_target_km: 1000,
    }),
  }, "it");
  assert.equal(ev100Sub.textContent, "");
  assert.equal(ev100Sub.classList.contains("hidden"), true);
  assert.equal(hyb1000Sub.textContent, "");
  assert.equal(hyb1000Sub.classList.contains("hidden"), true);

  // 6c. state "unavailable" with positive sampled_km hides sub
  card.hass = makeFullHass({
    "sensor.lepas_hybrid_consumption_1000km": makeState("sensor.lepas_hybrid_consumption_1000km", "unavailable", {
      unit_of_measurement: "L/100 km",
      suggested_display_precision: 2,
      sampled_km: 6,
      window_target_km: 1000,
    }),
  }, "it");
  assert.equal(hyb1000Sub.textContent, "");
  assert.equal(hyb1000Sub.classList.contains("hidden"), true);
});

test("Live charging power tile uses Power label (IT/EN/NL) and displays kW", () => {
  const h = LepasCard._helpers;
  assert.equal(h.getTexts("it").powerLbl, "Potenza");
  assert.equal(h.getTexts("en").powerLbl, "Power");
  assert.equal(h.getTexts("nl").powerLbl, "Vermogen");

  const hass = makeFullHass({
    "sensor.lepas_charging_power": makeState("sensor.lepas_charging_power", "2.22", {
      unit_of_measurement: "kW",
    }),
  }, "it");
  const card = createCard({ layout: "compact", default_tab: "charging" }, hass);
  const badge = card.shadowRoot.querySelector('[data-bind="chgPowerBadge"]');
  assert.ok(badge, "chgPowerBadge must render when sensor.lepas_charging_power exists");
  assert.equal(badge.classList.contains("hidden"), false);
  assert.equal(badge.querySelector(".chg-stat-lbl span").textContent, "Potenza");
  assert.equal(card.shadowRoot.querySelector('[data-stat-val="chgPowerBadge"]').textContent, "2.2 kW");
});

test("LepasCard integrated stats modal entry, DOM order, open/close/fallback, and Matte Titanium tokens", () => {
  const card = createCard({}, makeFullHass({}, "it"));
  const heroActions = card.shadowRoot.querySelector(".hero-overlay-top .hero-overlay-actions");
  assert.ok(heroActions, ".hero-overlay-top must wrap right-side controls in .hero-overlay-actions");
  const heroMeta = card.shadowRoot.querySelector(".hero-meta");
  assert.ok(heroMeta, ".hero-meta must exist");
  const statsBtn = heroMeta.querySelector('button.stats-btn[data-action-id="open_stats"]');
  const socBtn = heroActions.querySelector('[data-bind="socBtn"]');
  assert.ok(statsBtn, ".hero-meta must contain .stats-btn at bottom-right");
  assert.equal(heroActions.querySelector('button.stats-btn[data-action-id="open_stats"]'), null, ".hero-overlay-actions must not contain .stats-btn");
  assert.ok(socBtn, ".hero-overlay-actions must contain .soc-btn");
  assert.ok(statsBtn.querySelector("svg"), ".stats-btn must contain inline SVG chart icon");
  assert.equal(statsBtn.getAttribute("aria-label"), "Statistiche");
  assert.equal(statsBtn.getAttribute("title"), "Statistiche");

  const dialogs = card.shadowRoot.querySelectorAll("dialog");
  assert.equal(dialogs.length, 2, "Shadow DOM must render statsDialog and confirmDialog");
  assert.equal(dialogs[0].getAttribute("data-bind"), "statsDialog", "statsDialog must precede confirmDialog");
  assert.equal(dialogs[1].getAttribute("data-bind"), "confirmDialog");

  const statsDlg = dialogs[0];
  assert.equal(statsDlg.open, false, "statsDialog must start closed");
  const navEvents = [];
  card.addEventListener("location-changed", () => navEvents.push("nav"));
  statsBtn.click();
  assert.equal(navEvents.length, 0, "Clicking .stats-btn inside .hero-meta must not trigger device navigation");
  assert.equal(statsDlg.open, true, "Clicking .stats-btn must open statsDialog");

  // Close via header close button
  card.shadowRoot.querySelector('[data-dialog-action="close-stats"]').click();
  assert.equal(statsDlg.open, false);

  // Close via Esc ('cancel' event) & drag-safe outside click
  statsBtn.click();
  assert.equal(statsDlg.open, true);
  const escEv = new MiniEvent("cancel", { cancelable: true });
  statsDlg.dispatchEvent(escEv);
  assert.equal(escEv.defaultPrevented, true);
  assert.equal(statsDlg.open, false);

  statsBtn.click();
  assert.equal(statsDlg.open, true);
  statsDlg.dispatchEvent(new MiniEvent("pointerdown", { clientX: 150, clientY: 150 }));
  statsDlg.dispatchEvent(new MiniEvent("pointerup", { clientX: 10, clientY: 10 }));
  assert.equal(statsDlg.open, true, "Drag starting inside statsDialog must not close on outside pointerup");
  statsDlg.dispatchEvent(new MiniEvent("pointerdown", { clientX: 10, clientY: 10 }));
  statsDlg.dispatchEvent(new MiniEvent("pointerup", { clientX: 10, clientY: 10 }));
  assert.equal(statsDlg.open, false, "Backdrop click outside statsDialog must close it");

  // Older WebView fallback (no showModal / no close)
  statsDlg.showModal = undefined;
  statsDlg.close = undefined;
  statsBtn.click();
  assert.equal(statsDlg.hasAttribute("open"), true);
  card.shadowRoot.querySelector('[data-dialog-action="close-stats"]').click();
  assert.equal(statsDlg.hasAttribute("open"), false);

  const styleText = card.shadowRoot.querySelector("style")?.textContent || "";
  assert.ok(styleText.includes(".stats-btn"), "CSS must style .stats-btn");
  assert.ok(styleText.includes(".stats-dialog"), "CSS must style .stats-dialog");
  assert.ok(styleText.includes("pointer-events: auto"), "CSS must allow pointer-events on hero buttons");
  assert.ok(!styleText.includes(":host-context("), "Must NOT use :host-context()");
  assert.ok(!styleText.toUpperCase().includes("#00D2FF"), "Must NOT use neon cyan #00D2FF");
  for (const token of ["#111317", "#181B20", "#21252C", "#F3F4F6", "#34D399", "#60A5FA", "#F59E0B", "#EF4444"]) {
    assert.ok(styleText.toUpperCase().includes(token), `Missing Matte Titanium token ${token}`);
  }
});

test("LepasCard stats modal charging KPIs, Tutte/Casa/Fuori scope toggle, sub-rows, and hass-more-info", () => {
  const hass = makeFullHass({}, "it");
  const card = createStatsOpenCard({}, hass);
  const moreInfo = [];
  card.addEventListener("hass-more-info", (ev) => moreInfo.push(ev.detail.entityId));

  // Default "all" (Tutte) shows total kWh and Casa/Fuori sub-row with session count
  assert.equal(card.shadowRoot.querySelector('[data-stats-scope="all"]').getAttribute("aria-pressed"), "true");
  assert.equal(card.shadowRoot.querySelector('[data-bind="chgTodayVal"]').textContent, "12.50 kWh");
  assert.equal(card.shadowRoot.querySelector('[data-bind="chgMonthVal"]').textContent, "84.20 kWh");
  assert.equal(card.shadowRoot.querySelector('[data-bind="chgYearVal"]').textContent, "412.60 kWh");
  assert.equal(card.shadowRoot.querySelector('[data-bind="chgStartVal"]').textContent, "610.80 kWh");
  const todaySub = card.shadowRoot.querySelector('[data-bind="chgTodaySub"]');
  assert.equal(todaySub.classList.contains("hidden"), false);
  assert.ok(todaySub.textContent.includes("Casa 8.2") && todaySub.textContent.includes("Fuori 4.3"));
  assert.ok(todaySub.textContent.includes("2"));

  // Clicking & Enter key on KPI cells dispatch hass-more-info
  card.shadowRoot.querySelector('[data-bind="chgTodayVal"]').click();
  card.shadowRoot.querySelector('[data-bind="chgYearCell"]').dispatchEvent(
    new MiniEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })
  );
  assert.deepEqual(moreInfo, [
    "sensor.lepas_charging_energy_today",
    "sensor.lepas_charging_energy_year",
  ]);

  // Switch to Casa (home)
  card.shadowRoot.querySelector('[data-stats-scope="home"]').click();
  assert.equal(card.shadowRoot.querySelector('[data-stats-scope="home"]').getAttribute("aria-pressed"), "true");
  assert.equal(card.shadowRoot.querySelector('[data-stats-scope="all"]').getAttribute("aria-pressed"), "false");
  assert.equal(card.shadowRoot.querySelector('[data-bind="chgTodayVal"]').textContent, "8.20 kWh");
  assert.equal(card.shadowRoot.querySelector('[data-bind="chgMonthVal"]').textContent, "60.10 kWh");
  assert.equal(card.shadowRoot.querySelector('[data-bind="chgYearVal"]').textContent, "310.40 kWh");
  assert.equal(card.shadowRoot.querySelector('[data-bind="chgStartVal"]').textContent, "455.30 kWh");
  assert.equal(todaySub.classList.contains("hidden"), true);

  // Switch to Fuori (away)
  card.shadowRoot.querySelector('[data-stats-scope="away"]').click();
  assert.equal(card.shadowRoot.querySelector('[data-stats-scope="away"]').getAttribute("aria-pressed"), "true");
  assert.equal(card.shadowRoot.querySelector('[data-bind="chgTodayVal"]').textContent, "4.30 kWh");
  assert.equal(card.shadowRoot.querySelector('[data-bind="chgMonthVal"]').textContent, "24.10 kWh");
  assert.equal(card.shadowRoot.querySelector('[data-bind="chgYearVal"]').textContent, "102.20 kWh");
  assert.equal(card.shadowRoot.querySelector('[data-bind="chgStartVal"]').textContent, "155.50 kWh");
  assert.equal(moreInfo.length, 2, "Scope switches must not emit hass-more-info");
});

test("LepasCard stats modal SVG bar chart renders 7g/30g/12m stacked bars, tooltips, and empty state", () => {
  const hass = makeFullHass({}, "it");
  const card = createStatsOpenCard({}, hass);

  // Default 7d slices last 7 days from daily_series (which has 9 entries -> 7 bars)
  assert.equal(card.shadowRoot.querySelector('[data-stats-chart="7d"]').getAttribute("aria-pressed"), "true");
  let cols = card.shadowRoot.querySelectorAll("[data-bar-idx]");
  assert.equal(cols.length, 7);
  const svg = card.shadowRoot.querySelector("svg.stats-chart-svg");
  assert.ok(svg, "stats-chart-svg must render");
  assert.ok(svg.querySelector("line.chart-yaxis"), "SVG chart must include a vertical Y-axis line");
  assert.equal(svg.querySelectorAll("line.chart-gridline").length, 2, "SVG chart must include mid and top Y-axis gridlines");
  const yUnit = svg.querySelector("text.chart-yaxis-unit");
  assert.ok(yUnit && yUnit.textContent.trim() === "kWh", "Y-axis must display kWh unit legend");
  const yTicks = [...svg.querySelectorAll("text.chart-yaxis-lbl")].map((el) => el.textContent.trim());
  assert.deepEqual(yTicks, ["0", "8", "16"], "Y-axis ticks for maxTotal=14.0 must scale cleanly to 0 / 8 / 16");
  const homeSegs = card.shadowRoot.querySelectorAll('rect[data-bar-segment="home"]');
  const awaySegs = card.shadowRoot.querySelectorAll('rect[data-bar-segment="away"]');
  const otherSegs = card.shadowRoot.querySelectorAll('rect[data-bar-segment="other"]');
  assert.ok(homeSegs.length > 0 && awaySegs.length > 0 && otherSegs.length > 0);
  assert.equal(homeSegs[0].getAttribute("fill"), "#34D399");
  assert.equal(awaySegs[0].getAttribute("fill"), "#60A5FA");
  assert.equal(otherSegs[0].getAttribute("fill"), "#9CA3AF");
  // Bar for 14.0 kWh (index 5) must scale proportionally to scaleMax=16 (y = 92 - (14/16)*76 = 25.5)
  const peakTop = Math.min(...[...cols[5].querySelectorAll("rect.chart-bar-seg")].map((r) => Number(r.getAttribute("y"))));
  assert.ok(Math.abs(peakTop - 25.5) < 0.6, `Expected 14.0 kWh bar top near y=25.5 on 0..16 scale, got ${peakTop}`);

  // Focusing / clicking a bar updates accessible tooltip without emitting hass-more-info
  const moreInfo = [];
  card.addEventListener("hass-more-info", (ev) => moreInfo.push(ev.detail.entityId));
  const tooltip = card.shadowRoot.querySelector('[data-bind="chartTooltip"]');
  cols[cols.length - 1].click();
  assert.equal(moreInfo.length, 0);
  assert.equal(tooltip.classList.contains("hidden"), false);
  assert.ok(tooltip.textContent.includes("19/11"));
  assert.ok(tooltip.textContent.includes("12.5"));

  // Switch to 30d -> shows all 9 entries in daily_series
  card.shadowRoot.querySelector('[data-stats-chart="30d"]').click();
  assert.equal(card.shadowRoot.querySelector('[data-stats-chart="30d"]').getAttribute("aria-pressed"), "true");
  cols = card.shadowRoot.querySelectorAll("[data-bar-idx]");
  assert.equal(cols.length, 9);

  // Switch to 12m -> uses monthly_series (3 entries) with localized month labels
  card.shadowRoot.querySelector('[data-stats-chart="12m"]').click();
  assert.equal(card.shadowRoot.querySelector('[data-stats-chart="12m"]').getAttribute("aria-pressed"), "true");
  cols = card.shadowRoot.querySelectorAll("[data-bar-idx]");
  assert.equal(cols.length, 3);
  assert.ok(card.shadowRoot.querySelector('[data-bind="chartStage"]').textContent.includes("Nov"));

  // Scope home filters chart to home segment only
  card.shadowRoot.querySelector('[data-stats-scope="home"]').click();
  assert.ok(card.shadowRoot.querySelectorAll('rect[data-bar-segment="home"]').length > 0);
  assert.equal(card.shadowRoot.querySelectorAll('rect[data-bar-segment="away"]').length, 0);

  // Empty state when series is empty
  card.hass = makeFullHass({
    "sensor.lepas_charging_energy_today": makeState("sensor.lepas_charging_energy_today", "0", {
      unit_of_measurement: "kWh",
      home_kwh: 0,
      away_kwh: 0,
      daily_series: [],
    }),
    "sensor.lepas_charging_energy_year": makeState("sensor.lepas_charging_energy_year", "0", {
      unit_of_measurement: "kWh",
      home_kwh: 0,
      away_kwh: 0,
      monthly_series: [],
    }),
  }, "it");
  assert.ok(card.shadowRoot.querySelector('[data-bind="statsChartEmpty"]'));
  assert.equal(card.shadowRoot.querySelector("svg.stats-chart-svg"), null);
});

test("LepasCard stats reset buttons enforce confirmDialog isolation, in-flight lock, sync/async error surfacing in statsErrorBanner, and disconnect cleanup", async () => {
  let resolvePending = null;
  let failureMode = "none";
  const hass = makeFullHass({}, "it");
  hass.callService = (domain, service, data) => {
    hass.calls.push({ domain, service, data });
    if (failureMode === "reject") return Promise.reject(new Error("Reset timeout"));
    if (failureMode === "syncThrow") throw new Error("Sync reset crash");
    return new Promise((resolve) => { resolvePending = resolve; });
  };

  const card = createStatsOpenCard({}, hass);
  const statsDlg = card.shadowRoot.querySelector('dialog[data-bind="statsDialog"]');
  const dlg = card.shadowRoot.querySelector('dialog[data-bind="confirmDialog"]');
  const confirmBtn = dlg.querySelector('[data-dialog-action="confirm"]');
  const cancelBtn = dlg.querySelector('[data-dialog-action="cancel"]');
  const rstChgBtn = statsDlg.querySelector('[data-stats-reset="charging"]');
  const rstConsBtn = statsDlg.querySelector('[data-stats-reset="consumption"]');
  const statsErrBanner = statsDlg.querySelector('[data-bind="statsErrorBanner"]');
  const statsErrText = statsDlg.querySelector('[data-bind="statsErrorText"]');
  assert.ok(statsDlg && dlg && confirmBtn && cancelBtn && rstChgBtn && rstConsBtn && statsErrBanner && statsErrText);
  assert.equal(statsDlg.open, true);

  // 1. Clicking reset charging opens confirmDialog on top without calling service; cancel/Esc/outside on statsDlg isolated
  rstChgBtn.click();
  assert.equal(dlg.open, true);
  assert.equal(statsDlg.open, true);
  assert.equal(hass.calls.length, 0);

  // Isolation: cancel and backdrop click dispatched on statsDlg while confirmDialog is open must NOT close statsDlg
  statsDlg.dispatchEvent(new MiniEvent("cancel", { cancelable: true }));
  statsDlg.dispatchEvent(new MiniEvent("pointerdown", { clientX: 10, clientY: 10 }));
  statsDlg.dispatchEvent(new MiniEvent("pointerup", { clientX: 10, clientY: 10 }));
  assert.equal(statsDlg.open, true, "statsDialog must ignore cancel/outside click while confirmDialog is open");

  cancelBtn.click();
  assert.equal(dlg.open, false);
  assert.equal(statsDlg.open, true);
  assert.equal(hass.calls.length, 0);

  // Escape & outside click on confirmDialog close confirmDialog without service call
  rstChgBtn.click();
  assert.equal(dlg.open, true);
  dlg.dispatchEvent(new MiniEvent("cancel", { cancelable: true }));
  assert.equal(dlg.open, false);
  assert.equal(hass.calls.length, 0);

  rstChgBtn.click();
  dlg.dispatchEvent(new MiniEvent("pointerdown", { clientX: 5, clientY: 5 }));
  dlg.dispatchEvent(new MiniEvent("pointerup", { clientX: 5, clientY: 5 }));
  assert.equal(dlg.open, false);
  assert.equal(hass.calls.length, 0);

  // 2. Confirm charging reset with in-flight double-click / cancel / Esc / outside lock
  rstChgBtn.click();
  assert.equal(dlg.open, true);
  confirmBtn.click();
  assert.equal(confirmBtn.disabled, true, "Confirm button must be disabled while callService is in flight");
  assert.equal(cancelBtn.disabled, true, "Cancel button must be disabled while callService is in flight");
  assert.equal(rstChgBtn.disabled, true, "Charging reset button must be disabled while callService is in flight");
  assert.equal(rstConsBtn.disabled, true, "Consumption reset button must be disabled while callService is in flight");

  // Double-click confirm, click cancel, Esc, outside click, and programmatic close() must be ignored while inFlight
  confirmBtn.click();
  cancelBtn.click();
  rstChgBtn.click();
  dlg.dispatchEvent(new MiniEvent("cancel", { cancelable: true }));
  dlg.dispatchEvent(new MiniEvent("pointerdown", { clientX: 5, clientY: 5 }));
  dlg.dispatchEvent(new MiniEvent("pointerup", { clientX: 5, clientY: 5 }));
  card._dialogCtrl.close("force-attempt");
  assert.equal(dlg.open, true, "confirmDialog must stay open while inFlight");
  assert.equal(hass.calls.length, 1);
  assert.deepEqual(hass.calls[0], {
    domain: "button",
    service: "press",
    data: { entity_id: "button.lepas_reset_charging_from_start" },
  });

  resolvePending();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(dlg.open, false, "Dialog must close once callService settles");
  assert.equal(statsDlg.open, true, "statsDialog remains open after reset completes");
  assert.equal(confirmBtn.disabled, false);
  assert.equal(cancelBtn.disabled, false);
  assert.equal(card.shadowRoot.querySelector('[data-stats-reset="charging"]').disabled, false);
  assert.equal(card.shadowRoot.querySelector('[data-stats-reset="consumption"]').disabled, false);

  // 3. Confirm consumption reset
  rstConsBtn.click();
  assert.equal(dlg.open, true);
  confirmBtn.click();
  assert.equal(hass.calls.length, 2);
  assert.deepEqual(hass.calls[1], {
    domain: "button",
    service: "press",
    data: { entity_id: "button.lepas_reset_consumption_from_start" },
  });
  resolvePending();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(dlg.open, false);

  // 4. Async rejection: unlocks buttons, closes confirmDialog, surfaces error inside statsErrorBanner (dismissible)
  failureMode = "reject";
  card.shadowRoot.querySelector('[data-stats-reset="charging"]').click();
  confirmBtn.click();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(dlg.open, false);
  assert.equal(confirmBtn.disabled, false);
  assert.equal(cancelBtn.disabled, false);
  assert.equal(rstChgBtn.disabled, false);
  assert.equal(statsErrBanner.classList.contains("hidden"), false, "statsErrorBanner must appear inside statsDialog top-layer");
  assert.ok(statsErrText.textContent.includes("Reset timeout"));

  // Dismiss error inside statsDialog
  statsErrBanner.querySelector("[data-dismiss-error]").click();
  assert.equal(statsErrBanner.classList.contains("hidden"), true);

  // 5. Synchronous throw inside callService: releases inFlight, re-enables buttons, closes confirmDialog, surfaces error in statsErrorBanner
  failureMode = "syncThrow";
  card.shadowRoot.querySelector('[data-stats-reset="consumption"]').click();
  assert.equal(dlg.open, true);
  confirmBtn.click();
  assert.equal(dlg.open, false);
  assert.equal(card._dialogCtrl.inFlight, false);
  assert.equal(confirmBtn.disabled, false);
  assert.equal(cancelBtn.disabled, false);
  assert.equal(rstConsBtn.disabled, false);
  assert.equal(statsErrBanner.classList.contains("hidden"), false);
  assert.ok(statsErrText.textContent.includes("Sync reset crash"));

  // 6. disconnectedCallback cleans up both open dialogs
  failureMode = "none";
  card.shadowRoot.querySelector('[data-stats-reset="charging"]').click();
  assert.equal(dlg.open, true);
  assert.equal(statsDlg.open, true);
  card.disconnectedCallback();
  assert.equal(dlg.open, false);
  assert.equal(statsDlg.open, false);

  // 7. Missing button entities omit reset buttons inside statsDialog
  const missingBtnCard = createStatsOpenCard({}, makeFullHass({
    "button.lepas_reset_charging_from_start": null,
    "button.lepas_reset_consumption_from_start": null,
  }, "it"));
  assert.equal(missingBtnCard.shadowRoot.querySelector('[data-stats-reset="charging"]'), null);
  assert.equal(missingBtnCard.shadowRoot.querySelector('[data-stats-reset="consumption"]'), null);
});

test("LepasCard stats modal XSS escaping, zero PII leakage, and IT/EN/NL i18n", () => {
  const payload = '<img src=x onerror=alert(1)><script>alert("xss")</script>';
  const hass = makeFullHass({
    "sensor.lepas_charging_energy_today": makeState("sensor.lepas_charging_energy_today", "5.00", {
      unit_of_measurement: "kWh",
      home_kwh: 5.0,
      away_kwh: 0.0,
      daily_series: [
        { date: '<svg onload=alert(2)>2026-11-19', total_kwh: 5.0, home_kwh: 5.0, away_kwh: 0.0, sessions_count: 1 },
      ],
    }),
  }, "en");
  const card = createStatsOpenCard({ title: payload }, hass);
  const statsDlg = card.shadowRoot.querySelector('dialog[data-bind="statsDialog"]');

  assert.equal(card.shadowRoot.querySelector("script"), null, "Must never inject <script>");
  assert.equal(card.shadowRoot.querySelector("img[onerror]"), null, "Must never inject <img onerror>");
  assert.equal(card.shadowRoot.querySelector("[onload]"), null, "Must never inject onload attribute in SVG");

  const html = statsDlg.innerHTML;
  assert.ok(!html.includes("L1234567890ABCDEF"), "VIN must never appear in statsDialog DOM");
  assert.ok(!html.includes("45.464211"), "Latitude must never appear in statsDialog DOM");
  assert.ok(!html.includes("9.189982"), "Longitude must never appear in statsDialog DOM");

  const i18nChecks = {
    it: { btn: "Statistiche", close: "Chiudi", title: "Statistiche", chg: "Ricarica", all: "Tutte", home: "Casa", away: "Fuori", today: "Oggi", month: "Mese", year: "Anno", start: "Da inizio", c7: "7g", c30: "30g" },
    en: { btn: "Statistics", close: "Close", title: "Statistics", chg: "Charging", all: "All", home: "Home", away: "Away", today: "Today", month: "Month", year: "Year", start: "From start", c7: "7d", c30: "30d" },
    nl: { btn: "Statistieken", close: "Sluiten", title: "Statistieken", chg: "Laden", all: "Alle", home: "Thuis", away: "Onderweg", today: "Vandaag", month: "Maand", year: "Jaar", start: "Vanaf start", c7: "7d", c30: "30d" },
  };
  for (const [lang, exp] of Object.entries(i18nChecks)) {
    const hTexts = LepasCard._helpers.getTexts(lang);
    assert.equal(hTexts.statsBtnLabel, exp.btn);
    assert.equal(hTexts.closeDialog, exp.close);
    const locCard = createStatsOpenCard({}, makeFullHass({}, lang));
    const dlgTxt = locCard.shadowRoot.querySelector('dialog[data-bind="statsDialog"]').textContent;
    for (const v of [exp.title, exp.chg, exp.all, exp.home, exp.away, exp.today, exp.month, exp.year, exp.start, exp.c7, exp.c30]) {
      assert.ok(dlgTxt.includes(v), `[${lang}] statsDialog missing translation '${v}'`);
    }
  }
});

test("resolveClimateDurationOptions and dynamic climate duration chips align with allowed_durations and runtime updates", async () => {
  const h = LepasCard._helpers;
  assert.equal(typeof h.resolveClimateDurationOptions, "function", "resolveClimateDurationOptions must be exposed on _helpers");

  // Supports both .attributes and .a, deduplicates/sorts, and rejects booleans/floats/zero/negatives/strings
  assert.deepEqual(
    h.resolveClimateDurationOptions({ attributes: { allowed_durations: [15, 5, 10, 5, true, false, 7.5, 0, -5, "20"] } }),
    [5, 10, 15]
  );
  assert.deepEqual(
    h.resolveClimateDurationOptions({ a: { allowed_durations: [20, 10] } }),
    [10, 20]
  );

  // Fallback without allowed_durations uses [5, 10, 15, 20, 25, 30] clamped to [min, max] or [min, max] deduped
  assert.deepEqual(
    h.resolveClimateDurationOptions({ attributes: { min: 5, max: 30 } }),
    [5, 10, 15, 20, 25, 30]
  );
  assert.deepEqual(
    h.resolveClimateDurationOptions({ attributes: { min: 10, max: 20 } }),
    [10, 15, 20]
  );
  assert.deepEqual(
    h.resolveClimateDurationOptions({ attributes: { min: 12, max: 12 } }),
    [12]
  );
  assert.deepEqual(
    h.resolveClimateDurationOptions({ attributes: { min: 12, max: 14 } }),
    [12, 14]
  );
  assert.deepEqual(h.resolveClimateDurationOptions(null), [5, 10, 15, 20, 25, 30]);

  // Rendered chips with allowed_durations: [5, 10, 15] show only 5m, 10m, 15m
  const hassLimited = makeFullHass({
    "number.lepas_climate_duration": makeState("number.lepas_climate_duration", "15", {
      min: 5,
      max: 15,
      step: 5,
      allowed_durations: [5, 10, 15],
    }),
  }, "it");
  const card = createCard({ layout: "compact", default_tab: "climate" }, hassLimited);
  const chipValues = () => Array.from(card.shadowRoot.querySelectorAll('[data-action-id="climate_duration"]'))
    .map((b) => Number(b.getAttribute("data-value")));

  assert.deepEqual(chipValues(), [5, 10, 15]);
  const chip15 = card.shadowRoot.querySelector('[data-action-id="climate_duration"][data-value="15"]');
  assert.equal(chip15.classList.contains("is-active"), true);
  card.shadowRoot.querySelector('[data-action-id="climate_duration"][data-value="10"]').click();
  await Promise.resolve();
  assert.deepEqual(hassLimited.calls[0], {
    domain: "number",
    service: "set_value",
    data: { entity_id: "number.lepas_climate_duration", value: 10 },
  });

  // Runtime update of allowed_durations rebuilds chips & action map automatically
  const hassExpanded = makeFullHass({
    "number.lepas_climate_duration": makeState("number.lepas_climate_duration", "20", {
      min: 5,
      max: 20,
      step: 5,
      allowed_durations: [5, 10, 15, 20],
    }),
  }, "it");
  card.hass = hassExpanded;
  assert.deepEqual(chipValues(), [5, 10, 15, 20]);
  card.shadowRoot.querySelector('[data-action-id="climate_duration"][data-value="20"]').click();
  await Promise.resolve();
  assert.deepEqual(hassExpanded.calls[0], {
    domain: "number",
    service: "set_value",
    data: { entity_id: "number.lepas_climate_duration", value: 20 },
  });

  // Fallback without allowed_durations renders [5, 10, 15, 20, 25, 30]
  const fallbackCard = createCard({ layout: "compact", default_tab: "climate" }, makeFullHass({}, "it"));
  const fallbackVals = Array.from(fallbackCard.shadowRoot.querySelectorAll('[data-action-id="climate_duration"]'))
    .map((b) => Number(b.getAttribute("data-value")));
  assert.deepEqual(fallbackVals, [5, 10, 15, 20, 25, 30]);
});

test("Security & Overview car_in_use gating, secCarInUseBanner, exempt refresh/stats, and true->false recovery", async () => {
  const h = LepasCard._helpers;
  const inUseHass = makeFullHass({
    "climate.lepas_climate": makeState("climate.lepas_climate", "heat_cool", {
      temperature: 22.5,
      min_temp: 16,
      max_temp: 30,
      target_temperature_step: 0.5,
      hvac_modes: ["off", "heat_cool"],
      car_in_use: true,
    }),
    "binary_sensor.lepas_high_voltage_active": makeState("binary_sensor.lepas_high_voltage_active", "on", {
      car_in_use: true,
    }),
    "button.lepas_remote_start": makeState("button.lepas_remote_start", "unknown"),
    "button.lepas_refresh_full_status": makeState("button.lepas_refresh_full_status", "unknown"),
  }, "it");

  const card = createCard({ layout: "compact", default_tab: "security" }, inUseHass);
  const secPanel = card.shadowRoot.querySelector('[data-panel="security"]');
  const ovPanel = card.shadowRoot.querySelector('[data-panel="overview"]');
  const cliPanel = card.shadowRoot.querySelector('[data-panel="climate"]');
  assert.ok(secPanel && ovPanel && cliPanel);

  // Security & Climate banners visible
  const secBanner = secPanel.querySelector('[data-bind="secCarInUseBanner"]');
  assert.ok(secBanner, "secCarInUseBanner must render inside Security panel");
  assert.equal(secBanner.hidden, false);
  assert.equal(secBanner.classList.contains("hidden"), false);
  assert.equal(secBanner.getAttribute("role"), "status");
  assert.equal(secBanner.textContent, h.getTexts("it").carInUseBanner);

  const cliBanner = cliPanel.querySelector('[data-bind="carInUseBanner"]');
  assert.ok(cliBanner);
  assert.equal(cliBanner.hidden, false);
  assert.equal(cliBanner.textContent, h.getTexts("it").carInUseBanner);

  const wideControls = [
    ovPanel.querySelector('[data-bind="quickLockBtn"]'),
    ovPanel.querySelector('[data-bind="quickClimateBtn"]'),
    secPanel.querySelector('[data-bind="secLockBtn"]'),
    secPanel.querySelector('[data-bind="secTrunkBtn"]'),
    secPanel.querySelector('[data-bind="secWindowsBtn"]'),
    secPanel.querySelector('[data-bind="ventWinBtn"]'),
    secPanel.querySelector('[data-bind="secSunroofBtn"]'),
    secPanel.querySelector('[data-bind="ventSunBtn"]'),
    secPanel.querySelector('[data-bind="alarmBtn"]'),
    secPanel.querySelector('[data-bind="remoteStartBtn"]'),
    secPanel.querySelector('[data-action-id="locate_gps"]'),
    secPanel.querySelector('[data-action-id="sec_flash_lights"]'),
  ];
  const compactControls = [
    ovPanel.querySelector('[data-bind="quickTrunkBtn"]'),
    ovPanel.querySelector('[data-action-id="flash_lights"]'),
  ];
  assert.equal(wideControls.length, 12);
  assert.equal(compactControls.length, 2);

  for (const btn of wideControls) {
    assert.ok(btn);
    assert.equal(btn.disabled, true);
    assert.equal(btn.getAttribute("aria-disabled"), "true");
    assert.equal(btn.classList.contains("is-car-in-use"), true);
    assert.equal(btn.getAttribute("data-in-use-label"), "Auto in uso");
  }
  for (const btn of compactControls) {
    assert.ok(btn);
    assert.equal(btn.disabled, true);
    assert.equal(btn.getAttribute("aria-disabled"), "true");
    assert.equal(btn.classList.contains("is-car-in-use"), true);
    assert.equal(btn.getAttribute("data-in-use-label"), null);
  }

  // Clicks on all disabled Security and Overview quick-dock controls emit 0 service calls
  const confirmDlg = card.shadowRoot.querySelector('dialog[data-bind="confirmDialog"]');
  for (const btn of [...wideControls, ...compactControls]) {
    btn.click();
  }
  await Promise.resolve();
  assert.equal(inUseHass.calls.length, 0);
  assert.equal(confirmDlg.open, false);

  // Exempt controls remain enabled and operational
  const exemptControls = [
    card.shadowRoot.querySelector('[data-action-id="open_stats"]'),
    ovPanel.querySelector('[data-action-id="wake_car"]'),
    ovPanel.querySelector('[data-action-id="refresh_location"]'),
    ovPanel.querySelector('[data-action-id="refresh_full"]'),
    card.shadowRoot.querySelector('[data-bind="chgToggleBtn"]'),
  ];
  for (const btn of exemptControls) {
    assert.ok(btn);
    assert.equal(btn.disabled, false);
    assert.equal(btn.classList.contains("is-car-in-use"), false);
    assert.equal(btn.getAttribute("data-in-use-label"), null);
  }

  exemptControls[0].click();
  const statsDlg = card.shadowRoot.querySelector('dialog[data-bind="statsDialog"]');
  assert.ok(statsDlg && statsDlg.open);
  card.shadowRoot.querySelector('[data-dialog-action="close-stats"]').click();
  assert.equal(statsDlg.open, false);

  exemptControls[3].click();
  assert.equal(confirmDlg.open, true);
  card.shadowRoot.querySelector('[data-dialog-action="confirm"]').click();
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(inUseHass.calls[0], {
    domain: "button",
    service: "press",
    data: { entity_id: "button.lepas_refresh_full_status" },
  });

  // Also gates Security & Overview when car_in_use comes only from binary_sensor.lepas_high_voltage_active
  const hvOnlyCard = createCard({ layout: "compact", default_tab: "security" }, makeFullHass({
    "binary_sensor.lepas_high_voltage_active": makeState("binary_sensor.lepas_high_voltage_active", "on", {
      car_in_use: true,
    }),
  }, "en"));
  const hvSecBanner = hvOnlyCard.shadowRoot.querySelector('[data-bind="secCarInUseBanner"]');
  assert.equal(hvSecBanner.hidden, false);
  const hvSecLock = hvOnlyCard.shadowRoot.querySelector('[data-bind="secLockBtn"]');
  assert.equal(hvSecLock.disabled, true);
  assert.equal(hvSecLock.getAttribute("data-in-use-label"), "Car in use");
  assert.equal(hvOnlyCard.shadowRoot.querySelector('[data-bind="quickTrunkBtn"]').disabled, true);
  assert.equal(hvOnlyCard.shadowRoot.querySelector('[data-bind="quickTrunkBtn"]').getAttribute("data-in-use-label"), null);
  hvOnlyCard.disconnectedCallback();

  // Transition car_in_use: true -> false on the SAME rendered card re-enables all controls
  const parkedHass = makeFullHass({
    "climate.lepas_climate": makeState("climate.lepas_climate", "off", {
      temperature: 21.0,
      min_temp: 16,
      max_temp: 30,
      target_temperature_step: 0.5,
      hvac_modes: ["off", "heat_cool"],
      car_in_use: false,
    }),
    "binary_sensor.lepas_high_voltage_active": makeState("binary_sensor.lepas_high_voltage_active", "off", {
      car_in_use: false,
    }),
    "button.lepas_remote_start": makeState("button.lepas_remote_start", "unknown"),
    "button.lepas_refresh_full_status": makeState("button.lepas_refresh_full_status", "unknown"),
  }, "it");
  card.hass = parkedHass;

  assert.equal(secBanner.hidden, true);
  assert.equal(secBanner.classList.contains("hidden"), true);
  for (const btn of [...wideControls, ...compactControls]) {
    assert.equal(btn.disabled, false);
    assert.equal(btn.getAttribute("aria-disabled"), "false");
    assert.equal(btn.classList.contains("is-car-in-use"), false);
    assert.equal(btn.getAttribute("data-in-use-label"), null);
  }

  ovPanel.querySelector('[data-bind="quickClimateBtn"]').click();
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(parkedHass.calls[0], {
    domain: "climate",
    service: "set_hvac_mode",
    data: { entity_id: "climate.lepas_climate", hvac_mode: "heat_cool" },
  });

  secPanel.querySelector('[data-bind="secLockBtn"]').click();
  assert.equal(confirmDlg.open, true);
  card.shadowRoot.querySelector('[data-dialog-action="confirm"]').click();
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(parkedHass.calls[1], {
    domain: "lock",
    service: "unlock",
    data: { entity_id: "lock.lepas_lock" },
  });

  secPanel.querySelector('[data-action-id="sec_flash_lights"]').click();
  assert.equal(confirmDlg.open, true);
  card.shadowRoot.querySelector('[data-dialog-action="confirm"]').click();
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(parkedHass.calls[2], {
    domain: "button",
    service: "press",
    data: { entity_id: "button.lepas_find_car_flash_lights" },
  });
  card.disconnectedCallback();
});

test("formatCommandOutcome rejects ECU 0:95/result=0 and _callService clears _lastCmdFeedback on in-flight error race", async () => {
  const h = LepasCard._helpers;
  const nowMs = Date.now();
  const initialTs = new Date(nowMs - 10_000).toISOString();
  const errorTs = new Date(nowMs - 2_000).toISOString();

  for (const msg of [
    "Comando rifiutato dall'auto ⚠️ — blocco centralina (codici 0:95)",
    "Comando rifiutato dall'auto ⚠️ (codice esito 0)",
  ]) {
    const out = h.formatCommandOutcome(
      Object.assign(makeState("sensor.lepas_command_result", msg), { last_changed: errorTs }),
      null,
      "it",
      nowMs
    );
    assert.ok(out, `Expected outcome object for '${msg}'`);
    assert.equal(out.ok, false);
    assert.ok(out.text.startsWith("Errore invio comando"));
    assert.ok(out.text.endsWith("✕"));
  }

  // Case A: in-place hass.states update arrives while callService is in flight (after prior ok feedback)
  const raceHass = makeFullHass({
    "sensor.lepas_command_result": Object.assign(
      makeState("sensor.lepas_command_result", "OK"),
      { last_changed: initialTs }
    ),
  }, "it");
  const card = createCard({ layout: "compact", default_tab: "climate" }, raceHass);
  const badge = card.shadowRoot.querySelector('[data-bind="cmdResultBadge"]');

  // Establish prior _lastCmdFeedback = { ok: true } via a normal command resolution
  card.shadowRoot.querySelector('[data-action-id="temp_up"]').click();
  await Promise.resolve();
  await Promise.resolve();
  assert.ok(card._lastCmdFeedback && card._lastCmdFeedback.ok === true);
  assert.equal(badge.classList.contains("is-emerald"), true);

  let resolveCall;
  raceHass.callService = (domain, service, data) => {
    raceHass.calls.push({ domain, service, data });
    return new Promise((resolve) => { resolveCall = resolve; });
  };

  card.shadowRoot.querySelector('[data-bind="quickClimateBtn"]').click();
  assert.equal(typeof resolveCall, "function");

  // Simulate MQTT failure updating sensor.lepas_command_result before callService settles
  raceHass.states["sensor.lepas_command_result"] = Object.assign(
    makeState("sensor.lepas_command_result", "Comando rifiutato dall'auto ⚠️ — blocco centralina (codici 0:95)"),
    { last_changed: errorTs }
  );

  resolveCall();
  await Promise.resolve();
  await Promise.resolve();

  assert.equal(card._lastCmdFeedback, null, "_lastCmdFeedback must be null after in-flight command_result failure");
  assert.equal(badge.classList.contains("hidden"), false);
  assert.equal(badge.classList.contains("is-coral"), true);
  assert.equal(badge.classList.contains("is-emerald"), false);
  assert.ok(badge.textContent.startsWith("Errore invio comando"));
  assert.ok(badge.textContent.endsWith("✕"));
  card.disconnectedCallback();

  // Case B: new hass object pushed via card.hass during callService flight with codice esito 0
  const hassBefore = makeFullHass({
    "sensor.lepas_command_result": Object.assign(
      makeState("sensor.lepas_command_result", "OK"),
      { last_changed: initialTs }
    ),
  }, "it");
  let resolvePush;
  hassBefore.callService = (domain, service, data) => {
    hassBefore.calls.push({ domain, service, data });
    return new Promise((resolve) => { resolvePush = resolve; });
  };
  const cardPush = createCard({ layout: "compact", default_tab: "overview" }, hassBefore);
  const badgePush = cardPush.shadowRoot.querySelector('[data-bind="cmdResultBadge"]');

  cardPush.shadowRoot.querySelector('[data-bind="quickClimateBtn"]').click();
  assert.equal(typeof resolvePush, "function");

  cardPush.hass = makeFullHass({
    "sensor.lepas_command_result": Object.assign(
      makeState("sensor.lepas_command_result", "Comando rifiutato dall'auto ⚠️ (codice esito 0)"),
      { last_changed: new Date(Date.now() - 1_000).toISOString() }
    ),
  }, "it");

  resolvePush();
  await Promise.resolve();
  await Promise.resolve();

  assert.equal(cardPush._lastCmdFeedback, null);
  assert.equal(badgePush.classList.contains("hidden"), false);
  assert.equal(badgePush.classList.contains("is-coral"), true);
  assert.equal(badgePush.classList.contains("is-emerald"), false);
  assert.ok(badgePush.textContent.endsWith("✕"));
  cardPush.disconnectedCallback();
});

test("Offline status appears only in clickable .status-pill and never duplicates in .warns-row", () => {
  const offlineHass = makeFullHass({
    "binary_sensor.lepas_connection": makeState("binary_sensor.lepas_connection", "off"),
    "binary_sensor.lepas_at_home": makeState("binary_sensor.lepas_at_home", "off"),
  }, "it");
  const card = createCard({}, offlineHass);

  const pill = card.shadowRoot.querySelector(".hero-overlay-top .status-pill");
  assert.ok(pill, ".status-pill must exist");
  assert.equal(pill.getAttribute("data-e"), "binary_sensor.lepas_connection");
  assert.equal(pill.getAttribute("role"), "button");
  assert.equal(card.shadowRoot.querySelector('[data-bind="connDot"]').classList.contains("is-offline"), true);
  assert.ok(card.shadowRoot.querySelector('[data-bind="statusText"]').textContent.startsWith("Offline"));

  const warnChips = [...card.shadowRoot.querySelectorAll(".warns-row .warn-chip")];
  assert.equal(
    warnChips.some((c) => c.textContent.trim().toLowerCase() === "offline"),
    false,
    "Offline must NOT render a duplicate .warn-chip in .warns-row"
  );

  // Clicking .status-pill opens hass-more-info for binary_sensor.lepas_connection
  const moreInfoIds = [];
  card.addEventListener("hass-more-info", (ev) => moreInfoIds.push(ev.detail.entityId));
  pill.click();
  assert.deepEqual(moreInfoIds, ["binary_sensor.lepas_connection"]);

  // Real vehicle warnings (e.g. low_battery) still render in .warns-row
  const warnCard = createCard({}, makeFullHass({
    "binary_sensor.lepas_connection": makeState("binary_sensor.lepas_connection", "off"),
    "binary_sensor.lepas_low_battery": makeState("binary_sensor.lepas_low_battery", "on"),
  }, "it"));
  const activeChips = [...warnCard.shadowRoot.querySelectorAll(".warns-row .warn-chip")];
  assert.equal(activeChips.length, 1);
  assert.equal(activeChips[0].getAttribute("data-e"), "binary_sensor.lepas_low_battery");
});

test("Cockpit left-column compact Statistics card displays charging KPIs & EV/Hybrid consumption, keeps Sync compact inside Overview, and stays hidden on compact/mobile", () => {
  const initialHass = makeFullHass({
    "binary_sensor.lepas_high_voltage_active": makeState("binary_sensor.lepas_high_voltage_active", "on", { car_in_use: true }),
    "climate.lepas_climate": makeState("climate.lepas_climate", "off", { car_in_use: true }),
  }, "it");
  const card = createCard({ layout: "cockpit" }, initialHass);
  const root = card.shadowRoot;
  const cssText = root.querySelector("style").textContent;

  // 1. CSS: hidden by default, mobile order/hero/2-col extras unchanged, desktop shows compact stats & balanced rules across all 3 blocks
  const cockpitRuleIdx = cssText.indexOf('ha-card[data-layout="cockpit"]');
  assert.ok(cockpitRuleIdx > 0);
  const beforeDesktop = cssText.slice(0, cockpitRuleIdx);
  assert.ok(beforeDesktop.includes(".cockpit-stats-surface { display: none; }"));
  assert.ok(beforeDesktop.includes(".overview-extras { display: none; order: 4; }"));
  assert.ok(!beforeDesktop.includes(".sync-surface"));
  assert.ok(!beforeDesktop.includes("aspect-ratio: 16 / 9"));
  assert.ok(!beforeDesktop.includes(".climate-extras-grid { grid-template-columns: repeat(3, minmax(0, 1fr))"));

  const idx680 = cssText.indexOf("@container (min-width: 680px)");
  const idx340 = cssText.indexOf("@container (max-width: 340px)", idx680);
  assert.ok(idx680 > cockpitRuleIdx && idx340 > idx680);
  const blockCockpit = cssText.slice(cockpitRuleIdx, idx680);
  const block680 = cssText.slice(idx680, idx340);

  const idxSup = cssText.indexOf("@supports not (container-type: inline-size)");
  const idxMotion = cssText.indexOf("@media (prefers-reduced-motion: no-preference)", idxSup);
  assert.ok(idxSup > idx340 && idxMotion > idxSup);
  const blockSup = cssText.slice(idxSup, idxMotion);
  const idxSup680 = blockSup.indexOf("@media (min-width: 680px)");
  assert.ok(idxSup680 > 0);
  const blockSup680 = blockSup.slice(idxSup680);

  for (const [block, sel] of [
    [blockCockpit, 'ha-card[data-layout="cockpit"]'],
    [block680, 'ha-card[data-layout="auto"]'],
    [blockSup680, 'ha-card[data-layout="auto"]'],
  ]) {
    assert.ok(block.includes(`${sel} .cockpit-stats-surface { display: flex; flex-direction: column; gap: 8px; flex: 1; }`));
    assert.ok(block.includes(`${sel} .cockpit-stats-row { flex: 1; align-items: stretch; max-height: 152px; }`));
    assert.ok(block.includes(`${sel} .cockpit-stats-slot > .cons-cell { justify-content: center; gap: 4px; }`));
    assert.ok(block.includes(`${sel} .cockpit-left.has-cockpit-stats .panel[data-panel="overview"] { flex: 0 0 auto; }`));
    assert.ok(block.includes(`${sel} .cockpit-left.has-cockpit-stats .panel[data-panel="overview"] > .surface:last-of-type { flex: 0 0 auto; }`));
    assert.ok(block.includes(`${sel} .hero-region, ${sel} .tabs-bar, ${sel} .panel, ${sel} .overview-extras { order: initial; }`));
    assert.ok(block.includes(`${sel} .hero-stage { aspect-ratio: 16 / 9; }`));
    assert.ok(block.includes(`${sel} .panel[data-panel="security"] .bp-stage { grid-template-columns: minmax(80px, 1fr) minmax(136px, 162px) minmax(80px, 1fr); padding: 20px 6px; gap: 12px; }`));
    assert.ok(block.includes(`${sel} .panel[data-panel="security"] .tpms-col { gap: 26px; }`));
    assert.ok(block.includes(`${sel} .panel[data-panel="security"] .tpms-box { padding: 11px 12px; }`));
    assert.ok(block.includes(`${sel} .panel[data-panel="security"] > .surface:last-of-type { gap: 14px; justify-content: space-between; }`));
    assert.ok(block.includes(`${sel} .panel[data-panel="security"] .btn-grid { gap: 11px; }`));
    assert.ok(block.includes(`${sel} .panel[data-panel="security"] .ctrl-btn { min-height: 50px; }`));
    assert.ok(block.includes(`${sel} .panel[data-panel="climate"] > .surface { padding: 14px 13px; gap: 12px; }`));
    assert.ok(block.includes(`${sel} .panel[data-panel="climate"] .ctrl-btn { min-height: 48px; }`));
    assert.ok(block.includes(`${sel} .panel[data-panel="climate"] .seat-btns .ctrl-btn { min-height: 46px; }`));
    assert.ok(block.includes(`${sel} .panel[data-panel="charging"] [data-bind="depSurface"] { gap: 7px; padding: 10px 12px; }`));
    assert.ok(block.includes(`${sel} .panel[data-panel="charging"] [data-bind="depSurface"] .ctrl-btn { min-height: 36px; }`));
    assert.ok(block.includes(`${sel} .panel[data-panel="charging"] [data-bind="depSurface"] .ctrl-input, ${sel} .panel[data-panel="charging"] [data-bind="depSurface"] .ctrl-select { min-height: 36px; }`));
    assert.ok(block.includes(`${sel} .panel[data-panel="charging"] [data-bind="quickDepSurface"] { gap: 7px; padding: 10px 12px; }`));
    assert.ok(block.includes(`${sel} .panel[data-panel="charging"] [data-bind="quickDepSurface"] .ctrl-btn { min-height: 36px; }`));
    assert.ok(block.includes(`${sel} .panel[data-panel="charging"] [data-bind="quickDepSurface"] .ctrl-input, ${sel} .panel[data-panel="charging"] [data-bind="quickDepSurface"] .ctrl-select { min-height: 36px; }`));
    assert.ok(block.includes(`${sel} .panel[data-panel="charging"] .dep-summary-row { min-height: 38px; padding: 6px 10px; }`));
    assert.ok(block.includes(`${sel} .panel[data-panel="charging"] .day-chip { min-height: 44px; padding: 3px 2px; }`));
    assert.ok(block.includes(`${sel} .panel[data-panel="charging"] .dep-subbox { padding-top: 6px; gap: 5px; }`));
    assert.ok(block.includes(`${sel} .panel[data-panel="charging"] .climate-extras-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 5px; }`));
    assert.ok(block.includes(`${sel} .panel[data-panel="charging"] .climate-extra-chip { min-height: 34px; padding: 4px 6px; font-size: 0.7rem; }`));
  }

  // 2. DOM placement: syncSurface inside [data-panel=overview] on left, tabsBar first in .cockpit-right, cockpitStatsSurface in left outside overview
  const leftCol = root.querySelector(".cockpit-left");
  const rightCol = root.querySelector(".cockpit-right");
  const syncSurf = root.querySelector('[data-bind="syncSurface"]');
  const tabsBar = root.querySelector(".tabs-bar");
  const statsSurf = root.querySelector('[data-bind="cockpitStatsSurface"]');
  assert.ok(leftCol && rightCol && syncSurf && tabsBar && statsSurf);
  assert.ok(syncSurf.closest('[data-panel="overview"]') === root.querySelector('[data-panel="overview"]'));
  assert.ok(rightCol.children[0] === tabsBar, ".tabs-bar must be first child of .cockpit-right");
  assert.ok(leftCol.classList.contains("has-cockpit-stats"));
  assert.ok(statsSurf.closest(".cockpit-left") === leftCol, "cockpitStatsSurface must belong to .cockpit-left");
  assert.ok(statsSurf.closest('[data-panel="overview"]') === null, "cockpitStatsSurface must live outside [data-panel=overview]");

  // 3. Mobile/compact isolation: syncSurface sits inside overview (hidden cleanly on climate) and overview stays free of consSection
  const compactCard = createCard({ layout: "compact", default_tab: "overview" }, makeFullHass({}, "it"));
  const cRoot = compactCard.shadowRoot;
  assert.equal(cRoot.querySelector("ha-card").getAttribute("data-layout"), "compact");
  assert.ok(cRoot.querySelector('[data-panel="overview"] .cons-section') === null, "overview panel must stay free of .cons-section");
  assert.ok(cRoot.querySelector('[data-panel="overview"] [data-bind="syncSurface"]'));
  assert.equal(cRoot.querySelector('[data-panel="overview"]').classList.contains("is-active"), true);
  cRoot.querySelector('[data-tab="climate"]').click();
  assert.equal(cRoot.querySelector('[data-panel="overview"]').classList.contains("is-active"), false);
  cRoot.querySelector('[data-tab="overview"]').click();
  assert.equal(cRoot.querySelector('[data-panel="overview"]').classList.contains("is-active"), true);

  // 4. Inline 3-KPI summary slots ("all" scope locked on chgToday), data-e clickability, live hass sync
  assert.equal(statsSurf.querySelectorAll(".cockpit-stats-slot").length, 3);
  assert.equal(statsSurf.querySelector('[data-stats-mirror="chgMonthVal"]'), null);
  assert.equal(statsSurf.querySelector('[data-stats-mirror="chgTodayVal"]').textContent, "12.50 kWh");
  assert.equal(statsSurf.querySelector('[data-stats-mirror="chgTodayCell"]').getAttribute("data-e"), "sensor.lepas_charging_energy_today");
  assert.equal(statsSurf.querySelector('[data-stats-mirror="chgTodayCell"]').getAttribute("role"), "button");

  root.querySelector('[data-stats-scope="home"]').click();
  assert.equal(statsSurf.querySelector('[data-stats-mirror="chgTodayVal"]').textContent, "12.50 kWh");
  root.querySelector('[data-stats-scope="all"]').click();

  card.hass = {
    ...initialHass,
    states: {
      ...initialHass.states,
      "sensor.lepas_charging_energy_today": makeState("sensor.lepas_charging_energy_today", "19.75", { unit_of_measurement: "kWh", suggested_display_precision: 2 }),
      "sensor.lepas_average_energy_consumption": makeState("sensor.lepas_average_energy_consumption", "19.4", { unit_of_measurement: "kWh/100 km" }),
    },
  };
  assert.ok(card.shadowRoot.querySelector('[data-bind="cockpitStatsSurface"]') === statsSurf, "Live hass update must not rebuild skeleton");
  assert.equal(statsSurf.querySelector('[data-stats-mirror="chgTodayVal"]').textContent, "19.75 kWh");
  assert.equal(statsSurf.querySelector('[data-stats-mirror="consEv50Val"]').textContent, "19.4 kWh/100 km");

  // 5. EV + Hybrid 50 km consumption inline mirrors + unit toggles with guaranteed cleanup
  card.hass = initialHass;
  assert.ok(card.shadowRoot.querySelector('[data-bind="cockpitStatsSurface"]') === statsSurf);
  assert.equal(statsSurf.querySelector('[data-stats-mirror="consEv50Val"]').textContent, "18.2 kWh/100 km");
  assert.equal(statsSurf.querySelector('[data-stats-mirror="consHyb50Val"]').textContent, "6.4 L/100 km");
  assert.equal(statsSurf.querySelector('[data-stats-mirror="consEv50Cell"]').getAttribute("data-e"), "sensor.lepas_average_energy_consumption");
  assert.equal(statsSurf.querySelector('[data-stats-mirror="consEv50Cell"]').getAttribute("role"), "button");
  assert.equal(statsSurf.querySelector('[data-stats-mirror="consHyb50Cell"]').getAttribute("data-e"), "sensor.lepas_average_fuel_consumption");
  assert.equal(statsSurf.querySelector('[data-stats-mirror="consHyb50Cell"]').getAttribute("role"), "button");

  try {
    root.querySelector('[data-bind="consEvPerKmBtn"]').click();
    root.querySelector('[data-bind="consHybPerKmBtn"]').click();
    assert.equal(statsSurf.querySelector('[data-stats-mirror="consEv50Val"]').textContent, "0.182 kWh/km");
    assert.equal(statsSurf.querySelector('[data-stats-mirror="consHyb50Val"]').textContent, "15.6 km/L");
  } finally {
    root.querySelector('[data-bind="consEvPer100Btn"]').click();
    root.querySelector('[data-bind="consHybPer100Btn"]').click();
  }
  assert.equal(statsSurf.querySelector('[data-stats-mirror="consEv50Val"]').textContent, "18.2 kWh/100 km");
  assert.equal(statsSurf.querySelector('[data-stats-mirror="consHyb50Val"]').textContent, "6.4 L/100 km");

  // 6. open_stats click opens statsDialog under car_in_use=true and true -> false (AB-LEP-014/016)
  const expandBtn = statsSurf.querySelector('.cockpit-stats-open[data-action-id="open_stats"]');
  assert.ok(expandBtn && !expandBtn.disabled && !expandBtn.classList.contains("is-car-in-use"));
  const statsDlg = root.querySelector('[data-bind="statsDialog"]');
  expandBtn.click();
  assert.ok(statsDlg.open || statsDlg.hasAttribute("open"));
  if (typeof statsDlg.close === "function") statsDlg.close();
  else statsDlg.removeAttribute("open");

  card.hass = makeFullHass({
    "binary_sensor.lepas_high_voltage_active": makeState("binary_sensor.lepas_high_voltage_active", "off", { car_in_use: false }),
    "climate.lepas_climate": makeState("climate.lepas_climate", "off", { car_in_use: false }),
  }, "it");
  assert.ok(card.shadowRoot.querySelector('[data-bind="cockpitStatsSurface"]'));
  assert.ok(!expandBtn.disabled && !expandBtn.classList.contains("is-car-in-use"));

  // 7. BEV suppresses Hybrid row inside cockpit stats surface
  const bevCard = createCard({ layout: "cockpit" }, makeFullHass({
    "sensor.lepas_average_fuel_consumption": null,
    "sensor.lepas_hybrid_consumption_100km": null,
    "sensor.lepas_hybrid_consumption_1000km": null,
    "sensor.lepas_hybrid_consumption_from_start": null,
  }, "en"));
  const bevHybRow = bevCard.shadowRoot.querySelector('[data-stats-mirror="consHybridRow"]');
  assert.ok(bevHybRow && bevHybRow.classList.contains("hidden") && bevHybRow.hidden);
  assert.equal(bevCard.shadowRoot.querySelector('[data-stats-mirror="consEv50Val"]').textContent, "18.2 kWh/100 km");

  // 8. Omitted completely when no charging stats and no consumption sensors exist
  const noStatsCard = createCard({ layout: "cockpit" }, makeFullHass({
    "sensor.lepas_charging_energy_today": null,
    "sensor.lepas_charging_energy_month": null,
    "sensor.lepas_charging_energy_year": null,
    "sensor.lepas_charging_energy_from_start": null,
    "button.lepas_reset_charging_energy_stats": null,
    "sensor.lepas_average_energy_consumption": null,
    "sensor.lepas_ev_consumption_100km": null,
    "sensor.lepas_ev_consumption_1000km": null,
    "sensor.lepas_ev_consumption_from_start": null,
    "sensor.lepas_average_fuel_consumption": null,
    "sensor.lepas_hybrid_consumption_100km": null,
    "sensor.lepas_hybrid_consumption_1000km": null,
    "sensor.lepas_hybrid_consumption_from_start": null,
    "button.lepas_reset_consumption_stats": null,
  }, "it"));
  assert.ok(noStatsCard.shadowRoot.querySelector('[data-bind="cockpitStatsSurface"]') === null, "cockpitStatsSurface must be omitted when no stats entities exist");
  assert.equal(noStatsCard.shadowRoot.querySelector(".cockpit-left").classList.contains("has-cockpit-stats"), false);
});

test("Independent departure_preclimate_duration selector, I18N labels, runtime allowed_durations rebuild, and mode/car_in_use independence", async () => {
  const h = LepasCard._helpers;

  // I18N labels (it/en/nl) clarify manual climate+comfort duration vs departure pre-heating duration
  assert.equal(h.getTexts("it").duration, "Durata clima e comfort");
  assert.equal(h.getTexts("en").duration, "Climate & comfort duration");
  assert.equal(h.getTexts("nl").duration, "Klimaat- en comfortduur");
  assert.equal(h.getTexts("it").depPreheatDuration, "Durata preriscaldamento");
  assert.equal(h.getTexts("en").depPreheatDuration, "Pre-heating duration");
  assert.equal(h.getTexts("nl").depPreheatDuration, "Voorverwarmingsduur");

  const makeIndependentHass = (cliVal, depVal, depAllowed, lang = "it", extraOverrides = {}) => makeFullHass({
    "number.lepas_climate_duration": makeState("number.lepas_climate_duration", String(cliVal), {
      min: 5,
      max: 15,
      step: 5,
      allowed_durations: [5, 10, 15],
    }),
    "number.lepas_departure_preclimate_duration": makeState("number.lepas_departure_preclimate_duration", String(depVal), {
      min: 5,
      max: Math.max(...depAllowed),
      step: 5,
      allowed_durations: depAllowed,
    }),
    "sensor.lepas_next_departure": makeState("sensor.lepas_next_departure", "Domani mer 07:30 (Clima 07:20)", {
      departure_at: "2026-11-18T07:30:00+01:00",
      allowed_climate_extras: ["driver_seat_heating"],
      climate_extras: ["driver_seat_heating"],
    }),
    ...extraOverrides,
  }, lang);

  const hassIt = makeIndependentHass("15", "10", [5, 10, 15], "it");
  const card = createCard({ layout: "compact", default_tab: "charging" }, hassIt);
  const root = card.shadowRoot;

  // Climate tab retains climate_duration chips with updated label
  const cliPanel = root.querySelector('[data-panel="climate"]');
  assert.ok(cliPanel);
  const cliDurText = cliPanel.querySelector('[data-bind="cliDurText"]');
  assert.equal(cliDurText.textContent, "15 min");
  const cliDurHdr = cliDurText.parentNode;
  assert.equal(cliDurHdr.children[0].textContent, "Durata clima e comfort");
  const cliChips = Array.from(cliPanel.querySelectorAll('[data-action-id="climate_duration"]'));
  assert.deepEqual(cliChips.map((b) => Number(b.getAttribute("data-value"))), [5, 10, 15]);
  assert.equal(cliPanel.querySelector('[data-action-id="climate_duration"][data-value="15"]').classList.contains("is-active"), true);
  assert.equal(cliPanel.querySelector('[data-action-id="climate_duration"][data-value="10"]').classList.contains("is-active"), false);

  // Departures panel renders departure_preclimate_duration chips inside depCliDurBox between depCliMode and days-strip/depExtrasBox
  const depSurface = root.querySelector('[data-bind="depSurface"]');
  assert.ok(depSurface, "depSurface must exist");
  const depCliDurBox = depSurface.querySelector('[data-bind="depCliDurBox"]');
  assert.ok(depCliDurBox, "depCliDurBox must render inside depSurface");
  const depSurfaceChildren = Array.from(depSurface.children);
  const modeRowIdx = depSurfaceChildren.findIndex((el) => el.querySelector('[data-entity-input="select.lepas_departure_climate_mode"]'));
  const durBoxIdx = depSurfaceChildren.indexOf(depCliDurBox);
  const daysIdx = depSurfaceChildren.findIndex((el) => el.classList.contains("days-strip"));
  const extrasIdx = depSurfaceChildren.indexOf(depSurface.querySelector('[data-bind="depExtrasBox"]'));
  assert.ok(modeRowIdx >= 0 && durBoxIdx > modeRowIdx, "depCliDurBox must render below depCliMode");
  assert.ok(daysIdx > durBoxIdx && extrasIdx > daysIdx, "depCliDurBox must render above days-strip and depExtrasBox");

  const depDurText = depCliDurBox.querySelector('[data-bind="depCliDurText"]');
  assert.ok(depDurText);
  assert.equal(depDurText.textContent, "10 min");
  assert.equal(depDurText.parentNode.children[0].textContent, "Durata preriscaldamento");

  const depChips = () => Array.from(root.querySelector('[data-bind="depSurface"]').querySelectorAll('[data-action-id="departure_preclimate_duration"]'));
  assert.deepEqual(depChips().map((b) => Number(b.getAttribute("data-value"))), [5, 10, 15]);
  assert.deepEqual(depChips().map((b) => b.textContent), ["5m", "10m", "15m"]);
  assert.equal(depSurface.querySelector('[data-action-id="departure_preclimate_duration"][data-value="5"]').classList.contains("is-active"), false);
  assert.equal(depSurface.querySelector('[data-action-id="departure_preclimate_duration"][data-value="10"]').classList.contains("is-active"), true);
  assert.equal(depSurface.querySelector('[data-action-id="departure_preclimate_duration"][data-value="15"]').classList.contains("is-active"), false);
  assert.equal(depSurface.querySelector('[data-action-id="departure_preclimate_duration"][data-value="10"]').getAttribute("aria-pressed"), "true");
  assert.equal(depSurface.querySelector('[data-action-id="departure_preclimate_duration"][data-value="5"]').getAttribute("aria-pressed"), "false");

  // Clicking departure_preclimate_duration chip calls number.set_value on number.lepas_departure_preclimate_duration without confirm dialog
  const confirmDlg = root.querySelector('dialog[data-bind="confirmDialog"]');
  depSurface.querySelector('[data-action-id="departure_preclimate_duration"][data-value="5"]').click();
  await Promise.resolve();
  assert.equal(confirmDlg.open, false);
  assert.deepEqual(hassIt.calls[0], {
    domain: "number",
    service: "set_value",
    data: { entity_id: "number.lepas_departure_preclimate_duration", value: 5 },
  });

  // Clicking climate_duration chip calls number.set_value on number.lepas_climate_duration independently
  cliPanel.querySelector('[data-action-id="climate_duration"][data-value="5"]').click();
  await Promise.resolve();
  assert.deepEqual(hassIt.calls[1], {
    domain: "number",
    service: "set_value",
    data: { entity_id: "number.lepas_climate_duration", value: 5 },
  });

  // Runtime update of allowed_durations rebuilds chips & actions and tracks language changes
  const hassExpandedEn = makeIndependentHass("15", "20", [5, 10, 15, 20], "en");
  card.hass = hassExpandedEn;
  assert.deepEqual(depChips().map((b) => Number(b.getAttribute("data-value"))), [5, 10, 15, 20]);
  assert.equal(root.querySelector('[data-bind="depCliDurText"]').textContent, "20 min");
  assert.equal(root.querySelector('[data-bind="depCliDurText"]').parentNode.children[0].textContent, "Pre-heating duration");
  assert.equal(root.querySelector('[data-bind="cliDurText"]').parentNode.children[0].textContent, "Climate & comfort duration");
  assert.equal(root.querySelector('[data-action-id="departure_preclimate_duration"][data-value="20"]').classList.contains("is-active"), true);
  root.querySelector('[data-action-id="departure_preclimate_duration"][data-value="20"]').click();
  await Promise.resolve();
  assert.deepEqual(hassExpandedEn.calls[0], {
    domain: "number",
    service: "set_value",
    data: { entity_id: "number.lepas_departure_preclimate_duration", value: 20 },
  });

  // Remains interactive when depCliMode is "off" and even when car_in_use is true
  const hassModeOffInUse = makeIndependentHass("15", "10", [5, 10, 15], "nl", {
    "select.lepas_departure_climate_mode": makeState("select.lepas_departure_climate_mode", "off", {
      options: ["at_home", "anywhere", "off"],
    }),
    "climate.lepas_climate": makeState("climate.lepas_climate", "heat_cool", {
      temperature: 21.0,
      min_temp: 16,
      max_temp: 30,
      target_temperature_step: 0.5,
      hvac_modes: ["off", "heat_cool"],
      car_in_use: true,
    }),
  });
  card.hass = hassModeOffInUse;
  assert.equal(root.querySelector('[data-bind="depCliDurText"]').parentNode.children[0].textContent, "Voorverwarmingsduur");
  const chip15Off = root.querySelector('[data-action-id="departure_preclimate_duration"][data-value="15"]');
  assert.equal(chip15Off.disabled, false);
  assert.equal(chip15Off.classList.contains("is-car-in-use"), false);
  chip15Off.click();
  await Promise.resolve();
  assert.deepEqual(hassModeOffInUse.calls[0], {
    domain: "number",
    service: "set_value",
    data: { entity_id: "number.lepas_departure_preclimate_duration", value: 15 },
  });

  // Dead state shows em-dash and clears is-active
  card.hass = makeIndependentHass("15", "unavailable", [5, 10, 15], "en");
  assert.equal(root.querySelector('[data-bind="depCliDurText"]').textContent, "—");
  assert.equal(depChips().some((b) => b.classList.contains("is-active")), false);

  // hasDepSection renders depSurface when ONLY number.lepas_departure_preclimate_duration is present
  const onlyDepDurCard = createCard({ layout: "compact", default_tab: "charging" }, makeFullHass({
    "sensor.lepas_next_departure": null,
    "sensor.lepas_scheduled_departure": null,
    "switch.lepas_quick_departure": null,
    "switch.lepas_departure_mon_enabled": null,
    "switch.lepas_departure_tue_enabled": null,
    "switch.lepas_departure_wed_enabled": null,
    "switch.lepas_departure_thu_enabled": null,
    "switch.lepas_departure_fri_enabled": null,
    "switch.lepas_departure_sat_enabled": null,
    "switch.lepas_departure_sun_enabled": null,
    "time.lepas_departure_mon_time": null,
    "time.lepas_departure_tue_time": null,
    "time.lepas_departure_wed_time": null,
    "time.lepas_departure_thu_time": null,
    "time.lepas_departure_fri_time": null,
    "time.lepas_departure_sat_time": null,
    "time.lepas_departure_sun_time": null,
    "button.lepas_apply_departure_schedule": null,
    "switch.lepas_battery_pack_heat": null,
    "time.lepas_battery_pack_heat_time": null,
    "switch.lepas_sync_battery_heat_to_departure": null,
  }, "it"));
  assert.ok(onlyDepDurCard.shadowRoot.querySelector('[data-bind="depSurface"]'), "hasDepSection must include ctx.depCliDur");
  assert.ok(onlyDepDurCard.shadowRoot.querySelector('[data-bind="depCliDurBox"]'));
});

test("Smart charging window mode selector, contextual badges, home power row, and AB-LEP-016 car_in_use invariance", async () => {
  const h = LepasCard._helpers;

  // I18N options and labels across IT / EN / NL
  assert.equal(h.translateOption("charge_window_mode", "off", "it"), "Spenta");
  assert.equal(h.translateOption("charge_window_mode", "fixed", "it"), "Orario fisso");
  assert.equal(h.translateOption("charge_window_mode", "smart_departure", "it"), "Partenza Smart");
  assert.equal(h.translateOption("charge_window_mode", "off", "en"), "Off");
  assert.equal(h.translateOption("charge_window_mode", "fixed", "en"), "Fixed schedule");
  assert.equal(h.translateOption("charge_window_mode", "smart_departure", "en"), "Smart departure");
  assert.equal(h.translateOption("charge_window_mode", "off", "nl"), "Uit");
  assert.equal(h.translateOption("charge_window_mode", "fixed", "nl"), "Vast schema");
  assert.equal(h.translateOption("charge_window_mode", "smart_departure", "nl"), "Slim vertrek");

  const makeSmartHass = (overrides = {}, lang = "it") => makeFullHass({
    "select.lepas_charge_window_mode": makeState("select.lepas_charge_window_mode", "smart_departure", {
      options: ["off", "fixed", "smart_departure"],
    }),
    "switch.lepas_home_charge_power_auto": makeState("switch.lepas_home_charge_power_auto", "on"),
    "number.lepas_home_charge_power": makeState("number.lepas_home_charge_power", "2.3", {
      min: 1.4,
      max: 40.0,
      step: 0.1,
      unit_of_measurement: "kW",
    }),
    "sensor.lepas_scheduled_charging_window": makeState("sensor.lepas_scheduled_charging_window", "01:30 → 07:30 · Tutti i giorni", {
      start_time: "01:30",
      end_time: "07:30",
      next_day: false,
      duration_hours: 6,
      days: [1, 2, 3, 4, 5, 6, 7],
      synced_with_car: true,
      window_mode: "smart_departure",
      effective_action: "enable",
      plan_reason: "smart_home",
      charge_kind: "ac",
      effective_power_kw: 2.2,
      power_source: "learned_ac",
      away_bypass_active: false,
      quick_override_active: false,
    }),
    ...overrides,
  }, lang);

  // 1. Replaces legacy 2-button syncCharge toggle cleanly without duplication
  const hassIt = makeSmartHass({}, "it");
  const card = createCard({ layout: "compact", default_tab: "charging" }, hassIt);
  const root = card.shadowRoot;
  assert.equal(root.querySelectorAll("[data-charge-mode]").length, 0, "Legacy 2-button sync toggle must be replaced when charge_window_mode exists");
  const modeBtns = root.querySelectorAll("[data-charge-window-mode]");
  assert.deepEqual(
    modeBtns.map((b) => b.getAttribute("data-charge-window-mode")),
    ["off", "fixed", "smart_departure"]
  );
  assert.deepEqual(
    modeBtns.map((b) => b.textContent.trim()),
    ["Spenta", "Orario fisso", "Partenza Smart"]
  );
  assert.equal(root.querySelector('[data-charge-window-mode="smart_departure"]').classList.contains("is-active"), true);
  assert.equal(root.querySelector('[data-charge-window-mode="smart_departure"]').getAttribute("aria-pressed"), "true");
  assert.equal(root.querySelector('[data-charge-window-mode="fixed"]').classList.contains("is-active"), false);
  assert.equal(root.querySelector('[data-bind="manualChargeBox"]').classList.contains("hidden"), true);
  assert.equal(root.querySelector('[data-bind="departureChargeBox"]').classList.contains("hidden"), false);

  // Clicking "fixed" updates local draft ONLY (0 callService), shows manualChargeBox + amber "Da applicare"
  const confirmDlg = root.querySelector('dialog[data-bind="confirmDialog"]');
  const syncBadge = root.querySelector('[data-bind="schedSyncBadge"]');
  root.querySelector('[data-charge-window-mode="fixed"]').click();
  assert.equal(confirmDlg.open, false);
  assert.equal(hassIt.calls.length, 0);
  assert.equal(card._chargeDraftDirty, true);
  assert.equal(syncBadge.textContent, "Da applicare");
  assert.equal(syncBadge.classList.contains("is-amber"), true);
  assert.equal(root.querySelector('[data-charge-window-mode="fixed"]').classList.contains("is-active"), true);
  assert.equal(root.querySelector('[data-bind="manualChargeBox"]').classList.contains("hidden"), false);
  assert.equal(root.querySelector('[data-bind="departureChargeBox"]').classList.contains("hidden"), true);

  // Applying "fixed" via applySchedBtn + confirm calls select.select_option FIRST, then button.press
  root.querySelector('[data-bind="applySchedBtn"]').click();
  assert.equal(confirmDlg.open, true);
  root.querySelector('[data-dialog-action="confirm"]').click();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(hassIt.calls[0], {
    domain: "select",
    service: "select_option",
    data: { entity_id: "select.lepas_charge_window_mode", option: "fixed" },
  });
  assert.deepEqual(hassIt.calls[1], {
    domain: "button",
    service: "press",
    data: { entity_id: "button.lepas_apply_charging_schedule" },
  });

  // Switching state to "fixed" keeps manualChargeBox visible and departureChargeBox hidden
  card.hass = makeSmartHass({
    "select.lepas_charge_window_mode": makeState("select.lepas_charge_window_mode", "fixed", {
      options: ["off", "fixed", "smart_departure"],
    }),
    "sensor.lepas_scheduled_charging_window": makeState("sensor.lepas_scheduled_charging_window", "23:00 → (+1g) 05:00", {
      start_time: "23:00",
      end_time: "05:00",
      next_day: true,
      window_mode: "fixed",
      effective_action: "enable",
      plan_reason: "fixed_home",
      charge_kind: "ac",
      effective_power_kw: 2.2,
      power_source: "learned_ac",
      away_bypass_active: false,
      quick_override_active: false,
    }),
  }, "it");
  assert.equal(root.querySelector('[data-charge-window-mode="fixed"]').classList.contains("is-active"), true);
  assert.equal(root.querySelector('[data-bind="manualChargeBox"]').classList.contains("hidden"), false);
  assert.equal(root.querySelector('[data-bind="departureChargeBox"]').classList.contains("hidden"), true);

  // Clicking "off" updates draft (0 calls) + shows schedOffBox + keeps applySchedBtn visible as "Disattiva programmazione"
  card._hass.calls.length = 0;
  card._cooldowns = {};
  root.querySelector('[data-charge-window-mode="off"]').click();
  assert.equal(card._hass.calls.length, 0);
  assert.equal(root.querySelector('[data-bind="schedOffBox"]').hidden, false);
  assert.equal(root.querySelector('[data-bind="applySchedBtn"]').hidden, false);
  assert.ok(root.querySelector('[data-bind="applySchedBtn"]').textContent.includes("Disattiva programmazione"));
  root.querySelector('[data-bind="applySchedBtn"]').click();
  root.querySelector('[data-dialog-action="confirm"]').click();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(card._hass.calls[0], {
    domain: "select",
    service: "select_option",
    data: { entity_id: "select.lepas_charge_window_mode", option: "off" },
  });
  assert.deepEqual(card._hass.calls[1], {
    domain: "button",
    service: "press",
    data: { entity_id: "button.lepas_apply_charging_schedule" },
  });

  // 2. Contextual badges: hidden when inactive, shown per attribute condition (IT + EN)
  const badgesRow = root.querySelector('[data-bind="chargeStatusBadges"]');
  const awayBadge = root.querySelector('[data-bind="awayBypassBadge"]');
  const quickBadge = root.querySelector('[data-bind="quickOverrideBadge"]');
  const immBadge = root.querySelector('[data-bind="immediateChargeBadge"]');
  assert.ok(badgesRow && awayBadge && quickBadge && immBadge);
  assert.equal(root.querySelector('[data-bind="chargeStatusBadges"]').hidden, true);
  assert.equal(root.querySelector('[data-bind="awayBypassBadge"]').hidden, true);
  assert.equal(root.querySelector('[data-bind="quickOverrideBadge"]').hidden, true);
  assert.equal(root.querySelector('[data-bind="immediateChargeBadge"]').hidden, true);

  // 2a. away_bypass_active === true -> Bypass fuori casa (must NOT trigger immediateChargeBadge)
  card.hass = makeSmartHass({
    "sensor.lepas_scheduled_charging_window": makeState("sensor.lepas_scheduled_charging_window", "Bypass fuori casa", {
      window_mode: "smart_departure",
      effective_action: "disable",
      plan_reason: "away_bypass",
      charge_kind: "ac",
      effective_power_kw: 2.2,
      power_source: "learned_ac",
      away_bypass_active: true,
      quick_override_active: false,
    }),
  }, "it");
  assert.equal(badgesRow.hidden, false);
  assert.equal(awayBadge.hidden, false);
  assert.equal(awayBadge.textContent, "Bypass fuori casa");
  assert.equal(quickBadge.hidden, true);
  assert.equal(immBadge.hidden, true);

  // 2b. quick_override_active === true (on fixed shows departureChargeBox too)
  card.hass = makeSmartHass({
    "select.lepas_charge_window_mode": makeState("select.lepas_charge_window_mode", "fixed", {
      options: ["off", "fixed", "smart_departure"],
    }),
    "sensor.lepas_scheduled_charging_window": makeState("sensor.lepas_scheduled_charging_window", "02:15 → 07:30", {
      start_time: "02:15",
      end_time: "07:30",
      window_mode: "fixed",
      effective_action: "enable",
      plan_reason: "quick_override",
      charge_kind: "ac",
      effective_power_kw: 2.2,
      power_source: "learned_ac",
      away_bypass_active: false,
      quick_override_active: true,
    }),
  }, "it");
  assert.equal(awayBadge.hidden, true);
  assert.equal(quickBadge.hidden, false);
  assert.equal(quickBadge.textContent, "Override Partenza rapida");
  assert.equal(immBadge.hidden, true);
  assert.equal(root.querySelector('[data-bind="departureChargeBox"]').classList.contains("hidden"), false);

  // 2c. effective_action === "disable" with no_departure_24h -> Ricarica immediata
  card.hass = makeSmartHass({
    "sensor.lepas_scheduled_charging_window": makeState("sensor.lepas_scheduled_charging_window", "Immediata", {
      window_mode: "smart_departure",
      effective_action: "disable",
      plan_reason: "no_departure_24h",
      charge_kind: "ac",
      effective_power_kw: 2.2,
      power_source: "learned_ac",
      away_bypass_active: false,
      quick_override_active: false,
    }),
  }, "it");
  assert.equal(awayBadge.hidden, true);
  assert.equal(quickBadge.hidden, true);
  assert.equal(immBadge.hidden, false);
  assert.equal(immBadge.textContent, "Ricarica immediata");

  // 2d. effective_action === "disable" with late_plug_in (EN labels)
  card.hass = makeSmartHass({
    "sensor.lepas_scheduled_charging_window": makeState("sensor.lepas_scheduled_charging_window", "Immediate", {
      window_mode: "smart_departure",
      effective_action: "disable",
      plan_reason: "late_plug_in",
      charge_kind: "dc",
      effective_power_kw: 24.0,
      power_source: "learned_dc",
      away_bypass_active: false,
      quick_override_active: false,
    }),
  }, "en");
  const immBadgeEn = root.querySelector('[data-bind="immediateChargeBadge"]');
  assert.equal(immBadgeEn.hidden, false);
  assert.equal(immBadgeEn.textContent, "Immediate charging");
  assert.equal(root.querySelector('[data-bind="homePowerSummary"]').textContent, "Auto DC · 24.0 kW");

  // 3. Home charging power row: Auto AC summary, Auto/Manual toggle, decimal input enabled even when Auto is ON
  card.hass = makeSmartHass({}, "it");
  assert.equal(root.querySelector('[data-bind="homePowerSummary"]').textContent, "Auto AC · 2.2 kW");
  const hpInput = root.querySelector('[data-entity-input="number.lepas_home_charge_power"]');
  assert.ok(hpInput, "number.lepas_home_charge_power input must exist");
  assert.equal(hpInput.getAttribute("type"), "number");
  assert.equal(hpInput.getAttribute("min"), "1.4");
  assert.equal(hpInput.getAttribute("max"), "40");
  assert.equal(hpInput.getAttribute("step"), "0.1");
  assert.equal(hpInput.value, "2.3");
  assert.equal(hpInput.disabled, false, "home_charge_power input must stay enabled even when Auto is ON");

  // Toggle Auto -> Manuale calls switch.turn_off
  const autoBtn = root.querySelector('[data-home-power-auto="on"]');
  const manualBtn = root.querySelector('[data-home-power-auto="off"]');
  assert.ok(autoBtn && manualBtn);
  assert.equal(autoBtn.classList.contains("is-emerald"), true);
  assert.equal(manualBtn.classList.contains("is-active"), false);
  manualBtn.click();
  await Promise.resolve();
  assert.deepEqual(card._hass.calls[0], {
    domain: "switch",
    service: "turn_off",
    data: { entity_id: "switch.lepas_home_charge_power_auto" },
  });

  // Set decimal power value 3.7 while Manual is active -> summary "Manuale · 3.7 kW"
  card.hass = makeSmartHass({
    "switch.lepas_home_charge_power_auto": makeState("switch.lepas_home_charge_power_auto", "off"),
    "number.lepas_home_charge_power": makeState("number.lepas_home_charge_power", "3.7", {
      min: 1.4,
      max: 40.0,
      step: 0.1,
      unit_of_measurement: "kW",
    }),
    "sensor.lepas_scheduled_charging_window": makeState("sensor.lepas_scheduled_charging_window", "01:30 → 07:30", {
      start_time: "01:30",
      end_time: "07:30",
      window_mode: "smart_departure",
      effective_action: "enable",
      plan_reason: "smart_home",
      charge_kind: "ac",
      effective_power_kw: 3.7,
      power_source: "manual",
      away_bypass_active: false,
      quick_override_active: false,
    }),
  }, "it");
  assert.equal(root.querySelector('[data-bind="homePowerSummary"]').textContent, "Manuale · 3.7 kW");
  assert.equal(root.querySelector('[data-home-power-auto="off"]').classList.contains("is-active"), true);

  // Changing numeric input calls number.set_value with 0.1 step decimal + clamping
  card._hass.calls.length = 0;
  hpInput.value = "7.4";
  hpInput.dispatchEvent(new Event("change", { bubbles: true }));
  await Promise.resolve();
  assert.deepEqual(card._hass.calls[0], {
    domain: "number",
    service: "set_value",
    data: { entity_id: "number.lepas_home_charge_power", value: 7.4 },
  });
  hpInput.value = "3.74";
  hpInput.dispatchEvent(new Event("change", { bubbles: true }));
  await Promise.resolve();
  assert.deepEqual(card._hass.calls[1], {
    domain: "number",
    service: "set_value",
    data: { entity_id: "number.lepas_home_charge_power", value: 3.7 },
  });
  hpInput.value = "0.5";
  hpInput.dispatchEvent(new Event("change", { bubbles: true }));
  await Promise.resolve();
  assert.deepEqual(card._hass.calls[2], {
    domain: "number",
    service: "set_value",
    data: { entity_id: "number.lepas_home_charge_power", value: 1.4 },
  });
  hpInput.value = "55";
  hpInput.dispatchEvent(new Event("change", { bubbles: true }));
  await Promise.resolve();
  assert.deepEqual(card._hass.calls[3], {
    domain: "number",
    service: "set_value",
    data: { entity_id: "number.lepas_home_charge_power", value: 40 },
  });

  // Toggle Manual -> Auto calls switch.turn_on
  root.querySelector('[data-home-power-auto="on"]').click();
  await Promise.resolve();
  assert.deepEqual(card._hass.calls[4], {
    domain: "switch",
    service: "turn_on",
    data: { entity_id: "switch.lepas_home_charge_power_auto" },
  });

  // Unavailable scheduled_charging_window hides contextual badges cleanly
  card.hass = makeSmartHass({
    "sensor.lepas_scheduled_charging_window": makeState("sensor.lepas_scheduled_charging_window", "unavailable", {
      away_bypass_active: true,
      quick_override_active: true,
      effective_action: "disable",
      plan_reason: "no_departure_24h",
    }),
  }, "it");
  assert.equal(root.querySelector('[data-bind="chargeStatusBadges"]').hidden, true);
  assert.equal(root.querySelector('[data-bind="awayBypassBadge"]').hidden, true);
  assert.equal(root.querySelector('[data-bind="quickOverrideBadge"]').hidden, true);
  assert.equal(root.querySelector('[data-bind="immediateChargeBadge"]').hidden, true);

  // English summary for manual mode
  card.hass = makeSmartHass({
    "switch.lepas_home_charge_power_auto": makeState("switch.lepas_home_charge_power_auto", "off"),
    "sensor.lepas_scheduled_charging_window": makeState("sensor.lepas_scheduled_charging_window", "01:30 → 07:30", {
      window_mode: "smart_departure",
      effective_action: "enable",
      plan_reason: "smart_home",
      charge_kind: "ac",
      effective_power_kw: 3.7,
      power_source: "manual",
      away_bypass_active: false,
      quick_override_active: false,
    }),
  }, "en");
  assert.equal(root.querySelector('[data-bind="homePowerSummary"]').textContent, "Manual · 3.7 kW");

  // 4. AB-LEP-016: car_in_use true -> false MUST NEVER disable charge_window_mode, home_charge_power_auto, or home_charge_power
  const carInUseHass = makeSmartHass({
    "climate.lepas_climate": makeState("climate.lepas_climate", "off", {
      temperature: 21.0,
      min_temp: 16,
      max_temp: 30,
      target_temperature_step: 0.5,
      hvac_modes: ["off", "heat_cool"],
      car_in_use: true,
    }),
    "binary_sensor.lepas_high_voltage_active": makeState("binary_sensor.lepas_high_voltage_active", "on", {
      car_in_use: true,
    }),
  }, "it");
  card.hass = carInUseHass;
  for (const btn of root.querySelectorAll("[data-charge-window-mode]")) {
    assert.equal(btn.disabled, false, "charge_window_mode button must stay enabled when car_in_use is true");
    assert.equal(btn.classList.contains("is-car-in-use"), false);
  }
  for (const btn of root.querySelectorAll("[data-home-power-auto]")) {
    assert.equal(btn.disabled, false, "home_charge_power_auto toggle must stay enabled when car_in_use is true");
    assert.equal(btn.classList.contains("is-car-in-use"), false);
  }
  // Transition en -> it rebuilds DOM: query live hpInput node
  const liveHpInput = root.querySelector('[data-entity-input="number.lepas_home_charge_power"]');
  assert.equal(liveHpInput.disabled, false, "home_charge_power input must stay enabled when car_in_use is true");
  assert.equal(liveHpInput.classList.contains("is-car-in-use"), false);

  // Interactive even while car_in_use is true (applySchedBtn stays enabled too)
  const applySchedBtnCarInUse = root.querySelector('[data-bind="applySchedBtn"]');
  assert.equal(applySchedBtnCarInUse.disabled, false, "applySchedBtn must stay enabled when car_in_use is true");
  assert.equal(applySchedBtnCarInUse.classList.contains("is-car-in-use"), false);
  root.querySelector('[data-charge-window-mode="fixed"]').click();
  root.querySelector('[data-home-power-auto="off"]').click();
  liveHpInput.value = "3.7";
  liveHpInput.dispatchEvent(new Event("change", { bubbles: true }));
  await Promise.resolve();
  assert.equal(carInUseHass.calls.length, 2);
  applySchedBtnCarInUse.click();
  root.querySelector('[data-dialog-action="confirm"]').click();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(carInUseHass.calls.length, 4);

  // Transition car_in_use: true -> false on SAME rendered instance keeps controls enabled and working
  const parkedAfterDriveHass = makeSmartHass({
    "climate.lepas_climate": makeState("climate.lepas_climate", "off", {
      temperature: 21.0,
      min_temp: 16,
      max_temp: 30,
      target_temperature_step: 0.5,
      hvac_modes: ["off", "heat_cool"],
      car_in_use: false,
    }),
    "binary_sensor.lepas_high_voltage_active": makeState("binary_sensor.lepas_high_voltage_active", "off", {
      car_in_use: false,
    }),
  }, "it");
  card._cooldowns = {};
  card.hass = parkedAfterDriveHass;
  for (const btn of root.querySelectorAll("[data-charge-window-mode]")) {
    assert.equal(btn.disabled, false);
    assert.equal(btn.classList.contains("is-car-in-use"), false);
  }
  for (const btn of root.querySelectorAll("[data-home-power-auto]")) {
    assert.equal(btn.disabled, false);
    assert.equal(btn.classList.contains("is-car-in-use"), false);
  }
  assert.equal(root.querySelector('[data-entity-input="number.lepas_home_charge_power"]').disabled, false);
  assert.equal(root.querySelector('[data-bind="applySchedBtn"]').disabled, false);
  root.querySelector('[data-charge-window-mode="off"]').click();
  assert.equal(parkedAfterDriveHass.calls.length, 0);
  root.querySelector('[data-bind="applySchedBtn"]').click();
  root.querySelector('[data-dialog-action="confirm"]').click();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(parkedAfterDriveHass.calls[0], {
    domain: "select",
    service: "select_option",
    data: { entity_id: "select.lepas_charge_window_mode", option: "off" },
  });
  assert.deepEqual(parkedAfterDriveHass.calls[1], {
    domain: "button",
    service: "press",
    data: { entity_id: "button.lepas_apply_charging_schedule" },
  });
});

test("Contextual depChargeStartText for all plan_reason values and updated noDeparturePlanned (IT/EN/NL)", () => {
  const cases = [
    ["already_charged", "Batteria già carica", "Battery already charged", "Accu al vol"],
    ["late_plug_in", "Ricarica immediata (partenza vicina)", "Immediate charging (departure soon)", "Direct laden (vertrek dichtbij)"],
    ["away_bypass", "Fuori casa: ricarica immediata", "Away from home: immediate charging", "Niet thuis: direct laden"],
    ["no_departure_24h", "Partenza oltre 24h: ricarica immediata", "Departure >24h away: immediate charging", "Vertrek >24u: direct laden"],
    ["unknown_location", "Posizione non nota: in attesa", "Location unknown: waiting", "Locatie onbekend: wachtend"],
  ];
  const makeDepHass = ({ lang, depState, departureAt, plannedStart, planReason }) => makeFullHass({
    "select.lepas_charge_window_mode": makeState("select.lepas_charge_window_mode", "smart_departure", {
      options: ["off", "fixed", "smart_departure"],
    }),
    "sensor.lepas_next_departure": makeState("sensor.lepas_next_departure", depState, {
      departure_at: departureAt,
      planned_charge_start: plannedStart,
    }),
    "sensor.lepas_scheduled_charging_window": makeState("sensor.lepas_scheduled_charging_window", "Immediata", {
      window_mode: "smart_departure",
      plan_reason: planReason,
    }),
  }, lang);

  const card = createCard({ layout: "compact", default_tab: "charging" }, makeDepHass({
    lang: "it",
    depState: "Domani mer 07:30",
    departureAt: "2026-11-18T07:30:00+01:00",
    plannedStart: null,
    planReason: "already_charged",
  }));
  const getDepTxt = () => card.shadowRoot.querySelector('[data-bind="depChargeStartText"]').textContent;

  for (const [reason, itLbl, enLbl, nlLbl] of cases) {
    for (const [lang, lbl, depState] of [
      ["it", itLbl, "Domani mer 07:30"],
      ["en", enLbl, "Tomorrow Wed 07:30"],
      ["nl", nlLbl, "Morgen wo 07:30"],
    ]) {
      card.hass = makeDepHass({
        lang,
        depState,
        departureAt: "2026-11-18T07:30:00+01:00",
        plannedStart: null,
        planReason: reason,
      });
      const txt = getDepTxt();
      assert.equal(txt, `${lbl} · ${depState}`);
      assert.equal(txt.includes("·  ·") || txt.includes("··"), false, "Must never produce double separator");
      assert.equal(txt.includes("Nessuna partenza"), false);
      assert.equal(txt.includes("No active departure"), false);
      assert.equal(txt.includes("Geen actief vertrek"), false);
    }

    // Dead nextDep (unavailable / whitespace) with stale departure_at must fall back to noDeparturePlanned
    card.hass = makeDepHass({
      lang: "it",
      depState: "unavailable",
      departureAt: "2026-11-18T07:30:00+01:00",
      plannedStart: null,
      planReason: reason,
    });
    assert.equal(getDepTxt(), "Nessuna partenza attiva: abilita un giorno in Partenze.");
  }

  // Missing or unmapped plan_reason (e.g. mode_off) with departure_at -> explicit fallback, never noDeparturePlanned
  for (const [lang, depState, expected] of [
    ["it", "Domani mer 07:30", "Avvio carica: — · Domani mer 07:30"],
    ["en", "Tomorrow Wed 07:30", "Charge start: — · Tomorrow Wed 07:30"],
    ["nl", "Morgen wo 07:30", "Start laden: — · Morgen wo 07:30"],
  ]) {
    card.hass = makeDepHass({
      lang,
      depState,
      departureAt: "2026-11-18T07:30:00+01:00",
      plannedStart: null,
      planReason: "mode_off",
    });
    assert.equal(getDepTxt(), expected);
    card.hass = makeDepHass({
      lang,
      depState,
      departureAt: "2026-11-18T07:30:00+01:00",
      plannedStart: null,
      planReason: null,
    });
    assert.equal(getDepTxt(), expected);
  }

  // departure_at: null -> updated noDeparturePlanned across IT / EN / NL
  for (const [lang, expected] of [
    ["it", "Nessuna partenza attiva: abilita un giorno in Partenze."],
    ["en", "No active departure: enable a day in Departures."],
    ["nl", "Geen actief vertrek: schakel een dag in bij Vertrek."],
  ]) {
    card.hass = makeDepHass({
      lang,
      depState: "Disattivata",
      departureAt: null,
      plannedStart: null,
      planReason: "no_departure_24h",
    });
    assert.equal(getDepTxt(), expected);
  }
});

test("homePowerSummary Auto fallback labels (IT/EN/NL) and optimistic Auto <-> Manual flash-free rollback", async () => {
  const makePowerHass = ({ lang = "it", autoState = "on", manualKw = "2.3", powerSource = "manual", effectiveKw = 2.3 } = {}) => makeFullHass({
    "switch.lepas_home_charge_power_auto": makeState("switch.lepas_home_charge_power_auto", autoState),
    "number.lepas_home_charge_power": makeState("number.lepas_home_charge_power", manualKw, {
      min: 1.4,
      max: 40.0,
      step: 0.1,
      unit_of_measurement: "kW",
    }),
    "sensor.lepas_scheduled_charging_window": makeState("sensor.lepas_scheduled_charging_window", "01:30 → 07:30", {
      window_mode: "smart_departure",
      power_source: powerSource,
      effective_power_kw: effectiveKw,
    }),
  }, lang);

  const card = createCard({ layout: "compact", default_tab: "charging" }, makePowerHass({ lang: "it", autoState: "on", manualKw: "2.3", powerSource: "manual", effectiveKw: 2.3 }));
  const getSummary = () => card.shadowRoot.querySelector('[data-bind="homePowerSummary"]');

  // Auto ON + power_source: "manual" -> Auto fallback label without emerald/glacier across IT / EN / NL
  for (const [lang, expected] of [
    ["it", "Auto (base) · 2.3 kW"],
    ["en", "Auto (fallback) · 2.3 kW"],
    ["nl", "Auto (basis) · 2.3 kW"],
  ]) {
    card.hass = makePowerHass({ lang, autoState: "on", manualKw: "2.3", powerSource: "manual", effectiveKw: 2.3 });
    const summary = getSummary();
    assert.equal(summary.textContent, expected);
    assert.equal(summary.classList.contains("is-emerald"), false);
    assert.equal(summary.classList.contains("is-glacier"), false);
  }

  // Auto OFF + manual -> Manuale · 3.7 kW
  card.hass = makePowerHass({ lang: "it", autoState: "off", manualKw: "3.7", powerSource: "manual", effectiveKw: 3.7 });
  assert.equal(getSummary().textContent, "Manuale · 3.7 kW");

  // Optimistic Auto -> Manual while backend still reports learned_ac 2.2 kW (manual input is 3.7 kW)
  let rejectToggle;
  const autoAcHass = makePowerHass({ lang: "it", autoState: "on", manualKw: "3.7", powerSource: "learned_ac", effectiveKw: 2.2 });
  autoAcHass.callService = (domain, service, data) => {
    autoAcHass.calls.push({ domain, service, data });
    return new Promise((_, reject) => {
      rejectToggle = reject;
    });
  };
  card.hass = autoAcHass;
  assert.equal(getSummary().textContent, "Auto AC · 2.2 kW");
  assert.equal(getSummary().classList.contains("is-emerald"), true);

  const root = card.shadowRoot;
  const autoBtn = root.querySelector('[data-home-power-auto="on"]');
  const manualBtn = root.querySelector('[data-home-power-auto="off"]');
  manualBtn.click();

  // Immediately shows Manuale · 3.7 kW (no "Auto AC" or 2.2 kW flash), pending on both buttons
  assert.equal(getSummary().textContent, "Manuale · 3.7 kW");
  assert.equal(getSummary().classList.contains("is-emerald"), false);
  assert.equal(getSummary().classList.contains("is-glacier"), false);
  assert.equal(manualBtn.classList.contains("is-active"), true);
  assert.equal(autoBtn.classList.contains("is-active"), false);
  assert.equal(manualBtn.classList.contains("is-pending"), true);

  // Double-click guard while in-flight
  autoBtn.click();
  assert.equal(autoAcHass.calls.length, 1, "Pending guard must block double-click on home_charge_power_auto");

  // Reject -> rolls back to Auto AC · 2.2 kW and clears pending
  rejectToggle(new Error("Switch failed"));
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(getSummary().textContent, "Auto AC · 2.2 kW");
  assert.equal(getSummary().classList.contains("is-emerald"), true);
  assert.equal(autoBtn.classList.contains("is-active"), true);
  assert.equal(manualBtn.classList.contains("is-active"), false);
  assert.equal(manualBtn.classList.contains("is-pending"), false);
  assert.ok(root.querySelector('[role="alert"].error-banner').textContent.includes("Switch failed"));
});

test("focusout resync and syncInputVal pending guard for time and number inputs + chargeStartTime draft guard", async () => {
  const makeInputHass = (timeVal = "23:00:00", powerVal = "2.3", quickTimeVal = "07:30:00") => makeFullHass({
    "select.lepas_charge_window_mode": makeState("select.lepas_charge_window_mode", "fixed", {
      options: ["off", "fixed", "smart_departure"],
    }),
    "number.lepas_home_charge_power": makeState("number.lepas_home_charge_power", powerVal, {
      min: 1.4,
      max: 40.0,
      step: 0.1,
      unit_of_measurement: "kW",
    }),
    "time.lepas_charge_start_time": makeState("time.lepas_charge_start_time", timeVal),
    "time.lepas_quick_departure_time": makeState("time.lepas_quick_departure_time", quickTimeVal),
  }, "it");

  const card = createCard({ layout: "compact", default_tab: "charging" }, makeInputHass("23:00:00", "2.3", "07:30:00"));
  const root = card.shadowRoot;
  const chgTimeInput = root.querySelector('[data-entity-input="time.lepas_charge_start_time"]');
  const quickTimeInput = root.querySelector('[data-entity-input="time.lepas_quick_departure_time"]');
  const hpInput = root.querySelector('[data-entity-input="number.lepas_home_charge_power"]');

  // 1. Aborted edit on non-dirty chgStartTime: protected while focused, resyncs on focusout
  chgTimeInput.focus();
  chgTimeInput.value = "04:15";
  card.hass = makeInputHass("23:00:00", "2.3", "07:30:00");
  assert.equal(chgTimeInput.value, "04:15");
  root.activeElement = null;
  chgTimeInput.dispatchEvent(new Event("focusout", { bubbles: true, composed: true }));
  assert.equal(chgTimeInput.value, "23:00");

  // 1b. Committed draft on chgStartTime: protected across focusout and unrelated hass re-renders (0 callService)
  chgTimeInput.focus();
  chgTimeInput.value = "04:15";
  chgTimeInput.dispatchEvent(new Event("change", { bubbles: true }));
  assert.equal(card._hass.calls.length, 0);
  assert.equal(card._chargeDraftDirty, true);
  root.activeElement = null;
  chgTimeInput.dispatchEvent(new Event("focusout", { bubbles: true, composed: true }));
  assert.equal(chgTimeInput.value, "04:15", "focusout must preserve dirty chgStartTime draft");
  card.hass = makeInputHass("23:00:00", "2.3", "07:30:00");
  assert.equal(chgTimeInput.value, "04:15", "syncInputVal must preserve dirty chgStartTime draft across renders");
  // Revert back to HA value clears dirty flag
  chgTimeInput.value = "23:00";
  chgTimeInput.dispatchEvent(new Event("change", { bubbles: true }));
  assert.equal(card._chargeDraftDirty, false);

  // 2. Aborted edit on number input: protected while focused, resyncs on focusout without pending
  hpInput.focus();
  hpInput.value = "9.9";
  card.hass = makeInputHass("23:00:00", "2.3", "07:30:00");
  assert.equal(hpInput.value, "9.9");
  root.activeElement = null;
  hpInput.dispatchEvent(new Event("focusout", { bubbles: true, composed: true }));
  assert.equal(hpInput.value, "2.3");

  // 3. Committed edit in-flight on immediate inputs (quick_departure_time + home_charge_power): focusout + intermediate render must NOT overwrite
  let resolveTime;
  let resolveNum;
  const pendingHass = makeInputHass("23:00:00", "2.3", "07:30:00");
  pendingHass.callService = (domain, service, data) => {
    pendingHass.calls.push({ domain, service, data });
    return new Promise((resolve) => {
      if (domain === "time") resolveTime = resolve;
      else if (domain === "number") resolveNum = resolve;
    });
  };
  card.hass = pendingHass;

  quickTimeInput.focus();
  quickTimeInput.value = "08:45";
  quickTimeInput.dispatchEvent(new Event("change", { bubbles: true }));
  hpInput.focus();
  hpInput.value = "7.4";
  hpInput.dispatchEvent(new Event("change", { bubbles: true }));

  root.activeElement = null;
  quickTimeInput.dispatchEvent(new Event("focusout", { bubbles: true, composed: true }));
  hpInput.dispatchEvent(new Event("focusout", { bubbles: true, composed: true }));
  assert.equal(quickTimeInput.value, "08:45", "focusout must not clobber pending time input");
  assert.equal(hpInput.value, "7.4", "focusout must not clobber pending number input");

  const staleHass = makeInputHass("23:00:00", "2.3", "07:30:00");
  staleHass.callService = pendingHass.callService;
  card.hass = staleHass;
  assert.equal(quickTimeInput.value, "08:45", "syncInputVal must preserve pending time input across renders");
  assert.equal(hpInput.value, "7.4", "syncInputVal must preserve pending number input across renders");

  const settledHass = makeInputHass("23:00:00", "7.4", "08:45:00");
  card._hass = settledHass;
  resolveTime();
  resolveNum();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(quickTimeInput.value, "08:45");
  assert.equal(hpInput.value, "7.4");

  // Verify settle rollback when backend did not change (e.g. stale state after reject/no-op)
  let rejectTime;
  const rollbackHass = makeInputHass("23:00:00", "2.3", "07:30:00");
  rollbackHass.callService = (domain, service, data) => {
    rollbackHass.calls.push({ domain, service, data });
    return new Promise((_, reject) => {
      rejectTime = reject;
    });
  };
  card.hass = rollbackHass;
  quickTimeInput.focus();
  quickTimeInput.value = "09:30";
  quickTimeInput.dispatchEvent(new Event("change", { bubbles: true }));
  root.activeElement = null;
  quickTimeInput.dispatchEvent(new Event("focusout", { bubbles: true, composed: true }));
  assert.equal(quickTimeInput.value, "09:30");
  rejectTime(new Error("Time rejected"));
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(quickTimeInput.value, "07:30", "Failed time commit must resync to entity state on settle");
});

test("Pending guards, optimistic 10s TTL expiration, and draft/optimistic disconnectedCallback cleanup", async () => {
  // 1. Optimistic 10s TTL timer expiration (homePowerAuto + climateExtras) and draft persistence vs disconnectedCallback() cleanup
  const origSetTimeout = globalThis.setTimeout;
  const origClearTimeout = globalThis.clearTimeout;
  const origDateNow = Date.now;
  let fakeNow = Date.parse("2026-11-27T10:00:00.000Z");
  let nextTimerId = 1;
  const scheduled = new Map();
  const clearedIds = [];

  Date.now = () => fakeNow;
  globalThis.setTimeout = (fn, ms) => {
    const id = nextTimerId++;
    scheduled.set(id, { fn, ms });
    return {
      id,
      unref() {},
      valueOf() { return id; },
    };
  };
  globalThis.clearTimeout = (handle) => {
    const id = (handle && typeof handle === "object" && "id" in handle) ? handle.id : handle;
    clearedIds.push(id);
    scheduled.delete(id);
  };

  try {
    const ttlHass = makeFullHass({
      "select.lepas_charge_window_mode": makeState("select.lepas_charge_window_mode", "smart_departure", {
        options: ["off", "fixed", "smart_departure"],
      }),
      "switch.lepas_home_charge_power_auto": makeState("switch.lepas_home_charge_power_auto", "on"),
      "select.lepas_charge_days": makeState("select.lepas_charge_days", "weekdays", {
        options: ["all_days", "weekdays", "weekend", "mon_wed_fri", "tue_thu_sat", "custom"],
        days: [1, 2, 3, 4, 5],
      }),
      "sensor.lepas_next_departure": makeState("sensor.lepas_next_departure", "Domani mer 07:30", {
        departure_at: "2026-11-18T07:30:00+01:00",
        allowed_climate_extras: ["driver_seat_heating", "steering_wheel_heating"],
        climate_extras: ["driver_seat_heating"],
      }),
    }, "it");
    const ttlCard = createCard({ layout: "compact", default_tab: "charging" }, ttlHass);
    const tRoot = ttlCard.shadowRoot;
    const optTimers = () => (ttlCard._optimisticTimer && scheduled.has(ttlCard._optimisticTimer.id)
      ? [[ttlCard._optimisticTimer.id, scheduled.get(ttlCard._optimisticTimer.id)]]
      : []);

    // t = 0: set home_charge_power_auto optimistically -> arms 10000ms timer
    tRoot.querySelector('[data-home-power-auto="off"]').click();
    await Promise.resolve();
    assert.equal(tRoot.querySelector('[data-home-power-auto="off"]').classList.contains("is-active"), true);
    assert.equal(optTimers().length, 1);
    const [tId1, entry1] = optTimers()[0];
    assert.equal(entry1.ms, 10000);

    // t = 4000ms: set climate_extra optimistically -> clears timer 1 and re-arms with min remaining 6000ms
    fakeNow += 4000;
    tRoot.querySelector('[data-climate-extra="steering_wheel_heating"]').click();
    await Promise.resolve();
    assert.ok(clearedIds.includes(tId1));
    assert.equal(optTimers().length, 1);
    assert.equal(tRoot.querySelector('[data-climate-extra="steering_wheel_heating"]').classList.contains("is-active"), true);
    const [tId2, entry2] = optTimers()[0];
    assert.equal(entry2.ms, 6000);

    // t = 10000ms: home_charge_power_auto expires and rolls back; climate_extra remains active and re-arms for 4000ms
    fakeNow += 6000;
    scheduled.delete(tId2);
    entry2.fn();
    assert.equal(tRoot.querySelector('[data-home-power-auto="on"]').classList.contains("is-active"), true);
    assert.equal(tRoot.querySelector('[data-climate-extra="steering_wheel_heating"]').classList.contains("is-active"), true);
    assert.equal(optTimers().length, 1);
    const [tId3, entry3] = optTimers()[0];
    assert.equal(entry3.ms, 4000);

    // t = 14000ms: climate_extra expires and rolls back
    fakeNow += 4000;
    scheduled.delete(tId3);
    entry3.fn();
    assert.equal(tRoot.querySelector('[data-climate-extra="steering_wheel_heating"]').classList.contains("is-active"), false);
    assert.equal(optTimers().length, 0);

    // Draft edits do NOT expire after 10s, and are cleared by disconnectedCallback() (AB-LEP-020)
    tRoot.querySelector('[data-charge-window-mode="fixed"]').click();
    tRoot.querySelector('[data-charge-day="6"]').click();
    assert.equal(ttlCard._chargeDraftDirty, true);
    fakeNow += 15000;
    ttlCard.hass = ttlHass;
    assert.equal(ttlCard._chargeDraftDirty, true);
    assert.equal(ttlCard._chargeDraft.mode, "fixed");

    // Re-arm optimistic buffers too, then verify disconnectedCallback() clears timer, optimistic buffers, and _chargeDraft
    tRoot.querySelector('[data-home-power-auto="off"]').click();
    tRoot.querySelector('[data-climate-extra="steering_wheel_heating"]').click();
    await Promise.resolve();
    assert.equal(optTimers().length, 1);
    const [activeTimerId] = optTimers()[0];
    ttlCard.disconnectedCallback();
    assert.ok(clearedIds.includes(activeTimerId), "disconnectedCallback must clear active _optimisticTimer");
    assert.equal(scheduled.size, 0);
    assert.equal(ttlCard._chargeDraft, null);
    assert.equal(ttlCard._chargeDraftDirty, false);
    assert.equal(ttlCard._optimisticHomePowerAuto, null);
    assert.equal(ttlCard._optimisticClimateExtras, null);
  } finally {
    globalThis.setTimeout = origSetTimeout;
    globalThis.clearTimeout = origClearTimeout;
    Date.now = origDateNow;
  }
});

test("Adaptive charging timeline (plan-only): off, fixed draft, smart preview during charging, non-enable empty state, midnight wrap, and legacy fallback", async () => {
  const h = LepasCard._helpers;
  assert.equal(typeof h.minutesToHhmm, "function", "minutesToHhmm helper must be exported");
  assert.equal(typeof h.parseRemainingChargeMinutes, "function", "parseRemainingChargeMinutes helper must be exported");
  assert.equal(typeof h.resolveChargeTimelineState, "function", "resolveChargeTimelineState helper must be exported");

  const tIt = h.getTexts("it");
  const tEn = h.getTexts("en");
  const tNl = h.getTexts("nl");

  // parseRemainingChargeMinutes edge cases
  assert.equal(h.parseRemainingChargeMinutes(makeState("sensor.lepas_remaining_charge_time", "101", { unit_of_measurement: "min" })), 101);
  assert.equal(h.parseRemainingChargeMinutes(makeState("sensor.lepas_remaining_charge_time", "1.5", { unit_of_measurement: "h" })), 90);
  assert.equal(h.parseRemainingChargeMinutes(makeState("sensor.lepas_remaining_charge_time", "0", { unit_of_measurement: "min" })), null);
  assert.equal(h.parseRemainingChargeMinutes(makeState("sensor.lepas_remaining_charge_time", "65535", { unit_of_measurement: "min" })), null);
  assert.equal(h.parseRemainingChargeMinutes(makeState("sensor.lepas_remaining_charge_time", "unknown")), null);

  // 1. Smart departure with smart_preview_action != "enable" (e.g. late_plug_in) while charging -> empty bar, NEVER live
  const immediateSmart = h.resolveChargeTimelineState({
    schedWinAlive: true,
    swAttrs: {
      start_time: "10:15",
      end_time: "18:15",
      next_day: false,
      window_mode: "smart_departure",
      effective_action: "disable",
      plan_reason: "late_plug_in",
      smart_preview_action: "disable",
      smart_preview_reason: "late_plug_in",
    },
    swState: "10:15 → 18:15 · Tutti i giorni",
    winMode: "smart_departure",
    t: tIt,
  });
  assert.equal(immediateSmart.visible, true);
  assert.equal(immediateSmart.kind, "empty");
  assert.equal(immediateSmart.segs.length, 0);
  assert.equal(immediateSmart.label, tIt.timelineImmediateIdle);

  // 2. Smart departure during charging_active WITH smart_preview_action: "enable" -> shows smart_preview window (NEVER live)
  const previewWhileCharging = h.resolveChargeTimelineState({
    schedWinAlive: true,
    swAttrs: {
      start_time: "22:56",
      end_time: "06:26",
      window_mode: "smart_departure",
      effective_action: "noop",
      plan_reason: "charging_active",
      smart_preview_action: "enable",
      smart_preview_start_time: "05:45",
      smart_preview_end_time: "13:15",
      smart_preview_next_day: false,
    },
    winMode: "smart_departure",
    t: tIt,
  });
  assert.equal(previewWhileCharging.visible, true);
  assert.equal(previewWhileCharging.kind, "scheduled");
  assert.equal(previewWhileCharging.segs.length, 1);
  assert.equal(previewWhileCharging.label, "05:45 → 13:15");

  // 3. Smart immediate idle (not charging) -> empty bar + localized idle text (IT / EN / NL)
  assert.equal(
    h.resolveChargeTimelineState({
      schedWinAlive: true,
      swAttrs: { window_mode: "smart_departure", effective_action: "disable", plan_reason: "no_departure_24h" },
      winMode: "smart_departure",
      t: tEn,
    }).label,
    tEn.timelineImmediateIdle
  );
  assert.equal(
    h.resolveChargeTimelineState({
      schedWinAlive: true,
      swAttrs: { window_mode: "smart_departure", effective_action: "disable", plan_reason: "no_departure_24h" },
      winMode: "smart_departure",
      t: tNl,
    }).label,
    tNl.timelineImmediateIdle
  );

  // 4. Smart already_charged -> empty bar + smartAlreadyCharged
  const fullSmart = h.resolveChargeTimelineState({
    schedWinAlive: true,
    swAttrs: { start_time: "10:15", end_time: "18:15", window_mode: "smart_departure", effective_action: "noop", plan_reason: "already_charged" },
    winMode: "smart_departure",
    t: tIt,
  });
  assert.equal(fullSmart.kind, "empty");
  assert.equal(fullSmart.segs.length, 0);
  assert.equal(fullSmart.label, tIt.smartAlreadyCharged);

  // 5. Smart scheduled (enable) -> adaptive window bar
  const schedSmart = h.resolveChargeTimelineState({
    schedWinAlive: true,
    swAttrs: { start_time: "03:45", end_time: "07:30", next_day: false, window_mode: "smart_departure", effective_action: "enable", plan_reason: "smart_home" },
    winMode: "smart_departure",
    t: tIt,
  });
  assert.equal(schedSmart.kind, "scheduled");
  assert.equal(schedSmart.segs.length, 1);
  assert.equal(schedSmart.label, "03:45 → 07:30");

  // 6. Fixed mode uses draftStartTime + draftDurationHours (including midnight wrap), never live
  const fixedDraft = h.resolveChargeTimelineState({
    schedWinAlive: true,
    swAttrs: { start_time: "10:15", end_time: "18:15", next_day: false, window_mode: "fixed", effective_action: "enable", plan_reason: "fixed_home" },
    winMode: "fixed",
    draftStartTime: "22:00",
    draftDurationHours: 4,
    t: tIt,
  });
  assert.equal(fixedDraft.kind, "scheduled");
  assert.equal(fixedDraft.segs.length, 2);
  assert.equal(fixedDraft.label, "22:00 → 02:00");

  // 7. Fixed + away_bypass fallback when no draft overrides -> fixed window or smartAwayBypass when winMode != fixed
  const awaySmart = h.resolveChargeTimelineState({
    schedWinAlive: true,
    swAttrs: { start_time: "10:15", end_time: "18:15", window_mode: "smart_departure", effective_action: "disable", plan_reason: "away_bypass", away_bypass_active: true },
    winMode: "smart_departure",
    t: tIt,
  });
  assert.equal(awaySmart.kind, "empty");
  assert.equal(awaySmart.segs.length, 0);
  assert.equal(awaySmart.label, tIt.smartAwayBypass);

  // 8. Mode Off -> hidden
  const offState = h.resolveChargeTimelineState({
    schedWinAlive: true,
    swAttrs: { start_time: "10:15", end_time: "18:15", window_mode: "off", effective_action: "noop", plan_reason: "mode_off" },
    winMode: "off",
    t: tIt,
  });
  assert.equal(offState.visible, false);
  assert.equal(offState.kind, "hidden");
  assert.equal(offState.segs.length, 0);

  // 9. Legacy backend (no winMode, no effective_action, no window_mode) -> preserves scheduled bar
  const legacy = h.resolveChargeTimelineState({
    schedWinAlive: true,
    swAttrs: { start_time: "23:00", end_time: "05:00", next_day: true },
    swState: "23:00 → (+1g) 05:00",
    winMode: "",
    t: tIt,
  });
  assert.equal(legacy.visible, true);
  assert.equal(legacy.kind, "scheduled");
  assert.equal(legacy.segs.length, 2);
  assert.equal(legacy.label, "23:00 → 05:00");

  // DOM integration checks on compact charging tab
  const makeTimelineHass = (overrides = {}) => makeFullHass({
    "select.lepas_charge_window_mode": makeState("select.lepas_charge_window_mode", "smart_departure", {
      options: ["off", "fixed", "smart_departure"],
    }),
    "sensor.lepas_remaining_charge_time": makeState("sensor.lepas_remaining_charge_time", "101", { unit_of_measurement: "min" }),
    "sensor.lepas_scheduled_charging_window": makeState("sensor.lepas_scheduled_charging_window", "10:15 → 18:15 · Tutti i giorni", {
      start_time: "10:15",
      end_time: "18:15",
      next_day: false,
      window_mode: "smart_departure",
      effective_action: "disable",
      plan_reason: "late_plug_in",
      smart_preview_action: "disable",
      smart_preview_reason: "late_plug_in",
      away_bypass_active: false,
      quick_override_active: false,
    }),
    ...overrides,
  }, "it");

  // DOM 1: smart_departure + late_plug_in + charging -> empty bar (never live session ETA)
  const card = createCard({ layout: "compact", default_tab: "charging" }, makeTimelineHass());
  const root = card.shadowRoot;
  const wrap = root.querySelector('[data-bind="timelineWrap"]');
  const track = root.querySelector('[data-bind="timelineTrack"]');
  const swTxt = root.querySelector('[data-bind="schedWindowText"]');
  assert.ok(wrap && track && swTxt);
  assert.equal(wrap.hidden, false);
  assert.equal(track.getAttribute("data-timeline-kind"), "empty");
  assert.equal(root.querySelectorAll("[data-timeline-seg]").length, 0);
  assert.equal(swTxt.textContent, tIt.timelineImmediateIdle);

  // DOM 2: smart_departure + charging_active WITH smart_preview -> shows preview plan window 05:45 → 13:15 (never live)
  card.hass = makeTimelineHass({
    "sensor.lepas_next_departure": makeState("sensor.lepas_next_departure", "Domani gio 13:25 (clima 13:15)", {
      departure_at: "2026-12-03T13:25:00+01:00",
      planned_charge_start: null,
    }),
    "sensor.lepas_scheduled_charging_window": makeState("sensor.lepas_scheduled_charging_window", "22:56 → 06:26", {
      start_time: "22:56",
      end_time: "06:26",
      window_mode: "smart_departure",
      effective_action: "noop",
      plan_reason: "charging_active",
      smart_preview_action: "enable",
      smart_preview_start_time: "05:45",
      smart_preview_end_time: "13:15",
      smart_preview_target_time: "13:15",
      smart_preview_next_day: false,
    }),
  });
  assert.equal(wrap.hidden, false);
  assert.equal(track.getAttribute("data-timeline-kind"), "scheduled");
  assert.equal(root.querySelectorAll("[data-timeline-seg]").length, 1);
  assert.equal(swTxt.textContent, "05:45 → 13:15");
  assert.equal(root.querySelector('[data-bind="depChargeStartText"]').textContent, "Avvio stimato: 05:45 (fine ~13:15) · Domani gio 13:25 (clima 13:15)");

  // DOM 3: fixed active -> draft edit start/duration updates timeline immediately; draft click to off hides timelineWrap & shows schedOffBox
  card.hass = makeTimelineHass({
    "select.lepas_charge_window_mode": makeState("select.lepas_charge_window_mode", "fixed", {
      options: ["off", "fixed", "smart_departure"],
    }),
    "sensor.lepas_scheduled_charging_window": makeState("sensor.lepas_scheduled_charging_window", "23:00 → 05:00", {
      start_time: "23:00",
      end_time: "05:00",
      next_day: true,
      window_mode: "fixed",
      effective_action: "enable",
      plan_reason: "fixed_home",
    }),
  });
  assert.equal(wrap.hidden, false);
  assert.equal(track.getAttribute("data-timeline-kind"), "scheduled");
  assert.equal(swTxt.textContent, "23:00 → 05:00");
  root.querySelector('[data-action-id="charge_dur_up"]').click();
  assert.equal(swTxt.textContent, "23:00 → 06:00");
  root.querySelector('[data-charge-window-mode="off"]').click();
  assert.equal(wrap.hidden, true);
  assert.equal(wrap.classList.contains("hidden"), true);
  assert.equal(root.querySelector('[data-bind="schedOffBox"]').hidden, false);
});

test("3-tab schedule switcher, dedicated Quick Departure panel, scoped extras/duration, non-colliding quickApplyDepBtn, a11y, and cross-scope optimistic isolation", async () => {
  const h = LepasCard._helpers;

  // 1. I18N labels across it / en / nl
  assert.equal(h.getTexts("it").scheduledCharging, "Ricarica programmata");
  assert.equal(h.getTexts("it").departures, "Partenze programmate");
  assert.equal(h.getTexts("it").quickDeparture, "Partenza rapida");
  assert.equal(h.getTexts("en").scheduledCharging, "Scheduled charging");
  assert.equal(h.getTexts("en").departures, "Scheduled departures");
  assert.equal(h.getTexts("en").quickDeparture, "Quick departure");
  assert.equal(h.getTexts("nl").scheduledCharging, "Gepland laden");
  assert.equal(h.getTexts("nl").departures, "Gepland vertrek");
  assert.equal(h.getTexts("nl").quickDeparture, "Snel vertrek");
  for (const lang of ["it", "en", "nl"]) {
    const d = h.getTexts(lang);
    assert.equal(typeof d.quickDepartureNote, "string");
    assert.ok(d.quickDepartureNote.trim().length > 10);
    assert.equal(typeof d.scheduleTabsAriaLabel, "string");
    assert.ok(d.scheduleTabsAriaLabel.trim().length > 5);
  }

  // 2. Full 3-panel hass fixture with independent quick_departure_preclimate_duration & quick_climate_extras
  const makeQuickHass = (overrides = {}, lang = "it") => {
    const hass = makeFullHass({
      "switch.lepas_quick_departure": makeState("switch.lepas_quick_departure", "off"),
      "time.lepas_quick_departure_time": makeState("time.lepas_quick_departure_time", "08:15:00"),
      "number.lepas_departure_preclimate_duration": makeState("number.lepas_departure_preclimate_duration", "10", {
        min: 5, max: 15, step: 5, allowed_durations: [5, 10, 15],
      }),
      "number.lepas_quick_departure_preclimate_duration": makeState("number.lepas_quick_departure_preclimate_duration", "15", {
        min: 5, max: 15, step: 5, allowed_durations: [5, 10, 15],
      }),
      "button.lepas_apply_departure_schedule": makeState("button.lepas_apply_departure_schedule", "unknown"),
      "sensor.lepas_scheduled_departure": makeState("sensor.lepas_scheduled_departure", "07:30", {
        attiva: true,
        orario: "07:30",
        giorni: [1, 3, 5],
        synced_with_ha: false,
        has_pending_changes: true,
      }),
      "sensor.lepas_next_departure": makeState("sensor.lepas_next_departure", "Domani 08:15", {
        departure_at: "2026-11-18T08:15:00+01:00",
        planned_charge_start: "04:15",
        allowed_climate_extras: ["driver_seat_heating", "steering_wheel_heating", "windshield_defrost"],
        climate_extras: ["driver_seat_heating"],
        quick_climate_extras: ["steering_wheel_heating"],
      }),
      ...overrides,
    }, lang);
    for (const ent of Object.values(hass.entities)) {
      ent.config_entry_id = "entry_quick_1";
    }
    return hass;
  };

  const hassIt = makeQuickHass({}, "it");
  const card = createCard({ layout: "compact", default_tab: "charging" }, hassIt);
  const root = card.shadowRoot;
  const styleText = root.querySelector("style").textContent;

  // CSS WCAG 1.4.1 forced-colors border-bottom underline + wrap rules
  assert.ok(styleText.includes('.schedule-switcher .seg-btn[aria-selected="true"]::after'));
  assert.ok(styleText.includes("border-bottom: 2px solid var(--lp-text)"));
  assert.ok(styleText.includes("white-space: normal; overflow-wrap: break-word"));

  // 3. 3-tab WAI-ARIA tablist/tab/tabpanel & keyboard ArrowRight/ArrowLeft/Home/End
  const tablist = root.querySelector(".schedule-switcher");
  assert.ok(tablist);
  assert.equal(tablist.classList.contains("has-3-tabs"), true);
  assert.equal(tablist.getAttribute("role"), "tablist");
  assert.equal(tablist.getAttribute("aria-label"), h.getTexts("it").scheduleTabsAriaLabel);

  const tabCharge = root.querySelector('[data-schedule-tab="charge"]');
  const tabDep = root.querySelector('[data-schedule-tab="departure"]');
  const tabQuick = root.querySelector('[data-schedule-tab="quick"]');
  const pCharge = root.querySelector('[data-schedule-panel="charge"]');
  const pDep = root.querySelector('[data-schedule-panel="departure"]');
  const pQuick = root.querySelector('[data-schedule-panel="quick"]');
  assert.ok(tabCharge && tabDep && tabQuick && pCharge && pDep && pQuick);

  for (const [tab, panel, id] of [
    [tabCharge, pCharge, "lp-sched-tab-charge"],
    [tabDep, pDep, "lp-sched-tab-departure"],
    [tabQuick, pQuick, "lp-sched-tab-quick"],
  ]) {
    assert.equal(tab.getAttribute("role"), "tab");
    assert.equal(tab.getAttribute("id"), id);
    assert.equal(tab.hasAttribute("aria-controls"), false, "Tabs must NOT emit aria-controls");
    assert.equal(panel.getAttribute("role"), "tabpanel");
    assert.equal(panel.getAttribute("aria-labelledby"), id);
  }
  assert.equal(tabCharge.getAttribute("aria-selected"), "true");
  assert.equal(tabCharge.hasAttribute("tabindex"), false);
  assert.equal(tabDep.getAttribute("tabindex"), "-1");
  assert.equal(tabQuick.getAttribute("tabindex"), "-1");

  tabCharge.dispatchEvent(new MiniEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
  assert.equal(tabDep.getAttribute("aria-selected"), "true");
  assert.equal(pDep.hasAttribute("inert"), false);
  assert.equal(pDep.classList.contains("is-schedule-hidden"), false);
  assert.equal(pCharge.hasAttribute("inert"), true);

  tabDep.dispatchEvent(new MiniEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
  assert.equal(tabQuick.getAttribute("aria-selected"), "true");
  assert.equal(pQuick.hasAttribute("inert"), false);
  assert.equal(pQuick.getAttribute("aria-hidden"), "false");
  assert.equal(pQuick.classList.contains("is-schedule-hidden"), false);
  assert.equal(tabQuick.hasAttribute("tabindex"), false);
  assert.equal(tabDep.getAttribute("tabindex"), "-1");

  tabQuick.dispatchEvent(new MiniEvent("keydown", { key: "Home", bubbles: true, cancelable: true }));
  assert.equal(tabCharge.getAttribute("aria-selected"), "true");
  tabCharge.dispatchEvent(new MiniEvent("keydown", { key: "End", bubbles: true, cancelable: true }));
  assert.equal(tabQuick.getAttribute("aria-selected"), "true");
  tabQuick.dispatchEvent(new MiniEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true }));
  assert.equal(tabDep.getAttribute("aria-selected"), "true");

  // 4. quickDepBtn & quickDepTime live inside quick panel, NOT departure panel; quickDepSurface readouts & dot
  assert.ok(pQuick.querySelector('[data-bind="quickDepBtn"]'));
  assert.ok(pQuick.querySelector('[data-entity-input="time.lepas_quick_departure_time"]'));
  assert.equal(pDep.querySelector('[data-bind="quickDepBtn"]'), null);
  assert.equal(pDep.querySelector('[data-entity-input="time.lepas_quick_departure_time"]'), null);
  assert.equal(pQuick.querySelector(".quick-dep-note").textContent, h.getTexts("it").quickDepartureNote);
  assert.equal(pQuick.querySelector('[data-bind="quickNextDepText"]').textContent, "Domani 08:15");
  assert.equal(pQuick.querySelector('[data-bind="quickDepCliModeText"]').textContent, "Solo a casa");
  assert.ok(pQuick.querySelector('[data-bind="quickDepChargeHint"]').textContent.includes("04:15"));
  assert.ok(pQuick.querySelector('[data-bind="quickSchedDepText"]').textContent.includes("Da applicare"));

  const quickTabDot = root.querySelector('[data-bind="quickTabDot"]');
  assert.ok(quickTabDot);
  assert.equal(quickTabDot.classList.contains("hidden"), true);
  card.hass = makeQuickHass({ "switch.lepas_quick_departure": makeState("switch.lepas_quick_departure", "on") }, "it");
  assert.equal(root.querySelector('[data-bind="quickTabDot"]').classList.contains("hidden"), false);
  card.hass = makeQuickHass({ "switch.lepas_quick_departure": makeState("switch.lepas_quick_departure", "off") }, "it");
  assert.equal(root.querySelector('[data-bind="quickTabDot"]').classList.contains("hidden"), true);

  // 5. ZERO duplicate data-uid across entire Shadow DOM (F3)
  const uidEls = Array.from(root.querySelectorAll("[data-uid]"));
  const uids = uidEls.map((el) => el.getAttribute("data-uid"));
  assert.ok(uids.length > 10);
  assert.equal(new Set(uids).size, uids.length, `Duplicate data-uid found: ${uids.filter((u, i) => uids.indexOf(u) !== i).join(", ")}`);

  // 6. Scoped duration & scoped climate extras service calls
  const quickDurChip = pQuick.querySelector('[data-action-id="quick_departure_preclimate_duration"][data-value="5"]');
  assert.ok(quickDurChip);
  assert.equal(pQuick.querySelector('[data-bind="quickDepCliDurText"]').textContent, "15 min");
  assert.equal(pDep.querySelector('[data-bind="depCliDurText"]').textContent, "10 min");
  quickDurChip.click();
  await Promise.resolve();
  assert.deepEqual(card._hass.calls[0], {
    domain: "number",
    service: "set_value",
    data: { entity_id: "number.lepas_quick_departure_preclimate_duration", value: 5 },
  });

  // Quick extra active initially on steering_wheel_heating only; weekly active on driver_seat_heating only
  assert.equal(pQuick.querySelector('[data-climate-extra="steering_wheel_heating"]').classList.contains("is-active"), true);
  assert.equal(pQuick.querySelector('[data-climate-extra="driver_seat_heating"]').classList.contains("is-active"), false);
  assert.equal(pDep.querySelector('[data-climate-extra="driver_seat_heating"]').classList.contains("is-active"), true);
  assert.equal(pDep.querySelector('[data-climate-extra="steering_wheel_heating"]').classList.contains("is-active"), false);

  pQuick.querySelector('[data-climate-extra="driver_seat_heating"]').click();
  await Promise.resolve();
  assert.deepEqual(card._hass.calls[1], {
    domain: "lepas",
    service: "set_departure_climate_extras",
    data: {
      entry_id: "entry_quick_1",
      extras: ["steering_wheel_heating", "driver_seat_heating"],
      scope: "quick",
    },
  });

  pDep.querySelector('[data-climate-extra="windshield_defrost"]').click();
  await Promise.resolve();
  assert.deepEqual(card._hass.calls[2], {
    domain: "lepas",
    service: "set_departure_climate_extras",
    data: {
      entry_id: "entry_quick_1",
      extras: ["driver_seat_heating", "windshield_defrost"],
    },
  });
  assert.equal(Object.prototype.hasOwnProperty.call(card._hass.calls[2].data, "scope"), false);

  // 7. Non-colliding quickApplyDepBtn inside quick panel (F2) - hidden when quick_departure is OFF or synced, visible as quick_apply when ON & pending
  // 7a. When quick_departure is OFF and weekly schedule is synced, quickApplyDepBtn is hidden while weekly applyDepBtn stays visible (disable_departure_schedule)
  let resolveQuickApply;
  const applyIsoHass = makeQuickHass({
    "switch.lepas_quick_departure": makeState("switch.lepas_quick_departure", "off"),
    "sensor.lepas_scheduled_departure": makeState("sensor.lepas_scheduled_departure", "07:30", {
      attiva: true,
      orario: "07:30",
      giorni: [1, 3, 5],
      synced_with_ha: true,
      has_pending_changes: false,
    }),
  }, "it");
  applyIsoHass.callService = (domain, service, data) => {
    applyIsoHass.calls.push({ domain, service, data });
    return new Promise((res) => { resolveQuickApply = res; });
  };
  const isoCard = createCard({ layout: "compact", default_tab: "charging" }, applyIsoHass);
  const isoRoot = isoCard.shadowRoot;
  const qApplyBtn = isoRoot.querySelector('[data-bind="quickApplyDepBtn"]');
  const wApplyBtn = isoRoot.querySelector('[data-bind="applyDepBtn"]');
  const isoDlg = isoRoot.querySelector('dialog[data-bind="confirmDialog"]');

  assert.equal(qApplyBtn.hidden, true);
  assert.equal(qApplyBtn.classList.contains("hidden"), true);
  assert.equal(wApplyBtn.hidden, false);
  assert.equal(wApplyBtn.getAttribute("data-action-id"), "disable_departure_schedule");

  // 7b. When quick_departure is ON and pending, quickApplyDepBtn is visible as quick_apply_departure_schedule
  const onPendingHass = makeQuickHass({
    "switch.lepas_quick_departure": makeState("switch.lepas_quick_departure", "on"),
  }, "it");
  onPendingHass.callService = applyIsoHass.callService;
  isoCard.hass = onPendingHass;
  assert.equal(qApplyBtn.hidden, false);
  assert.equal(qApplyBtn.classList.contains("hidden"), false);
  assert.equal(qApplyBtn.getAttribute("data-action-id"), "quick_apply_departure_schedule");
  assert.equal(qApplyBtn.getAttribute("data-confirm-key"), "quick_apply_departure_schedule");
  qApplyBtn.click();
  assert.equal(isoDlg.open, true);
  assert.equal(isoRoot.querySelector('[data-bind="confirmDialogAction"]').textContent, "Applica su auto");
  isoRoot.querySelector('[data-dialog-action="confirm"]').click();
  assert.equal(applyIsoHass.calls.length, 1);
  assert.deepEqual(applyIsoHass.calls[0], {
    domain: "button",
    service: "press",
    data: { entity_id: "button.lepas_apply_departure_schedule" },
  });
  // While quickApplyDepBtn is in-flight, ONLY qApplyBtn is pending/disabled; weekly applyDepBtn is NOT pending
  assert.equal(qApplyBtn.classList.contains("is-pending"), true);
  assert.equal(wApplyBtn.classList.contains("is-pending"), false);
  resolveQuickApply();
  await Promise.resolve();
  assert.equal(qApplyBtn.classList.contains("is-pending"), false);

  // 7c. When quick_departure is ON and already synced, quickApplyDepBtn is hidden (never shows Disattiva piano), while weekly applyDepBtn switches to disable_departure_schedule
  isoCard.hass = makeQuickHass({
    "switch.lepas_quick_departure": makeState("switch.lepas_quick_departure", "on"),
    "sensor.lepas_scheduled_departure": makeState("sensor.lepas_scheduled_departure", "07:30", {
      attiva: true,
      orario: "07:30",
      giorni: [1, 3, 5],
      synced_with_ha: true,
      has_pending_changes: false,
    }),
  }, "it");
  const qSyncedBtn = isoRoot.querySelector('[data-bind="quickApplyDepBtn"]');
  const wSyncedBtn = isoRoot.querySelector('[data-bind="applyDepBtn"]');
  assert.equal(qSyncedBtn.hidden, true);
  assert.equal(qSyncedBtn.classList.contains("hidden"), true);
  assert.equal(wSyncedBtn.hidden, false);
  assert.equal(wSyncedBtn.getAttribute("data-action-id"), "disable_departure_schedule");

  // 7d. Reverse (no weekly plan): quick_departure OFF, all weekly switches OFF, car still active & pending -> Disattiva piano appears and disappears once synced
  const allWeeklyOff = {
    "switch.lepas_departure_mon_enabled": makeState("switch.lepas_departure_mon_enabled", "off"),
    "switch.lepas_departure_tue_enabled": makeState("switch.lepas_departure_tue_enabled", "off"),
    "switch.lepas_departure_wed_enabled": makeState("switch.lepas_departure_wed_enabled", "off"),
    "switch.lepas_departure_thu_enabled": makeState("switch.lepas_departure_thu_enabled", "off"),
    "switch.lepas_departure_fri_enabled": makeState("switch.lepas_departure_fri_enabled", "off"),
    "switch.lepas_departure_sat_enabled": makeState("switch.lepas_departure_sat_enabled", "off"),
    "switch.lepas_departure_sun_enabled": makeState("switch.lepas_departure_sun_enabled", "off"),
  };
  isoCard.hass = makeQuickHass({
    ...allWeeklyOff,
    "switch.lepas_quick_departure": makeState("switch.lepas_quick_departure", "off"),
    "sensor.lepas_scheduled_departure": makeState("sensor.lepas_scheduled_departure", "07:30", {
      attiva: true,
      orario: "07:30",
      giorni: [1, 3, 5],
      synced_with_ha: false,
      has_pending_changes: true,
    }),
  }, "it");
  const qDisableBtn = isoRoot.querySelector('[data-bind="quickApplyDepBtn"]');
  assert.equal(qDisableBtn.hidden, false);
  assert.equal(qDisableBtn.classList.contains("hidden"), false);
  assert.equal(qDisableBtn.getAttribute("data-action-id"), "quick_disable_departure_schedule");
  assert.equal(qDisableBtn.getAttribute("data-confirm-key"), "quick_disable_departure_schedule");
  qDisableBtn.click();
  assert.equal(isoDlg.open, true);
  assert.equal(isoRoot.querySelector('[data-bind="confirmDialogAction"]').textContent, "Disattiva piano");
  isoRoot.querySelector('[data-dialog-action="confirm"]').click();
  await Promise.resolve();
  assert.deepEqual(isoCard._hass.calls[0], {
    domain: "lepas",
    service: "disable_departure_schedule",
    data: { entry_id: "entry_quick_1" },
  });
  isoCard.hass = makeQuickHass({
    ...allWeeklyOff,
    "switch.lepas_quick_departure": makeState("switch.lepas_quick_departure", "off"),
    "sensor.lepas_scheduled_departure": makeState("sensor.lepas_scheduled_departure", "Disattivata", {
      attiva: false,
      synced_with_ha: true,
      has_pending_changes: false,
    }),
  }, "it");
  assert.equal(isoRoot.querySelector('[data-bind="quickApplyDepBtn"]').hidden, true);
  assert.equal(isoRoot.querySelector('[data-bind="quickApplyDepBtn"]').classList.contains("hidden"), true);

  // 7e. Reverse (weekly plan active): quick_departure OFF, weekly day enabled, pending -> quickApplyDepBtn shows Applica su auto to restore weekly schedule
  isoCard.hass = makeQuickHass({
    ...allWeeklyOff,
    "switch.lepas_departure_mon_enabled": makeState("switch.lepas_departure_mon_enabled", "on"),
    "switch.lepas_quick_departure": makeState("switch.lepas_quick_departure", "off"),
    "sensor.lepas_scheduled_departure": makeState("sensor.lepas_scheduled_departure", "07:30", {
      attiva: true,
      orario: "07:30",
      giorni: [1],
      synced_with_ha: false,
      has_pending_changes: true,
    }),
  }, "it");
  const qRestoreBtn = isoRoot.querySelector('[data-bind="quickApplyDepBtn"]');
  assert.equal(qRestoreBtn.hidden, false);
  assert.equal(qRestoreBtn.classList.contains("hidden"), false);
  assert.equal(qRestoreBtn.getAttribute("data-action-id"), "quick_apply_departure_schedule");
  assert.equal(qRestoreBtn.getAttribute("data-confirm-key"), "quick_apply_departure_schedule");

  // 8. 2-panel (charge + quick, no weekly departure) & 1-panel (quick only) guards
  const twoPanelHass = makeQuickHass({
    "sensor.lepas_next_departure": null,
    "sensor.lepas_scheduled_departure": null,
    "select.lepas_departure_climate_mode": null,
    "button.lepas_apply_departure_schedule": null,
    "number.lepas_departure_preclimate_duration": null,
    "switch.lepas_battery_pack_heat": null,
    "time.lepas_battery_pack_heat_time": null,
    "switch.lepas_sync_battery_heat_to_departure": null,
    "switch.lepas_departure_mon_enabled": null,
    "switch.lepas_departure_tue_enabled": null,
    "switch.lepas_departure_wed_enabled": null,
    "switch.lepas_departure_thu_enabled": null,
    "switch.lepas_departure_fri_enabled": null,
    "switch.lepas_departure_sat_enabled": null,
    "switch.lepas_departure_sun_enabled": null,
    "time.lepas_departure_mon_time": null,
    "time.lepas_departure_tue_time": null,
    "time.lepas_departure_wed_time": null,
    "time.lepas_departure_thu_time": null,
    "time.lepas_departure_fri_time": null,
    "time.lepas_departure_sat_time": null,
    "time.lepas_departure_sun_time": null,
  }, "en");
  const twoPanelCard = createCard({ layout: "compact", default_tab: "charging" }, twoPanelHass);
  const twoSwitcher = twoPanelCard.shadowRoot.querySelector(".schedule-switcher");
  assert.ok(twoSwitcher);
  assert.equal(twoSwitcher.classList.contains("has-3-tabs"), false, "2-panel switcher must stay 2 columns without .has-3-tabs");
  assert.equal(twoPanelCard.shadowRoot.querySelectorAll("[data-schedule-tab]").length, 2);
  assert.equal(twoPanelCard.shadowRoot.querySelector('[data-schedule-panel="departure"]'), null);
  assert.ok(twoPanelCard.shadowRoot.querySelector('[data-schedule-panel="quick"]'));

  const quickOnlyCard = createCard({ layout: "compact", default_tab: "charging" }, makeQuickHass({
    "switch.lepas_scheduled_charging": null,
    "sensor.lepas_scheduled_charging_window": null,
    "select.lepas_charge_window_mode": null,
    "switch.lepas_home_charge_power_auto": null,
    "number.lepas_home_charge_power": null,
    "time.lepas_charge_start_time": null,
    "number.lepas_charge_duration": null,
    "select.lepas_charge_days": null,
    "button.lepas_apply_charging_schedule": null,
    "sensor.lepas_next_departure": null,
    "sensor.lepas_scheduled_departure": null,
    "select.lepas_departure_climate_mode": null,
    "button.lepas_apply_departure_schedule": null,
    "number.lepas_departure_preclimate_duration": null,
    "switch.lepas_battery_pack_heat": null,
    "time.lepas_battery_pack_heat_time": null,
    "switch.lepas_sync_battery_heat_to_departure": null,
    "switch.lepas_departure_mon_enabled": null,
    "switch.lepas_departure_tue_enabled": null,
    "switch.lepas_departure_wed_enabled": null,
    "switch.lepas_departure_thu_enabled": null,
    "switch.lepas_departure_fri_enabled": null,
    "switch.lepas_departure_sat_enabled": null,
    "switch.lepas_departure_sun_enabled": null,
    "time.lepas_departure_mon_time": null,
    "time.lepas_departure_tue_time": null,
    "time.lepas_departure_wed_time": null,
    "time.lepas_departure_thu_time": null,
    "time.lepas_departure_fri_time": null,
    "time.lepas_departure_sat_time": null,
    "time.lepas_departure_sun_time": null,
  }, "en"));
  assert.equal(quickOnlyCard.shadowRoot.querySelector(".schedule-switcher"), null);
  const singleQuickPanel = quickOnlyCard.shadowRoot.querySelector('[data-schedule-panel="quick"]');
  assert.ok(singleQuickPanel);
  assert.equal(singleQuickPanel.hasAttribute("role"), false);
  assert.equal(singleQuickPanel.hasAttribute("aria-labelledby"), false);
  assert.equal(singleQuickPanel.hasAttribute("inert"), false);
  assert.equal(singleQuickPanel.classList.contains("is-schedule-hidden"), false);

  // 9. Cross-scope optimistic isolation, selective rejection rollback, 10s TTL expiry, and disconnectedCallback cleanup
  const origSetTimeout = globalThis.setTimeout;
  const origClearTimeout = globalThis.clearTimeout;
  const origDateNow = Date.now;
  let fakeNow = Date.parse("2026-11-28T12:00:00.000Z");
  let nextTimerId = 1;
  const scheduled = new Map();
  Date.now = () => fakeNow;
  globalThis.setTimeout = (fn, ms) => {
    const id = nextTimerId++;
    scheduled.set(id, { fn, ms });
    return { id, unref() {}, valueOf() { return id; } };
  };
  globalThis.clearTimeout = (handle) => {
    const id = (handle && typeof handle === "object" && "id" in handle) ? handle.id : handle;
    scheduled.delete(id);
  };

  try {
    let rejectQuick;
    const crossHass = makeQuickHass({}, "it");
    crossHass.callService = (domain, service, data) => {
      crossHass.calls.push({ domain, service, data });
      if (data && data.scope === "quick") {
        return new Promise((_, rej) => { rejectQuick = rej; });
      }
      return Promise.resolve();
    };
    const crossCard = createCard({ layout: "compact", default_tab: "charging" }, crossHass);
    const cRoot = crossCard.shadowRoot;
    const cWeeklySurf = cRoot.querySelector('[data-bind="depSurface"]');
    const cQuickSurf = cRoot.querySelector('[data-bind="quickDepSurface"]');

    // Toggle weekly first -> optimistic weekly active; toggle quick -> optimistic quick active & rejects
    cWeeklySurf.querySelector('[data-climate-extra="windshield_defrost"]').click();
    cQuickSurf.querySelector('[data-climate-extra="windshield_defrost"]').click();
    assert.equal(cWeeklySurf.querySelector('[data-climate-extra="windshield_defrost"]').classList.contains("is-active"), true);
    assert.equal(cQuickSurf.querySelector('[data-climate-extra="windshield_defrost"]').classList.contains("is-active"), true);
    assert.ok(crossCard._optimisticClimateExtras);
    assert.ok(crossCard._optimisticQuickClimateExtras);

    rejectQuick(new Error("Quick scope failed"));
    await Promise.resolve();
    await Promise.resolve();

    // Quick rollback ONLY; weekly optimistic buffer MUST remain intact!
    assert.equal(crossCard._optimisticQuickClimateExtras, null);
    assert.ok(crossCard._optimisticClimateExtras, "Weekly optimistic buffer must remain intact when quick rejects");
    assert.equal(cQuickSurf.querySelector('[data-climate-extra="windshield_defrost"]').classList.contains("is-active"), false);
    assert.equal(cWeeklySurf.querySelector('[data-climate-extra="windshield_defrost"]').classList.contains("is-active"), true);

    // Re-arm quick optimistic and advance 10s TTL -> expires cleanly
    let resolveQuickOk;
    crossHass.callService = (domain, service, data) => {
      crossHass.calls.push({ domain, service, data });
      return new Promise((res) => { resolveQuickOk = res; });
    };
    cQuickSurf.querySelector('[data-climate-extra="windshield_defrost"]').click();
    resolveQuickOk();
    await Promise.resolve();
    assert.equal(cQuickSurf.querySelector('[data-climate-extra="windshield_defrost"]').classList.contains("is-active"), true);
    fakeNow += 10000;
    for (const [tid, entry] of [...scheduled.entries()]) {
      scheduled.delete(tid);
      entry.fn();
    }
    assert.equal(crossCard._optimisticQuickClimateExtras, null);
    assert.equal(cQuickSurf.querySelector('[data-climate-extra="windshield_defrost"]').classList.contains("is-active"), false);

    // Arm quick optimistic again and verify disconnectedCallback clears _optimisticQuickClimateExtras
    cQuickSurf.querySelector('[data-climate-extra="driver_seat_heating"]').click();
    resolveQuickOk();
    await Promise.resolve();
    assert.ok(crossCard._optimisticQuickClimateExtras);
    crossCard.disconnectedCallback();
    assert.equal(crossCard._optimisticQuickClimateExtras, null);
    assert.equal(crossCard._optimisticClimateExtras, null);
  } finally {
    globalThis.setTimeout = origSetTimeout;
    globalThis.clearTimeout = origClearTimeout;
    Date.now = origDateNow;
  }
});

test("charging_active UX, charge_window_mode 'off' visibility & Disattiva programmazione, Applica piano always enabled, and ES2019 check", () => {
  const h = LepasCard._helpers;

  // 1. ES2019 static check: ZERO optional chaining (?.) and ZERO nullish coalescing (??)
  const cardSource = readFileSync(
    new URL("../custom_components/lepas/lovelace/lepas-card.js", import.meta.url),
    "utf8"
  );
  assert.equal(/\?\.|\?\?/.test(cardSource), false, "lepas-card.js must remain strict ES2019 without ?. or ??");

  // 2. I18N keys for charging_active, disableSchedule, draftToApply, & cooldown buttons across IT / EN / NL
  assert.equal(h.getTexts("it").chargingActiveBadge, "In ricarica");
  assert.equal(h.getTexts("en").chargingActiveBadge, "Charging");
  assert.equal(h.getTexts("nl").chargingActiveBadge, "Opladen");
  assert.equal(h.getTexts("it").disableSchedule, "Disattiva programmazione");
  assert.equal(h.getTexts("en").disableSchedule, "Disable schedule");
  assert.equal(h.getTexts("nl").disableSchedule, "Schema uitschakelen");
  assert.equal(h.getTexts("it").draftToApply, "Da applicare");
  assert.equal(h.getTexts("en").draftToApply, "To apply");
  assert.equal(h.getTexts("nl").draftToApply, "Toepassen");
  assert.equal(h.getTexts("it").smartChargingActive, "Ricarica già in corso");
  assert.equal(h.getTexts("en").smartChargingActive, "Charging in progress");
  assert.equal(h.getTexts("nl").smartChargingActive, "Laden al actief");
  assert.equal(h.getTexts("it").btnSending, "Invio in corso…");
  assert.equal(h.getTexts("en").btnSending, "Sending…");
  assert.equal(h.getTexts("nl").btnSending, "Verzenden…");
  assert.equal(h.getTexts("it").btnSent, "Inviato…");
  assert.equal(h.getTexts("en").btnSent, "Sent…");
  assert.equal(h.getTexts("nl").btnSent, "Verzonden…");

  // 3. resolveChargeTimelineState for charging_active (smart_preview vs empty fallback, NEVER live)
  const tlPreview = h.resolveChargeTimelineState({
    schedWinAlive: true,
    swAttrs: {
      window_mode: "smart_departure",
      effective_action: "noop",
      plan_reason: "charging_active",
      smart_preview_action: "enable",
      smart_preview_start_time: "05:45",
      smart_preview_end_time: "13:15",
      smart_preview_next_day: false,
    },
    winMode: "smart_departure",
    t: h.getTexts("it"),
  });
  assert.equal(tlPreview.kind, "scheduled");
  assert.equal(tlPreview.label, "05:45 → 13:15");

  const tlEmpty = h.resolveChargeTimelineState({
    schedWinAlive: true,
    swAttrs: { window_mode: "smart_departure", effective_action: "noop", plan_reason: "charging_active" },
    winMode: "smart_departure",
    t: h.getTexts("it"),
  });
  assert.equal(tlEmpty.kind, "empty");
  assert.equal(tlEmpty.segs.length, 0);
  assert.equal(tlEmpty.label, "Ricarica già in corso");

  // 4. charging_active DOM: emerald badge, Smart preview text, never disabled Applica piano
  const makeChgActiveHass = (lang = "it", extraOverrides = {}) => makeFullHass({
    "select.lepas_charge_window_mode": makeState("select.lepas_charge_window_mode", "smart_departure", {
      options: ["off", "fixed", "smart_departure"],
    }),
    "select.lepas_charge_days": makeState("select.lepas_charge_days", "weekdays", {
      options: ["all_days", "weekdays", "weekend", "mon_wed_fri", "tue_thu_sat", "custom"],
      days: [1, 2, 3, 4, 5],
    }),
    "switch.lepas_home_charge_power_auto": makeState("switch.lepas_home_charge_power_auto", "on"),
    "number.lepas_home_charge_power": makeState("number.lepas_home_charge_power", "2.3", { min: 1.4, max: 40, step: 0.1 }),
    "sensor.lepas_next_departure": makeState("sensor.lepas_next_departure", "Domani 08:00", {
      departure_at: "2026-11-27T08:00:00+01:00",
      planned_charge_start: null,
    }),
    "sensor.lepas_scheduled_charging_window": makeState("sensor.lepas_scheduled_charging_window", "23:00 → 05:00 · Tutti i giorni", {
      start_time: "23:00",
      end_time: "05:00",
      days: [1, 2, 3, 4, 5, 6, 7],
      window_mode: "smart_departure",
      effective_action: "noop",
      plan_reason: "charging_active",
      synced_with_car: null,
    }),
    ...extraOverrides,
  }, lang);

  const card = createCard({ layout: "compact", default_tab: "charging" }, makeChgActiveHass("it"));
  const root = card.shadowRoot;
  const syncBadge = root.querySelector('[data-bind="schedSyncBadge"]');
  const depTxt = root.querySelector('[data-bind="depChargeStartText"]');
  const applySchedBtn = root.querySelector('[data-bind="applySchedBtn"]');
  const track = root.querySelector('[data-bind="timelineTrack"]');

  assert.equal(syncBadge.classList.contains("hidden"), false);
  assert.equal(syncBadge.classList.contains("is-emerald"), true);
  assert.equal(syncBadge.classList.contains("is-amber"), false);
  assert.equal(syncBadge.textContent, "In ricarica");
  assert.equal(depTxt.textContent, "Ricarica già in corso · Domani 08:00");
  assert.equal(track.getAttribute("data-timeline-kind"), "empty");
  assert.ok(applySchedBtn);
  assert.equal(applySchedBtn.classList.contains("is-primary"), false, "Applica piano is neutral when synced_with_car is null and not dirty");
  assert.equal(applySchedBtn.disabled, false, "Applica piano must NEVER be disabled during charging_active");

  // Plan reason changes away from charging_active -> Applica piano gets is-primary if unsynced
  card.hass = makeChgActiveHass("it", {
    "sensor.lepas_scheduled_charging_window": makeState("sensor.lepas_scheduled_charging_window", "04:00 → 08:00 · Ven", {
      start_time: "04:00",
      end_time: "08:00",
      days: [5],
      window_mode: "smart_departure",
      effective_action: "enable",
      plan_reason: "smart_home",
      synced_with_car: false,
    }),
  });
  assert.equal(syncBadge.classList.contains("is-amber"), true);
  assert.equal(syncBadge.classList.contains("is-emerald"), false);
  assert.equal(syncBadge.textContent, "Da sincronizzare");
  assert.equal(applySchedBtn.disabled, false);
  assert.equal(applySchedBtn.classList.contains("is-primary"), true);

  // Synced with car === true -> neutral (no is-primary) and still enabled
  card.hass = makeChgActiveHass("it", {
    "sensor.lepas_scheduled_charging_window": makeState("sensor.lepas_scheduled_charging_window", "04:00 → 08:00 · Ven", {
      start_time: "04:00",
      end_time: "08:00",
      days: [5],
      window_mode: "smart_departure",
      effective_action: "enable",
      plan_reason: "smart_home",
      synced_with_car: true,
    }),
  });
  assert.equal(syncBadge.classList.contains("is-emerald"), true);
  assert.equal(syncBadge.textContent, "Sincronizzato");
  assert.equal(applySchedBtn.disabled, false);
  assert.equal(applySchedBtn.classList.contains("is-primary"), false, "Applica piano must drop is-primary when synced_with_car is true");

  // 5. Mode 'off' (Spenta): hides manualChargeBox, homePowerBox, fallback2131Badge, timeline; shows schedOffBox + keeps applySchedBtn ("Disattiva programmazione") + schedCarStatusBar
  card.hass = makeChgActiveHass("it", {
    "binary_sensor.lepas_charging_cable": makeState("binary_sensor.lepas_charging_cable", "on"),
    "select.lepas_charge_window_mode": makeState("select.lepas_charge_window_mode", "off", {
      options: ["off", "fixed", "smart_departure"],
    }),
    "sensor.lepas_scheduled_charging_window": makeState("sensor.lepas_scheduled_charging_window", "23:00 → 05:00 · Tutti i giorni", {
      days: [1, 2, 3, 4, 5, 6, 7],
      window_mode: "off",
      effective_action: "noop",
      plan_reason: "mode_off",
      synced_with_car: null,
    }),
  });
  const manualBox = root.querySelector('[data-bind="manualChargeBox"]');
  const homePowerBox = root.querySelector('[data-bind="homePowerBox"]');
  const fb2131 = root.querySelector('[data-bind="fallback2131Badge"]');
  const schedOffBox = root.querySelector('[data-bind="schedOffBox"]');
  const schedOffCableWarn = root.querySelector('[data-bind="schedOffCableWarn"]');
  const schedCarStatusBar = root.querySelector('[data-bind="schedCarStatusBar"]');
  const cwmGroup = root.querySelector('[data-bind="chargeWindowModeGroup"]');

  assert.equal(root.querySelector('[data-bind="schedToggleBtn"]'), null);
  assert.ok(schedCarStatusBar && !schedCarStatusBar.hasAttribute("data-action-id"));
  assert.equal(manualBox.classList.contains("hidden"), true);
  assert.equal(homePowerBox.classList.contains("hidden"), true);
  assert.equal(fb2131.classList.contains("hidden"), true);
  assert.equal(schedOffBox.hidden, false);
  assert.equal(schedOffCableWarn.hidden, false);
  assert.equal(applySchedBtn.classList.contains("hidden"), false);
  assert.equal(applySchedBtn.hidden, false);
  assert.ok(applySchedBtn.textContent.includes("Disattiva programmazione"));
  assert.equal(cwmGroup.classList.contains("hidden"), false);

  // Switching back to "fixed" restores manualChargeBox, homePowerBox, applySchedBtn ("Applica piano"), and hides schedOffBox
  card.hass = makeChgActiveHass("it", {
    "select.lepas_charge_window_mode": makeState("select.lepas_charge_window_mode", "fixed", {
      options: ["off", "fixed", "smart_departure"],
    }),
    "sensor.lepas_scheduled_charging_window": makeState("sensor.lepas_scheduled_charging_window", "23:00 → 05:00 · Tutti i giorni", {
      start_time: "23:00",
      end_time: "05:00",
      days: [1, 2, 3, 4, 5, 6, 7],
      window_mode: "fixed",
      effective_action: "enable",
      plan_reason: "fixed_home",
      synced_with_car: false,
    }),
  });
  assert.equal(manualBox.classList.contains("hidden"), false);
  assert.equal(homePowerBox.classList.contains("hidden"), false);
  assert.equal(fb2131.classList.contains("hidden"), false);
  assert.equal(schedOffBox.hidden, true);
  assert.equal(applySchedBtn.classList.contains("hidden"), false);
  assert.equal(applySchedBtn.hidden, false);
  assert.ok(applySchedBtn.textContent.includes("Applica piano"));

  // Switching to "smart_departure" keeps manualChargeBox hidden and homePowerBox + applySchedBtn visible
  card.hass = makeChgActiveHass("it", {
    "select.lepas_charge_window_mode": makeState("select.lepas_charge_window_mode", "smart_departure", {
      options: ["off", "fixed", "smart_departure"],
    }),
    "sensor.lepas_scheduled_charging_window": makeState("sensor.lepas_scheduled_charging_window", "04:00 → 08:00 · Ven", {
      start_time: "04:00",
      end_time: "08:00",
      days: [5],
      window_mode: "smart_departure",
      effective_action: "enable",
      plan_reason: "smart_home",
      synced_with_car: false,
    }),
  });
  assert.equal(manualBox.classList.contains("hidden"), true);
  assert.equal(homePowerBox.classList.contains("hidden"), false);
  assert.equal(applySchedBtn.classList.contains("hidden"), false);
  assert.equal(applySchedBtn.hidden, false);
  card.disconnectedCallback();
});

test("Post-send 8s cooldown on A1 + A2: labels, timer expiry, early-unlock, shared keys, car_in_use gating, and B/C exclusion", async () => {
  const origSetTimeout = globalThis.setTimeout;
  const origClearTimeout = globalThis.clearTimeout;
  const origDateNow = Date.now;
  let fakeNow = Date.parse("2026-12-01T10:00:00.000Z");
  let nextTimerId = 1;
  const scheduled = new Map();
  const clearedIds = [];

  Date.now = () => fakeNow;
  globalThis.setTimeout = (fn, ms) => {
    const id = nextTimerId++;
    scheduled.set(id, { fn, ms });
    return {
      id,
      unref() {},
      valueOf() { return id; },
    };
  };
  globalThis.clearTimeout = (handle) => {
    const id = (handle && typeof handle === "object" && "id" in handle) ? handle.id : handle;
    clearedIds.push(id);
    scheduled.delete(id);
  };

  try {
    const styleCard = createCard({ layout: "compact" }, makeFullHass({}, "it"));
    assert.ok(styleCard.shadowRoot.querySelector("style").textContent.includes(".ctrl-btn.is-cooldown { opacity: 0.68; cursor: default; }"));
    styleCard.disconnectedCallback();

    let resolveNext;
    let rejectNext;
    const deferCallService = (hass) => {
      hass.callService = (domain, service, data) => {
        hass.calls.push({ domain, service, data });
        return new Promise((res, rej) => {
          resolveNext = res;
          rejectNext = rej;
        });
      };
    };

    const makeCooldownHass = (overrides = {}, lang = "it") => {
      const hass = makeFullHass({
        "select.lepas_charge_window_mode": makeState("select.lepas_charge_window_mode", "smart_departure", {
          options: ["off", "fixed", "smart_departure"],
        }),
        "binary_sensor.lepas_high_voltage_active": makeState("binary_sensor.lepas_high_voltage_active", "off", {
          car_in_use: false,
        }),
        "button.lepas_remote_start": makeState("button.lepas_remote_start", "unknown"),
        "button.lepas_refresh_full_status": makeState("button.lepas_refresh_full_status", "unknown"),
        "button.lepas_apply_departure_schedule": makeState("button.lepas_apply_departure_schedule", "unknown"),
        "sensor.lepas_scheduled_charging_window": makeState("sensor.lepas_scheduled_charging_window", "04:00 → 08:00 · Ven", {
          window_mode: "smart_departure",
          effective_action: "enable",
          plan_reason: "smart_home",
          synced_with_car: false,
        }),
        "sensor.lepas_scheduled_departure": makeState("sensor.lepas_scheduled_departure", "07:30", {
          attiva: true,
          orario: "07:30",
          giorni: [1, 3, 5],
          synced_with_ha: false,
          has_pending_changes: true,
        }),
        "sensor.lepas_command_result": Object.assign(makeState("sensor.lepas_command_result", "OK"), {
          last_changed: new Date(fakeNow - 60000).toISOString(),
        }),
        ...overrides,
      }, lang);
      for (const ent of Object.values(hass.entities)) {
        ent.config_entry_id = "entry_cd_1";
      }
      deferCallService(hass);
      return hass;
    };

    // 1. A2 lifecycle: Invio in corso… -> Inviato… (disabled, 8s) -> expires at 8000ms; both wake_car + shared flash_lights
    const h1 = makeCooldownHass({}, "it");
    const card = createCard({ layout: "cockpit", default_tab: "charging" }, h1);
    const root = card.shadowRoot;
    const dlg = root.querySelector('dialog[data-bind="confirmDialog"]');

    const wakeBtns = root.querySelectorAll('[data-action-id="wake_car"]');
    assert.equal(wakeBtns.length, 2, "Cockpit mode renders both Overview and Sync wake_car buttons");
    wakeBtns[0].click();
    assert.equal(dlg.open, true);
    root.querySelector('[data-dialog-action="confirm"]').click();

    // Pending state: both wake_car buttons show Invio in corso… and disabled
    for (const wb of wakeBtns) {
      assert.equal(wb.classList.contains("is-pending"), true);
      assert.equal(wb.disabled, true);
      assert.ok(wb.textContent.includes("Invio in corso…"));
    }

    resolveNext();
    await Promise.resolve();
    await Promise.resolve();

    // Cooldown state: both wake_car buttons show Inviato…, is-cooldown, disabled
    for (const wb of wakeBtns) {
      assert.equal(wb.classList.contains("is-pending"), false);
      assert.equal(wb.classList.contains("is-cooldown"), true);
      assert.equal(wb.disabled, true);
      assert.ok(wb.textContent.includes("Inviato…"));
    }
    const callsBeforeBlockedClick = card._hass.calls.length;
    wakeBtns[1].click();
    assert.equal(dlg.open, false, "Disabled cooldown button must not open modal");
    assert.equal(card._hass.calls.length, callsBeforeBlockedClick);

    // At 7999ms still in cooldown; at 8000ms timer expires and unlocks both wake_car buttons
    fakeNow += 7999;
    assert.equal(card._isInCooldown("wake_car"), true);
    fakeNow += 1;
    const wakeTimerEntry = scheduled.get(card._cooldownTimer.id);
    assert.equal(wakeTimerEntry.ms, 8000);
    scheduled.delete(card._cooldownTimer.id);
    wakeTimerEntry.fn();
    for (const wb of wakeBtns) {
      assert.equal(wb.classList.contains("is-cooldown"), false);
      assert.equal(wb.disabled, false);
      assert.ok(wb.textContent.includes("Sveglia auto"));
    }

    // 2. Shared flash_lights cooldown between overview flash_lights and security sec_flash_lights
    const ovFlash = root.querySelector('[data-panel="overview"] [data-action-id="flash_lights"]');
    const secFlash = root.querySelector('[data-panel="security"] [data-action-id="sec_flash_lights"]');
    ovFlash.click();
    root.querySelector('[data-dialog-action="confirm"]').click();
    resolveNext();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(ovFlash.classList.contains("is-cooldown"), true);
    assert.equal(ovFlash.disabled, true);
    assert.equal(secFlash.classList.contains("is-cooldown"), true);
    assert.equal(secFlash.disabled, true);
    assert.ok(secFlash.textContent.includes("Inviato…"));

    // Early-unlock on terminal command_result (ignoring intermediate CMD_WAITING_STATES)
    const cmdResetTs = new Date(fakeNow).toISOString();
    card.hass = makeCooldownHass({
      "sensor.lepas_command_result": Object.assign(makeState("sensor.lepas_command_result", "In attesa"), {
        last_changed: new Date(fakeNow + 500).toISOString(),
      }),
    }, "it");
    assert.equal(ovFlash.classList.contains("is-cooldown"), true, "Waiting command_result must NOT unlock cooldown");
    assert.equal(secFlash.disabled, true);

    fakeNow += 1000;
    card.hass = makeCooldownHass({
      "sensor.lepas_command_result": Object.assign(makeState("sensor.lepas_command_result", "Comando eseguito ✓"), {
        last_changed: new Date(fakeNow).toISOString(),
      }),
    }, "it");
    assert.equal(ovFlash.classList.contains("is-cooldown"), false, "Terminal command_result must early-unlock flash_lights");
    assert.equal(secFlash.classList.contains("is-cooldown"), false, "Terminal command_result must early-unlock sec_flash_lights too");
    assert.equal(ovFlash.disabled, false);
    assert.equal(secFlash.disabled, false);

    // 3. Rejection clears cooldown immediately (never enters cooldown on failure)
    const refreshLocBtn = root.querySelector('[data-action-id="refresh_location"]');
    refreshLocBtn.click();
    root.querySelector('[data-dialog-action="confirm"]').click();
    rejectNext(new Error("Timeout"));
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(refreshLocBtn.classList.contains("is-cooldown"), false);
    assert.equal(refreshLocBtn.disabled, false);

    // 4. In-flight command_result error prevents entering cooldown on resolve
    const refreshFullBtn = root.querySelector('[data-action-id="refresh_full"]');
    refreshFullBtn.click();
    root.querySelector('[data-dialog-action="confirm"]').click();
    card._hass.states["sensor.lepas_command_result"] = Object.assign(
      makeState("sensor.lepas_command_result", "Comando rifiutato dall'auto ⚠️ (codice esito 0)"),
      { last_changed: new Date(fakeNow + 10).toISOString() }
    );
    resolveNext();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(refreshFullBtn.classList.contains("is-cooldown"), false);
    assert.equal(refreshFullBtn.disabled, false);

    // Reset command_result baseline so Steps 5-6 isolate sync transitions (without cmdResult delta)
    card.hass = makeCooldownHass({
      "sensor.lepas_command_result": Object.assign(makeState("sensor.lepas_command_result", "OK"), {
        last_changed: cmdResetTs,
      }),
    }, "it");

    // 5. A1 charge sync early-unlock (wasSynced=false -> true) vs NO 0ms unlock when wasSynced=true
    const applyChgBtn = root.querySelector('[data-bind="applySchedBtn"]');
    applyChgBtn.click();
    root.querySelector('[data-dialog-action="confirm"]').click();
    assert.ok(applyChgBtn.textContent.includes("Invio in corso…"));
    resolveNext();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(applyChgBtn.classList.contains("is-cooldown"), true);
    assert.equal(applyChgBtn.disabled, true);
    assert.ok(applyChgBtn.textContent.includes("Inviato…"));

    const hSyncedChg = makeCooldownHass({
      "sensor.lepas_command_result": Object.assign(makeState("sensor.lepas_command_result", "OK"), {
        last_changed: cmdResetTs,
      }),
      "sensor.lepas_scheduled_charging_window": makeState("sensor.lepas_scheduled_charging_window", "04:00 → 08:00 · Ven", {
        window_mode: "smart_departure",
        effective_action: "enable",
        plan_reason: "smart_home",
        synced_with_car: true,
      }),
    }, "it");
    card.hass = hSyncedChg;
    assert.equal(applyChgBtn.classList.contains("is-cooldown"), false, "synced_with_car false -> true must early-unlock");
    assert.equal(applyChgBtn.disabled, false);

    // Now click again when wasSynced === true -> must NOT early-unlock at 0ms
    applyChgBtn.click();
    root.querySelector('[data-dialog-action="confirm"]').click();
    resolveNext();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(applyChgBtn.classList.contains("is-cooldown"), true, "wasSynced=true must NOT early-unlock at 0ms");
    assert.equal(applyChgBtn.disabled, true);
    assert.ok(applyChgBtn.textContent.includes("Inviato…"));

    // 6. A1 departure sync early-unlock (wasSynced=false -> synced_with_ha=true & !has_pending_changes)
    const applyDepBtn = root.querySelector('[data-bind="applyDepBtn"]');
    applyDepBtn.click();
    root.querySelector('[data-dialog-action="confirm"]').click();
    resolveNext();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(applyDepBtn.classList.contains("is-cooldown"), true);
    assert.equal(applyDepBtn.disabled, true);

    const hSyncedDep = makeCooldownHass({
      "sensor.lepas_command_result": Object.assign(makeState("sensor.lepas_command_result", "OK"), {
        last_changed: cmdResetTs,
      }),
      "sensor.lepas_scheduled_departure": makeState("sensor.lepas_scheduled_departure", "07:30", {
        attiva: true,
        orario: "07:30",
        giorni: [1, 3, 5],
        synced_with_ha: true,
        has_pending_changes: false,
      }),
    }, "it");
    card.hass = hSyncedDep;
    assert.equal(applyDepBtn.classList.contains("is-cooldown"), false, "synced_with_ha true && !has_pending_changes must early-unlock");
    assert.equal(applyDepBtn.disabled, false);

    // 7. Gated A2 + car_in_use: true -> false preserves active cooldown until 8s expiry (AB-LEP-014/016)
    const ventWinBtn = root.querySelector('[data-bind="ventWinBtn"]');
    const locateBtn = root.querySelector('[data-panel="security"] [data-action-id="locate_gps"]');
    const ventSunBtn = root.querySelector('[data-bind="ventSunBtn"]');
    const remoteStartBtn = root.querySelector('[data-bind="remoteStartBtn"]');
    assert.ok(ventWinBtn && locateBtn && ventSunBtn && remoteStartBtn);

    ventWinBtn.click();
    root.querySelector('[data-dialog-action="confirm"]').click();
    resolveNext();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(ventWinBtn.classList.contains("is-cooldown"), true);
    assert.equal(ventWinBtn.disabled, true);

    const hInUse = makeCooldownHass({
      "sensor.lepas_command_result": Object.assign(makeState("sensor.lepas_command_result", "OK"), {
        last_changed: cmdResetTs,
      }),
      "climate.lepas_climate": makeState("climate.lepas_climate", "off", {
        temperature: 21.0, min_temp: 16, max_temp: 30, target_temperature_step: 0.5, hvac_modes: ["off", "heat_cool"],
        car_in_use: true,
      }),
      "binary_sensor.lepas_high_voltage_active": makeState("binary_sensor.lepas_high_voltage_active", "on", {
        car_in_use: true,
      }),
    }, "it");
    card.hass = hInUse;
    assert.equal(ventWinBtn.disabled, true);
    assert.equal(ventWinBtn.classList.contains("is-car-in-use"), true);
    assert.equal(wakeBtns[0].classList.contains("is-car-in-use"), false, "wake_car must stay exempt from car_in_use");

    const hParked = makeCooldownHass({
      "sensor.lepas_command_result": Object.assign(makeState("sensor.lepas_command_result", "OK"), {
        last_changed: cmdResetTs,
      }),
      "climate.lepas_climate": makeState("climate.lepas_climate", "off", {
        temperature: 21.0, min_temp: 16, max_temp: 30, target_temperature_step: 0.5, hvac_modes: ["off", "heat_cool"],
        car_in_use: false,
      }),
      "binary_sensor.lepas_high_voltage_active": makeState("binary_sensor.lepas_high_voltage_active", "off", {
        car_in_use: false,
      }),
    }, "it");
    card.hass = hParked;
    assert.equal(ventWinBtn.classList.contains("is-car-in-use"), false);
    assert.equal(ventWinBtn.classList.contains("is-cooldown"), true);
    assert.equal(ventWinBtn.disabled, true, "car_in_use true -> false must keep active cooldown disabled");

    // 8. Category B & C controls NEVER show Invio in corso… or Inviato… cooldown
    const chgToggleBtn = root.querySelector('[data-bind="chgToggleBtn"]');
    const cliToggleBtn = root.querySelector('[data-bind="climateToggleBtn"]');
    chgToggleBtn.click();
    assert.equal(chgToggleBtn.classList.contains("is-pending"), true);
    assert.equal(chgToggleBtn.textContent.includes("Invio in corso…"), false);
    resolveNext();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(chgToggleBtn.classList.contains("is-cooldown"), false);
    assert.equal(chgToggleBtn.disabled, false);
    assert.equal(chgToggleBtn.textContent.includes("Inviato…"), false);

    cliToggleBtn.click();
    assert.equal(cliToggleBtn.classList.contains("is-pending"), true);
    assert.equal(cliToggleBtn.textContent.includes("Invio in corso…"), false);
    resolveNext();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(cliToggleBtn.classList.contains("is-cooldown"), false);
    assert.equal(cliToggleBtn.disabled, false);

    // 9. disconnectedCallback() clears active _cooldownTimer and _cooldowns
    assert.ok(card._cooldownTimer != null);
    const activeCdId = card._cooldownTimer.id;
    card.disconnectedCallback();
    assert.ok(clearedIds.includes(activeCdId));
    assert.equal(card._cooldownTimer, null);
    assert.deepEqual(card._cooldowns, {});
  } finally {
    globalThis.setTimeout = origSetTimeout;
    globalThis.clearTimeout = origClearTimeout;
    Date.now = origDateNow;
  }
});

test("schedCarStatusBar is read-only across all 4 states and 3 languages; schedToggleBtn removed", () => {
  const makeStatusHass = (overrides = {}, lang = "it") => makeFullHass(Object.assign({
    "select.lepas_charge_window_mode": makeState("select.lepas_charge_window_mode", "fixed", {
      options: ["off", "fixed", "smart_departure"],
    }),
  }, overrides), lang);

  const card = createCard({ layout: "compact", default_tab: "charging" }, makeStatusHass());
  const root = card.shadowRoot;

  assert.equal(root.querySelector('[data-bind="schedToggleBtn"]'), null);
  assert.equal(root.querySelector('[data-action-id="scheduled_charging_toggle"]'), null);

  const carBar = root.querySelector('[data-bind="schedCarStatusBar"]');
  const carBarTxt = root.querySelector('[data-bind="schedCarStatusText"]');
  const carBarSub = root.querySelector('[data-bind="schedCarStatusSub"]');
  assert.ok(carBar, "schedCarStatusBar must exist");
  assert.equal(carBar.getAttribute("role"), "status");
  assert.equal(carBar.getAttribute("data-action-id"), null);
  carBar.click();
  assert.equal(card._hass.calls.length, 0, "Clicking read-only status bar must never call services");

  // State 1: Charging now (chargeState == 1 / isCharging) with Timer auto ON & OFF
  const fmtHhmm = (d) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  const dBefore = new Date(Date.now() + 95 * 60000);
  card.hass = makeStatusHass({ "switch.lepas_scheduled_charging": makeState("switch.lepas_scheduled_charging", "on") }, "it");
  const dAfter = new Date(Date.now() + 95 * 60000);
  const validEnds = [fmtHhmm(dBefore), fmtHhmm(dAfter)];
  assert.match(carBarTxt.textContent, /^Auto: In ricarica · 6\.6 kW · fine ~\d{2}:\d{2}$/);
  assert.ok(validEnds.some((hm) => carBarTxt.textContent.endsWith(`~${hm}`)));
  assert.equal(carBarSub.textContent, "Timer auto: ON");
  assert.equal(carBarSub.hidden, false);

  card.hass = makeStatusHass({ "switch.lepas_scheduled_charging": makeState("switch.lepas_scheduled_charging", "off") }, "it");
  assert.equal(carBarSub.textContent, "Timer auto: OFF");

  card.hass = makeStatusHass({}, "en");
  assert.match(root.querySelector('[data-bind="schedCarStatusText"]').textContent, /^Car: Charging · 6\.6 kW · ends ~\d{2}:\d{2}$/);
  assert.equal(root.querySelector('[data-bind="schedCarStatusSub"]').textContent, "Car timer: ON");

  card.hass = makeStatusHass({}, "nl");
  assert.match(root.querySelector('[data-bind="schedCarStatusText"]').textContent, /^Auto: Opladen · 6\.6 kW · einde ~\d{2}:\d{2}$/);
  assert.equal(root.querySelector('[data-bind="schedCarStatusSub"]').textContent, "Auto-timer: AAN");

  // State 2: Charge complete (charge_state == 2)
  const completeBase = {
    "switch.lepas_charging": makeState("switch.lepas_charging", "off"),
    "sensor.lepas_charging_power": makeState("sensor.lepas_charging_power", "0", { unit_of_measurement: "kW" }),
    "sensor.lepas_charging_status": makeState("sensor.lepas_charging_status", "Ricarica completata", { charge_state: 2 }),
  };
  card.hass = makeStatusHass(completeBase, "it");
  assert.equal(root.querySelector('[data-bind="schedCarStatusText"]').textContent, "Auto: Carica completa");
  assert.equal(root.querySelector('[data-bind="schedCarStatusSub"]').hidden, true);
  card.hass = makeStatusHass(completeBase, "en");
  assert.equal(root.querySelector('[data-bind="schedCarStatusText"]').textContent, "Car: Charge complete");
  card.hass = makeStatusHass(completeBase, "nl");
  assert.equal(root.querySelector('[data-bind="schedCarStatusText"]').textContent, "Auto: Laden voltooid");

  // State 3: Timer waiting (real car attributes + fallbacks)
  const idleBase = {
    "switch.lepas_charging": makeState("switch.lepas_charging", "off"),
    "sensor.lepas_charging_power": makeState("sensor.lepas_charging_power", "0", { unit_of_measurement: "kW" }),
    "sensor.lepas_charging_status": makeState("sensor.lepas_charging_status", "Idle", { charge_state: 0 }),
  };
  card.hass = makeStatusHass(Object.assign({}, idleBase, {
    "switch.lepas_scheduled_charging": makeState("switch.lepas_scheduled_charging", "on", {
      orario_sull_auto: "23:30",
      durata_ore_sull_auto: 5,
    }),
  }), "it");
  assert.equal(root.querySelector('[data-bind="schedCarStatusText"]').textContent, "Auto: In attesa timer · 23:30 → 04:30");

  card.hass = makeStatusHass(Object.assign({}, idleBase, {
    "switch.lepas_scheduled_charging": makeState("switch.lepas_scheduled_charging", "on", {
      orario_sull_auto: "01:00",
      durata_sull_auto: 180,
    }),
  }), "en");
  assert.equal(root.querySelector('[data-bind="schedCarStatusText"]').textContent, "Car: Timer waiting · 01:00 → 04:00");

  card.hass = makeStatusHass(Object.assign({}, idleBase, {
    "switch.lepas_scheduled_charging": makeState("switch.lepas_scheduled_charging", "on", {
      car_start_time: "22:15",
      car_end_time: "05:15",
    }),
  }), "nl");
  assert.equal(root.querySelector('[data-bind="schedCarStatusText"]').textContent, "Auto: Wacht op timer · 22:15 → 05:15");

  // State 4: Timer off + cable plugged / unplugged
  card.hass = makeStatusHass(Object.assign({}, idleBase, {
    "switch.lepas_scheduled_charging": makeState("switch.lepas_scheduled_charging", "off"),
    "binary_sensor.lepas_charging_cable": makeState("binary_sensor.lepas_charging_cable", "on"),
  }), "it");
  assert.equal(root.querySelector('[data-bind="schedCarStatusText"]').textContent, "Auto: Timer spento · Cavo collegato");

  card.hass = makeStatusHass(Object.assign({}, idleBase, {
    "switch.lepas_scheduled_charging": makeState("switch.lepas_scheduled_charging", "off"),
    "binary_sensor.lepas_charging_cable": makeState("binary_sensor.lepas_charging_cable", "off"),
  }), "it");
  assert.equal(root.querySelector('[data-bind="schedCarStatusText"]').textContent, "Auto: Timer spento · Cavo scollegato");

  card.hass = makeStatusHass(Object.assign({}, idleBase, {
    "switch.lepas_scheduled_charging": makeState("switch.lepas_scheduled_charging", "off"),
    "binary_sensor.lepas_charging_cable": makeState("binary_sensor.lepas_charging_cable", "off"),
  }), "en");
  assert.equal(root.querySelector('[data-bind="schedCarStatusText"]').textContent, "Car: Timer off · Cable unplugged");

  card.hass = makeStatusHass(Object.assign({}, idleBase, {
    "switch.lepas_scheduled_charging": makeState("switch.lepas_scheduled_charging", "off"),
    "binary_sensor.lepas_charging_cable": makeState("binary_sensor.lepas_charging_cable", "on"),
  }), "nl");
  assert.equal(root.querySelector('[data-bind="schedCarStatusText"]').textContent, "Auto: Timer uit · Kabel aangesloten");
});

test("Charge draft edits: 0 callService, 1..12h clamping, dynamic dirty badge, focusout/render persistence, and disconnectedCallback cleanup", () => {
  const makeDraftHass = (syncedWithCar = true, lang = "it") => makeFullHass({
    "switch.lepas_charging": makeState("switch.lepas_charging", "off"),
    "sensor.lepas_charging_power": makeState("sensor.lepas_charging_power", "0", { unit_of_measurement: "kW" }),
    "sensor.lepas_charging_status": makeState("sensor.lepas_charging_status", "Idle", { charge_state: 0 }),
    "select.lepas_charge_window_mode": makeState("select.lepas_charge_window_mode", "fixed", {
      options: ["off", "fixed", "smart_departure"],
    }),
    "number.lepas_charge_duration": makeState("number.lepas_charge_duration", "2", {
      min: 1,
      max: 12,
      step: 1,
      unit_of_measurement: "h",
    }),
    "time.lepas_charge_start_time": makeState("time.lepas_charge_start_time", "23:00:00"),
    "select.lepas_charge_days": makeState("select.lepas_charge_days", "weekdays", {
      options: ["all_days", "weekdays", "weekend", "mon_wed_fri", "tue_thu_sat", "custom"],
      days: [1, 2, 3, 4, 5],
    }),
    "sensor.lepas_scheduled_charging_window": makeState("sensor.lepas_scheduled_charging_window", "23:00 → (+1g) 01:00 · Lun–Ven", {
      window_mode: "fixed",
      start_time: "23:00",
      end_time: "01:00",
      next_day: true,
      duration_hours: 2,
      days: [1, 2, 3, 4, 5],
      synced_with_car: syncedWithCar,
    }),
  }, lang);

  const card = createCard({ layout: "compact", default_tab: "charging" }, makeDraftHass(true, "it"));
  const root = card.shadowRoot;
  const badge = root.querySelector('[data-bind="schedSyncBadge"]');
  const durDown = root.querySelector('[data-action-id="charge_dur_down"]');
  const durUp = root.querySelector('[data-action-id="charge_dur_up"]');
  const durTxt = root.querySelector('[data-bind="chgDurText"]');
  const timeInput = root.querySelector('[data-entity-input="time.lepas_charge_start_time"]');
  const satChip = root.querySelector('[data-charge-day="6"]');
  const smartBtn = root.querySelector('[data-charge-window-mode="smart_departure"]');
  const fixedBtn = root.querySelector('[data-charge-window-mode="fixed"]');

  assert.equal(badge.textContent, "Sincronizzato");
  assert.equal(durTxt.textContent, "2 h");
  assert.equal(card._chargeDraftDirty, false);

  // Stepper clamps down to 1h and never triggers immediate number.set_value
  durDown.click();
  durDown.click();
  assert.equal(card._hass.calls.length, 0);
  assert.equal(card._chargeDraft.durationHours, 1);
  assert.equal(durTxt.textContent, "1 h");
  assert.equal(card._chargeDraftDirty, true);
  assert.equal(badge.textContent, "Da applicare");
  assert.equal(badge.classList.contains("is-amber"), true);

  // Stepper clamps up to 12h
  for (let i = 0; i < 15; i += 1) durUp.click();
  assert.equal(card._chargeDraft.durationHours, 12);
  assert.equal(durTxt.textContent, "12 h");

  // Return to baseline duration (2h) clears dirty flag automatically
  for (let i = 0; i < 10; i += 1) durDown.click();
  assert.equal(card._chargeDraft.durationHours, 2);
  assert.equal(card._chargeDraftDirty, false);
  assert.equal(badge.textContent, "Sincronizzato");

  // Edit startTime via input event + custom day + mode -> still 0 callService
  timeInput.focus();
  timeInput.value = "00:30";
  timeInput.dispatchEvent(new Event("input", { bubbles: true }));
  satChip.click();
  assert.equal(card._hass.calls.length, 0);
  assert.deepEqual(card._chargeDraft.days, [1, 2, 3, 4, 5, 6]);
  assert.equal(card._chargeDraftDirty, true);

  // focusout + unrelated HA re-render must preserve dirty draft
  root.activeElement = null;
  timeInput.dispatchEvent(new Event("focusout", { bubbles: true, composed: true }));
  card.hass = makeDraftHass(false, "it");
  assert.equal(timeInput.value, "00:30");
  assert.equal(badge.textContent, "Da applicare");

  // EN/NL draft badge labels
  smartBtn.click();
  card.hass = makeDraftHass(true, "en");
  assert.equal(root.querySelector('[data-bind="schedSyncBadge"]').textContent, "To apply");
  card.hass = makeDraftHass(true, "nl");
  assert.equal(root.querySelector('[data-bind="schedSyncBadge"]').textContent, "Toepassen");
  root.querySelector('[data-charge-window-mode="fixed"]').click();

  // Revert back to HA baseline -> falls back to Da sincronizzare / Sincronizzato
  card.hass = makeDraftHass(false, "it");
  const timeInputIt = root.querySelector('[data-entity-input="time.lepas_charge_start_time"]');
  timeInputIt.value = "23:00";
  timeInputIt.dispatchEvent(new Event("change", { bubbles: true }));
  root.querySelector('[data-charge-day="6"]').click();
  assert.equal(card._chargeDraftDirty, false);
  assert.equal(root.querySelector('[data-bind="schedSyncBadge"]').textContent, "Da sincronizzare");
  assert.equal(card._hass.calls.length, 0);

  // AB-LEP-020: disconnectedCallback() clears _chargeDraft and _chargeDraftDirty
  root.querySelector('[data-charge-day="6"]').click();
  assert.equal(card._chargeDraftDirty, true);
  assert.ok(card._chargeDraft);
  card.disconnectedCallback();
  assert.equal(card._chargeDraft, null);
  assert.equal(card._chargeDraftDirty, false);
});

test("Apply schedule contextual modal, strict sequential await order with custom days + entry_id, and fail-closed error preservation", async () => {
  const deferredQueue = [];
  const makeSeqHass = ({
    mode = "off",
    charging = true,
    cable = "on",
    startTime = "23:00:00",
    duration = "6",
    days = [1, 2, 3, 4, 5],
    entryId = "cfg_lepas_42",
  } = {}) => {
    const h = makeFullHass({
      "switch.lepas_charging": makeState("switch.lepas_charging", charging ? "on" : "off"),
      "sensor.lepas_charging_status": makeState("sensor.lepas_charging_status", charging ? "Charging" : "Idle", {
        charge_state: charging ? 1 : 0,
      }),
      "sensor.lepas_charging_power": makeState("sensor.lepas_charging_power", charging ? "6.6" : "0", {
        unit_of_measurement: "kW",
      }),
      "binary_sensor.lepas_charging_cable": makeState("binary_sensor.lepas_charging_cable", cable),
      "select.lepas_charge_window_mode": makeState("select.lepas_charge_window_mode", mode, {
        options: ["off", "fixed", "smart_departure"],
      }),
      "time.lepas_charge_start_time": makeState("time.lepas_charge_start_time", startTime),
      "number.lepas_charge_duration": makeState("number.lepas_charge_duration", duration, {
        min: 1,
        max: 12,
        step: 1,
      }),
      "select.lepas_charge_days": makeState("select.lepas_charge_days", "weekdays", {
        options: ["all_days", "weekdays", "weekend", "mon_wed_fri", "tue_thu_sat", "custom"],
        days,
      }),
      "sensor.lepas_scheduled_charging_window": makeState("sensor.lepas_scheduled_charging_window", "23:00 → (+1g) 05:00", {
        window_mode: mode,
        start_time: "23:00",
        end_time: "05:00",
        duration_hours: Number(duration),
        days,
        synced_with_car: true,
        smart_preview_action: "enable",
        smart_preview_start_time: "05:45",
        smart_preview_end_time: "13:15",
      }),
      "button.lepas_apply_charging_schedule": makeState("button.lepas_apply_charging_schedule", "unknown"),
    }, "it");
    for (const id of Object.keys(h.entities)) {
      h.entities[id].config_entry_id = entryId;
    }
    h.callService = (domain, service, data) => {
      h.calls.push({ domain, service, data });
      return new Promise((resolve, reject) => {
        deferredQueue.push({ resolve, reject });
      });
    };
    return h;
  };

  const flush = () => new Promise((r) => setTimeout(r, 0));

  // 1. Contextual confirmation prompts
  const card = createCard({ layout: "compact", default_tab: "charging" }, makeSeqHass({ mode: "off", charging: false, cable: "off" }));
  const root = card.shadowRoot;
  const applyBtn = root.querySelector('[data-bind="applySchedBtn"]');
  const hintEl = root.querySelector('[data-bind="confirmDialogHint"]');
  const actionTxtEl = root.querySelector('[data-bind="confirmDialogAction"]');
  const confirmYes = root.querySelector('[data-dialog-action="confirm"]');
  const cancelBtn = root.querySelector('[data-dialog-action="cancel"]');

  assert.equal(applyBtn.querySelector("span").textContent, "Disattiva programmazione");
  applyBtn.click();
  assert.equal(hintEl.textContent, "La programmazione sarà disattivata in Home Assistant e sul timer a bordo auto. Continuare?");
  assert.equal(actionTxtEl.textContent, "Disattiva programmazione");
  cancelBtn.click();

  // Off + plugged -> immediate charging warning
  card.hass = makeSeqHass({ mode: "off", charging: false, cable: "on" });
  applyBtn.click();
  assert.equal(
    hintEl.textContent,
    "Cavo collegato: disattivando il timer in Home Assistant e sull'auto, la ricarica partirà immediatamente. Continuare?"
  );
  cancelBtn.click();

  // Fixed while idle -> window summary confirm
  root.querySelector('[data-charge-window-mode="fixed"]').click();
  root.querySelector('[data-entity-input="time.lepas_charge_start_time"]').value = "23:30";
  root.querySelector('[data-entity-input="time.lepas_charge_start_time"]').dispatchEvent(new Event("change", { bubbles: true }));
  root.querySelector('[data-action-id="charge_dur_down"]').click();
  applyBtn.click();
  assert.equal(hintEl.textContent, "Il piano (23:30 → 04:30) verrà inviato all'auto. Continuare?");
  assert.equal(actionTxtEl.textContent, "Applica piano");
  cancelBtn.click();

  // Fixed while chargingNow -> pause warning with plan window
  card.hass = makeSeqHass({ mode: "off", charging: true, cable: "on" });
  applyBtn.click();
  assert.equal(
    hintEl.textContent,
    "L'auto è attualmente in ricarica: applicando il piano (23:30 → 04:30) la ricarica verrà messa in pausa fino all'orario previsto. Continuare?"
  );
  cancelBtn.click();

  // 2. Strict sequential await: select_option -> lepas.set_charging_schedule (custom days + entry_id) -> button.press
  // Toggle days from [1,2,3,4,5] -> [1,3,6] (drop 2,4,5 and add 6)
  root.querySelector('[data-charge-day="2"]').click();
  root.querySelector('[data-charge-day="4"]').click();
  root.querySelector('[data-charge-day="5"]').click();
  root.querySelector('[data-charge-day="6"]').click();
  root.querySelector('[data-entity-input="time.lepas_charge_start_time"]').value = "01:15";
  root.querySelector('[data-entity-input="time.lepas_charge_start_time"]').dispatchEvent(new Event("change", { bubbles: true }));
  root.querySelector('[data-action-id="charge_dur_down"]').click(); // 5 -> 4h

  assert.equal(card._hass.calls.length, 0);
  applyBtn.click();
  confirmYes.click();

  // Step 1 only until first promise resolves
  assert.equal(card._hass.calls.length, 1);
  assert.deepEqual(card._hass.calls[0], {
    domain: "select",
    service: "select_option",
    data: { entity_id: "select.lepas_charge_window_mode", option: "fixed" },
  });

  deferredQueue.shift().resolve();
  await flush();

  // Step 2 only after Step 1 resolved
  assert.equal(card._hass.calls.length, 2);
  assert.deepEqual(card._hass.calls[1], {
    domain: "lepas",
    service: "set_charging_schedule",
    data: {
      start_time: "01:15",
      duration_hours: 4,
      days: [1, 3, 6],
      apply: false,
      entry_id: "cfg_lepas_42",
    },
  });

  deferredQueue.shift().resolve();
  await flush();

  // Step 3 only after Step 2 resolved; draft still alive until Step 3 resolves
  assert.equal(card._hass.calls.length, 3);
  assert.deepEqual(card._hass.calls[2], {
    domain: "button",
    service: "press",
    data: { entity_id: "button.lepas_apply_charging_schedule" },
  });
  assert.equal(card._chargeDraftDirty, true);

  deferredQueue.shift().resolve();
  await flush();

  assert.equal(card._chargeDraftDirty, false);
  assert.equal(card._chargeDraft.mode, "off");
  assert.ok(card._cooldowns.apply_charging_schedule && card._cooldowns.apply_charging_schedule.until > Date.now(), "Success must arm 8s cooldown");
  card.disconnectedCallback();

  // 3. Fail-closed on Step 1 failure -> stops before Step 2/3 and keeps draft
  const errCard1 = createCard({ layout: "compact", default_tab: "charging" }, makeSeqHass({ mode: "off", charging: false }));
  const r1 = errCard1.shadowRoot;
  r1.querySelector('[data-charge-window-mode="smart_departure"]').click();
  r1.querySelector('[data-bind="applySchedBtn"]').click();
  r1.querySelector('[data-dialog-action="confirm"]').click();
  assert.equal(errCard1._hass.calls.length, 1);
  deferredQueue.shift().reject(new Error("Mode switch timeout"));
  await flush();
  assert.equal(errCard1._hass.calls.length, 1, "Must abort before button.press on Step 1 error");
  assert.equal(errCard1._chargeDraftDirty, true);
  assert.equal(errCard1._chargeDraft.mode, "smart_departure");
  assert.ok(r1.querySelector('[role="alert"].error-banner').textContent.includes("Mode switch timeout"));
  errCard1.disconnectedCallback();

  // 4. Fail-closed on Step 2 failure -> stops before Step 3 and keeps draft
  const errCard2 = createCard({ layout: "compact", default_tab: "charging" }, makeSeqHass({ mode: "off", charging: false }));
  const r2 = errCard2.shadowRoot;
  r2.querySelector('[data-charge-window-mode="fixed"]').click();
  r2.querySelector('[data-charge-day="7"]').click();
  r2.querySelector('[data-bind="applySchedBtn"]').click();
  r2.querySelector('[data-dialog-action="confirm"]').click();
  assert.equal(errCard2._hass.calls.length, 1);
  deferredQueue.shift().resolve();
  await flush();
  assert.equal(errCard2._hass.calls.length, 2);
  deferredQueue.shift().reject(new Error("Schedule RPC error"));
  await flush();
  assert.equal(errCard2._hass.calls.length, 2, "Must abort before button.press on Step 2 error");
  assert.equal(errCard2._chargeDraftDirty, true);
  assert.deepEqual(errCard2._chargeDraft.days, [1, 2, 3, 4, 5, 7]);
  assert.ok(r2.querySelector('[role="alert"].error-banner').textContent.includes("Schedule RPC error"));
  errCard2.disconnectedCallback();

  // 5. Fail-closed on Step 3 failure -> keeps draft
  const errCard3 = createCard({ layout: "compact", default_tab: "charging" }, makeSeqHass({ mode: "off", charging: false }));
  const r3 = errCard3.shadowRoot;
  r3.querySelector('[data-charge-window-mode="fixed"]').click();
  r3.querySelector('[data-bind="applySchedBtn"]').click();
  r3.querySelector('[data-dialog-action="confirm"]').click();
  deferredQueue.shift().resolve();
  await flush();
  assert.equal(errCard3._hass.calls.length, 2);
  assert.equal(errCard3._hass.calls[1].domain, "button");
  deferredQueue.shift().reject(new Error("Apply button failed"));
  await flush();
  assert.equal(errCard3._chargeDraftDirty, true);
  assert.equal(errCard3._chargeDraft.mode, "fixed");
  assert.ok(r3.querySelector('[role="alert"].error-banner').textContent.includes("Apply button failed"));
  errCard3.disconnectedCallback();
});

test("Smart departure timeline during charging_active never shows live bar, renders depChargeStartText, and car_in_use never gates applySchedBtn (AB-LEP-016)", async () => {
  const hass = makeFullHass({
    "switch.lepas_charging": makeState("switch.lepas_charging", "on"),
    "sensor.lepas_charging_status": makeState("sensor.lepas_charging_status", "Charging", { charge_state: 1 }),
    "sensor.lepas_charging_power": makeState("sensor.lepas_charging_power", "6.6", { unit_of_measurement: "kW" }),
    "binary_sensor.lepas_high_voltage_active": makeState("binary_sensor.lepas_high_voltage_active", "on", {
      car_in_use: true,
    }),
    "select.lepas_charge_window_mode": makeState("select.lepas_charge_window_mode", "smart_departure", {
      options: ["off", "fixed", "smart_departure"],
    }),
    "sensor.lepas_scheduled_charging_window": makeState("sensor.lepas_scheduled_charging_window", "22:56 → (+1g) 06:26", {
      window_mode: "smart_departure",
      effective_action: "noop",
      plan_reason: "charging_active",
      smart_preview_action: "enable",
      smart_preview_start_time: "05:45",
      smart_preview_end_time: "13:15",
      smart_preview_target_time: "13:15",
      smart_preview_next_day: false,
      synced_with_car: true,
    }),
    "sensor.lepas_next_departure": makeState("sensor.lepas_next_departure", "Domani gio 13:25 (clima 13:15)", {
      departure_at: "2026-11-19T13:25:00+01:00",
      planned_charge_start: "05:45",
    }),
    "button.lepas_apply_charging_schedule": makeState("button.lepas_apply_charging_schedule", "unknown"),
  }, "it");

  const card = createCard({ layout: "compact", default_tab: "charging" }, hass);
  const root = card.shadowRoot;
  const track = root.querySelector('[data-bind="timelineTrack"]');
  const swTxt = root.querySelector('[data-bind="schedWindowText"]');
  const depStartTxt = root.querySelector('[data-bind="depChargeStartText"]');
  const applyBtn = root.querySelector('[data-bind="applySchedBtn"]');
  const hintEl = root.querySelector('[data-bind="confirmDialogHint"]');

  assert.equal(track.getAttribute("data-timeline-kind"), "scheduled");
  assert.notEqual(track.getAttribute("data-timeline-kind"), "live");
  assert.equal(swTxt.textContent, "05:45 → 13:15");
  assert.equal(depStartTxt.textContent, "Avvio stimato: 05:45 (fine ~13:15) · Domani gio 13:25 (clima 13:15)");

  // AB-LEP-016: car_in_use: true must never disable or tag applySchedBtn
  assert.equal(applyBtn.disabled, false);
  assert.equal(applyBtn.classList.contains("is-car-in-use"), false);
  applyBtn.click();
  assert.equal(root.querySelector('dialog[data-bind="confirmDialog"]').open, true);
  assert.equal(
    hintEl.textContent,
    "L'auto è attualmente in ricarica: applicando il piano (05:45 → 13:15) la ricarica verrà messa in pausa fino all'orario previsto. Continuare?"
  );
  root.querySelector('[data-dialog-action="confirm"]').click();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(hass.calls.some((c) => c.domain === "button" && c.service === "press" && c.data.entity_id === "button.lepas_apply_charging_schedule"), true);
  card.disconnectedCallback();
});

test("lepas-card.js enforces strict ES2019 syntax without optional chaining or nullish coalescing (AB-LEP-023)", () => {
  const cardSrc = readFileSync(new URL("../custom_components/lepas/lovelace/lepas-card.js", import.meta.url), "utf8");
  assert.equal(/\?\./.test(cardSrc), false, "lepas-card.js must not use optional chaining (?.)");
  assert.equal(/\?\?/.test(cardSrc), false, "lepas-card.js must not use nullish coalescing (??)");
});

function makeMaintHass(overrides = {}, lang = "it", prefix = "lepas_") {
  const p = prefix;
  const maintStates = {};
  maintStates[`binary_sensor.${p}recalls_pending`] = makeState(`binary_sensor.${p}recalls_pending`, "off", {
    count: 0,
    duration: null,
    upgrades: [],
    last_checked: "2026-12-16T18:30:00+00:00",
    check_status: "ok",
    provider_country: "IT",
    portal_url: "https://www.lepasautoitalia.com/controlla-veicolo/",
  });
  maintStates[`sensor.${p}recalls_count`] = makeState(`sensor.${p}recalls_count`, "0", {
    duration: null,
    upgrades: [],
    last_ok_at: "2026-12-16T18:30:00+00:00",
    last_attempt_at: "2026-12-16T18:30:00+00:00",
    check_status: "ok",
    error_code: null,
    provider_country: "IT",
    portal_url: "https://www.lepasautoitalia.com/controlla-veicolo/",
    recall_enabled: true,
  });
  maintStates[`switch.${p}recall_check`] = makeState(`switch.${p}recall_check`, "on", {
    provider_country: "IT",
    default_enabled: true,
  });
  maintStates[`button.${p}check_recalls`] = makeState(`button.${p}check_recalls`, "unknown");
  maintStates[`binary_sensor.${p}service_due`] = makeState(`binary_sensor.${p}service_due`, "off", {
    status: "ok",
    due_reason: null,
    km_remaining: 2550,
    days_remaining: 180,
  });
  maintStates[`sensor.${p}service_remaining_km`] = makeState(`sensor.${p}service_remaining_km`, "2550", {
    unit_of_measurement: "km",
    status: "ok",
    due_reason: null,
    next_service_km: 15000,
    last_service_km: 0,
    interval_km: 15000,
    warn_km: 1000,
    km_progress_pct: 83.0,
    days_remaining: 180,
    next_service_date: "2027-06-15",
    last_service_date: "2026-06-15",
    interval_months: 12,
    warn_days: 30,
    days_progress_pct: 50.5,
  });
  maintStates[`sensor.${p}service_remaining_days`] = makeState(`sensor.${p}service_remaining_days`, "180", {
    unit_of_measurement: "d",
    status: "ok",
    next_service_date: "2027-06-15",
    last_service_date: "2026-06-15",
    interval_months: 12,
    warn_days: 30,
  });
  maintStates[`button.${p}record_service`] = makeState(`button.${p}record_service`, "unknown");
  return makeFullHass(Object.assign(maintStates, overrides), lang);
}

test("Maintenance header button, status dots, mutual exclusion with statsDialog, close-maint guard, Esc/backdrop/rebuild", () => {
  // Absent when no maintenance entities exist
  const baseCard = createCard({}, makeFullHass({}, "it"));
  assert.equal(baseCard.shadowRoot.querySelector('[data-bind="maintBtn"]'), null);
  assert.equal(baseCard.shadowRoot.querySelector('[data-bind="maintDialog"]'), null);
  baseCard.disconnectedCallback();

  // Present with maintenance entities; DOM stacking order: statsDialog -> maintDialog -> confirmDialog
  const hassOk = makeMaintHass({}, "it");
  const card = createCard({}, hassOk);
  const root = card.shadowRoot;
  const dialogs = root.querySelectorAll("dialog");
  assert.equal(dialogs.length, 3);
  assert.equal(dialogs[0].getAttribute("data-bind"), "statsDialog");
  assert.equal(dialogs[1].getAttribute("data-bind"), "maintDialog");
  assert.equal(dialogs[2].getAttribute("data-bind"), "confirmDialog");

  const maintBtn = root.querySelector('button.stats-btn.maint-btn[data-action-id="open_maintenance"][data-bind="maintBtn"]');
  const statsBtn = root.querySelector('button.stats-btn[data-action-id="open_stats"]');
  const maintDlg = dialogs[1];
  const statsDlg = dialogs[0];
  const dot = root.querySelector('[data-bind="maintBtnDot"]');
  assert.ok(maintBtn && statsBtn && maintDlg && dot);
  assert.ok(maintBtn.querySelector("svg"));
  assert.equal(dot.classList.contains("hidden"), true);
  assert.equal(dot.classList.contains("is-alert"), false);
  assert.equal(dot.classList.contains("is-warn"), false);

  // Service due_soon -> amber .is-warn dot
  card.hass = makeMaintHass({
    "binary_sensor.lepas_service_due": makeState("binary_sensor.lepas_service_due", "on", {
      status: "due_soon",
      due_reason: "km",
      km_remaining: 850,
      days_remaining: 180,
    }),
    "sensor.lepas_service_remaining_km": makeState("sensor.lepas_service_remaining_km", "850", {
      unit_of_measurement: "km",
      status: "due_soon",
      due_reason: "km",
      next_service_km: 15000,
      last_service_km: 0,
      interval_km: 15000,
      warn_km: 1000,
      km_progress_pct: 94.3,
      days_remaining: 180,
      next_service_date: "2027-06-15",
      last_service_date: "2026-06-15",
      interval_months: 12,
      warn_days: 30,
      days_progress_pct: 50.5,
    }),
  }, "it");
  assert.equal(dot.classList.contains("hidden"), false);
  assert.equal(dot.classList.contains("is-warn"), true);
  assert.equal(dot.classList.contains("is-alert"), false);

  // Recalls pending or service overdue -> red .is-alert dot
  card.hass = makeMaintHass({
    "binary_sensor.lepas_recalls_pending": makeState("binary_sensor.lepas_recalls_pending", "on", { count: 1 }),
  }, "it");
  assert.equal(dot.classList.contains("is-alert"), true);
  assert.equal(dot.classList.contains("is-warn"), false);

  // Mutual exclusion: opening maintDialog closes statsDialog and vice-versa
  statsBtn.click();
  assert.equal(statsDlg.open, true);
  assert.equal(maintDlg.open, false);
  maintBtn.click();
  assert.equal(maintDlg.open, true);
  assert.equal(statsDlg.open, false);
  statsBtn.click();
  assert.equal(statsDlg.open, true);
  assert.equal(maintDlg.open, false);
  maintBtn.click();
  assert.equal(maintDlg.open, true);

  // close-maint guard: blocked if confirmDialog is open or inFlight, and does NOT call _dialogCtrl.close
  let ctrlCloseCalls = 0;
  const origCtrlClose = card._dialogCtrl.close.bind(card._dialogCtrl);
  card._dialogCtrl.close = (...args) => {
    ctrlCloseCalls += 1;
    return origCtrlClose(...args);
  };
  root.querySelector('[data-bind="maintRecordBtn"]').click();
  assert.equal(dialogs[2].open, true, "confirmDialog must open on top of maintDialog");
  root.querySelector('[data-dialog-action="close-maint"]').click();
  assert.equal(maintDlg.open, true, "close-maint must not close maintDialog while confirmDialog is open");
  assert.equal(ctrlCloseCalls, 0, "close-maint must never fall through to _dialogCtrl.close");
  root.querySelector('[data-dialog-action="cancel"]').click();
  assert.equal(dialogs[2].open, false);
  ctrlCloseCalls = 0;

  // close-maint button closes maintDialog when confirmDialog is closed
  root.querySelector('[data-dialog-action="close-maint"]').click();
  assert.equal(maintDlg.open, false);
  assert.equal(ctrlCloseCalls, 0);

  // Escape ('cancel') + drag-safe backdrop click
  maintBtn.click();
  assert.equal(maintDlg.open, true);
  const escEv = new MiniEvent("cancel", { cancelable: true });
  maintDlg.dispatchEvent(escEv);
  assert.equal(escEv.defaultPrevented, true);
  assert.equal(maintDlg.open, false);

  maintBtn.click();
  maintDlg.dispatchEvent(new MiniEvent("pointerdown", { clientX: 150, clientY: 150 }));
  maintDlg.dispatchEvent(new MiniEvent("pointerup", { clientX: 10, clientY: 10 }));
  assert.equal(maintDlg.open, true, "Drag starting inside maintDialog must not close on outside pointerup");
  maintDlg.dispatchEvent(new MiniEvent("pointerdown", { clientX: 10, clientY: 10 }));
  maintDlg.dispatchEvent(new MiniEvent("pointerup", { clientX: 10, clientY: 10 }));
  assert.equal(maintDlg.open, false, "Backdrop click outside maintDialog must close it");

  // Re-open after DOM rebuild (e.g. language change triggers structKey rebuild)
  maintBtn.click();
  assert.equal(card._maintOpen, true);
  card.hass = makeMaintHass({}, "en");
  const rebuiltMaintDlg = root.querySelector('[data-bind="maintDialog"]');
  assert.notEqual(rebuiltMaintDlg, maintDlg, "Language change must rebuild DOM");
  assert.equal(rebuiltMaintDlg.open, true, "maintDialog must re-open automatically after DOM rebuild if _maintOpen is true");

  // disconnectedCallback cleanup
  card.disconnectedCallback();
  assert.equal(card._maintOpen, false);
  assert.equal(rebuiltMaintDlg.open, false);
});

test("warnsRow maintenance & recall chips: button without data-e, click + keyboard, AB-LEP-016 car_in_use bypass", () => {
  const hass = makeMaintHass({
    "binary_sensor.lepas_high_voltage_active": makeState("binary_sensor.lepas_high_voltage_active", "on", {
      car_in_use: true,
    }),
    "binary_sensor.lepas_recalls_pending": makeState("binary_sensor.lepas_recalls_pending", "on", { count: 2 }),
    "sensor.lepas_recalls_count": makeState("sensor.lepas_recalls_count", "2"),
    "binary_sensor.lepas_service_due": makeState("binary_sensor.lepas_service_due", "on", {
      status: "due_soon",
      due_reason: "km",
      km_remaining: 850,
      days_remaining: 45,
    }),
    "sensor.lepas_service_remaining_km": makeState("sensor.lepas_service_remaining_km", "850", {
      status: "due_soon",
      due_reason: "km",
      days_remaining: 45,
    }),
  }, "it");

  const card = createCard({}, hass);
  const root = card.shadowRoot;
  const moreInfoIds = [];
  card.addEventListener("hass-more-info", (ev) => moreInfoIds.push(ev.detail.entityId));

  const warnsRow = root.querySelector('[data-bind="warnsRow"]');
  assert.equal(warnsRow.classList.contains("hidden"), false);
  const actionChips = warnsRow.querySelectorAll('button.warn-chip.warn-chip--action[data-action-id="open_maintenance"]');
  assert.equal(actionChips.length, 2, "Must render recall and service chips as native buttons without data-e");
  for (const ch of actionChips) {
    assert.equal(ch.getAttribute("type"), "button");
    assert.equal(ch.hasAttribute("data-e"), false, "Maintenance warn chip must not carry data-e");
    assert.equal(ch.disabled, false, "car_in_use must not disable warnsRow maintenance chips");
  }
  assert.equal(actionChips[0].textContent, "2 interventi officina");
  assert.equal(actionChips[0].classList.contains("is-amber"), false);
  assert.equal(actionChips[1].textContent, "Tagliando tra 850 km");
  assert.equal(actionChips[1].classList.contains("is-amber"), true);

  // Clicking chip opens maintDialog and never fires hass-more-info
  actionChips[0].click();
  const maintDlg = root.querySelector('[data-bind="maintDialog"]');
  assert.equal(maintDlg.open, true);
  assert.equal(moreInfoIds.length, 0);
  root.querySelector('[data-dialog-action="close-maint"]').click();
  assert.equal(maintDlg.open, false);

  // Date-based due_soon & overdue transitions
  card.hass = makeMaintHass({
    "binary_sensor.lepas_high_voltage_active": makeState("binary_sensor.lepas_high_voltage_active", "on", { car_in_use: true }),
    "binary_sensor.lepas_recalls_pending": makeState("binary_sensor.lepas_recalls_pending", "on", { count: 1 }),
    "sensor.lepas_recalls_count": makeState("sensor.lepas_recalls_count", "1"),
    "binary_sensor.lepas_service_due": makeState("binary_sensor.lepas_service_due", "on", {
      status: "due_soon",
      due_reason: "date",
      km_remaining: 5000,
      days_remaining: 18,
    }),
    "sensor.lepas_service_remaining_km": makeState("sensor.lepas_service_remaining_km", "5000", {
      status: "due_soon",
      due_reason: "date",
      days_remaining: 18,
    }),
    "sensor.lepas_service_remaining_days": makeState("sensor.lepas_service_remaining_days", "18"),
  }, "it");
  const chipsDate = warnsRow.querySelectorAll('button.warn-chip.warn-chip--action[data-action-id="open_maintenance"]');
  assert.equal(chipsDate[0].textContent, "1 intervento officina");
  assert.equal(chipsDate[1].textContent, "Tagliando tra 18 giorni");
  assert.equal(chipsDate[1].classList.contains("is-amber"), true);

  card.hass = makeMaintHass({
    "binary_sensor.lepas_high_voltage_active": makeState("binary_sensor.lepas_high_voltage_active", "on", { car_in_use: true }),
    "binary_sensor.lepas_service_due": makeState("binary_sensor.lepas_service_due", "on", {
      status: "overdue",
      due_reason: "km",
      km_remaining: -120,
      days_remaining: 10,
    }),
  }, "it");
  const overdueChip = warnsRow.querySelector('button.warn-chip.warn-chip--action[data-action-id="open_maintenance"]');
  assert.equal(overdueChip.textContent, "Tagliando scaduto");
  assert.equal(overdueChip.classList.contains("is-amber"), false, "Overdue chip must be red, not amber");

  // Non-native [data-action-id] keyboard Enter/Space support in _handleKeyDown
  const fakeKeyTarget = {
    tagName: "DIV",
    disabled: false,
    hasAttribute: () => false,
    getAttribute: (name) => (name === "data-action-id" ? "open_maintenance" : null),
    closest: (sel) => (sel === "[data-action-id]" ? fakeKeyTarget : null),
  };
  const spaceEv = new MiniEvent("keydown", { key: " ", bubbles: true, cancelable: true });
  spaceEv.target = fakeKeyTarget;
  card._handleKeyDown(spaceEv);
  assert.equal(spaceEv.defaultPrevented, true);
  assert.equal(maintDlg.open, true);

  // AB-LEP-016: car_in_use = true must not disable maintBtn or any control inside maintDialog
  for (const sel of [
    '[data-bind="maintBtn"]',
    '[data-bind="maintRecallToggleBtn"]',
    '[data-bind="maintCheckBtn"]',
    '[data-bind="maintRecordBtn"]',
    '[data-bind="maintSaveBtn"]',
  ]) {
    const el = root.querySelector(sel);
    assert.ok(el, `Missing ${sel}`);
    assert.equal(el.disabled, false, `${sel} must remain enabled when car_in_use=true (AB-LEP-016)`);
    assert.equal(el.classList.contains("is-car-in-use"), false);
  }
  card.disconnectedCallback();
});

test("Recalls UI: XSS escaping, https:// portal_url enforcement, toggle/check calls, and inline _maintErrorMsg", async () => {
  const xssTitle = '<img src=x onerror=alert(1)>Campaign <script>alert(2)</script>';
  const xssType = '<svg onload=alert(3)>Richiamo';
  const xssDuration = '<script>xss()</script>45 min';
  const xssErrCode = '<img src=x onerror=alert(4)>http_502';

  let mode = "ok";
  const hass = makeMaintHass({
    "binary_sensor.lepas_recalls_pending": makeState("binary_sensor.lepas_recalls_pending", "on", {
      count: 1,
      duration: xssDuration,
      upgrades: [{ title: xssTitle, type_label: xssType }],
      last_checked: "2026-12-16T18:30:00+00:00",
      check_status: "error",
      provider_country: "IT",
      portal_url: "javascript:alert(1)",
    }),
    "sensor.lepas_recalls_count": makeState("sensor.lepas_recalls_count", "1", {
      duration: xssDuration,
      upgrades: [{ title: xssTitle, type_label: xssType }],
      last_ok_at: "2026-12-16T18:30:00+00:00",
      check_status: "error",
      error_code: xssErrCode,
      provider_country: "IT",
      portal_url: "javascript:alert(1)",
      recall_enabled: true,
    }),
  }, "it");
  hass.callService = (domain, service, data) => {
    hass.calls.push({ domain, service, data });
    if (mode === "reject") return Promise.reject(new Error('<img src=x onerror=alert(5)>Cooldown 290s'));
    return Promise.resolve();
  };

  const card = createCard({}, hass);
  const root = card.shadowRoot;
  root.querySelector('[data-bind="maintBtn"]').click();
  const maintDlg = root.querySelector('[data-bind="maintDialog"]');
  assert.equal(maintDlg.open, true);

  // XSS check: no injected DOM nodes; text is rendered safely
  assert.equal(maintDlg.querySelector("script"), null);
  assert.equal(maintDlg.querySelector("img[onerror]"), null);
  assert.equal(maintDlg.querySelector("[onload]"), null);
  assert.ok(maintDlg.textContent.includes("Campaign"));
  assert.ok(maintDlg.textContent.includes("45 min"));
  assert.ok(maintDlg.textContent.includes("http_502"));

  // javascript: portal_url MUST NOT render an <a> tag
  assert.equal(maintDlg.querySelector("a[href]"), null, "Invalid portal_url scheme must omit portal link");

  // Valid https:// portal_url renders safe external link
  card.hass = Object.assign(makeMaintHass({
    "binary_sensor.lepas_recalls_pending": makeState("binary_sensor.lepas_recalls_pending", "on", {
      count: 1,
      duration: "45 min",
      upgrades: [{ title: "Aggiornamento BMS", type_label: "Richiamo" }],
      last_checked: "2026-12-16T18:30:00+00:00",
      check_status: "ok",
      provider_country: "IT",
      portal_url: "https://www.lepasautoitalia.com/controlla-veicolo/",
    }),
    "sensor.lepas_recalls_count": makeState("sensor.lepas_recalls_count", "1", {
      duration: "45 min",
      upgrades: [{ title: "Aggiornamento BMS", type_label: "Richiamo" }],
      last_ok_at: "2026-12-16T18:30:00+00:00",
      check_status: "ok",
      error_code: null,
      provider_country: "IT",
      portal_url: "https://www.lepasautoitalia.com/controlla-veicolo/",
      recall_enabled: true,
    }),
  }, "it"), { callService: hass.callService });
  const portalLink = maintDlg.querySelector('[data-bind="maintPortalLink"]');
  assert.ok(portalLink, "Valid https:// portal_url must render link");
  assert.equal(portalLink.getAttribute("href"), "https://www.lepasautoitalia.com/controlla-veicolo/");
  assert.equal(portalLink.getAttribute("target"), "_blank");
  assert.equal(portalLink.getAttribute("rel"), "noopener noreferrer");

  // Toggle recall_check switch
  root.querySelector('[data-bind="maintRecallToggleBtn"]').click();
  await Promise.resolve();
  assert.deepEqual(hass.calls[0], {
    domain: "switch",
    service: "turn_off",
    data: { entity_id: "switch.lepas_recall_check" },
  });

  // Check recalls button failure -> inline _maintErrorMsg inside maintDialog (escaped via textContent), main errorBanner stays hidden
  mode = "reject";
  root.querySelector('[data-bind="maintCheckBtn"]').click();
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(hass.calls[1], {
    domain: "button",
    service: "press",
    data: { entity_id: "button.lepas_check_recalls" },
  });
  const maintErrBanner = root.querySelector('[data-bind="maintErrorBanner"]');
  const maintErrText = root.querySelector('[data-bind="maintErrorText"]');
  assert.equal(maintErrBanner.classList.contains("hidden"), false);
  assert.ok(maintErrText.textContent.includes("Cooldown 290s"));
  assert.equal(maintErrBanner.querySelector("img[onerror]"), null);
  assert.equal(root.querySelector('[data-bind="errorBanner"]').classList.contains("hidden"), true);

  // Closing maintDialog clears _maintErrorMsg
  root.querySelector('[data-dialog-action="close-maint"]').click();
  assert.equal(card._maintErrorMsg, null);
  card.disconnectedCallback();
});

test("Service progress bars, missing last_service_date hint, record_service confirm flow + inline error + missing odometer", async () => {
  let rejectRecord = false;
  const hass = makeMaintHass({
    "sensor.lepas_service_remaining_km": makeState("sensor.lepas_service_remaining_km", "750", {
      unit_of_measurement: "km",
      status: "due_soon",
      due_reason: "km",
      next_service_km: 15000,
      last_service_km: 0,
      interval_km: 15000,
      warn_km: 1000,
      km_progress_pct: 95.0,
      days_remaining: null,
      next_service_date: null,
      last_service_date: null,
      interval_months: 12,
      warn_days: 30,
      days_progress_pct: null,
    }),
    "sensor.lepas_service_remaining_days": makeState("sensor.lepas_service_remaining_days", "unknown", {
      status: "unknown",
      next_service_date: null,
      last_service_date: null,
      interval_months: 12,
      warn_days: 30,
    }),
  }, "it");
  hass.callService = (domain, service, data) => {
    hass.calls.push({ domain, service, data });
    if (rejectRecord) return Promise.reject(new Error("Odometer read failed"));
    return Promise.resolve();
  };

  const card = createCard({}, hass);
  const root = card.shadowRoot;
  root.querySelector('[data-bind="maintBtn"]').click();
  const maintDlg = root.querySelector('[data-bind="maintDialog"]');
  const confirmDlg = root.querySelector('[data-bind="confirmDialog"]');

  assert.equal(root.querySelector('[data-bind="maintKmBar"]').style.getPropertyValue("width"), "95%");
  assert.ok(root.querySelector('[data-bind="maintDaysText"]').textContent.includes("Imposta la data dell'ultimo tagliando"));
  assert.equal(root.querySelector('[data-bind="maintDaysBarWrap"]').classList.contains("hidden"), true);

  // Confirm record_service -> opens confirmDialog above maintDialog with odometer reading
  const recBtn = root.querySelector('[data-bind="maintRecordBtn"]');
  assert.equal(recBtn.disabled, false);
  recBtn.click();
  assert.equal(confirmDlg.open, true);
  assert.equal(maintDlg.open, true);
  assert.ok(root.querySelector('[data-bind="confirmDialogHint"]').textContent.includes("12450 km"));

  rejectRecord = true;
  root.querySelector('[data-dialog-action="confirm"]').click();
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(hass.calls[0], {
    domain: "button",
    service: "press",
    data: { entity_id: "button.lepas_record_service" },
  });
  assert.equal(confirmDlg.open, false);
  assert.equal(maintDlg.open, true);
  assert.equal(root.querySelector('[data-bind="maintErrorBanner"]').classList.contains("hidden"), false);
  assert.ok(root.querySelector('[data-bind="maintErrorText"]').textContent.includes("Odometer read failed"));

  // Missing / dead odometer disables maintRecordBtn with helper note
  card.hass = makeMaintHass({
    "sensor.lepas_odometer": makeState("sensor.lepas_odometer", "unavailable"),
  }, "it");
  assert.equal(root.querySelector('[data-bind="maintRecordBtn"]').disabled, true);
  assert.equal(root.querySelector('[data-bind="maintRecordDisabledNote"]').classList.contains("hidden"), false);
  card.disconnectedCallback();
});

test("Maintenance settings form: focus/dirty/pending protection (AB-LEP-020), fallback entity_id, update_maintenance payload, and i18n parity", async () => {
  let rejectUpdate = false;
  let resolveUpdate = null;
  const makeMultiHass = (overrides = {}, lang = "it") => {
    const h = makeMaintHass(overrides, lang, "l8_");
    h.callService = (domain, service, data) => {
      h.calls.push({ domain, service, data });
      if (rejectUpdate) return Promise.reject(new Error("warn_km invalid"));
      return new Promise((resolve) => {
        resolveUpdate = resolve;
      });
    };
    return h;
  };

  // Multi-vehicle custom prefix: entity resolution via _findDomain, never hardcoded entity IDs
  const hass = makeMultiHass({}, "it");
  const card = createCard({ prefix: "l8_" }, hass);
  const root = card.shadowRoot;
  root.querySelector('[data-bind="maintBtn"]').click();

  const kmIn = root.querySelector('[data-maint-input="last_service_km"]');
  const dateIn = root.querySelector('[data-maint-input="last_service_date"]');
  const intKmIn = root.querySelector('[data-maint-input="interval_km"]');
  const intMoIn = root.querySelector('[data-maint-input="interval_months"]');
  const warnKmIn = root.querySelector('[data-maint-input="warn_km"]');
  const warnDaysIn = root.querySelector('[data-maint-input="warn_days"]');
  assert.ok(kmIn && dateIn && intKmIn && intMoIn && warnKmIn && warnDaysIn);
  assert.equal(kmIn.value, "0");
  assert.equal(dateIn.value, "2026-06-15");
  assert.equal(intKmIn.value, "15000");

  // Focus protection before dirty
  intKmIn.focus();
  intKmIn.value = "20000";
  card.hass = makeMultiHass({}, "it");
  assert.equal(intKmIn.value, "20000", "Focused maintenance input must not be overwritten by HA push");

  // Dirty flag on input & change (including clearing last_service_date to "")
  intKmIn.dispatchEvent(new Event("input", { bubbles: true }));
  assert.equal(card._maintDirty, true);
  root.activeElement = null;
  dateIn.value = "";
  dateIn.dispatchEvent(new Event("change", { bubbles: true }));
  assert.equal(dateIn.value, "");

  // Unrelated HA update preserves dirty inputs even when unfocused
  card.hass = makeMultiHass({}, "it");
  assert.equal(intKmIn.value, "20000");
  assert.equal(dateIn.value, "");

  // Submit -> calls lepas.update_maintenance with primary serviceRemainingKmId
  root.querySelector('[data-bind="maintSaveBtn"]').click();
  assert.equal(card._pendingKeys.has("maint_update"), true);
  assert.deepEqual(card._hass.calls[0], {
    domain: "lepas",
    service: "update_maintenance",
    data: {
      entity_id: "sensor.l8_service_remaining_km",
      last_service_km: 0,
      last_service_date: "",
      interval_km: 20000,
      interval_months: 12,
      warn_km: 1000,
      warn_days: 30,
    },
  });

  // Resolve save -> clears _maintDirty and shows saved status
  resolveUpdate();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(card._maintDirty, false);
  assert.equal(root.querySelector('[data-bind="maintSaveStatus"]').classList.contains("hidden"), false);

  // Fallback entity_id chain when service_remaining_km is absent -> falls back to service_remaining_days
  const fallbackHass = makeMultiHass({
    "sensor.l8_service_remaining_km": null,
  }, "it");
  card.hass = fallbackHass;
  const intMo2 = root.querySelector('[data-maint-input="interval_months"]');
  intMo2.value = "24";
  intMo2.dispatchEvent(new Event("input", { bubbles: true }));
  root.querySelector('[data-bind="maintSaveBtn"]').click();
  assert.equal(fallbackHass.calls[0].data.entity_id, "sensor.l8_service_remaining_days");
  resolveUpdate();
  await Promise.resolve();
  await Promise.resolve();

  // Rejected save keeps _maintDirty and surfaces inline error
  rejectUpdate = true;
  const warnKm2 = root.querySelector('[data-maint-input="warn_km"]');
  warnKm2.value = "99999";
  warnKm2.dispatchEvent(new Event("input", { bubbles: true }));
  root.querySelector('[data-bind="maintSaveBtn"]').click();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(card._maintDirty, true);
  assert.equal(root.querySelector('[data-bind="maintErrorBanner"]').classList.contains("hidden"), false);
  assert.ok(root.querySelector('[data-bind="maintErrorText"]').textContent.includes("warn_km invalid"));

  // disconnectedCallback clears dirty & draft buffers (AB-LEP-020)
  card.disconnectedCallback();
  assert.equal(card._maintDirty, false);
  assert.equal(card._maintDraft, null);

  // IT / EN / NL exact I18N key parity
  const h = LepasCard._helpers;
  const itKeys = Object.keys(h.getTexts("it")).sort();
  const enKeys = Object.keys(h.getTexts("en")).sort();
  const nlKeys = Object.keys(h.getTexts("nl")).sort();
  assert.deepEqual(enKeys, itKeys, "EN and IT I18N dictionaries must have identical keys");
  assert.deepEqual(nlKeys, itKeys, "NL and IT I18N dictionaries must have identical keys");
  for (const lang of ["it", "en", "nl"]) {
    const dict = h.getTexts(lang);
    assert.ok(dict.maintDialogTitle && dict.maintDialogTitle.trim().length > 0);
    assert.ok(dict.maintCheckNowBtn && dict.maintCheckNowBtn.trim().length > 0);
    assert.ok(dict.maintSaveBtn && dict.maintSaveBtn.trim().length > 0);
  }
});

test("classifyRecallCampaigns pure helper covers empty/null, partial truncation, TSB/update, recall, mixed, and generic campaigns", () => {
  const fn = LepasCard._helpers.classifyRecallCampaigns;
  assert.equal(typeof fn, "function");

  assert.deepEqual(fn([], 0), { kind: "campaign", severity: "none" });
  assert.deepEqual(fn([], null), { kind: "campaign", severity: "none" });
  assert.deepEqual(fn(null, undefined), { kind: "campaign", severity: "none" });
  assert.deepEqual(fn([], 1), { kind: "campaign", severity: "alert" });
  assert.deepEqual(fn([], 3), { kind: "campaign", severity: "alert" });

  // Fail-safe: count > upgrades.length must never downgrade to warn
  assert.deepEqual(fn([{ title: "TSB - SW update" }], 2), { kind: "campaign", severity: "alert" });

  // TSB / workshop updates (type_label, typeLabel, whitespace fallback, title-only)
  assert.deepEqual(
    fn([{ title: "TSB - Aggiornamenti CIR, DMC e FCM T1G PHEV", type_label: null }], 1),
    { kind: "update", severity: "warn" }
  );
  assert.deepEqual(
    fn([{ title: "Campagna SW", type_label: "Aggiornamento" }], 1),
    { kind: "update", severity: "warn" }
  );
  assert.deepEqual(
    fn([{ title: "Campagna SW", typeLabel: "TSB" }], 1),
    { kind: "update", severity: "warn" }
  );
  assert.deepEqual(
    fn([{ title: "Campagna SW", typeLabel: "  ", type_label: "Firmware" }], 1),
    { kind: "update", severity: "warn" }
  );

  // True recalls
  assert.deepEqual(
    fn([{ title: "Richiamo freni", type_label: "Richiamo" }], 1),
    { kind: "recall", severity: "alert" }
  );
  assert.deepEqual(
    fn([{ title: "Terugroepactie airbag", typeLabel: "Safety" }], 1),
    { kind: "recall", severity: "alert" }
  );
  // Recall beats update keyword within same item
  assert.deepEqual(
    fn([{ title: "Richiamo aggiornamento centralina" }], 1),
    { kind: "recall", severity: "alert" }
  );

  // Mixed recall + TSB -> campaign alert
  assert.deepEqual(
    fn([
      { title: "Richiamo freni", type_label: "Richiamo" },
      { title: "TSB - SW update", typeLabel: "TSB" },
    ], 2),
    { kind: "campaign", severity: "alert" }
  );

  // Generic non-recall campaigns -> campaign warn
  assert.deepEqual(
    fn([{ title: "Controllo cablaggio", type_label: "Campagna" }], 1),
    { kind: "campaign", severity: "warn" }
  );
  assert.deepEqual(
    fn([
      { title: "TSB - SW update", type_label: "TSB" },
      { title: "Ispezione guarnizioni", type_label: "Campagna" },
    ], 2),
    { kind: "campaign", severity: "warn" }
  );
});

test("Recall vs TSB card DOM: amber update vs coral recall vs mixed/empty upgrades, .badge.is-amber CSS, and .maint-upgrade-type", () => {
  const makeRecallState = (count, upgrades, lang = "it") => makeMaintHass({
    "binary_sensor.lepas_recalls_pending": makeState("binary_sensor.lepas_recalls_pending", "on", {
      count,
      upgrades,
      provider_country: "IT",
    }),
    "sensor.lepas_recalls_count": makeState("sensor.lepas_recalls_count", String(count), {
      upgrades,
      check_status: "ok",
      provider_country: "IT",
    }),
  }, lang);

  // 1. TSB with type_label: null -> amber update chip, is-warn dot, is-amber modal badge, .badge.is-amber in shadow CSS
  const card = createCard({}, makeRecallState(1, [
    { title: "TSB - Aggiornamenti CIR, DMC e FCM T1G PHEV", type_label: null },
  ]));
  const root = card.shadowRoot;
  const styleText = root.querySelector("style").textContent;
  assert.ok(styleText.includes(".badge.is-amber"), "Shadow style must include .badge.is-amber rule");
  assert.ok(styleText.includes(".badge.is-coral"), "Shadow style must include .badge.is-coral rule");

  const getChip = () => root.querySelector('[data-bind="warnsRow"] button.warn-chip[data-action-id="open_maintenance"]');
  const dot = root.querySelector('[data-bind="maintBtnDot"]');
  const badge = root.querySelector('[data-bind="maintRecallBadge"]');

  assert.equal(getChip().textContent, "1 aggiornamento officina");
  assert.equal(getChip().classList.contains("is-amber"), true);
  assert.equal(dot.classList.contains("hidden"), false);
  assert.equal(dot.classList.contains("is-warn"), true);
  assert.equal(dot.classList.contains("is-alert"), false);
  assert.equal(badge.classList.contains("is-amber"), true);
  assert.equal(badge.classList.contains("is-coral"), false);
  assert.equal(badge.textContent, "1 aggiornamento officina");
  assert.equal(root.querySelectorAll(".maint-upgrade-type").length, 0);

  // 2. TSB with type_label: "Aggiornamento" and camelCase typeLabel fallback -> renders .maint-upgrade-type
  card.hass = makeRecallState(1, [{ title: "Campagna SW", type_label: "Aggiornamento" }]);
  assert.equal(getChip().textContent, "1 aggiornamento officina");
  assert.equal(getChip().classList.contains("is-amber"), true);
  assert.equal(dot.classList.contains("is-warn"), true);
  assert.equal(dot.classList.contains("is-alert"), false);
  assert.equal(badge.classList.contains("is-amber"), true);
  assert.equal(badge.textContent, "1 aggiornamento officina");
  const typeTags1 = root.querySelectorAll(".maint-upgrade-type");
  assert.equal(typeTags1.length, 1);
  assert.equal(typeTags1[0].textContent, "Aggiornamento");

  card.hass = makeRecallState(1, [{ title: "Aggiornamento OTA", typeLabel: "TSB" }]);
  const typeTagsCamel = root.querySelectorAll(".maint-upgrade-type");
  assert.equal(typeTagsCamel.length, 1);
  assert.equal(typeTagsCamel[0].textContent, "TSB");
  assert.equal(badge.classList.contains("is-amber"), true);

  // 3. Multiple TSBs -> plural amber update text
  card.hass = makeRecallState(2, [
    { title: "TSB - Modulo CIR", type_label: "Aggiornamento" },
    { title: "TSB - Modulo DMC", type_label: "TSB" },
  ]);
  assert.equal(getChip().textContent, "2 aggiornamenti officina");
  assert.equal(getChip().classList.contains("is-amber"), true);
  assert.equal(dot.classList.contains("is-warn"), true);
  assert.equal(dot.classList.contains("is-alert"), false);
  assert.equal(badge.classList.contains("is-amber"), true);
  assert.equal(badge.textContent, "2 aggiornamenti officina");

  // 4. Partial/truncated TSB payload (count=2, upgrades.length=1) -> fail-safe alert/coral
  card.hass = makeRecallState(2, [{ title: "TSB - Modulo CIR", type_label: "TSB" }]);
  assert.equal(getChip().textContent, "2 interventi officina");
  assert.equal(getChip().classList.contains("is-amber"), false);
  assert.equal(dot.classList.contains("is-alert"), true);
  assert.equal(dot.classList.contains("is-warn"), false);
  assert.equal(badge.classList.contains("is-coral"), true);
  assert.equal(badge.textContent, "2 interventi officina");

  // 5. True safety recall -> coral chip, is-alert dot, is-coral badge
  card.hass = makeRecallState(1, [{ title: "Richiamo freni", type_label: "Richiamo" }]);
  assert.equal(getChip().textContent, "1 richiamo officina");
  assert.equal(getChip().classList.contains("is-amber"), false);
  assert.equal(dot.classList.contains("is-alert"), true);
  assert.equal(dot.classList.contains("is-warn"), false);
  assert.equal(badge.classList.contains("is-coral"), true);
  assert.equal(badge.classList.contains("is-amber"), false);
  assert.equal(badge.textContent, "1 richiamo officina");
  assert.equal(root.querySelector(".maint-upgrade-type").textContent, "Richiamo");

  // 6. Mixed (1 recall + 1 TSB) -> "2 interventi officina" with alert/coral
  card.hass = makeRecallState(2, [
    { title: "Richiamo freni", type_label: "Richiamo" },
    { title: "TSB - Aggiornamento BMS", type_label: "Aggiornamento" },
  ]);
  assert.equal(getChip().textContent, "2 interventi officina");
  assert.equal(getChip().classList.contains("is-amber"), false);
  assert.equal(dot.classList.contains("is-alert"), true);
  assert.equal(dot.classList.contains("is-warn"), false);
  assert.equal(badge.classList.contains("is-coral"), true);
  assert.equal(badge.textContent, "2 interventi officina");

  // 7. Empty upgrades with count=1 -> "1 intervento officina" with alert/coral
  card.hass = makeRecallState(1, []);
  assert.equal(getChip().textContent, "1 intervento officina");
  assert.equal(getChip().classList.contains("is-amber"), false);
  assert.equal(dot.classList.contains("is-alert"), true);
  assert.equal(dot.classList.contains("is-warn"), false);
  assert.equal(badge.classList.contains("is-coral"), true);
  assert.equal(badge.textContent, "1 intervento officina");

  card.disconnectedCallback();
});

test("Maintenance i18n (IT/EN/NL {n}/{country} placeholders, portal note) and car_in_use modal access (AB-LEP-016)", () => {
  const h = LepasCard._helpers;
  assert.equal(h.getTexts("it").maintRecallOkBadge, "Nessun richiamo");
  assert.equal(h.getTexts("en").maintRecallOkBadge, "No recalls");
  assert.equal(h.getTexts("nl").maintRecallOkBadge, "Geen terugroepacties");

  for (const lang of ["it", "en", "nl"]) {
    const t = h.getTexts(lang);
    assert.ok(t.maintWarnUpdateOne && !t.maintWarnUpdateOne.includes("{n}"));
    assert.ok(t.maintWarnUpdateMany && t.maintWarnUpdateMany.includes("{n}"));
    assert.ok(t.maintWarnCampaignOne && !t.maintWarnCampaignOne.includes("{n}"));
    assert.ok(t.maintWarnCampaignMany && t.maintWarnCampaignMany.includes("{n}"));
    assert.ok(t.maintProviderNoteIt && t.maintProviderNoteIt.includes("VIN"));
    assert.ok(t.maintProviderNoteGeneric && t.maintProviderNoteGeneric.includes("{country}") && t.maintProviderNoteGeneric.includes("VIN"));
  }

  // IT portal note (IT)
  const cardIt = createCard({}, makeMaintHass({
    "binary_sensor.lepas_high_voltage_active": makeState("binary_sensor.lepas_high_voltage_active", "on", { car_in_use: true }),
    "binary_sensor.lepas_recalls_pending": makeState("binary_sensor.lepas_recalls_pending", "on", {
      count: 1,
      upgrades: [{ title: "TSB - Aggiornamenti CIR", type_label: "Aggiornamento" }],
      provider_country: "IT",
    }),
    "sensor.lepas_recalls_count": makeState("sensor.lepas_recalls_count", "1", {
      upgrades: [{ title: "TSB - Aggiornamenti CIR", type_label: "Aggiornamento" }],
      provider_country: "IT",
      check_status: "ok",
    }),
  }, "it"));
  const rootIt = cardIt.shadowRoot;
  assert.equal(rootIt.querySelector('[data-bind="maintProviderNote"]').textContent, h.getTexts("it").maintProviderNoteIt);
  // AB-LEP-016: opening modal via maintBtn works while car_in_use = true
  const maintBtnIt = rootIt.querySelector('[data-bind="maintBtn"]');
  assert.equal(maintBtnIt.disabled, false);
  maintBtnIt.click();
  assert.equal(rootIt.querySelector('[data-bind="maintDialog"]').open, true);
  cardIt.disconnectedCallback();

  // EN singular + plural {n} + generic {country} + car_in_use chip click
  const cardEn = createCard({}, makeMaintHass({
    "binary_sensor.lepas_high_voltage_active": makeState("binary_sensor.lepas_high_voltage_active", "on", { car_in_use: true }),
    "binary_sensor.lepas_recalls_pending": makeState("binary_sensor.lepas_recalls_pending", "on", {
      count: 1,
      upgrades: [{ title: "TSB - BMS firmware", type_label: "Update" }],
      provider_country: "DE",
    }),
    "sensor.lepas_recalls_count": makeState("sensor.lepas_recalls_count", "1", {
      upgrades: [{ title: "TSB - BMS firmware", type_label: "Update" }],
      provider_country: "DE",
      check_status: "ok",
    }),
  }, "en"));
  const rootEn = cardEn.shadowRoot;
  assert.equal(rootEn.querySelector('[data-bind="warnsRow"] button.warn-chip[data-action-id="open_maintenance"]').textContent, "1 workshop update");
  assert.equal(
    rootEn.querySelector('[data-bind="maintProviderNote"]').textContent,
    "Official (DE) data already shown in full here: the external portal does not accept a VIN in the URL."
  );

  cardEn.hass = makeMaintHass({
    "binary_sensor.lepas_high_voltage_active": makeState("binary_sensor.lepas_high_voltage_active", "on", { car_in_use: true }),
    "binary_sensor.lepas_recalls_pending": makeState("binary_sensor.lepas_recalls_pending", "on", {
      count: 2,
      upgrades: [
        { title: "TSB - BMS firmware", type_label: "Update" },
        { title: "TSB - VCU firmware", type_label: "Update" },
      ],
      provider_country: "DE",
    }),
    "sensor.lepas_recalls_count": makeState("sensor.lepas_recalls_count", "2", {
      upgrades: [
        { title: "TSB - BMS firmware", type_label: "Update" },
        { title: "TSB - VCU firmware", type_label: "Update" },
      ],
      provider_country: "DE",
      check_status: "ok",
    }),
  }, "en");
  const enChip = rootEn.querySelector('[data-bind="warnsRow"] button.warn-chip[data-action-id="open_maintenance"]');
  assert.equal(enChip.textContent, "2 workshop updates");
  assert.equal(enChip.classList.contains("is-amber"), true);
  assert.equal(rootEn.querySelector('[data-bind="maintRecallBadge"]').textContent, "2 workshop updates");
  assert.equal(rootEn.querySelector('[data-bind="maintRecallBadge"]').classList.contains("is-amber"), true);
  assert.equal(enChip.disabled, false);
  enChip.click();
  assert.equal(rootEn.querySelector('[data-bind="maintDialog"]').open, true);
  cardEn.disconnectedCallback();

  // NL singular + plural campaign {n} + {country} + IT portal note
  const cardNl = createCard({}, makeMaintHass({
    "binary_sensor.lepas_high_voltage_active": makeState("binary_sensor.lepas_high_voltage_active", "on", { car_in_use: true }),
    "binary_sensor.lepas_recalls_pending": makeState("binary_sensor.lepas_recalls_pending", "on", {
      count: 1,
      upgrades: [{ title: "TSB - Software update", type_label: "Update" }],
      provider_country: "IT",
    }),
    "sensor.lepas_recalls_count": makeState("sensor.lepas_recalls_count", "1", {
      upgrades: [{ title: "TSB - Software update", type_label: "Update" }],
      provider_country: "IT",
      check_status: "ok",
    }),
  }, "nl"));
  const rootNl = cardNl.shadowRoot;
  assert.equal(rootNl.querySelector('[data-bind="warnsRow"] button.warn-chip[data-action-id="open_maintenance"]').textContent, "1 werkplaatsupdate");
  assert.equal(rootNl.querySelector('[data-bind="maintProviderNote"]').textContent, h.getTexts("nl").maintProviderNoteIt);

  cardNl.hass = makeMaintHass({
    "binary_sensor.lepas_high_voltage_active": makeState("binary_sensor.lepas_high_voltage_active", "on", { car_in_use: true }),
    "binary_sensor.lepas_recalls_pending": makeState("binary_sensor.lepas_recalls_pending", "on", {
      count: 2,
      upgrades: [
        { title: "Terugroepactie remmen", type_label: "Terugroepactie" },
        { title: "TSB - Software update", type_label: "Update" },
      ],
      provider_country: "NL",
    }),
    "sensor.lepas_recalls_count": makeState("sensor.lepas_recalls_count", "2", {
      upgrades: [
        { title: "Terugroepactie remmen", type_label: "Terugroepactie" },
        { title: "TSB - Software update", type_label: "Update" },
      ],
      provider_country: "NL",
      check_status: "ok",
    }),
  }, "nl");
  const nlChip = rootNl.querySelector('[data-bind="warnsRow"] button.warn-chip[data-action-id="open_maintenance"]');
  assert.equal(nlChip.textContent, "2 werkplaatsacties");
  assert.equal(nlChip.classList.contains("is-amber"), false);
  assert.equal(rootNl.querySelector('[data-bind="maintRecallBadge"]').textContent, "2 werkplaatsacties");
  assert.equal(rootNl.querySelector('[data-bind="maintRecallBadge"]').classList.contains("is-coral"), true);
  assert.equal(
    rootNl.querySelector('[data-bind="maintProviderNote"]').textContent,
    "Officiële (NL) gegevens worden hier al volledig getoond: het externe portaal accepteert geen VIN in de URL."
  );
  rootNl.querySelector('[data-bind="maintBtn"]').click();
  assert.equal(rootNl.querySelector('[data-bind="maintDialog"]').open, true);
  cardNl.disconnectedCallback();
});



