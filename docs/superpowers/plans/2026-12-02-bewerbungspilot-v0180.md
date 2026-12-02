# BewerbungsPilot 0.18.0 "Bereit" Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A German novice can install and use BewerbungsPilot alone from one link, report a problem with one click, and releases stay trustworthy.

**Architecture:** Diagnostics are built only on the local server from an allowlist of log fields and sent as an optional 7th field to the existing Cloudflare Worker, which mails but never stores them. A React context makes the feedback dialog reachable from every `ErrorBanner`, also in the welcome steps. The German guide is a static page in `docs/de/` whose app screenshots come from a Playwright script over the demo copy.

**Tech Stack:** Node 22/24, Fastify, React + Vite + i18next, Vitest, Playwright (installed Edge), Cloudflare Worker (`cloud/`), `@axe-core/playwright` (new, dev only).

**Spec:** `docs/superpowers/specs/2026-12-02-bewerbungspilot-v0180-readiness-design.md` (approved by Robert 2026-12-02; read it with this plan — especially "Decisions after the builder check").

## Global Constraints

- No library younger than 14 days (`npm view <pkg> time`); install with `--before=<today−14d>` when adding/upgrading.
- No `npx` of packages not installed in the repo.
- Diagnostics: only fields `ts, level, event, code, reason, statusCode, provider, kind, attempt, phase, step`; only `warn`/`error` lines; last 50; whole block ≤ 16 KB (16 384 bytes UTF-8); built on the server, never accepted from the browser.
- Worker: 6-field bodies keep working; `diagnostics` optional string ≤ 16 384 bytes; never written to D1. Deploy (`cd cloud; npx.cmd wrangler deploy`) only after Robert's "так", as its own step before the release.
- "Problem melden": in welcome steps yes, in the demo no.
- All new UI texts in 6 languages (`npm run i18n:check`); German wording "Sie" form, short.
- Screenshots never show Robert's data (demo "Max Mustermann"; Windows user name cropped; Google address/avatar blurred).
- Robert's installed Codex CLI is never replaced by this work.
- Version 0.18.0; nothing pushed or deployed without Robert's "так" (`bp-release`).

## Review Focus

1. A log line whose allowed field holds free text (e.g. `code` = a long message, `kind` = a file name) → the value is dropped unless it matches `^[A-Za-z0-9_.:-]{1,64}$`. Test in Task 1.
2. `app.log` missing, empty, rotated mid-read, or holding a broken JSON line → diagnostics still built (system part only / bad line skipped), never a 500. Test in Task 1.
3. Old Worker (before deploy) answers 400 to 7 fields → report still arrives without diagnostics, the person is told. Test in Task 2.
4. Error inside the welcome steps (no profile e-mail yet) → "Problem melden" opens the dialog with an empty e-mail field and the code line; sending works. Test in Task 4.
5. Opening "Problem melden" from a second error while a draft is open → the draft text is kept, the new code line is not added twice. Test in Task 4.

---

### Task 1: Diagnostics builder (server)

**Files:**
- Create: `server/src/usage/diagnostics.ts`
- Modify: log calls of `llm_bad_output`, `open_login_failed`, `ai_install_recheck_failed` (grep `server/src`) to add an enum field (`provider`, `step` or `phase`)
- Test: `server/test/diagnostics.test.ts`

**Interfaces:**
- Produces: `export function buildDiagnostics(d: { logDir: string; version: string; provider: string | null; mailKind: 'google' | 'smtp' | null; schemas: Record<string, number>; os?: string; node?: string }): string` — plain text, ≤ 16 384 bytes, first lines `version:`, `windows:`, `node:`, `helper:`, `mail:`, `data:`, then `--- log ---` and one JSON line per kept entry (oldest first).

- [ ] **Step 1: failing tests** — `diagnostics.test.ts`:
  - `keeps only allowed fields of warn/error lines`: log dir with lines incl. `{"level":"warn","event":"app_error","code":"BAD_REQUEST","details":"skills: … \"WordPress\" …","url":"/api/applications/c307cff6-…/send"}`, an info line, a line with `"path":"C:\\Users\\dd-00-kovrob1\\…"` and `"email":"max@muster.de"` → output contains `app_error` and `BAD_REQUEST`; does **not** contain `WordPress`, `c307cff6`, `dd-00-kovrob1`, `max@muster.de`, `details`, `url`; info line absent.
  - `drops allowed fields with free text`: `{"level":"warn","event":"x","code":"some long message with spaces"}` → `code` absent.
  - `last 50, reads app.1.log when app.log has fewer`: 30 lines in `app.1.log` + 30 in `app.log` → 50 entries, newest kept.
  - `missing dir / broken JSON line`: no throw; broken line skipped; header still present.
  - `≤ 16 384 bytes`: 50 lines with max-length values → `Buffer.byteLength(out) <= 16384`, oldest entries dropped first.
