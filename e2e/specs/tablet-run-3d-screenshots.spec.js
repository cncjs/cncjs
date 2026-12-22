// @ts-check
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test: base, expect } = require('../support/tablet');
const { FILES_DIR } = require('../support/test');
const { RunScreen } = require('../support/tablet-run');

// Review screenshots and the large-file measurement of the Run 3D view, on demand only:
//   E2E_SCREENSHOTS=1 yarn e2e e2e/specs/tablet-run-3d-screenshots.spec.js
// Output: e2e/artifacts/run-3d/<project>-<light|dark|de>-<shot>.png (Playwright wipes e2e/artifacts at the start of a run).
const OUT_DIR = path.join(__dirname, '..', 'artifacts', 'run-3d');

base.skip(!process.env.E2E_SCREENSHOTS, 'screenshots are produced on demand');

/** A plate with an outline, a ramped helical hole, a pocket and a Z-depth step, so the 3D view has height to show. */
const writePlate = (name) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tablet-run3d-'));
    const lines = ['G21 G90', 'G0 Z5', 'G0 X0 Y0', 'F900'];
    for (const [depth, z] of [[1, -1], [2, -2]]) {
        lines.push(`G1 Z${z}`, 'G1 X60', 'G1 Y40', 'G1 X0', 'G1 Y0', 'G0 Z5', `(pass ${depth})`);
        lines.push('G0 X30 Y26', `G1 Z${z}`);
        for (let i = 0; i <= 24; ++i) {
            const a = (i / 24) * Math.PI * 2;
            lines.push(`G1 X${(30 + 8 * Math.cos(a)).toFixed(3)} Y${(20 + 8 * Math.sin(a)).toFixed(3)} Z${(z - i * 0.02).toFixed(3)}`);
        }
        lines.push('G0 Z5', 'G0 X6 Y6', `G1 Z${z}`);
        for (let i = 0; i < 12; ++i) {
            lines.push(`G1 X${i % 2 === 0 ? 14 : 6} Y${(6 + i * 2.4).toFixed(1)}`, `G1 X${i % 2 === 0 ? 14 : 6} Y${(8.4 + i * 2.4).toFixed(1)}`);
        }
        lines.push('G0 Z5', 'G0 X0 Y0');
    }
    for (let i = 0; i < 160; ++i) {
        lines.push(`G1 X${50 + (i % 2) * 6} Y${10 + (i % 8) * 3} Z-2`);
    }
    lines.push('G0 Z5', 'G0 X0 Y0', 'M2', '');
    const file = path.join(dir, name);
    fs.writeFileSync(file, lines.join('\n'));
    return file;
};

/** About `count` lines of spiralling cuts with arcs and rapids, for the load time and frame time measurement. */
const writeBig = (name, count) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tablet-run3d-'));
    const out = ['G21 G90', 'G0 Z5', 'F1500'];
    for (let i = 0; i < count; ++i) {
        const a = i * 0.05;
        const r = 5 + (i % 4000) * 0.02;
        const z = -((Math.floor(i / 4000) % 20) * 0.25);
        if (i % 500 === 0) {
            out.push(`G0 X${(r * Math.cos(a)).toFixed(3)} Y${(r * Math.sin(a)).toFixed(3)}`, `G1 Z${z.toFixed(3)}`);
        } else if (i % 97 === 0) {
            out.push(`G2 X${(r * Math.cos(a)).toFixed(3)} Y${(r * Math.sin(a)).toFixed(3)} I1 J1`);
        } else {
            out.push(`G1 X${(r * Math.cos(a)).toFixed(3)} Y${(r * Math.sin(a)).toFixed(3)} Z${z.toFixed(3)}`);
        }
    }
    out.push('M2', '');
    const file = path.join(dir, name);
    fs.writeFileSync(file, out.join('\n'));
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
    await tablet.resetButton.click();
    await tablet.ensureIdle();
};

const variants = [['dark', 'en'], ['light', 'en'], ['dark', 'de']];

