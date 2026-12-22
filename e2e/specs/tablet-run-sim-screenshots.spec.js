// @ts-check
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test: base, expect } = require('../support/tablet');
const { FILES_DIR } = require('../support/test');
const { RunScreen } = require('../support/tablet-run');

// Review screenshots of the G-code simulation, on demand only:
//   E2E_SCREENSHOTS=1 yarn e2e e2e/specs/tablet-run-sim-screenshots.spec.js
// Output: e2e/artifacts/run-sim/<project>-<light|dark|de>-<shot>.png (Playwright wipes e2e/artifacts at the start of a run).
const OUT_DIR = path.join(__dirname, '..', 'artifacts', 'run-sim');

base.skip(!process.env.E2E_SCREENSHOTS, 'screenshots are produced on demand');

/** A plate with an outline, two ramped circles and a pocket, so the 3D view has height to show. */
const writePlate = (name) => {
    const lines = ['G21 G90', 'G0 Z5', 'G0 X0 Y0', 'F900'];
    for (const z of [-1, -2]) {
        lines.push(`G1 Z${z}`, 'G1 X60', 'G1 Y40', 'G1 X0', 'G1 Y0', 'G0 Z5', 'G0 X30 Y26', `G1 Z${z}`);
        for (let i = 0; i <= 24; ++i) {
            const a = (i / 24) * Math.PI * 2;
            lines.push(`G1 X${(30 + 8 * Math.cos(a)).toFixed(3)} Y${(20 + 8 * Math.sin(a)).toFixed(3)}`);
        }
        lines.push('G0 Z5', 'G0 X6 Y6', `G1 Z${z}`);
        for (let i = 0; i < 12; ++i) {
            lines.push(`G1 X${i % 2 === 0 ? 14 : 6} Y${(6 + i * 2.4).toFixed(1)}`, `G1 X${i % 2 === 0 ? 14 : 6} Y${(8.4 + i * 2.4).toFixed(1)}`);
        }
        lines.push('G0 Z5', 'G0 X0 Y0');
    }
    lines.push('M2', '');
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tablet-runsim-')), name);
    fs.writeFileSync(file, lines.join('\n'));
    return file;
};

for (const [colorMode, lang] of [['dark', 'en'], ['light', 'en'], ['dark', 'de'], ['light', 'de']]) {
    const label = lang === 'de' ? `de-${colorMode}` : colorMode;
    base(`run sim screenshots ${label}`, async ({ tablet, page }, testInfo) => {
        base.setTimeout(90000);
        fs.rmSync(FILES_DIR, { recursive: true, force: true });
        fs.mkdirSync(FILES_DIR, { recursive: true });
        fs.mkdirSync(OUT_DIR, { recursive: true });
        const file = writePlate('plate-sim.nc');
        await tablet.goto({ colorMode });
        await tablet.connect();
        await tablet.ensureIdle();
        const run = new RunScreen(tablet);
        await run.show();
        await run.unloadIfLoaded();
        await run.upload(file);
        await expect(page.getByTestId('tablet-run-preview-3d')).toHaveAttribute('data-ready', '1');
        if (lang === 'de') {
            await page.goto('/?lang=de&ui=tablet');
            await expect(tablet.root).toBeVisible();
            await tablet.tab('run').click();
            await expect(run.fileName).toHaveText('plate-sim.nc');
        }
        const shot = async (name) => {
            await page.waitForTimeout(500);
            await page.screenshot({ path: path.join(OUT_DIR, `${testInfo.project.name}-${label}-${name}.png`) });
        };
        await shot('before');
        await page.getByTestId('tablet-run-sim-start').click();
        const bar = page.getByTestId('tablet-run-sim');
        await expect(bar).toBeVisible();
        await page.getByTestId('tablet-run-sim-play').click(); // pause
        await page.getByTestId('tablet-run-sim-scrub').fill('420');
        await shot('mid');
        await page.getByTestId('tablet-run-sim-speed-toggle').click();
        await shot('speed');
        await page.getByTestId('tablet-run-sim-speed-25').click();
        if (colorMode === 'dark' && lang === 'en') {
            await page.getByTestId('tablet-run-preview-mode-2d').click();
            await shot('mid-2d');
        }
        await page.getByTestId('tablet-run-sim-stop').click();
        await run.cleanUp();
    });
}
