import { saveFile, type SaveResult } from './files/save';
import { transferFileName } from './files/names';
import type {
  ApplicationJobState, ApplicationListView, BatchItemAction, BatchView, BackupInfo, BackupListView, BackupMeta, ApplicationStats, ApplicationView, DocLanguage, LetterPatch, NewPackageInfo, OutcomeStatus, PackageReadiness, PersonalFinding, UnsavedPackageText,
  ContactFindView, ContactProposal, FeedbackInput, FeedbackResult, ContactSource, CvResult, CvSectionId, DataState, ErrorReason, GoogleSignInStatus, InstallStatus, InterviewPrepView, Language, LlmCheck, MailDraft, MailProvider, MailSecurity, MailSettingsView, ManualAddView, ManualEdit, ManualInput, ProfileView, ProviderId, SearchState, SectionDataMap,
  NachweisSetup, NachweisView, SectionId, Settings, SettingsPatch, SimilarTitlesView, CompaniesView, StoryAnswer, StoryInput, UpdateProgress, UpdatesView, VacancyContact, VacancyListView, VacancyTextView, VacancyView, WishesData,
} from './types';

/** Password is optional: left out = keep the saved one. Language = the interface language of the test email. */
export interface MailSaveBody {
  address: string; senderName: string; host: string; port: number; security: MailSecurity;
  user: string; password?: string; language: Language;
}

/** What the send dialog starts with (GET send-draft). */
export interface SendDraft {
  to: string; subject: string; body: string; attachments: { name: string; size: number }[]; totalSize: number; mailReady: boolean;
}

export class ApiError extends Error {
  constructor(
    public readonly code: string,
    public readonly details: string,
    public readonly reason?: ErrorReason,
    public readonly params?: Record<string, string | number>,
    /** The current state some errors come with (CONFLICT), so the page can show it right away. */
    public readonly view?: ProfileView,
  ) {
    super(code);
    this.name = 'ApiError';
  }
}

const CLIENT_HEADER = { 'X-BP-Client': '1' };

const noSessionListeners = new Set<() => void>();

/**
 * Called when the server refuses a request for a missing or old launch key (the page was not opened via the
 * shortcut, e.g. a bookmark after a restart). Returns the unsubscribe function.
 */
export function onNoSession(listener: () => void): () => void {
  noSessionListeners.add(listener);
  return () => { noSessionListeners.delete(listener); };
}

let noSessionMuted = false;
/**
 * During an update the server goes away and a new one (with a new launch key) starts: the old tab must keep its own
 * "Done…" text instead of switching to the "open via shortcut" screen. Muted from the moment the update is accepted.
 */
export function muteNoSession(on: boolean): void { noSessionMuted = on; }

/** Shows the "open via shortcut" screen when the server refused a request for its launch key (also for raw fetches). */
export function reportNoSession(status: number, code: string | undefined): void {
  if (!noSessionMuted && status === 401 && code === 'NO_SESSION') noSessionListeners.forEach((l) => l());
}

async function send<T>(url: string, init: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    throw new ApiError('SERVER_UNREACHABLE', String(err));
  }
  const data = (await res.json().catch(() => null)) as {
    error?: { code?: string; detailsForLog?: string; reason?: ErrorReason; params?: Record<string, string | number> };
    view?: ProfileView;
  } | null;
  if (!res.ok) {
    reportNoSession(res.status, data?.error?.code);
    throw new ApiError(data?.error?.code ?? 'UNKNOWN', data?.error?.detailsForLog ?? `HTTP ${res.status}`, data?.error?.reason, data?.error?.params, data?.view);
  }
  return data as T;
}

function request<T>(method: string, url: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const headers: Record<string, string> = { ...CLIENT_HEADER };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  return send<T>(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal });
}

/**
 * One file as multipart/form-data. No Content-Type header: the browser adds it with the boundary.
 * `fields` go before the file: the server reads them when the file starts, a later field would be timing-dependent.
 */
function upload<T>(url: string, file: Blob, filename: string, signal?: AbortSignal, fields: Record<string, string> = {}): Promise<T> {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.append(name, value);
  form.append('file', file, filename);
  return send<T>(url, { method: 'POST', headers: { ...CLIENT_HEADER }, body: form, signal });
}

const fileName = (file: Blob, fallback: string) => (file instanceof File && file.name ? file.name : fallback);

