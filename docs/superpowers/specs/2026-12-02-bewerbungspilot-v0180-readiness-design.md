# BewerbungsPilot 0.18.0 "Bereit" — design

Date: 2026-12-02. Base: 0.17.1 (`main` = `f47d362` + later). Source analysis: AITasker
`docs/superpowers/specs/2026-12-02-bewerbungspilot-v1-readiness.md`.

## Intent

The next step towards 1.0 is a beta with 3–5 people Robert does not know. They **read German, may have almost no
computer experience, and set everything up alone at home from one link**. 0.18 makes that possible: a German
step-by-step guide that carries a novice from the link to the first application, a way to report a problem that does
not need the person to describe it, and the technical clean-up that keeps releases trustworthy. No new job-search
features.

## Goals

1. **German guide (`Anleitung`)** on the project site, one page, step by step, a picture for every step, from "you got
   this link" to "your first application is sent". One path only: **ChatGPT with a free account** (Robert's decision);
   a short closing section "Wenn Sie Claude haben".
2. **"Problem melden" that works for novices:** the feedback dialog can attach anonymised technical data (opt-in
   checkbox, ticked by default when opened from an error), and every error message offers "Problem melden".
3. **Technical clean-up:** time-dependent tests, ChatGPT helper (Codex CLI) on a current verified version, README
   status/known limits, split the two largest server files, one accessibility pass.

## Non-goals

- Video (later, if testers get stuck — then a silent app-only clip with German captions; Robert has no microphone at
  work).
- **Fewer steps before the app (one `.exe` instead of zip + `install.bat`)** — Robert: "consider for the future". Kept in
  the 1.0 readiness notes; not in 0.18 (unsigned `.exe` makes SmartScreen worse; installer rewrite).
- Translating the guide into the other five languages now (German first; the page is built so more can follow).
- Google verification, legal review, finding testers — Robert's track, outside the code.

## Anti-goals (failure even if it "works")

- The guide uses words a novice does not know (PowerShell, CLI, Terminal, ZIP-Archiv without explanation, Node.js) or
  offers choices on the main path.
- Technical data sent with a report contains anything personal: names, e-mail addresses, company names, letter or
  CV text, file names, vacancy titles, URLs with ids. When in doubt a field is left out.
- Screenshots that show real data of Robert.
- A tester's report silently fails (no "sent" or "could not send" message).

## Constraints

- Site: GitHub Pages from `docs/` (`docs/index.html`, `style.css`, `privacy.html`), English today; German page goes to
  `docs/de/anleitung.html` with the same style; `index.html` links to it prominently ("Deutsche Anleitung").
- App screenshots come only from the demo copy (sample person "Max Mustermann") in the **German** interface, light theme,
  made by a script with Playwright + installed Edge (same setup as e2e), so they can be re-made at every release.
- Feedback goes App → local server `POST /api/feedback` → Cloudflare Worker (`cloud/`) → Resend → Robert's mailbox. The
  Worker accepts **exactly 6 fields** today (`cloud/src/validate.ts` `exactKeys`). Any new field needs a Worker change
  and a redeploy **only with Robert's "так"** (`cd cloud; npx.cmd wrangler deploy`). Old app versions keep sending 6
  fields and must keep working.
- `privacy.html` and the in-app privacy text must describe the new data before it is sent; "effective" date updated.
- Library rule: nothing newer than 14 days; propose well-known ready solutions first (CLAUDE.md rule 6).
- Robert's rule: every change ships through `bp-release` with his two stops.

## Approaches (guide)

- **A — German step-by-step page with screenshots (chosen).** Maintainable, app screenshots regenerate by script,
  printable. Minus: reading, not watching.
- **B — Video with German voice.** Clearest for novices, but needs Robert to record (no microphone at work) and goes
  stale with every UI change. Later, as a silent supplement, if testers get stuck.
- **C — Fewer steps before the app (single `.exe`).** Removes unzip/`install.bat`, but unsigned `.exe` triggers
  stronger warnings and means rewriting the installer. Robert: consider for the future.

Robert chose A, with C kept for the future.

## Design

### 1. The `Anleitung` page

`docs/de/anleitung.html`, German, `lang="de"`, short sentences, "Sie" form, big numbered steps, one screenshot per step
with a red frame/arrow on what to click (drawn in the image by the screenshot script or as CSS overlay — builder's
choice). Sections:

