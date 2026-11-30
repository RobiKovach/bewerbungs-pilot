import type { CvSectionId, EducationEntry, ExperienceEntry, LanguageItem, PersonalData, SkillItem } from './profile.js';
import type { ErrorCode } from './errors.js';
import type { ContactField, RemoteKind, VacancyContact } from './vacancy.js';
import type { ProviderId } from './settings.js';

export type DocLanguage = 'de' | 'en';
export type ApplicationStatus = 'draft' | 'approved' | 'sent' | 'submitted' | 'interview' | 'rejected' | 'offer' | 'withdrawn';
export type OutcomeStatus = 'interview' | 'rejected' | 'offer' | 'withdrawn';

/** Entries that record something happened but never change the package's status. */
export type HistoryEventKind = 'followUp' | 'followUpDismissed' | 'reply' | 'nachweis';
export type HistoryKind = ApplicationStatus | HistoryEventKind;
/** One step in a package's life. Entries whose kind is an ApplicationStatus are status entries. */
/** `threadId`: Gmail's conversation id (sent with "Sign in with Google" only) — reminders and replies join it. */
export interface HistoryEntry { kind: HistoryKind; at: string; note?: string; to?: string; messageId?: string; threadId?: string }

/** The person's answer to a job offer, written by Claude and editable (spec, section 9). */
export interface OfferReply { offered: string; wanted: string; body: string; createdAt: string; updatedAt: string }

/** What a reminder/reply dialog starts with. */
export interface MailDraft { to: string; subject: string; body: string; mailReady: boolean }

/** The email as it was sent (kept so the person can read it later). */
export interface SentEmail { to: string; subject: string; body: string; attachments: string[] }

/** The letter in parts (spec, section 2). recipient/salutation/closing/signature are filled by the server, the rest by Claude; the person can edit all of them. */
export interface PackageLetter {
  recipient: string[];
  subject: string;
  salutation: string;
  paragraphs: string[];
  closing: string;
  signature: string;
  /** Stories Claude used (ids from profile.stories at that time). */
  storyIds: string[];
  /** Advice which story would make this letter stronger; null = none. Only shown. */
  hint: string | null;
  /** Pages of the printed letter at the last count; 0 = not counted yet. */
  pages: number;
}

/** What Claude contributes to the CV (spec, decision 3). */
export interface SkillGroup { name: string; skillIds: string[] }
export interface PackageCv {
  profil: string;
  profilEditedByHand: boolean;
  /** CV headline under the name (Claude, per offer); '' = none. */
  headline: string;
  headlineEditedByHand: boolean;
  /** Translated descriptions by entry id (education and experience). */
  descriptions: Record<string, string>;
  /** Skills in groups, groups and skills most relevant first. A v1 package migrates to one unnamed group. */
  skillGroups: SkillGroup[];
  /** Countries and language names in the document language: original value → translation. */
  translations: Record<string, string>;
}

/** The profile as it was when the package was created or its CV last updated. */
export interface PackageSnapshot {
  personal: PersonalData;
  education: EducationEntry[];
  experience: ExperienceEntry[];
  skills: SkillItem[];
  languages: LanguageItem[];
  /** Extension of the photo copied into the package folder; null = no photo. */
  photo: '.jpg' | '.png' | null;
}

export interface PackageVacancy {
  id: string;
  title: string;
  company: string;
  locations: string[];
  remote: RemoteKind;
  contact: VacancyContact | null;
  url: string;
  /** The partner's page about the offer (copied from the vacancy). Absent/'' = none (0.9.1). */
  partnerUrl?: string;
  /** An unsolicited application (Initiativbewerbung). Absent = false (packages before 0.9.0). */
  initiative?: boolean;
  /** Company facts given to the AI for this letter (0.13.0; texts of the non-hidden facts). Absent = none. */
  facts?: string[];
  /** Contact fields the app filled in by itself, copied from the vacancy (0.13.0). Absent = none. */
  contactAuto?: ContactField[];
}

export interface ApplicationPackage {
  schemaVersion: 8;
  id: string;
  vacancyId: string;
  language: DocLanguage;
  status: ApplicationStatus;
  createdAt: string;
  updatedAt: string;
  approvedAt: string | null;
  profileFingerprint: string;
  snapshot: PackageSnapshot;
  vacancy: PackageVacancy;
  letter: PackageLetter;
  cv: PackageCv;
  /** Ids of profile documents chosen for this package. */
  attachments: string[];
  /** Status changes, oldest first. */
  history: HistoryEntry[];
  /** When the email was sent; null = not sent by the app. */
  sentAt: string | null;
  sentEmail: SentEmail | null;
  /** The answer to a job offer; null = none written yet. */
  offerReply: OfferReply | null;
  /** Who wrote the AI parts last (create, "Ask AI", "Update CV", shortening, offer reply). Packages from before 0.8.0: 'claude'. */
  writtenBy: ProviderId;
}

