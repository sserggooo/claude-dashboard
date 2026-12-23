// Brings my/page.js into the page: what one person changed for themselves. CUSTOMIZE.md explains it, my/page.example.js shows it.
//   export default {
//     words:  { 'app.title': 'My desk' },                          other words, keys of i18n.js
//     tabs:   ['limits', 'overview', { id: 'notes', name: 'Notes' }],  which tabs, in this order; an object makes a new one
//     hide:   ['projects'],                                        parts of Overview: tokens, limits, sessions, projects
//     blocks: [{ id: 'hello', tab: 'overview', title: 'Hello', draw: ({ state, el }) => el('p', { text: '...' }) }],
//   };
import { $, el, svg, button, morph } from './dom.js';
import { t, ago, at, num, setWords, span } from './i18n.js';

const ID = /^[a-z][a-z0-9-]*$/;
let blocks = [];

function tabOf(want) {
  const id = typeof want === 'string' ? want : want?.id;
  const known = document.querySelector(`[role="tab"][data-tab="${ID.test(id || '') ? id : 'none'}"]`);
  if (known) return known;
  if (typeof want === 'string' || !ID.test(id || '')) throw new Error(`tabs: there is no tab "${id}"`);
  $('error').parentNode.append(el('section', { id: `panel-${id}`, 'data-panel': id, role: 'tabpanel', 'aria-labelledby': `tab-${id}`, hidden: true }));
  return el('button', { type: 'button', role: 'tab', id: `tab-${id}`, 'aria-controls': `panel-${id}`, 'data-tab': id },
    svg('svg', { class: 'tab-ico', viewBox: '0 0 24 24', 'aria-hidden': 'true' }, svg('path', { d: want.icon || 'M5 5h14v14H5z' })),
    el('span', { class: 'tab-label', text: want.name || id }));
}
// Before the first draw. Returns null, or what is wrong: everything up to the mistake then stays in effect.
export function applyMine(mine) {
  if (!mine) return null;
  try {
    if (mine.words) setWords(mine.words);
    if (mine.tabs) {
      const wanted = mine.tabs.map(tabOf);
      if (!wanted.length) throw new Error('tabs: at least one is needed');
      for (const b of document.querySelectorAll('[role="tab"]')) if (!wanted.includes(b)) b.remove();
      document.querySelector('.tabs').append(...wanted); // moves the ones that are there
    }
    for (const id of mine.hide || []) {
      const part = ID.test(id) ? $(`ov-${id}`) : null;
      if (!part) throw new Error(`hide: there is no part "${id}"`);
      part.remove();
    }
    for (const b of mine.blocks || []) {
      if (!ID.test(b?.id || '') || typeof b.draw !== 'function') throw new Error(`blocks: "${b?.id}" needs an id and draw()`);
      const tab = b.tab || 'overview', place = tab === 'overview' ? document.querySelector('.ov-side') : ID.test(tab) ? $(`panel-${tab}`) : null;
      if (!place) throw new Error(`blocks: "${b.id}" wants the tab "${tab}", which does not exist`);
      place.append(el('div', { id: `my-${b.id}`, class: 'ov-block my-block' }));
      blocks.push({ ...b, tab });
    }
    return null;
  } catch (e) { return e.message; }
}
// The blocks of the open tab, with every answer of the server. A mistake in one block is shown in its place, the rest goes on.
export function drawMine(tab, state, now) {
  for (const b of blocks) {
    if (b.tab !== tab) continue;
    let body;
    try { body = [b.draw({ state, now, el, svg, button, t, ago, at, num, span })]; } catch (e) { body = [el('p', { class: 'error', text: `my/page.js, "${b.id}": ${e.message}` })]; }
    morph($(`my-${b.id}`), [b.title ? el('div', { class: 'sec-head', 'data-key': 'head' }, el('h2', { text: b.title })) : null, el('div', { class: 'card', 'data-key': 'card' }, body.flat())]);
  }
}
