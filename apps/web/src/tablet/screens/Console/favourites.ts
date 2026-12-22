/** User-defined quick commands, stored per device. */

export const FAVOURITES_KEY = 'cncjs.tablet.console.favourites';
export const FAVOURITES_LIMIT = 24;
export const FAVOURITE_MAX_LENGTH = 80;

export type FavouriteError = 'empty' | 'too-long' | 'duplicate' | 'full';

export interface AddResult {
  list: string[];
  error?: FavouriteError;
}

/** Adds a favourite (trimmed). `builtin` are the fixed chips: a favourite must not duplicate one. */
export const addFavourite = (list: ReadonlyArray<string>, command: string, builtin: ReadonlyArray<string> = []): AddResult => {
  const text = command.trim();
  if (!text) {
    return { list: list.slice(), error: 'empty' };
  }
  if (text.length > FAVOURITE_MAX_LENGTH) {
    return { list: list.slice(), error: 'too-long' };
  }
  const lower = text.toLowerCase();
  if (list.some((item) => item.toLowerCase() === lower) || builtin.some((item) => item.toLowerCase() === lower)) {
    return { list: list.slice(), error: 'duplicate' };
  }
  if (list.length >= FAVOURITES_LIMIT) {
    return { list: list.slice(), error: 'full' };
  }
  return { list: [...list, text] };
};

export const removeFavourite = (list: ReadonlyArray<string>, command: string): string[] => (
  list.filter((item) => item !== command)
);
