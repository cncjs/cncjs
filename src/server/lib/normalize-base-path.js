import urljoin from './urljoin';

// Returns the base path with a leading and a trailing slash: 'cnc' => '/cnc/', '' => '/'
const normalizeBasePath = (value) => {
  const isValid = typeof value === 'string' &&
    /^[\w.~/-]*$/.test(value) &&
    !value.split('/').some(segment => segment === '.' || segment === '..');

  if (!isValid) {
    throw new Error(`Invalid base path ${JSON.stringify(value)}. Specify a URL path such as "/cnc/".`);
  }

  return urljoin('/', value, '/');
};

export default normalizeBasePath;
