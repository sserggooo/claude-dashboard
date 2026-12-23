# API contract (server <-> page)

Page and server ship together, so there is no backward compatibility layer. The server sends data and codes, never
translated sentences: the page translates (`public/i18n.js`, uk / en). Only system messages are translated server-side.

## Decisions (owner, 2026-12-22)
1. Projects are discovered automatically; the user ticks which ones to show, in the page. `config.json` is optional.
2. The first tab is «Главная» (Overview): token heatmap first, then limits, sessions in short, projects in short. From 1081 px wide it fits on one screen:
   tokens (last 30 days) | limits above sessions, projects on the right, notifications in the free space below them. Many sessions or
   projects scroll inside their own list, not the page.
   The Tokens tab keeps the full detail (day details, table, switches).
3. Languages uk, en, or only the private one of `lang.local.json` (then `settings.lang` is always its code). Default: saved choice, else the browser language, else en.
4. The dashboard may write its own settings (`.data/settings.json`); `.data/` also holds its caches and history.
   Outside it only `~/.claude-dash/focus.json` is written ("Open window"). Projects stay read-only.

Every answer has the security headers of `HEADERS` in `server/server.mjs`. Refusals that are not JSON (plain text): 400 a broken
address, 403 a foreign Host, 404 an unknown file, 405 a wrong method. `/api/*` answers 403 `forbidden` when the browser says that
another site sent the request (`Sec-Fetch-Site`), and 500 `internal` after an unexpected error (details only in the console).

## GET /api/state
`?force=1` (the refresh button) allows a usage call after 60 s instead of 180 s and asks git again.
The answer has an `ETag` (everything except `now`). The page sends it back as `If-None-Match`; 304 without a body = nothing has changed.
Git numbers: at once after a commit, a staged file or a switch of branch; edited files within 30 s where a session works, else within 2 min.

    {
      now, build, notify: bool,
      platform: 'win32'|'darwin'|...,                // the computer of the server: the page chooses words and commands by it
      self: { root, node },                          // folder of the dashboard and its Node.js: for the line of "Add account"
      configBroken: bool,                            // config.json is not valid JSON: ignored, the page says so
      historyUnsaved: bool,                          // the token history does not reach the disk: the page says so
      settings: { lang: 'uk'|'en'|<private code>|null, projectsChosen: bool, tray: bool },
      accounts: [Account], projects: [Project],      // shown projects only
      otherSessions: [Session],                      // live sessions of projects that are not shown (never lost); never-used editor processes are left out
      events: [Event]
    }

Account = one Claude login. Profiles (`~/.claude*`) with the same accountUuid and organization are one account: a personal and a company plan of one
person have limits of their own. Accounts with the same plan are told apart by the folder: "Pro", "Pro · work".

    { id, label, dirs: ['.claude', ...], plan, tier, email,
      command: 'claude'|'claude-work'|null,           // starts Claude Code with this account; null = there is no such command
      state: 'ok'|'rate'|'auth'|'expired'|'http'|'network'|'nologin'|'offline',
      fetchedAt, retryAt,                             // ms or null; usage may be older than state
      usage: null | {
        warning, critical,                            // thresholds, percent
        limits: [{ kind: 'session'|'weekly_all'|'weekly_scoped'|<other>, scope: string|null, pct, resetsAt, windowMs: ms|null,
                   active, expired }],
        extra: null | { pct, used, limit } } }

`usage` can be null in any state, also `rate` (no earlier numbers): the page then says why and when the next try is.
`limits` comes from the endpoint's `limits` array, else from five_hour / seven_day / seven_day_* fields.
`scope` = display name of the model the limit covers ("Opus"); `active` = the one limit the server would show if
there were room for one, not "is in use". `limits` keeps the server's order.
`expired: true` = resetsAt is in the past and no newer answer exists: pct is not valid any more, never show it as current.

Project

    { key, name, root, live, lastActiveAt, open: bool, missing: bool, sessions: [Session], git: Git|null,
      progress: {file,title,text}|null }              // file = name of the notes file (progress.txt or PROGRESS.md); title null =
                                                      // no "Current state" heading; text <= 8000 characters

`key` = normalized root path (forward slashes, lower case, no trailing slash). See also «Codes and data instead of words».

    Session = { id, pid, name, profile, account, accountLabel, projectKey, cwd, workdir, entrypoint, version,
                status: 'busy'|'waiting'|'idle'|null, statusSince, startedAt, updatedAt, activeAt,
                prompt, lastText, model, contextTokens, permissionMode, steps: [Step], running: [{tool,text,at}]|null,
                sessionId, cache: { until, ms }|null,             // when the prompt cache goes cold (ms = its life: 1 h or 5 min); null = not known
                helpers: [{ id, type, name, model, startedAt, running: {tool,text}|null }],   // subagents at work now, at most 6
                spent: { total, helpers, helperCount }|null }     // new tokens (without cache re-reads) of the whole session, helpers included
    Step    = { kind: 'prompt'|'text'|'tool', at, text, tool, done, error }
    Git     = { branch, dirty, ahead, commits: [{hash,at,subject}], worktrees: [{path,branch,dirty}] }
    Event   = { seq, at, kind: 'finished'|'waiting', session, name, project, account, entrypoint, workdir, startedAt, text, workedMs }
            | { seq, at, kind: 'limit'|'reset', session: null, account, accountId, limit: { kind, scope }, level: 80|95|100, pct|null, resetsAt: ms }

