// @ts-check
const fs = require('fs');
const path = require('path');
const { test, expect } = require('../support/tablet');

// Camera tab of the tablet UI. No real camera: the stream is a fixture image served through page.route.
// Runs on both tablet projects (see playwright.config.js) and on the 8" tablet.

const FRAME = fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'camera-frame.png'));
const STREAM = 'http://camera.test/cam/stream.mjpg?action=stream';

/** @param {import('@playwright/test').Page} page */
const serveStream = async (page) => {
    await page.route('**/cam/stream.mjpg*', (route) => route.fulfill({ status: 200, contentType: 'image/png', body: FRAME }));
};

/** Pre-seeds the desktop UI's webcam widget config (the shared store lives in localStorage `cnc`). */
const seedDesktopWebcam = async (page, webcam) => {
    await page.addInitScript((widget) => {
        try {
            window.localStorage.setItem('cnc', JSON.stringify({ version: '0.0.0', state: { widgets: { webcam: widget } } }));
        } catch (e) { /* storage unavailable */ }
    }, webcam);
};

const openCamera = async (tablet) => {
    await tablet.goto();
    await tablet.tab('camera').click();
    await expect(tablet.screen('camera')).toBeVisible();
};

const useStreamOnThisTablet = async (page, url) => {
    await page.getByTestId('tablet-camera-settings').click();
    await expect(page.getByTestId('tablet-camera-settings-sheet')).toBeVisible();
    await page.getByTestId('tablet-camera-settings-origin-tablet').click();
    await page.getByTestId('tablet-camera-settings-type-stream').click();
    await page.getByTestId('tablet-camera-settings-url').fill(url);
    await page.getByTestId('tablet-camera-settings-save').click();
    await expect(page.getByTestId('tablet-camera-settings-sheet')).toBeHidden();
};

test('nothing configured: empty state with the settings entry, no overflow', async ({ tablet, page }) => {
    await openCamera(tablet);
    await expect(page.getByTestId('tablet-camera-empty')).toBeVisible();
    await expect(page.getByTestId('tablet-camera-toolbar')).toHaveCount(0);
    await tablet.expectNoHorizontalOverflow();
    await page.getByTestId('tablet-camera-settings').click();
    await expect(page.getByTestId('tablet-camera-settings-desktop')).toContainText('no camera set up');
    // "This tablet" without a URL cannot be saved
    await page.getByTestId('tablet-camera-settings-origin-tablet').click();
    await expect(page.getByTestId('tablet-camera-settings-save')).toHaveAttribute('aria-disabled', 'true');
    await page.getByTestId('tablet-camera-settings-cancel').click();
    await expect(page.getByTestId('tablet-camera-empty')).toBeVisible();
});

test('the desktop webcam config is used without any setup on the tablet', async ({ tablet, page }) => {
    await serveStream(page);
    await seedDesktopWebcam(page, { mediaSource: 'stream', url: STREAM, geometry: { rotation: 1, flipHorizontally: true }, crosshair: true });
    await openCamera(tablet);
    const camera = page.getByTestId('tablet-camera');
    await expect(camera).toHaveAttribute('data-status', 'live');
    await expect(page.getByTestId('tablet-camera-empty')).toHaveCount(0);
    // rotation 1 (90 degrees) and the horizontal flip come from the desktop geometry
    await expect(page.getByTestId('tablet-camera-media')).toHaveAttribute('style', /rotateY\(180deg\) rotate\(90deg\)/);
    await expect(page.getByTestId('tablet-camera-flip-h')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('tablet-camera-crosshair')).toBeVisible();
});

test('a stream URL chosen for this tablet fills the screen and survives a reload', async ({ tablet, page }) => {
    await serveStream(page);
    await openCamera(tablet);
    await useStreamOnThisTablet(page, STREAM);
    const camera = page.getByTestId('tablet-camera');
    await expect(camera).toHaveAttribute('data-status', 'live');

    const media = page.getByTestId('tablet-camera-media');
    const area = await camera.boundingBox();
    const box = await media.boundingBox();
    expect(area && box && box.width).toBeGreaterThan(area.width * 0.95);
    expect(area && box && box.height).toBeGreaterThan(area.height * 0.95);
    await tablet.expectNoHorizontalOverflow();

    await page.reload();
    await expect(tablet.root).toBeVisible();
    await tablet.tab('camera').click();
    await expect(page.getByTestId('tablet-camera')).toHaveAttribute('data-status', 'live');
});