export const api = {
  getSettings: () => request<Settings>('GET', '/api/settings'),
  patchSettings: (patch: SettingsPatch) => request<Settings>('PATCH', '/api/settings', patch),
  checkLlm: (provider?: ProviderId, refresh = false) => {
    const q = new URLSearchParams({ ...(provider ? { provider } : {}), ...(refresh ? { refresh: '1' } : {}) }).toString();
    return request<LlmCheck>('GET', `/api/llm/check${q ? `?${q}` : ''}`);
  },
  testLlm: (language: Language, signal?: AbortSignal) => request<{ greeting: string }>('POST', '/api/llm/test', { language }, signal),
  getMail: () => request<MailSettingsView>('GET', '/api/mail/settings'),
  mailProviders: () => request<MailProvider[]>('GET', '/api/mail/providers'),
  saveMail: (body: MailSaveBody) => request<MailSettingsView>('PUT', '/api/mail/settings', body),
  disconnectMail: () => request<MailSettingsView>('DELETE', '/api/mail/settings'),
  googleStart: (address: string) => request<{ url: string }>('POST', '/api/mail/google/start', { address }),
  googleStatus: () => request<GoogleSignInStatus>('GET', '/api/mail/google/status'),
  googleSave: (body: { senderName: string; language: Language }) => request<MailSettingsView>('POST', '/api/mail/google/save', body),
  openLogin: (provider?: ProviderId) => request<{ ok: true }>('POST', '/api/llm/open-login', provider ? { provider } : {}),
  installLlm: (provider: ProviderId) => request<InstallStatus>('POST', '/api/llm/install', { provider }),
  installStatus: () => request<InstallStatus>('GET', '/api/llm/install'),
  shutdown: () => request<{ ok: true }>('POST', '/api/shutdown', {}),
  /** `demo`: this copy is the demo (spec 0.10.0); missing on older servers. */
  health: () => request<{ ok: true; app: string; version: string; demo?: boolean }>('GET', '/api/health'),
  /** Starts the demo copy of the app and answers with the address that opens it. */
  startDemo: (language: Language) => request<{ url: string }>('POST', '/api/demo', { language }),

  listBackups: () => request<BackupListView>('GET', '/api/backups'),
  /** null = back to the automatic folder; answers with the list from the new folder. */
  setBackupFolder: (folder: string | null) => request<BackupListView>('PUT', '/api/backups/folder', { folder }),
  createBackup: () => request<BackupInfo>('POST', '/api/backups', {}),
  restoreBackup: (name: string) => request<{ restored: BackupMeta; beforeRestore: BackupInfo }>('POST', '/api/backups/restore', { name }),
  restoreBackupUpload: (file: File) => upload<{ restored: BackupMeta; beforeRestore: BackupInfo }>('/api/backups/restore-upload', file, fileName(file, 'backup.zip')),
  /** Saves the transfer file (with a password when given). The password only goes into this one request. */
  /** The person chooses where the file goes ("Save as", 0.13.1); 'cancelled' when the window was closed. */
  exportTransfer: (password: string | null): Promise<SaveResult> => saveFile({
    suggestedName: transferFileName(new Date(), Boolean(password)),
    kind: 'zip',
    make: () => fetch('/api/transfer/export', { method: 'POST', headers: { ...CLIENT_HEADER, 'Content-Type': 'application/json' }, body: JSON.stringify(password ? { password } : {}) }),
  }),
  /** Whether this PC already holds data an import would replace. */
  transferStatus: () => request<{ hasData: boolean }>('GET', '/api/transfer/status'),
  /** Opens a transfer file or a backup. The password only goes into this one request. */
  importTransfer: (file: File, password: string | null) => upload<{ restored: BackupMeta; beforeRestore: BackupInfo }>(
    '/api/backups/restore-upload', file, fileName(file, 'backup.zip'), undefined, password ? { password } : {},
  ),
  openBackupFolder: () => request<{ ok: true }>('POST', '/api/backups/open-folder', {}),
  getDataState: () => request<DataState>('GET', '/api/data-state'),
  dismissDataProblems: () => request<unknown>('POST', '/api/data-state/dismiss'),
  getUpdates: () => request<UpdatesView>('GET', '/api/updates'),
  /** The developer's mailbox: 204 on success; FEEDBACK_FAILED (reason offline | limit | server) otherwise. */
  sendFeedback: (body: FeedbackInput) => request<FeedbackResult>('POST', '/api/feedback', body),
  /** Exactly the technical data a report would carry (0.18.0), shown before the person ticks the box. */
  feedbackDiagnostics: () => request<{ text: string }>('GET', '/api/feedback/diagnostics'),
  /** Personal data in an unsent feedback text (the profile does not count as allowed here). */
  checkFeedbackText: (text: string, email: string, signal?: AbortSignal) =>
    request<{ warnings: PersonalFinding[] }>('POST', '/api/feedback/check-text', { text, email }, signal),
  /** 202 when the update started; 409 updateRunning | noUpdate | busy (params.what). */
  applyUpdate: () => request<UpdateProgress>('POST', '/api/updates/apply', {}),
  updateProgress: () => request<UpdateProgress>('GET', '/api/updates/progress'),
  dismissUpdate: (version: string) => request<unknown>('POST', '/api/updates/dismiss', { version }),

  getProfile: () => request<ProfileView>('GET', '/api/profile'),
  setWizard: (step: 1 | 2 | 3 | 4, completed = false) =>
    request<ProfileView>('PUT', '/api/profile/wizard', completed ? { step, completed } : { step }),
  saveSection: <K extends SectionId>(id: K, data: SectionDataMap[K]) => request<ProfileView>('PUT', `/api/profile/sections/${id}`, { data }),
  confirmSection: (id: SectionId) => request<ProfileView>('POST', `/api/profile/sections/${id}/confirm`, {}),
  /** "All correct" on the short welcome steps' summary (0.16.0): every section, with the wishes from that screen. */
  confirmAll: (wishes: WishesData) => request<ProfileView>('POST', '/api/profile/confirm-all', { wishes }),
  /** A new CV's version of a section the person had worked on: take it, or keep their own. */
  /** `seen` = the proposal the page showed (see `proposalSeen`); the server refuses with CONFLICT if it changed since. */
  acceptProposal: (id: CvSectionId, seen: string) => request<ProfileView>('POST', `/api/profile/sections/${id}/proposal/accept`, { seen }),
  rejectProposal: (id: CvSectionId) => request<ProfileView>('POST', `/api/profile/sections/${id}/proposal/reject`, {}),
  uploadCv: (file: File, signal?: AbortSignal) => upload<CvResult>('/api/profile/cv', file, fileName(file, 'cv'), signal),
  askFollowUps: (signal?: AbortSignal) => request<ProfileView>('POST', '/api/profile/followups', {}, signal),
  skipFollowUps: () => request<ProfileView>('DELETE', '/api/profile/followups'),
  /** keepOthers: forget only the answered questions (the short welcome steps ask one at a time). */
  structureStories: (answers: StoryAnswer[], signal?: AbortSignal, keepOthers = false) =>
    request<ProfileView>('POST', '/api/profile/stories/structure', keepOthers ? { answers, keepOthers } : { answers }, signal),
  addStory: (story: StoryInput) => request<ProfileView>('POST', '/api/profile/stories', story),
  saveStory: (id: string, story: StoryInput & { confirmed: boolean }) => request<ProfileView>('PUT', `/api/profile/stories/${id}`, story),
  deleteStory: (id: string) => request<ProfileView>('DELETE', `/api/profile/stories/${id}`),
  setNeverMention: (items: string[]) => request<ProfileView>('PUT', '/api/profile/never-mention', items),
  uploadPhoto: (image: Blob) => upload<ProfileView>('/api/profile/files?kind=photo', image, 'photo.jpg'),
  uploadDocument: (file: File, label: string, attachAlways: boolean) => upload<ProfileView>(
    `/api/profile/files?kind=document&label=${encodeURIComponent(label)}&attachAlways=${attachAlways ? 1 : 0}`, file, fileName(file, 'document.pdf'),
  ),
  saveDocument: (id: string, label: string, attachAlways: boolean) =>
    request<ProfileView>('PUT', `/api/profile/files/${id}`, { label, attachAlways }),
  deleteFile: (id: string) => request<ProfileView>('DELETE', `/api/profile/files/${id}`),
  fileUrl: (id: string) => `/api/profile/files/${id}`,

  // Bewerbungsnachweis (0.15.0): the setup lives in the profile; building marks nothing, `mark` does after saving.
  nachweis: {
    get: () => request<NachweisView>('GET', '/api/nachweis'),
    saveSetup: (body: Pick<NachweisSetup, 'audience' | 'personName' | 'measure' | 'office'>) => request<ProfileView>('PUT', '/api/profile/nachweis', body),
    uploadBlank: (file: File) => upload<ProfileView>('/api/profile/nachweis/blank', file, fileName(file, 'Bewerbungsnachweis.docx')),
    removeBlank: () => request<ProfileView>('DELETE', '/api/profile/nachweis/blank'),
    mark: (ids: string[], fileName: string) => request<NachweisView>('POST', '/api/nachweis/mark', { applicationIds: ids, fileName }),
    /** For `saveFile.make`: the filled Word file. */
    buildRequest: (ids: string[]) => () => fetch('/api/nachweis/build', {
      method: 'POST', headers: { ...CLIENT_HEADER, 'Content-Type': 'application/json' }, body: JSON.stringify({ applicationIds: ids }),
    }),
  },

  listVacancies: () => request<VacancyListView>('GET', '/api/vacancies'),
  vacancyText: (id: string) => request<VacancyTextView>('GET', `/api/vacancies/${encodeURIComponent(id)}/text`),
  refreshVacancyText: (id: string, signal?: AbortSignal) => request<VacancyView>('POST', `/api/vacancies/${encodeURIComponent(id)}/text/refresh`, {}, signal),
  setVacancyStatus: (id: string, status: 'new' | 'favorite' | 'hidden', signal?: AbortSignal) =>
    request<VacancyView>('POST', `/api/vacancies/${encodeURIComponent(id)}/status`, { status }, signal),
  /** "Keep" on a favourite removed from the board (0.17.0): no warning for it any more. */
  keepOfflineVacancy: (id: string) => request<VacancyView>('POST', `/api/vacancies/${encodeURIComponent(id)}/offline-keep`, {}),
  scoreVacancy: (id: string, signal?: AbortSignal) => request<VacancyView>('POST', `/api/vacancies/${encodeURIComponent(id)}/score`, {}, signal),
  editVacancy: (id: string, edit: ManualEdit) => request<VacancyView>('PATCH', `/api/vacancies/${encodeURIComponent(id)}`, edit),
  addManualVacancy: (input: ManualInput, signal?: AbortSignal) => request<ManualAddView>('POST', '/api/vacancies/manual', input, signal),
  // Employer contact (0.9.1 B): find/parse only propose; nothing is saved until saveVacancyContact / saveApplicationContact.
  findContact: (id: string, from: ContactSource, signal?: AbortSignal) => request<ContactFindView>('POST', `/api/vacancies/${encodeURIComponent(id)}/contact/find`, { from }, signal),
  parseContact: (id: string, text: string, signal?: AbortSignal) => request<ContactProposal>('POST', `/api/vacancies/${encodeURIComponent(id)}/contact/parse`, { text }, signal),
  // Company research (0.13.0): starting answers at once (queued); the card asks again while it is queued/running.
  startResearch: (id: string) => request<VacancyView>('POST', `/api/vacancies/${encodeURIComponent(id)}/research`, {}),
  stopResearch: (id: string) => request<VacancyView>('DELETE', `/api/vacancies/${encodeURIComponent(id)}/research`),
  hideFact: (id: string, factId: string, hidden: boolean) =>
    request<VacancyView>('PATCH', `/api/vacancies/${encodeURIComponent(id)}/research/facts/${encodeURIComponent(factId)}`, { hidden }),
  setResearchWebsite: (id: string, url: string) => request<VacancyView>('PUT', `/api/vacancies/${encodeURIComponent(id)}/research/website`, { url }),
  saveVacancyContact: (id: string, contact: VacancyContact | null) => request<VacancyView>('PUT', `/api/vacancies/${encodeURIComponent(id)}/contact`, contact),
  listCompanies: () => request<CompaniesView>('GET', '/api/companies'),
  addCompany: (url: string, name: string, signal?: AbortSignal) => request<CompaniesView>('POST', '/api/companies', { url, name }, signal),
  removeCompany: (id: string) => request<CompaniesView>('DELETE', `/api/companies/${encodeURIComponent(id)}`),
  declineCompanySuggestion: (key: string) => request<CompaniesView>('POST', '/api/companies/suggestions/decline', { key }),
  similarTitles: (signal?: AbortSignal) => request<SimilarTitlesView>('POST', '/api/vacancies/similar-titles', {}, signal),
  searchSeen: (startedAt: string | null) => request<SearchState>('POST', '/api/vacancies/search/seen', { startedAt }),
  startSearch: () => request<SearchState>('POST', '/api/vacancies/search', {}),
  // The batch (0.16.0): every call answers the whole batch view.
  batch: () => request<BatchView>('GET', '/api/batch'),
  startBatch: (vacancyIds: string[]) => request<BatchView>('POST', '/api/batch', { vacancyIds }),
  stopBatch: () => request<BatchView>('POST', '/api/batch/stop', {}),
  resumeBatch: () => request<BatchView>('POST', '/api/batch/resume', {}),
  clearBatch: () => request<BatchView>('POST', '/api/batch/clear', {}),
  batchItem: (vacancyId: string, action: BatchItemAction) => request<BatchView>('POST', `/api/batch/items/${encodeURIComponent(vacancyId)}/${action}`, {}),
  searchState: () => request<SearchState>('GET', '/api/vacancies/search'),
  stopSearch: () => request<SearchState>('POST', '/api/vacancies/search/stop', {}),
  listApplications: () => request<ApplicationListView>('GET', '/api/applications'),
  applicationStats: () => request<ApplicationStats>('GET', '/api/applications/stats'),
  newPackageInfo: (vacancyId: string) => request<NewPackageInfo>('GET', `/api/applications/new?vacancyId=${encodeURIComponent(vacancyId)}`),
  packageReadiness: () => request<PackageReadiness>('GET', '/api/applications/readiness'),
  applicationJob: () => request<ApplicationJobState>('GET', '/api/applications/job'),
  cancelApplicationJob: () => request<ApplicationJobState>('POST', '/api/applications/job/cancel', {}),
  createPackage: (vacancyId: string, language: DocLanguage) => request<ApplicationJobState>('POST', '/api/applications', { vacancyId, language }),
  getApplication: (id: string) => request<ApplicationView>('GET', `/api/applications/${encodeURIComponent(id)}`),
  patchLetter: (id: string, patch: LetterPatch) => request<ApplicationView>('PATCH', `/api/applications/${encodeURIComponent(id)}/letter`, patch),
  patchProfil: (id: string, profil: string) => request<ApplicationView>('PATCH', `/api/applications/${encodeURIComponent(id)}/cv-profil`, { profil }),
  patchHeadline: (id: string, headline: string) => request<ApplicationView>('PATCH', `/api/applications/${encodeURIComponent(id)}/cv-headline`, { headline }),
  setAttachments: (id: string, ids: string[]) => request<ApplicationView>('PATCH', `/api/applications/${encodeURIComponent(id)}/attachments`, { ids }),
  reviseLetter: (id: string, instruction: string) => request<ApplicationJobState>('POST', `/api/applications/${encodeURIComponent(id)}/revise`, { instruction }),
  refreshCv: (id: string, keepProfil: boolean, keepHeadline: boolean) => request<ApplicationJobState>('POST', `/api/applications/${encodeURIComponent(id)}/refresh-cv`, { keepProfil, keepHeadline }),
  recreatePackage: (id: string, language: DocLanguage) => request<ApplicationJobState>('POST', `/api/applications/${encodeURIComponent(id)}/recreate`, { language }),
  approveApplication: (id: string) => request<ApplicationView>('POST', `/api/applications/${encodeURIComponent(id)}/approve`, {}),
  recountPages: (id: string) => request<ApplicationView>('POST', `/api/applications/${encodeURIComponent(id)}/recount`, {}),
  unapproveApplication: (id: string) => request<ApplicationView>('POST', `/api/applications/${encodeURIComponent(id)}/unapprove`, {}),
  markSubmitted: (id: string) => request<ApplicationView>('POST', `/api/applications/${encodeURIComponent(id)}/submitted`, {}),
  setStatus: (id: string, body: { status: OutcomeStatus; date: string; note?: string }) => request<ApplicationView>('POST', `/api/applications/${encodeURIComponent(id)}/status`, body),
  undoStatus: (id: string) => request<ApplicationView>('POST', `/api/applications/${encodeURIComponent(id)}/status/undo`, {}),
  copyApplication: (id: string) => request<ApplicationView>('POST', `/api/applications/${encodeURIComponent(id)}/copy`, {}),
  deleteApplication: (id: string) => request<{ ok: true }>('DELETE', `/api/applications/${encodeURIComponent(id)}`),
  sendDraft: (id: string) => request<SendDraft>('GET', `/api/applications/${encodeURIComponent(id)}/send-draft`),
  sendApplication: (id: string, mail: { to: string; subject: string; body: string }) => request<ApplicationView>('POST', `/api/applications/${encodeURIComponent(id)}/send`, mail),
  followUpDraft: (id: string) => request<MailDraft>('GET', `/api/applications/${encodeURIComponent(id)}/follow-up-draft`),
  sendFollowUp: (id: string, mail: { to: string; subject: string; body: string }) => request<ApplicationView>('POST', `/api/applications/${encodeURIComponent(id)}/follow-up/send`, mail),
  markFollowUp: (id: string) => request<ApplicationView>('POST', `/api/applications/${encodeURIComponent(id)}/follow-up/mark`, {}),
  dismissFollowUp: (id: string) => request<ApplicationView>('POST', `/api/applications/${encodeURIComponent(id)}/follow-up/dismiss`, {}),
  replyDraft: (id: string) => request<MailDraft>('GET', `/api/applications/${encodeURIComponent(id)}/reply-draft`),
  sendReply: (id: string, mail: { to: string; subject: string; body: string }) => request<ApplicationView>('POST', `/api/applications/${encodeURIComponent(id)}/reply/send`, mail),
  writeOfferReply: (id: string, body: { offered: string; wanted: string }, signal?: AbortSignal) => request<ApplicationView>('POST', `/api/applications/${encodeURIComponent(id)}/offer-reply`, body, signal),
  saveApplicationContact: (id: string, contact: VacancyContact | null) => request<ApplicationView>('PUT', `/api/applications/${encodeURIComponent(id)}/contact`, contact),
  interview: (id: string) => request<InterviewPrepView>('GET', `/api/applications/${encodeURIComponent(id)}/interview`),
  startInterview: (id: string, language: 'de' | 'en', replace = false, signal?: AbortSignal) => request<InterviewPrepView>('POST', `/api/applications/${encodeURIComponent(id)}/interview`, replace ? { language, replace } : { language }, signal),
  answerInterview: (id: string, questionId: string, body: { text: string; dontKnow: boolean; setCreatedAt: string; rewrite?: boolean }, signal?: AbortSignal) => request<InterviewPrepView>('POST', `/api/applications/${encodeURIComponent(id)}/interview/questions/${encodeURIComponent(questionId)}/answer`, body, signal),
  /** `rewrite` (0.18.1): the same summary in today's interface language, the figure kept. */
  interviewSummary: (id: string, signal?: AbortSignal, rewrite = false) => request<InterviewPrepView>('POST', `/api/applications/${encodeURIComponent(id)}/interview/summary`, rewrite ? { rewrite } : {}, signal),
  saveOfferReply: (id: string, body: string) => request<ApplicationView>('PATCH', `/api/applications/${encodeURIComponent(id)}/offer-reply`, { body }),
  checkText: (id: string, subject: string, body: string, signal?: AbortSignal) =>
    request<{ warnings: PersonalFinding[] }>('POST', `/api/applications/${encodeURIComponent(id)}/check-text`, { subject, body }, signal),
  checkPackage: (id: string, unsaved: UnsavedPackageText, signal?: AbortSignal) =>
    request<{ warnings: PersonalFinding[] }>('POST', `/api/applications/${encodeURIComponent(id)}/check-package`, unsaved, signal),
  previewUrl: (id: string, kind: 'letter' | 'cv', version: string) => `/api/applications/${encodeURIComponent(id)}/preview/${kind}?v=${encodeURIComponent(version)}`,
  pdfUrl: (id: string, part: 'letter' | 'cv' | 'bundle') => `/api/applications/${encodeURIComponent(id)}/pdf/${part}`,
  attachmentUrl: (id: string, fileId: string) => `/api/applications/${encodeURIComponent(id)}/pdf/attachment/${encodeURIComponent(fileId)}`,
};
