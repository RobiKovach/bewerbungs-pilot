# BewerbungsPilot "Simpler" (0.16.0) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A newcomer gets from CV to first sent application with a handful of decisions: short welcome steps, ticking several offers, a server-side batch that prepares the packages, and a one-by-one review queue.

**Architecture:** A new `server/src/batch/` module owns `batch.json` (data root, outside the backup folders) and a `BatchJob` that, per offer, runs the existing steps — online check → favourite → `ResearchJob` → `ApplicationJob` "create" — one at a time and resumes after a restart. The web gets a second welcome flow (`onboarding.flow = 'simple'`), checkboxes + a batch bar on Offers, a progress line in the layout and a `#/review` page that reuses the existing editor preview, send dialog, mail wizard and contact dialog.

**Tech Stack:** Fastify + TypeScript server (vitest), React + Vite web (vitest + Testing Library), Playwright e2e with `--fake-llm` / `--fake-mail`. No new npm dependencies.

**Spec:** `docs/superpowers/specs/2026-11-27-bewerbungspilot-simpler-design.md` (approved by Robert 2026-11-30).

## Global Constraints

- No new npm dependencies; existing stack only.
- Texts in 6 languages (uk/de/ru/ro formal, pl informal, en), no plural keys; German official terms (Arbeitsagentur, Bewerbung) stay German.
- Schema changes only with a version bump and a migration; data written by a newer app is never destroyed (`data/health.ts` guard).
- One AI task at a time (`LlmQueue`); research and contact keep their own browser lanes.
- Batch maximum: **10** waiting-or-running items (spec 7.1).
- Language of a package: `detectLanguage(text)`; German when unsure. No question.
- The batch never approves, never sends, never opens the Arbeitsagentur captcha window.
- Personal data never in repo, tests or fixtures (Max Mustermann only).
- People with `onboarding.completed === true` before 0.16.0 see no change in the welcome steps.
- Verification after every task: `npm run typecheck`, `npm run lint`, `npm test` (server + web) green; e2e in Task 9.

## Review Focus

