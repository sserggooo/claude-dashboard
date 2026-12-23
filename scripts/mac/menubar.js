// The number in the menu bar of a Mac: the percentage of the fullest 5-hour window. Started by the server when the icon is
// switched on in the page: osascript -l JavaScript menubar.js. It only asks our own server (http://127.0.0.1:<port>/api/tray); it
// knows no sign-in and calls nobody else. Ends by itself when it is switched off or the server is gone.
// Input through the environment (never argv): DASH_PORT, DASH_LOCK (one icon per port), DASH_NODE and DASH_START (open the page).
// The words come from the server.
ObjC.import('Cocoa');
const self = Application.currentApplication();
self.includeStandardAdditions = true;
const env = (name) => ObjC.unwrap($.NSProcessInfo.processInfo.environment.objectForKey(name)) || '';
const quoted = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;
const sh = (line) => { try { return self.doShellScript(line); } catch (e) { return null; } };
const PORT = Number(env('DASH_PORT')), LOCK = env('DASH_LOCK');
// No proxy: this never leaves the computer.
const ask = (path, more = '') => sh(`/usr/bin/curl -s -f -m 3 --noproxy '*' ${more} http://127.0.0.1:${PORT}/${path}`);

// A second icon for the same port ends at once. The pid may belong to another program by now, so its command line counts too.
function alone() {
  const other = parseInt(sh(`/bin/cat ${quoted(LOCK)}`) || '', 10);
  if (other > 0 && (sh(`/bin/ps -ww -o command= -p ${other}`) || '').includes('menubar.js')) return false;
  sh(`/bin/echo ${$.NSProcessInfo.processInfo.processIdentifier} > ${quoted(LOCK)}`);
  return true;
}

let item = null, target = null, drawn = '', missed = 0;
const quit = () => { sh(`/bin/rm -f ${quoted(LOCK)}`); $.NSApplication.sharedApplication.terminate(null); };
function draw(a) {
  const key = JSON.stringify(a);
  if (key === drawn) return;
  drawn = key;
  const text = a.pct === null ? '–' : `${a.pct}%`;
  const colour = { critical: $.NSColor.systemRedColor, warning: $.NSColor.systemOrangeColor }[a.level] || $.NSColor.labelColor;
  const look = $.NSMutableDictionary.alloc.init;
  look.setObjectForKey(colour, $('NSColor')); // NSForegroundColorAttributeName
  look.setObjectForKey($.NSFont.menuBarFontOfSize(0), $('NSFont')); // NSFontAttributeName
  // JavaScript does not see the init methods of this class (tried on macOS 15, 2026-12-23): called by name they work
  item.button.attributedTitle = $.NSAttributedString.alloc.performSelectorWithObjectWithObject('initWithString:attributes:', $(text), look);
  item.button.toolTip = $(a.hint);
  const menu = $.NSMenu.alloc.init;
  const add = (title, action) => {
    const line = $.NSMenuItem.alloc.initWithTitleActionKeyEquivalent($(title), action, $(''));
    if (action) line.target = target;
    menu.addItem(line);
  };
  for (const line of a.hint.split('\n')) add(line, null);
  menu.addItem($.NSMenuItem.separatorItem);
  add(a.open, 'openPage:');
  add(a.hide, 'hideIcon:');
  item.menu = menu;
}
function update() {
  let a = null;
  try { a = JSON.parse(ask('api/tray')); } catch (e) { /* no answer */ }
  // a restart of the server takes a few seconds; three misses in a row = it was stopped
  if (!a) { if (++missed >= 3) quit(); return; }
  missed = 0;
  if (!a.on) { quit(); return; }
  draw(a);
}

function run() {
  if (!(PORT > 0) || !LOCK || !alone()) return;
  ObjC.registerSubclass({
    name: 'DashMenuBar',
    methods: {
      'tick:': { types: ['void', ['id']], implementation: () => update() },
      'openPage:': { types: ['void', ['id']], implementation: () => sh(`${quoted(env('DASH_NODE'))} ${quoted(env('DASH_START'))} --alert > /dev/null 2>&1 &`) },
      'hideIcon:': { types: ['void', ['id']], implementation: () => { ask('api/settings', `-X POST -H 'X-Dash: 1' -H 'Content-Type: application/json' -d '{"tray":false}'`); quit(); } },
    },
  });
  const app = $.NSApplication.sharedApplication;
  app.setActivationPolicy($.NSApplicationActivationPolicyAccessory); // no icon in the Dock
  target = $.DashMenuBar.alloc.init;
  item = $.NSStatusBar.systemStatusBar.statusItemWithLength(-1); // as wide as its text
  update();
  $.NSTimer.scheduledTimerWithTimeIntervalTargetSelectorUserInfoRepeats(10, target, 'tick:', null, true);
  app.run;
}
