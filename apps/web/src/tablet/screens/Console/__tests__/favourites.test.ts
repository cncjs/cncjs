/* eslint-env jest */
import { FAVOURITES_LIMIT, FAVOURITE_MAX_LENGTH, addFavourite, removeFavourite } from '../favourites';

describe('addFavourite', () => {
  it('adds trimmed text', () => {
    expect(addFavourite([], '  G92 X0  ')).toEqual({ list: ['G92 X0'] });
  });

  it('rejects empty, too long, duplicate (case-insensitive, also builtin) and over the limit', () => {
    expect(addFavourite(['a'], ' ').error).toBe('empty');
    expect(addFavourite([], 'x'.repeat(FAVOURITE_MAX_LENGTH + 1)).error).toBe('too-long');
    expect(addFavourite(['M3 S100'], 'm3 s100').error).toBe('duplicate');
    expect(addFavourite([], '$x', ['$X']).error).toBe('duplicate');
    const full = Array.from({ length: FAVOURITES_LIMIT }, (_, i) => `G4 P${i}`);
    expect(addFavourite(full, 'G4 P99').error).toBe('full');
  });

  it('does not mutate the input', () => {
    const list = ['a'];
    addFavourite(list, 'b');
    expect(list).toEqual(['a']);
  });
});

describe('removeFavourite', () => {
  it('removes exactly the given entry', () => {
    expect(removeFavourite(['a', 'b', 'c'], 'b')).toEqual(['a', 'c']);
    expect(removeFavourite(['a'], 'zzz')).toEqual(['a']);
  });
});
