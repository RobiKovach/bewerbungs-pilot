import type { ResearchSource } from '@bp/shared';
import type { PageLink } from '../vacancies/sources/page-reader.js';

/**
 * Company research (0.13.0, spec 4.2 steps 2–3): which links of a read page lead to the company's own site and to its
 * Impressum / contact / job pages. Pure functions — no network. Links with a login (`user:pass@`) or a scheme other
 * than http(s) are never returned.
 */

export type PageKind = ResearchSource['kind'];

/** Hosted application systems: their job pages hold the contact, but they are never the company's own site. */
export const APPLY_SERVICES: string[] = [
  'jobs.personio.de', 'personio.de', 'softgarden.io', 'softgarden.de', 'myworkdayjobs.com', 'smartrecruiters.com',
  'greenhouse.io', 'lever.co', 'empfehlungsbund.de', 'dvinci-hr.com', 'onlyfy.jobs', 'join.com', 'recruitee.com',
  // Final review I1: more applicant systems common in Germany.
  'rexx-systems.com', 'concludis.de', 'workable.com', 'teamtailor.com', 'ashbyhq.com', 'successfactors.com', 'successfactors.eu',
  'sapsf.com', 'sapsf.eu', 'taleo.net', 'jobbase.io', 'kenjo.io', 'jobs.b-ite.com', 'umantis.com', 'hr4you.org',
  'prescreen.io', 'jobylon.com', 'factorialhr.de', 'factorial.co', 'heyrecruit.de', 'coveto.de',
];

/** Job boards: the vacancy is listed there, but the company lives elsewhere. `name.*` = that name on any TLD. */
export const JOB_BOARDS: string[] = [
  'stepstone.*', 'indeed.*', 'itsax.de', 'get-in-it.de', 'remotely.de', 'jobvector.de', 'jobijoba.de',
  'jooble.org', 'jobleads.com', 'wearedevelopers.com', 'xing.*', 'linkedin.*', 'arbeitsagentur.de', 'monster.de', 'kimeta.de',
  // Final review I1: more boards common in Germany.
  'stellenanzeigen.de', 'jobware.de', 'meinestadt.de', 'yourfirm.de', 'jobs.heise.de', 'absolventa.de', 'gulp.de',
  'freelancermap.de', 'karriere.at', 'heyjobs.co', 'heyjobs.de', 'stellenwerk.de', 'jobboerse.de',
  'kalaydo.de', 'experteer.de', 'careerjet.de', 'adzuna.de', 'jobscout24.de', 'jobsintown.de',
  'stellenmarkt.de', 'jobmensa.de', 'staufenbiel.de', 'ingenieur.de', 'it-jobs.de', 'stellenonline.de', 'joblift.de',
  'talent.com', 'jobrapido.com', 'neuvoo.de', 'arbeitnow.com', 'berlinstartupjobs.com', 'germantechjobs.de', 'workwise.io',
];

/**
 * Social networks, maps, fonts, counters, consent tools, review sites and the boards' own group sites: never a
 * company site. `name.*` = that name on any TLD.
 */
export const IGNORED_HOSTS: string[] = [
  'google.*', 'googleapis.com', 'gstatic.com', 'googletagmanager.com', 'google-analytics.com', 'doubleclick.net', 'goo.gl',
  'apple.com', 'play.google.com', 'cookiebot.com', 'usercentrics.eu', 'onetrust.com', 'consentmanager.net',
  'youtube.com', 'youtu.be', 'vimeo.com', 'facebook.com', 'instagram.com', 'twitter.com', 'x.com', 'tiktok.com',
  'pinterest.com', 'whatsapp.com', 't.me', 'openstreetmap.org', 'bing.com', 'hotjar.com', 'matomo.cloud', 'etracker.com',
  'wa.me', 'jobboersencheck.de', 'kununu.*', 'glassdoor.*', 'trustpilot.*', 'wikipedia.org', 'thestepstonegroup.com', 'stepstone.group',
];

