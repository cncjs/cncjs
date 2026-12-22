// @ts-check
const path = require('path');
const { test, expect } = require('../support/tablet');

// Review screenshots of the tablet shell: run on demand only (`E2E_SCREENSHOTS=1 yarn e2e e2e/specs/tablet-screenshots.spec.js`).
// Output: e2e/artifacts/tablet-foundation/<project>-<light|dark>-<shot>.png. Playwright wipes e2e/artifacts at the
// start of every run, so produce them last.
const OUT_DIR = path.join(__dirname, '..', 'artifacts', 'tablet-foundation');

test.skip(!process.env.E2E_SCREENSHOTS, 'screenshots are produced on demand');

for (const colorMode of ['light', 'dark']) {
    test(`screenshots ${colorMode}`, async ({ tablet, page, motionDriver }, testInfo) => {
        const shot = async (name) => {
            await page.waitForTimeout(500); // let transitions and animations settle
            await page.screenshot({ path: path.join(OUT_DIR, `${testInfo.project.name}-${colorMode}-${name}.png`) });
        };

        await tablet.goto({ colorMode });
        await expect(page.locator('html')).toHaveAttribute('data-color-mode', colorMode);

        // connect sheet, not connected
        await tablet.openConnectSheet();
        await expect(page.getByTestId('tablet-connect-port').first()).toBeVisible();
        await page.getByTestId('tablet-connect-port').and(page.locator(`[data-port="${process.env.CNCJS_E2E_SERIAL || '/tmp/ttyGRBL-e2e'}"]`)).click();
        await shot('connect-sheet');

        // connected, idle
        await page.getByTestId('tablet-connect-open').click();
        await expect(tablet.connectSheet).toBeHidden();
        await tablet.ensureIdle();
        await shot('connected-idle');

        // alarm banner after a reset during motion
        await motionDriver.moveRelativeX(20, 60);
        await expect(tablet.state('Run')).toBeVisible();
        await shot('run');
        await tablet.resetButton.click();
        await expect(tablet.alarmBanner).toBeVisible();
        await shot('alarm');

        await tablet.unlockButton.click();
        await expect(tablet.state('Idle')).toBeVisible();
    });
}
