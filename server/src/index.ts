import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ApplicationJob } from './applications/job.js';
import { BrowserPrinter } from './applications/pdf.js';
import { ApplicationStore } from './applications/store.js';
import { profilePhoto } from './applications/views.js';
import { buildApp } from './app.js';
import { writeJsonAtomic } from './data/atomic.js';
import { readJson } from './data/atomic.js';
import { dataPaths, ensureDataDirs, resolveDataRoot } from './data/paths.js';
import { SettingsStore, SUPPORTED_LANGUAGES, type Language } from './data/settings.js';
import { AutoBackup } from './backup/auto.js';
import { dataIsNewer, dataProblems } from './data/health.js';
import { DemoLauncher, demoDataRoot, isDemoStart, seedDemo } from './demo/demo.js';
import { ClaudeCodeProvider } from './llm/claude-code.js';
import { CodexCliProvider, codexSearchRoots } from './llm/codex-cli.js';
import { FakeProvider } from './llm/fake.js';
import { scriptedResponse } from './llm/fake-scripted.js';
import { InstallJob } from './llm/install.js';
import { ProviderRegistry } from './llm/providers.js';
import { LlmQueue } from './llm/queue.js';
import type { LlmProvider } from './llm/types.js';
import { createFileLogger } from './log.js';
import { startHidden } from './updates/start-hidden.js';
import { FakeFileMailer } from './mail/fake-file-mailer.js';
import { GmailApiMailer } from './mail/gmail-api.js';
import { LibraryGoogleAuth } from './mail/google-auth.js';
import { SmtpMailer } from './mail/mailer.js';
import { MailRouter } from './mail/router.js';
import { SentUnsavedLog } from './applications/sent-unsaved.js';
import { DpapiSecretStore } from './mail/secret.js';
import { ProfileFiles } from './profile/files.js';
import { ProfileStore } from './profile/store.js';
import { resolveBackupFolder } from './backup/folder.js';
import { Activity } from './runtime/activity.js';
import { openBrowser, openFolder } from './runtime/browser.js';
import { findRunningInstance, isAppProcess, waitForRunningInstance, type RunningInstance, type ServerInfo } from './runtime/instance.js';
import { cookieName, newLaunchKey, openUrl } from './runtime/launch-key.js';
import { LAUNCH_CODE, LaunchCodes, removeOldLaunchPages, waitForRedeem } from './runtime/launch-code.js';
import { acquireInstanceLock, createShutdown } from './runtime/lifecycle.js';
import { findFreePort } from './runtime/port.js';
import { ArbeitsagenturSource } from './vacancies/sources/arbeitsagentur.js';
import { BrowserPageReader } from './vacancies/sources/page-reader.js';
import { addressRules, emptyTestSource, testPagesPort } from './vacancies/sources/test-pages.js';
import { AaContactWindow } from './vacancies/sources/aa-contact-window.js';
import { HttpPdfFetcher } from './vacancies/sources/pdf-fetch.js';
import { MANUAL_TEXT_MIN } from './vacancies/tasks/extract-manual.js';
import { RemoteRejects } from './vacancies/remote-rejects.js';
import { Companies } from './vacancies/companies.js';
import { DailySearch } from './vacancies/daily-search.js';
import { assertWishesComplete, SearchJob } from './vacancies/search-job.js';
import { cleanOldUpdateFolders, readUpdateOutcome } from './updates/apply.js';
import { UpdateChecker } from './updates/checker.js';
import { devUpdateSource, devUpdateSourceAllowed, Updater, zipUrlFor } from './updates/updater.js';
import { fakeNews, newsSource } from './research/news.js';
import { UPDATE_URL } from './updates/version-file.js';
import { cloudUrl, versionJsonUrl } from './usage/cloud.js';
import { shouldPing, UsagePinger } from './usage/pinger.js';
import { VacancyStore } from './vacancies/store.js';

const HOST = '127.0.0.1';
const noOpen = process.argv.includes('--no-open') || process.env.BP_NO_OPEN === '1';
// Test/demo modes, only from the command line or the environment (never from settings or a request):
// --fake-llm answers every AI task from fake-scripted.ts; --fake-mail writes mails to <data>/tmp/fake-mail/ instead of sending.
// --demo (spec 0.10.0, started by «Try the demo»): both, on the demo folder, with the fictional Max Mustermann.
const demo = isDemoStart(process.argv, process.env);
const fakeLlm = demo || process.argv.includes('--fake-llm') || process.env.BP_FAKE_LLM === '1';
const fakeMail = demo || process.argv.includes('--fake-mail') || process.env.BP_FAKE_MAIL === '1';
const WINNER_WAIT_MS = 15_000;
const CLOSE_TIMEOUT_MS = 3000;

