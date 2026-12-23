// What the parts of the page share: the last answer of the server, the open tab, and the few things every part can start.
// app.js fills it in. A part imports this file and never app.js, so any part can be taken out or replaced on its own.
export const page = {
  data: null,       // the last answer of /api/state
  tab: 'overview',  // the open tab
  setTab() {},      // open another one
  repaint() {},     // draw again what is known
  change() {},      // save settings: page.change({ tray: true }) -> true when it worked
};
