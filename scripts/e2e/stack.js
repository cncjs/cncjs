#!/usr/bin/env node
/* eslint-disable no-console, no-await-in-loop, no-promise-executor-return */
/**
 * Starts the full e2e stack and keeps it running until SIGINT/SIGTERM:
 *   grbl-simulator (TCP, free port) -> socat PTY bridge -> cncjs (production build)
 *
 * Env overrides: CNCJS_E2E_PORT (8100), CNCJS_E2E_SERIAL (/tmp/ttyGRBL-e2e), CNCJS_E2E_HOST (127.0.0.1)
 */
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');

const root = path.resolve(__dirname, '..', '..');
const PORT = Number(process.env.CNCJS_E2E_PORT || 8100);
const HOST = process.env.CNCJS_E2E_HOST || '127.0.0.1';
const SERIAL = process.env.CNCJS_E2E_SERIAL || '/tmp/ttyGRBL-e2e';
// A second PTY that a helper process holds with `flock`, like another program that uses the port: opening it
// fails with "Cannot lock port" (e2e/specs/*port-locked*). Skipped (no link) when python3 is missing.
// (a name that does not contain SERIAL: the specs pick ports by a substring match of their accessible name)
const LOCKED_SERIAL = path.join(path.dirname(SERIAL), `ttyLOCKED-${path.basename(SERIAL)}`);
// Server file folder of the stack; e2e/support/test.js empties it before every test.
const FILES_DIR = path.join(os.tmpdir(), `cncjs-e2e-files-${PORT}`);

const children = [];
let tmpDir = null;
let stopping = false;

const log = (msg) => console.log(`[e2e-stack] ${msg}`);

function cleanup(code = 0) {
    if (stopping) {
        return;
    }
    stopping = true;
    log('stopping');
    children.reverse().forEach((c) => {
        try {
            c.kill('SIGTERM');
        } catch (e) { /* already gone */ }
    });
    try {
        fs.unlinkSync(SERIAL);
    } catch (e) { /* ignore */ }
    try {
        fs.unlinkSync(LOCKED_SERIAL);
    } catch (e) { /* ignore */ }
    try {
        fs.rmSync(FILES_DIR, { recursive: true, force: true });
    } catch (e) { /* ignore */ }
    if (tmpDir) {
        try {
            fs.rmSync(tmpDir, { recursive: true, force: true });
        } catch (e) { /* ignore */ }
    }
    setTimeout(() => process.exit(code), 300);
}

function fail(msg) {
    console.error(`[e2e-stack] ERROR: ${msg}`);
    cleanup(1);
}

function run(name, cmd, args, { optional = false, ...opts } = {}) {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], ...opts });
    const prefix = (d) => String(d).split('\n').filter(Boolean).forEach((l) => process.env.E2E_VERBOSE && console.log(`[${name}] ${l}`));
    child.stdout.on('data', prefix);
    child.stderr.on('data', prefix);
    child.on('exit', (code, sig) => {
        if (!stopping && !optional) {
            fail(`${name} exited unexpectedly (code=${code} signal=${sig})`);
        }
    });
    children.push(child);
    return child;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(desc, fn, timeoutMs = 30000) {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
        if (stopping) {
            return;
        }
        try {
            if (await fn()) {
                return;
            }
        } catch (e) { /* retry */ }
        await sleep(150);
    }
    throw new Error(`timeout waiting for ${desc}`);
}

function freePort() {
    return new Promise((resolve, reject) => {
        const srv = net.createServer();
        srv.listen(0, '127.0.0.1', () => {
            const { port } = srv.address();
            srv.close(() => resolve(port));
        });
        srv.on('error', reject);
    });
}

function httpOk(url) {
    return new Promise((resolve) => {
        http.get(url, (res) => {
            res.resume();
            resolve(res.statusCode === 200);
        }).on('error', () => resolve(false));
    });
}

function portInUse(port, host = HOST) {
    return new Promise((resolve) => {
        const s = net.connect(port, host);
        s.on('connect', () => {
            s.destroy();
            resolve(true);
        });
        s.on('error', () => resolve(false));
    });
}

