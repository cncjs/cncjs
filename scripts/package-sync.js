#!/usr/bin/env node
/* eslint-disable no-console */
// Copies the version and package metadata of the root `package.json` to the workspace manifests
// (`apps/*`, `packages/*`, `e2e`; tools keep their own version). Run after `changeset version` (see `ci-version`).
// Dependencies are NOT synced: every workspace owns its own `dependencies`.
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const rootPkg = require('../package.json');

const workspaceDirs = ['apps', 'packages'].flatMap((group) => {
  const dir = path.join(root, group);
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(dir, entry.name));
}).concat(path.join(root, 'e2e'));

workspaceDirs.forEach((dir) => {
  const file = path.join(dir, 'package.json');
  if (!fs.existsSync(file)) {
    return;
  }
  const pkg = JSON.parse(fs.readFileSync(file, 'utf8'));
  pkg.version = rootPkg.version;
  fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
});
console.log(`synced workspace versions to ${rootPkg.version}`);