- [ ] **Step 2:** `npx vitest run test/diagnostics.test.ts` (in `server/`) → FAIL (module missing).
- [ ] **Step 3:** implement `buildDiagnostics`; value filter `^[A-Za-z0-9_.:-]{1,64}$` for strings, numbers kept as is; `os` default `os.release()`, `node` default `process.version`.
- [ ] **Step 4:** add the enum fields at the three log calls (values from fixed lists in code, e.g. `provider: 'chatgpt'`, `step: 'login'`); existing tests stay green.
- [ ] **Step 5:** tests PASS; commit `feat(server): anonymised diagnostics for problem reports (0.18.0)`.

### Task 2: Feedback route with diagnostics + fallback (server)

**Files:**
- Modify: `server/src/usage/routes.ts`, the place that registers usage routes (`server/src/app.ts`) to pass `buildDiagnostics` inputs
- Modify: `shared/types` feedback response type if one exists; `web/src/api.ts` (`sendFeedback`, new `feedbackDiagnostics`)
- Test: `server/test/usage-routes.test.ts` (or the existing feedback route test file — grep `api/feedback`)

**Interfaces:**
- Consumes: `buildDiagnostics` (Task 1).
- Produces: `POST /api/feedback` body `{ kind, email, text, diagnostics?: boolean }` → `200 { diagnostics: 'sent' | 'dropped' | 'none' }` (was 204). `GET /api/feedback/diagnostics` → `{ text: string }` (exactly what would be sent). Web: `api.sendFeedback(input: { kind; email; text; diagnostics: boolean }): Promise<{ diagnostics: 'sent' | 'dropped' | 'none' }>`, `api.feedbackDiagnostics(): Promise<{ text: string }>`.

- [ ] **Step 1: failing tests:**
  - `diagnostics:true sends a 7th field built by the server` → fetch body keys = the 6 + `diagnostics`, value starts with `version:`; response `{diagnostics:'sent'}`.
  - `diagnostics in the body as a string is refused` → `{diagnostics:'evil'}` → 400 (only boolean accepted; keys other than kind/email/text/diagnostics → 400).
  - `old Worker 400 → resend once without diagnostics` → first fetch 400, second 204 → response `{diagnostics:'dropped'}`, exactly 2 fetches, second body has 6 keys.
  - `400 without diagnostics stays FEEDBACK_FAILED server`.
  - `GET /api/feedback/diagnostics` returns the same text the POST would send (same builder inputs).
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3:** implement; keep `preValidation` strictness (allowed keys now `kind,email,text,diagnostics`).
- [ ] **Step 4:** update `web/src/api.ts` and every caller of `sendFeedback` (types); `npm run typecheck` green.
- [ ] **Step 5:** server + web tests PASS; commit `feat(server): feedback may carry diagnostics, falls back for the old cloud service`.

### Task 3: Worker accepts and mails diagnostics (cloud)

**Files:**
- Modify: `cloud/src/validate.ts` (`FeedbackInput.diagnostics?: string`, `parseFeedback`), `cloud/src/index.ts` (`feedback()`), `cloud/src/mail.ts` (text body)
- Test: existing `cloud/test/*` feedback/validate tests

**Interfaces:**
- Consumes: body from Task 2.
- Produces: mail text = current text + `\n\n----- Technische Angaben -----\n` + diagnostics (only when present).

- [ ] **Step 1: failing tests:** `parseFeedback` accepts 6 keys and 7 keys; refuses `diagnostics` non-string, > 16 384 bytes, or with control chars other than `\n`/`\t`; refuses any 8th key. `feedback()` puts diagnostics into the mail text and **not** into `store.addFeedback` (assert the stored row has no diagnostics and its keys are unchanged).
- [ ] **Step 2:** `cd cloud; npm test` → FAIL.
- [ ] **Step 3:** implement; raise `FEEDBACK_MAX_BYTES` by 16 384 + JSON overhead (builder: compute, keep a margin, test the limit).
- [ ] **Step 4:** tests PASS (`cd cloud; npm test`), commit `feat(cloud): optional diagnostics in feedback mail, never stored`.
- [ ] **Step 5 (stop):** ask Robert for "так" to deploy the Worker; after "так": `cd cloud; npx.cmd wrangler deploy`, then one live report with diagnostics from a temp copy of the app (`BP_DATA_DIR`, fake mail) → Robert confirms the mail arrived with the block. Record in the journal. Without "так": continue; the app falls back (Task 2).

### Task 4: "Problem melden" everywhere (web)

