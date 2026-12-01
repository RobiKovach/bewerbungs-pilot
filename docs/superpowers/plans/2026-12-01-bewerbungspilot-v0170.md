# BewerbungsPilot 0.17.0 "Less by hand" Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Point out favourites removed from the board with a one-click way to hide them, and find most employer contacts on the company's own site without the captcha.

**Architecture:** Server: better domain guesses in `research/links.ts`; vacancies schema 7 (`offlineHow`, `offlineKept`); the search job's stale step also checks pasted-link favourites with the batch's page check; the status route enqueues company research when an offer becomes a favourite (setting, default on); a one-time re-try marker. Web: a yellow block on the Vacancies page and a yellow line on the card.

**Tech Stack:** TypeScript, Fastify, React, vitest, Playwright (existing). No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-01-bewerbungspilot-v0170-design.md`

Branch: `chore/0.16.2` (carries the 0.16.2 fixes, commit `37d7629`); version 0.17.0 is set in Task 6.

## Global Constraints

- No new dependencies. Anything installed must be ≥ 14 days old (`npm install --before=<today−14>`).
- Every user text in 6 languages (uk, en, de, ru, pl, ro); `npm run i18n:check` green; no AI-helper names in generic texts.
- Hide = the existing `hidden` status with its undo; nothing is deleted.
- Offers with a sent/submitted application (`submittedOf(p) !== null` for any of its packages) are never offered for hiding.
- A contact the person typed or saved is never overwritten; auto values only into empty fields with `contactAuto` marks.
- A first-word guessed site is accepted only when its Impressum (or, with no Impressum link, its home page) passes `nameOnPage(company, text)` with the whole company name.
- Pasted-link checks: at most 10 per search run, background reader lane, `unknown` changes nothing.
- No live websites in unit tests.

## Review Focus

1. A first-word site of another company (e.g. `data.de` for "Data Solutions Müller GmbH", `robotron.de` vs. "Robotron Schwerin GmbH" if its Impressum names another Robotron) — must be rejected; Task 1 pins it with an Impressum naming a different legal entity.
2. A favourite that comes back online after being flagged (AA republished it) — `offline`, `offlineHow` and `offlineKept` all cleared; Task 2 test.
3. Marking a favourite whose research is already queued/running/done — no second enqueue (a second enqueue would restart it); Task 3 test.
4. "Hide all" while one of the listed offers gets an application meanwhile — the server refuses nothing (hiding is allowed), but the web list is computed from current data at click time; Task 5 test that a submitted offer is not in the block.
5. Settings file from 0.16.x without the new switch — reads as on; Task 3 test.

---

### Task 1: Domain guesses from the first word

**Files:**
- Modify: `server/src/research/links.ts` (`guessSlugs`, `websiteCandidates`, `GUESS_SLOTS`)
- Modify: `server/src/research/collect.ts` (step 2: confirmation of a first-word candidate)
- Test: `server/test/research-links.test.ts`, `server/test/research-collect.test.ts`

**Interfaces:**
- Produces: `firstWordSlug(company: string): string` (exported from `links.ts`; `''` when not applicable); `WebsiteCandidate` gains `viaFirstWord?: true`.

- [ ] **Step 1: Failing tests (links)**

```ts
it('first word of a multi-word name is a last guess', () => {
  expect(guessSlugs('secunet Security Networks AG').at(-1)).toBe('secunet');
  expect(firstWordSlug('Robotron Datenbank-Software GmbH')).toBe('robotron');
  expect(firstWordSlug('Strucnamics Engineering GmbH')).toBe('strucnamics');
});
it('no first-word guess for one-word names, short words or generic words', () => {
  for (const n of ['iSAX GmbH', 'ANG GmbH', 'Deutsche Telekom MMS GmbH', 'Data Solutions Müller GmbH', 'Die Software AG']) expect(firstWordSlug(n)).toBe('');
});
it('first-word candidates get a place even when the whole-name slugs fill the guess slots', () => {
  const urls = websiteCandidates({ pageUrl: '', links: [], emails: [], company: 'secunet Security Networks AG', pageFromEmployer: false }).map((c) => c.url);
  expect(urls).toContain('https://www.secunet.de');
  expect(urls).toContain('https://www.secunet.com');
});
```

Generic-word list (exact, lower case): `deutsche, das, die, der, neue, erste, first, the, data, digital, software, media, team, global, smart, best`. Minimum length 4. Not a `DESCRIPTORS` word.

- [ ] **Step 2: Run** `cd server && npx vitest run test/research-links.test.ts` — FAIL (`firstWordSlug` not exported).

- [ ] **Step 3: Implement** `firstWordSlug`; append it to `guessSlugs` output when non-empty and not already present; in `websiteCandidates` build the first-word `.de`/`.com` candidates with `nameCheck: true, viaFirstWord: true` and reserve 2 places for them (`MAX_CANDIDATES` 6 → 8, `GUESS_SLOTS` 4 → 6).

- [ ] **Step 4: Failing tests (collect)** in `research-collect.test.ts` with the existing fake reader:
  - `'a first-word site whose Impressum names the company is the website'` — fake pages: `https://www.secunet.de` → DNS-blocked, `https://www.secunet.com/` home (text "secunet – IT-Sicherheit", link to `/impressum`), `/impressum` text "secunet Security Networks AG, Kurfürstenstraße 58, 45138 Essen"; expect `website === 'https://www.secunet.com'`.
  - `'a first-word site whose Impressum names another company is rejected'` — `/impressum` text "Robotron Schwerin GmbH" for company "Robotron Datenbank-Software GmbH"; expect `website === ''` and no contact from those pages.
  - `'a first-word home page naming the company without Impressum link is not enough when the home page lacks the whole name'` — home "Robotron" only → `website === ''`.