/** Mail providers anyone can use: their domain says nothing about the company. */
export const FREE_MAIL: string[] = [
  'gmail.com', 'googlemail.com', 'gmx.de', 'gmx.net', 'web.de', 't-online.de', 'outlook.com', 'hotmail.com', 'yahoo.com',
  'yahoo.de', 'icloud.com', 'posteo.de', 'mail.de', 'freenet.de',
];

/** Names that are no company (agency placeholders): no domain guess, no news query. */
const GENERIC_NAMES = new Set(['personalvermittlung', 'arbeitgeber', 'unternehmen', 'firma', 'anonym', 'vertraulich']);

const LEGAL_FORM = /\b(?:gmbh\s*&\s*co\.?\s*kgaa|gmbh\s*&\s*co\.?\s*kg|ug\s*\(haftungsbeschr(?:ä|ae)nkt\)|gmbh|mbh|ag|se|kg|ug|e\.\s?v\.?)(?=\s|$|[,.;)])/giu;

/** Kinds in the order pages are read (spec 4.2 step 3). */
const KIND_ORDER: PageKind[] = ['impressum', 'contact', 'apply', 'careers', 'about'];
const KIND_RULES: Array<[PageKind, RegExp]> = [
  ['impressum', /impressum|imprint|legal[\s_-]*notice/],
  ['contact', /kontakt|contact/],
  ['apply', /\bbewerb|\bapply\b/],
  ['careers', /\bkarriere|\bcareers?\b|\bjobs?\b|\bstellen/],
  ['about', /über[\s_-]*uns|ueber[\s_-]*uns|\babout\b|\bunternehmen\b/],
];
/** Privacy, cookie and terms pages: never a contact or job page, even when they mention applications. */
const NOT_A_PAGE_KIND = /datenschutz|privacy|cookie|\bagb\b|nutzungsbedingungen/;

const MAX_CANDIDATES = 6;
/** Places kept for name guesses, so external links cannot push them all out. */
const GUESS_SLOTS = 4;

function hostMatches(host: string, list: string[]): boolean {
  const h = host.toLowerCase().replace(/\.$/, '');
  return list.some((entry) => {
    if (entry.endsWith('.*')) {
      // `google.*`: some label "google" followed by one or two short labels (google.de, google.co.uk).
      const name = entry.slice(0, -2);
      const labels = h.split('.');
      const at = labels.lastIndexOf(name);
      return at >= 0 && labels.length - at - 1 >= 1 && labels.length - at - 1 <= 2;
    }
    return h === entry || h.endsWith(`.${entry}`);
  });
}

export const isBoard = (host: string): boolean => hostMatches(host, JOB_BOARDS);
export const isApplyService = (host: string): boolean => hostMatches(host, APPLY_SERVICES);
export const isIgnored = (host: string): boolean => hostMatches(host, IGNORED_HOSTS);

/** A plain http(s) URL without a login, or null. */
function webUrl(raw: string): URL | null {
  if (!URL.canParse(raw)) return null;
  const u = new URL(raw);
  if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.username !== '' || u.password !== '' || !u.hostname) return null;
  return u;
}

/** The site key used for comparisons: `https://host` without a leading `www.`; '' for anything else. */
export function siteOf(url: string): string {
  const u = webUrl(url);
  return u ? `https://${u.hostname.toLowerCase().replace(/^www\./, '')}` : '';
}

/** The address as a site to open: scheme and host only (port kept). */
const originOf = (u: URL) => `${u.protocol}//${u.host.toLowerCase()}`;

/** The path of a link (decoded; no host, no query, no `#…`); '' for anything that is not a URL. */
function pathOf(href: string): string {
  if (!URL.canParse(href)) return '';
  const p = new URL(href).pathname;
  try { return decodeURIComponent(p); } catch { return p; }
}

/** The kind of page a link leads to, from its text and its path only — never its host or its `#…` part. */
export function pageKind(link: PageLink): PageKind | null {
  const hay = `${link.text} ${pathOf(link.href)}`.toLowerCase();
  if (NOT_A_PAGE_KIND.test(hay)) return null;
  for (const [kind, rule] of KIND_RULES) if (rule.test(hay)) return kind;
  return null;
}

