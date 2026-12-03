import type { Page } from '@playwright/test';

// Invented job offers for the presentation (2026-12-03). No real companies: every name carries "Muster" or "Beispiel",
// every address ends in .example. Texts read like ordinary German ads for web/IT roles in Dresden.

export interface Offer { title: string; company: string; city: string; email: string; text: string }

const ad = (o: Omit<Offer, 'text'>, intro: string, tasks: string[], profile: string[], extra: string): Offer => ({
  ...o,
  text: [
    o.title,
    o.company,
    o.city,
    '',
    intro,
    '',
    'Ihre Aufgaben:',
    ...tasks.map((x) => `- ${x}`),
    '',
    'Ihr Profil:',
    ...profile.map((x) => `- ${x}`),
    '',
    extra,
    '',
    `Bitte senden Sie Ihre Bewerbung an ${o.email}.`,
  ].join('\n'),
});

export const OFFERS: Offer[] = [
  ad({ title: 'Frontend-Entwickler (m/w/d)', company: 'Musterstadt Webagentur GmbH', city: '01067 Dresden', email: 'jobs@musterstadt-web.example' },
    'Wir sind eine Agentur mit 25 Mitarbeitenden und entwickeln Webseiten und Online-Shops für Händler und Handwerksbetriebe in Sachsen. Zur Verstärkung unseres Teams suchen wir ab sofort eine:n Frontend-Entwickler:in in Vollzeit oder Teilzeit.',
    ['Umsetzung von Webseiten nach Designvorlagen mit HTML, CSS und JavaScript', 'Pflege und Weiterentwicklung von Kundenprojekten in WordPress', 'Optimierung für Mobilgeräte und Ladezeiten', 'Abstimmung mit Design und Projektleitung'],
    ['Erste Erfahrung mit HTML, CSS und JavaScript', 'Grundkenntnisse in WordPress', 'Sorgfalt und Freude am Lernen', 'Deutschkenntnisse für die Arbeit im Team'],
    'Wir bieten flexible Arbeitszeiten, zwei Tage Homeoffice pro Woche und eine strukturierte Einarbeitung.'),
  ad({ title: 'Webentwickler WordPress (m/w/d)', company: 'Beispiel Commerce GmbH', city: '01099 Dresden', email: 'karriere@beispiel-commerce.example' },
    'Die Beispiel Commerce GmbH betreibt Online-Shops für regionale Marken. Für unser Shop-Team suchen wir eine:n Webentwickler:in mit Schwerpunkt WordPress und WooCommerce.',
    ['Betreuung und Ausbau unserer WooCommerce-Shops', 'Anpassung von Themes und Plugins', 'Einbindung von Zahlungs- und Versanddiensten', 'Fehlersuche und Updates'],
    ['Erfahrung mit WordPress, idealerweise WooCommerce', 'Kenntnisse in PHP, HTML und CSS', 'Selbstständige, strukturierte Arbeitsweise'],
    'Quereinsteiger:innen mit eigenen Projekten sind ausdrücklich willkommen.'),
  ad({ title: 'Junior Software Engineer (m/w/d)', company: 'Muster & Partner Digital GmbH', city: '01307 Dresden', email: 'bewerbung@muster-partner.example' },
    'Wir entwickeln Software für Arztpraxen und Pflegedienste. Für unser Entwicklungsteam suchen wir eine:n Junior Software Engineer, die oder der mit uns wachsen möchte.',
    ['Mitarbeit an unserer Webanwendung (React, TypeScript)', 'Schreiben von Tests und Dokumentation', 'Behebung von Fehlern in enger Abstimmung mit dem Support'],
    ['Abgeschlossene Ausbildung, Studium oder Weiterbildung im IT-Bereich', 'Erste Erfahrung mit JavaScript oder TypeScript', 'Interesse an sauberem Code und Teamarbeit'],
    'Ein Mentor begleitet Sie in den ersten sechs Monaten.'),
  ad({ title: 'IT-Support Mitarbeiter (m/w/d)', company: 'Beispielhaus IT-Service GmbH', city: '01159 Dresden', email: 'personal@beispielhaus-it.example' },
    'Wir betreuen die IT von 80 kleinen und mittleren Unternehmen. Für unseren Service-Desk suchen wir Verstärkung.',
    ['Annahme und Lösung von Anfragen per Telefon und E-Mail', 'Einrichtung von Arbeitsplätzen und Benutzerkonten', 'Dokumentation in unserem Ticketsystem'],
    ['Gute Kenntnisse in Windows und Microsoft 365', 'Freundliches Auftreten am Telefon', 'Führerschein Klasse B wünschenswert'],
    'Unbefristete Stelle, 38 Stunden pro Woche.'),
  ad({ title: 'Mediengestalter Digital (m/w/d)', company: 'Musterbild Werbung GmbH', city: '01069 Dresden', email: 'team@musterbild.example' },
    'Unsere Werbeagentur gestaltet Kampagnen für Kultur und Tourismus. Wir suchen eine:n Mediengestalter:in für digitale Medien.',
    ['Gestaltung von Anzeigen, Bannern und Social-Media-Beiträgen', 'Bildbearbeitung und Layout', 'Pflege von Webseiten-Inhalten'],
    ['Abgeschlossene Ausbildung als Mediengestalter:in', 'Sicherer Umgang mit Adobe Creative Cloud', 'Gutes Auge für Typografie'],
    'Wir bieten ein kreatives Team und ein Büro mitten in der Altstadt.'),
];