**Files:**
- Create: `web/src/components/FeedbackContext.tsx`
- Modify: `web/src/components/Layout.tsx` (dialog state moves into the provider; render dialog also when `!showNav`, never when `demo`), `web/src/components/FeedbackDialog.tsx` (checkbox + "Was wird gesendet?" + result message), `web/src/components/ErrorBanner.tsx` (button), the app root that renders `Layout` (provider), locales ×6, `docs/privacy.html` (feedback section + effective date), in-app privacy text (grep the welcome/settings privacy strings)
- Test: `web/src/components/FeedbackDialog.test.tsx`, `web/src/components/ErrorBanner.test.tsx` (create if missing), e2e feedback test in `e2e/app.spec.ts` (field count now 6 or 7)

**Interfaces:**
- Consumes: `api.sendFeedback`, `api.feedbackDiagnostics` (Task 2).
- Produces: `FeedbackProvider` (`{ demo: boolean; children }`), `useFeedback(): { open(from?: { code: string; reason?: string }): void } | null` (null outside a provider or in demo → `ErrorBanner` shows no button).

- [ ] **Step 1: failing tests:**
  - ErrorBanner inside provider shows `Problem melden`; click opens dialog with kind problem, text starting `Fehler: <CODE>` (+ ` (<reason>)`), checkbox checked.
  - Opened from the top menu: checkbox unchecked.
  - Demo provider: no button in ErrorBanner, no dialog.
  - Welcome steps (`showNav=false`): button works, e-mail field empty and editable, send calls `sendFeedback` with `diagnostics:true`.
  - Second error while dialog open: text kept, code line not duplicated (Review Focus 5).
  - "Was wird gesendet?" shows the text from `feedbackDiagnostics()`.
  - Result `dropped` → message "Gesendet, aber ohne technische Angaben"; `sent` → "Gesendet — danke".
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3:** implement; texts in 6 languages; privacy.html + in-app privacy describe the optional technical data (what, when, not stored by the cloud); `privacy.html` effective date = release date (set in Task 10).
- [ ] **Step 4:** web tests, `npm run i18n:check`, e2e feedback test (adjusted: from menu still 6 fields; one new e2e case from an error with checkbox → 7 fields, payload contains no profile name/e-mail) PASS.
- [ ] **Step 5:** commit `feat(web): Problem melden from every error, also in the welcome steps`.
- [ ] **Step 6:** visual check on a temp demo copy is impossible for the button (demo has none) → temp non-demo copy (`BP_DATA_DIR`, fake LLM/mail), light/dark, 1280/390, Edge via Playwright (memory: `reference_bp_visual_check`).

### Task 5: Tests that wait for time

**Files:**
- Modify: test files using `setTimeout(` / `await tick(` / fixed short timeouts (≈72 uses in 30 files: `grep -rnE "setTimeout\(|await tick\(" server/test web/src --include=*.test.ts --include=*.test.tsx`)
- Create: `scripts/stress-tests.mjs` (runs server+web suites 5× while a second copy of the server suite runs in parallel; exits non-zero on any failure)

- [ ] **Step 1:** classify every use in the journal: (a) waits for something to happen → convert to an event/promise or `waitFor`; (b) tests a timer → `vi.useFakeTimers()` where it works; (c) harmless (e.g. delay inside a fake) → keep with a one-line reason.
- [ ] **Step 2:** convert (a) and (b), file by file, each file's tests green after its change; commit per few files `test: wait for events, not times (<area>)`.
- [ ] **Step 3:** `node scripts/stress-tests.mjs` → all 5 rounds green. Commit the script with `npm run test:stress` in `package.json`.

### Task 6: ChatGPT helper on a current verified version

**Files:**
- Modify: `server/src/llm/codex-cli.ts` (`CODEX_VERIFIED_VERSION`), `scripts/check-codex.mjs` (accept a binary path, e.g. `--codex <path>` or env `BP_CODEX_BIN`), README/privacy if they name the version

