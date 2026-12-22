#!/usr/bin/env node
/* eslint-disable no-console, no-await-in-loop */
/**
 * Clean-install smoke check of the packaged app (`yarn smoke:dist`, needs `yarn build-prod` and network access):
 *   1. copies dist/cncjs (without node_modules) into a temporary directory
 *   2. installs its production dependencies there with npm, like scripts/electron-builder.sh does
 *      (this proves that `@cncjs-next/shared` is installable through `file:./shared`)
 *   3. checks that the compiled server code can resolve `@cncjs-next/shared/machine`
 *   4. starts the server on a free port and expects HTTP 200 on `/`
 *
 * Usage: node scripts/smoke-dist.js [--keep]    (--keep: do not delete the temporary directory)
 */
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');

const root = path.resolve(__dirname, '..');
const source = path.join(root, 'dist/cncjs');
const keep = process.argv.includes('--keep');

const log = (msg) => console.log(`[smoke-dist] ${msg}`);
const sleep = (ms) => new Promise((resolve) => {
  setTimeout(resolve, ms);
});

const freePort = () => new Promise((resolve, reject) => {
  const srv = net.createServer();
  srv.listen(0, '127.0.0.1', () => {
    const { port } = srv.address();
    srv.close(() => resolve(port));
  });
  srv.on('error', reject);
});

const httpStatus = (url) => new Promise((resolve) => {
  http.get(url, (res) => {
    res.resume();
    resolve(res.statusCode);
  }).on('error', () => resolve(0));
});

async function main() {
  if (!fs.existsSync(path.join(source, 'server-cli.js'))) {
    throw new Error('dist/cncjs is missing, run `yarn build-prod` first');
  }

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cncjs-smoke-'));
  let server = null;
  try {
    const dir = path.join(tmp, 'cncjs');
    fs.cpSync(source, dir, { recursive: true, filter: (src) => path.basename(src) !== 'node_modules' });

    log(`npm install --omit=dev in ${dir}`);
    const install = spawnSync('npm', ['install', '--omit=dev', '--no-audit', '--no-fund', '--loglevel=error'], {
      cwd: dir,
      stdio: 'inherit',
    });
    if (install.status !== 0) {
      throw new Error('npm install failed');
    }

    const check = spawnSync(process.execPath, ['-e', 'console.log(require.resolve("@cncjs-next/shared/machine")); require("@cncjs-next/shared/machine").createInitialMachineState();'], {
      cwd: path.join(dir, 'server'),
      encoding: 'utf8',
    });
    if (check.status !== 0) {
      throw new Error(`server code cannot load @cncjs-next/shared/machine:\n${check.stderr}`);
    }
    const resolved = fs.realpathSync(check.stdout.trim());
    if (!resolved.startsWith(fs.realpathSync(dir))) {
      throw new Error(`@cncjs-next/shared resolved outside the clean install: ${resolved}`);
    }
    log(`@cncjs-next/shared/machine resolves to ${path.relative(fs.realpathSync(tmp), resolved)}`);

    // throwaway config, ~/.cncrc stays untouched
    const config = path.join(tmp, 'cncrc.json');
    fs.writeFileSync(config, JSON.stringify({ ports: [] }));
    const launcher = path.join(tmp, 'launch.js');
    fs.writeFileSync(launcher, 'require("./cncjs/server-cli")().catch((err) => { console.error(err); process.exit(1); });\n');

    const port = await freePort();
    server = spawn(process.execPath, [launcher, '--port', String(port), '--host', '127.0.0.1', '--config', config], {
      env: { ...process.env, NODE_ENV: 'production' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    const collect = (chunk) => {
      output += chunk;
    };
    server.stdout.on('data', collect);
    server.stderr.on('data', collect);
    let exited = false;
    server.on('exit', () => {
      exited = true;
    });

    const deadline = Date.now() + 60000;
    let status = 0;
    while (Date.now() < deadline && !exited) {
      status = await httpStatus(`http://127.0.0.1:${port}/`);
      if (status === 200) {
        break;
      }
      await sleep(250);
    }
    if (status !== 200) {
      throw new Error(`server did not answer HTTP 200 on :${port} (last status ${status}, exited=${exited})\n${output}`);
    }
    log(`server answered HTTP 200 on http://127.0.0.1:${port}/`);
  } finally {
    if (server) {
      server.kill('SIGTERM');
    }
    if (keep) {
      log(`kept ${tmp}`);
    } else {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }
  log('OK');
}

main().catch((err) => {
  console.error(`[smoke-dist] FAILED: ${err.message}`);
  process.exit(1);
});
