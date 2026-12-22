// @ts-check
const fs = require('fs');
const { test: base, expect } = require('../support/tablet');
const { FILES_DIR } = require('../support/test');
const { RunScreen, writeLongProgram } = require('../support/tablet-run');

// The enlarged preview of the Run screen: covers the screen area, the status bar and the shell's control bar stay usable,
// the same 3D canvas is reused (no remount, no re-parse).
const test = base.extend({
    cleanFiles: [async ({}, use) => { // eslint-disable-line no-empty-pattern
        fs.rmSync(FILES_DIR, { recursive: true, force: true });
        fs.mkdirSync(FILES_DIR, { recursive: true });
        await use();
    }, { auto: true }],
    run: async ({ connectedTablet }, use) => {
        const run = new RunScreen(connectedTablet);
        await run.show();
        await run.unloadIfLoaded();
        await use(run);
        await run.cleanUp();
    }
});

const rootOf = (page) => page.getByTestId('tablet-run-preview-root');

test('enlarge keeps the 3D canvas, leaves status and control bar visible, shrinks by button and Escape', async ({ run, page, tablet }) => {
    await run.upload();
    await expect(run.fileName).toHaveText('square.nc');
    const view = page.getByTestId('tablet-run-preview-3d');
    await expect(view).toHaveAttribute('data-ready', '1');
    const preview = page.getByTestId('tablet-run-preview');
    const segments = await preview.getAttribute('data-segments');
    await page.evaluate(() => { window.__canvas = document.querySelector('[data-testid="tablet-run-preview-3d"] canvas'); });
    const small = await view.boundingBox();

    const expand = page.getByTestId('tablet-run-preview-expand');
    expect((await expand.boundingBox()).height).toBeGreaterThanOrEqual(48);
    await expand.click();
    await expect(rootOf(page)).toHaveAttribute('data-expanded', '1');
    await expect(expand).toHaveAttribute('aria-pressed', 'true');

    const big = await view.boundingBox();
    const screen = await run.root.boundingBox();
    expect(big.width).toBeGreaterThan(screen.width - 80);
    expect(big.height).toBeGreaterThan(screen.height * 0.5);
    expect(big.width * big.height).toBeGreaterThan(small.width * small.height);
    // the canvas follows the box and is the very same element (no remount)
    await expect.poll(async () => Math.abs((await page.locator('[data-testid="tablet-run-preview-3d"] canvas').boundingBox()).width - big.width)).toBeLessThan(2);
    expect(await page.evaluate(() => window.__canvas === document.querySelector('[data-testid="tablet-run-preview-3d"] canvas'))).toBe(true);
    await expect(view).toHaveAttribute('data-ready', '1');
    expect(await preview.getAttribute('data-segments')).toBe(segments);

    // status bar and control bar stay visible and usable; the page does not scroll
    await expect(page.getByTestId('tablet-shell-status')).toBeVisible();
    await expect(page.getByTestId('tablet-shell-feedhold')).toBeVisible();
    await expect(page.getByTestId('tablet-run-expanded-info')).toBeVisible();
    await tablet.expectNoHorizontalOverflow();
    expect(await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight + 1)).toBe(true);

    // view controls still work in the big view
    await page.getByTestId('tablet-run-view-top').click();
    await page.getByTestId('tablet-run-preview-mode-2d').click();
    await expect(preview).toHaveAttribute('data-mode', '2d');
    await page.getByTestId('tablet-run-preview-mode-3d').click();
    await expect(page.getByTestId('tablet-run-preview-3d')).toHaveAttribute('data-ready', '1');

    // the simulation playback bar is reachable inside the big view
    await page.getByTestId('tablet-run-sim-start').click();
    const bar = page.getByTestId('tablet-run-sim');
    await expect(bar).toBeVisible();
    const barBox = await bar.boundingBox();
    const viewport = page.viewportSize();
    expect(barBox.y + barBox.height).toBeLessThanOrEqual(viewport.height);
    await page.getByTestId('tablet-run-sim-stop').click();

    await page.getByTestId('tablet-run-preview-expand').click();
    await expect(rootOf(page)).toHaveAttribute('data-expanded', '0');
    await expect(page.getByTestId('tablet-run-expanded-info')).toHaveCount(0);

    await page.getByTestId('tablet-run-preview-expand').click();
    await expect(rootOf(page)).toHaveAttribute('data-expanded', '1');
    await page.keyboard.press('Escape');
    await expect(rootOf(page)).toHaveAttribute('data-expanded', '0');
});

test('enlarged preview while a job runs: progress moves, Feed hold in the control bar works', async ({ run, page, tablet }) => {
    test.setTimeout(90000);
    await run.upload(writeLongProgram('long-full.nc', 24, 3600));
    await expect(run.fileName).toHaveText('long-full.nc');
    await run.start.click();
    await expect(run.status).toHaveText('Running');
    await page.getByTestId('tablet-run-preview-expand').click();
    await expect(rootOf(page)).toHaveAttribute('data-expanded', '1');
    await expect(page.getByTestId('tablet-run-expanded-percent')).toBeVisible();
    await expect.poll(async () => parseFloat((await page.getByTestId('tablet-run-expanded-percent').innerText()).replace(',', '.'))).toBeGreaterThan(0);
    await tablet.expectNoHorizontalOverflow();

    await page.getByTestId('tablet-shell-feedhold').click();
    await expect(tablet.state('Hold')).toBeVisible();
    await expect(page.getByTestId('tablet-shell-resume')).toBeVisible();
    await page.getByTestId('tablet-shell-resume').click();
    await expect(tablet.state('Run')).toBeVisible();
    await page.getByTestId('tablet-run-preview-expand').click();
    await expect(rootOf(page)).toHaveAttribute('data-expanded', '0');
});