- [ ] **Step 1:** pick the newest `@openai/codex` version ≥ 14 days old (`npm view @openai/codex time --json`).
- [ ] **Step 2:** `npm i --prefix <scratchpad>/codex-<ver> @openai/codex@<ver>`; never `-g`.
- [ ] **Step 3:** make `check-codex.mjs` use the given binary; run it against the temp install (uses Robert's existing ChatGPT login) → all 4 checks pass, or stop: keep 0.162.1, journal the failing check.
- [ ] **Step 4:** on pass: raise `CODEX_VERIFIED_VERSION`, update the codex-cli tests that pin it; tests green; commit `chore: ChatGPT helper verified on Codex <ver>`.

### Task 7: Split the two largest server files

**Files:**
- Modify/Create: `server/src/applications/routes.ts` (700 lines) → `server/src/applications/routes/*.ts` by topic (e.g. package edit, send/mail, status/history, follow-ups/replies); `server/src/app.ts` (526) → keep `buildApp` small, move route-registration groups into `server/src/app/*.ts`
- Test: no new tests; all existing tests unchanged

- [ ] **Step 1:** split `applications/routes.ts`; one exported `registerApplicationRoutes(app, deps)` stays the entry (same signature); `npm run typecheck` + server tests green; commit.
- [ ] **Step 2:** split `app.ts` the same way; green; commit `refactor(server): smaller route modules, behaviour unchanged`.
- [ ] **Step 3:** `git diff --stat` shows no test file changed.

### Task 8: Accessibility pass

**Files:**
- Modify: `package.json` (dev dep `@axe-core/playwright`, ≥ 14 days old), `e2e/app.spec.ts` (new test), components with findings
- Test: e2e `accessibility: main pages have no serious or critical axe findings (light and dark)`

- [ ] **Step 1:** add the e2e test: demo copy, pages welcome step 1, vacancies, application editor, review page, settings; `colorScheme` light and dark; `AxeBuilder({ page }).withTags(['wcag2a','wcag2aa']).analyze()` → no violation with impact `serious`/`critical`.
- [ ] **Step 2:** run → list findings in the journal.
- [ ] **Step 3:** fix them (labels, contrast, roles); keyboard by hand on a temp copy: every dialog closes with Esc, focus moves into a dialog and back to the opener; fix gaps.
- [ ] **Step 4:** e2e PASS; commit `fix(web): accessibility findings from axe and keyboard pass`.

### Task 9: Guide screenshots

**Files:**
- Create: `scripts/screenshots-guide.mjs` (`npm run screenshots:guide`), `docs/de/img/*.png`
- Modify: `package.json`; AITasker `.claude/skills/bp-release/SKILL.md` (re-run the script when guide screens changed)

**Interfaces:**
- Produces: PNGs named by step, e.g. `05-oeffnen.png`, `06-chatgpt-waehlen.png`, `06-chatgpt-anmelden.png`, `07-lebenslauf.png`, `07-alles-richtig.png`, `08-email.png`, `09-suche.png`, `09-vorbereiten.png`, `09-senden.png`, `10-problem-melden.png`; outside the app: `02-download.png`, `03-entpacken.png`, `04-smartscreen.png`, `04-installer.png`, `06-chatgpt-konto.png`, `08-google-warnung.png`.

- [ ] **Step 1:** script: start the app like `e2e/server.ts` (temp data, fake LLM/mail, German UI, light theme, 1280×800, installed Edge), demo for most screens, a temp non-demo copy for `10-problem-melden`; red frame around the element to click (`element.style.outline` before the shot). Run → files written, no Robert data.
- [ ] **Step 2:** outside-app shots on this PC (German Windows): fresh download of the 0.17.1 zip in Edge, Explorer "Alle extrahieren", SmartScreen, the `install.bat` window — user name cropped; ChatGPT sign-up page (public). Use PowerShell screen capture if no other way; if a dialog cannot be captured, ask Robert.
- [ ] **Step 3 (with Robert):** Google warning — Robert signs in himself on a temp copy; capture; blur address and avatar before saving.
- [ ] **Step 4:** look at every PNG (Read tool) for personal data; commit `docs(de): screenshots for the German guide`.

### Task 10: The `Anleitung` page, README, release prep

**Files:**
- Create: `docs/de/anleitung.html` (uses `../style.css`, `lang="de"`)
- Modify: `docs/index.html` (German box at the top), `README.md` (status 0.18, "Known limits", German guide link, "What's new" older than 0.16 only in CHANGELOG), `CHANGELOG.md`, versions ×3 + lock, `docs/privacy.html` effective date, `release/version.json` notes ×6

- [ ] **Step 1:** write the page with the 11 sections of spec §1 (button names copied from `web/src/locales/de.json` so they match the app); every step: number, 1–3 short sentences, its screenshot with `alt` text.
- [ ] **Step 2:** check: open the page in Edge, every image loads, every link works (latest release, chatgpt.com, provider help pages), print preview readable; no word from the anti-goal list (PowerShell, CLI, Terminal, Node.js) on the main path.
- [ ] **Step 3:** README/index/CHANGELOG/version 0.18.0; full checks: `npm run typecheck`, `npm run lint`, `npm test`, `npm run i18n:check`, `npm audit --omit=dev`, `npm run build`, `npm run e2e`, `cd cloud; npm test` — all green; commit `chore: 0.18.0`.
- [ ] **Step 4:** final whole-branch review (opus), fix findings, then `bp-release` (Worker deploy from Task 3 must be done or consciously skipped before it).
