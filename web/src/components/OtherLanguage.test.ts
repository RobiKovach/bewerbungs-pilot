import { describe, it, expect } from 'vitest';
import { otherLanguage } from './OtherLanguage';

describe('otherLanguage (0.18.1)', () => {
  it('a saved language decides', () => {
    expect(otherLanguage('uk', ['Text'], 'de')).toEqual({ other: true, lang: 'uk' });
    expect(otherLanguage('de', ['Текст'], 'de')).toEqual({ other: false, lang: 'de' });
  });

  it('without one, the alphabet: Cyrillic in a Latin interface and Latin in a Cyrillic one', () => {
    expect(otherLanguage(null, ['Бракує прикладу.'], 'de')).toEqual({ other: true, lang: null });
    expect(otherLanguage(undefined, ['The example is missing.'], 'uk')).toEqual({ other: true, lang: null });
    expect(otherLanguage(null, ['Бракує прикладу.'], 'ru')).toEqual({ other: false, lang: null });
    expect(otherLanguage(null, ['The example is missing.'], 'de')).toEqual({ other: false, lang: null });
  });

  it('no letters at all (numbers, empty): never marked', () => {
    expect(otherLanguage(null, ['', '42 %'], 'uk')).toEqual({ other: false, lang: null });
    expect(otherLanguage(null, [], 'de')).toEqual({ other: false, lang: null });
  });
});
