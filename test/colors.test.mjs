// The colours of the page are measured, not judged by eye: readable text, jobs that differ, and two bans of the owner (2026-12-24):
// amounts (tokens, limits) are not green, finished sessions and their messages are not white or grey.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const css = fs.readFileSync(new URL('../public/colors.css', import.meta.url), 'utf8');
const names = (selector) => {
  const at = css.indexOf(`${selector} {`);
  return Object.fromEntries([...css.slice(at, css.indexOf('\n}', at)).matchAll(/--([\w-]+): (#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]]));
};
const light = names(':root');
const THEMES = { light, dark: { ...light, ...names(':root[data-theme="dark"]') } };

const linear = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
const luminance = (hex) => { const [r, g, b] = linear(hex); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
function oklab(hex) {
  const [r, g, b] = linear(hex);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
const distance = (a, b) => 100 * Math.hypot(...oklab(a).map((v, i) => v - oklab(b)[i]));
const chroma = (hex) => Math.hypot(...oklab(hex).slice(1));
const hue = (hex) => { const [, a, b] = oklab(hex); return (Math.atan2(b, a) * 180 / Math.PI + 360) % 360; };
const isGreen = (hex) => chroma(hex) > 0.03 && hue(hex) > 110 && hue(hex) < 200; // teal included
const isGrey = (hex) => chroma(hex) < 0.05;

for (const [theme, c] of Object.entries(THEMES)) {
  test(`colours, ${theme}: text is readable, jobs can be told apart`, () => {
    const atLeast = (min, a, b) => assert.ok(contrast(c[a] || a, c[b]) >= min, `${a} on ${b}: ${contrast(c[a] || a, c[b]).toFixed(2)}, needs ${min}`);
    for (const back of ['page', 'surface', 'tint-done', 'tint-info', 'tint-waiting']) { atLeast(7, 'ink', back); atLeast(4.5, 'ink-2', back); }
    for (const back of ['page', 'surface', 'tint-info']) atLeast(4.5, 'link', back);
    for (const [a, b] of [['#ffffff', 'fill'], ['on-done', 'done'], ['done', 'tint-done'], ['on-warning', 'warning'], ['waiting-ink', 'tint-waiting']]) atLeast(4.5, a, b);
    for (const mark of ['data', 'done', 'series-1', 'good', 'critical']) atLeast(3, mark, 'surface');
    const jobs = ['series-1', 'data', 'done', 'good', 'warning', 'critical'];
    jobs.forEach((a, i) => jobs.slice(i + 1).forEach((b) => assert.ok(distance(c[a], c[b]) >= 12, `${a} and ${b} look alike: ${distance(c[a], c[b]).toFixed(1)}`)));
  });
  test(`colours, ${theme}: the calendar goes one way, in clear steps`, () => {
    const steps = [0, 1, 2, 3, 4].map((n) => oklab(c[`heat-${n}`])[0]);
    for (let n = 1; n < 5; n++) assert.ok((theme === 'dark' ? steps[n] - steps[n - 1] : steps[n - 1] - steps[n]) >= 0.06, `heat-${n - 1} and heat-${n}`);
  });
  test(`colours, ${theme}: no green amounts, no white or grey messages (owner)`, () => {
    for (const k of ['data', 'heat-1', 'heat-2', 'heat-3', 'heat-4']) assert.ok(!isGreen(c[k]), `${k} is green: ${c[k]}`);
    assert.ok(!isGrey(c.done), `done has no colour: ${c.done}`);
  });
}
test('colours: the checks notice the old look', () => {
  for (const old of ['#0b8f7a', '#00a888', '#22b09a', '#9fe6d7']) assert.ok(isGreen(old), old);
  for (const old of ['#ccd1da', '#3b4250', '#ffffff']) assert.ok(isGrey(old), old);
});