test('rotate, flip, crosshair and zoom are per device and persist', async ({ tablet, page }) => {
    await serveStream(page);
    await openCamera(tablet);
    await useStreamOnThisTablet(page, STREAM);
    await expect(page.getByTestId('tablet-camera')).toHaveAttribute('data-status', 'live');
    const media = page.getByTestId('tablet-camera-media');

    await page.getByTestId('tablet-camera-rotate').click();
    await expect(media).toHaveAttribute('style', /rotate\(90deg\)/);
    // a quarter turn swaps the box sides, so the picture still contains in the area
    const area = await page.getByTestId('tablet-camera').boundingBox();
    const turned = await media.boundingBox();
    expect(area && turned && turned.width).toBeLessThanOrEqual(area.width + 1);
    expect(area && turned && turned.height).toBeLessThanOrEqual(area.height + 1);
    await page.getByTestId('tablet-camera-rotate').click();
    await expect(media).toHaveAttribute('style', /rotate\(180deg\)/);

    await page.getByTestId('tablet-camera-flip-v').click();
    await expect(media).toHaveAttribute('style', /rotateX\(180deg\)/);
    await page.getByTestId('tablet-camera-crosshair-toggle').click();
    await expect(page.getByTestId('tablet-camera-crosshair')).toBeVisible();

    await expect(page.getByTestId('tablet-camera-zoom')).toHaveText('1x');
    await page.getByTestId('tablet-camera-zoom-in').click();
    await expect(page.getByTestId('tablet-camera-zoom')).toHaveText('1.5x');
    await page.getByTestId('tablet-camera-zoom-out').click();
    await expect(page.getByTestId('tablet-camera-zoom')).toHaveText('1x');
    await expect(page.getByTestId('tablet-camera-zoom-out')).toHaveAttribute('aria-disabled', 'true');

    await page.reload();
    await tablet.tab('camera').click();
    await expect(page.getByTestId('tablet-camera-media')).toHaveAttribute('style', /rotateX\(180deg\).*rotate\(180deg\)/);
    await expect(page.getByTestId('tablet-camera-crosshair-toggle')).toHaveAttribute('aria-pressed', 'true');
});

test('a failing stream shows the error with Retry, which loads the picture once the camera is back', async ({ tablet, page }) => {
    let online = false;
    await page.route('**/cam/stream.mjpg*', (route) => (
        online ? route.fulfill({ status: 200, contentType: 'image/png', body: FRAME }) : route.abort()
    ));
    await openCamera(tablet);
    await useStreamOnThisTablet(page, STREAM);
    await expect(page.getByTestId('tablet-camera-error')).toBeVisible();
    await expect(page.getByTestId('tablet-camera-media')).not.toBeVisible();
    online = true;
    await page.getByTestId('tablet-camera-retry').click();
    await expect(page.getByTestId('tablet-camera')).toHaveAttribute('data-status', 'live');
    await expect(page.getByTestId('tablet-camera-error')).toHaveCount(0);
});

test('local camera without getUserMedia (plain http) explains why; settings offer only the stream URL', async ({ tablet, page }) => {
    await page.addInitScript(() => {
        Object.defineProperty(window.navigator, 'mediaDevices', { value: undefined, configurable: true });
        Object.defineProperty(window, 'isSecureContext', { value: false, configurable: true });
    });
    await seedDesktopWebcam(page, { disabled: false, mediaSource: 'local' });
    await openCamera(tablet);
    await expect(page.getByTestId('tablet-camera-insecure')).toContainText('plain http');
    await page.getByTestId('tablet-camera-settings').click();
    await page.getByTestId('tablet-camera-settings-origin-tablet').click();
    await expect(page.getByTestId('tablet-camera-settings-type')).toHaveCount(0);
    await expect(page.getByTestId('tablet-camera-settings-url')).toBeVisible();
});

