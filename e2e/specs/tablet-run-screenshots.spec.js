// @ts-check
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test: base, expect } = require('../support/tablet');
const { FILES_DIR } = require('../support/test');
const { RunScreen } = require('../support/tablet-run');

// Review screenshots of the Run screen, on demand only: `E2E_SCREENSHOTS=1 yarn e2e e2e/specs/tablet-run-screenshots.spec.js`.
// Output: e2e/artifacts/cockpit-run/<project>-<light|dark>-<shot>.png (Playwright wipes e2e/artifacts at the start of a run).
const OUT_DIR = path.join(__dirname, '..', 'artifacts', 'cockpit-run');

base.skip(!process.env.E2E_SCREENSHOTS, 'screenshots are produced on demand');

/** A bracket plate: outline, a 12-sided hole and a zigzag pocket, slow enough to be caught while running. */
const writeBracket = (name) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tablet-run-'));
    const lines = ['G21 G90', 'G0 Z5', 'G0 X0 Y0', 'F900', 'G1 Z-1'];
    lines.push('G1 X60', 'G1 Y40', 'G1 X0', 'G1 Y0', 'G0 Z5', 'G0 X30 Y26', 'G1 Z-1');
    for (let i = 0; i <= 12; ++i) {
        const a = (i / 12) * Math.PI * 2;
        lines.push(`G1 X${(30 + 8 * Math.cos(a)).toFixed(3)} Y${(20 + 8 * Math.sin(a)).toFixed(3)}`);
    }
    lines.push('G0 Z5', 'G0 X6 Y6', 'G1 Z-1');
    for (let i = 0; i < 12; ++i) {
        lines.push(`G1 X${i % 2 === 0 ? 14 : 6} Y${6 + i * 2.4}`, `G1 X${i % 2 === 0 ? 14 : 6} Y${8.4 + i * 2.4}`);
    }
    for (let i = 0; i < 160; ++i) {
        lines.push(`G1 X${50 + (i % 2) * 6} Y${10 + (i % 8) * 3}`);
    }
    lines.push('G0 Z5', 'G0 X0 Y0', 'M2', '');
    const file = path.join(dir, name);
    fs.writeFileSync(file, lines.join('\n'));
    return file;
};

const cleanFiles = () => {
    fs.rmSync(FILES_DIR, { recursive: true, force: true });
    fs.mkdirSync(FILES_DIR, { recursive: true });
};

const finish = async (run, tablet) => {
    await run.stop.click();
    const confirm = run.page.getByTestId('tablet-run-confirm-stop-confirm');
    if (await confirm.isVisible()) {
        await confirm.click();
    }
    await expect(run.status).toHaveText(/Ready|Bereit/);
    await tablet.resetButton.click();
    await tablet.ensureIdle();
};

for (const colorMode of ['dark', 'light']) {
    base(`run screen screenshots ${colorMode}`, async ({ tablet, page }, testInfo) => {
        base.setTimeout(120000);
        cleanFiles();
        const shot = async (name) => {
            await page.waitForTimeout(500);
            await page.screenshot({ path: path.join(OUT_DIR, `${testInfo.project.name}-${colorMode}-${name}.png`) });
        };

        await tablet.goto({ colorMode });
        await tablet.connect();
        await tablet.ensureIdle();
        const run = new RunScreen(tablet);
        await run.show();
        await run.unloadIfLoaded();
        await shot('no-file');

        await run.upload(writeBracket('bracket-demo.nc'));
        await expect(run.fileName).toHaveText('bracket-demo.nc');
        await shot('file-loaded');

        await run.openSheet();
        await shot('open-sheet');
        await page.keyboard.press('Escape');
        await expect(run.sheet).toBeHidden();

        // same name again: the duplicate dialog
        await run.upload(writeBracket('bracket-demo.nc'));
        await expect(run.duplicate).toBeVisible();
        await shot('duplicate-dialog');
        await page.getByTestId('tablet-run-duplicate-cancel').click();
        await expect(run.duplicate).toBeHidden();

        await run.start.click();
        await expect(tablet.state('Run')).toBeVisible();
        await expect.poll(() => run.readNumber(run.received)).toBeGreaterThan(18);
        await shot('running');

        await run.pause.click();
        await expect(run.status).toHaveText('Paused');
        await shot('paused');

        await finish(run, tablet);
    });
}

base('run screen screenshots german running', async ({ tablet, page }, testInfo) => {
    base.setTimeout(120000);
    cleanFiles();
    await tablet.goto({ colorMode: 'dark' });
    await tablet.connect();
    await tablet.ensureIdle();
    const run = new RunScreen(tablet);
    await run.show();
    await run.unloadIfLoaded();
    await run.upload(writeBracket('bracket-demo.nc'));
    await expect(run.fileName).toHaveText('bracket-demo.nc');

    await page.goto('/?lang=de&ui=tablet');
    await expect(tablet.root).toBeVisible();
    await tablet.tab('run').click();
    await expect(run.fileName).toHaveText('bracket-demo.nc');
    await run.start.click();
    await expect.poll(() => run.readNumber(run.received)).toBeGreaterThan(18);
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(OUT_DIR, `${testInfo.project.name}-de-running.png`) });
    // clean up in English: the shared helpers match English labels
    await tablet.goto();
    await tablet.tab('run').click();
    await finish(run, tablet);
});