/** Where the browser goes: with the key, /open turns it into the session cookie; a pre-0.8.3 server has none. */
const appUrl = (r: RunningInstance) => (r.key ? openUrl(HOST, r.port, r.key) : `http://${HOST}:${r.port}/`);

// The shortcut's one-time code for its "Starting…" tab (runtime/launch-code.ts). Taken out of the environment at
// once, so no child (demo copy, installer, AI helpers) inherits it.
const launchCode = LAUNCH_CODE.test(process.env.BP_LAUNCH_CODE ?? '') ? process.env.BP_LAUNCH_CODE! : null;
delete process.env.BP_LAUNCH_CODE;

/**
 * Another copy already runs: hand it this click's code, so the "Starting…" tab opens it. Without a tab within a few
 * seconds (or with an older copy that does not know codes), the browser is opened directly, as before.
 */
async function openRunning(r: RunningInstance): Promise<'tab' | 'browser' | 'none'> {
  if (noOpen) return 'none';
  if (launchCode && r.key) {
    const base = `http://${HOST}:${r.port}/api/launch-code`;
    const headers = { 'x-bp-key': r.key, 'x-bp-client': '1', 'content-type': 'application/json' };
    try {
      const res = await fetch(base, { method: 'POST', headers, body: JSON.stringify({ code: launchCode }), signal: AbortSignal.timeout(3000) });
      if (res.ok) {
        const status = async () => {
          const st = await fetch(`${base}/${launchCode}`, { headers, signal: AbortSignal.timeout(2000) });
          return st.ok ? ((await st.json()) as { redeemed?: boolean; seen?: boolean }) : {};
        };
        const used = await waitForRedeem(async () => (await status()).redeemed === true, { seen: async () => (await status()).seen === true });
        // Too late now: the page must not open a second tab after the browser was opened below.
        if (!used) await fetch(base, { method: 'DELETE', headers, body: JSON.stringify({ code: launchCode }), signal: AbortSignal.timeout(2000) }).catch(() => undefined);
        if (used) return 'tab';
      }
    } catch { /* an older copy or no answer: open the browser below */ }
  }
  openBrowser(appUrl(r));
  return 'browser';
}

/** The demo's own folder unless the launcher (or a test) gave one: the demo never runs on the person's data. */
const dataRoot = () => (demo && !process.env.BP_DATA_DIR ? demoDataRoot(resolveDataRoot()) : resolveDataRoot());

