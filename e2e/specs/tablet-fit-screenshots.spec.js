// @ts-check
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test: base, expect } = require('../support/tablet');
const { FILES_DIR } = require('../support/test');
const { RunScreen } = require('../support/tablet-run');

// Review screenshots of every tablet screen (German UI, dark and light), on demand only:
// `E2E_SCREENSHOTS=1 yarn e2e --project=tablet-8in --project=tablet-8in-portrait e2e/specs/tablet-fit-screenshots.spec.js`.
// Output: E2E_SHOTS_DIR or e2e/artifacts/tablet-fit/<project>-<light|dark>-<screen>.png (Playwright wipes e2e/artifacts at the start of a run).
const OUT_DIR = process.env.E2E_SHOTS_DIR || path.join(__dirname, '..', 'artifacts', 'tablet-fit');
const SQUARE = path.join(__dirname, '../fixtures/square.nc');

base.skip(!process.env.E2E_SCREENSHOTS, 'screenshots are produced on demand');

const test = base.extend({
    cleanFiles: [async ({}, use) => { // eslint-disable-line no-empty-pattern
        fs.rmSync(FILES_DIR, { recursive: true, force: true });
        fs.mkdirSync(FILES_DIR, { recursive: true });
        await use();
    }, { auto: true }]
});

for (const colorMode of ['dark', 'light']) {
    test(`screens ${colorMode}`, async ({ tablet, page }, testInfo) => {
        fs.mkdirSync(OUT_DIR, { recursive: true });
        const shot = async (name) => {
            await page.waitForTimeout(600);
            await page.screenshot({ path: path.join(OUT_DIR, `${testInfo.project.name}-${colorMode}-${name}.png`) });
        };
        const copy = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tablet-fit-')), 'bracket-plate-front-panel-v12-final.nc');
        fs.copyFileSync(SQUARE, copy);

        // The helpers match English state names: connect in English, then reload in German (the port stays open on the server).
        await tablet.goto({ colorMode, lang: 'en' });
        await tablet.connect();
        await tablet.ensureIdle();
        await tablet.goto({ colorMode, lang: 'de' });
        await expect(page.getByTestId('tablet-shell-state')).toContainText(/Leerlauf|Alarm/);

        await tablet.tab('jog').click();
        await shot('jog');
        await page.getByTestId('tablet-jog-mode-continuous').click();
        await shot('jog-continuous');
        await page.getByTestId('tablet-jog-mode-step').click();

        const run = new RunScreen(tablet);
        await run.show();
        await shot('run-empty');
        await run.upload(copy);
        await expect(run.fileName).toContainText('bracket-plate');
        await shot('run');
        await run.unloadButton.click();
        await page.getByTestId('tablet-run-confirm-unload-confirm').click();

        await tablet.tab('console').click();
        await shot('console');
        await tablet.tab('macros').click();
        await shot('macros');
        await tablet.tab('settings').click();
        await shot('settings');
    });
}
