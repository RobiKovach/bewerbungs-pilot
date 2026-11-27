# BewerbungsPilot "Simpler" (0.16.0) — design

Status: written 2026-11-27 from the brainstorming with Robert (notes: `2026-11-26-bewerbungspilot-simpler-brainstorm-notes.md`).
Approach chosen by Robert: **1 — a batch queue on the server**.

## 1. Intent

Too many clicks; a normal job seeker needs too long to learn the app. Robert knows the flow because he built it; a newcomer
does not. Goal: lower the entry threshold along the whole newcomer path — welcome steps → first offers → applications →
sending — and support the way Robert (and, he expects, most people) actually works: **pick several offers, then send them
as a batch**.

Success: a new person with a CV gets from "install" to "first application sent" with a handful of decisions, no manual
"All correct" on six sections, no separate "Find contact"/"Research the company"/"Create package"/"language"/"Approve"
clicks per offer — and still reads every letter before it leaves.

## 2. Goals, non-goals, anti-goals

Goals
- One screen "Here is what we read" instead of six section reviews; wishes (job titles, city) proposed from the CV.
- The first search starts by itself after the welcome steps.
- Tick several offers → "Prepare applications (N)" → the app prepares each package in the background, one by one.
- A review queue: each prepared package in turn with **Send / Edit / Skip**; after Send the next one opens.
- Things that are not needed yet are asked when they are needed: mailbox at the first send, attachments at the first package.

Non-goals
- No new job sources, no new AI provider, no change to how letters/CVs are written (prompts stay).
- The detailed profile pages, the single-offer flow and every existing button stay — power users keep them.
- No automatic sending, no scheduled sending.