async function main(): Promise<void> {
  const paths = dataPaths(dataRoot());
  ensureDataDirs(paths);
  // The shortcut's "Starting…" pages of earlier clicks (this click's page is younger than a minute).
  removeOldLaunchPages(path.join(paths.tmp, 'launch'));
  const logger = createFileLogger(paths.logs);

  const running = await findRunningInstance(paths.server);
  if (running !== null) {
    const opened = await openRunning(running);
    logger.info('already_running', { port: running.port, opened });
    return;
  }

  // Two quick double-clicks can both get past the check above; the lock lets exactly one of them start a server.
  const lock = acquireInstanceLock(paths.lock);
  if (!lock) {
    const winner = await waitForRunningInstance(paths.server, WINNER_WAIT_MS);
    const opened = winner !== null ? await openRunning(winner) : 'none';
    logger.info('lost_start_race', { port: winner?.port ?? null, opened });
    return;
  }
  process.on('exit', () => lock.release());

  // Data from a newer version is neither read nor put aside: the app only says "update" (or restores an older backup).
  let newerData = dataIsNewer(paths);
  if (newerData) logger.warn('data_newer', {});
  const settings = new SettingsStore(paths.settings, (event, data) => logger.warn(event, data));
  settings.load();
  const profileStore = new ProfileStore(paths.profileFile, (event, data) => logger.warn(event, data));
  if (!newerData) profileStore.load();
  const profileFiles = new ProfileFiles(paths.profileFiles);
  const secrets = new DpapiSecretStore(paths.mailSecret);
  let demoLanguage: Language | null = null;
  if (demo) {
    const language = SUPPORTED_LANGUAGES.find((l) => l === process.env.BP_DEMO_LANGUAGE) ?? 'en';
    demoLanguage = language;
  }
  const claude: LlmProvider = fakeLlm ? new FakeProvider(undefined, scriptedResponse, 'claude')
    : new ClaudeCodeProvider({ tmpRoot: paths.tmp, timeoutMs: () => settings.get().llm.timeoutSec * 1000, logger });
  const chatgpt: LlmProvider = fakeLlm ? new FakeProvider(undefined, scriptedResponse, 'chatgpt')
    : new CodexCliProvider({ tmpRoot: paths.tmp, timeoutMs: () => settings.get().llm.timeoutSec * 1000, logger });
  const providers = new ProviderRegistry({ claude, chatgpt }, () => settings.get().llm.provider);
  const version = (JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }).version;
  const webDist = fileURLToPath(new URL('../../web/dist/', import.meta.url));

  const port = await findFreePort(HOST, 4280, 4299);
  // After a successful install the provider must be re-probed, not served from its availability cache.
  // If the fresh install still cannot be found, log where we looked (the card then asks for a restart).
  const install = new InstallJob({
    logger,
    onDone: (id) => void providers.get(id).checkAvailable({ refresh: true }).then((a) => {
      if (!a.ok && a.reason === 'not-installed') {
        logger.warn('ai_install_done_not_found', {
          provider: id,
          searched: id === 'chatgpt' ? codexSearchRoots() : (process.env.PATH ?? process.env.Path ?? '').split(path.delimiter).filter(Boolean),
        });
      }
    }).catch((err: unknown) => logger.warn('ai_install_recheck_failed', { provider: id, message: err instanceof Error ? err.message : String(err) })),
  });
  const queue = new LlmQueue(() => providers.current());
  const vacancyStore = new VacancyStore({ file: paths.vacanciesFile, textsDir: paths.vacancyTexts }, (event, data) => logger.warn(event, data));
  if (!newerData) vacancyStore.load();
  if (demoLanguage !== null) await seedDemo({ settings, profileStore, vacancyStore, secrets, language: demoLanguage });
  const testFeeds = testPagesPort(process.env, process.argv);
  const vacancySource = testFeeds === null ? new ArbeitsagenturSource() : emptyTestSource;
  const feedRules = addressRules(testFeeds);
  const companies = new Companies({
    file: paths.companies, logger,
    feed: testFeeds === null ? {} : { testBase: `http://127.0.0.1:${testFeeds}`, check: feedRules.check, isPublic: feedRules.addressOk },
  });
  if (!newerData) companies.load();
  const remoteRejects = new RemoteRejects({ file: path.join(path.dirname(paths.companies), 'remote-rejects.json'), logger });
  if (!newerData) remoteRejects.load();
  const searchJob = new SearchJob({
    companies, remoteRejects,
    store: vacancyStore, source: vacancySource, queue, logger,
    profile: () => profileStore.get(), language: () => settings.get().language ?? 'en',
    publishedWithinDays: () => settings.get().vacancies.publishedWithinDays, stateFile: paths.searchState,
  });
  if (!newerData) searchJob.init();
  const applicationStore = new ApplicationStore(paths.applications, (event, data) => logger.warn(event, data));
  if (!newerData) applicationStore.load();
  const sentUnsaved = new SentUnsavedLog(path.join(paths.applications, 'sent-unsaved.json'), (event, data) => logger.warn(event, data));
  sentUnsaved.load();
  const printer = new BrowserPrinter({ tmpRoot: paths.tmp, warn: (event, data) => logger.warn(event, data) });
  // End-to-end runs only: the reader reads the local fixture pages and nothing else (test-pages.ts).
  const testPages = testPagesPort(process.env, process.argv);
  const pageReader = new BrowserPageReader({ tmpRoot: paths.tmp, minChars: MANUAL_TEXT_MIN, ...addressRules(testPages), warn: (event, data) => logger.warn(event, data), log: (event, data) => logger.info(event, data) });
  const pdfFetcher = new HttpPdfFetcher({ log: (event, data) => logger.info(event, data) });
  const contactWindow = new AaContactWindow({ tmpRoot: paths.tmp, warn: (event, data) => logger.warn(event, data), log: (event, data) => logger.info(event, data) });
  const applicationJob = new ApplicationJob({
    store: applicationStore, vacancies: vacancyStore, queue, printer, logger,
    profile: () => profileStore.get(), photo: (p) => profilePhoto(p, profileFiles),
    stateFile: path.join(paths.applications, 'job-state.json'),
  });
  if (!newerData) applicationJob.init();
  const googleAuth = new LibraryGoogleAuth();
  const news = newsSource();
  const fakeMailDir = path.join(paths.tmp, 'fake-mail');
  const fileMailer = new FakeFileMailer(fakeMailDir);
  const updates = new UpdateChecker({
    url: versionJsonUrl(UPDATE_URL, process.env, process.argv, logger), stateFile: path.join(paths.root, 'update-state.json'),
    currentVersion: version, enabled: () => settings.get().updates.check, logger,
  });
  // No ping in demo / fake modes: tests and the demo are not users.
  const usage = shouldPing({ demo, fakeLlm, fakeMail }) ? new UsagePinger({
    url: cloudUrl(process.env, process.argv, logger), stateFile: path.join(paths.root, 'usage-state.json'), version,
    installId: () => settings.get().usage.installId, enabled: () => settings.get().usage.ping, logger,
  }) : null;
  // One-click update (0.11.0): what the installer reported last time (read once), and the leftovers of old attempts.
  const updatesTmp = path.join(paths.tmp, 'updates');
  const statusFile = path.join(paths.root, 'update-status.json');
  cleanOldUpdateFolders(updatesTmp, logger);
  const outcome = readUpdateOutcome(statusFile, logger);
  const updater = new Updater({
    tmpDir: updatesTmp, logger, devSource: devUpdateSource(process.env, process.argv, logger),
    source: () => {
      const a = updates.available();
      return a?.sha256 ? { version: a.version, zipUrl: zipUrlFor(a.version), sha256: a.sha256 } : null;
    },
  });
  const key = newLaunchKey();
  const launchCodes = new LaunchCodes(port);
  if (launchCode) launchCodes.register(launchCode);
  const activity = new Activity();
  // The demo, the fake modes and a newer version's data get no automatic backup.
  const autoBackup = demo || fakeLlm || fakeMail ? null : new AutoBackup({
    dataRoot: paths.root, version, activity, logger,
    folder: () => resolveBackupFolder(settings.get().backups.folder),
    ready: () => !newerData && settings.get().onboarding.completed && dataProblems(paths).length === 0,
  });
  const dailySearch = demo || fakeLlm || fakeMail ? null : new DailySearch({
    job: searchJob, activity, logger, stateFile: path.join(paths.root, 'daily-search.json'),
    ready: () => {
      const s = settings.get();
      if (newerData || !s.vacancies.dailySearch || !s.onboarding.completed || s.llm.provider === null) return false;
      try { assertWishesComplete(profileStore.get().sections.wishes.data); } catch { return false; }
      return true;
    },
  });
  const app = await buildApp({
    dataState: { newer: () => newerData },
    settings, providers, install, queue, logger, version,
    webDist: fs.existsSync(webDist) ? webDist : null,
    allowedHosts: () => [`${HOST}:${port}`, `localhost:${port}`],
    onShutdown: () => void shutdown(),
    profileStore, profileFiles, vacancyStore, vacancySource, companies, pageReader, pdfFetcher, contactWindow, searchJob,
    applicationStore, applicationJob, printer,
    mailer: fakeMail ? new MailRouter(fileMailer, fileMailer) : new MailRouter(new SmtpMailer(), new GmailApiMailer(googleAuth)), secrets, sentUnsaved,
    googleAuth, origin: () => `http://${HOST}:${port}`,
    session: { key, cookieName: cookieName(port) },
    launchCodes,
    activity,
    // News are off (Robert 2026-11-23): nothing is asked and the card has no news section. Test mode follows the same
    // switch and never asks Google News (Ruling R3): while news are on it gets a fixed fake list.
    research: {
      fetchNews: news && devUpdateSourceAllowed(process.env, process.argv) ? fakeNews : news,
      // 0.17.0: one re-try of favourites whose research found no site — real data only, never the demo or a test run.
      retryMarker: demo || fakeLlm || fakeMail ? null : path.join(paths.vacancies, 'research-retry-0170.json'),
    },
    backup: {
      paths, folder: (chosen) => resolveBackupFolder(chosen), openFolder,
      // After a restore every store reads its files again (synchronous: nothing can start in between).
      reload: () => {
        settings.load();
        // Checked before any store reads: a before-restore copy made while the data was newer carries this version's number.
        newerData = dataIsNewer(paths);
        if (newerData) return;
        profileStore.load(); vacancyStore.load(); companies.load(); applicationStore.load(); sentUnsaved.load();
        searchJob.init(); applicationJob.init();
      },
    },
    updates: {
      available: () => updates.available(),
      demoRunning: () => {
        // The demo copy writes its own server.json in <data>demo while it runs.
        if (demo) return false;
        try {
          const info = readJson<ServerInfo>(dataPaths(demoDataRoot(paths.root)).server);
          return Boolean(info && typeof info.pid === 'number' && isAppProcess(info.pid));
        } catch { return false; }
      },
      apply: {
        updater, statusFile, outcome,
        // The installer must outlive this process, which quits right after starting it — started through wscript, hidden
        // (a detached PowerShell exits without running the script: see updates/start-hidden.ts, 0.12.1).
        spawn: async (file, args, opts) => {
          // A test data folder never starts the real installer: it would replace the installed app in %LOCALAPPDATA%
          // while this copy runs on other data.
          if (process.env.BP_DATA_DIR) throw new Error('BP_DATA_DIR is set: no real install from a test data folder');
          return startHidden(file, args, { cwd: opts.cwd, env: opts.env });
        },
      },
    },
    demo: demo ? { active: true } : {
      active: false,
      start: (language) => new DemoLauncher({
        dataRoot: paths.root, entry: fileURLToPath(import.meta.url),
        // Detached: the demo is its own copy with its own Quit; it keeps running if this one is closed first.
        spawn: (file, args, opts) => spawn(file, args, { ...opts, detached: true, stdio: 'ignore' }).unref(),
        find: () => findRunningInstance(dataPaths(demoDataRoot(paths.root)).server),
      }).start(language),
    },
  });

  const shutdown = createShutdown({
    abortAll: () => { updates.stop(); usage?.stop(); autoBackup?.stop(); dailySearch?.stop(); searchJob.stop(); applicationJob.cancel(); queue.abortAll(); },
    close: () => app.close(),
    releaseLock: () => lock.release(),
    serverFile: paths.server,
    closeTimeoutMs: CLOSE_TIMEOUT_MS,
    logger,
    exit: (code) => process.exit(code),
  });

  await app.listen({ host: HOST, port });
  const info: ServerInfo = { port, pid: process.pid, startedAt: new Date().toISOString(), key };
  writeJsonAtomic(paths.server, info);
  logger.info('started', { port, version, fakeLlm, fakeMail, demo });
  if (fakeLlm || fakeMail) {
    logger.warn('fake_mode', { fakeLlm, fakeMail });
    const what = [fakeLlm && 'AI answers are scripted (--fake-llm)', fakeMail && `mail is written to ${fakeMailDir}, nothing is sent (--fake-mail)`];
    console.warn(`FAKE MODE — ${what.filter(Boolean).join('; ')}`);
  }
  if (testPages !== null) {
    logger.warn('test_pages', { port: testPages });
    console.warn(`TEST PAGES — links are read only from http://127.0.0.1:${testPages}, nothing else`);
  }
  updates.start();
  usage?.start();
  autoBackup?.start();
  dailySearch?.start();
  if (noOpen) console.log(`Open BewerbungsPilot: ${openUrl(HOST, port, key)}`);
  else if (launchCode && await waitForRedeem(() => launchCodes.redeemed(launchCode), { seen: () => launchCodes.seen(launchCode) })) logger.info('opened_by_launch_tab');
  else {
    // No "Starting…" tab came (none was opened, another program opens .html files, or the browser blocked it):
    // open the app directly; the late tab can no longer open a second one.
    if (launchCode) { launchCodes.cancel(launchCode); logger.warn('launch_tab_missing'); }
    openBrowser(openUrl(HOST, port, key));
  }
}

main().catch((err: unknown) => {
  const paths = dataPaths(dataRoot());
  createFileLogger(paths.logs).error('fatal', { message: String(err), stack: (err as Error)?.stack });
  process.exit(1);
});
