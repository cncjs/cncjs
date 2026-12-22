// @ts-check
const fs = require('fs');
const path = require('path');
const { FILES_DIR } = require('../support/test');
const { test, expect } = require('../support/tablet-macros');

// Runs on both tablet projects (see playwright.config.js).

const SERIAL_PATH = process.env.CNCJS_E2E_SERIAL || '/tmp/ttyGRBL-e2e';
const SCREENSHOTS = !!process.env.E2E_SCREENSHOTS;
const OUT_DIR = path.join(__dirname, '..', 'artifacts', 'cockpit-macros');

const openMacros = async (tablet) => {
    await tablet.tab('macros').click();
    await expect(tablet.screen('macros')).toBeVisible();
};

const tile = (page, name) => page.getByTestId('tablet-macros-tile').and(page.locator(`[data-macro-name="${name}"]`));

test('empty state offers New Macro and no horizontal overflow', async ({ connectedTablet: tablet, macroApi, page }) => {
    expect(await macroApi.list()).toHaveLength(0);
    await openMacros(tablet);
    await expect(page.getByTestId('tablet-macros-empty')).toBeVisible();
    await expect(page.getByTestId('tablet-macros-new-empty')).toBeVisible();
    await tablet.expectNoHorizontalOverflow();
});

test('tiles show name and first line, columns follow the orientation, new macros appear live', async ({ connectedTablet: tablet, macroApi, page }, testInfo) => {
    await macroApi.create('Nudge X', 'G91 G0 X1\nG90');
    await openMacros(tablet);
    await expect(tile(page, 'Nudge X')).toBeVisible();
    await expect(tile(page, 'Nudge X')).toContainText('G91 G0 X1');
    await expect(tile(page, 'Nudge X')).not.toContainText('G90');
    const box = await tile(page, 'Nudge X').boundingBox();
    expect(box && box.height).toBeGreaterThanOrEqual(96);

    // config:change refreshes the list without a reload
    await macroApi.create('Park', 'G53 G0 Z0');
    await expect(tile(page, 'Park')).toBeVisible();

    const landscape = testInfo.project.name === 'tablet-landscape';
    await expect(page.getByTestId('tablet-macros-grid')).toHaveAttribute('data-columns', landscape ? '4' : '2');
    await tablet.expectNoHorizontalOverflow();
});

test('Run with confirm moves the machine by 1 mm; a macro without motion runs without asking', async ({ connectedTablet: tablet, macroApi, motionDriver, page }) => {
    await macroApi.create('Nudge X', 'G91 G0 X1\nG90');
    await macroApi.create('Spindle', 'M3 S1000\nM5');
    await motionDriver.ws.resetWorkZero();
    await openMacros(tablet);

    await tile(page, 'Nudge X').click();
    await expect(page.getByTestId('tablet-macros-sheet')).toBeVisible();
    await expect(page.getByTestId('tablet-macros-content')).toContainText('G91 G0 X1');
    await page.getByTestId('tablet-macros-run').click();
    // motion words: the confirmation comes first and nothing moved yet
    await expect(page.getByTestId('tablet-macros-confirm')).toBeVisible();
    expect(await motionDriver.ws.position('X')).toBe(0);
    await page.getByTestId('tablet-macros-confirm-cancel').click();
    await expect(page.getByTestId('tablet-macros-confirm')).toBeHidden();
    expect(await motionDriver.ws.position('X')).toBe(0);

    await page.getByTestId('tablet-macros-run').click();
    await page.getByTestId('tablet-macros-confirm-confirm').click();
    await expect(page.getByTestId('tablet-toast').filter({ hasText: 'started' })).toBeVisible();
    await expect(motionDriver.ws.dro('X', 'work')).toHaveText('1.000');
    await expect(tablet.state('Idle')).toBeVisible();

    await tile(page, 'Spindle').click();
    await page.getByTestId('tablet-macros-run').click();
    await expect(page.getByTestId('tablet-macros-confirm')).toHaveCount(0);
    await expect(page.getByTestId('tablet-toast').filter({ hasText: '"Spindle" started' })).toBeVisible();
    await expect(tablet.state('Idle')).toBeVisible();
    await motionDriver.ws.resetWorkZero();
});

test('Load as program loads the macro without starting it or leaving the screen', async ({ connectedTablet: tablet, macroApi, page }) => {
    await macroApi.create('Nudge X', 'G91 G0 X1\nG90');
    await openMacros(tablet);
    await tile(page, 'Nudge X').click();
    await page.getByTestId('tablet-macros-load').click();
    await expect(page.getByTestId('tablet-toast').filter({ hasText: 'loaded as program' })).toBeVisible();
    await expect(tablet.screen('macros')).toBeVisible();
    await expect(tablet.state('Idle')).toBeVisible();
});

