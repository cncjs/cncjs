// @ts-check
const fs = require('fs');
const path = require('path');
const { test: base, expect } = require('../support/tablet');
const { SettingsScreen } = require('../support/tablet-settings');
const { KeypadApi } = require('../support/tablet-keypad');

// Review screenshots of Settings > Keypad (de + en, dark + light, landscape + portrait).
// On demand: `E2E_SCREENSHOTS=1 KEYPAD_SHOTS_DIR=/some/dir yarn e2e e2e/specs/tablet-keypad-screenshots.spec.js`.
const OUT_DIR = process.env.KEYPAD_SHOTS_DIR || path.join(require('os').tmpdir(), 'tablet-keypad-shots');

base.skip(!process.env.E2E_SCREENSHOTS, 'screenshots are produced on demand');

const test = base.extend({
    keypad: async ({ request }, use) => {
        const api = new KeypadApi(request);
        await api.reset();
        await api.update({ enabled: true });
        await use(api);
        await api.reset();
    },
});

for (const lang of ['de', 'en']) {
    for (const colorMode of ['dark', 'light']) {
        test(`keypad screenshots ${lang} ${colorMode}`, async ({ connectedTablet: tablet, page, keypad }, testInfo) => {
            fs.mkdirSync(OUT_DIR, { recursive: true });
            const settings = new SettingsScreen(tablet);
            await page.goto(`/?lang=${lang}#/tablet`);
            await expect(tablet.root).toBeVisible();
            await page.evaluate((mode) => window.localStorage.setItem('cncjs.tablet.colorMode', mode), colorMode);
            await page.reload();
            await expect(tablet.root).toBeVisible();
            await expect(page.getByTestId('tablet-shell-keypad')).toBeVisible();
            const shot = async (name) => {
                await page.waitForTimeout(400);
                await page.screenshot({ path: path.join(OUT_DIR, `${testInfo.project.name}-${lang}-${colorMode}-${name}.png`) });
            };
            await settings.open('keypad');
            await keypad.press('KEY_KP6');
            await expect(page.getByTestId('tablet-keypad-lastkey')).toBeVisible();
            await shot('keypad');
            await page.getByTestId('tablet-keypad-row-zero-xy').scrollIntoViewIfNeeded();
            await shot('keypad-bottom');
            await page.getByTestId('tablet-keypad-learn-jog-yplus').click();
            await expect(page.getByTestId('tablet-keypad-key-jog-yplus')).toBeVisible();
            await page.getByTestId('tablet-keypad-row-jog-yplus').scrollIntoViewIfNeeded();
            await shot('keypad-learning');
            await page.getByTestId('tablet-keypad-cancel-jog-yplus').click();
        });
    }
}
