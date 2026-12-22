// @ts-check
const path = require('path');
const { test, expect } = require('../support/tablet');

// Review screenshots of the spindle sheet (German): on demand only
// (`E2E_SCREENSHOTS=1 E2E_SHOTS_DIR=<dir> yarn e2e e2e/specs/tablet-spindle-screenshots.spec.js`).
const OUT_DIR = process.env.E2E_SHOTS_DIR || path.join(__dirname, '..', 'artifacts', 'spindle');

test.skip(!process.env.E2E_SCREENSHOTS, 'screenshots are produced on demand');

for (const colorMode of ['light', 'dark']) {
    test(`spindle sheet ${colorMode}`, async ({ tablet, page }, testInfo) => {
        const shot = async (name) => {
            await page.waitForTimeout(400);
            await page.screenshot({ path: path.join(OUT_DIR, `${testInfo.project.name}-${colorMode}-${name}.png`) });
        };
        await tablet.goto();
        await tablet.connect();
        await tablet.ensureIdle();
        await tablet.goto({ colorMode, lang: 'de' }); // the port stays open on the server
        await expect(page.getByTestId('tablet-shell-state')).toHaveAttribute('data-tone', 'idle');
        await tablet.tab('jog').click();
        await shot('jog-idle');

        await page.getByTestId('tablet-shell-spindle').click();
        await shot('sheet-off');
        await page.getByTestId('tablet-spindle-speed').fill('800');
        await page.getByTestId('tablet-spindle-cw').click();
        await shot('confirm');
        await page.getByTestId('tablet-spindle-confirm-confirm').click();
        await page.getByTestId('tablet-spindle-flood').click();
        await expect(page.getByTestId('tablet-spindle-state')).toHaveAttribute('data-flood', 'true');
        await shot('sheet-running');
        await page.getByTestId('tablet-spindle-speed').fill('abc');
        await shot('sheet-invalid');
        await page.getByTestId('tablet-spindle-speed').fill('800');
        await page.getByTestId('tablet-spindle-stop').click();
        await page.getByTestId('tablet-spindle-off').click();
        await expect(page.getByTestId('tablet-spindle-state')).toHaveAttribute('data-spindle', 'off');
    });
}
