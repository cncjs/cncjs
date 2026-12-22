/* eslint-env jest */
import en from '../en/resource.json';
import de from '../de/resource.json';

const placeholders = (text) => (text.match(/\{\{[^}]+\}\}/g) || []).map((p) => p.replace(/\s+/g, '')).sort();

describe('German catalog (resource)', () => {
  it('contains every English key', () => {
    const missing = Object.keys(en).filter((key) => !(key in de));
    expect(missing).toEqual([]);
  });

  it('has no empty or placeholder values', () => {
    const empty = Object.keys(en).filter((key) => !de[key] || de[key] === '__L10N__');
    expect(empty).toEqual([]);
  });

  it('uses the same {{placeholders}} as English', () => {
    const mismatched = Object.keys(en)
      .filter((key) => de[key] && JSON.stringify(placeholders(de[key])) !== JSON.stringify(placeholders(en[key])))
      .map((key) => key);
    expect(mismatched).toEqual([]);
  });

  it('has no keys that English does not have', () => {
    expect(Object.keys(de).filter((key) => !(key in en))).toEqual([]);
  });
});
