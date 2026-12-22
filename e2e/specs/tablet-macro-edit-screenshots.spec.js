// @ts-check
const fs = require('fs');
const path = require('path');
const { test, expect } = require('../support/tablet-macros');

// Review screenshots of the macro editor (de + en, dark + light; the keyboard case with a short viewport).
// On demand: `E2E_SCREENSHOTS=1 MACRO_EDIT_SHOTS_DIR=/some/dir yarn e2e e2e/specs/tablet-macro-edit-screenshots.spec.js`.
const OUT_DIR = process.env.MACRO_EDIT_SHOTS_DIR || path.join(require('os').tmpdir(), 'macro-edit-shots');

test.skip(!process.env.E2E_SCREENSHOTS, 'screenshots are produced on demand');

for (const lang of ['de', 'en']) {
    for (const colorMode of ['dark', 'light']) {
        test(`macro edit screenshots ${lang} ${colorMode}`, async ({ connectedTablet: tablet, macroApi, page }, testInfo) => {
            fs.mkdirSync(OUT_DIR, { recursive: true });
            await macroApi.create('Park', '(park the spindle)\nG53 G0 Z0\nG53 G0 X0 Y0');
            await macroApi.create('Spindle on', 'M3 S12000');
            await page.goto(`/?lang=${lang}#/tablet`);
            await expect(tablet.root).toBeVisible();
            await page.evaluate((mode) => window.localStorage.setItem('cncjs.tablet.colorMode', mode), colorMode);
            await page.reload();
            await expect(tablet.connectionButton).toHaveAttribute('data-connected', 'true');
            const shot = async (name) => {
                await page.waitForTimeout(400);
                await page.screenshot({ path: path.join(OUT_DIR, `${testInfo.project.name}-${lang}-${colorMode}-${name}.png`) });
            };
            await tablet.tab('macros').click();
            await expect(page.getByTestId('tablet-macros-tile')).toHaveCount(2);
            await shot('grid');
            await page.getByTestId('tablet-macros-tile').first().click();
            await shot('sheet');
            await page.getByTestId('tablet-macros-edit').click();
            await shot('edit');
            await page.getByTestId('tablet-macro-edit-variables').click();
            await shot('variables');
            await page.getByTestId('tablet-macro-var').nth(2).click();
            await page.getByTestId('tablet-macro-edit-delete').click();
            await shot('delete');
            await page.getByTestId('tablet-macro-delete-confirm-cancel').click();
            await page.getByTestId('tablet-macro-edit-name').fill('');
            await shot('invalid');
            const size = page.viewportSize();
            await page.setViewportSize({ width: size ? size.width : 962, height: 330 });
            await page.getByTestId('tablet-macro-edit-name').fill('Park');
            await shot('keyboard');
        });
    }
}
