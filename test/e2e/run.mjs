import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const fixture = mkdtempSync(path.join(tmpdir(), 'cncjs-e2e-'));
const artifacts = path.join(root, 'output', 'e2e');
mkdirSync(artifacts, { recursive: true });
const output = mkdtempSync(path.join(artifacts, 'connection-'));
const excluded = new Set(['.git', '.omp', '.yarn', 'node_modules', 'output', 'dist', 'screenshots']);

try {
  cpSync(root, fixture, {
    recursive: true,
    filter: (source) => source === root || !excluded.has(path.relative(root, source).split(path.sep)[0]),
  });
  for (const name of ['node_modules', '.yarn']) {
    const source = path.join(root, name);
    if (existsSync(source)) {
      symlinkSync(source, path.join(fixture, name), 'dir');
    }
  }
  const build = spawnSync('yarn', ['build-dev'], { cwd: fixture, stdio: 'inherit' });
  if (build.error || build.status !== 0) {
    throw build.error || new Error(`Isolated build failed: ${build.status}`);
  }
  console.log(`E2E screenshots and artifacts: ${output}`);
  const run = spawnSync('yarn', ['exec', 'playwright', 'test', '--config', path.join(root, 'test/e2e/playwright.config.mjs'), ...process.argv.slice(2)], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, E2E_APP_DIR: fixture, E2E_OUTPUT_DIR: output },
  });
  if (run.error || run.status !== 0) {
    throw run.error || new Error(`Playwright failed: ${run.status}`);
  }
} finally {
  rmSync(fixture, { recursive: true, force: true });
}
