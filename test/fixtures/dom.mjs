// Just enough of a browser to load the real page modules in Node: elements, attributes, events, storage. No layout.
class Style {
  setProperty(k, v) { this[k] = v; }
}
class Node {
  constructor(type, name) { this.nodeType = type; this.nodeName = name; this.childNodes = []; this.parentNode = null; }
  get firstChild() { return this.childNodes[0] || null; }
  get lastChild() { return this.childNodes.at(-1) || null; }
  get textContent() { return this.nodeType === 3 ? this.nodeValue : this.childNodes.map((n) => n.textContent).join(''); }
  set textContent(v) { this.replaceChildren(...(String(v) ? [String(v)] : [])); }
  get isConnected() { return this === globalThis.document?.body || !!this.parentNode?.isConnected; }
  contains(n) { for (let x = n; x; x = x.parentNode) if (x === this) return true; return false; }
  insertBefore(n, ref) {
    if (typeof n === 'string') n = text(n);
    n.remove();
    const i = ref ? this.childNodes.indexOf(ref) : -1;
    if (i < 0) this.childNodes.push(n); else this.childNodes.splice(i, 0, n);
    n.parentNode = this;
    return n;
  }
  append(...kids) { for (const k of kids) this.insertBefore(k, null); }
  replaceChildren(...kids) { for (const c of [...this.childNodes]) c.remove(); this.append(...kids); }
  remove() {
    if (!this.parentNode) return;
    this.parentNode.childNodes.splice(this.parentNode.childNodes.indexOf(this), 1);
    this.parentNode = null;
  }
}
const text = (v) => Object.assign(new Node(3, '#text'), { nodeValue: String(v) });
const kebab = (s) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
class Element extends Node {
  constructor(tag) {
    super(1, tag.toUpperCase());
    this.attrs = new Map();
    this.style = new Style();
    this.listeners = {};
    Object.assign(this, { offsetWidth: 100, offsetHeight: 20, offsetTop: 0, clientWidth: 900, scrollTop: 0, scrollHeight: 0, clientHeight: 0, onclick: null, ontoggle: null, onchange: null });
    this.dataset = new Proxy({}, {
      get: (_, k) => this.attrs.get(`data-${kebab(String(k))}`),
      set: (_, k, v) => { this.attrs.set(`data-${kebab(k)}`, String(v)); return true; },
      deleteProperty: (_, k) => { this.attrs.delete(`data-${kebab(k)}`); return true; },
    });
    const names = () => (this.className || '').split(/\s+/).filter(Boolean);
    this.classList = {
      contains: (c) => names().includes(c),
      add: (c) => { if (!names().includes(c)) this.className = [...names(), c].join(' '); },
      remove: (c) => { this.className = names().filter((x) => x !== c).join(' '); },
      toggle: (c, on = !names().includes(c)) => { if (on) this.classList.add(c); else this.classList.remove(c); },
    };
  }
  get attributes() { return [...this.attrs].map(([name, value]) => ({ name, value })); }
  hasAttribute(k) { return this.attrs.has(k); }
  getAttribute(k) { return this.attrs.get(k) ?? null; }
  setAttribute(k, v) { this.attrs.set(k, String(v)); }
  removeAttribute(k) { this.attrs.delete(k); }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  click() { // bubbles, like a real one
    const e = { type: 'click', target: this, currentTarget: null, preventDefault() {} };
    for (let n = this; n; n = n.parentNode) { e.currentTarget = n; n.onclick?.(e); for (const f of n.listeners?.click || []) f(e); }
  }
  focus() { globalThis.document.activeElement = this; }
  scrollIntoView() {} scrollTo() {} showModal() { this.open = true; } close() { this.open = false; }
  getBoundingClientRect() { return { left: 0, right: 0, top: 0, bottom: 0, width: 0 }; }
  matches(sel) { return sel.split(',').some((s) => matchOne(this, s.trim())); }
  closest(sel) { for (let n = this; n?.matches; n = n.parentNode) if (n.matches(sel)) return n; return null; }
  querySelectorAll(sel) {
    const out = [];
    const walk = (n) => { for (const c of n.childNodes) if (c.nodeType === 1) { if (c.matches(sel)) out.push(c); walk(c); } };
    walk(this);
    return out;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
}
for (const [prop, attr] of [['id', 'id'], ['className', 'class'], ['title', 'title'], ['value', 'value']]) {
  Object.defineProperty(Element.prototype, prop, { get() { return this.attrs.get(attr) ?? ''; }, set(v) { this.attrs.set(attr, String(v)); } });
}
Object.defineProperty(Element.prototype, 'hidden', { get() { return this.attrs.has('hidden'); }, set(v) { if (v) this.attrs.set('hidden', ''); else this.attrs.delete('hidden'); } });

// one selector: "tag.class[attr="x"]", with parts separated by spaces
function matchOne(node, sel) {
  const parts = sel.split(/\s+/);
  const simple = (n, s) => [...s.matchAll(/^[\w-]+|#[\w-]+|\.[\w-]+|\[[^\]]+\]/g)].every(([t]) => {
    if (t[0] === '#') return n.id === t.slice(1);
    if (t[0] === '.') return n.classList.contains(t.slice(1));
    if (t[0] === '[') { const [, k, v] = /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(t); return n.hasAttribute(k) && (v === undefined || n.getAttribute(k) === v); }
    return n.nodeName === t.toUpperCase();
  });
  if (!simple(node, parts.pop())) return false;
  for (let n = node.parentNode; parts.length; n = n.parentNode) {
    if (!n?.matches) return false;
    if (simple(n, parts.at(-1))) parts.pop();
  }
  return true;
}
// Reads public/index.html: tags, attributes, text. Enough for our own file.
function parse(html, root) {
  const VOID = new Set(['meta', 'link', 'img', 'input', 'br']);
  let at = root;
  for (const [, comment, close, tag, attrs, closed, txt] of html.matchAll(/(<!--[^]*?-->|<!DOCTYPE[^>]*>)|<\/([\w-]+)>|<([\w-]+)((?:\s+[\w-]+(?:="[^"]*")?)*)\s*(\/?)>|([^<]+)/gi)) {
    if (comment) continue;
    if (close) { at = at.parentNode; continue; }
    if (txt !== undefined) { if (txt.trim()) at.append(txt); continue; }
    const n = new Element(tag);
    for (const [, k, v] of attrs.matchAll(/([\w-]+)(?:="([^"]*)")?/g)) n.setAttribute(k, v ?? '');
    at.append(n);
    if (!VOID.has(tag.toLowerCase()) && !closed) at = n;
  }
}
const storage = (init = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
};

// Installs the globals the page needs. api: { path: () => answer }. saved: the content of localStorage.
export function installPage(html, api, saved = {}) {
  const top = new Element('html');
  parse(html.replace(/^[^]*?<html[^>]*>/, '').replace(/<\/html>\s*$/, ''), top);
  const listeners = {};
  const document = {
    documentElement: top, body: top.querySelector('body'), activeElement: null, hidden: false, title: '', listeners,
    getElementById: (id) => top.querySelector(`#${id}`), querySelector: (s) => top.querySelector(s), querySelectorAll: (s) => top.querySelectorAll(s),
    createElement: (t) => new Element(t), createElementNS: (_, t) => new Element(t), createTextNode: text, addEventListener: (type, fn) => (listeners[type] ||= []).push(fn),
  };
  document.activeElement = document.body;
  // a click on the page also reaches the listeners of the document
  const click = Element.prototype.click;
  Element.prototype.click = function () { click.call(this); for (const f of listeners.click || []) f({ type: 'click', target: this, preventDefault() {} }); };
  const calls = [], windowListeners = {};
  const win = {
    document, localStorage: storage(saved), sessionStorage: storage(), innerWidth: 1300, addEventListener: (type, fn) => (windowListeners[type] ||= []).push(fn), scrollTo() {},
    location: { hash: '', pathname: '/', reload() { calls.push('reload'); } }, history: { replaceState() {} },
    ResizeObserver: class { observe() {} },
    // timers of the page (polling) would keep the test alive
    setInterval: () => 0,
    fetch: async (url, o = {}) => {
      calls.push(`${o.method || 'GET'} ${url}`);
      const f = api[url.split('?')[0]];
      const body = f ? f(o) : null;
      return { ok: !!body, status: body ? 200 : 500, json: async () => structuredClone(body) };
    },
  };
  for (const [k, v] of Object.entries(win)) Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  globalThis.window = globalThis;
  Object.defineProperty(globalThis, 'navigator', { value: { language: 'en-US' }, configurable: true });
  return { document, calls, windowListeners };
}
