# Make it yours

This dashboard is a box of bricks. I built it for myself and give you the base that turned out useful: take parts out, add your own, change
the colours, turn it into something else. It is plain text files on your computer, without a build step, and the [license](LICENSE) allows everything.

## The easy way: tell Claude Code

Open Claude Code in the folder of the dashboard and say what you want, in your own words and in any language. For example:

| You say | What changes |
|---|---|
| "Make the dashboard dark green, with rounder corners" | colours and look |
| "Hide the projects on the first page and put Limits first in the menu" | parts and tabs |
| "Call it My desk" | words |
| "Add a block that shows which account has the most room left" | a block of your own |
| "Add a tab with my notes from Documents/notes.md" | a tab, and a little work in the server |
| "Undo my changes" | everything is as it was |

The open page reloads itself after every change.

## Where things are

One part of the page = one file. Nothing has to be compiled: save, and look.

| I want to change | File |
|---|---|
| **Colours**, light and dark | `public/colors.css` |
| Sizes, spacing, layout | `public/style.css` |
| **Any word** on the page, Ukrainian and English | `public/i18n.js` |
| Order of the tabs, places of the parts on the first page | `public/index.html` |
| Overview (sessions, projects and limits in short) | `public/overview.js` |
| Tab Sessions; one session in words | `public/sessions.js`; `public/session.js` |
| Tab Limits; the window with the accounts | `public/limits.js`; `public/accounts.js` |
| Tab Tokens and the calendar | `public/tokens.js`, `public/advice.js` |
| Tab Projects; choosing them | `public/projects.js`; `public/picker.js` |
| Tab History | `public/history.js`, `public/past.js` |
| Cards in the corner | `public/notifications.js`, `public/attention.js` |
| What the page knows (the data) | `server/`, one job per file; what is answered: [docs/api.md](docs/api.md) |

## Your own folder: `my/`

Changes in `my/` are the best ones: **updates never touch them**. Two files, both optional:

- **`my/style.css`** is loaded after all other styles. Copy [my/style.example.css](my/style.example.css) and change the colours.
- **`my/page.js`** adds blocks and tabs, hides parts, changes words. Copy [my/page.example.js](my/page.example.js), it explains every line.

A block of your own, the whole file:

```js
export default {
  blocks: [{
    id: 'hello', tab: 'overview', title: 'Accounts',
    draw: ({ state, el }) => el('p', { text: `${state.accounts.length} connected` }),
  }],
};
```

`tab` is `overview`, `sessions`, `limits`, `tokens`, `projects`, `history` or a tab you made in `tabs`. A mistake breaks nothing: the page tells you
what is wrong and shows everything else. Pictures, fonts and more modules can lie there too: `my/cat.png` is `/my/cat.png` on the page.

To undo, delete the file. To show your version to a friend, send them your folder `my`.

Want to try something without your real data? This shows the page with invented accounts and sessions, with your changes in it:

```sh
node scripts/demo.mjs --my=my
```

## Bigger changes

Everything else can be changed too, the server included: it notices new code, checks that it loads, and restarts itself. If it does not load, the old
code goes on working. `npm test` says whether something important broke.

Updates then need one step more, because the new version and you may have changed the same lines. Ask Claude Code to "update the Claude dashboard and keep
my changes": [INSTALL.md](INSTALL.md#update) tells it how. Unpacking a new ZIP over the folder replaces every file except `my/`, `config.json` and `.data/`.

## Four things to keep

They are the reason why nobody but you can see your data. The tests watch over them.

1. The page is open to this computer only: the server listens on `127.0.0.1`.
2. Your sign-ins stay in `server/accounts.mjs`. They are never sent to the page, written down or shown.
3. Nothing is sent anywhere, except the question to Anthropic how much of your limits is used, at most once in 3 minutes per account.
4. `.data/tokens.json` is never deleted: for old days it is the only copy.
