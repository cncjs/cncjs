// @ts-check
const fs = require('fs');
const path = require('path');
const { test: base, expect } = require('../support/tablet');
const { FILES_DIR } = require('../support/test');
const { RunScreen } = require('../support/tablet-run');

// Review screenshots of the Open sheet (many files) and the enlarged preview, on demand only:
//   E2E_SCREENSHOTS=1 yarn e2e e2e/specs/tablet-run-files-screenshots.spec.js
// Output: e2e/artifacts/run-files/<project>-<light|dark|de>-<shot>.png
const OUT_DIR = path.join(__dirname, '..', 'artifacts', 'run-files');

base.skip(!process.env.E2E_SCREENSHOTS, 'screenshots are produced on demand');

for (const [colorMode, lang] of [['dark', 'en'], ['light', 'en'], ['dark', 'de']]) {
    const label = lang === 'de' ? `de-${colorMode}` : colorMode;
    base(`run files and enlarged preview screenshots ${label}`, async ({ tablet, page }, testInfo) => {
        base.setTimeout(90000);
        fs.rmSync(FILES_DIR, { recursive: true, force: true });
        fs.mkdirSync(FILES_DIR, { recursive: true });
        fs.mkdirSync(OUT_DIR, { recursive: true });
        const now = Date.now();
        for (let i = 1; i <= 150; ++i) {
            const name = `part-${String(i).padStart(3, '0')}.nc`;
            fs.writeFileSync(path.join(FILES_DIR, name), ['G21 G90', ...Array.from({ length: i * 20 }, (_, n) => `G1 X${n % 50} Y${n % 30} F600`), 'M2', ''].join('\n'));
            const when = new Date(now - i * 3600000);
            fs.utimesSync(path.join(FILES_DIR, name), when, when);
        }
        await tablet.goto({ colorMode });
        await tablet.connect();
        await tablet.ensureIdle();
        const run = new RunScreen(tablet);
        await run.show();
        await run.unloadIfLoaded();
        if (lang === 'de') {
            await page.goto('/?lang=de&ui=tablet');
            await expect(tablet.root).toBeVisible();
            await tablet.tab('run').click();
        }
        const shot = async (name) => {
            await page.waitForTimeout(400);
            await page.screenshot({ path: path.join(OUT_DIR, `${testInfo.project.name}-${label}-${name}.png`) });
        };
        await run.openSheet();
        await page.getByTestId('tablet-run-file-filter').fill('part-004');
        await run.rows.first().click();
        await expect(page.getByTestId('tablet-run-preview-3d')).toHaveAttribute('data-ready', '1');
        await run.openSheet();
        await shot('sheet');
        await page.getByTestId('tablet-run-file-sort-name').click();
        await page.getByTestId('tablet-run-file-filter').fill('part-12');
        await shot('sheet-search');
        await page.getByTestId('tablet-run-file-filter').fill('zzz');
        await shot('sheet-empty');
        await page.keyboard.press('Escape');
        await page.getByTestId('tablet-run-preview-expand').click();
        await shot('expanded');
        await page.getByTestId('tablet-run-sim-start').click();
        await page.getByTestId('tablet-run-sim-play').click();
        await shot('expanded-sim');
        await page.getByTestId('tablet-run-sim-stop').click();
        await page.getByTestId('tablet-run-preview-expand').click();
        await run.cleanUp();
    });
}