- [ ] **Step 5: Implement** in `collect.ts` step 2: for a candidate with `viaFirstWord`, accept when `nameOnPage(company, home.text)` or the site's Impressum (found via `nextPages(...).find(kind === 'impressum')`) passes `nameOnPage`; otherwise remove both pages as for a rejected guess (same as the one-word branch).

- [ ] **Step 6: Run** `npx vitest run test/research-links.test.ts test/research-collect.test.ts test/research-final-fixes.test.ts test/research-live-gaps.test.ts` — PASS.

- [ ] **Step 7: Live check (not committed):** `npm run check:research -- --company "<name>" --contact-only` for: secunet Security Networks AG, Robotron Datenbank-Software GmbH, Strucnamics Engineering GmbH (now found), PALIGO GmbH, Helm & Walter IT-Solutions GmbH, clicks digital GmbH (still found), Deutsche Telekom MMS GmbH (not found). Record results in the journal.

- [ ] **Step 8: Commit** `feat(research): guess the company site from the first word of its name`

### Task 2: Schema 7 and the daily check of pasted links

**Files:**
- Modify: `shared/types/vacancies.d.ts` (`offlineHow?: 'board' | 'page'`, `offlineKept?: true`), `server/src/vacancies/schema.ts` (version 7, migration 6 → identity, schema properties), `server/src/vacancies/search-job.ts` (step 5), `server/src/index.ts` + `server/test/helpers/app.ts` (wiring)
- Test: `server/test/vacancy-search.test.ts`, `server/test/vacancies-schema*.test.ts` (whichever holds migrations)

**Interfaces:**
- Consumes: `checkOnline(v, deps, signal): Promise<'online'|'gone'|'unknown'>` from `server/src/batch/online.ts`.
- Produces: `SearchJobDeps.online?: (v: Vacancy, signal: AbortSignal) => Promise<OnlineResult>` and `SearchJobDeps.applied?: (vacancyId: string) => boolean`; constant `MAX_PAGE_CHECKS = 10` (exported from `search-job.ts`).

