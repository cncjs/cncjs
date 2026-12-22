// @ts-check
const { test, expect } = require('@playwright/test');

// PWA installability: the manifest has what Chromium's install criteria require, every icon is served,
// the service worker registers and never serves anything but the offline fallback for navigations.

test('web manifest is valid and installable', async ({ page, request, baseURL }) => {
    await page.goto('/?lang=en');
    const href = await page.locator('link[rel="manifest"]').getAttribute('href');
    expect(href).toBeTruthy();
    const manifestUrl = new URL(/** @type {string} */ (href), page.url()).href;

    const res = await request.get(manifestUrl);
    expect(res.status()).toBe(200);
    const manifest = await res.json();

    expect(manifest.name).toBe('CNCjs');
    expect(manifest.short_name).toBeTruthy();
    expect(manifest.display).toBe('standalone');
    expect(manifest.orientation).toBe('any');
    expect(manifest.theme_color).toMatch(/^#[0-9a-f]{6}$/i);
    expect(manifest.background_color).toMatch(/^#[0-9a-f]{6}$/i);

    // the installed app opens the tablet UI and stays inside the app scope
    const start = new URL(manifest.start_url, manifestUrl);
    expect(start.searchParams.get('ui')).toBe('tablet');
    expect(start.href.startsWith(new URL(manifest.scope, manifestUrl).href)).toBe(true);
    expect(new URL(manifest.scope, manifestUrl).origin).toBe(new URL(baseURL || page.url()).origin);

    const purposes = manifest.icons.map((icon) => `${icon.sizes}:${icon.purpose || 'any'}`);
    expect(purposes).toEqual(expect.arrayContaining(['192x192:any', '512x512:any', '512x512:maskable']));
    for (const icon of manifest.icons) {
        const iconRes = await request.get(new URL(icon.src, manifestUrl).href);
        expect(iconRes.status(), icon.src).toBe(200);
        expect(iconRes.headers()['content-type'], icon.src).toContain('image/png');
    }

    // iOS home screen
    const touchIcon = await page.locator('link[rel="apple-touch-icon"]').getAttribute('href');
    expect((await request.get(new URL(/** @type {string} */ (touchIcon), page.url()).href)).status()).toBe(200);
    await expect(page.locator('meta[name="apple-mobile-web-app-capable"]')).toHaveAttribute('content', 'yes');
    await expect(page.locator('meta[name="apple-mobile-web-app-status-bar-style"]')).toHaveCount(1);
    await expect(page.locator('meta[name="apple-mobile-web-app-title"]')).toHaveAttribute('content', 'CNCjs');
});

test('the service worker registers and serves the offline page assets', async ({ page, request }) => {
    await page.goto('/?lang=en');
    const scope = await page.evaluate(async () => {
        const registration = await navigator.serviceWorker.ready;
        return registration.scope;
    });
    expect(scope).toBe(new URL('./', page.url()).href);

    // the worker installed its offline fallback into its own cache and never caches the app bundle
    const cached = await page.evaluate(async () => {
        const urls = [];
        for (const name of await caches.keys()) {
            const cache = await caches.open(name);
            for (const req of await cache.keys()) {
                urls.push(new URL(req.url).pathname);
            }
        }
        return urls.sort();
    });
    expect(cached).toEqual(expect.arrayContaining(['/offline.html']));
    expect(cached.filter((url) => /bundle|\.js$|\.css$/.test(url))).toEqual([]);

    expect((await request.get('/sw.js')).status()).toBe(200);
    expect((await request.get('/offline.html')).status()).toBe(200);
});
