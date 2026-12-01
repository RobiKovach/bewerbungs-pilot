import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { ContactDialog } from '../applications/ContactDialog';
import { MissingList } from '../applications/CreatePackageDialog';
import { packageLinks, submittedByVacancy, type SubmittedPackage } from '../applications/format';
import { PackageButton, READINESS_NOTE_ID } from '../applications/PackageButton';
import { ACTIVE_STATES, useBatch } from '../batch/BatchContext';
import { BatchBar } from '../batch/BatchBar';
import { useBatchStart } from '../batch/useBatchStart';
import { CompaniesBlock } from '../vacancies/CompaniesBlock';
import { ManualAdd } from '../vacancies/ManualAdd';
import { ManualEdit } from '../vacancies/ManualEdit';
import { SearchProgress } from '../vacancies/SearchProgress';
import { SearchStrip } from '../vacancies/SearchStrip';
import { tabOf, type Tab } from '../vacancies/sort';
import { useSearchStatus } from '../vacancies/useSearchStatus';
import { useVacancies, VacanciesProvider } from '../vacancies/VacanciesContext';
import { VacancyList } from '../vacancies/VacancyList';
import { wishesComplete } from '../vacancies/wishes';
import type { ManualNotice, PackageReadiness, Vacancy, VacancyStatus } from '../types';

