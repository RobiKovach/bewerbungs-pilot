# BewerbungsPilot — materials for the presentation video (design)

Date: 2026-12-03. Status: draft, waiting for Robert's approval.

## Intent and the why

Robert will present BewerbungsPilot in front of people: future testers and, possibly, people from a Maßnahme provider
(Bildungsträger) or a Jobcenter/Agentur who might give the app to their participants. The presentation is a **video
that tells everything by itself** (German voice-over, motion graphics); Robert only answers questions afterwards.

The video itself is edited **at home on Roma's system** (video editing already works there). This work produces the
**raw material** for that edit: screen recordings, screenshots and detailed information about the app, so the person
editing never has to open the app or ask how it works.

Who watches decides what the material must show:
- **Testers:** what the app does and how to start right after the presentation.
- **Institutions:** that it saves their participants work (a batch of applications instead of one at a time), that the
  Bewerbungsnachweis they require comes out in one click, that data stays on the person's PC, that it speaks 6 languages,
  and what we could build together for them (a later, separate project — see Non-goals).

## Goals

1. **Screen recordings** of every scene the video needs: one MP4 per scene, 1920×1080, H.264, 30 fps, German interface,
   light theme (plus dark-theme takes where they look good), a visible mouse pointer with a click highlight, calm tempo,
   no sound.
2. **Screenshots** of every key screen at 1920×1080 (PNG), clean (no red frames), for stills, zooms and the slides between
   scenes.
3. **Information about the app, in German:** a fact sheet, a scene-by-scene storyboard with a draft German voice-over text
   and timings, likely questions from the audience with short answers, and an index that says which file belongs to which
   scene.
4. **A second, short storyboard** (1–2 min) for a separate "installation step by step" video for testers, built from the
   material that exists (German guide pictures) plus what the recordings add.

## Non-goals

- The finished, edited video, the voice-over audio, music, the logo animation: all done at home.
- A slide deck (PowerPoint or other).
- The institution feature ("a trainer sees the progress of participants"). In the video it appears only as an offer
  ("what we can build with you"), clearly marked as a plan. Its own design comes later, with the institution and a
  lawyer (consent, SGB social-data rules).
- Changes to the app itself. If a recording shows a bug, it goes on a list for a later version; the material is
  re-shot after the fix.

## Anti-goals (would make this a failure even if it works)

- Any of Robert's real data on screen (name, CV, letters, addresses, his real applications, his mail address).
- A real e-mail sent to a real employer during recording.
- Real company names or real people as fictional employers (only invented names, `example` addresses).
- Material saved inside OneDrive (bbw organisation cloud).
- AI test texts that look fake ("(fake AI answer)") or an empty search visible in a recording.
- Promises in the information files the app does not keep (every claim must be true for 0.18.2).

## Constraints

- Work PC: no microphone, Windows, Edge installed, `ffmpeg` installed, Playwright already in the project
  (`@playwright/test`, Edge channel), Word installed (Word COM for docx → PDF).
- The guide screenshot tooling (`e2e/guide/screenshots.spec.ts`, `e2e/server.ts`) already starts the app on temporary
  data with the sample CV of Max Mustermann; the new scripts build on it.
- The app's CSP blocks injected `<style>` tags: overlays (pointer, click ring) are set through element styles, as the guide
  script does with its red frame.
- In test mode the app never queries the Arbeitsagentur; offers are added through the API with invented texts.
- Material is carried home on the flash drive: keep the whole package well under the drive's free space (target
  < 1.5 GB).

## Approaches (Robert picked A)

- **A — automated recordings with scripts (picked).** Playwright drives the app scene by scene on temporary data and Edge
  records each scene. Clean, identical every time, no real data, any scene can be re-shot in a minute if the edit needs a
  different tempo. Trade-off: movements look a little scripted; pauses must be tuned by hand.
- B — screenshots only, motion added in the edit. Fastest, but the app never looks alive, and that is what convinces an
  institution most.
- C — Robert records the screen himself (OBS). Demo data would have to be set up by hand, risk of real data on screen,
  slowest.

## Decided (how)

- **Format:** MP4 (H.264, yuv420p), 1920×1080, 30 fps, no audio; screenshots PNG 1920×1080. (Claude's call — Robert did
  not name a format; any editor opens these.)
