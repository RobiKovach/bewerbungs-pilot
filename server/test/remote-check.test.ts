import { describe, expect, it } from 'vitest';
import { isFullyRemote } from '../src/vacancies/remote-check.js';

// Titles are real ones from the Arbeitsagentur scout of 2026-12-09.
describe('isFullyRemote (0.19.0)', () => {
  it.each([
    ['Senior Frontend Entwickler (m/w/d) - 100% Remote', ''],
    ['Junior Dart/ Flutter Entwickler (m/w/d) – full remote', ''],
    ['SAP UI5/ Fiori Entwickler (m/w/d) | bis zu 100% Remote/ Hybrid', ''],
    ['Senior C# Entwickler - remote (w/m/d)', ''],
    ['Webentwickler (m/w/d)', 'Sie arbeiten vollständig remote aus ganz Deutschland.'],
    ['Webentwickler (m/w/d)', 'Die Stelle ist ortsunabhängig.'],
    ['Webentwickler (m/w/d)', 'Wir suchen deutschlandweit remote.'],
    ['Webentwickler (m/w/d)', 'Wir sind ein Remote-First Unternehmen.'],
    ['Webentwickler (m/w/d)', 'Homeoffice bis zu 80 % möglich.'],
    ['Webentwickler (m/w/d)', 'Du arbeitest zu 90% im Home Office.'],
  ])('yes: %s / %s', (title, text) => {
    expect(isFullyRemote(title, text, 'unknown')).toBe(true);
  });

  it.each([
    ['IT-Administrator (m/w/d) bei einem Softwareentwickler - hybrides Arbeiten (Remote & Präsenz)', ''],
    ['ERP Softwareentwickler (m/w/d) - Homeoffice / Remote möglich', ''],
    ['Webentwickler (m/w/d)', 'Bis zu 2 Tage Homeoffice pro Woche.'],
    ['Webentwickler (m/w/d)', 'Homeoffice bis zu 50 % möglich.'],
    ['Webentwickler (m/w/d)', 'Bei uns gibt es kein Remote.'],
    ['Webentwickler (m/w/d)', ''],
  ])('no: %s / %s', (title, text) => {
    expect(isFullyRemote(title, text, 'partial')).toBe(false);
  });

  it('the source saying 100 % home office is enough', () => {
    expect(isFullyRemote('Webentwickler (m/w/d)', '', 'yes')).toBe(true);
  });
});

describe('isFullyRemote on hostile long texts (final review I2)', () => {
  it.each([
    ['home + spaces', `home${' '.repeat(100_000)}x`],
    ['100% home + spaces', `100% home${' '.repeat(100_000)}`],
    ['vollständig im home + spaces', `vollständig im home${' '.repeat(100_000)}`],
    ['remote + spaces', `remote${' '.repeat(100_000)}x`],
  ])('%s: under 200 ms, and still no', (_name, text) => {
    const t = performance.now();
    expect(isFullyRemote('Entwickler', text, 'unknown')).toBe(false);
    expect(performance.now() - t).toBeLessThan(200);
  });
  it('signs split by many blanks or line breaks still count', () => {
    expect(isFullyRemote('Entwickler', 'Sie arbeiten zu 100 %\n\n   remote.', 'unknown')).toBe(true);
  });
});
