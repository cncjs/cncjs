// @ts-check
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test, expect } = require('../support/test');

// Review screenshots of the desktop G-code simulation, on demand only:
//   E2E_SCREENSHOTS=1 yarn e2e e2e/specs/desktop-sim-screenshots.spec.js
// Output: e2e/artifacts/desktop-sim/<light|dark>-<en|de>-<shot>.png
const OUT_DIR = path.join(__dirname, '..', 'artifacts', 'desktop-sim');

test.skip(!process.env.E2E_SCREENSHOTS, 'screenshots are produced on demand');

const writePlate = (name) => {
    const lines = ['G21 G90', 'G0 Z5', 'G0 X0 Y0', 'F900'];
    for (const z of [-1, -2]) {
        lines.push(`G1 Z${z}`, 'G1 X60', 'G1 Y40', 'G1 X0', 'G1 Y0', 'G0 Z5', 'G0 X30 Y26', `G1 Z${z}`);
        for (let i = 0; i <= 24; ++i) {
            const a = (i / 24) * Math.PI * 2;
            lines.push(`G1 X${(30 + 8 * Math.cos(a)).toFixed(3)} Y${(20 + 8 * Math.sin(a)).toFixed(3)}`);
        }
        lines.push('G0 Z5', 'G0 X0 Y0');
    }
    lines.push('M2', '');
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-sim-')), name);
    fs.writeFileSync(file, lines.join('\n'));
    return file;
};

for (const [colorMode, lang] of [['light', 'en'], ['dark', 'en'], ['light', 'de'], ['dark', 'de']]) {
    test(`desktop sim screenshots ${colorMode} ${lang}`, async ({ page, ws }) => {
        test.setTimeout(90000);
        fs.mkdirSync(OUT_DIR, { recursive: true });
        await ws.goto();
        await ws.connect();
        await ws.ensureIdle();
        await page.locator('input[type="file"]').first().setInputFiles(writePlate('plate-sim.nc'));
        await expect(page.getByTestId('sim-start')).toBeEnabled();
        if (lang !== 'en') {
            // (the page objects look for English labels, so switch the language after the setup)
            await page.goto(`/?lang=${lang}`);
            await expect(page.getByTestId('sim-start')).toBeEnabled();
        }
        await page.evaluate((mode) => document.documentElement.setAttribute('data-color-mode', mode), colorMode);
        const shot = async (name) => {
            await page.waitForTimeout(600);
            await page.screenshot({ path: path.join(OUT_DIR, `${colorMode}-${lang}-${name}.png`) });
        };
        await shot('before');
        await page.getByTestId('sim-start').click();
        await expect(page.getByTestId('sim-bar')).toBeVisible();
        await page.getByTestId('sim-play').click(); // pause
        await page.getByTestId('sim-scrub').fill('420');
        await shot('mid');
        await page.getByTestId('sim-stop').click();
        const close = page.getByRole('button', { name: /Close G-code file/ });
        if (await close.isEnabled()) {
            await close.click();
        }
    });
}