- [ ] **Step 1: Failing tests** in `vacancy-search.test.ts`:
  - `'pasted-link favourites: gone → offline page, online → cleared, unknown → unchanged'` (three manual favourites with URLs; fake `online` returns per id).
  - `'skips initiative, no-url, applied and non-favourite manual offers; at most 10 per run'` (12 eligible → `online` called 10 times; applied one never).
  - `'an AA favourite back online loses offline, offlineHow and offlineKept'`.
  - `'removedByBoard sets offlineHow board'`.
  - schema: a schema-6 file loads unchanged as 7; a card with `offlineHow: 'x'` is invalid.

- [ ] **Step 2: Run** `cd server && npx vitest run test/vacancy-search.test.ts` — FAIL.

- [ ] **Step 3: Implement**: `removedByBoard` sets `offlineHow = 'board'` for favourites; every place that deletes `offline` also deletes `offlineHow` and `offlineKept`; after the AA stale checks, the pasted-link pass (only when `d.online` is given), with `pause(this.pauseMs)` between checks and `isCancel` handling as the AA loop; a thrown error adds no warning. Wire `online: (v, s) => checkOnline(v, { source, reader: wrappedReader, logger }, s)` and `applied: (id) => applications.list().some(...)` (any package of the vacancy with `submittedOf(p) !== null`) in `index.ts` and the test app helper.

- [ ] **Step 4: Run** the same tests + `npm run typecheck` — PASS.

- [ ] **Step 5: Commit** `feat(vacancies): check pasted-link favourites daily; schema 7`

### Task 3: Research when an offer becomes a favourite

**Files:**
- Modify: `shared/types/settings.d.ts` (`vacancies.researchFavorites: boolean`), `server/src/data/settings.ts` (default `true`; missing/not boolean → `true`; patch accepts it), `server/src/vacancies/routes.ts` (status route), `server/src/research/job.ts` (one-time re-try), `server/src/app.ts` (call it after load)
- Test: `server/test/vacancy-api.test.ts`, `server/test/research-job.test.ts`, settings test file

**Interfaces:**
- Consumes: `ResearchJob.enqueue(vacancyId)`.
- Produces: `ResearchJob.retryEmptyOnce(markerFile: string): number` — queues favourites whose `research.state === 'done'`, `research.website === ''` and `contact === null`; writes `{ at }` to `markerFile` (`<data root>/research-retry-0170.json`) and does nothing when the file exists; returns how many were queued.

- [ ] **Step 1: Failing tests**:
  - `'new → favorite enqueues the research once; not when research exists (queued/running/done/failed); not when switched off'`.
  - `'hidden → favorite (AA, compacted) enqueues only after the card is restored'` — enqueue happens after the existing refill branch, on the final card.
  - settings: `'a 0.16 settings file reads researchFavorites as true'`; patch `{ vacancies: { researchFavorites: false } }` persists.
  - `'retryEmptyOnce queues empty finished favourites once'` — second call returns 0; a card with a contact or a website is not queued; a non-favourite is not queued.

- [ ] **Step 2: Run** — FAIL.

- [ ] **Step 3: Implement**: in the status route, after the card is saved with `status === 'favorite'`, `if (settings.vacancies.researchFavorites && !saved.research) d.research.enqueue(id)`; route deps get `researchFavorites: () => boolean`. `retryEmptyOnce` called once in `app.ts` after the stores loaded, never in demo data or the test mode (`BP_DATA_DIR` + fake mail) unless the test passes the marker path itself. Settings page switch in Task 5.

- [ ] **Step 4: Run** server tests for the touched files + typecheck — PASS.

- [ ] **Step 5: Commit** `feat(research): research the company when an offer becomes a favourite`

### Task 4: Keep the warning off ("Лишити")

**Files:**
- Modify: `server/src/vacancies/routes.ts` (new route), `web/src/api.ts`
- Test: `server/test/vacancy-api.test.ts`

