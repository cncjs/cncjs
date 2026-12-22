// @ts-check
const path = require('path');
const { test, expect } = require('../support/tablet');

// Review screenshots of the Cockpit design (shell + Jog): run on demand only
// (`E2E_SCREENSHOTS=1 yarn e2e e2e/specs/tablet-cockpit-screenshots.spec.js`).
// Output: e2e/artifacts/cockpit-foundation/<project>-<light|dark>-<shot>.png. Playwright wipes e2e/artifacts at the
// start of every run, so produce them last.
const OUT_DIR = path.join(__dirname, '..', 'artifacts', 'cockpit-foundation');

test.skip(!process.env.E2E_SCREENSHOTS, 'screenshots are produced on demand');

for (const colorMode of ['dark', 'light']) {
    test(`cockpit screenshots ${colorMode}`, async ({ tablet, page, motionDriver }, testInfo) => {
        const shot = async (name) => {
            await page.waitForTimeout(500); // let transitions and glow settle
            await page.screenshot({ path: path.join(OUT_DIR, `${testInfo.project.name}-${colorMode}-${name}.png`) });
        };

        await tablet.goto({ colorMode });
        await tablet.connect();
        await tablet.ensureIdle();
        await tablet.tab('jog').click();
        await page.getByTestId('tablet-jog-mode-step').click();
        await page.getByTestId('tablet-jog-step-1').click();
        await shot('jog-idle');

        await page.getByTestId('tablet-jog-mode-continuous').click();
        await page.getByTestId('tablet-jog-feed-1000').click();
        const box = await page.getByTestId('tablet-jog-y-plus').boundingBox();
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        await expect(tablet.state('Jog')).toBeVisible();
        await shot('jog-continuous');
        await page.mouse.up();
        await expect(tablet.state('Idle')).toBeVisible({ timeout: 3000 });
        await page.getByTestId('tablet-jog-mode-step').click();

        await motionDriver.moveRelativeX(20, 60);
        await expect(tablet.state('Run')).toBeVisible();
        await tablet.resetButton.click();
        await expect(tablet.alarmBanner).toBeVisible();
        await shot('jog-alarm');

        await tablet.openConnectSheet();
        await shot('connect-sheet');
        await page.keyboard.press('Escape');
        await tablet.unlockButton.click();
        await expect(tablet.state('Idle')).toBeVisible();
    });
}