/** The few HTML entities a company name can carry when copied from a page source ("Helm &amp; Walter"). */
const ENTITIES: Record<string, string> = { '&amp;': '&', '&quot;': '"', '&#39;': "'", '&apos;': "'", '&nbsp;': ' ' };

/** The name without its legal form (and dangling "&", commas), whitespace collapsed, lower case. */
export function coreName(company: string): string {
  return company.replace(/&(?:amp|quot|#39|apos|nbsp);/gi, (e) => ENTITIES[e.toLowerCase()] ?? e)
    .toLowerCase().replace(LEGAL_FORM, ' ').replace(/\s+/g, ' ').replace(/^[\s&,.-]+|[\s&,.-]+$/g, '').trim();
}

const UMLAUTS: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss' };
const wordsOf = (s: string) => s.split(/[^a-z0-9]+/).filter((w) => w !== '');

/** Slugs of the name: hyphenated, joined and — when the name has "&" — joined with "und" ("helmundwalter", R8). */
export function companySlugs(company: string): string[] {
  return slugsOfCore(coreName(company));
}

function slugsOfCore(rawCore: string): string[] {
  const core = rawCore.replace(/[äöüß]/g, (c) => UMLAUTS[c] ?? c);
  const words = wordsOf(core);
  const joined = words.join('');
  if ((joined.match(/[a-z]/g) ?? []).length < 3 || GENERIC_NAMES.has(joined)) return [];
  if (words.length === 1) return [joined];
  const slugs = [words.join('-'), joined];
  if (core.includes('&')) {
    const und = core.split('&').map((part) => wordsOf(part).join('')).filter((p) => p !== '').join('und');
    if (und && !slugs.includes(und)) slugs.push(und);
  }
  return slugs;
}

/**
 * Words that describe what a company does rather than name it: a long name often has its domain without them
 * ("Helm & Walter IT-Solutions" → helmundwalter.de). Cut only at the end of the name.
 */
const DESCRIPTORS = new Set([
  'it', 'solutions', 'systems', 'software', 'consulting', 'services', 'service', 'group', 'gruppe', 'holding',
  'technologies', 'technology', 'digital', 'deutschland', 'germany', 'international',
]);

/** The core name with its trailing descriptor words cut ('' when nothing is cut or only descriptors are left). */
function shortCore(company: string): string {
  const core = coreName(company);
  const tokens = core.split(/([\s/.-]+)/);
  let end = tokens.length;
  for (;;) {
    let i = end - 1;
    while (i >= 0 && /^[\s/.-]*$/.test(tokens[i] ?? '')) i -= 1;
    if (i < 0 || !DESCRIPTORS.has(tokens[i] ?? '')) break;
    end = i;
  }
  const short = tokens.slice(0, end).join('').replace(/^[\s&,./-]+|[\s&,./-]+$/g, '').trim();
  return short === core ? '' : short;
}

/**
 * Domain guesses for the name, best first (Task 12b, Ruling R42): the full-name slugs interleaved with the slugs of
 * the name without trailing descriptors (the "und" or joined form first). Only for guesses, which are always checked
 * by name on the page — a host containing a short slug is never trusted on its own (`companySlugs` stays the full name).
 */
export function guessSlugs(company: string): string[] {
  const full = companySlugs(company);
  if (full.length === 0) return [];
  const first = firstWordSlug(company);
  const short = shortCore(company);
  const shortSlugs = short ? slugsOfCore(short) : [];
  // slugsOfCore gives hyphenated, joined[, und]: reversed, the "und" or joined form comes first.
  const best = [...shortSlugs].reverse();
  const out: string[] = [];
  for (let i = 0; i < Math.max(full.length, best.length); i += 1) {
    for (const s of [full[i], best[i]]) if (s && !out.includes(s)) out.push(s);
  }
  if (first && !out.includes(first)) out.push(first);
  return out;
}

/** Words that never stand for a company on their own (0.17.0): "Deutsche Telekom MMS" is not deutsche.de. */
const GENERIC_FIRST = new Set([
  'deutsche', 'das', 'die', 'der', 'neue', 'erste', 'first', 'the', 'data', 'digital', 'software', 'media', 'team',
  'global', 'smart', 'best',
  // 0.17.1 (M8): kinds of place, public bodies and city or region adjectives ("Stadt Dresden", "Dresdner Verkehrsbetriebe").
  'stadt', 'stadtwerke', 'landeshauptstadt', 'landkreis', 'landratsamt', 'gemeinde', 'hochschule', 'universitaet',
  'fachhochschule', 'klinikum', 'klinik', 'praxis', 'autohaus', 'kanzlei', 'hotel', 'institut', 'zentrum', 'verein',
  'verband', 'stiftung', 'evangelische', 'katholische', 'allgemeine', 'internationale', 'europa', 'euro', 'dresdner',
  'leipziger', 'berliner', 'hamburger', 'muenchner', 'koelner', 'saechsische', 'bayerische', 'norddeutsche',
  'sueddeutsche', 'mitteldeutsche', 'ostdeutsche', 'westdeutsche',
]);

/**
 * The first word of a multi-word name as a domain guess (0.17.0): "secunet Security Networks AG" → secunet
 * (secunet.com). '' for a one-word name, a word shorter than 4 letters, a descriptor or a generic word. A site from this
 * guess is accepted only when its Impressum names the whole company (collect).
 */
export function firstWordSlug(company: string): string {
  const core = coreName(company).replace(/[äöüß]/g, (c) => UMLAUTS[c] ?? c);
  const words = wordsOf(core);
  const first = words[0] ?? '';
  if (words.length < 2 || first.length < 4 || DESCRIPTORS.has(first) || GENERIC_FIRST.has(first) || GENERIC_NAMES.has(first)) return '';
  return first;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Domain-like tokens (`isax.de`, `www.isax.com`, the part after `@`): a name inside them is no evidence. */
const DOMAIN_TOKEN = /(?:www\.)?[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.[a-z]{2,}(?![\p{L}\p{N}])/gu;
const LEGAL_AFTER = String.raw`\s*(?:gmbh|mbh|ag|se|kg|ug|e\.\s?v\.)(?![\p{L}\p{N}])`;
/** Words of a legal notice: a one-word name standing shortly after one of them is the company itself. */
const NOTICE = /impressum|angaben gem(?:ä|ae)(?:ß|ss) ?§ ?5|gesch(?:ä|ae)ftsf(?:ü|ue)hr|handelsregister/g;
const NOTICE_WINDOW = 300;

/**
 * Does the page name the company (so a guessed or unchecked site may be used)? Whole words only, never inside a
 * domain ("isax.de steht zum Verkauf" is no evidence). A one-word name ("iSAX", "Data") also needs its legal form
 * right after it ("isax gmbh") or must stand within 300 characters after a legal-notice word (Impressum, Angaben
 * gemäß § 5, Geschäftsführer, Handelsregister).
 */
export function nameOnPage(company: string, text: string): boolean {
  const core = coreName(company);
  if (companySlugs(company).length === 0 || core.length < 3) return false;
  const hay = text.toLowerCase().replace(DOMAIN_TOKEN, ' ').replace(/\s+/g, ' ');
  const word = wordPattern(core);
  if (core.includes(' ')) return new RegExp(word, 'u').test(hay);
  if (new RegExp(word + LEGAL_AFTER, 'u').test(hay)) return true;
  const near = new RegExp(word, 'u');
  for (const m of hay.matchAll(NOTICE)) {
    const from = (m.index ?? 0) + m[0].length;
    if (near.test(hay.slice(from, from + NOTICE_WINDOW))) return true;
  }
  return false;
}

// A hyphen binds too: "Data-Center" is no whole word "Data" (final review T3b).
const wordPattern = (core: string) => String.raw`(?<![\p{L}\p{N}-])${esc(core).replace(/ /g, '\\s')}(?![\p{L}\p{N}-])`;

/**
 * A one-word name stands on the page as a whole word (outside domains) but without the evidence `nameOnPage` needs:
 * the caller may then confirm the site by its own Impressum (Task 12b, Ruling R43). Never for a parked-domain page
 * that only shows the name inside an address.
 */
export function oneWordNameShown(company: string, text: string): boolean {
  const core = coreName(company);
  if (core.includes(' ') || core.length < 3 || companySlugs(company).length === 0) return false;
  const hay = text.toLowerCase().replace(DOMAIN_TOKEN, ' ').replace(/\s+/g, ' ');
  return new RegExp(wordPattern(core), 'u').test(hay);
}

/** A trusted slug is at least this long: a short one ("abc") says little about a host (final review T3a). */
const MIN_TRUSTED_SLUG = 4;

/**
 * Does the host name the company? A slug must be a whole host label or a hyphen-separated part of one
 * (`muster.de`, `karriere.muster.de`, `muster-shop.de` for "muster"; `muster-shop.de` for "muster-shop") — never just
 * letters inside a label (`bigdata-agentur.de` is no evidence for "Data", final review T3a).
 */
export function hostHasSlug(host: string, slugs: string[]): boolean {
  const labels = host.toLowerCase().replace(/\.$/, '').split('.');
  return slugs.some((s) => s.length >= MIN_TRUSTED_SLUG && labels.some((l) =>
    l === s || l.startsWith(`${s}-`) || l.endsWith(`-${s}`) || l.includes(`-${s}-`)));
}

/** Is a host label exactly a slug of the name (`www.sap.com` for SAP)? Enough for a guess, which is checked on the page. */
export function hostIsGuess(url: string, company: string): boolean {
  const u = webUrl(url);
  // The first word alone (robotron.de for "Robotron Schwerin GmbH") is no such evidence (0.17.0 final review C1).
  const first = firstWordSlug(company);
  return u !== null && guessSlugs(company).some((s) => s !== first && u.hostname.toLowerCase().replace(/\.$/, '').split('.').slice(-2, -1)[0] === s);
}

/** Could this address be a company's own site — a plain web address, no board, applicant system or ignored host? */
export function ownSiteHost(url: string): boolean {
  const u = webUrl(url);
  return u !== null && !isBoard(u.hostname) && !isApplyService(u.hostname) && !isIgnored(u.hostname);
}

/**
 * A pasted page on no list whose host does not name the company (final review I1): possibly a board the lists do not
 * know. Its own Impressum decides (collect); until then its footer, phone links and address are not the employer's.
 */
export function unknownPage(pageUrl: string, company: string): boolean {
  const u = webUrl(pageUrl);
  if (!u) return false;
  const h = u.hostname;
  return !isBoard(h) && !isApplyService(h) && !isIgnored(h) && !hostHasSlug(h, companySlugs(company));
}

/**
 * A possible company site (Ruling R7). `nameCheck: true` = not trusted yet: the caller (research collect, Task 6)
 * must open it and use it only when `nameOnPage(company, text)` holds — for the pasted page itself, on its own
 * Impressum (final review I1). `false` for the pasted page when its host holds the name and for a linked or e-mail
 * site whose host holds a slug of the company name.
 */
export interface WebsiteCandidate {
  url: string; nameCheck: boolean;
  /** An address made up from the name (not found on a page or in an e-mail): one that does not open costs no page (0.17.1, M4). */
  guess?: true;
  /** A guess from the first word of the name only (0.17.0): its Impressum must name the whole company. */
  viaFirstWord?: true;
}

/**
 * Where the company's own site may be, best first (spec 4.2 step 2): linked or e-mail sites whose host contains a
 * slug of the name; then the page itself when it is neither a board nor an apply service (checked when its host does
 * not hold the name); then other links from a board, an apply service or such an unchecked page to a not ignored host
 * and domains of non-free e-mails; then guesses from the name (`guessSlugs`)
 * (`https://www.<slug>.de` for every slug, then `.com`). No repeats (compared without `www.`), at most 6, with up to
 * 4 places kept for the guesses.
 */
export function websiteCandidates(input: {
  pageUrl: string; links: PageLink[]; emails: string[]; company: string;
  /** The page is the employer's own link from the Arbeitsagentur (not pasted by the person): trusted (Ruling R48). */
  pageFromEmployer?: boolean;
}): WebsiteCandidate[] {
  const slugs = companySlugs(input.company);
  const hasSlug = (host: string) => hostHasSlug(host, slugs);
  const page = webUrl(input.pageUrl);
  const pageHost = page?.hostname ?? '';
  const pageIsListing = page !== null && (isBoard(pageHost) || isApplyService(pageHost));
  // Final review I1: a pasted page on no list is the company's own only when its host holds the name (or it is the
  // employer's link from the Arbeitsagentur, R48); otherwise it may be an unknown board — confirmed by its own
  // Impressum (collect), and its links are followed like a board's.
  const pageTrusted = page !== null && !pageIsListing && (input.pageFromEmployer === true || hasSlug(pageHost));
  const pageUnknown = page !== null && !pageIsListing && !pageTrusted;

  const found: Array<{ url: string; host: string }> = [];
  if (pageIsListing || pageUnknown) {
    for (const l of input.links) {
      const u = webUrl(l.href);
      if (!u) continue;
      const h = u.hostname;
      if (siteOf(l.href) === siteOf(input.pageUrl) || isBoard(h) || isApplyService(h) || isIgnored(h)) continue;
      found.push({ url: originOf(u), host: h });
    }
  }
  for (const email of input.emails) {
    const domain = email.trim().toLowerCase().split('@')[1] ?? '';
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain)) continue;
    if (hostMatches(domain, FREE_MAIL) || isBoard(domain) || isApplyService(domain) || isIgnored(domain)) continue;
    found.push({ url: `https://${domain}`, host: domain });
  }

  const ordered: WebsiteCandidate[] = [
    ...found.filter((f) => hasSlug(f.host)).map((f) => ({ url: f.url, nameCheck: false })),
    ...(page && !pageIsListing && !isIgnored(pageHost) ? [{ url: originOf(page), nameCheck: !pageTrusted }] : []),
    ...found.filter((f) => !hasSlug(f.host)).map((f) => ({ url: f.url, nameCheck: true })),
  ];
  const first = firstWordSlug(input.company);
  const guessed = guessSlugs(input.company).filter((s) => s !== first);
  const guesses: WebsiteCandidate[] = [
    ...guessed.map((s) => ({ url: `https://www.${s}.de`, nameCheck: true, guess: true as const })),
    ...guessed.map((s) => ({ url: `https://www.${s}.com`, nameCheck: true, guess: true as const })),
  ];
  // The first-word guesses last, but with places of their own: whole-name guesses must not push them out.
  const firstWord: WebsiteCandidate[] = first
    ? ['de', 'com'].map((tld) => ({ url: `https://www.${first}.${tld}`, nameCheck: true, guess: true as const, viaFirstWord: true as const }))
    : [];

  const out: WebsiteCandidate[] = [];
  const seen = new Set<string>();
  const take = (list: WebsiteCandidate[], limit: number) => {
    for (const c of list) {
      if (out.length >= limit) return;
      const key = siteOf(c.url);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push(c);
    }
  };
  take(ordered, MAX_CANDIDATES - Math.min(GUESS_SLOTS, guesses.length + firstWord.length));
  take(guesses, MAX_CANDIDATES - firstWord.length);
  take(firstWord, MAX_CANDIDATES);
  take(ordered, MAX_CANDIDATES);
  return out;
}

/**
 * The next pages to read on the company site, by kind (Impressum → contact → apply → careers → about). Same site
 * (without `www.`), or a job page (apply/careers) on an apply service — never the service's own Impressum, contact
 * or about pages, which describe the service, not the company. `#…` is dropped; addresses in `seen` are skipped.
 */
export function nextPages(site: string, links: PageLink[], seen: Set<string>): Array<{ url: string; kind: PageKind }> {
  const own = siteOf(site);
  const picked = new Map<string, PageKind>();
  for (const l of links) {
    const u = webUrl(l.href);
    if (!u || isIgnored(u.hostname)) continue;
    u.hash = '';
    const url = u.toString();
    if (seen.has(url) || picked.has(url)) continue;
    const kind = pageKind(l);
    if (!kind) continue;
    const sameSite = own !== '' && siteOf(url) === own;
    const jobOnService = isApplyService(u.hostname) && (kind === 'apply' || kind === 'careers');
    if (sameSite || jobOnService) picked.set(url, kind);
  }
  return [...picked].map(([url, kind]) => ({ url, kind })).sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind));
}
