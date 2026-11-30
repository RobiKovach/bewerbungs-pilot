import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api';
import { ErrorBanner } from '../../components/ErrorBanner';
import { ClaudeWorking } from '../../profile/ClaudeWorking';
import { LIMITS } from '../../profile/constants';
import { TextField } from '../../profile/fields';
import { ProfileProvider, useProfile } from '../../profile/ProfileContext';
import { useCancellable } from '../../profile/useCancellable';
import type { ProfileView, Story } from '../../types';
import type { StepProps } from '../steps';

/**
 * Short welcome steps (0.16.0): one true story is needed for the letters. One question at a time; the first one has no
 * Skip, its answer becomes a story the person confirms; after that, the next question can be skipped.
 */
export function StoryStep(props: StepProps) {
  return <ProfileProvider><Body {...props} /></ProfileProvider>;
}

function Body({ onNext }: StepProps) {
  const { t } = useTranslation();
  const { view, apply } = useProfile();
  const call = useCancellable();
  const { pendingQuestions: questions, stories } = view.profile;
  const hasStory = stories.some((s) => s.confirmed && s.disclosure === 'ok');
  const draftStory = stories.find((s) => !s.confirmed);
  const [answer, setAnswer] = useState('');
  const [skipping, setSkipping] = useState(false);
  const [skipError, setSkipError] = useState<unknown>(null);
  const asked = useRef(false);

  // Ask once; questions saved earlier are used again after a reload.
  useEffect(() => {
    if (asked.current || questions.length > 0 || hasStory || draftStory) return;
    asked.current = true;
    void call.run((signal) => api.askFollowUps(signal)).then((v) => { if (v) apply(v); });
  }, [questions.length, hasStory, draftStory, call, apply]);

  const question = questions[0];
  const turn = async () => {
    if (!question) return;
    const v = await call.run((signal) => api.structureStories([{ questionId: question.id, answer }], signal, true));
    if (v) { setAnswer(''); apply(v); }
  };
  const skip = async () => {
    setSkipError(null);
    setSkipping(true);
    try { apply(await api.skipFollowUps()); } catch (err) { setSkipError(err); } finally { setSkipping(false); }
  };
  const retry = () => { asked.current = false; void call.run((signal) => api.askFollowUps(signal)).then((v) => { if (v) apply(v); }); };
  const running = call.state.kind === 'running';

  return (
    <>
      <p>{t('onboarding.story.body')}</p>
      {running ? (
        <ClaudeWorking textKey={question ? 'profile.stories.structuring' : 'profile.stories.asking'} onCancel={call.cancel} />
      ) : draftStory ? (
        <DraftStory story={draftStory} apply={apply} />
      ) : question ? (
        <div className="card">
          <p><strong>{question.question}</strong></p>
          <TextField multiline label={t('onboarding.story.answer')} value={answer} maxLength={LIMITS.text} onChange={setAnswer} />
          <div className="btn-row">
            <button type="button" className="btn" disabled={!answer.trim()} onClick={() => void turn()}>{t('onboarding.story.turn')}</button>
            {hasStory ? <button type="button" className="btn ghost" disabled={skipping} onClick={() => void skip()}>{t('onboarding.story.skip')}</button> : null}
          </div>
          {skipError ? <ErrorBanner error={skipError} /> : null}
        </div>
      ) : !hasStory ? (
        <div className="btn-row"><button type="button" className="btn ghost" onClick={retry}>{t('onboarding.story.askAgain')}</button></div>
      ) : null}
      {call.state.kind === 'failed' ? <ErrorBanner error={call.state.error} /> : null}
      {!hasStory ? <p className="muted">{t('onboarding.story.needOne')}</p> : null}
      <div className="btn-row"><button type="button" className="btn" disabled={!hasStory || running || !!draftStory} onClick={onNext}>{t('common.next')}</button></div>
    </>
  );
}

function DraftStory({ story, apply }: { story: Story; apply: (v: ProfileView) => void }) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(story.text);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      // The AI's "never mention" (the person said employers must not hear it) is kept: confirming never makes it usable.
      apply(await api.saveStory(story.id, { title: story.title, text: text.trim(), kind: story.kind, disclosure: story.disclosure, confirmed: true }));
    } catch (err) { setError(err); } finally { setBusy(false); }
  };
  const remove = async () => {
    setBusy(true);
    setError(null);
    try { apply(await api.deleteStory(story.id)); } catch (err) { setError(err); } finally { setBusy(false); }
  };
  return (
    <div className="card story">
      <h2>{story.title}</h2>
      {editing
        ? <TextField multiline label={t('profile.stories.text')} value={text} maxLength={LIMITS.text} onChange={setText} />
        : <p>{story.text}</p>}
      {story.disclosure === 'never' ? <p className="muted">{t('onboarding.story.private')}</p> : null}
      <div className="btn-row">
        <button type="button" className="btn" disabled={busy || !text.trim()} onClick={() => void confirm()}>{t('onboarding.story.yes')}</button>
        {!editing ? <button type="button" className="btn ghost" onClick={() => setEditing(true)}>{t('onboarding.read.change')}</button> : null}
        <button type="button" className="btn ghost" disabled={busy} onClick={() => void remove()}>{t('onboarding.story.remove')}</button>
      </div>
      {error ? <ErrorBanner error={error} /> : null}
    </div>
  );
}
