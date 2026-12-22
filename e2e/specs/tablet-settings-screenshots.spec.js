// @ts-check
const fs = require('fs');
const path = require('path');
const { test, expect } = require('../support/tablet');
const { SettingsScreen } = require('../support/tablet-settings');

// Review screenshots of the Settings screen (de + en, dark + light, landscape + portrait, both sections).
// On demand: `E2E_SCREENSHOTS=1 SETTINGS_SHOTS_DIR=/some/dir yarn e2e e2e/specs/tablet-settings-screenshots.spec.js`.
// Playwright wipes e2e/artifacts at the start of a run, so copy the result to e2e/artifacts/tablet-settings afterwards.
const OUT_DIR = process.env.SETTINGS_SHOTS_DIR || path.join(require('os').tmpdir(), 'tablet-settings-shots');

test.skip(!process.env.E2E_SCREENSHOTS, 'screenshots are produced on demand');

for (const lang of ['de', 'en']) {
    for (const colorMode of ['dark', 'light']) {
        test(`settings screenshots ${lang} ${colorMode}`, async ({ connectedTablet: tablet, page }, testInfo) => {
            fs.mkdirSync(OUT_DIR, { recursive: true });
            const settings = new SettingsScreen(tablet);
            await page.goto(`/?lang=${lang}#/tablet`);
            await expect(tablet.root).toBeVisible();
            await page.evaluate((mode) => window.localStorage.setItem('cncjs.tablet.colorMode', mode), colorMode);
            await page.reload();
            await expect(tablet.root).toBeVisible();
            await expect(tablet.connectionButton).toHaveAttribute('data-connected', 'true');
            const shot = async (name) => {
                await page.waitForTimeout(400);
                await page.screenshot({ path: path.join(OUT_DIR, `${testInfo.project.name}-${lang}-${colorMode}-${name}.png`) });
            };
            await settings.open('prefs');
            await shot('prefs');
            await page.getByTestId('tablet-settings-jog-card').scrollIntoViewIfNeeded();
            await page.getByTestId('tablet-settings-device-card').scrollIntoViewIfNeeded();
            await shot('prefs-bottom');
            await settings.open('grbl');
            await shot('grbl');
            await settings.search.fill('$13');
            await shot('grbl-search');
        });
    }
}