/** Two more for the later scenes: seven applications give the list, the chart and the Nachweis some substance. */
export const MORE_OFFERS: Offer[] = [
  ad({ title: 'Webdesigner (m/w/d) in Teilzeit', company: 'Beispielgarten Online GmbH', city: '01219 Dresden', email: 'jobs@beispielgarten.example' },
    'Wir verkaufen Pflanzen und Gartenbedarf online. Für unseren Shop suchen wir eine:n Webdesigner:in in Teilzeit (20–30 Stunden).',
    ['Gestaltung von Landingpages und Newslettern', 'Pflege von Produktseiten', 'Kleine Anpassungen in HTML und CSS'],
    ['Erfahrung mit Webdesign und einem Baukastensystem oder WordPress', 'Gefühl für Farben und Bilder'],
    'Arbeitszeiten flexibel, Homeoffice nach Absprache.'),
  ad({ title: 'Quereinsteiger Webentwicklung (m/w/d)', company: 'Musterwerk Systemhaus GmbH', city: '01445 Radebeul', email: 'karriere@musterwerk.example' },
    'Als Systemhaus betreuen wir Kunden aus Handwerk und Handel. Wir bilden Quereinsteiger:innen gezielt in der Webentwicklung weiter.',
    ['Umsetzung von Kundenwebseiten im Team', 'Einarbeitung in PHP und JavaScript', 'Kundensupport bei Fragen zur Website'],
    ['Erste eigene Webprojekte', 'Lernbereitschaft und Zuverlässigkeit'],
    'Sie bekommen einen festen Ansprechpartner und regelmäßige Schulungen.'),
];

/** Adds the offers through the app's own API, as the guide script does (the job agency is never asked in test mode). */
export async function addOffers(p: Page, offers: Offer[] = OFFERS): Promise<void> {
  for (const o of offers) {
    await p.evaluate(async (text) => {
      const res = await fetch('/api/vacancies/manual', { method: 'POST', headers: { 'content-type': 'application/json', 'x-bp-client': '1' }, body: JSON.stringify({ text }) });
      if (!res.ok) throw new Error(`add: ${res.status} ${await res.text()}`);
    }, o.text);
  }
}

/** Adds an offer by its link (the fixture company site), which starts the company research by itself. */
export async function addLink(p: Page, url: string): Promise<void> {
  await p.evaluate(async (u) => {
    const res = await fetch('/api/vacancies/manual', { method: 'POST', headers: { 'content-type': 'application/json', 'x-bp-client': '1' }, body: JSON.stringify({ url: u }) });
    if (!res.ok) throw new Error(`add link: ${res.status} ${await res.text()}`);
  }, url);
}
