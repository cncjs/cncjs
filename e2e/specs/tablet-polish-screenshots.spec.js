// @ts-check
const fs = require('fs');
const path = require('path');
const { test, expect } = require('../support/tablet');
const { SERIAL_PATH } = require('../support/app');
const { FILES_DIR } = require('../support/test');
const { RunScreen } = require('../support/tablet-run');

// Before/after review screenshots of the tablet UI (German + English, dark + light, all four screens and the connect
// sheet). On demand only: `E2E_SCREENSHOTS=1 POLISH_DIR=/some/dir yarn e2e e2e/specs/tablet-polish-screenshots.spec.js`.
// Playwright wipes e2e/artifacts at the start of a run, so POLISH_DIR defaults to a temp folder; copy the result to
// e2e/artifacts/ui-polish/{before,after} afterwards.
const OUT_DIR = process.env.POLISH_DIR || path.join(require('os').tmpdir(), 'ui-polish-shots');

test.skip(!process.env.E2E_SCREENSHOTS, 'screenshots are produced on demand');

for (const lang of ['de', 'en']) {
    for (const colorMode of ['dark', 'light']) {
        test(`polish screenshots ${lang} ${colorMode}`, async ({ tablet, page }, testInfo) => {
            test.setTimeout(120000);
            fs.mkdirSync(OUT_DIR, { recursive: true });
            fs.rmSync(FILES_DIR, { recursive: true, force: true }); // no duplicate prompt on upload
            fs.mkdirSync(FILES_DIR, { recursive: true });
            const shot = async (name) => {
                await page.waitForTimeout(400);
                await page.screenshot({ path: path.join(OUT_DIR, `${testInfo.project.name}-${lang}-${colorMode}-${name}.png`) });
            };

            await tablet.goto({ colorMode, lang });
            await tablet.openConnectSheet();
            await shot('connect');
            await page.keyboard.press('Escape');
            await expect(tablet.connectSheet).toBeHidden();
            // Language independent connect (the state pill text is localized).
            await tablet.openConnectSheet();
            await tablet.connectSheet.getByTestId('tablet-connect-port').and(page.locator(`[data-port="${SERIAL_PATH}"]`)).click();
            await tablet.connectSheet.getByTestId('tablet-connect-open').click();
            await expect(tablet.connectSheet).toBeHidden();
            await expect(tablet.connectionButton).toHaveAttribute('data-connected', 'true');
            await page.waitForTimeout(800);
            if (await tablet.unlockButton.isVisible()) {
                await tablet.unlockButton.click();
            }
            await expect(tablet.unlockButton).toBeHidden();
            await page.waitForTimeout(1500); // first status report: Idle and the keys enabled

            await tablet.tab('jog').click();
            await page.getByTestId('tablet-jog-mode-step').click();
            await page.getByTestId('tablet-jog-step-1').click();
            await shot('jog');

            const run = new RunScreen(tablet);
            await run.show();
            await shot('run');
            await run.upload();
            await expect(run.fileName).toContainText('square.nc');
            await shot('run-loaded');
            await run.unloadButton.click();
            await page.getByTestId('tablet-run-confirm-unload-confirm').click();
            await expect(run.unloadButton).toHaveAttribute('aria-disabled', 'true');

            await tablet.tab('console').click();
            await shot('console');
            await tablet.tab('macros').click();
            await shot('macros');
        });
    }
}
