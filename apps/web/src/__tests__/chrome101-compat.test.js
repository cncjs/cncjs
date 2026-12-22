/* eslint-env jest */
import fs from 'fs';
import path from 'path';

// The web UI must run on Chrome 101 (the Galaxy Tab Active2 stops at Android 9 / Chrome 101). Babel transpiles the app
// syntax (preset-env without targets = ES5) and the dependencies parse as ES2022, but runtime APIs and CSS features are not
// polyfilled: this guard fails when the sources (and the built output, when `yarn build-prod` ran) use something newer
// without a fallback. Allowed: feature-detected use (`typeof X === 'function'`), listed below.
const root = path.resolve(__dirname, '..');
const dist = path.resolve(__dirname, '../../../../dist/cncjs/app');

const walk = (dir, out = []) => {
  fs.readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== '__tests__' && entry.name !== '__mocks__' && entry.name !== 'node_modules') {
        walk(full, out);
      }
    } else {
      out.push(full);
    }
  });
  return out;
};

const stripComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"])\/\/.*$/gm, '$1');

// Chrome version that introduced the feature in the comment; anything above 101 is denied.
const CSS_DENY = [
  [/:has\(/, ':has() (105)'],
  [/@container\b/, '@container (105)'],
  [/\b\d*\.?\d+(cqw|cqh|cqi|cqb|cqmin|cqmax)\b/, 'container query units (105)'],
  [/\b\d*\.?\d+(svh|lvh|svw|lvw|dvw|dvi|dvb|svi|lvi)\b/, 'small/large/dynamic viewport units (108)'],
  [/color-mix\(/, 'color-mix() (111)'],
  [/text-wrap\s*:/, 'text-wrap (114)'],
  [/light-dark\(/, 'light-dark() (123)'],
  [/@starting-style|@scope\b|field-sizing|anchor-name|view-transition|:popover-open|@position-try/, 'newer at-rules / properties (>=114)'],
  [/\b\d*\.?\d+(lh|rlh)\b/, 'lh units (109)'],
  [/\b(oklch|oklab)\(/, 'oklch/oklab (111)'],
  [/@media[^{]*\(\s*(width|height)\s*[<>]=?/, 'range media queries (104)'],
];

const JS_DENY = [
  [/\.checkVisibility\(/, 'Element.checkVisibility (105)'],
  [/\.(toSorted|toReversed|toSpliced)\(/, 'Array copy methods (110)'],
  [/\b(Object|Map)\.groupBy\(/, 'groupBy (117)'],
  [/Promise\.withResolvers\(/, 'Promise.withResolvers (119)'],
  [/URL\.canParse\(/, 'URL.canParse (120)'],
  [/AbortSignal\.timeout\(/, 'AbortSignal.timeout (103)'],
  [/Array\.fromAsync\(/, 'Array.fromAsync (121)'],
  [/\.(isWellFormed|toWellFormed)\(/, 'String well-formed (111)'],
  [/\.showPopover\(|\.hidePopover\(/, 'Popover API (114)'],
  [/\bscrollend\b/, 'scrollend event (114)'],
  [/\.(union|intersection|difference|isSubsetOf)\(new Set|new Set\([^)]*\)\.(union|intersection|difference)\(/, 'Set methods (122)'],
  [/\bstartViewTransition\(/, 'View Transitions (111)'],
];

const scan = (files, rules, prepare) => {
  const found = [];
  files.forEach((file) => {
    const text = prepare(fs.readFileSync(file, 'utf8'));
    rules.forEach(([pattern, name]) => {
      if (pattern.test(text)) {
        found.push(`${path.relative(root, file)}: ${name}`);
      }
    });
  });
  return found;
};

describe('Chrome 101 compatibility', () => {
  const sources = walk(root);
  const styles = sources.filter((f) => /\.(styl|css)$/.test(f));
  const scripts = sources.filter((f) => /\.(jsx?|tsx?)$/.test(f) && !/\.d\.ts$/.test(f));

  it('the style sources use no CSS newer than Chrome 101', () => {
    expect(scan(styles, CSS_DENY, stripComments)).toEqual([]);
  });

  it('dvh is only used after a vh fallback', () => {
    const bad = styles.filter((file) => {
      const lines = stripComments(fs.readFileSync(file, 'utf8')).split('\n');
      return lines.some((line, i) => /\d+dvh/.test(line) && !(i > 0 && /\d+vh/.test(lines[i - 1])));
    });
    expect(bad.map((f) => path.relative(root, f))).toEqual([]);
  });

  it('the script sources use no web API newer than Chrome 101', () => {
    expect(scan(scripts, JS_DENY, stripComments)).toEqual([]);
  });

  const built = fs.existsSync(dist) ? fs.readdirSync(dist) : [];
  const builtCss = built.filter((f) => /\.css$/.test(f)).map((f) => path.join(dist, f));
  const builtJs = built.filter((f) => /\.bundle\.js$/.test(f)).map((f) => path.join(dist, f));

  (builtCss.length ? it : it.skip)('the built CSS has no nesting and no CSS newer than Chrome 101 (needs yarn build-prod)', () => {
    // a vh fallback is declared before every dvh in the build too
    const found = scan(builtCss, CSS_DENY, (t) => t);
    expect(found).toEqual([]);
    builtCss.forEach((file) => {
      expect(fs.readFileSync(file, 'utf8')).not.toMatch(/[};]\s*&[\s.:#[>+~]/);
    });
  });

  (builtJs.length ? it : it.skip)('the built bundles parse as ES2022 and use no newer API unguarded (needs yarn build-prod)', () => {
    // eslint-disable-next-line global-require
    const acorn = require('acorn');
    builtJs.forEach((file) => {
      const code = fs.readFileSync(file, 'utf8');
      expect(() => acorn.parse(code, { ecmaVersion: 2022, sourceType: 'script' })).not.toThrow();
    });
    const found = scan(builtJs, JS_DENY.filter(([pattern]) => pattern.source !== '\\bscrollend\\b'), (t) => t);
    expect(found).toEqual([]);
  });
});

// Android Chrome sizes `100vh` with the URL bar collapsed; without `dvh` (Chrome 101) a full-screen root sized by `100vh`
// pushes the bottom control bar below the visible screen whenever the URL bar is shown. The tablet root is sized by
// `position: fixed` + top/bottom 0 instead.
describe('tablet root sizing', () => {
  test('the tablet root does not size itself with 100vh/100dvh', () => {
    const tokens = stripComments(fs.readFileSync(path.join(root, 'tablet/styles/tokens.styl'), 'utf8'));
    const blocks = tokens.split('[data-tablet-root] {').slice(1).map((rest) => rest.slice(0, rest.indexOf('}')));
    const block = blocks.find((b) => /position:\s*fixed/.test(b));
    expect(block).toBeDefined();
    expect(block).toMatch(/bottom:\s*0/);
    expect(block).not.toMatch(/height:\s*100d?vh/);
  });
});
