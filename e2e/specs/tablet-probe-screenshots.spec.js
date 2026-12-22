// @ts-check
const path = require('path');
const { test, expect } = require('../support/tablet');

// Review screenshots of Z probing (German): on demand only
// (`E2E_SCREENSHOTS=1 E2E_SHOTS_DIR=<dir> yarn e2e e2e/specs/tablet-probe-screenshots.spec.js`).
const OUT_DIR = process.env.E2E_SHOTS_DIR || path.join(__dirname, '..', 'artifacts', 'probe');

test.skip(!process.env.E2E_SCREENSHOTS, 'screenshots are produced on demand');
test.describe.configure({ mode: 'serial' });

for (const colorMode of ['light', 'dark']) {
    test(`probe ${colorMode}`, async ({ tablet, page, motionDriver }, testInfo) => {
        test.setTimeout(120000);
        const { ws } = motionDriver;
        const shot = async (name) => {
            await page.waitForTimeout(400);
            await page.screenshot({ path: path.join(OUT_DIR, `${testInfo.project.name}-${colorMode}-${name}.png`) });
        };
        await tablet.goto();
        await tablet.connect();
        await tablet.ensureIdle();
        await ws.sendConsole('G54 G90 G21');
        await ws.sendConsole('G10 L2 P1 X0 Y0 Z0');
        await ws.sendConsole('G0 Z5');
        await ws.sendConsole('$SIM:PROBEZ=-2');
        await tablet.goto({ colorMode, lang: 'de' }); // the port stays open on the server
        await expect(page.getByTestId('tablet-shell-state')).toHaveAttribute('data-tone', 'idle');
        await tablet.tab('jog').click();
        await expect(page.getByTestId('tablet-jog-dro-machine-z')).toHaveText('5.000');
        try {
            await shot('jog');
            await page.getByTestId('tablet-jog-probe').click();
            await shot('sheet');
            await page.getByTestId('tablet-probe-depth').fill('abc');
            await shot('sheet-invalid');
            await page.getByTestId('tablet-probe-depth').fill('10');
            await page.getByTestId('tablet-probe-start').click();
            await shot('confirm');
            await page.getByTestId('tablet-probe-confirm-back').click();

            // failure: no contact within 2 mm
            await page.getByTestId('tablet-probe-depth').fill('2');
            await page.getByTestId('tablet-probe-feed').fill('600');
            await page.getByTestId('tablet-probe-start').click();
            await page.getByTestId('tablet-probe-confirm-start').click();
            await expect(page.getByTestId('tablet-probe-error')).toBeVisible({ timeout: 30000 });
            await shot('alarm-5');
            await page.getByTestId('tablet-probe-cancel').click();
            await tablet.unlockButton.click();
            await expect(page.getByTestId('tablet-shell-state')).toHaveAttribute('data-tone', 'idle');

            // success toast
            await page.getByTestId('tablet-jog-probe').click();
            await page.getByTestId('tablet-probe-depth').fill('10');
            await page.getByTestId('tablet-probe-start').click();
            await page.getByTestId('tablet-probe-confirm-start').click();
            await expect(page.getByTestId('tablet-probe-running')).toBeVisible();
            await shot('running');
            await expect(page.getByTestId('tablet-toast').first()).toBeVisible({ timeout: 30000 });
            await shot('done');
        } finally {
            await page.evaluate(() => window.localStorage.removeItem('cncjs.tablet.prefs'));
            if (await tablet.unlockButton.isVisible()) {
                await tablet.unlockButton.click();
            }
            await expect(page.getByTestId('tablet-shell-state')).toHaveAttribute('data-tone', 'idle');
            await ws.sendConsole('G90 G21');
            await ws.sendConsole('$SIM:PROBEZ=auto');
            await ws.sendConsole('G10 L2 P1 X0 Y0 Z0');
            await ws.sendConsole('G0 Z0');
        }
    });
}
