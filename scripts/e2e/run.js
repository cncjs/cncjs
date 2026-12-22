#!/usr/bin/env node
/* eslint-disable no-console */
// `yarn e2e`: checks that the production build exists, then runs Playwright (which starts the stack).
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.resolve(__dirname, '..', '..');
if (!fs.existsSync(path.join(root, 'dist/cncjs/server-cli.js')) || !fs.existsSync(path.join(root, 'dist/cncjs/app'))) {
    console.error('\nERROR: dist/ is missing or incomplete. Build first with `yarn build-prod`, or run `yarn e2e:build`.\n');
    process.exit(1);
}
const result = spawnSync('npx', ['playwright', 'test', ...process.argv.slice(2)], { cwd: root, stdio: 'inherit' });
process.exit(result.status === null ? 1 : result.status);
