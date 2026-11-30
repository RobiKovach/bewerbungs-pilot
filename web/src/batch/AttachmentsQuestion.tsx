import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { DocumentsEditor } from '../profile/DocumentsEditor';
import { ProfileProvider, useProfile } from '../profile/ProfileContext';

/**
 * Asked once, before the first batch (spec 0.16.0, 6): documents to attach to every application. Someone who already
 * has such a document is not asked. Both answers continue the start.
 */
export function AttachmentsQuestion({ onDone }: { onDone: () => void }) {
  return <ProfileProvider><Body onDone={onDone} /></ProfileProvider>;
}

function Body({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation();
  const { view } = useProfile();
  const has = view.profile.documents.some((d) => d.attachAlways);
  useEffect(() => { if (has) onDone(); }, [has, onDone]);
  if (has) return null;
  return (
    <div className="card attachments-question">
      <h2>{t('batch.attachments.title')}</h2>
      <p>{t('batch.attachments.body')}</p>
      <DocumentsEditor />
      <div className="btn-row">
        <button type="button" className="btn" onClick={onDone}>{t('batch.attachments.done')}</button>
        <button type="button" className="btn ghost" onClick={onDone}>{t('batch.attachments.notNow')}</button>
      </div>
    </div>
  );
}