**Interfaces:**
- Produces: `POST /api/vacancies/:id/offline-keep` → the card view; 409 `CONFLICT` when the card is not `offline`. Web: `api.vacancies.keepOffline(id): Promise<Vacancy>`.

- [ ] **Step 1: Failing test** `'offline-keep sets offlineKept; 409 on an online card; 404 unknown id'`.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(vacancies): keep a removed favourite without the warning`

### Task 5: Web — warning block, card line, settings switch, contact hint

**Files:**
- Create: `web/src/vacancies/RemovedBlock.tsx`
- Modify: `web/src/pages/VacanciesPage.tsx`, `web/src/vacancies/VacancyCard.tsx`, `web/src/pages/SettingsPage.tsx`, `web/src/types.ts` (re-exported shared types), `web/src/locales/*.json`
- Test: `web/src/vacancies/RemovedBlock.test.tsx`, `web/src/vacancies/VacancyList.test.tsx`, `web/src/pages/SettingsPage.test.tsx`

**Interfaces:**
- Consumes: `api.vacancies.keepOffline`, the existing status call to `hidden` and its undo, the page's submitted map (`SubmittedInfo` per vacancy id).
- Produces: `RemovedBlock({ vacancies, submitted, onHidden })`.

Texts (uk; translate meaning into the other 5): block title `"{{count}} обрані вакансії вже знято з сайту"` (plural forms), `page` items suffixed `"(схоже)"`, button `"Приховати всі ({{count}})"`; card line board `"Цю вакансію знято з сайту."`, page `"Схоже, цю вакансію знято з сайту — відкрийте посилання й перевірте."`, buttons `"Приховати"` / `"Лишити"`; applied offers keep the existing grey badge; settings switch `"Досліджувати фірму, коли додаю вакансію в обрані"` with hint `"Програма сама шукає сайт фірми й контакт. Це один запит до {{ai}} на кожну вакансію."`; AA card with finished research and no contact: `"На сайті фірми контакт не знайдено."` next to the existing "Знайти контакт" button.

- [ ] **Step 1: Failing tests**:
  - `'block lists offline favourites without application and not kept; hide all + undo'`.
  - `'a submitted offline favourite is not in the block and its card has no Hide/Keep line'`.
  - `'card: Keep calls keepOffline and the line disappears; page-check text is the soft one'`.
  - `'no block when nothing qualifies'`.
  - settings: `'switch saves vacancies.researchFavorites'`.
- [ ] **Step 2: Run** `cd web && npx vitest run src/vacancies src/pages/SettingsPage.test.tsx` — FAIL.
- [ ] **Step 3: Implement**; block shown above the favourites list only (not during the welcome steps).
- [ ] **Step 4: Run** web tests + `npm run i18n:check` + `npm run lint` — PASS.
- [ ] **Step 5: Look at it** on a demo copy (memory: BP visual check — temp data, Edge via Playwright, 1280 and 390 px, light and dark).
- [ ] **Step 6: Commit** `feat(web): removed-favourites warning and research switch`

### Task 6: e2e, docs, version 0.17.0

**Files:**
- Modify: `e2e/app.spec.ts`, `README.md`, `CHANGELOG.md`, `docs/privacy.html` (research on favourite = pages of the company site are read; date), all `package.json` versions → `0.17.0`

- [ ] **Step 1: e2e** `'a removed favourite shows the block; Hide all hides it'` (mark a test favourite offline through the test data dir before start).
- [ ] **Step 2: Run** `npm run lint && npm run typecheck && npm run i18n:check && npm test && npm run build && npm run e2e` — all green; `npm audit` — only the known `cross-spawn` dev finding (or 0 if its fix is ≥ 14 days old by then).
- [ ] **Step 3: Commit** `chore: 0.17.0`
- [ ] **Step 4:** Final whole-branch review, then `bp-release` (stops for Robert's "так").