- **AI texts:** the **real ChatGPT** (Robert's Codex login on this PC) writes the letters, CVs, scores, company notes and
  interview feedback, on the invented Max Mustermann data, so the texts on screen are real output. Only invented data
  goes to ChatGPT. If the free limit is hit, the scene falls back to the scripted AI with the same text clean-up the guide
  script uses, and the index marks that scene. (Claude's call.)
- **Mail:** the test mail mode (`--fake-mail`): "Senden" really runs, nothing leaves the PC.
- **Where:** `C:\Users\dd-00-kovrob1\Downloads\BewerbungsPilot-Praesentation\` (outside the repo, outside OneDrive):
  - `01-Aufnahmen\` — `S01-….mp4` … one file per scene (+ `-dunkel` variants);
  - `02-Screenshots\` — PNG per screen, named by scene;
  - `03-Infos\` — `Produktsteckbrief.md`, `Storyboard-Hauptvideo.md` (with Sprechtext), `Storyboard-Installation.md`,
    `Fragen-und-Antworten.md`;
  - `00-LIESMICH.md` — index: file → scene → length → what it shows.
  The info files are Markdown (readable anywhere; Roma's system can take the text straight into a voice tool).
- **Scripts in the repo:** `e2e/presentation/*.spec.ts` + `e2e/presentation.config.ts`, run with
  `npm run media:presentation` (not part of `npm run e2e` or CI). Webm from Playwright is converted with `ffmpeg`.
  They write only to the package folder (path from an environment variable, default above).

## Scenes for the main video (≈ 4–5 min)

The storyboard follows this order; each line is one recording unless noted.

1. **S01 Start** — the app opens, language German, the welcome screen.
2. **S02 Lebenslauf** — CV dropped in, the helper reads it, the one screen "Stimmt das?", "Alles richtig".
3. **S03 Geschichte** — one question, the story for the letters, "Ja, das stimmt".
4. **S04 Angebote** — offers with scores (0–100) and the reasons, weak matches folded away, select several with the tick.
5. **S05 Über die Firma** — the company block filled in (what they do, facts for the letter, "worth knowing" only for you).
6. **S06 Stapel** — "Bewerbungen vorbereiten": the progress bar fills, one by one.
7. **S07 Ansehen und senden** — the letter and the two-column CV in the preview, "Senden", the next one opens.
8. **S08 Bewerbungen** — the applications page: statuses, history, the 14-day reminder, the statistics chart.
9. **S09 Bewerbungsnachweis** — the button, the list of new applications, "Speichern unter", and the Word document
   (screenshot of the generated file opened as PDF via Word, since Word itself cannot be recorded in the browser).
10. **S10 Vorstellungsgespräch** — interview preparation: a question, an answer typed, the feedback, the chance figure.
11. **S11 Sechs Sprachen** — the same screen switched through uk / en / de / ru / pl / ro.
12. **S12 Sicherheit** — settings: data on this PC, backups, the AI helper card; one line of the privacy page.
13. **S13 Download** — the public Release page and the German guide (for the closing "So starten Sie").

Dark-theme takes: S04 and S07 (they look best). Screenshots: every scene's key moment plus the onboarding screens.

## Information files (German)

- **Produktsteckbrief:** what it is (one sentence), the problem (Maßnahme / Jobcenter: many applications, a written proof,
  little time), who it is for, what it does (features as above), what it costs (free; the licence allows
  non-commercial use, and its text counts use by a government institution, an educational institution or a charitable organisation as permitted whatever the funding (LICENSE line 43); other commercial use by agreement), data protection (data stays on the PC,
  texts go only to the chosen AI helper, sending via the person's own mail, anonymous daily signal that can be switched
  off), system requirements, status (version 0.18.2, number of automated tests, open source on GitHub), what we can
  build for institutions (as an offer), links. Every fact checked against the code/README of 0.18.2.
- **Storyboard-Hauptvideo:** per scene: length, which recording/screenshot, on-screen title, German voice-over text
  (plain, Sie-form, ~130 words per minute), notes for motion graphics.
- **Storyboard-Installation:** 1–2 min, from download to the first start, using the guide pictures; marks where the 5
  missing out-of-app pictures (Explorer, SmartScreen, installer window, ChatGPT sign-up, Google warning) would go.
- **Fragen-und-Antworten:** the 12–15 questions an institution or tester is likely to ask (data protection, cost, what if
  the AI writes something wrong, does it work without ChatGPT, can a trainer see progress, which jobs/regions, Windows
  only?) with short honest answers for Robert.

## Left to the builder

- Exact pointer movement, pause lengths and scroll speed per scene (tune by watching the results).
- Invented offers and companies (realistic German job ads for web/IT roles in Dresden, `example` addresses).
- Which extra screenshots help the edit.
- Whether S11 is one recording or a set of screenshots.

## Done when

- Every scene S01–S13 has a recording (or a marked fallback) and screenshots in the package folder, checked by watching
  each MP4 once: no real data, no fake-AI text, no error banners, readable at 1920×1080.
- The four info files and the index exist, the voice-over draft fits 4–5 minutes, and every fact in them is true for 0.18.2.
- `npm run media:presentation` re-creates the recordings from scratch; the repo checks (typecheck, lint) stay green.
