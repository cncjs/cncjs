/* eslint-env jest */
import {
  hasLanguageParam, isSameLanguage, resolveAutoLanguage, targetLanguage, withLanguageParam,
} from '../language';

const supported = ['en', 'de', 'fr', 'zh-cn'];

describe('language preference', () => {
  it('auto picks the first supported browser language, else English', () => {
    expect(resolveAutoLanguage(['de-AT', 'en-US'], supported)).toBe('de');
    expect(resolveAutoLanguage(['it-IT', 'fr-CH'], supported)).toBe('fr');
    expect(resolveAutoLanguage(['zh-CN'], supported)).toBe('zh-cn');
    expect(resolveAutoLanguage(['ko'], supported)).toBe('en');
    expect(resolveAutoLanguage([], supported)).toBe('en');
  });

  it('without a supported list every primary subtag counts', () => {
    expect(resolveAutoLanguage(['de-DE'], undefined)).toBe('de');
    expect(resolveAutoLanguage(['de-DE'], false)).toBe('de');
  });

  it('an explicit choice is the target as it is', () => {
    expect(targetLanguage('de', ['en'], supported)).toBe('de');
    expect(targetLanguage('en', ['de'], supported)).toBe('en');
    expect(targetLanguage('auto', ['de'], supported)).toBe('de');
  });

  it('compares the running language by primary subtag', () => {
    expect(isSameLanguage('de', 'de')).toBe(true);
    expect(isSameLanguage('de-at', 'de')).toBe(true);
    expect(isSameLanguage('en', 'de')).toBe(false);
    expect(isSameLanguage(undefined, 'de')).toBe(false);
  });

  it('sets the lang query parameter and keeps the others', () => {
    expect(withLanguageParam('', 'de')).toBe('?lang=de');
    expect(withLanguageParam('?lang=en&x=1', 'de')).toBe('?lang=de&x=1');
    expect(hasLanguageParam('?a=1&lang=en')).toBe(true);
    expect(hasLanguageParam('?a=1')).toBe(false);
  });
});
