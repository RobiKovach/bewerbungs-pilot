import type { RemoteKind } from '@bp/shared';

/**
 * Is an offer from the Germany-wide remote search (almost) fully remote (0.19.0)? The Arbeitsagentur rarely fills its
 * home-office percentage, so the title and text decide. A hybrid offer in another city is no use to the person: when in
 * doubt, no.
 */
const SHARE = String.raw`(?:80|90|100)\s*%`;
const PLACE = String.raw`(?:remote|home\s*-?\s*office|mobil(?:es arbeiten)?)`;
const TEXT_SIGNS: readonly RegExp[] = [
  new RegExp(String.raw`${SHARE}\s*(?:im\s+|in\s+)?${PLACE}`, 'iu'),
  new RegExp(String.raw`${PLACE}[^.\n]{0,25}?${SHARE}`, 'iu'),
  /\bfull(?:y)?[\s-]?remote\b/iu,
  /vollständig\s+(?:remote|mobil|im\s+home\s*-?\s*office)/iu,
  /ortsunabhängig/iu,
  /deutschlandweit\s+remote|remote\s+deutschlandweit/iu,
  /\bremote[\s-]first\b/iu,
];
/** "… - remote (m/w/d)": the word on its own in the title, not "Remote möglich" or "(Remote & Präsenz)". */
const TITLE_REMOTE = /(?:^|[\s\-–|(,/])remote(?![\s/]*(?:&|(?:möglich|und|-?anteil|option|tage?)\b))(?=$|[\s)(,|/–-])/iu;

/**
 * Every run of blanks becomes one space, every run with a line break one "\n" (final review I2): then the `\s*` / `\s+`
 * between words above match at most one character, so a hostile text of long blank runs costs linear time.
 */
const squeeze = (s: string) => s.replace(/[^\S\n]+/g, ' ').replace(/ ?\n\s*/g, '\n');

export function isFullyRemote(rawTitle: string, text: string, remote: RemoteKind): boolean {
  if (remote === 'yes') return true;
  const title = squeeze(rawTitle);
  const all = `${title}\n${squeeze(text)}`;
  if (/\bkein(?:e)?\s+remote\b/iu.test(all)) return false;
  return TEXT_SIGNS.some((r) => r.test(all)) || TITLE_REMOTE.test(title);
}
