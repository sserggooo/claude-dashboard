// An example of my/page.js. Copy this file to my/page.js, save, and the open page reloads itself. Everything here is optional.
// The whole story is in CUSTOMIZE.md. A mistake never breaks the dashboard: the page says what is wrong and shows the rest.
export default {
  // Other words. The keys are those of public/i18n.js.
  words: { 'app.title': 'My desk' },

  // Which tabs, in this order. A tab that is not named disappears; an object makes a new, empty one for your blocks.
  // tabs: ['overview', 'limits', 'sessions', { id: 'mine', name: 'Mine' }],

  // Parts of Overview you do not need: tokens, limits, sessions, projects.
  // hide: ['projects'],

  // Blocks of your own. draw() is called with every new answer of the server (every 3 seconds) and returns what to show.
  //   state   everything the page knows: accounts, projects, sessions, events (docs/api.md, GET /api/state)
  //   el      el('p', { class: 'small muted', text: 'Hello' }, ...children) makes an element; button(text, onclick) a button
  blocks: [
    {
      id: 'room',
      tab: 'overview',
      title: 'Most room left',
      draw({ state, el }) {
        const free = state.accounts
          .map((a) => ({ name: a.label, used: a.usage?.limits.find((l) => l.kind === 'session' && !l.expired)?.pct }))
          .filter((a) => typeof a.used === 'number')
          .sort((a, b) => a.used - b.used);
        if (!free.length) return el('p', { class: 'empty', text: 'No numbers yet.' });
        return el('div', {}, el('b', { text: free[0].name }), ` · ${Math.round(100 - free[0].used)}% of the 5-hour window is free`);
      },
    },
  ],
};
