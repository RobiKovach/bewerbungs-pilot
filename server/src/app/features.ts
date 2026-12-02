// The feature route groups (profile, vacancies, applications, mail, backups, updates…) and their jobs. Split from app.ts in 0.18.0; behaviour unchanged.
import type { FastifyInstance } from 'fastify';
import { registerProfileRoutes } from '../profile/routes.js';
import { registerNachweisProfileRoutes } from '../profile/nachweis-routes.js';
import { registerNachweisRoutes } from '../nachweis/routes.js';
import { registerApplicationRoutes } from '../applications/routes.js';
import { registerInterviewRoutes } from '../interview/routes.js';
import { registerMailRoutes } from '../mail/routes.js';
import { registerVacancyRoutes } from '../vacancies/routes.js';
import { ResearchJob } from '../research/job.js';
import { registerResearchRoutes } from '../research/routes.js';
import { registerBackupRoutes } from '../backup/routes.js';
import { profileHasData, registerTransferRoutes, removeTransferLeftovers } from '../backup/transfer-routes.js';
import { checkOnline } from '../batch/online.js';
import { submittedOf } from '../applications/views.js';
import { BatchJob } from '../batch/job.js';
import { registerBatchRoutes } from '../batch/routes.js';
import { BatchStore } from '../batch/store.js';
import { registerUpdateRoutes } from '../updates/routes.js';
import { UpdateApplier } from '../updates/apply.js';
import { cloudUrl } from '../usage/cloud.js';
import { registerUsageRoutes } from '../usage/routes.js';
import { APPLICATIONS_SCHEMA_VERSION, PACKAGE_SCHEMA_VERSION } from '../applications/schema.js';
import { VACANCIES_SCHEMA_VERSION } from '../vacancies/schema.js';
import { PROFILE_SCHEMA_VERSION } from '../profile/schema.js';
import type { AppDeps } from '../app.js';
import { browserWork } from './browser-work.js';