function VacanciesContent({ pollMs, toastMs }: { pollMs?: number; toastMs?: number }) {
  const { t } = useTranslation();
  const { vacancies, wishes, reload, put } = useVacancies();
  // "Find contact" on an Arbeitsagentur favourite (0.9.1): one dialog at a time — the AA window is one at a time too.
  const [contactFor, setContactFor] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  // What the last hand-added offer could not read (a PDF from the note) — shown until closed or the next add (0.9.1).
  const [addNotices, setAddNotices] = useState<ManualNotice[]>([]);
  const [tab, setTab] = useState<Tab>('new');
  const [focusId, setFocusId] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; checkHint: boolean } | null>(null);
  const [readiness, setReadiness] = useState<PackageReadiness | null>(null);
  useEffect(() => {
    let alive = true;
    api.packageReadiness().then((r) => { if (alive) setReadiness(r); }, () => undefined);
    return () => { alive = false; };
  }, []);
  const [packages, setPackages] = useState<Map<string, { id: string; editable: boolean }>>(new Map());
  const [submitted, setSubmitted] = useState<ReadonlyMap<string, SubmittedPackage>>(new Map());
  // Removed favourites are offered for hiding only once it is known which were applied to (final review I3).
  const [submittedLoaded, setSubmittedLoaded] = useState(false);
  useEffect(() => {
    let alive = true;
    api.listApplications().then((l) => {
      if (!alive) return;
      setPackages(packageLinks(l.applications));
      setSubmitted(submittedByVacancy(l.applications));
      setSubmittedLoaded(true);
    }, () => undefined);
    return () => { alive = false; };
  }, []);
  const manualExtra = (v: Vacancy) => (v.source !== 'manual' ? null : editing?.id === v.id
    ? <ManualEdit vacancy={v} checkHint={editing.checkHint} onDone={() => setEditing(null)} />
    : <div className="btn-row"><button type="button" className="btn small ghost" onClick={() => setEditing({ id: v.id, checkHint: false })}>{t('vacancies.edit.open')}</button></div>);
  const contactExtra = (v: Vacancy) => (v.source === 'manual' || v.status !== 'favorite' || submittedPackage(v) ? null : contactFor === v.id
    ? (
      <ContactDialog vacancyId={v.id} canAa={v.source === 'arbeitsagentur' && v.sourceId !== null} partnerUrl={v.source === 'company' ? v.url : v.partnerUrl ?? ''} initial={v.contact} auto={v.contactAuto}
        save={async (contact) => { put((await api.saveVacancyContact(v.id, contact)).vacancy); setContactFor(null); }}
        onClose={() => setContactFor(null)} />
    )
    : (
      <div className="btn-row">
        {/* 0.17.0: the research read the company site and found no contact — the captcha page is the way left. */}
        {v.source === 'arbeitsagentur' && v.research?.state === 'done' && !v.contact ? <span className="muted">{t('vacancies.card.contactNotFound')}</span> : null}
        <button type="button" className="btn small ghost" disabled={contactFor !== null} onClick={() => setContactFor(v.id)}>{t('contact.find')}</button>
      </div>
    ));
  const complete = wishesComplete(wishes);
  const status = useSearchStatus({ onTick: () => void reload(), pollMs });
  const searching = status.state?.state === 'running';
  const submittedPackage = (v: Vacancy) => (v.status !== 'hidden' ? submitted.get(v.id)?.applicationId ?? null : null);
  const showCard = (v: { id: string; status: VacancyStatus }) => { setTab(tabOf(v, submitted)); setFocusId(v.id); };
  // The batch (0.16.0): offers ticked on New and Favourites, without a package still being edited and not already in the batch.
  const { view: batchView } = useBatch();
  const inBatch = new Set(batchView.batch?.items.filter((i) => ACTIVE_STATES.includes(i.state)).map((i) => i.vacancyId) ?? []);
  const [selected, setSelected] = useState<string[]>([]);
  const batchStart = useBatchStart(() => setSelected([]));
  const tickable = (v: Vacancy) => (v.status === 'new' || v.status === 'favorite') && !submittedPackage(v) && !packages.get(v.id)?.editable && !inBatch.has(v.id);
  const chosen = selected.filter((id) => vacancies.some((v) => v.id === id && tickable(v)));
  const selectFor = (v: Vacancy) => (tickable(v) ? {
    checked: chosen.includes(v.id),
    onChange: (on: boolean) => setSelected((s) => (on ? [...s.filter((x) => x !== v.id), v.id] : s.filter((x) => x !== v.id))),
  } : null);
  return (
    <section>
      <h1>{t('vacancies.title')}</h1>
      {!complete ? (
        <div className="card readiness" role="status">
          <p>{t('vacancies.incomplete')}</p>
          <a className="btn" href="#/profile">{t('vacancies.fillWishes')}</a>
        </div>
      ) : null}
      <SearchStrip canSearch={complete} searching={searching} onSearch={() => void status.start()} onAdd={() => { setAddNotices([]); setAdding(true); }} />
      <CompaniesBlock disabled={searching} />
      <SearchProgress status={status} />
      <BatchBar selected={chosen} busy={batchStart.busy} readiness={readiness} onClear={() => setSelected([])} onStart={() => batchStart.start(chosen)} />
      {batchStart.ui}
      {adding ? (
        <ManualAdd
          onClose={() => setAdding(false)}
          onAdded={(v: Vacancy, notices: ManualNotice[]) => { setAdding(false); setAddNotices(notices); showCard(v); if (v.source === 'manual') setEditing({ id: v.id, checkHint: true }); }}
          onShow={(v) => { setAdding(false); showCard(v); }}
        />
      ) : null}
      {addNotices.length > 0 ? (
        <div className="card notice notice-warn manual-notices" role="status">
          {addNotices.map((n) => <p key={n}>{t(`vacancies.manual.notices.${n}`)}</p>)}
          <div className="btn-row"><button type="button" className="btn small ghost" onClick={() => setAddNotices([])}>{t('vacancies.manual.closeNotice')}</button></div>
        </div>
      ) : null}
      {readiness && !readiness.ready && vacancies.some((v) => tabOf(v, submitted) === 'favorite' && !packages.get(v.id)?.editable) ? <div className="card readiness"><MissingList readiness={readiness} id={READINESS_NOTE_ID} /></div> : null}
      {vacancies.length === 0 ? <p className="muted">{t('vacancies.empty')}</p> : (
        <VacancyList tab={tab} onTab={setTab} focusId={focusId} toastMs={toastMs} submitted={submitted} warnRemoved={submittedLoaded} selectFor={selectFor}
          renderExtra={(v) => (
            <>
              {/* In "Submitted" every card opens the package the badge is about, whatever the vacancy's stored status. */}
              {submittedPackage(v) ? <div className="btn-row"><a className="btn" href={`#/applications/${submittedPackage(v)}`}>{t('applications.open')}</a></div>
                : v.status === 'favorite' ? <PackageButton vacancy={v} existing={packages.get(v.id) ?? null} readiness={readiness} pollMs={pollMs} /> : null}
              {tickable(v) ? <div className="btn-row"><button type="button" className="btn small ghost" disabled={batchStart.busy || (readiness !== null && !readiness.ready)} onClick={() => batchStart.start([v.id])}>{t('batch.prepareOne')}</button></div> : null}
              {manualExtra(v)}
              {contactExtra(v)}
            </>
          )} />
      )}
    </section>
  );
}

export function VacanciesPage({ pollMs, toastMs }: { pollMs?: number; toastMs?: number } = {}) {
  return <VacanciesProvider><VacanciesContent pollMs={pollMs} toastMs={toastMs} /></VacanciesProvider>;
}
