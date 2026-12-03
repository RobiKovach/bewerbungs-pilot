import { useTranslation } from 'react-i18next';
import { LANGUAGE_LABELS } from '../i18n';
import type { Language } from '../types';

const CYRILLIC = /[Ѐ-ӿ]/;
const CYRILLIC_UI: ReadonlySet<string> = new Set(['uk', 'ru']);

/**
 * Whether a text the AI helper wrote is in another language than the interface now (0.18.1). AI texts are written
 * once, in the interface language of that moment. With the language saved (score from 0.8.2, research) that decides;
 * without it (older scores, interview feedback and summary) the alphabet does: Cyrillic in a Latin interface or the
 * other way round. That cannot tell German from English, but it catches the case people meet: a profile built in
 * Ukrainian, then the app switched to German.
 */
export function otherLanguage(saved: Language | null | undefined, texts: readonly string[], ui: string): { other: boolean; lang: Language | null } {
  if (saved) return { other: saved !== ui, lang: saved };
  const joined = texts.join(' ');
  if (!/\p{L}/u.test(joined)) return { other: false, lang: null };
  const cyrillic = CYRILLIC.test(joined);
  return { other: cyrillic !== CYRILLIC_UI.has(ui), lang: null };
}

/** The visible note: "Written in another language (Українська)." The way to rewrite it sits beside it. */
export function OtherLanguageNote({ lang }: { lang: Language | null }) {
  const { t } = useTranslation();
  return (
    <span className="badge warn other-language">
      {lang ? t('aiLanguage.note', { lang: LANGUAGE_LABELS[lang] }) : t('aiLanguage.noteUnknown')}
    </span>
  );
}