test('full screen hides the shell chrome and offers a visible exit; stop stays reachable outside of it', async ({ connectedTablet: tablet, page }) => {
    await serveStream(page);
    await seedDesktopWebcam(page, { mediaSource: 'stream', url: STREAM });
    await page.reload();
    await tablet.tab('camera').click();
    const camera = page.getByTestId('tablet-camera');
    await expect(camera).toHaveAttribute('data-status', 'live');

    // normal mode: the control bar (Feed Hold) is on screen and not covered by the camera
    await expect(tablet.feedHoldButton).toBeVisible();
    const hold = await tablet.feedHoldButton.boundingBox();
    const area = await camera.boundingBox();
    const overlap = !!(hold && area)
        && hold.x < area.x + area.width && hold.x + hold.width > area.x
        && hold.y < area.y + area.height && hold.y + hold.height > area.y;
    expect(overlap, 'camera does not cover Feed Hold').toBe(false);

    await page.getByTestId('tablet-camera-fullscreen').click();
    await expect(camera).toHaveAttribute('data-fullscreen', 'true');
    await expect(page.getByTestId('tablet-camera-exit')).toBeVisible();
    await expect(page.getByTestId('tablet-camera-fullscreen')).toHaveCount(0);
    // rotate etc. keep working in full screen
    await page.getByTestId('tablet-camera-rotate').click();
    await expect(page.getByTestId('tablet-camera-media')).toHaveAttribute('style', /rotate\(90deg\)/);
    const full = await camera.boundingBox();
    const viewport = page.viewportSize();
    expect(full && viewport && full.width).toBeGreaterThanOrEqual(viewport.width - 1);
    expect(full && viewport && full.height).toBeGreaterThanOrEqual(viewport.height - 1);

    await page.getByTestId('tablet-camera-exit').click();
    await expect(camera).toHaveAttribute('data-fullscreen', 'false');
    await expect(tablet.feedHoldButton).toBeVisible();
});

test('without the Fullscreen API the overlay fallback covers the shell and exits the same way', async ({ tablet, page }) => {
    await page.addInitScript(() => {
        Element.prototype.requestFullscreen = undefined;
    });
    await serveStream(page);
    await seedDesktopWebcam(page, { mediaSource: 'stream', url: STREAM });
    await openCamera(tablet);
    const camera = page.getByTestId('tablet-camera');
    await expect(camera).toHaveAttribute('data-status', 'live');
    await page.getByTestId('tablet-camera-fullscreen').click();
    await expect(camera).toHaveAttribute('data-fullscreen', 'true');
    const box = await camera.boundingBox();
    const viewport = page.viewportSize();
    expect(box && viewport && box.width).toBeGreaterThanOrEqual(viewport.width - 1);
    expect(box && viewport && box.height).toBeGreaterThanOrEqual(viewport.height - 1);
    await expect(page.getByTestId('tablet-camera-exit')).toBeVisible();
    await page.getByTestId('tablet-camera-exit').click();
    await expect(camera).toHaveAttribute('data-fullscreen', 'false');
});

test('the controls are touch sized and the picture is not loaded while another tab is open', async ({ tablet, page }) => {
    await serveStream(page);
    await seedDesktopWebcam(page, { mediaSource: 'stream', url: STREAM });
    await openCamera(tablet);
    await expect(page.getByTestId('tablet-camera')).toHaveAttribute('data-status', 'live');
    for (const id of ['rotate', 'flip-h', 'flip-v', 'crosshair-toggle', 'zoom-in', 'refresh', 'fullscreen', 'settings-open']) {
        const box = await page.getByTestId(`tablet-camera-${id}`).boundingBox();
        expect(box && box.width, id).toBeGreaterThanOrEqual(47.5);
        expect(box && box.height, id).toBeGreaterThanOrEqual(47.5);
    }
    await tablet.tab('jog').click();
    await expect(page.getByTestId('tablet-camera-media')).toHaveCount(0);
    await tablet.tab('camera').click();
    await expect(page.getByTestId('tablet-camera')).toHaveAttribute('data-status', 'live');
    await expect(page.getByTestId('tablet-camera-media')).toBeVisible();
});
