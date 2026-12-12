export const normalizeHexColor = (value) => {
  if (typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)) {
    return value;
  }
  return null;
};