for (const [colorMode, lang] of variants) {
    const label = lang === 'de' ? 'de' : colorMode;
    base(`run 3d screenshots ${label}`, async ({ tablet, page }, testInfo) => {
        base.setTimeout(120000);
        cleanFiles();
        const shot = async (name) => {
            await page.waitForTimeout(600);
            await page.screenshot({ path: path.join(OUT_DIR, `${testInfo.project.name}-${label}-${name}.png`) });
        };
        // the shared helpers match English labels: connect and load in English, then switch to German
        await tablet.goto({ colorMode });
        await tablet.connect();
        await tablet.ensureIdle();
        const run = new RunScreen(tablet);
        await run.show();
        await run.unloadIfLoaded();
        if (lang === 'en') {
            await shot('no-file');
        }
        await run.upload(writePlate('plate-demo.nc'));
        await expect(page.getByTestId('tablet-run-preview-3d')).toHaveAttribute('data-segments', /^[1-9]/);
        if (lang === 'de') {
            await page.goto('/?lang=de&ui=tablet');
            await expect(tablet.root).toBeVisible();
            await tablet.tab('run').click();
            await expect(run.fileName).toHaveText('plate-demo.nc');
        }
        await expect(page.getByTestId('tablet-run-preview-3d')).toHaveAttribute('data-ready', '1');
        await shot('iso');
        await page.getByTestId('tablet-run-view-top').click();
        await shot('top');
        if (lang === 'en') {
            await page.getByTestId('tablet-run-view-front').click();
            await shot('front');
        }
        await page.getByTestId('tablet-run-view-iso').click();

        await run.start.click();
        if (lang === 'en') {
            await expect(tablet.state('Run')).toBeVisible();
        }
        const view = page.getByTestId('tablet-run-preview-3d');
        await expect.poll(async () => Number(await view.getAttribute('data-progress')), { timeout: 30000 }).toBeGreaterThan(0.12);
        await run.pause.click();
        await shot('progress');
        if (lang === 'de') {
            await tablet.goto({ colorMode }); // back to English for the shared clean-up helpers
            await tablet.tab('run').click();
        }
        await finish(run, tablet);
    });
}

base('run 3d large file measurement', async ({ tablet, page }, testInfo) => {
    base.skip(testInfo.project.name !== 'tablet-landscape', 'measured once');
    base.setTimeout(240000);
    cleanFiles();
    await tablet.goto({ colorMode: 'dark' });
    await tablet.connect();
    await tablet.ensureIdle();
    const run = new RunScreen(tablet);
    await run.show();
    await run.unloadIfLoaded();
    const file = writeBig('bigfile.nc', 200000);
    const bytes = fs.statSync(file).size;
    // placed in the server file folder and loaded from the Open list (the load path of a real program)
    fs.copyFileSync(file, path.join(FILES_DIR, 'bigfile.nc'));
    await run.openSheet();
    await run.rows.filter({ hasText: 'bigfile.nc' }).click();
    const started = Date.now();
    const view = page.getByTestId('tablet-run-preview-3d');
    await expect(view).toHaveAttribute('data-segments', /^[1-9]/, { timeout: 120000 });
    await expect(view).toHaveAttribute('data-ready', '1');
    await expect.poll(async () => Number(await view.getAttribute('data-frames'))).toBeGreaterThan(0);
    const loadMs = Date.now() - started;
    const segments = await view.getAttribute('data-segments');
    const frameMs = await view.locator('canvas').evaluate((canvas) => canvas.__run3d.benchmark(20));
    // a few frames of the progress update path as well
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(OUT_DIR, `${testInfo.project.name}-big-200k.png`) });
    const report = { lines: 200000, bytes, segments, loadMsIncludingUpload: loadMs, meanFullFrameMs: frameMs };
    fs.mkdirSync(OUT_DIR, { recursive: true });
    fs.writeFileSync(path.join(OUT_DIR, 'big-200k-measurement.json'), JSON.stringify(report, null, 2));
    // eslint-disable-next-line no-console
    console.log('MEASUREMENT', JSON.stringify(report));
    await run.unloadIfLoaded();
});