1. **An offer hidden or deleted while it waits in the batch** → the item becomes `skipped`, no research, no package, no error banner (Task 3).
2. **The person already created a package for a ticked offer** (by hand, before or during the batch) → the item reuses it and becomes `ready`; never a second package, never `PACKAGE_EXISTS` shown (Task 3).
3. **A restore or "Update now" while the batch runs** → both refuse with the existing busy answers (`package`), and after a restore the batch file is gone (its offers may not exist) (Task 4).
4. **`LLM_NOT_CHOSEN` / `LLM_NOT_LOGGED_IN` / `LLM_NOT_INSTALLED` during the batch** → stop the rest like `LLM_LIMIT` (same rule as the search's scoring stop), not ten "Could not prepare" items (Task 3).
5. **A package sent or deleted from the Applications page while it sits in the queue** → the queue shows it as sent / drops it instead of offering Send again (Tasks 4 and 8).

---

### Task 1: Settings v6 and "page gone" from the reader

**Files:**
- Modify: `shared/types/settings.d.ts`, `server/src/data/settings.ts`, `server/src/vacancies/sources/page-reader.ts:398`
- Test: `server/test/settings.test.ts` (existing), `server/test/page-reader.test.ts` (existing; add cases)

**Interfaces:**
- Produces: `Settings.schemaVersion: 6`; `Settings.onboarding: { currentStep: string | null; completed: boolean; flow: 'classic' | 'simple'; attachmentsAsked: boolean }`; `SettingsPatch.onboarding?: Partial<Settings['onboarding']>` (unchanged shape, new fields allowed).
- Produces: `SIMPLE_STEP_ORDER = ['welcome', 'claude', 'cv', 'read', 'story', 'done'] as const` exported from `server/src/data/settings.ts`.
- Produces: the page reader throws `AppError('BAD_REQUEST', …, 'pageGone')` for HTTP 404 and 410 (all other non-ok statuses stay `'pageUnreadable'`).

- [ ] **Step 1: Failing tests**
  - `settings v5 with onboarding.completed=true migrates to flow 'classic'`; `v5 with currentStep 'profile' or 'email' → 'classic'`; `v5 with currentStep null, 'welcome' or 'claude' and completed=false → 'simple'`; `no file → flow 'simple', attachmentsAsked false`; `v6 keeps flow and attachmentsAsked`; `an unknown flow string → 'simple' unless completed`.
  - `load() rewrites a v5 file as v6` (schemaVersion check in `load` now compares with 6).
  - Page reader: `404 → reason pageGone`, `410 → pageGone`, `500 → pageUnreadable`.
- [ ] **Step 2:** Run `npm test -w server -- settings page-reader` → FAIL.
- [ ] **Step 3:** Implement: bump `DEFAULT_SETTINGS`/`normalize` to 6; `flow` and `attachmentsAsked` normalized as above; `patch` already spreads `onboarding`. In the reader, branch on `response.status()` before the generic `unreadable`.
- [ ] **Step 4:** Run the same tests → PASS; full `npm test -w server` green.
- [ ] **Step 5:** Commit `feat(settings): v6 onboarding flow and attachments question; reader tells a gone page`.

### Task 2: "Still online?" per source

**Files:**
- Create: `server/src/batch/online.ts`
- Test: `server/test/batch-online.test.ts`

**Interfaces:**
- Consumes: `VacancySource.isOnline(sourceId, signal)`; `PageReader.session(signal, deadlineMs, 'background')` → `ReadSession.open(url)`.
- Produces: `export type OnlineResult = 'online' | 'gone' | 'unknown'`; `export async function checkOnline(v: Vacancy, d: { source: VacancySource; reader: PageReader; logger: Logger }, signal: AbortSignal): Promise<OnlineResult>`.

Rules (spec 7.2 step 1):
- `arbeitsagentur` with `sourceId` → `isOnline`; false → `gone`.
- `company` → `v.offline === true` ? `gone` : `online` (the search keeps that flag from the last feed read — no extra request).
- `manual` with `url` (and not `initiative`) → one page read, deadline 25 s: reason `pageGone` → `gone`; final URL's path is `/` or contains `/suche`, `/search`, `/jobs?` with no further path segment after the board's job list → `gone`; page text does not contain the offer title (compare lower-case, letters/digits only, first 40 chars of the title) → `gone`; otherwise `online`.
- `manual` without `url`, or `initiative` → `online`.
- Any other error (network, timeout, `pageUnreadable`) → `unknown`, logged `batch.online_unknown` with `{ source, code }`. The caller treats `unknown` as online.

- [ ] **Step 1: Failing tests** (fake source / fake reader): `AA isOnline false → gone`; `AA throws SOURCE_UNAVAILABLE → unknown`; `company offline flag → gone, no reader call`; `pasted link 404 → gone`; `pasted link redirected to https://board.example/ → gone`; `page without the title → gone`; `page with the title in different case and punctuation → online`; `reader timeout → unknown`; `text-only card → online, no reader call`; `initiative card with url → online`.
- [ ] **Step 2:** Run `npm test -w server -- batch-online` → FAIL.
- [ ] **Step 3:** Implement `checkOnline` in `server/src/batch/online.ts`; always `close()` the session in `finally`.
- [ ] **Step 4:** Tests → PASS.
- [ ] **Step 5:** Commit `feat(batch): still-online check per source`.

### Task 3: Batch store and job

**Files:**
- Create: `shared/types/batch.d.ts` (export from `shared/types/index.d.ts`), `server/src/batch/store.ts`, `server/src/batch/job.ts`
- Modify: `server/src/data/paths.ts` (`batchFile: path.join(root, 'batch.json')`), `server/src/data/health.ts` (`dataIsNewer` also checks `batchFile` against `BATCH_SCHEMA_VERSION`), `server/src/research/job.ts` (add `whenDone(vacancyId): Promise<void>`)
- Test: `server/test/batch-job.test.ts`, `server/test/batch-store.test.ts`

**Interfaces:**
- Produces (shared):
  ```ts
  export type BatchItemState = 'waiting' | 'checking' | 'researching' | 'writing' | 'ready' | 'offline' | 'failed' | 'skipped' | 'sent';
  export interface BatchItem { vacancyId: string; state: BatchItemState; applicationId: string | null; error: ErrorCode | null; note: 'englishBelowB2' | null; force?: boolean }
  export interface Batch { schemaVersion: 1; id: string; createdAt: string; items: BatchItem[]; paused: null | 'stopped' | ErrorCode }
  export interface BatchView { batch: (Batch & { running: boolean }) | null }
  ```
- Produces (server): `BATCH_SCHEMA_VERSION = 1`; `BATCH_LIMIT = 10`; `class BatchStore { get(): Batch | null; save(b: Batch): void; remove(): void }` (atomic JSON, corrupt file → set aside like other stores, treated as no batch);
  `class BatchJob { init(): void; view(): BatchView; add(vacancyIds: string[]): BatchView; stop(): void; resume(): BatchView; skip(vacancyId: string): BatchView; clear(): BatchView; retry(vacancyId: string): BatchView; createAnyway(vacancyId: string): BatchView; running(): boolean; whenIdle(): Promise<void> }`.
- Consumes: `checkOnline` (Task 2); `ResearchJob.enqueue` + new `ResearchJob.whenDone(vacancyId)` (resolves when that card is neither waiting nor running); `ApplicationJob.start({ kind: 'create', vacancyId, language })`, `.state()`, `.whenIdle()`; `ApplicationStore.editableByVacancy`; `VacancyStore.get/require/update/readText`; `detectLanguage`, `englishBelowB2`; `assertPackageReady`.

Behaviour (spec 7.2–7.3):
- `add`: `assertPackageReady(profile)` first; ids already in the batch are ignored; unknown/hidden ids → 400 `BAD_REQUEST`; more than `BATCH_LIMIT` items in waiting/checking/researching/writing after adding → `AppError('CONFLICT', …, 'batchFull')`, nothing added. No batch yet → a new one. Then the loop runs if not paused by `'stopped'` (a paused-by-error batch stays paused until `resume`).
- Per item, in order: card gone or hidden → `skipped`. `checking`: skipped when `force`; `gone` → card `status: 'favorite'`, `offline: true`, item `offline`. Card `new` → `favorite`. `researching`: when `card.research` is absent or `failed` → `enqueue` and `await whenDone`; a research failure does not fail the item. `writing`: an editable package for the card exists → reuse its id; else wait `applicationJob.whenIdle()` while its state is `running`, then `start` create with `detectLanguage(text)`, await idle, read `state()`: `done` → `ready` with `applicationId`; `failed` → `failed` with the code; `cancelled` caused by a manual start (see below) → back to `waiting`, same position. `note: 'englishBelowB2'` when the language is `en` and `englishBelowB2(profile.sections.languages.data.items)`.
- Stopping codes `LLM_LIMIT`, `LLM_NOT_CHOSEN`, `LLM_NOT_LOGGED_IN`, `LLM_NOT_INSTALLED` (from research's AI step or the package): the item goes back to `waiting` with `error` set, `paused = code`, loop ends. `resume` clears `paused` and errors of waiting items.
- `stop`: `paused = 'stopped'`; the current step finishes, its item lands in its result state, the next stays `waiting`.
- **Manual actions first** (Claude's call, recorded here): `ApplicationJob.start` for a request that does not come from the batch while a batch-owned create runs cancels that create and starts the manual one; the batch item returns to `waiting` and runs again later. Implement with an `owner: 'batch' | 'person'` field on `JobRequest` (default `'person'`) and `ApplicationJob.cancel()` + `whenIdle()` inside `start` for that one case. It wastes at most one package's AI calls; the web's job polling stays unchanged.
- `init`: a batch on disk with an item in `checking|researching|writing` → that item back to `waiting`, loop starts (unless `paused`). Steps are safe to repeat (research present is skipped, an editable package is reused).
- `view`: for `ready` items whose package is now `sent`/`submitted` → `sent`; whose package is gone → `skipped`. The batch file stays after the last item is done, so the review page can show its summary and the offline/failed lists: `clear()` (the summary's **Done**) removes it when no item is waiting, running or ready (else 409 `batchRunning`), and `add` on a batch with none of those starts a fresh one. (Deviation from spec 7.3 "removed when the queue is empty": otherwise the summary and the gone/failed lists would vanish before the person sees them.)
- `retry` (failed → waiting), `createAnyway` (offline → waiting with `force: true`), `skip` (ready|failed|offline|waiting → skipped).

- [ ] **Step 1: Failing tests** (fake research job, fake application job, real stores on a temp dir):
  - `three offers → each ready in tick order, one package each, language from text`
  - `gone offer → offline item, card favorite+offline, no research or package call`
  - `hidden while waiting → skipped, no calls` (Review Focus 1)
  - `editable package already there → reused, ready, no create call` (Review Focus 2)
  - `package job failed with LLM_BAD_OUTPUT → failed item, next one goes on`
  - `LLM_LIMIT on item 2 → items 2–3 waiting, paused LLM_LIMIT; resume continues` and the same for `LLM_NOT_CHOSEN`, `LLM_NOT_LOGGED_IN`, `LLM_NOT_INSTALLED` (Review Focus 4)
  - `stop → current item finishes, rest waiting; resume continues`
  - `restart with an item in writing → that item runs again, reuses the package created before the restart`
  - `add while running → appended at the end`; `add making 11 active → batchFull, nothing added`; `add with profile not ready → PROFILE_NOT_READY`
  - `manual create during a batch create → manual one runs, batch item back to waiting and ready later`
  - `english offer with German-only profile → note englishBelowB2`
  - `view: sent package → sent; deleted package → skipped`; `clear after all finished → batch removed`; `clear while one is waiting → batchRunning`; `add after all finished → fresh batch`
  - `newer batch.json (schemaVersion 2) → dataIsNewer true` (in `server/test/data-health.test.ts`)
- [ ] **Step 2:** Run `npm test -w server -- batch-job batch-store data-health` → FAIL.
- [ ] **Step 3:** Implement store, job, `ResearchJob.whenDone`, `JobRequest.owner`, paths and health change.
- [ ] **Step 4:** Tests → PASS; full server suite green.
- [ ] **Step 5:** Commit `feat(batch): batch queue that prepares packages one by one and survives a restart`.

### Task 4: Batch API and wiring

**Files:**
- Create: `server/src/batch/routes.ts`
- Modify: `server/src/app.ts` (register routes; update `busy` returns `'package'` while `batchJob.running()`), `server/src/index.ts` (create `BatchJob` after `ApplicationJob`, `init()` unless `newerData`, `abortAll` stops it), `server/src/backup/routes.ts` (restore refuses while the batch runs, `restoreRunning`-style answer `batchRunning`; after a restore `batchStore.remove()`), `web/src/api.ts`
- Test: `server/test/batch-api.test.ts`, `server/test/backup-api.test.ts` (add case)

**Interfaces:**
- Produces routes (all answer `BatchView`): `GET /api/batch`; `POST /api/batch` body `{ vacancyIds: string[] }` (1–10 ids, pattern as `idParams`); `POST /api/batch/stop`; `POST /api/batch/resume`; `POST /api/batch/clear`; `POST /api/batch/items/:vacancyId/skip|retry|create-anyway`. All POSTs call `activity.refuseDuringRestore()` first.
- Produces web: `api.batch()`, `api.startBatch(ids)`, `api.stopBatch()`, `api.resumeBatch()`, `api.clearBatch()`, `api.batchItem(vacancyId, action: 'skip' | 'retry' | 'create-anyway')`.
- Error reasons `batchFull`, `batchRunning` added to `errors.reasons` in all 6 locales.

- [ ] **Step 1: Failing tests:** `POST /api/batch with 2 ids → 200, items waiting`; `11 ids → 400 schema`; `GET after the run → ready items`; `restore while running → 409 batchRunning`; `restore after the batch → batch.json gone` (Review Focus 3); `update busy → 'package' while running`; `the transfer/backup zip has no batch.json`; `package sent via /send → GET shows sent` (Review Focus 5).
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement routes and wiring.
- [ ] **Step 4:** Server suite + typecheck green.
- [ ] **Step 5:** Commit `feat(batch): API, restore/update guards, web client`.

### Task 5: "All correct" for every section at once

**Files:**
- Modify: `server/src/profile/routes.ts`, `web/src/api.ts`
- Test: `server/test/profile-api.test.ts`

**Interfaces:**
- Produces: `POST /api/profile/confirm-all` body `{ wishes: WishesData }` (same schema as the wishes section body) → `ProfileView`. Saves `wishes`, sets `confirmedAt` (and clears `aiFields`) on every section in `SECTION_IDS` exactly as the per-section confirm does, sets `wizard.completedAt` when null. Pending `cvProposals` stay untouched.
- Produces web: `api.confirmAll(wishes: WishesData)`.

- [ ] **Step 1: Failing tests:** `confirm-all → readiness.missing empty, wishes saved, wizard.completedAt set`; `aiFields cleared on all sections`; `invalid wishes → 400 and nothing confirmed`; `cvProposals kept`.
- [ ] **Step 2–4:** Run → FAIL, implement (reuse `confirmSection`/`withSection`), PASS.
- [ ] **Step 5:** Commit `feat(profile): confirm all sections with the wishes in one step`.

### Task 6: Simple welcome flow

**Files:**
- Create: `web/src/onboarding/steps/CvStep.tsx`, `web/src/onboarding/steps/ReadStep.tsx`, `web/src/onboarding/steps/StoryStep.tsx`, `web/src/onboarding/simpleSteps.test.tsx`
- Modify: `web/src/onboarding/steps.ts` (export `CLASSIC_STEPS` = today's list and `SIMPLE_STEPS` in `SIMPLE_STEP_ORDER`), `web/src/onboarding/OnboardingWizard.tsx` (picks the list by `settings.onboarding.flow`), `web/src/onboarding/steps/DoneStep.tsx` (simple flow: `api.startSearch()` then `#/vacancies`; a start error is shown on Offers, not blocking), locales ×6, `server/test/settings.test.ts` (sync test: `SIMPLE_STEPS` ids = `SIMPLE_STEP_ORDER`)

**Interfaces:**
- Consumes: `CvUpload` (`onDone`), `SectionCard` (inline editor for "Change"), `api.similarTitles`, `api.confirmAll` (Task 5), the existing follow-up questions call, `api.structureStories`, `api.saveStory`.

Behaviour (spec section 6):
- `cv`: `CvUpload`; "I have no CV" → sets `flow: 'classic'` and `currentStep: 'profile'` (today's wizard).
- `read`: one card per section line as in the spec's sketch (name · city · email; counts + latest entry; skills count + languages); **Change** shows that `SectionCard` inline, saving returns to the summary. Unsure fields: every section with non-empty `aiFields` is named in "Please look at: …" above the button. Wishes: job titles — when empty, the first 3 of `api.similarTitles()` pre-filled (failure or `WISHES_INCOMPLETE` → empty field, no error); place — `personal.city`, radius 25, "also remote" off; editable chips/inputs. **All correct** → `api.confirmAll(wishes)`; disabled while job titles or place are empty.
- `story`: ask follow-ups once (saved questions are reused on reload); show the first question, textarea, no Skip; answer → `structureStories([{ questionId, answer }])`; the resulting story shown with **Yes, this is true** (`saveStory(id, { …story, disclosure: 'ok', confirmed: true })`) and **Change** (inline text edit, then the same save). Then the second question with **Skip**. Next is possible only after one story is confirmed.
- `done`: as above; mailbox, documents and photo are not asked.

- [ ] **Step 1: Failing tests:** `simple flow shows 6 steps, classic flow unchanged`; `no CV → classic wizard step`; `read: All correct calls confirmAll with pre-filled titles and city`; `read: Change → section editor, save → back to the summary`; `read: unsure sections listed`; `read: similarTitles fails → empty titles, button disabled`; `story: first question has no Skip, Yes this is true confirms the story, second question can be skipped`; `done: starts the search and opens #/vacancies`.
- [ ] **Step 2–4:** Run `npm test -w web -- simpleSteps OnboardingWizard` → FAIL, implement, PASS.
- [ ] **Step 5:** Visual check (memory: demo copy on temp data, Playwright + Edge) light/dark, 1280/390.
- [ ] **Step 6:** Commit `feat(web): short welcome steps — CV, one summary screen, one story`.

### Task 7: Ticking offers, batch bar and progress line

**Files:**
- Create: `web/src/batch/BatchContext.tsx` (polls `api.batch()` every 2 s while running, 15 s otherwise), `web/src/batch/BatchBar.tsx`, `web/src/batch/BatchProgress.tsx`, `web/src/batch/AttachmentsQuestion.tsx`, `web/src/batch/batch.test.tsx`
- Modify: `web/src/vacancies/VacancyCard.tsx` (checkbox on New and Favourites cards without an editable or submitted package; card menu "Prepare application"), `web/src/vacancies/VacancyList.tsx`, `web/src/pages/VacanciesPage.tsx`, `web/src/components/Layout.tsx` (progress line under the top menu), locales ×6

**Interfaces:**
- Consumes: Task 4 web API; `settings.onboarding.attachmentsAsked`; `DocumentsEditor` for the attachments question.
- Produces: `useBatch(): { view: BatchView; refresh(): Promise<void> }`.

Behaviour (spec 7.1, 7.4): bar "Prepare applications (N) · Clear" with ≥1 ticked; N > 10 or N + active > 10 → button disabled with the limit text. Before the first start: profile not ready → existing readiness message; `attachmentsAsked` false and no document with `attachAlways` → `AttachmentsQuestion` ("Attach documents to every application?" with `DocumentsEditor` / "Not now"), both set `attachmentsAsked: true`. Progress line while running: "Preparing applications: X of N · ready R" with **Review now** (`#/review`) and **Stop**; paused by an error → the error's existing text + **Continue**; paused by Stop → **Continue**.

- [ ] **Step 1: Failing tests:** `ticking 2 shows the bar with (2)`; `11 ticked → disabled with the limit text`; `first start asks about attachments once`; `Not now remembers`; `progress line counts and Review now link`; `LLM_LIMIT pause shows Continue`; `card with an editable package has no checkbox`; `card menu Prepare application starts a batch of one`.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Visual check light/dark, 1280/390.
- [ ] **Step 6:** Commit `feat(web): tick offers and prepare them as a batch`.

### Task 8: Review queue

**Files:**
- Create: `web/src/pages/ReviewPage.tsx`, `web/src/pages/ReviewPage.test.tsx`
- Modify: `web/src/App.tsx` (route `review`), `web/src/types.ts` (`Route`), `web/src/applications/ApplicationEditor.tsx` ("Back to the queue" when opened with `?from=review`), locales ×6

**Interfaces:**
- Consumes: `useBatch` (Task 7), `api.getApplication`, `PreviewFrame`, `SendDialog` (`id`, `onSent`, `onClose`, `onStale`, `autoRecipient`), `MailWizard`, `ContactDialog`, `PersonalDataWarning`, `AutoAddressWarning`, `api.approveApplication`, `api.markSubmitted` (existing `/submitted`), `api.batchItem`.

Behaviour (spec section 8): first `ready` item in batch order; header "Application X of N · company — title"; large letter preview with CV/attachments tabs; recipient line with the automatic-address warning; captcha line only for Arbeitsagentur offers without a contact email. **Send**: approve, then `SendDialog`; no mailbox connected → `MailWizard` inline first, then the dialog; after `onSent` the next ready item opens. No employer email → Send unavailable, **Mark as submitted on the website** + offer link. Letter longer than one page → Send unavailable, **Edit** shown. **Edit** → `#/applications/<id>?from=review`. **Skip** → `api.batchItem(id, 'skip')`. Below: "No longer online (N)" with Hide (`existing vacancy status route → hidden`) / Create anyway, "Could not prepare (N)" with reason + Try again, `englishBelowB2` warning with Edit. `onStale` or a package already sent → reload the view (Review Focus 5). Empty: "All done: S sent, K skipped" with links and **Done** (`api.clearBatch()`).

- [ ] **Step 1: Failing tests:** `shows the first ready package`; `Send approves, sends and opens the next`; `no mailbox → mail wizard first`; `no employer email → Mark as submitted`; `two-page letter → Edit instead of Send`; `Skip moves on and is counted at the end`; `Edit → editor with Back to the queue`; `captcha line opens ContactDialog and refreshes the preview`; `offline list Hide / Create anyway`; `package sent elsewhere → not offered again`; `all done summary`.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Visual check light/dark, 1280/390.
- [ ] **Step 6:** Commit `feat(web): review prepared applications one by one`.

### Task 9: e2e, documents, version 0.16.0

**Files:**
- Modify: `e2e/app.spec.ts` (new test), `e2e/fixtures/*` (one test page that answers 404 for the gone offer), `README.md`, `CHANGELOG.md`, `docs/privacy.html` (only if wording about what is read changes: the online check reads pasted links again — add one sentence, date 2026-…), version 0.16.0 in all `package.json` files

- [ ] **Step 1: e2e** (fake AI + fake mail, fresh data dir): new person with a CV → All correct → one story confirmed → first search → tick 3 offers (one gone) → queue → Send 1, Skip 1 → Applications shows 1 sent and 1 draft, Offers shows 1 in "No longer online". Run `npm run e2e` → PASS (all existing e2e green too).
- [ ] **Step 2:** README "start in 5 steps" updated to the new flow; CHANGELOG 0.16.0; version bump; `npm run typecheck && npm run lint && npm test && npm run e2e` green; `npm audit --omit=dev` 0.
- [ ] **Step 3:** Commit `chore: 0.16.0 — simpler start and batch applications`.

After the tasks: final review of the whole branch (opus) → acceptance with Robert on a separate data copy → `bp-release` (stops for "так" before install and publishing).
