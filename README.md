# BewerbungsPilot

A free assistant for job applications in Germany that runs on your own Windows PC. It finds job offers that fit your
profile, writes a cover letter and a tailored CV for each one, sends the applications you approved from your own
email and keeps track of every answer. Nothing is made up: letters are built only from your CV and your own stories.

![Job offers scored from 0 to 100 with the reasons, in the demo](docs/images/02-job-offers.png)

**Status: v0.14** — profile, job offers, application packages, sending, statuses, reminders, statistics, backups,
feedback, one-click updates, a demo and interview preparation. Six languages: Українська · English · Deutsch · Русский · Polski · Română.

## Start in 5 steps

1. **Download** `BewerbungsPilot-vX.Y.Z.zip` under **Assets** on the [Releases page](https://github.com/RobiKovach/bewerbungs-pilot/releases/latest)
   (not the green **Code** button and not "Source code" — that is the source, not the app) and unzip it.
2. **Install:** double-click `install.bat` and answer its questions. If Windows says "Windows protected your PC", click
   **More info → Run anyway** ([why](#warnings-you-may-see)).
3. **Open** the app with the **BewerbungsPilot** shortcut on your desktop. It opens in your browser.
4. **Try the demo** (optional): one click shows the whole app with the sample person Max Mustermann — no AI helper,
   no mailbox, none of your data. Without that click the app starts empty, for your own profile; the button stays in
   the top bar after setup too.
5. **Set it up for yourself:** choose your AI helper, upload your CV and check the one summary screen. The first search
   runs by itself; tick the offers you like, press **Prepare applications** and review them one by one. The mailbox is
   connected at the first sending.

![The first setup step with the «Try the demo» button](docs/images/01-welcome.png)

## What you need

| | |
|---|---|
| **Computer** | Windows 10 or 11. Node.js 22.12+ — the installer sets it up for you, no administrator rights needed. |
| **AI helper** (writes and scores) | **Claude** with a paid plan ([prices](https://claude.com/pricing)), or **ChatGPT** — a free account works, but its limit is small: one application package takes about 1–3 requests. You connect it inside the app. |
| **Mailbox** (optional) | Gmail ("Sign in with Google") or GMX, WEB.DE, T-Online, Yahoo, iCloud and others with an app password. Without one, download the PDFs and send them yourself. |
| **Browser for PDFs** | Microsoft Edge (part of Windows) or Google Chrome. |

The demo needs none of these except Windows.

## Warnings you may see

Both warnings are normal for a free app from a single developer; neither means something is wrong.

- **Windows SmartScreen** — "Windows protected your PC" when you start `install.bat`. Click **More info → Run anyway**.
  *Why:* the installer is not signed with a paid code-signing certificate yet, so Windows does not know the publisher.
  The installer is a plain script you can read in [`installer/`](installer/); the code is public and checked
  automatically on GitHub.
- **Google** — "Google hasn't verified this app" when you connect a Gmail address. Click **Advanced → Go to
  BewerbungsPilot (unsafe)**. *Why:* Google has not finished checking the app. It only asks for permission to
  **send** the emails you approve — it can never read your mailbox ([what it asks for and why](https://robikovach.github.io/bewerbungs-pilot/#google)).
  Until Google verifies it, at most 100 people in total can sign in this way; if it stops working for you, use another
  mailbox (for example GMX or WEB.DE) or send the PDFs yourself.

- **`SELF_SIGNED_CERT_IN_CHAIN`** while installing. *Why:* an antivirus that checks HTTPS (Avast, AVG, Kaspersky,
  ESET, …) or a company proxy puts its own certificate into Windows, and older Node.js does not look there. From 0.12.3
  the installer uses the Windows certificates (Node.js 22.15 or newer; with an older one it offers to install a newer
  one for your Windows user). If it still fails, switch off "HTTPS scanning" in the antivirus for the installation.

## Screens

| | |
|---|---|
| ![A cover letter written for one offer, next to its PDF preview](docs/images/03-package.png) | ![The tailored CV](docs/images/04-cv.png) |
| A one-page cover letter for one offer; edit it or ask the AI helper to change it. | A CV tailored to the offer, in German or English. |
| ![The email before sending](docs/images/05-send.png) | ![Your applications in numbers](docs/images/06-applications.png) |
| You see and can change every email before it goes out from your own mailbox. | Statuses, reminders and statistics of every application. |

## Updating and your data

Your data stays on your PC in `%LOCALAPPDATA%\BewerbungsPilot`. Updating = run the new
installer; your data is kept. Before an update the installer saves a backup of your data to the backup folder
(`Documents\BewerbungsPilot\Backups`, or `%USERPROFILE%\BewerbungsPilot\Backups` when Documents is synced with OneDrive,
or the folder you chose in Settings → Backups) and the app saves one by itself every week; each keeps the three newest of its own backups (your manual backups are
never deleted). What changed in each version: [CHANGELOG.md](CHANGELOG.md).

The update banner has an **Update now** button (it really works from 0.12.1): the app downloads only the official release from this
project's GitHub Releases, checks its checksum (published in `version.json`), saves a backup of your data, installs the new
version and restarts. If anything fails, the old version keeps working and you are told why. If you have 0.12.0 or
older, install 0.12.1 by hand once (download it from the banner or the Releases page); after that updates are one click.

### What's new in 0.17.0

- **Offers that are gone are pointed out.** When favourites have been removed from the job site, a yellow block above
  your favourites lists them with **Hide all** (one **Undo** brings them back). Each such card says so and offers
  **Hide** or **Keep**. Offers you already applied to are never offered for hiding. Favourites you added by link are
  checked after each search too (at most 10 at a time); for those the app only says "it looks like it was removed —
  check the link", it never hides anything by itself.
- **Contacts without pressing anything.** When you add an offer to your favourites, the app researches the company in
  the background: it finds the company website and reads its Impressum and contact pages, and fills empty contact
  fields (marked "found automatically — check"). Company websites are now also found from the first word of the name
  (secunet.com for "secunet Security Networks AG"), and accepted only when the site's own Impressum names the company.
  You can switch this off in **Settings → Company research** (it is one request to your AI helper per offer).
  **Find contact** with the security check of the Federal Employment Agency is needed only where the company website
  gave nothing — the card then says "No contact was found on the company website."
- Favourites whose research found no website before are researched once more after the update.
- Bewerbungsnachweis: marking exported applications is all or nothing; the file name you chose is remembered; the
  dialog can be closed with Escape; small fixes in the forms and the profile section.

### What's new in 0.16.0

- **A shorter start.** Upload your CV, look at one screen "Is this right?" with everything the AI helper read (change
  what is wrong, press **All correct**), answer one question for a story — and the first search runs by itself. No CV?
  **I have no CV** takes the full step-by-step setup. The mailbox is asked for at the first sending, documents to attach
  at the first applications.
- **Applications as a batch.** Tick up to 10 offers and press **Prepare applications**. The app first checks that each
  offer is still online (an offer that is gone is not prepared — you can hide it or create it anyway), then writes the
  letters one by one in the background; a line at the top shows the progress, even after the tab or the app was closed.
- **Review one by one.** **Review now** opens the first ready application: letter and CV, who it goes to, then
  **Send**, **Edit** or **Skip** — after sending, the next one opens by itself. Applications without an employer email can
  be marked as submitted on the website. Every card also has **Prepare application** for a single offer.

### What's new in 0.15.0

- **Bewerbungsnachweis.** If your Maßnahme, the Jobcenter or the Agentur für Arbeit wants a list of your applications,
  the app now fills it in Word. Set it up once in **Profile → Bewerbungsnachweis**: who it is for, the details on the form,
  and the app's standard form or — for a Maßnahme — your own empty bbw form (QGZ-F-PP018). On **Applications**,
  **Bewerbungsnachweis (N new)** lists your sent and submitted applications that are not in a Nachweis yet; **Save as…**
  writes the filled Word file where you choose, with as many pages as needed, and only then marks them "In Nachweis".
  The setup and your own form are part of backups and of the transfer file.
- A contact found automatically and not checked yet is written into the form as found; the window lists those
  applications so you can check them first.

### What's new in 0.14.0

- **Similar job titles.** Under the job titles above the search, **Suggest similar titles** asks the AI helper for
  titles close to your wishes, your past jobs, degrees and skills. Nothing is added until you tick a title and press
  **Add chosen**. A job title that brought nothing new for three search days is named, with what to try.
- **Companies I follow.** Paste the careers page of a company that uses Greenhouse, Lever, Ashby or Personio (for
  example `jobs.lever.co/<company>`) and its name. Every search also reads that company's public job list (at most every
  six hours) and keeps the offers that fit your job titles and cities; their cards say "from the company's careers page".
  Only the company's account name from the link is sent to that service. Up to 20 companies.
- **Daily search** (Settings → Daily search, off by default): while the app is open it searches once a day by itself and
  shows a banner with the new offers. At most 20 new offers a day are scored, which uses your AI allowance.

### What's new in 0.13.0

- **About the company.** A job offer card now has an **About the company** block: the company website, what the
  company does, things worth knowing before you apply (only for you, never used in the letter, with a link to reviews on
  Kununu) and up to three facts the letter can use. For a pasted link it starts by itself; for offers from the job
  search press **Research the company**. The app itself reads a few public pages (the job page, the company site and its
  Impressum, contact, career or "about us" pages, at most six pages and one minute); the AI helper only summarises
  them. No news service is asked. Hide a fact with ✕ and the letter will not use it.
- **Contact found for you.** Empty contact fields (email, person, phone, address) are filled from those pages and marked
  "found automatically — please check". A field you filled yourself is never changed; a different value is offered in
  **Find contact** as "Found something different — Take". Sending to an address found automatically works, with a yellow
  note naming its domain until you confirm the contact.
- The package editor shows the company facts the letter was written with, and tells you when the card has new ones.

### What's new in 0.12.3

- Installing and using the app now also works behind antivirus HTTPS scanning or a company proxy
  (`SELF_SIGNED_CERT_IN_CHAIN`): Node.js uses the certificates Windows trusts.

### What's new in 0.12.2

- Library updates (PDF making, translations, build tools). Nothing changes in how the app works.

### What's new in 0.12.1

- **"Update now" works.** In 0.11.0 and 0.12.0 the button could not start the installer. Install 0.12.1 by hand once.

### What's new in 0.12.0

- **Interview preparation.** Once an application is sent, a button on it opens a practice for the interview. The AI helper
  writes questions for this job (about your own path, theory and one practical task) in German or English, as you choose.
  You answer each one in your own words and see what was weak, your language mistakes and a short example of a better
  answer. At the end you get a summary with a rough chance of passing, shown with a note that it is only an estimate, and
  the weak answers can be repeated. Everything stays on your PC, next to the application; the AI helper you chose sees your
  answers (see the privacy policy).
- **Move to another PC.** **Settings → Move to another PC** saves your data in one file, with or without a password. On the
  new PC choose **I already have a file** in the first welcome step. Your email password and the Google sign-in key are not
  in the file, so you connect your email again; the app tells you what is left to do. A password-protected file is encrypted
  on your PC and the password cannot be recovered.

### What's new in 0.11.0

- **Feedback button** in the top menu: a window (Problem or Idea, your message, your email, what exactly will be sent, a
  warning if your text contains personal data) that sends your message to the developer through the BewerbungsPilot cloud
  service (a Cloudflare Worker; mail via Resend).
- **Daily anonymous "in use" signal**: a random install number and the app version, on by default, shown once as a notice;
  switch it off in **Settings** next to "Check for updates".
- **Update now** in the update banner (see above), with a rollback if the update fails.

## AI helper

In the first steps you choose who does the writing: **Claude** or **ChatGPT**. The app installs the helper for you and
walks you through signing in; you can switch at any time in Settings. Only one helper works at a time.

- Limits depend on your plan. With a free ChatGPT account the limit is small: one application package takes about 1–3
  requests, a job search up to about 5. When the limit is reached the app says so and stops; try again later or switch helper.
- Privacy: your CV and answers are sent to the helper's provider. On personal ChatGPT plans (free and paid), turn off
  "Improve the model for everyone" in ChatGPT Settings → Data controls so your texts are not used for training; this also
  covers Codex. See <https://help.openai.com/en/articles/7730893-data-controls-in-chatgpt>.
- What the install buttons run: **Install Claude** runs Anthropic's official installer
  (`irm https://claude.ai/install.ps1 | iex`); **ChatGPT** installs the `@openai/codex` package from npm at a pinned
  version.

## Security

- Every start of the app creates a new launch key. Only the shortcut opens the app with it; a bookmark or a typed
  address shows "Open BewerbungsPilot with its shortcut" instead. The key stops other Windows users on this PC, and
  websites or programs that cannot read your files, from reading your data through the app. A program running under
  your own Windows account can read the key file, see the next point.
- It does not protect against an administrator of the PC or malware running under your own Windows account. If you
  moved your data folder with `BP_DATA_DIR`, it is only as private as that folder's permissions.
- Close the app before installing an older version: installers before 0.8.3 may not stop the running app.
- The installer is not signed yet, so Windows SmartScreen may warn you: see [Warnings you may see](#warnings-you-may-see).
- The new-version notice only ever links to this repository's Releases page; any other link in the version file is
  ignored, so a broken website cannot send you to a foreign download.
- Found a security problem? Please report it privately — see [SECURITY.md](SECURITY.md).

## Privacy

The developer receives none of your data, except a message you write yourself with the **Feedback** button and send by
clicking "Send" (your text, the email address you typed, the version; kept 12 months). Apart from the daily version check
and the daily "in use" signal below, the app talks only to the services you use through it (job board, careers pages of companies you follow, AI helper, email provider) and to the public
websites of employers it reads for "About the company" — details in the [privacy policy](https://robikovach.github.io/bewerbungs-pilot/privacy.html).

Once a day the app asks the BewerbungsPilot website (GitHub Pages) whether a newer version exists. GitHub sees your IP
address, as with any website; nothing about you or your data is sent. You can switch it off in **Settings → Updates**.

Once a day the app also tells the developer's server (a Cloudflare Worker) that it is in use: a random number that the app
created on first start (not linked to you) and the version — nothing else. It is on by default and shown once in the welcome
steps (or once after an update). Switch it off in **Settings → Usage report**.

## Languages

German, Russian, Polish and Romanian are machine-translated — corrections are welcome.

## Your profile

The profile is the basis of every application. Upload your CV (PDF or Word) or fill in the same sections yourself.
The AI helper reads the CV and fills in personal details, education, work experience, skills and languages; every field it
filled is marked **"AI – please check"** until you save or confirm it. Then the AI helper asks 3–7 short personal questions
and turns your answers into a *story bank* — true, concrete stories that cover letters are later built from (a cover
letter should tell what you did, not repeat your CV). You can add a CV photo (cropped to 3:4) and PDF documents to attach.

- Everything stays on your computer: `%LOCALAPPDATA%\BewerbungsPilot\profile\`.
- The AI helper never gets access to your folders: Claude reads a copy of your CV in a throw-away folder, ChatGPT gets only its text.
- Nothing is made up: the AI helper may only use what your CV and your answers say.
- Applications can only be written once every section is checked ("All correct").

## Job offers

BewerbungsPilot searches the job board of the Federal Employment Agency (Bundesagentur für Arbeit) for your job titles,
cities and search radius from your profile ("Job wishes"). Offers you have already seen, and formats you did not ask for
(internships, apprenticeships, student jobs), are left out without asking the AI helper. The AI helper then scores every new offer
from 0 to 100 and says in two or three points why it fits and what is missing.

- "★ Interesting" keeps an offer in your favourites; "Not interesting" hides it for good (you can bring it back).
- Offers the job board has removed move to "Removed by the job board" by themselves.
- Add or remove job titles right above the search button; they are saved to your job wishes. Few results? Add more
  job titles (e.g. "Softwareentwickler" next to "Frontend Entwickler") or choose a longer "Published within" period.
- The points are written in the app's language at the moment of scoring. After switching the language, the card says
  so; "Score again" writes them in the new language.
- Found an offer somewhere else? Paste its text — or just its link — with "+ Add"; the AI helper reads it and scores it
  the same way. Some sites (e.g. StepStone, Indeed, LinkedIn) do not let the app read the page; then paste the text.
  Behind a company or system proxy, reading links may fail for every site (the proxy address looks internal, so it
  is blocked); then paste the text as well.
- Offers you applied to (package sent, or marked "submitted on the website") move to their own **Applied** tab
  with the date; open the package from there or hide the offer. Offers you added yourself are never shown as a weak
  match and come first in **New**.
- **Companies I follow** and **Suggest similar titles**: see "What's new in 0.14.0".
- Up to 50 new offers per search; the search runs in the background and can be stopped at any time.
- Stored on your computer: `%LOCALAPPDATA%\BewerbungsPilot\vacancies\`. The job search only talks to
  `rest.arbeitsagentur.de` and to the job lists of the companies you follow. A pasted link (not Arbeitsagentur) is opened only when you give no text, in a separate
  browser profile, and never to an internal address such as your router or this PC.
- **About the company** on each card: see "What's new in 0.13.0". The app reads only public pages of the employer (no
  review sites, LinkedIn or Xing) and keeps a short summary plus the page addresses, not the texts. It does not ask
  any news service.

## Application packages

- Mark a job offer as **Interesting**, then click **Create package** on its card. Choose German or English for the
  documents (the language of the offer is suggested).
- You need a checked profile (personal details, education, experience, skills, languages) and at least one checked
  story that may be told to employers.
- The AI helper writes the cover letter from your stories — one or two true stories tied to what the offer asks for, never a
  list of skills from your CV — and tailors the CV: descriptions translated into the document language, the skills
  that matter first, a short Profile at the top. Nothing is made up; your "never mention" list is respected.
- The CV shows a round photo (crop it in a circle in your profile), a job title chosen for each offer (you can edit
  it), up to 3 links from your profile, and skills in groups. Education entries of type course or certificate get
  their own "Further training & certificates" section.
- Countries and language names are translated into the document language.
- Edit every part of the letter yourself or ask the AI helper to change it. The letter must fit on one page before you can
  approve the package. Any change after approving makes it a draft again.
- Download the letter, the CV and your attachments one by one, or everything as one PDF. PDFs are made with
  Microsoft Edge or Google Chrome installed on your computer.

## Email and sending

- Connect your mailbox in Settings and send a test email. Gmail addresses use "Sign in with Google"; Google still shows
  a warning for it — see [Warnings you may see](#warnings-you-may-see). The app only asks to *send* email, never to read
  it (see the [privacy policy](https://robikovach.github.io/bewerbungs-pilot/privacy.html)).
  For other providers you use an app password (a separate password for apps): GMX, WEB.DE, T-Online, Yahoo and iCloud are filled in
  automatically; others (e.g. Outlook.com) are entered by hand.
- Send an approved package from the app: you see and can edit the email first, and a copy goes to your own mailbox.
- Applied on a company website instead? Mark the application as submitted.
- Track the status and history of every application (sent, interview, rejected, offer, withdrawn) on the Applications page.
  A package that was sent can no longer be changed.

## Bewerbungsnachweis

- **Profile → Bewerbungsnachweis → Set up**: choose Maßnahme, Jobcenter or Agentur für Arbeit and fill in the header —
  your name, then the provider, the Maßnahme and its dates, or the office and your customer / BG number. Choose the app's
  standard form, or for a Maßnahme your own empty Word form (the app knows the bbw form QGZ-F-PP018). **Edit** changes it later.
- **Applications → Bewerbungsnachweis (N new)**: the sent and submitted applications not exported yet are ticked;
  **Show already exported** adds the older ones. **Save as…** saves a filled `.docx` named
  `Bewerbungsnachweis_<first date>_<last date>.docx`: date, position with reference number, company and address, contact,
  how you applied, where you found the offer and the result, oldest first.
- Applications are marked "In Nachweis <date>" only after the file was saved; closing the window marks nothing.
- No AI helper is used for it, and nothing leaves your PC.

## Development

```
npm ci
npm run dev -w server     # API on http://127.0.0.1:4280 (add -- --fake-llm to avoid real AI helper calls)
npm run dev -w web        # dashboard on http://localhost:5173
npm test && npm run i18n:check
npm run release           # builds release/BewerbungsPilot-v<version>.zip
npm run check:research -- <job url> --company "<Firma GmbH>"   # live company research, printed only (nothing saved)
node scripts/screenshots.mjs en docs/images   # after npm run build: the README screenshots, taken from the demo
```

In development open the dashboard on port 5173: take the `http://127.0.0.1:4280/open?key=…` address the server prints
and open it as `http://localhost:5173/open?key=…` (the dev server passes it on). The launch key changes every time the
server restarts (also on a file change), so open the new address after a restart.

Test modes (command line or environment only — never from the app's settings):

- `--demo` / `BP_DEMO=1` — the demo copy that «Try the demo» starts: both modes below, on `<data folder>/demo`, seeded
  once with Max Mustermann (`server/src/demo/demo.ts`). `BP_DEMO_LANGUAGE` sets its language.
- `--fake-llm` / `BP_FAKE_LLM=1` — every AI task gets a scripted answer (`server/src/llm/fake-scripted.ts`): a fictional
  CV (Max Mustermann), questions, stories, vacancy scores, a cover letter and CV parts that pass the app's checks.
- `--fake-mail` / `BP_FAKE_MAIL=1` — nothing is sent: every mail (also the test mail when a mailbox is saved, SMTP or
  Google) is written to `<data folder>/tmp/fake-mail/<time>-<n>.json` with attachment names and sizes. "Sign in with
  Google" and disconnecting still talk to Google for real — only sending is faked.
- `BP_DATA_DIR`, `BP_BACKUP_DIR`, `BP_UPDATE_URL` point the data, the backups and the update check somewhere else.
- `BP_CLOUD_URL` points the feedback and the usage signal at another service; `BP_DEV_UPDATE_SOURCE` makes "Update now"
  download from a local address — honoured only with `BP_DATA_DIR` and fake mail (the end-to-end tests use both).

The server log and the console say "FAKE MODE" when one of them is on.

## License

[PolyForm Noncommercial 1.0.0](LICENSE) — free for personal and other noncommercial use;
commercial use is not permitted.
