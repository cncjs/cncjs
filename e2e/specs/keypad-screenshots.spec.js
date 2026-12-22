// @ts-check
const fs = require('fs');
const path = require('path');
const { test: base, expect } = require('@playwright/test');
const { KeypadApi } = require('../support/tablet-keypad');

// Review screenshot of the desktop Settings > Keypad section.
// On demand: `E2E_SCREENSHOTS=1 KEYPAD_SHOTS_DIR=/some/dir yarn e2e e2e/specs/keypad-screenshots.spec.js`.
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

test('desktop keypad settings screenshot', async ({ page, keypad }) => { // eslint-disable-line no-unused-vars
    fs.mkdirSync(OUT_DIR, { recursive: true });
    await page.goto('/?lang=de');
    await page.goto('/#/settings/keypad');
    await expect(page.getByText('Funk-Tastenfeld')).toBeVisible();
    await expect(page.getByText('Verbunden: Fake Keypad')).toBeVisible();
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(OUT_DIR, 'desktop-de-keypad.png'), fullPage: true });
});
