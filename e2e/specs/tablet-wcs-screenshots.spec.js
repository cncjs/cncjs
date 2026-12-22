// @ts-check
const path = require('path');
const { test, expect } = require('../support/tablet');

// Review screenshots of the WCS sheet (German): on demand only
// (`E2E_SCREENSHOTS=1 E2E_SHOTS_DIR=<dir> yarn e2e e2e/specs/tablet-wcs-screenshots.spec.js`).
const OUT_DIR = process.env.E2E_SHOTS_DIR || path.join(__dirname, '..', 'artifacts', 'wcs');

test.skip(!process.env.E2E_SCREENSHOTS, 'screenshots are produced on demand');

for (const colorMode of ['light', 'dark']) {
    test(`wcs sheet ${colorMode}`, async ({ tablet, page, motionDriver }, testInfo) => {
        const shot = async (name) => {
            await page.waitForTimeout(400);
            await page.screenshot({ path: path.join(OUT_DIR, `${testInfo.project.name}-${colorMode}-${name}.png`) });
        };
        await tablet.goto();
        await tablet.connect();
        await tablet.ensureIdle();
        await motionDriver.ws.sendConsole('G10 L2 P2 X12.5 Y-3 Z0');
        await motionDriver.ws.sendConsole('G55');
        await tablet.goto({ colorMode, lang: 'de' }); // the port stays open on the server
        await expect(page.getByTestId('tablet-shell-wcs')).toContainText('G55');
        await tablet.tab('jog').click();
        await shot('jog');
        await page.getByTestId('tablet-shell-wcs').click();
        await expect(page.getByTestId('tablet-wcs-G55-x')).toContainText('12.500');
        await shot('sheet');
        await page.getByTestId('tablet-sheet-close').click();

        await motionDriver.moveRelativeX(20, 60);
        await expect(page.getByTestId('tablet-shell-state')).toHaveAttribute('data-tone', 'run');
        await page.getByTestId('tablet-shell-wcs').click();
        await shot('sheet-running');
        await page.getByTestId('tablet-sheet-close').click();
        await tablet.resetButton.click();
        await expect(page.getByTestId('tablet-shell-state')).toHaveAttribute('data-tone', 'alarm');
        await page.getByTestId('tablet-shell-unlock').click();
        await expect(page.getByTestId('tablet-shell-state')).toHaveAttribute('data-tone', 'idle');
        await motionDriver.ws.sendConsole('G10 L2 P2 X0 Y0 Z0');
        await motionDriver.ws.sendConsole('G54');
    });
}
