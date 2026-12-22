// @ts-check
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test: base, expect } = require('../support/tablet');
const { FILES_DIR } = require('../support/test');
const { RunScreen, writeLongProgram } = require('../support/tablet-run');

// 3D view of the Run screen (tablet projects only; headless Chromium renders WebGL through SwiftShader).
const test = base.extend({
    cleanFiles: [async ({}, use) => { // eslint-disable-line no-empty-pattern
        fs.rmSync(FILES_DIR, { recursive: true, force: true });
        fs.mkdirSync(FILES_DIR, { recursive: true });
        await use();
    }, { auto: true }],
    consoleErrors: async ({ page }, use) => {
        const errors = [];
        page.on('console', (msg) => {
            if (msg.type() === 'error') {
                errors.push(msg.text());
            }
        });
        page.on('pageerror', (err) => errors.push(String(err)));
        await use(errors);
    },
    run: async ({ connectedTablet }, use) => {
        const run = new RunScreen(connectedTablet);
        await run.show();
        await run.unloadIfLoaded();
        await use(run);
        await run.cleanUp();
    }
});

const attr = (locator, name) => locator.getAttribute(name);

test('3D view is the default: canvas, segment count, view presets, 2D toggle that is remembered', async ({ run, page, consoleErrors }) => {
    const panel = page.getByTestId('tablet-run-preview');
    const view = page.getByTestId('tablet-run-preview-3d');
    await expect(panel).toHaveAttribute('data-mode', '3d');
    await expect(page.getByTestId('tablet-run-preview-empty')).toBeVisible();

    await run.upload();
    await expect(run.fileName).toHaveText('square.nc');
    await expect(view).toHaveAttribute('data-segments', /^[1-9]/);
    await expect(view).toHaveAttribute('data-ready', '1');
    await expect(view.locator('canvas')).toBeVisible();
    await expect.poll(async () => Number(await attr(view, 'data-frames'))).toBeGreaterThan(0);
    expect(await attr(panel, 'data-segments')).toBe(await attr(view, 'data-segments'));

    // presets: each key changes the camera, the active key follows
    await expect(view).toHaveAttribute('data-view', 'iso');
    const isoDist = Number(await attr(view, 'data-dist'));
    await page.getByTestId('tablet-run-view-top').click();
    await expect(view).toHaveAttribute('data-view', 'top');
    expect(Number(await attr(view, 'data-el'))).toBeGreaterThan(89);
    await page.getByTestId('tablet-run-view-front').click();
    await expect(view).toHaveAttribute('data-view', 'front');
    expect(Math.abs(Number(await attr(view, 'data-el')))).toBeLessThan(0.5);
    await page.getByTestId('tablet-run-view-right').click();
    await expect(view).toHaveAttribute('data-view', 'right');
    expect(Math.abs(Number(await attr(view, 'data-az')))).toBeLessThan(0.5);
    await page.getByTestId('tablet-run-view-iso').click();
    await expect(view).toHaveAttribute('data-view', 'iso');
    expect(Number(await attr(view, 'data-dist'))).toBeCloseTo(isoDist, 0);

    // keys are real touch targets
    for (const name of ['iso', 'top', 'front', 'right', 'fit']) {
        const box = await page.getByTestId(`tablet-run-view-${name}`).boundingBox();
        expect(box && box.height).toBeGreaterThanOrEqual(48);
        expect(box && box.width).toBeGreaterThanOrEqual(48);
    }

    // mouse drag orbits, wheel zooms, Fit goes back
    const box = await view.boundingBox();
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    const az0 = Number(await attr(view, 'data-az'));
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + 120, cy + 30, { steps: 6 });
    await page.mouse.up();
    await expect(view).toHaveAttribute('data-view', 'custom');
    expect(Number(await attr(view, 'data-az'))).not.toBeCloseTo(az0, 0);
    const dist0 = Number(await attr(view, 'data-dist'));
    await page.mouse.wheel(0, -300);
    await expect.poll(async () => Number(await attr(view, 'data-dist'))).toBeLessThan(dist0);
    const zoomed = Number(await attr(view, 'data-dist'));
    await page.getByTestId('tablet-run-view-fit').click();
    expect(Number(await attr(view, 'data-dist'))).toBeGreaterThan(zoomed);

    // the 3D view must not scroll or move the page
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    const touchAction = await view.evaluate((el) => getComputedStyle(el).touchAction);
    expect(touchAction).toBe('none');

    // 2D and back; the choice survives a reload
    await page.getByTestId('tablet-run-preview-mode-2d').click();
    await expect(panel).toHaveAttribute('data-mode', '2d');
    await expect(page.getByTestId('tablet-run-preview-2d')).toHaveAttribute('data-segments', /^[1-9]/);
    await expect(view).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId('tablet-run-preview')).toHaveAttribute('data-mode', '2d');
    await page.getByTestId('tablet-run-preview-mode-3d').click();
    await expect(page.getByTestId('tablet-run-preview')).toHaveAttribute('data-mode', '3d');
    await expect(page.getByTestId('tablet-run-preview-3d')).toHaveAttribute('data-ready', '1');

    expect(consoleErrors).toEqual([]);
});