async function main() {
    process.on('SIGINT', () => cleanup(0));
    process.on('SIGTERM', () => cleanup(0));
    process.on('SIGHUP', () => cleanup(0));

    try {
        execFileSync('socat', ['-V'], { stdio: 'ignore' });
    } catch (e) {
        throw new Error('socat is not installed (brew install socat / apt-get install socat)');
    }
    if (!fs.existsSync(path.join(root, 'dist/cncjs/server-cli.js'))) {
        throw new Error('dist/ is missing. Run `yarn build-prod` first (or `yarn e2e:build`).');
    }
    if (await portInUse(PORT)) {
        throw new Error(`port ${PORT} is already in use`);
    }
    [SERIAL, LOCKED_SERIAL].forEach((link) => {
        try {
            fs.unlinkSync(link); // stale link from a previous run
        } catch (e) { /* ignore */ }
    });

    // 1. simulator
    const simPort = await freePort();
    run('grbl-server', process.execPath, [path.join(root, 'tools/grbl-simulator/grbl-server.js'), String(simPort)]);
    await waitFor('grbl-server', () => portInUse(simPort, '127.0.0.1'));

    // 2. PTY bridge
    run('socat', 'socat', ['pty,raw,echo=0,link=' + SERIAL, `tcp:127.0.0.1:${simPort}`]);
    await waitFor(`PTY ${SERIAL}`, () => fs.existsSync(SERIAL));

    // 2b. a port another program holds (flock on the PTY slave)
    let lockedPort = false;
    try {
        execFileSync('python3', ['--version'], { stdio: 'ignore' });
        run('socat-locked', 'socat', ['pty,raw,echo=0,link=' + LOCKED_SERIAL, 'pipe'], { optional: true });
        await waitFor(`PTY ${LOCKED_SERIAL}`, () => fs.existsSync(LOCKED_SERIAL));
        const holder = [
            'import fcntl, os, sys, time',
            'fd = os.open(sys.argv[1], os.O_RDWR | os.O_NOCTTY)',
            'fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)',
            'print("locked", flush=True)',
            'time.sleep(86400)',
        ].join('\n');
        const lockHolder = run('lock-holder', 'python3', ['-c', holder, LOCKED_SERIAL], { optional: true });
        await new Promise((resolve, reject) => {
            lockHolder.stdout.once('data', resolve);
            lockHolder.once('exit', () => reject(new Error('lock holder exited')));
        });
        lockedPort = true;
    } catch (e) {
        log(`locked port not available (${e.message}); the port-locked specs are skipped`);
    }

    // 3. cncjs with a throwaway config
    fs.rmSync(FILES_DIR, { recursive: true, force: true });
    fs.mkdirSync(FILES_DIR, { recursive: true });
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cncjs-e2e-'));
    const config = path.join(tmpDir, 'cncrc.json');
    fs.writeFileSync(config, JSON.stringify({
        ports: [
            { path: SERIAL, manufacturer: 'Grbl Simulator' },
            ...(lockedPort ? [{ path: LOCKED_SERIAL, manufacturer: 'Held by another program' }] : []),
        ]
    }));
    run('cncjs', path.join(root, 'bin/cncjs'), ['--port', String(PORT), '--host', HOST, '--config', config], {
        cwd: root,
        // CNCJS_FILES_DIR keeps the default file folder out of the real home directory;
        // CNCJS_KEYPAD_FAKE gives the server a virtual keypad for the e2e specs (never set in production)
        env: { ...process.env, NODE_ENV: 'production', CNCJS_FILES_DIR: FILES_DIR, CNCJS_KEYPAD_FAKE: '1' }
    });
    await waitFor(`cncjs on :${PORT}`, () => httpOk(`http://${HOST}:${PORT}/`), 60000);

    log(`ready: http://${HOST}:${PORT}/  serial=${SERIAL}  simulator=tcp:${simPort}`);
}

main().catch((err) => fail(err.message));
