import type { ErrorCode } from './errors.js';
import type { PublishedWithinDays } from './vacancy.js';

export type Language = 'uk' | 'en' | 'de' | 'ru' | 'pl' | 'ro';

export type MailSecurity = 'ssl' | 'starttls';
export interface SmtpMailSettings { kind: 'smtp'; address: string; senderName: string; host: string; port: number; security: MailSecurity; user: string; provider: string }
export interface GoogleMailSettings { kind: 'google'; address: string; senderName: string; provider: 'gmail' }
export type MailSettings = SmtpMailSettings | GoogleMailSettings;
export interface MailProvider { id: string; label: string; domains: string[]; host: string; port: number; security: MailSecurity; helpUrl: string }
export interface GoogleSignInStatus { state: 'idle' | 'pending' | 'ready' | 'cancelled' | 'failed'; email?: string; code?: ErrorCode }
export interface MailSettingsView { mail: MailSettings | null; passwordSaved: boolean }

export type ProviderId = 'claude' | 'chatgpt';
export type OnboardingFlow = 'classic' | 'simple';

export interface Settings {
  schemaVersion: 6;
  language: Language | null;
  /** flow (0.16.0): 'simple' = the short welcome steps; people who finished the old ones keep 'classic'. attachmentsAsked: the one question before the first batch was answered. */
  onboarding: { currentStep: string | null; completed: boolean; flow: OnboardingFlow; attachmentsAsked: boolean };
  llm: { timeoutSec: number; provider: ProviderId | null };
  /**
   * dailySearch (0.14.0): one automatic search a day while the app is open; off unless switched on.
   * researchFavorites (0.17.0): research the company when an offer becomes a favourite; on unless switched off.
   */
  vacancies: { publishedWithinDays: PublishedWithinDays; dailySearch: boolean; researchFavorites: boolean };
  mail: MailSettings | null;
  /** Daily look at our version.json (spec 0.9.0); dismissedVersion = the version whose banner was closed with ×. */
  updates: { check: boolean; dismissedVersion: string | null };
  /** folder null = automatic (Documents, or a local folder when Documents is in OneDrive); set via PUT /api/backups/folder. */
  backups: { folder: string | null };
  /** Anonymous daily ping + feedback (spec 0.11.0). installId stays on this PC and goes only to our own cloud service. */
  usage: { ping: boolean; installId: string; noticeShown: boolean };
}

/** What the browser gets: the same settings without the install id (it never needs it). */
export type SettingsView = Omit<Settings, 'usage'> & { usage: Omit<Settings['usage'], 'installId'> };

export interface SettingsPatch {
  language?: Language;
  onboarding?: Partial<Settings['onboarding']>;
  vacancies?: Partial<Settings['vacancies']>;
  llm?: { provider: ProviderId };
  updates?: { check: boolean };
  usage?: { ping?: boolean; noticeShown?: true };
}

/** POST /api/feedback (spec 0.11.0). */
export type FeedbackKind = 'problem' | 'idea';
export interface FeedbackInput { kind: FeedbackKind; email: string; text: string; diagnostics?: boolean }
/** What happened to the technical data of a report (0.18.0): dropped = an older cloud service refused it, the report went without. */
export interface FeedbackResult { diagnostics: 'sent' | 'dropped' | 'none' }

/** GET /api/updates: notes already in the UI language (English fallback); available null = no banner. */
/** canInstall: the published version.json carries the zip checksum, so "Update now" can verify the download. */
export type UpdateFailure = 'failed' | 'rollbackFailed' | 'interrupted';
export interface UpdatesView {
  current: string;
  available: { version: string; url: string; notes: string; canInstall: boolean } | null;
  /** Set once, in the first answer after an update finished: the version the app now is (0.11.0). */
  justUpdated?: string;
  /** Set once, in the first answer after an update that did not finish; the app is the old one (0.11.0). */
  lastUpdateError?: UpdateFailure;
  /** The installer has not reported its end yet: ask again in a moment (0.11.0). */
  updatePending?: boolean;
}
/** error = an errors.reasons id (updateDownload | updateChecksum | updateInvalid | unknown). */
export interface UpdateProgress { state: 'idle' | 'downloading' | 'verifying' | 'extracting' | 'installing' | 'failed'; error?: string }

export interface Availability { ok: boolean; reason?: 'not-installed' | 'not-logged-in' | 'error'; detail?: string }
/** provider null = none chosen yet (availability is then { ok: false, reason: 'error' }). */
export interface LlmCheck { provider: ProviderId | null; availability: Availability; queue: { running: boolean; queued: number } }
export interface InstallStatus { state: 'idle' | 'running' | 'done' | 'failed'; provider: ProviderId | null; detail?: string }