/** A small G20 program: 2 x 1 inch. */
const writeInchProgram = (name) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tablet-run3d-inch-'));
    const file = path.join(dir, name);
    fs.writeFileSync(file, ['G20 G90', 'G0 X0 Y0', 'F20', 'G1 X2 Y0', 'G1 X2 Y1', 'G1 X0 Y1', 'G1 X0 Y0', 'M2', ''].join('\n'));
    return file;
};

const scaleOf = async (locator) => JSON.parse(await locator.getAttribute('data-scale-labels') || '{}');

test('scale numbers: cm for a metric file, inch for G20, in 3D and 2D, without console errors', async ({ run, page, consoleErrors }) => {
    const view = page.getByTestId('tablet-run-preview-3d');
    await run.upload();
    await expect(run.fileName).toHaveText('square.nc');
    await expect(view).toHaveAttribute('data-ready', '1');
    await expect.poll(async () => Number(await attr(view, 'data-frames'))).toBeGreaterThan(0);
    // square.nc is 20 mm: 0 to 2 cm in half centimetres, never more than ten numbers per axis
    await expect(view).toHaveAttribute('data-segments', /^[1-9]/);
    await expect.poll(async () => (await scaleOf(view)).x).toEqual(['0', '0.5', '1', '1.5', '2']);
    let scale = await scaleOf(view);
    expect(scale.unit).toBe('cm');
    expect(scale.x).toEqual(['0', '0.5', '1', '1.5', '2']);
    expect(scale.y).toEqual(['0', '0.5', '1', '1.5', '2']);
    for (const preset of ['top', 'front', 'right', 'iso']) {
        await page.getByTestId(`tablet-run-view-${preset}`).click();
        await expect(view).toHaveAttribute('data-view', preset);
    }

    await page.getByTestId('tablet-run-preview-mode-2d').click();
    const flat = page.getByTestId('tablet-run-preview-2d');
    await expect.poll(async () => (await scaleOf(flat)).unit).toBe('cm');
    scale = await scaleOf(flat);
    expect(scale.x.length).toBeGreaterThan(1);
    expect(scale.y.length).toBeGreaterThan(1);
    expect(scale.x).toContain('0');

    // a G20 program is labelled in inches (the file replaces the metric one)
    await run.unloadIfLoaded();
    await run.upload(writeInchProgram('inch.nc'));
    await expect(run.fileName).toHaveText('inch.nc');
    await expect.poll(async () => (await scaleOf(flat)).unit).toBe('in');
    await page.getByTestId('tablet-run-preview-mode-3d').click();
    await expect(view).toHaveAttribute('data-ready', '1');
    await expect.poll(async () => (await scaleOf(view)).unit).toBe('in');
    scale = await scaleOf(view);
    expect(scale.x).toEqual(['0', '0.5', '1', '1.5', '2', '2.5']);
    expect(scale.y).toEqual(['0', '0.5', '1', '1.5']);
    expect(consoleErrors).toEqual([]);
});

test('progress turns the finished moves green while a job runs', async ({ run, page, tablet, consoleErrors }) => {
    test.setTimeout(90000);
    await run.upload(writeLongProgram('long3d.nc', 24, 3600));
    await expect(run.fileName).toHaveText('long3d.nc');
    const view = page.getByTestId('tablet-run-preview-3d');
    await expect(view).toHaveAttribute('data-ready', '1');
    await expect(view).toHaveAttribute('data-progress', '0.000');
    await run.start.click();
    await expect(tablet.state('Run')).toBeVisible();
    await expect.poll(async () => Number(await attr(view, 'data-progress')), { timeout: 20000 }).toBeGreaterThan(0);
    expect(consoleErrors).toEqual([]);
});

test('lost WebGL context is restored without errors', async ({ run, page }) => {
    await run.upload();
    const view = page.getByTestId('tablet-run-preview-3d');
    await expect(view).toHaveAttribute('data-ready', '1');
    await expect.poll(async () => Number(await attr(view, 'data-frames'))).toBeGreaterThan(0);
    await view.locator('canvas').evaluate((canvas) => canvas.__run3d.loseContext());
    await expect(page.getByTestId('tablet-run-preview-lost')).toBeVisible();
    await expect(page.getByTestId('tablet-run-preview-lost')).toBeHidden();
    const frames = Number(await attr(view, 'data-frames'));
    await page.getByTestId('tablet-run-view-top').click();
    await expect.poll(async () => Number(await attr(view, 'data-frames'))).toBeGreaterThan(frames);
    await expect(page.getByTestId('tablet-run-preview')).toHaveAttribute('data-mode', '3d');
});

test('without WebGL the 2D preview stands in with a note', async ({ connectedTablet, page }) => {
    await page.addInitScript(() => {
        const original = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function getContext(kind, ...rest) {
            if (/webgl/.test(kind)) {
                return null;
            }
            return original.call(this, kind, ...rest);
        };
    });
    await page.reload();
    await expect(connectedTablet.root).toBeVisible();
    const run = new RunScreen(connectedTablet);
    await run.show();
    const panel = page.getByTestId('tablet-run-preview');
    await expect(panel).toHaveAttribute('data-mode', '2d');
    await expect(panel).toHaveAttribute('data-fallback', '1');
    await expect(page.getByTestId('tablet-run-preview-note')).toBeVisible();
    await expect(page.getByTestId('tablet-run-preview-mode-3d')).toHaveAttribute('aria-disabled', 'true');
    await expect(page.getByTestId('tablet-run-preview-3d')).toHaveCount(0);
});
