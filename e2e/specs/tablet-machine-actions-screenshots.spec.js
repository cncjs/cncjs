// @ts-check
const path = require('path');
const { test, expect } = require('../support/tablet');

// Review screenshots of the machine actions (German): on demand only
// (`E2E_SCREENSHOTS=1 E2E_SHOTS_DIR=<dir> yarn e2e e2e/specs/tablet-machine-actions-screenshots.spec.js`).
const OUT_DIR = process.env.E2E_SHOTS_DIR || path.join(__dirname, '..', 'artifacts', 'machine-actions');

test.skip(!process.env.E2E_SCREENSHOTS, 'screenshots are produced on demand');

for (const colorMode of ['light', 'dark']) {
    test(`machine actions ${colorMode}`, async ({ tablet, page, motionDriver }, testInfo) => {
        const shot = async (name) => {
            await page.waitForTimeout(400);
            await page.screenshot({ path: path.join(OUT_DIR, `${testInfo.project.name}-${colorMode}-${name}.png`) });
        };
        await tablet.goto();
        await tablet.connect();
        await tablet.ensureIdle();
        await tablet.goto({ colorMode, lang: 'de' }); // the port stays open on the server
        const tone = (name) => expect(page.getByTestId('tablet-shell-state')).toHaveAttribute('data-tone', name);
        await tone('idle');
        await tablet.tab('jog').click();
        await shot('jog-idle');

        await page.getByTestId('tablet-jog-sleep').click();
        await shot('confirm-sleep');
        await page.getByTestId('tablet-jog-confirm-sleep-cancel').click();

        await tablet.openMenu();
        await shot('menu');
        await page.getByTestId('tablet-sheet-close').click();

        await motionDriver.moveRelativeX(20, 60);
        await tone('run');
        await tablet.resetButton.click();
        await expect(tablet.alarmBanner).toBeVisible();
        await shot('jog-alarm');
        await page.getByTestId('tablet-jog-unlock').click();
        await tone('idle');
    });
}