export interface ApplicationSummary {
  id: string;
  vacancyId: string;
  company: string;
  title: string;
  language: DocLanguage;
  status: ApplicationStatus;
  createdAt: string;
  updatedAt: string;
  approvedAt: string | null;
  writtenBy: ProviderId;
}

/** How and when a package left the app: its first `sent` (by mail) or `submitted` (via the employer's site) entry. */
export interface SubmittedInfo { via: 'mail' | 'site'; at: string }

/** nachweisAt: when the package last went into a Bewerbungsnachweis file (0.15.0); null = never. */
export interface ApplicationListView { applications: (ApplicationSummary & { profileChanged: boolean; followUpDue: boolean; submitted: SubmittedInfo | null; nachweisAt: string | null })[] }

export interface AttachmentInfo {
  id: string;
  label: string;
  size: number;
  selected: boolean;
  /** Chosen for this package but deleted from the profile since. */
  missing: boolean;
}

export interface ApplicationView {
  application: ApplicationPackage; profileChanged: boolean; attachments: AttachmentInfo[]; canUndo: boolean; followUpDue: boolean;
  /** Personal data in the package that the profile does not have; recomputed on every read, never stored. */
  warnings: PersonalFinding[];
  /** The card's non-hidden company facts differ from the ones this letter was written with (0.13.0; never for a sent package). */
  factsChanged: boolean;
  /** The recipient e-mail was found by the app and not confirmed yet: its domain, for the "check it is the company" warning (0.13.0). */
  recipientAuto: { domain: string } | null;
  /**
   * The names the server gives the downloaded files (Content-Disposition), so the "Save as" window, which opens before
   * the file is made, can suggest them (0.13.1). `attachments`: by profile document id.
   */
  downloadNames: { letter: string; cv: string; bundle: string; attachments: Record<string, string> };
}

export interface ApplicationStats {
  sent: number; replies: number; interviews: number; offers: number;
  /** Fractions 0..1 of `sent`; null when nothing was sent yet. */
  rates: { reply: number; interview: number; offer: number } | null;
  /** 8 weeks, oldest first, the current week last; start = local Monday, YYYY-MM-DD. */
  weeks: { start: string; count: number }[];
}

/** Personal data that may show up in text going to an employer (spec 0.8.3, section 3). */
export type PersonalKind = 'email' | 'phone' | 'iban' | 'taxId' | 'socialSecurity' | 'birthDate' | 'postalCode' | 'link';
/** Where a text sits; `index` = 1-based paragraph / recipient line. */
export type TextPlace =
  | { part: 'letter'; field: 'recipient' | 'subject' | 'salutation' | 'paragraph' | 'closing' | 'signature'; index?: number }
  | { part: 'cv'; field: 'profil' | 'headline' | 'description' | 'translation' | 'skillGroup' }
  | { part: 'email'; field: 'subject' | 'body' };
/** Personal data found in a text that the profile does not have — a warning only. */
export interface PersonalFinding { kind: PersonalKind; value: string; where: TextPlace }

export interface PackageReadiness { ready: boolean; missingSections: CvSectionId[]; noStory: boolean }

/** GET /api/applications/new?vacancyId=… — what the "Create package" dialog needs. */
export interface NewPackageInfo {
  suggestedLanguage: DocLanguage;
  /** The profile's English is below B2 (or not listed). */
  englishBelowB2: boolean;
  /** The offer text is very short (a stub) — the letter will be more general. */
  shortText: boolean;
  /** A package for this vacancy already exists. */
  existingId: string | null;
  readiness: PackageReadiness;
}

export type LetterPatch = Partial<Pick<PackageLetter, 'recipient' | 'subject' | 'salutation' | 'paragraphs' | 'closing' | 'signature'>>;

/** What the editor shows but has not saved yet: checked for personal data while typing (`POST …/check-package`). */
export interface UnsavedPackageText { letter?: LetterPatch; profil?: string; headline?: string }

export type ApplicationJobKind = 'create' | 'recreate' | 'revise' | 'refreshCv';
export type ApplicationJobRunState = 'idle' | 'running' | 'done' | 'failed' | 'cancelled' | 'interrupted';

/** GET /api/applications/job. Also stored as applications/job-state.json. */
export interface ApplicationJobState {
  state: ApplicationJobRunState;
  kind: ApplicationJobKind | null;
  vacancyId: string | null;
  /** The package the job works on (for create: set once it is saved). */
  applicationId: string | null;
  error: { code: ErrorCode; detailsForLog: string } | null;
  startedAt: string | null;
  finishedAt: string | null;
  /**
   * The batch runs this job (0.16.0). The person's own actions go first and stop it, so the pages treat it as idle;
   * absent in states saved before 0.16.0.
   */
  byBatch?: boolean;
}
