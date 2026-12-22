// @ts-check
const base = require('@playwright/test');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Workspace } = require('./app');

// Server file folder of the e2e stack (see scripts/e2e/stack.js)
const FILES_DIR = path.join(os.tmpdir(), `cncjs-e2e-files-${process.env.CNCJS_E2E_PORT || 8100}`);

/**
 * `ws` is a Workspace page object on a freshly loaded page.
 * `connectedWs` additionally has the simulator opened, the machine Idle and work zero at 0,0,0.
 */
const test = base.test.extend({
    // Uploads are stored on the server; start every test with an empty file folder so a
    // repeated upload of the same fixture does not raise the duplicate dialog.
    cleanFiles: [async ({}, use) => { // eslint-disable-line no-empty-pattern
        fs.rmSync(FILES_DIR, { recursive: true, force: true });
        fs.mkdirSync(FILES_DIR, { recursive: true });
        await use();
    }, { auto: true }],

    ws: async ({ page }, use) => {
        const ws = new Workspace(page);
        await ws.goto();
        await use(ws);
    },
    connectedWs: async ({ ws }, use) => {
        await ws.connect();
        await ws.ensureIdle();
        await ws.resetWorkZero();
        await use(ws);
        // Leave the controller safe for the next spec even if this one failed mid-run.
        await ws.page.keyboard.press('Escape');
    }
});

module.exports = { test, expect: base.expect, FILES_DIR };
