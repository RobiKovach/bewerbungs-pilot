# BewerbungsPilot 0.17.0 "Less by hand" — design

Status: written 2026-12-01 from the brainstorming with Robert. Two of his daily pains, one version.
Decisions by Robert: the stale-offer proposal "все так"; contact — **variant 1** (a general company address from the
company's own site is good enough; the captcha only where nothing was found).

## 1. Intent

**A. Stale offers.** A favourite that the board has removed stays among the favourites with a small grey badge
("знято з сайту"); nothing tells the person or offers to clear it away. Pasted links are never checked at all (only at
"Підготувати заявку"). Robert keeps finding dead offers by hand.
Live data 2026-12-01: 9 of 24 favourites are `offline`; 7 of those already have a sent/submitted application, only 2
are really dead and unapplied.

**B. Contact.** Robert presses "Знайти контакт" again and again; after the captcha the AA page often shows only a link
to the employer's site, and the app then finds nothing. Cause found: the company site is found only by guessing the
domain from the **whole** name (`secunet-security-networks.de` …), never `secunet.com`. Measured on 7 real favourites
without a contact: 3 found (PALIGO, Helm & Walter, clicks digital — each with e-mail and phone), 4 not (secunet,
Robotron, Strucnamics, Telekom MMS); for 3 of the 4 the site is the first word of the name. Given `secunet.com`, the
contact pages gave e-mail, phone and address in 16 s.

Success: dead favourites are pointed out with a one-click way to clear them; most AA favourites get a contact without
the person pressing anything; the captcha is needed only where the site gave nothing.

## 2. Goals, non-goals, anti-goals

Goals
- A1 A clear warning for favourites removed from the board: a yellow block on the Vacancies page ("N обраних вакансій уже
  знято з сайту" + list + "Приховати всі") and a yellow line on the card with "Приховати" / "Лишити".
- A2 Offers with a sent/submitted application are never offered for hiding (they are needed for status, follow-up,
  Nachweis); they only show "знято з сайту" where they appear.
- A3 Hide, not delete — the existing hidden state with its undo.
- A4 Pasted-link favourites are checked once a day too; their text is softer ("схоже, вакансію знято — перевір") and
  nothing is hidden by itself.
- B1 Domain guesses also from the first word of the name, accepted only when the site's Impressum names the company.
- B2 When an offer becomes a favourite, the company research starts by itself in the background (no captcha); its
  contact goes into empty fields only, marked "знайдено автоматично — перевір" (as since 0.13.0).
- B3 "Знайти контакт" and the captcha stay for the offers where nothing was found.

Non-goals
- No search engine for company sites (Telekom MMS `t-systems-mms.com` stays a captcha case).
- No change to the captcha window, to how letters are written, to the batch flow.
- No automatic deletion of anything.

Anti-goals (a failure even if it "works")
- A wrong company's site accepted as the employer's (a contact of another firm in a real letter).
- A live offer hidden or flagged as dead by itself.
- A contact the person typed or saved overwritten.
- Many AI calls in the background that eat a free ChatGPT allowance without the person noticing.

## 3. Approaches

A (stale)
- **A-1 (chosen):** keep the existing `offline` mark from the search, add the warning UI and a daily check of pasted
  links. Small; uses what exists.
- A-2: check every favourite on every page open. Rejected: many requests, slow page, the AA API politeness.
- A-3: move removed favourites to "stale" automatically. Rejected: Robert wants to be asked; applied ones must stay.

B (contact)
- **B-1 (chosen):** better site guessing + start the existing research when an offer becomes a favourite. The batch
  (0.16.0) already researches before each package, so it improves with the guessing for free.
- B-2: search the web for the company site. Rejected: Google's terms; other engines' terms for a distributed app
  unclear; adds a service.
- B-3: keep the captcha as the main way and only improve link following. Rejected: Robert chose variant 1.

## 4. Design

### A. Stale offers

A.1 Data. Vacancy keeps `offline?: true` (0.13.4). New optional fields:
- `offlineHow?: 'board' | 'page'` — `board`: the AA API or the company feed says it is gone (certain); `page`: our own
  page check of a pasted link (a guess). Absent on old data = `board`.
- `offlineKept?: true` — the person pressed "Лишити"; the warning is not shown for this offer any more. Cleared when the
  offer comes back online (with `offline`).
Vacancies schema version +1 with a migration that changes nothing in existing records.

A.2 Daily check of pasted links. After the daily (and the manual) search: favourites with `source: 'manual'`, a URL,
not an initiative, and no sent/submitted application are checked with the same page check as the batch
(`batch/online.ts` `pastedLink`: landing on a listing / the title missing on the page = gone; 404/410 = gone). At most
10 per run, one at a time, the background reader lane. `gone` → `offline: true, offlineHow: 'page'`; `online` → both
removed; `unknown` → nothing changes. A check failure is never shown as an error.

A.3 Vacancies page. Above the favourites tab content, when at least one favourite is `offline`, not `offlineKept`, and
has no sent/submitted application: a yellow block
"2 обрані вакансії вже знято з сайту" (count; `page` ones counted as "схоже, знято"), the list (company — title, each a
link to the card), and "Приховати всі (N)". Hiding uses the existing hidden state; one "Скасувати" brings all of them
back. The block is not shown during the welcome steps.

A.4 Card. Instead of the grey badge for those offers: a yellow line "Цю вакансію знято з сайту" (`page`: "Схоже, цю
вакансію знято з сайту — відкрий посилання й перевір") with "Приховати" and "Лишити". An offer with a sent/submitted
application keeps only a neutral badge "знято з сайту" (no buttons) — in "Обрані" and in "Подано".

A.5 Texts in 6 languages; the `{{ai}}`-free check stays green.

### B. Contact

B.1 Guessing. `guessSlugs` gains the first word of the core name as a last slug when the name has more than one word
and the word has ≥ 4 characters and is not a descriptor or a generic word (list: "deutsche", "das", "die", "der",
"neue", "erste", "first", "the", "data", "digital", "software", "it", "media"…, settled by the builder). Its candidates
(`.de`, `.com`) get a place even when the whole-name slugs fill the guess slots (the slots grow from 4 to 6 if needed;
guesses that do not resolve cost ~0.1 s each). A first-word site is accepted only when its **Impressum** (or, without
an Impressum link, its home page) contains the whole company name by `nameOnPage` — the same strict test as now; a
home page alone never confirms it. Real check: secunet, Robotron, Strucnamics found; the 3 that work today still found.

B.2 Research when an offer becomes a favourite. `POST /api/vacancies/:id/status` → `favorite`: if the card has no
research (`null`) the research job enqueues it (same queue, one at a time, background lane). Its AI summary is the
existing company research (facts for the letter, flags) — one AI call per favourite, as the batch already does.
Contact merge unchanged: empty fields only, `contactAuto` marks, the person's contact never overwritten.
Settings switch "Досліджувати фірму, коли додаю вакансію в обрані" (on by default) under the vacancies settings, so a
person on a tight AI allowance can turn it off.

B.3 One re-try for old results. Once after the update: favourites whose research is `done` with an empty `website` and
no contact are queued again (a marker in the data root makes it run only once). Robert's secunet card gets its contact
this way.

B.4 "Знайти контакт" unchanged; the link after the captcha benefits from B.1. The card's contact block, when the
research found a contact, already shows it with "знайдено автоматично"; when it found none for an AA offer, the card
says "На сайті фірми контакт не знайдено — Знайти контакт (капча)".

## 5. Left to the builder
- Exact generic-word list for B.1, exact slot numbers.
- Where the settings switch sits; texts' wording within the meaning above.
- Test fixtures (no live sites in unit tests; `npm run check:research` for the live check of the 7 companies).

## 6. Checks
Unit tests for: first-word guesses and their Impressum confirmation (incl. a wrong site with the first word but another
company in its Impressum → rejected); research on favourite (enqueued once; not when switched off; not when research
exists); one-time re-try marker; pasted-link daily check (gone/online/unknown, cap 10, applied ones skipped); warning
block/card buttons (hide all + undo, keep, applied ones without buttons). e2e: a favourite marked offline shows the
block and "Приховати всі" hides it. Live: `check:research` on the 7 companies; Robert's real data after install.
