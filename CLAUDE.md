# Claude Dashboard: notes for Claude Code

A local page (`http://127.0.0.1:4317`) with the limits, tokens, sessions and projects of Claude Code. Windows and macOS, Node.js 24, no packages, no build step.
The person in front of you uses it and may change anything in it. Speak their language; they may not be a programmer.

## What they usually want
- **Install, update, remove, connect one more account:** follow [INSTALL.md](INSTALL.md) step by step.
- **Another look, words, blocks, tabs:** read [CUSTOMIZE.md](CUSTOMIZE.md). Do it in the folder `my/` whenever that is possible (`my/style.css`, `my/page.js`,
  examples next to them): updates never touch it. Only what `my/` cannot do goes into the other files.
- **Undo:** delete or shorten the files in `my/`; for other files `git diff` and `git checkout -- <file>`, after showing what will be lost.

## How it works
- `server/` answers, one job per file; the list is at the top of `server/server.mjs`. `public/` is the page, one tab per file; the table is in CUSTOMIZE.md.
  What the server answers: `docs/api.md`.
- The page asks `/api/state` every 3 seconds. Elements are made with `el()` from `public/dom.js` and handed to `morph()`, which changes only what differs:
  never replace a whole panel, and never use `innerHTML`. Give things in a list a `data-key`.
- Every visible word is in `public/i18n.js`, in both languages.
- A running dashboard notices changed files by itself: the page reloads, the server restarts when the new code loads.

## Check before you say it works
- `node scripts/demo.mjs --my=my` shows the page with invented data on `http://127.0.0.1:4555`; more cases are listed at the top of that file.
- `npm test` after changes outside of `my/` (needs the folder `test/`, which the ZIP does not have). With `node scripts/check-i18n.mjs` you check the words alone.
- Do not start a second real dashboard next to the running one: Anthropic would refuse both for a while. For a trial set `DASH_OFFLINE=1` and another `DASH_PORT`.

## Never
- Show, copy, log or send a sign-in (`.credentials.json`, the Keychain item). Only `server/accounts.mjs` reads it, and nothing it exports may contain it.
- Ask for a password. The person signs in in their own browser.
- Open the server to the network, or send anything to another address than `api.anthropic.com`, unless the person asks for exactly that and knows what it means.
- Ask Anthropic for the limits more often than the code does now.
- Delete `.data/`, above all `.data/tokens.json`: it is the only copy of the older token history.
