import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api';
import { ErrorBanner } from '../../components/ErrorBanner';
import { LIMITS } from '../../profile/constants';
import { NumberField, TextField } from '../../profile/fields';
import { ProfileProvider, useProfile } from '../../profile/ProfileContext';
import { SectionCard } from '../../profile/SectionCard';
import { useHasUnsaved } from '../../profile/unsaved';
import type { Profile, SectionId, WishesData } from '../../types';
import type { StepProps } from '../steps';

const CV_IDS = ['personal', 'education', 'experience', 'skills', 'languages'] as const;
type Line = { key: string; ids: SectionId[]; text: string };

/** Short welcome steps (0.16.0): what the AI read from the CV on one screen, the wishes, and one "All correct". */
export function ReadStep(props: StepProps) {
  return <ProfileProvider><Body {...props} /></ProfileProvider>;
}

function Body({ onNext }: StepProps) {
  const { t } = useTranslation();
  const { view, apply } = useProfile();
  const p = view.profile;
  const [editing, setEditing] = useState<SectionId[] | null>(null);
  const [wishes, setWishes] = useState<WishesData>(() => startWishes(p));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const unsaved = useHasUnsaved();
  const asked = useRef(false);

  // Job titles: when the profile has none, the first three the AI proposes. A failure leaves the field empty.
  useEffect(() => {
    if (asked.current || p.sections.wishes.data.jobTitles.length > 0) return undefined;
    asked.current = true;
    const ctrl = new AbortController();
    api.similarTitles(ctrl.signal)
      .then((v) => setWishes((w) => (w.jobTitles.length ? w : { ...w, jobTitles: v.titles.slice(0, 3).map((x) => x.title) })))
      .catch(() => { /* the person types the titles */ });
    return () => ctrl.abort();
  }, [p.sections.wishes.data.jobTitles.length]);

  // Saving a section in the editor returns to the summary.
  const savedAt = editing ? JSON.stringify(editing.map((id) => [p.sections[id].data, p.sections[id].confirmedAt])) : null;
  const openedAt = useRef<string | null>(null);
  useEffect(() => {
    if (!editing) { openedAt.current = null; return; }
    if (openedAt.current === null) openedAt.current = savedAt;
    else if (savedAt !== openedAt.current && !unsaved) setEditing(null);
  }, [editing, savedAt, unsaved]);

  if (editing) {
    return (
      <>
        {editing.map((id) => <SectionCard key={id} id={id} />)}
        {unsaved ? <p className="notice">{t('profile.unsavedHint')}</p> : null}
        <div className="btn-row"><button type="button" className="btn ghost" disabled={unsaved} onClick={() => setEditing(null)}>{t('onboarding.read.back')}</button></div>
      </>
    );
  }

  const marked = CV_IDS.filter((id) => p.sections[id].aiFields.length > 0);
  // A fresh CV marks every section: naming all five only repeats "look it over once" above (0.16.1).
  const unsure = marked.length < CV_IDS.length ? marked.map((id) => t(`profile.sections.${id}.title`)) : [];
  const remoteOnly = wishes.remote === 'remote';
  const place = wishes.locations[0] ?? '';
  const ready = wishes.jobTitles.length > 0 && (remoteOnly || place.trim() !== '');

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      apply(await api.confirmAll({ ...wishes, locations: remoteOnly ? wishes.locations : [place.trim()] }));
      onNext();
    } catch (err) { setError(err); } finally { setBusy(false); }
  };

  return (
    <>
      <p>{t('onboarding.read.body')}</p>
      {summaryLines(p, t).map((l) => (
        <div key={l.key} className="card read-line">
          <div><strong>{t(`onboarding.read.lines.${l.key}`)}</strong><p>{l.text || <span className="muted">{t('onboarding.read.empty')}</span>}</p></div>
          <button type="button" className="btn small ghost" onClick={() => setEditing(l.ids)}>{t('onboarding.read.change')}</button>
        </div>
      ))}
      <div className="card">
        <h2>{t('onboarding.read.wishesTitle')}</h2>
        <TitlesField titles={wishes.jobTitles} onChange={(jobTitles) => setWishes({ ...wishes, jobTitles })} />
        {remoteOnly ? null : (
          <div className="form-grid">
            <TextField label={t('onboarding.read.place')} value={place} maxLength={LIMITS.name} onChange={(v) => setWishes({ ...wishes, locations: [v] })} />
            <NumberField label={t('onboarding.read.radius')} value={wishes.radiusKm} max={1000} onChange={(radiusKm) => setWishes({ ...wishes, radiusKm })} />
          </div>
        )}
        <label className="check">
          <input type="checkbox" checked={remoteOnly} onChange={(e) => setWishes({ ...wishes, remote: e.target.checked ? 'remote' : 'any' })} />
          {' '}{t('onboarding.read.remoteOnly')}
        </label>
      </div>
      {unsure.length ? <p className="notice">{t('onboarding.read.unsure', { sections: unsure.join(', ') })}</p> : null}
      <div className="btn-row"><button type="button" className="btn" disabled={!ready || busy} onClick={() => void confirm()}>{t('onboarding.read.allCorrect')}</button></div>
      {error ? <ErrorBanner error={error} /> : null}
    </>
  );
}

