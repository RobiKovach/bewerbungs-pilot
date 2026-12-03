# Presentation materials Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A folder of screen recordings (MP4), screenshots and German information files from which the presentation video of BewerbungsPilot 0.18.2 is edited at home.

**Architecture:** Playwright scripts (Edge) drive the built app on temporary data, one browser context per scene with video recording on, so each scene is its own file; app state carries over between scenes because the server keeps running. Webm output is converted to MP4 with ffmpeg. The information files are hand-written Markdown checked against the code and README.

**Tech Stack:** `@playwright/test` (msedge channel, already in the repo), ffmpeg/ffprobe 9 (installed via winget, on PATH), Word COM + `C:\Users\dd-00-kovrob1\Downloads\AITasker\tools\pdf-to-images.js` for the Word page, real ChatGPT through the installed Codex CLI.

**Spec:** `docs/superpowers/specs/2026-12-03-bewerbungspilot-presentation-materials-design.md`

## Global Constraints

- Output root: env `BP_MEDIA_OUT`, default `C:\Users\dd-00-kovrob1\Downloads\BewerbungsPilot-Praesentation`; subfolders `01-Aufnahmen`, `02-Screenshots`, `03-Infos`; index `00-LIESMICH.md`. Never inside OneDrive, never inside the repo.
- Video: MP4, H.264, yuv420p, 1920×1080, 30 fps, no audio. Screenshots: PNG 1920×1080, no red frames.
- German interface (`locale: 'de-DE'`, app language `de`), light theme; dark takes only for S04 and S07 (`-dunkel` suffix).
- Only invented data: Max Mustermann (sample CV `e2e/fixtures/cv.pdf`), invented companies with `example` addresses. No real company names, no Robert data.
- Mail always `--fake-mail`. AI = real ChatGPT; on `LLM_LIMIT` the run restarts with `--fake-llm` and the guide's text clean-up, and the index marks those scenes "Platzhaltertexte".
- No update bar in any recording (no newer `version.json` served).
- File names: `S01-Start.mp4` … `S13-Download.mp4` (scene titles below), screenshots `S04-angebote-1.png` etc.
- Scripts are not part of `npm run e2e` or CI; app code is not changed.

## Review Focus

1. **Machine paths on screen** — settings (backup folder, data folder) and download/save texts show the temp path with `dd-00-kovrob1` / `DD-00-~2`. Expected: every recording and screenshot shows `C:\Users\Max\Documents\BewerbungsPilot\Backups` instead (text replaced before each frame, Task 1 `tidy`). Test: Task 4 frame scan.
2. **The update bar** — `startApp` serves `version-newer.json`, so "Version 99 verfügbar" would sit on top of every scene. Expected: absent. Test: Task 1 smoke asserts no element with the update-bar text.
3. **ChatGPT limit or a slow answer mid-scene** — the free plan can stop with `LLM_LIMIT`, and an answer can take 60 s+. Expected: the scene waits (timeouts ≥ 180 s for AI steps), a limit aborts cleanly and the fallback run produces the scene; no error banner in a delivered file. Test: Task 2/3 assert no `[role=alert]` at scene end.
4. **Pointer lost after navigation** — the overlay must survive page loads and hash route changes. Expected: pointer visible in every frame. Test: Task 1 smoke navigates twice and checks the overlay element exists.
5. **Fake-AI or test strings** — "(fake AI answer)", "FAKE", "example" in a visible greeting. Expected: none on screen except `example` domains in addresses. Test: Task 4 frame scan.

---

### Task 1: Recording kit + S01

**Files:**
- Create: `e2e/presentation.config.ts`, `e2e/presentation/kit.ts`, `e2e/presentation/01-start.spec.ts`
- Modify: `e2e/server.ts` (options for `startApp`), `package.json` (script `media:presentation`)

**Interfaces:**
- Produces:
  - `startApp(opts?: { realAi?: boolean; updateFeed?: boolean }): Promise<Running>` — `realAi: true` drops `--fake-llm`; `updateFeed: false` points `BP_UPDATE_URL` at a feed answering the running version (no bar). Defaults keep today's behaviour for e2e/guide.
  - `OUT: { root: string; video: string; shots: string; info: string }` from `BP_MEDIA_OUT`.
  - `scene(app: Running, browser: Browser, name: string, fn: (p: Page) => Promise<void>, opts?: { dark?: boolean }): Promise<string>` — new context (viewport 1280×720, `deviceScaleFactor: 1.5`, `recordVideo: { dir, size: { width: 1920, height: 1080 } }`), opens `/open?key=…`, waits for the app, runs `fn`, closes, converts to `OUT.video/<name>.mp4` with `ffmpeg -y -i in.webm -r 30 -c:v libx264 -pix_fmt yuv420p -vf scale=1920:1080 -an out.mp4`, returns the path.
  - `still(p: Page, name: string): Promise<void>` — `tidy` then `p.screenshot` to `OUT.shots/<name>.png`.
  - `act` helpers: `point(p, locator)` moves the overlay pointer smoothly (≈ 600 ms) to the element centre; `press(p, locator)` = point + click ring + click; `type(p, locator, text)` types at ~12 chars/s; `pause(p, ms)`.
  - `tidy(p)` — replaces temp paths (regex `/[A-Z]:\\Users\\[^\\]+\\AppData\\Local\\Temp\\[^\s"]*/i` and anything containing `dd-00-kovrob1`) with `C:\Users\Max\Documents\BewerbungsPilot\Backups`, and the guide's fake-AI clean-up.
