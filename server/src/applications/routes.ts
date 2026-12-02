import type { Profile } from '@bp/shared';
import type { SettingsStore } from '../data/settings.js';
import type { LlmQueue } from '../llm/queue.js';
import type { Logger } from '../log.js';
import type { Mailer } from '../mail/mailer.js';
import type { SecretStore } from '../mail/secret.js';
import type { ProfileFiles } from '../profile/files.js';
import type { VacancyStore } from '../vacancies/store.js';
import type { Activity } from '../runtime/activity.js';
import { type ApplicationJob } from './job.js';
import { type PdfPrinter } from './pdf.js';
import type { ApplicationStore } from './store.js';
import type { SentUnsavedLog } from './sent-unsaved.js';
import type { FastifyInstance } from 'fastify';
import { routeContext } from './routes/context.js';
import { registerPackageRoutes } from './routes/package.js';
import { registerLifecycleRoutes } from './routes/lifecycle.js';
import { registerFileRoutes } from './routes/files.js';
import { registerSendRoutes } from './routes/send.js';
import { registerReplyRoutes } from './routes/replies.js';
export { SHORT_TEXT } from './routes/schemas.js';

// The application routes, one module per topic under ./routes/ (0.18.0). This entry keeps its name and signature.
export interface ApplicationRouteDeps {
  store: ApplicationStore; job: ApplicationJob; printer: PdfPrinter; vacancies: VacancyStore; files: ProfileFiles;
  profile: () => Profile; logger: Logger; settings: SettingsStore; mailer: Mailer; secrets: SecretStore; sentUnsaved: SentUnsavedLog; queue: LlmQueue; activity: Activity; now?: () => Date; newId?: () => string;
}

export async function registerApplicationRoutes(app: FastifyInstance, d: ApplicationRouteDeps): Promise<void> {
  const c = routeContext(d);
  registerPackageRoutes(app, d, c);
  registerLifecycleRoutes(app, d, c);
  registerFileRoutes(app, d, c);
  registerSendRoutes(app, d, c);
  registerReplyRoutes(app, d, c);
}
