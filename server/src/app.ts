import fs from 'node:fs';
import Fastify, { type FastifyInstance } from 'fastify';
import fastifyStatic from '@fastify/static';
import { type Language, type SettingsStore } from './data/settings.js';
import type { Logger } from './log.js';
import { LaunchCodes } from './runtime/launch-code.js';
import type { LlmQueue } from './llm/queue.js';
import type { InstallJob } from './llm/install.js';
import type { ProviderRegistry } from './llm/providers.js';
import type { ProfileFiles } from './profile/files.js';
import type { ProfileStore } from './profile/store.js';
import type { ApplicationJob } from './applications/job.js';
import type { PdfPrinter } from './applications/pdf.js';
import type { ApplicationStore } from './applications/store.js';
import type { GoogleAuth } from './mail/google-auth.js';
import type { Mailer } from './mail/mailer.js';
import type { SentUnsavedLog } from './applications/sent-unsaved.js';
import type { SecretStore } from './mail/secret.js';
import type { Companies } from './vacancies/companies.js';
import { ResearchJob } from './research/job.js';
import type { fetchNews as FetchNews } from './research/news.js';
import type { PageReader } from './vacancies/sources/page-reader.js';
import type { PdfFetcher } from './vacancies/sources/pdf-fetch.js';
import type { ContactWindow } from './vacancies/sources/aa-contact-window.js';
import type { SearchJob } from './vacancies/search-job.js';
import type { VacancySource } from './vacancies/sources/types.js';
import type { VacancyStore } from './vacancies/store.js';
import { type BackupRouteDeps } from './backup/routes.js';
import { BatchJob } from './batch/job.js';
import type { Activity } from './runtime/activity.js';
import type { AvailableUpdate } from './updates/checker.js';
import { UpdateOutcome, type SpawnOptions } from './updates/apply.js';
import type { Updater } from './updates/updater.js';
import { errorBody, registerGuards } from './app/guards.js';
import { registerCoreRoutes } from './app/core.js';
import { registerLaunchRoutes } from './app/launch.js';
import { registerFeatureRoutes } from './app/features.js';
export { browserWork } from './app/browser-work.js';

// buildApp wires the route groups under ./app/ (0.18.0 split): guards, core, launch, features.
export interface AppDeps {
  settings: SettingsStore;
  /** All AI helpers; the current one is read from settings on every request. */
  providers: ProviderRegistry;
  install: InstallJob;
  queue: LlmQueue;
  logger: Logger;
  version: string;
  webDist: string | null;
  /** Accepted Host header values, e.g. ["127.0.0.1:4280", "localhost:4280"]. */
  allowedHosts: () => string[];
  onShutdown: () => void;
  profileStore: ProfileStore;
  profileFiles: ProfileFiles;
  vacancyStore: VacancyStore;
  vacancySource: VacancySource;
  companies: Companies;
  /** Opens pasted vacancy links that are not Arbeitsagentur (spec, section 6a). */
  pageReader: PageReader;
  /** Downloads PDFs behind pasted links (link field and the note, spec 0.9.1 A). */
  pdfFetcher: PdfFetcher;
  /** The visible "find contact" window for Arbeitsagentur offers (spec 0.9.1 B; used by the contact routes). */
  contactWindow: ContactWindow;
  searchJob: SearchJob;
  applicationStore: ApplicationStore;
  applicationJob: ApplicationJob;
  printer: PdfPrinter;
  mailer: Mailer;
  secrets: SecretStore;
  /** Emails that went out but were not recorded (never sent again). */
  sentUnsaved: SentUnsavedLog;
  googleAuth: GoogleAuth;
  /** The address this server is reached at, e.g. `http://127.0.0.1:4280` (the Google sign-in comes back to it). */
  origin: () => string;
  /** How long "Disconnect" waits for Google to revoke the key (default 10 s). */
  revokeTimeoutMs?: number;
  /** This launch's key (also in server.json) and the port-named cookie that carries it in the browser. */
  session: { key: string; cookieName: string };
  /** One-time codes of the "Starting…" tab (0.12.0); production shares one with index.ts. */
  launchCodes?: LaunchCodes;
  /** Work in flight without its own job state (sends, a restore). */
  activity: Activity;
  /** Backups (spec 0.9.0): the data folder, the backup folder, re-reading every store after a restore, Explorer. */
  backup: Pick<BackupRouteDeps, 'paths' | 'folder' | 'reload' | 'openFolder' | 'maxUploadBytes'>;
  /** What the daily update check found (spec 0.9.0, 3.3). */
  updates: {
    available: () => AvailableUpdate | null;
    /** Whether the demo copy (its own program, started from this app) is running; an update must wait for it to be closed. */
    demoRunning?: () => boolean;
    /** One-click update (0.11.0): production passes the real Updater and spawn; tests pass fakes. Shutdown is `onShutdown`. */
    apply?: { updater: Pick<Updater, 'prepare'>; spawn: (file: string, args: string[], opts: SpawnOptions) => Promise<{ kill?: () => void } | void>; statusFile: string; outcome: UpdateOutcome; startWaitMs?: number; startPollMs?: number };
  };
  /** Our cloud service for feedback (spec 0.11.0); tests inject `fetch` and a URL. Default: the real one. */
  cloud?: { url: string; fetch?: typeof fetch };
  /**
   * Company research (0.13.0): where news come from — Google News in production, a fixed list in test mode
   * (Ruling R3); tests always pass a fake, so no test reaches the network.
   */
  research: {
    /** null: news off. */ fetchNews: typeof FetchNews | null; /** Tests: the job, to wait until it is idle. */ onJob?: (job: ResearchJob) => void;
    /** 0.17.0: the marker file of the one-time re-try of empty research; null/absent = no re-try. */
    retryMarker?: string | null;
  };
  /** Tests: the batch job (0.16.0), to wait until it is idle. */
  batch?: { onJob?: (job: BatchJob) => void };
  /** The data on disk is from a newer app version (0.13.4): the API refuses everything that reads or writes it. */
  dataState?: { newer: () => boolean };
  /** «Try the demo» (spec 0.10.0): `active` = this copy is the demo; `start` opens the demo copy from the real app. */
  demo?: { active: boolean; start?: (language: Language) => Promise<{ url: string }> };
}

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const app = Fastify({ logger: false, bodyLimit: 1_000_000 });
  registerGuards(app, deps);
  registerCoreRoutes(app, deps);
  registerLaunchRoutes(app, deps);
  await registerFeatureRoutes(app, deps);

  if (deps.webDist && fs.existsSync(deps.webDist)) {
    await app.register(fastifyStatic, { root: deps.webDist, prefix: '/' });
  }

  app.setNotFoundHandler((req, reply) => {
    if (req.url.startsWith('/api/') || req.method !== 'GET' || !deps.webDist || !fs.existsSync(deps.webDist)) {
      return reply.code(404).send(errorBody('NOT_FOUND', `${req.method} ${req.url}`));
    }
    return reply.sendFile('index.html');
  });

  return app;
}