function startWishes(p: Profile): WishesData {
  const w = p.sections.wishes.data;
  const city = p.sections.personal.data.city.trim();
  return { ...w, locations: w.locations.length ? w.locations : city ? [city] : [], radiusKm: w.radiusKm ?? 25 };
}

function summaryLines(p: Profile, t: (k: string, o?: Record<string, unknown>) => string): Line[] {
  const s = p.sections;
  const pers = s.personal.data;
  const join = (...xs: string[]) => xs.map((x) => x.trim()).filter(Boolean).join(' · ');
  const edu = s.education.data.items;
  const exp = s.experience.data.items;
  const latest = (n: number, text: string) => (n ? `${t('onboarding.read.count', { count: n })}${text ? ` — ${text}` : ''}` : '');
  const langs = s.languages.data.items.map((l) => join(l.language, l.level === 'native' ? t('profile.languageLevel.native') : l.level)).join(', ');
  const skills = s.skills.data.items.length ? t('onboarding.read.skillsCount', { count: s.skills.data.items.length }) : '';
  return [
    { key: 'personal', ids: ['personal'], text: join(pers.fullName, pers.city, pers.email) },
    { key: 'education', ids: ['education'], text: latest(edu.length, edu[0] ? join(edu[0].degree, edu[0].institution) : '') },
    { key: 'experience', ids: ['experience'], text: latest(exp.length, exp[0] ? join(exp[0].jobTitle, exp[0].employer) : '') },
    { key: 'skills', ids: ['skills', 'languages'], text: join(skills, langs) },
  ];
}

function TitlesField({ titles, onChange }: { titles: string[]; onChange: (t: string[]) => void }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState('');
  const add = (e: FormEvent) => {
    e.preventDefault();
    const v = draft.trim();
    if (v && !titles.some((x) => x.toLowerCase() === v.toLowerCase())) onChange([...titles, v]);
    setDraft('');
  };
  return (
    <form className="job-titles" onSubmit={add}>
      <span>{t('onboarding.read.titles')}</span>
      <ul className="chips">
        {titles.map((x) => (
          <li key={x} className="chip">{x}
            <button type="button" className="chip__remove" aria-label={t('vacancies.strip.removeTitle', { title: x })} onClick={() => onChange(titles.filter((y) => y !== x))}>×</button>
          </li>
        ))}
      </ul>
      <input aria-label={t('onboarding.read.addTitle')} placeholder={t('onboarding.read.addTitle')} value={draft} maxLength={LIMITS.name} onChange={(e) => setDraft(e.target.value)} />
      <button type="submit" className="btn small ghost" disabled={!draft.trim()}>{t('vacancies.strip.addTitle')}</button>
    </form>
  );
}