test('Run is disabled while a program runs', async ({ connectedTablet: tablet, macroApi, motionDriver, page }) => {
    await macroApi.create('Nudge X', 'G91 G0 X1\nG90');
    await openMacros(tablet);
    await tile(page, 'Nudge X').click();
    await expect(page.getByTestId('tablet-macros-run')).not.toHaveAttribute('aria-disabled', 'true');
    await page.getByTestId('tablet-macros-sheet').getByTestId('tablet-sheet-close').click();

    // an earlier upload of the same fixture would raise the duplicate dialog
    fs.rmSync(FILES_DIR, { recursive: true, force: true });
    fs.mkdirSync(FILES_DIR, { recursive: true });
    const dp = motionDriver.ws.page;
    await dp.locator('input[type="file"]').first().setInputFiles(path.join(__dirname, '../fixtures/short.nc'));
    await expect(dp.getByText('short.nc', { exact: true }).last()).toBeVisible();
    await dp.getByRole('button', { name: 'Run', exact: true }).click();
    await expect(tablet.state('Run')).toBeVisible();

    await tile(page, 'Nudge X').click();
    await expect(page.getByTestId('tablet-macros-run')).toHaveAttribute('aria-disabled', 'true');
    await expect(page.getByTestId('tablet-macros-blocked')).toContainText('program is running');
    await page.getByTestId('tablet-macros-sheet').getByTestId('tablet-sheet-close').click();

    await expect(tablet.state('Idle')).toBeVisible({ timeout: 20000 });
    await tile(page, 'Nudge X').click();
    await expect(page.getByTestId('tablet-macros-run')).not.toHaveAttribute('aria-disabled', 'true');
});

test('a macro deleted meanwhile is rejected with the server message', async ({ connectedTablet: tablet, macroApi, page }) => {
    const macro = await macroApi.create('Spindle', 'M3 S1000\nM5');
    await openMacros(tablet);
    await tile(page, 'Spindle').click();
    await expect(page.getByTestId('tablet-macros-sheet')).toBeVisible();
    await macroApi.remove(macro.id);
    await expect(page.getByTestId('tablet-macros-missing')).toBeVisible();
    await page.getByTestId('tablet-macros-run').click();
    await expect(page.getByTestId('tablet-toast').filter({ hasText: 'Cannot find the macro' })).toBeVisible();
});

// Review screenshots, on demand: E2E_SCREENSHOTS=1 yarn e2e e2e/specs/tablet-macros.spec.js
// Output: e2e/artifacts/cockpit-macros/<project>-<light|dark>-<shot>.png (Playwright wipes artifacts per run: produce last).
test.describe('screenshots', () => {
    test.skip(!SCREENSHOTS, 'screenshots are produced on demand');
    for (const colorMode of ['light', 'dark']) {
        test(`macros ${colorMode}`, async ({ tablet, macroApi, page }, testInfo) => {
            const shot = async (name) => {
                await page.waitForTimeout(500);
                await page.screenshot({ path: path.join(OUT_DIR, `${testInfo.project.name}-${colorMode}-${name}.png`) });
            };
            await tablet.goto({ colorMode });
            await tablet.connect();
            await tablet.ensureIdle();
            await openMacros(tablet);
            await expect(page.getByTestId('tablet-macros-empty')).toBeVisible();
            await shot('empty');

            await macroApi.create('Nudge X +1', 'G91 G0 X1\nG90');
            await macroApi.create('Park', '(park the spindle)\nG53 G0 Z0\nG53 G0 X0 Y0');
            await macroApi.create('Set zero', 'G10 L20 P1 X0 Y0 Z0');
            await macroApi.create('Spindle on', 'M3 S12000');
            await macroApi.create('Spindle off', 'M5');
            await macroApi.create('Probe Z', 'G38.2 Z-20 F50\nG10 L20 P1 Z1.5\nG0 Z5');
            await expect(page.getByTestId('tablet-macros-tile')).toHaveCount(6);
            await shot('grid');

            await tile(page, 'Probe Z').click();
            await expect(page.getByTestId('tablet-macros-sheet')).toBeVisible();
            await shot('sheet');
            await page.getByTestId('tablet-macros-run').click();
            await expect(page.getByTestId('tablet-macros-confirm')).toBeVisible();
            await shot('confirm');
            await page.getByTestId('tablet-macros-confirm-cancel').click();
        });
    }

    test('macros German grid', async ({ tablet, macroApi, page }, testInfo) => {
        await macroApi.create('Nudge X +1', 'G91 G0 X1\nG90');
        await macroApi.create('Park', '(park the spindle)\nG53 G0 Z0\nG53 G0 X0 Y0');
        await macroApi.create('Set zero', 'G10 L20 P1 X0 Y0 Z0');
        await macroApi.create('Spindle on', 'M3 S12000');
        await macroApi.create('Spindle off', 'M5');
        await macroApi.create('Probe Z', 'G38.2 Z-20 F50\nG10 L20 P1 Z1.5\nG0 Z5');
        await page.addInitScript(() => {
            try {
                window.localStorage.setItem('cncjs.tablet.colorMode', 'dark');
            } catch (e) { /* storage unavailable */ }
        });
        await page.goto('/?lang=de&ui=tablet');
        await expect(tablet.root).toBeVisible();
        // the connect helper matches English labels: use the test ids
        await tablet.openConnectSheet();
        await tablet.connectSheet.getByTestId('tablet-connect-port').and(page.locator(`[data-port="${SERIAL_PATH}"]`)).click();
        await tablet.connectSheet.getByTestId('tablet-connect-open').click();
        await expect(tablet.connectSheet).toBeHidden();
        if (await tablet.unlockButton.isVisible()) {
            await tablet.unlockButton.click();
        }
        await openMacros(tablet);
        await expect(page.getByTestId('tablet-macros-tile')).toHaveCount(6);
        await page.waitForTimeout(500);
        await page.screenshot({ path: path.join(OUT_DIR, `${testInfo.project.name}-de-grid.png`) });
    });
});