1. **Was Sie brauchen** — Windows 10/11 PC, Internet, an e-mail address, ~30 minutes. Nothing to pay.
2. **Herunterladen** — the link (latest release), which file to click (`BewerbungsPilot-v….zip`, not "Source code").
3. **Entpacken** — right click → "Alle extrahieren…" → "Extrahieren" (screenshots of German Windows Explorer).
4. **Installieren** — double click `install.bat`; the blue SmartScreen window → "Weitere Informationen" → "Trotzdem
   ausführen"; what the black window does and that it closes by itself; that it may take a few minutes.
5. **Öffnen** — the desktop shortcut; the app opens in the browser.
6. **ChatGPT-Konto** — create a free account on chatgpt.com (only if they have none), then in the app choose ChatGPT →
   "Installieren" → "Anmeldefenster öffnen" → sign in → back to the app. Honest note: the free plan has a small limit;
   when the app says "Limit erreicht", wait a few hours.
7. **Lebenslauf hochladen** and "Alles richtig" (the short welcome steps of 0.16).
8. **E-Mail verbinden** — recommended path for Gmail ("Mit Google anmelden", explain the Google warning with picture:
   "Erweitert → Zu BewerbungsPilot wechseln") and for GMX/WEB.DE (app password: a link to the provider's own help
   page, not our own instructions for their site).
9. **Erste Bewerbung** — search, ★, "Bewerbung vorbereiten", check, "Senden".
10. **Wenn etwas nicht klappt** — "Problem melden" button (picture), the three most likely problems with their fix
    (SmartScreen, antivirus blocks the install → the `SELF_SIGNED_CERT_IN_CHAIN` note in plain words, ChatGPT limit).
11. **Wenn Sie Claude haben** — two lines.

Screenshots:
- **App** (steps 5–10): new script `npm run screenshots:guide` (Playwright + Edge, demo/fake modes like e2e, German UI,
  1280×800, light theme) writes `docs/de/img/*.png`. Committed; re-run at every release that changes those screens
  (add a line to `bp-release`).
- **Outside the app** (Explorer unzip, SmartScreen, `install.bat` window, ChatGPT sign-up page, Google warning): taken
  once on this PC (German Windows) or by Robert; stored in the same folder. No personal data visible (user name in
  paths cropped or blurred).

Also: `docs/index.html` gets a German box at the top: "Deutsche Schritt-für-Schritt-Anleitung →". The README "Start in
5 steps" links to it.

### 2. "Problem melden" with technical data

- **Feedback dialog** (`web/src/components/FeedbackDialog.tsx`): new checkbox "Technische Angaben mitsenden (ohne
  persönliche Daten)", a "Was wird gesendet?" link that expands and shows exactly the text that will be sent.
  Unticked when opened from the top menu, **ticked when opened from an error**.
- **Every `ErrorBanner`** gets a small "Problem melden" button that opens the dialog with kind "Problem", the error
  code/reason already written as the first line of the text, and the checkbox ticked.
- **What the technical data is** (built on the local server, never in the browser): app version, Windows version,
  Node version, AI helper (claude/chatgpt/none), mail kind (google/smtp/none), data schema versions, and the last
  **50 warning/error entries** of `app.log`, each reduced to an allowlist: `ts`, `level`, `event`, `code`, `reason`,
  `statusCode`. Everything else (`details`, `message`, `url`, ids, file paths) is dropped. A unit test feeds real log
  lines with personal data (e.g. the `skills … "WordPress"` line, paths with the Windows user name, e-mails) and
  asserts none of it survives. Size ≤ 16 KB.
- **Server** `POST /api/feedback` accepts an optional `diagnostics: true`; the server builds the block itself (the
  browser cannot inject text into it).
- **Worker**: a 7th, optional field `diagnostics` (string ≤ 16 KB), validated (printable text, length); 6-field bodies
  still accepted. Mail to Robert shows it under a separator. Store: diagnostics are **not** kept in D1 beyond what
  feedback already keeps (builder: check `store.ts` retention and apply the same). Redeploy only with Robert's "так".
- **Privacy**: `privacy.html` section on feedback + in-app privacy text: what the technical data is, that it is
  optional, sent only when ticked; date updated.
- **After sending**: clear "Gesendet — danke" or the existing `FEEDBACK_FAILED` text with a hint "Sie können auch ein
  Foto des Bildschirms an … schicken" — no: we do not publish Robert's address; the failure text suggests trying later.

