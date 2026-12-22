#!/usr/bin/env node
/* eslint-disable no-console */
/**
 * Completes the packaged app directory (`dist/cncjs`, or `output/cncjs` for dev builds):
 *
 *   package.json   runtime manifest, dependencies = apps/server + apps/desktop dependencies,
 *                  with the workspace package `@cncjs-next/shared` replaced by `file:./shared`
 *   shared/        the compiled shared package (package.json + dist/), installed by npm/yarn
 *                  through that `file:` dependency, also after `scripts/electron-builder.sh`
 *                  and the Dockerfile reinstall node_modules inside the directory
 *
 * Usage: node scripts/assemble-dist.js [target-dir]      (default: dist/cncjs)
 * Env:   CNCJS_BUILD_VERSION overrides the manifest version (set by scripts/build-latest.sh)
 */
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const target = path.resolve(root, process.argv[2] || 'dist/cncjs');
const readJson = (file) => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));

const rootPkg = readJson('package.json');
const serverPkg = readJson('apps/server/package.json');
const desktopPkg = readJson('apps/desktop/package.json');
const sharedPkg = readJson('packages/shared/package.json');

const WORKSPACE_PREFIX = '@cncjs-next/';

const dependencies = {};
[serverPkg, desktopPkg].forEach((pkg) => {
  Object.entries(pkg.dependencies || {}).forEach(([name, range]) => {
    if (name.startsWith(WORKSPACE_PREFIX)) {
      return; // workspace packages are not installable from a registry
    }
    if (dependencies[name] && dependencies[name] !== range) {
      throw new Error(`${name} has conflicting ranges: ${dependencies[name]} (earlier) vs ${range} (${pkg.name})`);
    }
    dependencies[name] = range;
  });
});
dependencies[sharedPkg.name] = 'file:./shared';

const sorted = Object.fromEntries(Object.keys(dependencies).sort().map((name) => [name, dependencies[name]]));

const manifest = {
  name: 'cncjs-app',
  version: process.env.CNCJS_BUILD_VERSION || rootPkg.version,
  productName: 'CNCjs',
  description: 'CNC Milling Controller',
  homepage: rootPkg.homepage,
  author: rootPkg.author,
  license: rootPkg.license,
  repository: rootPkg.repository,
  main: 'main.js',
  dependencies: sorted,
};

const sharedDist = path.join(root, 'packages/shared/dist');
if (!fs.existsSync(path.join(sharedDist, 'machine/index.js'))) {
  throw new Error('packages/shared/dist is missing, build it first (babel packages/shared/src, see scripts/build-prod.sh)');
}

fs.mkdirSync(target, { recursive: true });
fs.writeFileSync(path.join(target, 'package.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');

const sharedTarget = path.join(target, 'shared');
fs.rmSync(sharedTarget, { recursive: true, force: true });
fs.mkdirSync(sharedTarget, { recursive: true });
fs.copyFileSync(path.join(root, 'packages/shared/package.json'), path.join(sharedTarget, 'package.json'));
fs.cpSync(sharedDist, path.join(sharedTarget, 'dist'), { recursive: true });

console.log(`assembled ${path.relative(root, target)} (${manifest.name}@${manifest.version}, ${Object.keys(sorted).length} dependencies)`);
