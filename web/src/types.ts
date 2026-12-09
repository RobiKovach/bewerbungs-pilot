export type {
  ApplicationJobKind, ApplicationJobRunState, ApplicationJobState, ApplicationListView, ApplicationPackage, ApplicationStatus,
  ApplicationStats, ApplicationSummary, OnboardingFlow, Batch, BatchItem, BatchItemAction, BatchItemState, BatchView, BackupInfo, BackupKind, BackupListView, BackupMeta, ApplicationView, HistoryEntry, MailDraft, OfferReply, OutcomeStatus, AttachmentInfo, Availability, DocLanguage, LetterPatch, NewPackageInfo, PackageCv,
  PackageLetter, PackageReadiness, PackageSnapshot, PackageVacancy, CvProposals, CvResult, CvSectionId, EducationEntry, EducationKind, EmploymentType, ErrorCode, ErrorReason,
  ExperienceEntry, FeedbackInput, FeedbackResult, FilterReason, GoogleSignInStatus, FollowUpQuestion, InstallStatus, Language, LanguageItem, LanguageLevel, LlmCheck, MailProvider, MailSecurity, MailSettings, MailSettingsView, ManualAddView, ManualEdit, ManualInput, ManualNotice,
  PersonalData, PersonalFinding, PersonalKind, Profile, ProviderId, ProfileDocument, ProfileLink, ProfileView, PublishedWithinDays, Readiness, RemoteKind, RemotePreference, Salutation,
  ScoreState, Section, SectionDataMap, SectionId, SearchPhase, SearchRunState, SearchState, SearchWarning, SettingsView as Settings, SettingsPatch, SubmittedInfo,
  SkillItem, SkillLevel, Story, StoryAnswer, StoryInput, StoryKind, StoredFile, Vacancy, VacancyContact, VacancyListView,
  CompanyResearch, ContactField, ContactFindView, ContactProposal, ContactSource, ResearchNews, ResearchPoint,
  InterviewPrep, InterviewPrepView, LanguageFix, PrepAnswer, PrepFeedback, PrepKind, PrepQuestion, PrepSummary,
  TextPlace, UnsavedPackageText, UpdateFailure, UpdateProgress, UpdatesView, VacancyScore, VacancyStatus, VacancyTextView, VacancyView, WishesData,
  DataProblem, DataState, SimilarTitle, SimilarTitlesView, TitleRun, CompaniesView, CompanyView, CompanyService, CompanySuggestion, CompanyBoardRef,
  KnownFormId, NachweisAudience, NachweisBlank, NachweisCandidate, NachweisSetup, NachweisView,
} from '@bp/shared';

export type Route = 'home' | 'profile' | 'vacancies' | 'applications' | 'guide' | 'settings' | 'review';
