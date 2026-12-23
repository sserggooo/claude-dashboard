// The folder my/: what one person changes for themselves (CUSTOMIZE.md). The example works as it is, a mistake is told and takes nothing away.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { installPage } from './fixtures/dom.mjs';

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const { document } = installPage(read('public/index.html'), {});
const { applyMine, drawMine } = await import('../public/my.js');
const { setWords, t: word } = await import('../public/i18n.js');
const example = (await import('../my/page.example.js')).default;
const tabs = () => document.querySelectorAll('[role="tab"]').map((b) => b.dataset.tab);
const acc = (label, pct, expired = false) => ({ label, usage: { limits: [{ kind: 'session', pct, expired }] } });

test('the example: its words and its block; an account without numbers is left out', () => {
  assert.equal(applyMine(example), null);
  assert.equal(word('app.title'), 'My desk');
  const show = (accounts) => { drawMine('overview', { accounts }, Date.now()); return document.getElementById('my-room').textContent; };
  assert.match(show([acc('Max', 80), acc('Pro', 30), acc('Old', 1, true), { label: 'New', usage: null }]), /Most room left.*Pro.*70%/);
  assert.match(show([]), /No numbers yet/);
  assert.equal(document.getElementById('my-room').parentNode.className, 'ov-side');
  setWords({});
});

test('nothing to change is fine', () => { for (const x of [null, undefined, {}, { blocks: [] }]) assert.equal(applyMine(x), null); });

test('mistakes are named', () => {
  const cases = [
    [{ words: { 'app.titel': 'x' } }, /"app\.titel"/], [{ hide: ['nothing'] }, /"nothing"/], [{ hide: ['../x'] }, /hide/], [{ tabs: ['overview', 'gone'] }, /"gone"/], [{ tabs: [] }, /at least one/],
    [{ blocks: [{ id: 'a' }] }, /draw/], [{ blocks: [{ id: 'A b', draw() {} }] }, /id/], [{ blocks: [{ id: 'a', tab: 'gone', draw() {} }] }, /"gone"/], [{ blocks: 5 }, /./],
  ];
  const before = tabs();
  for (const [mine, why] of cases) assert.match(applyMine(mine) || '', why, JSON.stringify(mine));
  assert.deepEqual(tabs(), before, 'the tabs are still there');
});

test('a block with a mistake says so in its place, the next one is drawn', () => {
  assert.equal(applyMine({ blocks: [{ id: 'bad', draw() { throw new Error('oops'); } }, { id: 'good', title: 'Fine', draw: ({ el }) => el('p', { text: '<b>text</b>' }) }] }), null);
  drawMine('overview', { accounts: [] }, 0);
  assert.match(document.getElementById('my-bad').textContent, /my\/page\.js, "bad": oops/);
  assert.match(document.getElementById('my-good').textContent, /Fine<b>text<\/b>/, 'text stays text');
});

test('tabs in another order, a new one with a block, parts taken out', () => {
  assert.equal(applyMine({
    tabs: ['limits', 'overview', { id: 'notes', name: 'Notes' }], hide: ['projects', 'tokens'],
    blocks: [{ id: 'list', tab: 'notes', draw: ({ el }) => [el('p', { text: 'one' }), el('p', { text: 'two' })] }],
  }), null);
  assert.deepEqual(tabs(), ['limits', 'overview', 'notes']);
  assert.deepEqual(['ov-projects', 'ov-tokens', 'ov-limits'].map((id) => !!document.getElementById(id)), [false, false, true]);
  drawMine('overview', { accounts: [] }, 0);
  assert.equal(document.getElementById('my-list').textContent, '', 'only the open tab is drawn');
  drawMine('notes', { accounts: [] }, 0);
  assert.equal(document.getElementById('panel-notes').textContent, 'onetwo');
  assert.equal(document.getElementById('panel-notes').hidden, true, 'until it is opened');
});

test('the example of a look uses names that exist', () => {
  const known = new Set([...read('public/colors.css').matchAll(/(--[\w-]+):/g)].map((m) => m[1]));
  const used = [...read('my/style.example.css').matchAll(/(--[\w-]+):/g)].map((m) => m[1]);
  assert.ok(used.length > 5);
  assert.deepEqual(used.filter((n) => !known.has(n)), []);
  // every colour of the page has its place in colors.css
  assert.doesNotMatch(read('public/style.css'), /^:root/m);
});