Anti-goals (a failure even if it works)
- **Any letter sent without the person having it on screen first.** Review stays mandatory, one package at a time.
- Solving the Arbeitsagentur captcha automatically, or blocking a package because a contact is behind it.
- A batch that silently dies when the tab is closed or the app restarts.
- AI calls the person did not ask for beyond preparation itself: a batch item costs at most one research call + the package
  calls (Claude's call: Robert asked that the app fetch contacts and facts by itself; the research is that step).

## 3. Constraints

- Existing stack only (Fastify server, React web, `shared/types`); no new npm dependencies.
- Texts in 6 languages (uk/de/ru/ro formal, pl informal, en), no plural keys; German official terms stay German.
- Data schemas change only with a version bump and a migration; an older app must not destroy the new data
  (`data/health.ts` newer-data guard).
- One AI task at a time (`LlmQueue`), one browser reader per kind (0.13.0: separate queues for research and contact).
- Work PC has no SMTP ports and no microphone; everything must be testable with `--fake-llm` / `--fake-mail` in e2e.
- Personal data never in the repo, tests or fixtures (made-up Max Mustermann only).

## 4. Approaches considered

1. **Server-side batch queue (chosen).** The server takes a list of offers and, for each in turn, runs the steps that are
   separate buttons today (still online? → contact and company facts → package). Its state is on disk, so a closed tab or
   a restart continues where it stopped; ready packages wait in the review queue. Most work, most robust.
2. Browser-driven: the page calls the existing endpoints one after another. Quick to build, but closing the tab or a power
   cut stops the batch half way — exactly what background work must not do.
3. Only a single "Prepare application" button now, the batch later. Less risk, but Robert's way of working and the new
   entry would wait for another release.

Robert picked 1 because the batch must survive a closed tab, and the new entry fits in the same release.

## 5. Decided by Robert

- Entry = variant C (section 6); stories: one required + one optional, confirmed on the same screen (variant A).
- Offer no longer online at preparation → **no package**; the offer goes to a "No longer online" list with **Hide** /
  **Create anyway**.
- Contact only behind the Arbeitsagentur captcha → package is created with "Sehr geehrte Damen und Herren"; one optional
  line "Find the contact (captcha)" in the review; never blocking.
- Batch review = **A, one by one**: Send / Edit / Skip; after Send the next package opens directly.
- Mailbox connection moves to the first send; attachments to the first package; photo only in the profile.

## 6. Entry (welcome steps)

Today: welcome → AI helper → 4-step profile wizard (CV → review 6 sections each "All correct" → 3–7 story questions →
documents) → email → done. New:

1. **Welcome** — unchanged.
2. **AI helper** — unchanged (choose, install, sign in).
3. **Your CV** — upload; "Reading your CV…" (existing CV reading, unchanged). "I have no CV" keeps the manual path
   (today's profile wizard) — nobody is locked out.
4. **"Here is what we read"** — one screen:
   ```
   Here is what we read from your CV
   ─────────────────────────────────────────────
   Max Mustermann · Dresden · max@example.com          [Change]
   Education: 2 entries (latest: …)                   [Change]
   Experience: 4 entries (latest: …)                  [Change]
   Skills: 12 · Languages: German C1, English B2      [Change]
   ─────────────────────────────────────────────
   You are looking for:
   Job titles  [Webentwickler ×] [Frontend-Entwickler ×] [+ add]
   Where       [Dresden] within [25 km]   ☐ also remote
   ─────────────────────────────────────────────
                         [ All correct ]
   ```
   - One **All correct** confirms every section (sets each section's `confirmedAt`) and saves the wishes.
   - **Change** opens that section's existing editor inline; after saving it the person comes back here.
   - Fields the AI was unsure about keep the "AI – please check" mark and are listed above the button ("Please look at: …");
     All correct still works (the person decided).
   - Job titles: proposed by the existing "similar titles" task (0.14.0) from the CV (past jobs, degree, skills), at most 3
     pre-filled; city and radius from the address in the CV (no AI). Editable right there.
5. **One story, required; a second one optional** (Robert, 2026-11-27: variant A). The rule "a package needs one
   confirmed story that may be told" (`assertPackageReady`) stays — letters tell what the person did, not the CV.
   - The first existing story question is shown; the person answers in a few sentences (no Skip on this one).
   - The existing story structuring (`/api/profile/stories/structure`) turns the answer into a story, shown on the same
     screen with **Yes, this is true** (confirms it, disclosure "may be told") and **Change** (edit the text inline).
   - Then the second question with **Skip**; answered → same structuring and confirmation.
6. **Done** → the app starts the first search by itself and opens Offers with the search progress.

Removed from the welcome steps: mailbox (→ first send), documents/attachments (→ first package), photo (→ profile only).
People who already finished the welcome steps see no change.

## 7. Batch preparation

### 7.1 Starting it
- On Offers (tabs New and Favourites) each card gets a checkbox. With ≥1 ticked a bar appears at the bottom:
  **Prepare applications (N)** · Clear. Maximum 10 per batch (Robert, 2026-11-27; AI allowance); more ticked → the button says so. Adding to a running batch also stops at 10 waiting or running items.
- A single card's menu also has **Prepare application** — a batch of one, same path.
- Before the first batch: if the profile is not ready (sections not confirmed) the existing readiness message appears;
  if no attachment was ever chosen, one question "Attach documents to every application?" with the existing document
  picker (or "Not now") — asked once, remembered.
- Language: taken from the offer text (existing language detection; German if unsure). No question.

### 7.2 What the server does per offer (in order)
1. **Still online?** Arbeitsagentur: existing `isOnline(sourceId)`. Company feeds: the offer is still in the last feed read.
   Pasted links: the safe page reader opens the link; a 404/410, a redirect to the board's home or search page, or a page
   without the offer's title counts as gone. Manual text without a link and initiative cards: always online.
   Not online → step ends: no package, the offer gets `offline` and lands in "No longer online".
   A check that fails for technical reasons (network) → treated as online, noted in the log.
2. **Mark favourite** (if it was New).
3. **Contact and company facts**: run the existing company research for this offer if it has none yet — for every
   source, Arbeitsagentur included (one AI call; Claude's call, see anti-goals) (it fills empty
   contact fields, marks them `contactAuto`). Arbeitsagentur offers whose contact is only behind the captcha keep an empty
   contact. The captcha window is **never** opened by the batch.
4. **Package**: the existing `ApplicationJob` "create" with the detected language. A package that fails (AI error, limit)
   → the item becomes "Could not prepare" with the reason and **Try again**; the batch goes on with the next offer.
   An AI limit (`LLM_LIMIT`) stops the rest of the batch: remaining items stay "Waiting" with the limit message and
   **Continue** (same rule as the search's scoring stop).
5. The package is **not** approved by the batch. It waits in the review queue.

One offer at a time; the order is the order the person ticked.

**Manual actions first** (Claude's call): while the batch runs, anything the person starts by hand in the package job
(Edit → "Ask the AI", "Create again", the single-offer "Create package") goes first: the batch waits between its steps
until the package job is idle, then continues. The person never sees `packageBusy` because of the batch.

**Gone offers** (Claude's call): an offer the batch finds gone is made Favourite + `offline` (the person chose it), not
moved to `stale` like the search does with New offers — so "Create anyway" works with the existing package job. After the
batch is cleared it simply stays in Favourites with the existing "removed from the board" mark; nothing else to keep.
Failed items likewise stay Favourites; the "Could not prepare" list exists only while the batch exists.

**Language** (Claude's call): the detected language is used; if it is English and the profile has no English at B2 or
better, the review shows the existing `englishBelowB2` warning on that item with **Edit** → "Create again in German". Research and package creation keep their own queues;
the batch waits for each step to finish before the next.

### 7.3 State on disk
`batch.json` in the data folder (new file, schema 1):
```
{ schemaVersion: 1, id, createdAt, items: [ { vacancyId, state, applicationId|null, error|null, note|null } ] }
```
`state`: waiting → checking → researching → writing → ready | offline | failed | skipped | sent.
- On app start a batch in a running state continues with that item from step 1 (steps are safe to repeat: research of a
  card that has research is skipped, a package already created for this item is reused).
- One batch at a time. A new "Prepare applications" while one runs **adds** the new offers to its end (no second batch).
- Finished items stay until the review queue is empty; then the batch file is removed.
- Backups and the transfer file: `batch.json` is **not** carried (it describes work in progress on this PC).

### 7.4 Progress
A line under the top menu on every page while the batch runs: "Preparing applications: 3 of 5 · ready 2" with
**Review now** (opens the queue at the first ready package) and **Stop** (the current step finishes; the rest goes back
to "Waiting"; Continue resumes). The Offers bar shows the same counts.

## 8. Review queue (one by one)

Page `#/review`. Shows ready packages in batch order, one at a time:
```
Application 2 of 5 · Akkodis Germany Tech Experts GmbH — KI Softwareentwickler (m/w/d)
┌──────────────────────────────────────────────┐
│ [letter preview, large]   [CV] [Attachments] │
└──────────────────────────────────────────────┘
To: jobs@akkodis.example · found automatically – please check     [Change]
⚠ Contact only behind the Arbeitsagentur check: Find the contact (captcha)   (only when it applies)
        [ Send ]     [ Edit ]     [ Skip ]                    1 not online · 1 could not prepare
```
- **Send** = Approve + the existing send dialog in one step: the email text is shown and editable as today, with a copy to
  the person (BCC). First send ever and no mailbox connected → the existing mailbox setup opens inline, then the send
  continues. After a successful send the next ready package opens directly.
- No e-mail address for the employer (Claude's call): **Send** is unavailable; the item shows **Mark as submitted on the
  website** with the offer link (existing "submitted" status) and, for Arbeitsagentur offers, the captcha line as the way
  to an address. Once an address is saved, Send comes back.
- **Edit** opens the existing package editor; "Back to the queue" returns to the same item.
- **Skip** leaves the package as a draft on Applications and moves on; skipped items are listed at the end ("2 skipped —
  open").
- The "Find the contact (captcha)" line opens the existing "Find contact" window; after saving the letter's salutation and
  address are rebuilt (existing behaviour) and the preview refreshes.
- Personal-data warnings, the one-page rule and the automatic-address warning appear exactly as in the editor today; Send
  is not possible while the letter is longer than one page (existing rule) — the item shows **Edit** instead.
- Below the queue: "No longer online (N)" with **Hide** / **Create anyway** per offer, and "Could not prepare (N)" with the
  reason and **Try again**.
- When the queue is empty: "All done: 4 sent, 1 skipped" with links to Applications and Offers.

## 9. Things that are not built

- No bulk "send all", no auto-approve, no timed sending.
- No change to the AI prompts, the CV layout or the letter rules.
- The single-offer path (Favourites → Create package → language → Approve → Send) stays as it is.

## 10. Data and compatibility

- Profile: no schema change (All correct sets the existing `confirmedAt`; wishes use the existing fields).
- Settings: new `onboarding.flow: 'classic' | 'simple'` (people who finished the old welcome steps keep 'classic' — no change
  for them) and `attachmentsAsked: boolean`. Settings schema version +1 with migration.
- Vacancies/packages: no schema change; `offline` already exists.
- New file `batch.json` (7.3) with the newer-data guard.

## 11. Testing

- Server: batch state machine (each transition, restart in every state, stop/continue, LLM_LIMIT stop, add while
  running, offline/failed/skip), the "still online" check per source (AA, feed, pasted link: 404, redirect home, title
  missing, network error).
- Web: "Here is what we read" (All correct confirms all sections, Change returns, unsure-field list), checkbox bar and
  10-limit, progress line, review queue (send → next, skip, edit → back, captcha line, mailbox-at-first-send, website
  application, one-page rule).
- e2e (fake AI + fake mail): new person with a CV → All correct → first search → tick 3 offers (one gone) → queue → send 1,
  skip 1 → Applications shows 1 sent, 1 draft, 1 offer in "No longer online".
- Visual check light/dark, 1280/390.

## 12. Left to the builder

- Exact component split, endpoint names and the batch file location within the data folder.
- How the "still online" check for pasted links reuses the safe page reader (one read, shared with research when both run).
- Whether the review page reuses the editor's preview component or a lighter one.
- Wording of texts (plain, short; the app's existing tone).
