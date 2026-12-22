// @ts-check
const fs = require('fs');
const path = require('path');
const { test, expect } = require('../support/tablet');
const { SettingsScreen } = require('../support/tablet-settings');

// Review screenshots of the Grbl setting editor (number, switch, axis mask, error; de + en, dark + light).
// On demand: `E2E_SCREENSHOTS=1 GRBL_EDIT_SHOTS_DIR=/some/dir yarn e2e e2e/specs/tablet-settings-edit-screenshots.spec.js`.
const OUT_DIR = process.env.GRBL_EDIT_SHOTS_DIR || path.join(require('os').tmpdir(), 'grbl-edit-shots');

test.skip(!process.env.E2E_SCREENSHOTS, 'screenshots are produced on demand');

for (const lang of ['de', 'en']) {
    for (const colorMode of ['dark', 'light']) {
        test(`grbl edit screenshots ${lang} ${colorMode}`, async ({ connectedTablet: tablet, page }, testInfo) => {
            fs.mkdirSync(OUT_DIR, { recursive: true });
            const settings = new SettingsScreen(tablet);
            await page.goto(`/?lang=${lang}#/tablet`);
            await expect(tablet.root).toBeVisible();
            await page.evaluate((mode) => window.localStorage.setItem('cncjs.tablet.colorMode', mode), colorMode);
            await page.reload();
            await expect(tablet.connectionButton).toHaveAttribute('data-connected', 'true');
            const shot = async (name) => {
                await page.waitForTimeout(400);
                await page.screenshot({ path: path.join(OUT_DIR, `${testInfo.project.name}-${lang}-${colorMode}-${name}.png`) });
            };
            await settings.open('grbl');
            await shot('list');
            await settings.edit(110);
            await settings.input.fill('600');
            await settings.save.click();
            await shot('number-confirm');
            await settings.cancel.click();
            await settings.edit(22);
            await shot('bool');
            await settings.cancel.click();
            await settings.edit(2);
            await page.getByTestId('tablet-settings-edit-axis-x').check();
            await page.getByTestId('tablet-settings-edit-axis-z').check();
            await shot('mask');
            await settings.cancel.click();
            await settings.edit(20);
            await page.getByTestId('tablet-settings-edit-bool-on').click();
            await settings.save.click();
            await expect(page.getByTestId('tablet-settings-edit-error')).toBeVisible();
            await shot('error');
        });
    }
}