- Pointer overlay: injected with `context.addInitScript` (a fixed `div` arrow, `z-index` max, styled through `element.style` because CSP blocks `<style>`), re-created on `DOMContentLoaded`, follows `mousemove`; click ring = an expanding circle for 400 ms.

- [ ] **Step 1:** `01-start.spec.ts`: test `S01 Start` — `startApp({ realAi: true, updateFeed: false })`, `scene(app, browser, 'S01-Start', …)` showing the welcome screen, choosing Deutsch, a 3 s hold; `still(p, 'S01-willkommen')`. Assertions: MP4 exists; `ffprobe -v error -select_streams v:0 -show_entries stream=width,height,codec_name,avg_frame_rate -of json` gives `1920`, `1080`, `h264`, `30/1`; duration ≥ 4 s; during the scene `#bp-pointer` exists after a second route change; no element with text matching German `updates.bar` text.
- [ ] **Step 2:** Run `npx playwright test -c e2e/presentation.config.ts -g "S01"` → FAIL (kit missing).
- [ ] **Step 3:** Implement `startApp` options, `kit.ts`, config (`testDir: './presentation'`, `workers: 1`, `timeout: 1_800_000`, `use: { channel: 'msedge' }`), npm script `"media:presentation": "playwright test -c e2e/presentation.config.ts"`.
- [ ] **Step 4:** Run again → PASS; open the MP4 frame at 2 s (`ffmpeg -ss 2 -i … -frames:v 1 frame.png`, look at it): text sharp, pointer visible. If text is blurry, switch to viewport 1920×1080 with `document.documentElement.style.zoom = '1.5'` via init script and re-check.
- [ ] **Step 5:** `npm run typecheck` (root) and `npm run lint` green; commit `feat(media): recording kit and scene S01`.

### Task 2: Scenes S02–S07 (newcomer path to sending)

**Files:**
- Create: `e2e/presentation/02-path.spec.ts`, `e2e/presentation/data.ts`

**Interfaces:**
- Consumes: Task 1 `startApp`, `scene`, `still`, `point`, `press`, `type`, `pause`.
- Produces: `data.ts` — `OFFERS: { title: string; company: string; city: string; email: string; text: string }[]` (5 invented German web/IT ads in Dresden/remote, 120–250 words each, `@<firma>.example` addresses) and `addOffers(p: Page): Promise<void>` (POST `/api/vacancies/manual`, as the guide script does).

One test, one app run, scenes in order (state carries over):
- **S02-Lebenslauf:** upload `e2e/fixtures/cv.pdf`, wait for "Stimmt das?" (≤ 180 s), slow scroll over it, "Alles richtig". Stills: `S02-stimmt-das`.
- **S03-Geschichte:** the one question, type a short invented answer (≈ 2 sentences about a web shop project), the story appears, "Ja, das stimmt". Still: `S03-geschichte`.
- **S04-Angebote:** `addOffers`, reload, wait for scores (≤ 300 s), hover one reason list, tick 3 offers. Stills: `S04-angebote-1`, `S04-angebote-auswahl`. Second take `S04-Angebote-dunkel` (`dark: true`) — just the list.
- **S05-Firma:** company research on the offer whose text links the test company site (`app.testPages`), wait done, open the block. Still: `S05-firma`.
- **S06-Stapel:** "Bewerbungen vorbereiten", record the progress bar until 3/3 (≤ 600 s; cut later in the edit). Still: `S06-fortschritt`.
- **S07-Senden:** "Jetzt ansehen", scroll the letter and the CV preview, "Senden", next one opens. Stills: `S07-anschreiben`, `S07-lebenslauf`, `S07-gesendet`. Second take `S07-Senden-dunkel` — preview only.

- [ ] **Step 1:** Write the test with the scene order above; after each scene assert `p.locator('[role=alert]')` count 0 and the scene's MP4 exists with width 1920.
- [ ] **Step 2:** Run `-g "path"` → FAIL until `data.ts` exists; then implement `data.ts`.
- [ ] **Step 3:** Run → PASS. Extract one frame per MP4 at 50 % and look at each: real German texts, no error, pointer visible, pacing calm. Tune pauses; re-run.
- [ ] **Step 4:** If ChatGPT stops with a limit: re-run with `realAi: false` (the test reads `BP_MEDIA_FAKE_AI=1`) and note the scenes for the index.
- [ ] **Step 5:** typecheck + lint green; commit `feat(media): scenes S02–S07`.