export async function registerFeatureRoutes(app: FastifyInstance, deps: AppDeps): Promise<void> {
  await registerProfileRoutes(app, {
    store: deps.profileStore, files: deps.profileFiles, queue: deps.queue, logger: deps.logger,
    language: () => deps.settings.get().language ?? 'en',
  });
  // After the profile routes: the blank upload uses the multipart parser they register.
  await registerNachweisProfileRoutes(app, {
    store: deps.profileStore, files: deps.profileFiles, queue: deps.queue, logger: deps.logger,
    language: () => deps.settings.get().language ?? 'en',
  });
  await registerNachweisRoutes(app, {
    applications: deps.applicationStore, vacancies: deps.vacancyStore, profile: () => deps.profileStore.get(),
    files: deps.profileFiles, activity: deps.activity, logger: deps.logger,
  });

  // One wrapped reader for "find contact", pasted links and the research: every session counts as browser work.
  const pageReader = browserWork(deps.activity, deps.pageReader);
  const language = () => deps.settings.get().language ?? 'en';
  const research = new ResearchJob({
    store: deps.vacancyStore, reader: pageReader, fetchNews: deps.research.fetchNews, queue: deps.queue, logger: deps.logger,
    activity: deps.activity, language,
  });
  deps.research.onJob?.(research);
  if (deps.research.retryMarker && !deps.dataState?.newer()) {
    try {
      const s = deps.settings.get();
      const queued = research.retryEmptyOnce(deps.research.retryMarker, s.vacancies.researchFavorites && s.llm.provider !== null);
      if (queued > 0) deps.logger.info('research.retry_empty', { queued });
    } catch (err) {
      deps.logger.warn('research.retry_empty_failed', { message: err instanceof Error ? err.message : String(err) });
    }
  }
  await registerVacancyRoutes(app, {
    research, applications: deps.applicationStore, companies: deps.companies,
    store: deps.vacancyStore, source: deps.vacancySource, pageReader, pdfFetcher: deps.pdfFetcher, contactWindow: browserWork(deps.activity, deps.contactWindow), queue: deps.queue, job: deps.searchJob, logger: deps.logger, activity: deps.activity,
    profile: () => deps.profileStore.get(), language, researchFavorites: () => deps.settings.get().vacancies.researchFavorites,
  });
  await registerResearchRoutes(app, { store: deps.vacancyStore, job: research, activity: deps.activity });

  // The batch (0.16.0): batch.json beside the data folders, so no backup or transfer file carries it.
  // Pasted-link favourites are checked after each search (0.17.0), with the same page check as the batch.
  deps.searchJob.usePageChecks({
    online: (v, signal) => checkOnline(v, { source: deps.vacancySource, reader: pageReader, logger: deps.logger }, signal),
    applied: (vacancyId) => deps.applicationStore.all().some((p) => p.vacancyId === vacancyId && submittedOf(p) !== null),
    browserFree: () => !research.busy(),
  });
  const batchStore = new BatchStore(deps.backup.paths.batchFile, deps.logger);
  const batch = new BatchJob({
    store: batchStore, vacancies: deps.vacancyStore, applications: deps.applicationStore, packages: deps.applicationJob, research,
    online: (v, signal) => checkOnline(v, { source: deps.vacancySource, reader: pageReader, logger: deps.logger }, signal),
    profile: () => deps.profileStore.get(), logger: deps.logger,
  });
  if (!deps.dataState?.newer()) batch.init();
  deps.batch?.onJob?.(batch);
  app.addHook('onClose', async () => { batch.abort(); });
  await registerBatchRoutes(app, { job: batch, activity: deps.activity });

  await registerApplicationRoutes(app, {
    store: deps.applicationStore, job: deps.applicationJob, printer: deps.printer, vacancies: deps.vacancyStore,
    files: deps.profileFiles, profile: () => deps.profileStore.get(), logger: deps.logger,
    settings: deps.settings, mailer: deps.mailer, secrets: deps.secrets, sentUnsaved: deps.sentUnsaved, queue: deps.queue,
    activity: deps.activity,
  });

  await registerInterviewRoutes(app, {
    store: deps.applicationStore, vacancies: deps.vacancyStore, profile: () => deps.profileStore.get(), settings: deps.settings,
    queue: deps.queue, activity: deps.activity, logger: deps.logger,
  });

  await registerMailRoutes(app, { settings: deps.settings, mailer: deps.mailer, secrets: deps.secrets, logger: deps.logger,
    googleAuth: deps.googleAuth, origin: deps.origin, activity: deps.activity, revokeTimeoutMs: deps.revokeTimeoutMs });

  // After the profile routes: restore-upload uses the multipart parser they register.
  await registerBackupRoutes(app, {
    ...deps.backup, version: deps.version, searchJob: deps.searchJob, applicationJob: deps.applicationJob, queue: deps.queue,
    activity: deps.activity, settings: deps.settings, secrets: deps.secrets, googleAuth: deps.googleAuth, logger: deps.logger,
    revokeTimeoutMs: deps.revokeTimeoutMs, researchBusy: () => research.busy(), batchBusy: () => batch.running(),
    // The restored data may not have the batch's offers: the batch is dropped with the old data.
    reload: () => { deps.backup.reload(); batchStore.remove(); },
  });

  await removeTransferLeftovers(deps.backup.paths.tmp, (event, data) => deps.logger.warn(event, data));
  await registerTransferRoutes(app, {
    paths: deps.backup.paths, version: deps.version, activity: deps.activity, logger: deps.logger, maxUploadBytes: deps.backup.maxUploadBytes,
    // A connected mailbox counts too: an import forgets its key (and revokes the Google one).
    hasData: () => deps.vacancyStore.list().length > 0 || deps.applicationStore.list().length > 0 || profileHasData(deps.profileStore.get()) || deps.settings.get().mail !== null,
  });

  await registerUsageRoutes(app, { settings: deps.settings, version: deps.version, url: deps.cloud?.url ?? cloudUrl(), fetch: deps.cloud?.fetch, logger: deps.logger,
    diagnostics: () => {
      const s = deps.settings.get();
      return {
        logDir: deps.backup.paths.logs, provider: s.llm.provider, mailKind: s.mail?.kind ?? null,
        schemas: { settings: s.schemaVersion, profile: PROFILE_SCHEMA_VERSION, vacancies: VACANCIES_SCHEMA_VERSION, applications: APPLICATIONS_SCHEMA_VERSION, package: PACKAGE_SCHEMA_VERSION },
      };
    },
  });
  // The demo copy has no one-click update (its installer would act on the real program and data).
  const applier = deps.updates.apply && deps.demo?.active !== true ? new UpdateApplier({
    updater: deps.updates.apply.updater, activity: deps.activity, available: () => deps.updates.available(), version: deps.version,
    enabled: () => deps.settings.get().updates.check, statusFile: deps.updates.apply.statusFile, spawn: deps.updates.apply.spawn, startWaitMs: deps.updates.apply.startWaitMs, startPollMs: deps.updates.apply.startPollMs,
    shutdown: deps.onShutdown, logger: deps.logger,
    busy: () => {
      const active = deps.activity.active();
      if (deps.updates.demoRunning?.()) return 'demo';
      if (active.includes('restore')) return 'restore';
      if (active.includes('export') || active.includes('nachweis')) return 'export';
      if (deps.searchJob.state().state === 'running') return 'search';
      if (deps.applicationJob.state().state === 'running' || batch.running()) return 'package';
      const q = deps.queue.status();
      if (q.running || q.queued > 0 || active.includes('interview')) return 'ai';
      if (active.includes('send')) return 'send';
      if (deps.install.status().state === 'running') return 'install';
      // A research between its page reading and its AI summary still holds the card: it counts as browser work.
      if (active.includes('browser') || research.busy()) return 'browser';
      return null;
    },
  }) : undefined;
  await registerUpdateRoutes(app, { settings: deps.settings, version: deps.version, available: () => deps.updates.available(), apply: applier, outcome: deps.updates.apply?.outcome, installable: deps.demo?.active !== true });
}
