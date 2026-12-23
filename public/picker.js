// "Choose projects" dialog: search, checkboxes, rename, back to automatic. Loaded only when it is opened.
// It is not a polled panel: rows are built once per opening, so typing and focus are never touched by a refresh.
import { $, el, button, postSettings } from './dom.js';
import { t, ago } from './i18n.js';

let onSaved = () => {};
let rows = [];        // { p, box, name: string|null (typed name), row, title }
let opener = null;

const dlg = () => $('picker');
export const pickerOpen = () => dlg().open;

function counter() {
  $('picker-count').textContent = t('pick.count', { n: rows.filter((r) => r.box.checked).length });
}
function applyFilter() {
  const q = $('picker-search').value.trim().toLowerCase();
  let main = 0, more = 0;
  for (const r of rows) {
    const hit = !q || `${r.title.textContent} ${r.p.defaultName} ${r.p.root}`.toLowerCase().includes(q);
    r.row.hidden = !hit;
    if (hit) { if (r.p.kind === 'project') main++; else more++; }
  }
  const group = $('picker-more');
  if (group) { group.hidden = !more; if (q && more && !main) group.open = true; }
  $('picker-none').hidden = main + more > 0 || !rows.length; // no projects at all has its own text
}
function startRename(r) {
  if (r.row.querySelector('.pick-edit')) return;
  const input = el('input', { type: 'text', class: 'pick-edit', maxlength: '60', placeholder: r.p.defaultName, 'aria-label': t('pick.renameLabel', { name: r.p.defaultName }) });
  input.value = r.title.textContent;
  r.title.hidden = true;
  r.title.after(input);
  input.focus();
  input.select();
  let done = false;
  const finish = (keep) => {
    if (done) return;
    done = true;
    if (keep) {
      const v = input.value.trim();
      r.name = v && v !== r.p.defaultName ? v : null;
      r.title.textContent = r.name || r.p.defaultName;
    }
    input.remove();
    r.title.hidden = false;
  };
  input.onblur = () => finish(true);
  input.onkeydown = (e) => {
    if (e.key === 'Enter') { e.preventDefault(); finish(true); r.edit.focus(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); r.edit.focus(); }
  };
}
function rowOf(p, i, now) {
  const id = `pick-${i}`;
  const box = el('input', { type: 'checkbox', id, onchange: counter });
  box.checked = !!p.shown;
  const title = el('label', { for: id, class: 'pick-name', text: p.name });
  const r = { p, box, title, name: p.name !== p.defaultName ? p.name : null };
  r.edit = button('✎', () => startRename(r), 'pick-rename', { title: t('pick.rename'), 'aria-label': t('pick.renameLabel', { name: p.name }) });
  r.row = el('li', { class: 'pick-row' }, box,
    el('div', { class: 'pick-main' },
      el('div', { class: 'pick-line' }, title,
        p.openSessions ? el('span', { class: 'pick-open' }, el('span', { class: 'dot busy still', 'aria-hidden': 'true' }), t('pick.open', { n: p.openSessions })) : null),
      el('label', { for: id, class: 'pick-path', title: p.root, text: p.root })),
    el('span', { class: 'pick-when', text: p.kind === 'missing' ? t('pick.missing') : p.lastActiveAt ? ago(p.lastActiveAt, now) : '—' }),
    r.edit);
  return r;
}
function fill(projects) {
  const now = Date.now();
  rows = projects.map((p, i) => rowOf(p, i, now));
  const main = rows.filter((r) => r.p.kind === 'project');
  const more = rows.filter((r) => r.p.kind !== 'project');
  const body = [el('ul', { class: 'pick-list' }, main.map((r) => r.row))];
  if (!rows.length) body.push(el('p', { class: 'empty', text: t('pick.empty') }));
  if (more.length) {
    const group = el('details', { id: 'picker-more' }, el('summary', { text: t('pick.more', { n: more.length }) }), el('ul', { class: 'pick-list' }, more.map((r) => r.row)));
    if (more.some((r) => r.p.shown)) group.open = true;
    body.push(group);
  }
  body.push(el('p', { class: 'empty', id: 'picker-none', hidden: true, text: t('pick.none') }));
  $('picker-body').replaceChildren(...body);
  counter();
  applyFilter();
}
function setBusy(v) {
  for (const id of ['picker-save', 'picker-reset']) $(id).disabled = v;
}
const showError = (text) => { $('picker-error').textContent = text || ''; $('picker-error').hidden = !text; };

async function save(body) {
  setBusy(true);
  showError('');
  try {
    const settings = await postSettings(body);
    dlg().close();
    onSaved(settings);
  } catch {
    showError(t('pick.saveFailed'));
  } finally {
    setBusy(false);
  }
}
function saveChoice() {
  const names = {};
  for (const r of rows) {
    const was = r.p.name !== r.p.defaultName ? r.p.name : null;
    if (r.name !== was) names[r.p.key] = r.name;
  }
  const body = {};
  if (Object.keys(names).length) body.names = names;
  // only a rename: the automatic list stays automatic
  if (!body.names || rows.some((r) => r.box.checked !== r.p.shown)) body.shown = rows.filter((r) => r.box.checked).map((r) => r.p.key);
  save(body);
}

export async function openPicker() {
  if (pickerOpen()) return;
  opener = document.activeElement;
  rows = [];
  showError('');
  $('picker-search').value = '';
  $('picker-count').textContent = '';
  $('picker-body').replaceChildren(el('p', { class: 'empty', text: t('pick.loading') }));
  setBusy(true);
  dlg().showModal();
  $('picker-search').focus();
  try {
    const r = await fetch('/api/projects', { cache: 'no-store' });
    if (!r.ok) throw new Error(String(r.status));
    fill((await r.json()).projects);
    setBusy(false);
  } catch {
    $('picker-body').replaceChildren(el('p', { class: 'error', text: t('pick.loadFailed') }));
  }
}

export function initPicker(saved) {
  onSaved = saved;
  $('picker-search').addEventListener('input', applyFilter);
  $('picker-save').addEventListener('click', saveChoice);
  $('picker-reset').addEventListener('click', () => save({ resetProjects: true }));
  for (const id of ['picker-cancel', 'picker-close']) $(id).addEventListener('click', () => dlg().close());
  // a click on the backdrop: pressed and released outside (not on the edge of the dialog, not a text selection that ends outside)
  const outside = (e) => { const r = dlg().getBoundingClientRect(); return e.target === dlg() && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom); };
  let pressed = false;
  dlg().addEventListener('mousedown', (e) => { pressed = outside(e); });
  dlg().addEventListener('click', (e) => { if (pressed && outside(e)) dlg().close(); pressed = false; });
  dlg().addEventListener('close', () => { if (opener?.isConnected) opener.focus(); opener = null; });
}