A limit event comes once per window and level (the highest when several come together); `reset` only after such a warning.
Times are moments, never countdowns: an unchanged state has to stay a 304.

Git with branch, dirty and ahead null = there is a repository, but git did not answer. Repositories never start programs
of their own: see the comment above `gitRaw` in `server/projects.mjs`.

## GET /api/projects  (the picker; loaded only when it is opened)
    { projects: [{ key, name, defaultName, root, lastActiveAt, openSessions, shown: bool,
                   kind: 'project'|'temp'|'missing' }] }   // open first, then newest first

## POST /api/settings
Headers: `X-Dash: 1`, same Origin (same guard as /api/focus), `Content-Type: application/json`, body <= 32 KB.
Any subset of `{ lang, shown: [key], names: { key: string|null }, resetProjects: true, tray: bool }`. Unknown fields, unknown keys,
wrong types -> 400 with a code. `shown` replaces the whole choice; `resetProjects` returns to automatic; both at once
-> 400.
Names: trimmed, at most 60 characters, empty/null = default name. Answer `{ ok: true, settings }`.
Errors: `{ ok: false, error: code }`: 400 bad_json, bad_field, bad_lang, bad_shown, bad_names, bad_reset, bad_tray, unknown_project;
403 forbidden; 405 method; 413 too_large; 415 bad_type; 500 write_failed.

Automatic choice (nothing chosen yet): projects from config.json + kind 'project' that are open now or were active in
the last 7 days.

## GET /api/tokens
    { now, today, scannedAt, scanning: bool, accounts: [{id,label}], projectNames: { key: name }, pricesAsOf,
      days: { 'YYYY-MM-DD': [Row] } }
    Row = [accountId, projectKey, model, replies, input, output, cacheWrite, cacheRead, usd|null]

`scanning` is true during every scan, also the routine refresh. First count still running = `scanning` and `scannedAt`
null: only then the page says that the numbers are still growing.

`projectKey` = the literal `temp` for every temp / scratch folder that is not shown or renamed: it has no entry in
`projectNames`, the page names that one group itself. `projectKey` = `?name` is an old record that matches no known
project: the page shows `name`, never the raw key.

One day can hold two rows with the same account, project and model, one priced and one with usd null (part of the
replies has no known price): the page sums them and names only the null row as not priced.

`usd` = estimate at public API prices (`server/prices.json`), null when the model has no known price. A subscription is
not billed this way: the page always calls it an estimate («примерно, по ценам API»), never a bill.

## GET /api/search?q=
Past sessions whose title, project or typed prompts contain every word of `q` (at most 200 characters; empty = the newest).

    { scanning: bool, total, sessions: [{ id, open: <8 hex of the live session>|null, title, text, project|null, at, account, prompts, spent|null,
                                          cwd, folderExists: bool, configDir: string|null }] }   // newest first, at most 50

The index is built on the first search and lives in memory only: prompts are never copied to `.data/`. `scanning` = ask again soon.
The page builds the command (`claude --resume`) from id, cwd and configDir (null = the usual `~/.claude`).

## GET /api/advice?days=7|30
    { now, days, scanning, total: { replies, tokens, usd|null }, items: [Item], helpers: Item|null }
    Item = { kind: 'cold'|'context'|'model'|'helpers', count, tokens, usd|null, share|null }

`usd` = at most this much less, at API prices; `share` = part of `total.usd` (0..1), null when prices are not known.

## GET /api/tray  (scripts/tray.ps1, on a Mac scripts/mac/menubar.js, every 10 s)
    { on: bool, pct|null, level: ''|'warning'|'critical', hint, open, hide }   // hint, open, hide = words in the language of the page

## GET /lang.local.js
An ES module: `export default null`, or `{ code, name, numbers, dates, page }` of `lang.local.json`.

## GET /my/<file>
Files that lie directly in the folder `my/` (js, css, svg, png, jpg, webp, woff2), never the examples. `/my/style.css` and `/my/page.js` always answer 200,
empty when there is no such file. What `page.js` may export: `public/my.js`. They count in the build id, so an open page reloads itself.

## Static files
The page is a set of ES modules in `public/` (which file does what: CUSTOMIZE.md) and `/theme.js` (a plain script: light or dark before the first paint; all
`text/javascript; charset=utf-8`), plus `/`, `/colors.css`, `/style.css`, `/logo.svg`. All of them count in the build id.

## Codes and data instead of words
- `resetsAt` is an ISO string; every other time is ms.
- Step / running `text`: Grep = `"pattern" · name`, TodoWrite = `''` (the page has words for both tools).
- Session.name and Event.name are null when the session has no name (the page writes «session <id>»).
- `POST /api/focus?id=<8 hex>` (header `X-Dash: 1`): `{ ok: true, focused, app, terminal, title }`; `app` is a product name, or `terminal` for
  Windows Terminal and Terminal of a Mac. Errors: 400 bad_id, 403 forbidden, 404 not_found, 405 method, 429 busy, and 200 with `ok: false, error: 'no_window'`.
- A failed POST /api/settings answers `{ ok: false, error: '<code>' }`.
- document.title always contains `Claude Dashboard` (window marker).