### Task 3: Scenes S08–S13 + Word page

**Files:**
- Create: `e2e/presentation/03-more.spec.ts`, `scripts/media-docx-to-png.ps1`

**Interfaces:**
- Consumes: Task 1 kit, Task 2 `addOffers` and the S02–S03 setup (this test repeats a short setup without recording: upload CV, confirm, story — via the UI, not recorded).
- Produces: `scripts/media-docx-to-png.ps1 -Docx <path> -OutDir <dir>` — Word COM `SaveAs2` PDF (format 17), then `node C:\Users\dd-00-kovrob1\Downloads\AITasker\tools\pdf-to-images.js <pdf> <dir>`, then removes the PDF.

Scenes:
- **S08-Bewerbungen:** before recording, send 3 applications (fake mail) and mark 4 more through the API with past dates spread over 3 weeks (statuses sent/submitted/interview/rejected) so the chart has bars. Record: the list, one history opened, the statistics block. Still `S08-statistik`.
- **S09-Nachweis:** before recording, set the Bewerbungsnachweis profile part (standard form, invented Maßnahme data: "Weiterbildung Webentwicklung", Träger "Muster Bildung gGmbH", Kundennummer `123A456789`). Record: button "Bewerbungsnachweis (N neue)", the list, "Speichern unter" (the save dialog cannot be recorded: stop the take when it opens; generate the file through the API for the still). Stills `S09-nachweis-liste`; Word page via the script → `S09-nachweis-word-1.png`.
- **S10-Gespraech:** interview preparation on one sent application: start, one question, type an invented answer, feedback, then "Zusammenfassung" if all answered is too long — record question → answer → feedback only. Still `S10-rueckmeldung`.
- **S11-Sprachen:** on the offers page switch the language uk → en → de → ru → pl → ro → de with 1.5 s holds. Stills `S11-<lang>` for each.
- **S12-Sicherheit:** settings: AI helper card, backups card, "Kopie speichern" (fake path shown via `tidy`), then `docs/privacy.html` from the running app (or the public page) — scroll to the data section. Still `S12-einstellungen`.
- **S13-Download:** public Release page `https://github.com/RobiKovach/bewerbungs-pilot/releases/latest` and the German guide `https://robikovach.github.io/bewerbungs-pilot/de/anleitung.html`, slow scroll (new context without the app). Stills `S13-download`, `S13-anleitung`.

- [ ] **Step 1:** Write the test; same per-scene assertions as Task 2.
- [ ] **Step 2:** Run → FAIL until the script exists; write `media-docx-to-png.ps1`.
- [ ] **Step 3:** Run → PASS; look at one frame per MP4 and at every still; tune.
- [ ] **Step 4:** typecheck + lint green; commit `feat(media): scenes S08–S13`.

### Task 4: Information files, index, final check

**Files (in `OUT.info` / `OUT.root`, not in the repo):**
- `03-Infos/Produktsteckbrief.md`, `03-Infos/Storyboard-Hauptvideo.md`, `03-Infos/Storyboard-Installation.md`, `03-Infos/Fragen-und-Antworten.md`, `00-LIESMICH.md`
- Create in repo: `scripts/media-check.mjs`

**Interfaces:**
- Produces: `node scripts/media-check.mjs [root]` — for every MP4: ffprobe (1920×1080, h264, 30 fps, no audio stream), extracts frames every 3 s to a temp folder, prints the list for viewing; for every PNG: 1920×1080; greps the info files for `dd-00-kovrob1`, `kovach`, `Kovach`, `gmail`, `(fake AI answer)` → non-zero exit on any hit.

- [ ] **Step 1:** Write `media-check.mjs`; run it on the package → it must flag nothing about paths/dimensions; fix the source of any hit.
- [ ] **Step 2:** Look at the extracted frames (every 3 s) of every MP4: no real data, no error banner, no update bar, pointer visible.
- [ ] **Step 3:** Write the four German files per the spec section "Information files". Facts from README/CHANGELOG/LICENSE/privacy.html of 0.18.2 (test counts: server 2020, web 752, e2e 15). Voice-over: Sie-form, ≈ 130 words/min, total 520–650 words for S01–S13 plus intro/outro; each scene names its MP4 and stills. Q&A: 12–15 questions, answers ≤ 3 sentences, honest about limits (Windows only, needs ChatGPT/Claude account, Google sign-in still unverified, no trainer view yet).
- [ ] **Step 4:** Write `00-LIESMICH.md`: table file → scene → length (from ffprobe) → content → "Platzhaltertexte" flag; how to re-create (`npm run media:presentation`); total size.
- [ ] **Step 5:** `node scripts/media-check.mjs` → exit 0; commit `feat(media): package check`; report size of the folder for the flash drive.
