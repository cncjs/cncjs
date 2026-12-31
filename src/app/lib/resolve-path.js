// Resolves a path relative to the page, for APIs that only accept an absolute path.
// The router is hash-based, so the page URL is always the base path.
const resolvePath = (path) => new URL(path, document.baseURI).pathname;

export default resolvePath;
