import { afterEach, describe, expect, it } from 'vitest';
// The same script `node scripts/i18n.mjs check` runs: it reads the source for every translated string.
// @ts-expect-error a plain script outside the package, with no types of its own
import { LOCALES as CATALOG_LOCALES, audit, extract } from '../../../../scripts/i18n.mjs';
import { DIAL_LABELS, describeDials } from '../companion/personality';
import { DIAL_KEYS } from '../companion/types';
import { DIAL_PHRASES, DIAL_WORDS } from './companionStrings';
import { formatLocale, localeFor, pickLocale, setLocale, t, tn, tParts, translateServerMessage, tx } from './index';

afterEach(() => setLocale('en'));

describe('choosing the language', () => {
  it('reads a device tag as one of the app languages', () => {
    expect(localeFor('en-GB')).toBe('en');
    expect(localeFor('es-MX')).toBe('es');
    expect(localeFor('es_419')).toBe('es');
    expect(localeFor('zh-Hans-CN')).toBe('zh-Hans');
    expect(localeFor('zh_CN')).toBe('zh-Hans');
    expect(localeFor('zh-SG')).toBe('zh-Hans');
    // Traditional Chinese is not Simplified, however the phone writes it.
    expect(localeFor('zh-Hant-TW')).toBeNull();
    expect(localeFor('zh-TW')).toBeNull();
    expect(localeFor('zh_HK')).toBeNull();
    expect(localeFor('fr-FR')).toBeNull();
    expect(localeFor(undefined)).toBeNull();
  });

  it('takes the first preferred language the app carries, as iOS does', () => {
    expect(pickLocale(['fr-FR', 'es-ES', 'en-US'])).toBe('es');
    expect(pickLocale(['zh-Hant-TW', 'en-US'])).toBe('en');
    expect(pickLocale(['de-DE'])).toBe('en');
    expect(pickLocale([])).toBe('en');
  });
});

describe('translating', () => {
  it('is the English itself in English, values filled in', () => {
    expect(t('Log meal')).toBe('Log meal');
    expect(t('{count} of {total} owned', { count: 2, total: 9 })).toBe('2 of 9 owned');
    expect(tn(1, '{count} coin', '{count} coins')).toBe('1 coin');
    expect(tn(5, '{count} coin', '{count} coins')).toBe('5 coins');
    expect(tx('one set of an exercise', 'Set')).toBe('Set');
    expect(formatLocale()).toBeUndefined();
  });

  it('shows the English, never a key or a blank, for a string with no translation', () => {
    setLocale('es');
    expect(t('A sentence nobody has translated, {name}.', { name: 'Miso' })).toBe('A sentence nobody has translated, Miso.');
    expect(tx('a note for the translator', 'Untranslated')).toBe('Untranslated');
  });

  it('hands back the pieces of a sentence around what is not text', () => {
    expect(tParts('{days} days free, then {price}', { days: 7 })).toEqual([{ text: '7 days free, then ' }, { slot: 'price' }]);
    expect(tParts('Plain')).toEqual([{ text: 'Plain' }]);
  });

  it('writes dates and numbers in the language the app is in', () => {
    setLocale('es');
    expect(formatLocale()).toBe('es');
    setLocale('zh-Hans');
    expect(formatLocale()).toBe('zh-Hans-CN');
  });

  it('leaves a sentence from the server alone in English, and one it does not know in any language', () => {
    expect(translateServerMessage('Keep it under 600 characters.')).toBe('Keep it under 600 characters.');
    setLocale('es');
    expect(translateServerMessage('Something nobody listed.')).toBe('Something nobody listed.');
  });
});

describe('the catalogs', () => {
  const { keys } = extract() as { keys: Map<string, string[]> };

  it('finds the strings in the source', () => {
    expect(keys.size).toBeGreaterThan(2500);
    expect(keys.has('Log meal')).toBe(true);
  });

  for (const locale of CATALOG_LOCALES as string[]) {
    it(`${locale}: every string is translated, with its placeholders intact`, () => {
      const { missing, broken } = audit(locale, keys) as { missing: string[]; broken: string[] };
      // `node scripts/i18n.mjs check --list` names them; `todo` writes them out for translating.
      expect(missing).toEqual([]);
      expect(broken).toEqual([]);
    });
  }

  it('lists every personality dial word the screens look up', () => {
    // companion/ cannot import i18n (it is copied to the server), so its words are listed by hand.
    const words = DIAL_KEYS.flatMap((key) => [...DIAL_LABELS[key]]);
    expect([...DIAL_WORDS].sort()).toEqual([...words].sort());
    const phrases = new Set<string>();
    for (const key of DIAL_KEYS) {
      for (const value of [0, 0.25, 0.75, 1]) {
        const middle = Object.fromEntries(DIAL_KEYS.map((other) => [other, 0.5]));
        describeDials({ ...middle, [key]: value } as never).split(', ').filter(Boolean).forEach((phrase) => phrases.add(phrase));
      }
    }
    expect([...DIAL_PHRASES].sort()).toEqual([...phrases].sort());
  });
});
