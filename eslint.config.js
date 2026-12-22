const path = require('path');
const babelParser = require('@babel/eslint-parser');
const babelPlugin = require('@babel/eslint-plugin');
const jestPlugin = require('eslint-plugin-jest');
const tsParser = require('@typescript-eslint/parser');
const tsPlugin = require('@typescript-eslint/eslint-plugin');
const globals = require('globals');
const importPlugin = require('eslint-plugin-import');
const trendmicroConfig = require('eslint-config-trendmicro');

// The CommonJS build of eslint-config-trendmicro 4.4.1 registers `importPlugin.default`, which is
// undefined for the CJS eslint-plugin-import. Register the plugin ourselves.
const trendmicro = trendmicroConfig.map((config) => (
  config.plugins && 'import' in config.plugins
    ? { ...config, plugins: { ...config.plugins, import: importPlugin } }
    : config
));

module.exports = [
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/output/**',
      '**/coverage/**',
      'e2e/artifacts/**',
    ],
  },

  ...trendmicro,

  {
    files: ['**/*.{js,jsx,mjs,cjs}'],
    languageOptions: {
      parser: babelParser,
    },
  },

  {
    files: ['**/*.{js,jsx,ts,tsx,mjs,cjs}'],
    linterOptions: {
      // ESLint 9 reports stale disable comments by default; ESLint 8 did not.
      reportUnusedDisableDirectives: 'off',
    },
    languageOptions: {
      globals: {
        ...globals.browser,
        ...globals.node,
      },
    },
    settings: {
      'import/resolver': {
        node: {},
        webpack: {
          config: {
            resolve: {
              alias: {
                app: path.resolve(__dirname, 'apps/web/src'),
                '@app': path.resolve(__dirname, 'apps/web/src'),
                '@cncjs-next/shared': path.resolve(__dirname, 'packages/shared/src'),
              },
              modules: [
                'node_modules',
              ],
              extensions: ['.js', '.jsx', '.ts', '.tsx'],
            },
          },
        },
      },
    },
    plugins: {
      '@babel': babelPlugin,
      jest: jestPlugin,
    },
    rules: {
      'import/no-relative-packages': 0,
      // Parity with the former config: indentation was never enforced by the core rule.
      indent: 0,
      '@stylistic/indent': 0,
      'max-lines-per-function': ['warn', {
        max: 1024,
        skipBlankLines: true,
        skipComments: true,
      }],
      'no-console': 0,
      'no-unused-vars': ['error', {
        args: 'none', // do not check arguments
        caughtErrors: 'none', // ESLint 9 defaults to 'all'; ESLint 8 (our previous baseline) ignored catch params
      }],
      'prefer-exponentiation-operator': 1,
      // Classic JSX runtime: JSX needs `React` in scope, so mark it as used (eslint-config-trendmicro 3 did this).
      'react/jsx-uses-react': 'error',
      'react/jsx-uses-vars': 'error',
      // New with ESLint 9 / eslint-config-trendmicro 4 (or stricter than before); disabled to keep parity with the
      // 0-error baseline. Follow-up: fix the findings (counts at time of upgrade) and re-enable.
      '@stylistic/jsx-max-props-per-line': 0, // 90
      'no-useless-escape': 0, // 45
      '@stylistic/operator-linebreak': 0, // 37
      'prefer-const': 0, // 35
      '@stylistic/max-statements-per-line': 0, // 16
      '@stylistic/indent-binary-ops': 0, // 16
      '@stylistic/lines-between-class-members': 0, // 13
      '@stylistic/spaced-comment': 0, // 9
      '@stylistic/space-before-function-paren': 0, // 6
      '@stylistic/multiline-ternary': 0, // 5
      'dot-notation': 0, // 1
      '@stylistic/jsx-curly-newline': 0, // 1
      'react/no-unknown-property': 0, // 1
      'preserve-caught-error': 0, // 1
      // styled-components 6 exports `styled` both as default and named; `import styled from 'styled-components'` is its documented form
      'import/no-named-as-default': 0, // 18
      'react/forbid-foreign-prop-types': 0,
      'react/jsx-curly-newline': 'warn',
      'react/jsx-indent': ['warn', 2],
      'react/jsx-indent-props': ['error', 2],
      'react/jsx-no-bind': ['warn', {
        allowArrowFunctions: true,
      }],
      'react/jsx-no-leaked-render': 0,
      'react/static-property-placement': 0,
      'react/no-access-state-in-setstate': 0,
      'react/prefer-stateless-function': 0,
      'react/prop-types': 0,
    },
  },

  {
    files: [
      '**/*.test.{js,jsx,ts,tsx}',
      '**/__tests__/**',
      '**/__mocks__/**',
      'jest-setup.js',
    ],
    languageOptions: {
      globals: globals.jest,
    },
  },

  {
    // These entry points are compiled into the flat dist/cncjs layout, where ./package.json,
    // ./server and ./server-cli exist next to them. They do not exist in the source tree.
    files: [
      'apps/server/src/server-cli.js',
      'apps/desktop/src/main.js',
      'apps/desktop/src/electron-app/log.js',
    ],
    rules: {
      'import/no-unresolved': 0,
    },
  },

  {
    // TypeScript only; JavaScript keeps the Babel parser above.
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      parser: tsParser,
    },
    plugins: {
      '@typescript-eslint': tsPlugin,
    },
    rules: {
      // The core rule does not understand type-only constructs.
      'no-unused-vars': 0,
      '@typescript-eslint/no-unused-vars': ['error', { args: 'none' }],
      'no-undef': 0,
      'no-shadow': 0,
      '@typescript-eslint/no-shadow': 'error',
      'no-use-before-define': 0,
      'import/extensions': 0,
      'import/no-unresolved': 0,
      'import/prefer-default-export': 0,
    },
  },
];
