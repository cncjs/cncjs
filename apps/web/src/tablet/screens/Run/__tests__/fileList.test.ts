/* eslint-env jest */
import type { ServerFileEntry } from 'app/lib/server-files';
import {
  DEFAULT_ORDER, RECENT_LIMIT, pickSort, readRecent, readSortOrder, recentFiles, rememberRecent, sortFiles, writeSortOrder
} from '../lib/fileList';

const file = (name: string, size: number, mtime: string): ServerFileEntry => ({ name, size, mtime });
const files = [
  file('b10.nc', 300, '2026-01-02T00:00:00Z'),
  file('b2.nc', 100, '2026-01-03T00:00:00Z'),
  file('A.nc', 200, '2026-01-01T00:00:00Z'),
];
const names = (list: ServerFileEntry[]) => list.map((f) => f.name);

const memory = () => {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => (data.has(key) ? data.get(key) as string : null),
    setItem: (key: string, value: string) => { data.set(key, value); },
    removeItem: (key: string) => { data.delete(key); },
  };
};

describe('sortFiles', () => {
  it('sorts by date, newest first by default', () => {
    expect(names(sortFiles(files, DEFAULT_ORDER))).toEqual(['b2.nc', 'b10.nc', 'A.nc']);
    expect(names(sortFiles(files, { key: 'date', dir: 'asc' }))).toEqual(['A.nc', 'b10.nc', 'b2.nc']);
  });

  it('sorts names naturally and case-insensitively', () => {
    expect(names(sortFiles(files, { key: 'name', dir: 'asc' }))).toEqual(['A.nc', 'b2.nc', 'b10.nc']);
    expect(names(sortFiles(files, { key: 'name', dir: 'desc' }))).toEqual(['b10.nc', 'b2.nc', 'A.nc']);
  });

  it('sorts by size and does not mutate the input', () => {
    const copy = files.slice();
    expect(names(sortFiles(files, { key: 'size', dir: 'desc' }))).toEqual(['b10.nc', 'A.nc', 'b2.nc']);
    expect(files).toEqual(copy);
  });

  it('breaks ties by name', () => {
    const same = [file('z.nc', 1, '2026-01-01T00:00:00Z'), file('a.nc', 1, '2026-01-01T00:00:00Z')];
    expect(names(sortFiles(same, { key: 'size', dir: 'desc' }))).toEqual(['a.nc', 'z.nc']);
  });
});

describe('pickSort', () => {
  it('flips the direction of the active key and resets on another key', () => {
    expect(pickSort(DEFAULT_ORDER, 'date')).toEqual({ key: 'date', dir: 'asc' });
    expect(pickSort(DEFAULT_ORDER, 'name')).toEqual({ key: 'name', dir: 'asc' });
    expect(pickSort({ key: 'name', dir: 'asc' }, 'size')).toEqual({ key: 'size', dir: 'desc' });
  });
});

describe('stored preferences', () => {
  it('round-trips the sort order and ignores garbage', () => {
    const storage = memory();
    expect(readSortOrder(storage)).toEqual(DEFAULT_ORDER);
    writeSortOrder({ key: 'size', dir: 'asc' }, storage);
    expect(readSortOrder(storage)).toEqual({ key: 'size', dir: 'asc' });
    storage.setItem('cncjs.tablet.runFileSort', '{"key":"x","dir":"up"}');
    expect(readSortOrder(storage)).toEqual(DEFAULT_ORDER);
    storage.setItem('cncjs.tablet.runFileSort', 'not json');
    expect(readSortOrder(storage)).toEqual(DEFAULT_ORDER);
  });

  it('keeps the recent names newest first without duplicates', () => {
    const storage = memory();
    rememberRecent('a.nc', storage);
    rememberRecent('b.nc', storage);
    rememberRecent('a.nc', storage);
    expect(readRecent(storage)).toEqual(['a.nc', 'b.nc']);
    storage.setItem('cncjs.tablet.runFileRecent', '{"x":1}');
    expect(readRecent(storage)).toEqual([]);
  });

  it('works without storage', () => {
    expect(readSortOrder(null)).toEqual(DEFAULT_ORDER);
    expect(readRecent(null)).toEqual([]);
    expect(() => rememberRecent('a.nc', null)).not.toThrow();
  });
});

describe('recentFiles', () => {
  it('keeps recency order, drops files that are gone and caps the count', () => {
    expect(names(recentFiles(files, ['A.nc', 'gone.nc', 'b2.nc']))).toEqual(['A.nc', 'b2.nc']);
    const many = Array.from({ length: 12 }, (_, i) => file(`f${i}.nc`, 1, '2026-01-01T00:00:00Z'));
    expect(recentFiles(many, many.map((f) => f.name))).toHaveLength(RECENT_LIMIT);
  });
});
