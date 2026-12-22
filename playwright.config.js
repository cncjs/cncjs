// @ts-check
const { defineConfig, devices } = require('@playwright/test');

const PORT = Number(process.env.CNCJS_E2E_PORT || 8100);
const BASE_URL = `http://127.0.0.1:${PORT}`;

// Chrome on an Android tablet: desktop-class layout viewport (not isMobile) with touch and a 2x display.
const ANDROID_TABLET = {
    ...devices['Desktop Chrome'],
    userAgent: 'Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    hasTouch: true,
    isMobile: false,
    deviceScaleFactor: 2
};
// The Galaxy Tab Active2: Android 9 with Chrome 101, 1.33 device pixels per CSS pixel.
const ANDROID_8IN = {
    ...ANDROID_TABLET,
    userAgent: 'Mozilla/5.0 (Linux; Android 9; SM-T395) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/101.0.4951.61 Safari/537.36',
    deviceScaleFactor: 1.33
};
const TABLET_SPECS = /[\\/](layout|tablet-[^\\/]*)\.spec\.js$/;
// Like tablet-small: layout, shell, settings, run-sim, machine actions, the Wave 20 sheets, plus the fit spec of the size tiers.
const TABLET_SPECS_8IN = /[\\/](layout|tablet-fit(-screenshots)?|tablet-shell|tablet-settings(-edit(-screenshots)?)?|tablet-macro-edit(-screenshots)?|tablet-run-sim|tablet-run-preview-full(-screenshots)?|tablet-run-files(-screenshots)?|tablet-machine-actions(-screenshots)?|tablet-spindle(-screenshots)?|tablet-wcs(-screenshots)?|tablet-jogsafety|tablet-probe(-screenshots)?|tablet-camera(-screenshots)?)\.spec\.js$/;

// Smoke specs run on the desktop viewport only; the tablet viewports run the layout spec and the tablet-*.spec.js specs.
module.exports = defineConfig({
    testDir: './e2e/specs',
    outputDir: './e2e/artifacts',
    // The simulator and CNC controller are a single shared machine: strictly serial.
    fullyParallel: false,
    workers: 1,
    retries: 0,
    timeout: 45000,
    expect: { timeout: 10000 },
    reporter: [['list'], ['html', { outputFolder: './e2e/report', open: 'never' }]],
    use: {
        baseURL: BASE_URL,
        locale: 'en-US',
        trace: 'retain-on-failure',
        screenshot: 'only-on-failure',
        video: 'off'
    },
    webServer: {
        command: 'node scripts/e2e/stack.js',
        url: BASE_URL,
        timeout: 120000,
        reuseExistingServer: false,
        gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 }
    },
    projects: [
        {
            name: 'desktop',
            use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
            testIgnore: /[\\/](layout|tablet-[^\\/]*)\.spec\.js$/
        },
        {
            name: 'tablet-landscape',
            use: { ...ANDROID_TABLET, viewport: { width: 1280, height: 800 } },
            testMatch: TABLET_SPECS
        },
        {
            name: 'tablet-portrait',
            use: { ...ANDROID_TABLET, viewport: { width: 800, height: 1280 } },
            testMatch: TABLET_SPECS
        },
        {
            // Robustness check: 7-8" class landscape tablet.
            name: 'tablet-small',
            use: { ...ANDROID_TABLET, viewport: { width: 1024, height: 600 } },
            testMatch: /[\\/](layout|tablet-fit(-screenshots)?|tablet-shell|tablet-settings(-edit)?|tablet-run-sim|tablet-machine-actions(-screenshots)?|tablet-spindle(-screenshots)?)\.spec\.js$/
        },
        {
            // The real 8" tablet (Galaxy Tab Active2, Android 9, Chrome 101): CSS viewport 962 x 578 at devicePixelRatio 1.33, landscape.
            name: 'tablet-8in',
            use: { ...ANDROID_8IN, viewport: { width: 962, height: 578 } },
            testMatch: TABLET_SPECS_8IN
        },
        {
            // The same tablet in portrait (about 600 x 938): no horizontal overflow, everything reachable. Only the fit spec: the desktop UI
            // (layout.spec, the shell's desktop-UI switch) is not made for 600 px.
            name: 'tablet-8in-portrait',
            use: { ...ANDROID_8IN, viewport: { width: 600, height: 938 } },
            testMatch: /[\\/]tablet-fit(-screenshots)?\.spec\.js$/
        }
    ]
});
