// @ts-check
const fs = require('fs');
const path = require('path');
const { test, expect } = require('../support/tablet');

// Review screenshots of the Camera tab (empty, live with crosshair, settings, error, full screen; de + en, dark).
// On demand: `E2E_SCREENSHOTS=1 yarn e2e e2e/specs/tablet-camera-screenshots.spec.js`.
// Output: e2e/artifacts/camera/<project>-<lang>-<shot>.png
const OUT_DIR = path.join(__dirname, '..', 'artifacts', 'camera');
const FRAME = fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'camera-frame.png'));
const STREAM = 'http://camera.test/cam/stream.mjpg?action=stream';

test.skip(!process.env.E2E_SCREENSHOTS, 'screenshots are produced on demand');

for (const lang of ['en', 'de']) {
    test(`camera screenshots ${lang}`, async ({ tablet, page }, testInfo) => {
        fs.mkdirSync(OUT_DIR, { recursive: true });
        let online = false;
        await page.route('**/cam/stream.mjpg*', (route) => (
            online ? route.fulfill({ status: 200, contentType: 'image/png', body: FRAME }) : route.abort()
        ));
        const shot = async (name) => {
            await page.waitForTimeout(300);
            await page.screenshot({ path: path.join(OUT_DIR, `${testInfo.project.name}-${lang}-${name}.png`) });
        };
        await tablet.goto({ colorMode: 'dark', lang });
        await tablet.tab('camera').click();
        await expect(page.getByTestId('tablet-camera-empty')).toBeVisible();
        await shot('empty');

        await page.getByTestId('tablet-camera-settings').click();
        await page.getByTestId('tablet-camera-settings-origin-tablet').click();
        await page.getByTestId('tablet-camera-settings-url').fill(STREAM);
        await shot('settings');
        await page.getByTestId('tablet-camera-settings-save').click();
        await expect(page.getByTestId('tablet-camera-error')).toBeVisible();
        await shot('error');

        online = true;
        await page.getByTestId('tablet-camera-retry').click();
        await expect(page.getByTestId('tablet-camera')).toHaveAttribute('data-status', 'live');
        await page.getByTestId('tablet-camera-crosshair-toggle').click();
        await shot('live');

        await page.getByTestId('tablet-camera-rotate').click();
        await page.getByTestId('tablet-camera-zoom-in').click();
        await shot('rotated-zoom');

        await page.getByTestId('tablet-camera-fullscreen').click();
        await expect(page.getByTestId('tablet-camera')).toHaveAttribute('data-fullscreen', 'true');
        await shot('fullscreen');
    });
}