### 3. Technical clean-up

1. **Time-dependent tests:** review the 72 `setTimeout(`/`tick(` uses in 30 test files; convert the ones that wait for
   something to happen into waiting for an event or `waitFor`; keep the ones that test a timer itself (with fake timers
   where possible). Goal: CI green on 5 consecutive runs of `main` with Node 22 and 24 (re-run the workflow to check).
2. **ChatGPT helper:** run `npm run check:codex` against the newest Codex CLI that is ≥ 14 days old; if all 4 checks
   pass, raise `CODEX_VERIFIED_VERSION` and the install command; if not, stay on 0.162.1 and write why in the journal.
   Live run uses Robert's ChatGPT login on this PC (already signed in).
3. **README:** status line to 0.18, a "Known limits" section (Windows only; Edge/Chrome tested, Firefox not; free ChatGPT
   limit; Google warning; no voice), "What's new" older than 0.16 moves to CHANGELOG only, German guide link at the top.
4. **Split large files:** `server/src/applications/routes.ts` (700 lines) and `server/src/app.ts` (526) into smaller
   modules by topic, behaviour unchanged (tests unchanged and green).
5. **Accessibility pass:** `@axe-core/playwright` (widely used; builder confirms age ≥ 14 days) in one e2e test over
   the main pages (welcome, vacancies, application editor, settings, review) in light and dark theme; fix serious/critical
   findings; keyboard check by hand: every dialog can be closed with Esc, focus goes into a dialog and back.
6. Version 0.18.0, CHANGELOG, `release/version.json` notes in 6 languages.

## Decisions after the builder check (Claude's calls unless marked)

1. **"Problem melden" also during the welcome steps** (that is where novices fail: ChatGPT install/login, CV upload).
   `Layout.tsx` today hides the button/dialog when `!showNav` and in the demo: the dialog must be reachable from
   `ErrorBanner` inside the welcome steps too; the e-mail field is simply empty there (the person types it). **Not in
   the demo** (no real problem to report there). The step-10 screenshot is taken from a temporary non-demo copy.
2. **Diagnostics are not stored in D1** — they go only into the mail to Robert (less data kept; no D1 migration). The
   admin page shows only that a report had technical data (a yes/no column is NOT added either — nothing in D1 changes).
3. **Diagnostics may be thin, but not useless:** besides `ts/level/event/code/reason/statusCode`, fields whose values come
   from a fixed list in our code are allowed: `provider`, `kind`, `attempt`, `phase`, `step`. Where a useful warning today
   logs only free text (`llm_bad_output`, `open_login_failed`, `ai_install_recheck_failed`, …), the builder adds such an
   enum field at the log call. Free-text fields stay out. The privacy test covers every allowed field.
4. **Order:** the Worker change is backward compatible (6 fields still accepted) and is deployed **before** the release,
   as its own step with Robert's "так". The app falls back: if the Worker answers 400 to a report with diagnostics, the
   server sends it again once without them and tells the person "ohne technische Angaben gesendet".
5. **Test stability proof without an early push:** locally the full server+web suite runs 5 times in a row while a second
   suite runs in parallel (to imitate a busy runner), all green; CI is then watched after the release pushes (tag and
   `main`, including the `version.json` push — `bp-release` already says so).
6. **Codex check in isolation:** the newer Codex CLI is installed into a temporary folder (`npm i --prefix <tmp>`) and
   `check:codex` is pointed at that binary; Robert's installed Codex (used by his live app) is not touched. If a check
   fails, nothing changes and the reason goes into the journal.
7. **Screenshots outside the app:** SmartScreen, Explorer and the `install.bat` window are taken on this PC (German
   Windows) from a fresh download, user name cropped; the ChatGPT sign-up page is public (no login). **Google warning
   (Robert, 2026-12-02: option 1):** taken here during a real sign-in that Robert does himself with his own account
   (Claude never types his credentials); his address and avatar are blurred in the image before it is committed.

## Left to the builder

- How arrows/frames are drawn on screenshots; exact file names in `docs/de/img/`.
- Exact German wording (plain, "Sie", short), checked against the app's own German texts so button names match.
- Module boundaries for the split.
- Which timer tests become event-based vs. fake timers.
- Whether the Windows screenshots can be taken here (German Windows on this PC) or need Robert — ask Robert if they
  cannot.
