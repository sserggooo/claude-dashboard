// DOM helpers shared by every module. All data goes into the DOM through textContent: no innerHTML with server data.

export const $ = (id) => document.getElementById(id);

export function el(tag, attrs, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k === 'style') for (const [sk, sv] of Object.entries(v)) { if (sk.startsWith('--')) n.style.setProperty(sk, sv); else n.style[sk] = sv; }
    else if (k.startsWith('on')) n[k] = v; // a property, not addEventListener: morph() can hand it to the live node
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) n.append(k);
  return n;
}
// Drawings need their own namespace; morph() treats them like everything else.
export function svg(tag, attrs, ...kids) {
  const n = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs || {})) if (v !== null && v !== undefined && v !== false) n.setAttribute(k, v);
  for (const k of kids.flat()) if (k) n.append(k);
  return n;
}
export const button = (text, onclick, cls, attrs) => el('button', { type: 'button', class: cls, text, onclick, ...attrs });

// ---------- morph: update the live DOM in place instead of replacing it ----------
// Replacing everything every 3 s made the page blink, replayed animations, dropped hover and scroll positions.
// morph() keeps every node that is still there (matched by id / data-key, else by position and tag) and only
// changes what differs. Kept as is: <details> open state (the user's), nodes marked data-busy, the class "flash".
const KEEP_CLASSES = ['flash'];
const HANDLERS = ['onclick', 'ontoggle', 'onchange', 'onpointermove', 'onpointerleave', 'onblur', 'onkeydown', 'oninput'];
const keyOf = (n) => (n.nodeType === 1 ? n.id || n.dataset.key || null : null);
function patch(o, n) {
  if (o.nodeType !== 1) { if (o.nodeValue !== n.nodeValue) o.nodeValue = n.nodeValue; return; }
  if (o.dataset.busy) return;
  for (const a of [...o.attributes]) if (!n.hasAttribute(a.name) && a.name !== 'open') o.removeAttribute(a.name);
  for (const a of n.attributes) {
    if (a.name === 'open') continue;
    let v = a.value;
    if (a.name === 'class') v = [v, ...KEEP_CLASSES.filter((c) => o.classList.contains(c))].join(' ').trim();
    if (o.getAttribute(a.name) === v) continue;
    if (a.name === 'style') o.style.cssText = v; // the CSP blocks setAttribute('style'), CSSOM is allowed
    else o.setAttribute(a.name, v);
  }
  for (const h of HANDLERS) if (o[h] !== n[h]) o[h] = n[h];
  morph(o, [...n.childNodes]);
}
export function morph(parent, kids) {
  const next = kids.flat(Infinity).filter((k) => k !== null && k !== undefined && k !== false)
    .map((k) => (typeof k === 'string' ? document.createTextNode(k) : k));
  const byKey = new Map();
  for (const o of parent.childNodes) { const k = keyOf(o); if (k) byKey.set(k, o); }
  // nodes that are gone leave first, so the ones that stay are not moved (moving a node drops focus and hover)
  const keep = new Set(next.map(keyOf).filter(Boolean));
  for (const [k, o] of byKey) if (!keep.has(k)) { o.remove(); byKey.delete(k); }
  next.forEach((n, i) => {
    const here = parent.childNodes[i] || null;
    const k = keyOf(n);
    let o = k ? byKey.get(k) : null;
    if (k) byKey.delete(k);
    else if (here && !keyOf(here) && here.nodeType === n.nodeType && here.nodeName === n.nodeName) o = here;
    if (!o) { parent.insertBefore(n, here); return; }
    if (o !== here) {
      const focused = o.contains(document.activeElement) ? document.activeElement : null;
      parent.insertBefore(o, here);
      if (focused) focused.focus({ preventScroll: true });
    }
    patch(o, n);
  });
  while (parent.childNodes.length > next.length) parent.lastChild.remove();
}

// ---------- persistent UI state ----------
const area = (s) => ({
  get: (k, d) => { try { return JSON.parse(s.getItem(k)) ?? d; } catch { return d; } },
  set: (k, v) => { try { s.setItem(k, JSON.stringify(v)); } catch { /* full or blocked: the page works without it */ } },
});
export const store = area(localStorage);
export const session = area(sessionStorage); // survives a reload, not a new window

export async function postSettings(patchBody) {
  const r = await fetch('/api/settings', {
    method: 'POST', cache: 'no-store', headers: { 'X-Dash': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(patchBody),
  });
  const j = await r.json().catch(() => null);
  if (!r.ok || !j || !j.ok) throw new Error(j?.error || String(r.status));
  return j.settings;
}
