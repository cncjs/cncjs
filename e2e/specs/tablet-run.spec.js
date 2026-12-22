// @ts-check
const fs = require('fs');
const path = require('path');
const { test: base, expect } = require('../support/tablet');
const { FILES_DIR } = require('../support/test');
const { RunScreen, writeLongProgram } = require('../support/tablet-run');

// Runs on the tablet viewports only. The tablet fixtures live in support/tablet; the server file folder is emptied per test below
// (support/test.js does that for the desktop specs).
const test = base.extend({
    cleanFiles: [async ({}, use) => { // eslint-disable-line no-empty-pattern
        fs.rmSync(FILES_DIR, { recursive: true, force: true });
        fs.mkdirSync(FILES_DIR, { recursive: true });
        await use();
    }, { auto: true }],
    run: async ({ connectedTablet }, use) => {
        const run = new RunScreen(connectedTablet);
        await run.show();
        await run.unloadIfLoaded(); // the server keeps the program between tests
        await use(run);
        await run.cleanUp();
    }
});

test('Run screen without a program: disabled controls, empty states, no overflow', async ({ run, tablet }) => {
    await expect(run.fileName).toHaveText('No program loaded');
    await expect(run.start).toHaveAttribute('aria-disabled', 'true');
    await expect(run.pause).toHaveAttribute('aria-disabled', 'true');
    await expect(run.resume).toHaveAttribute('aria-disabled', 'true');
    await expect(run.stop).toHaveAttribute('aria-disabled', 'true');
    await expect(run.unloadButton).toHaveAttribute('aria-disabled', 'true');
    await expect(run.page.getByTestId('tablet-run-hint')).toContainText('Open a G-code file');
    await tablet.expectNoHorizontalOverflow();
    const boxes = await Promise.all([run.start, run.pause, run.resume, run.stop, run.openButton].map((l) => l.boundingBox()));
    boxes.forEach((box) => expect(box && box.height).toBeGreaterThanOrEqual(56));
});

test('upload from the device, list in Open, load from the list, run with pause and resume to Idle', async ({ run, tablet, page }) => {
    test.setTimeout(90000); // the job really holds during Pause (simulator); about 8 s of motion, teardown is bounded

    await run.upload();
    await expect(run.fileName).toHaveText('square.nc');
    await expect(run.sheet).toBeHidden();
    await expect(run.start).not.toHaveAttribute('aria-disabled', 'true');
    await expect(page.getByTestId('tablet-run-file-meta')).toContainText('lines');
    await expect(page.getByTestId('tablet-run-preview')).toHaveAttribute('data-segments', /^[1-9]/);
    expect(fs.existsSync(path.join(require('../support/test').FILES_DIR, 'square.nc'))).toBe(true);

    // the uploaded file is in the server file list; loading it from there works the same
    await run.openSheet();
    await expect(run.rows.filter({ hasText: 'square.nc' })).toHaveCount(1);
    await page.getByTestId('tablet-run-file-filter').fill('nomatch');
    await expect(run.rows).toHaveCount(0);
    await page.getByTestId('tablet-run-file-filter').fill('SQUARE');
    await run.rows.filter({ hasText: 'square.nc' }).click();
    await expect(run.sheet).toBeHidden();
    await expect(run.fileName).toHaveText('square.nc');
    await expect(run.start).not.toHaveAttribute('aria-disabled', 'true');
    await expect(run.status).toHaveText('Ready');

    // a program longer than the planner buffer, so pause and the progress counters can be observed mid-run
    await run.upload(writeLongProgram('long.nc', 24, 3600));
    await expect(run.fileName).toHaveText('long.nc');
    await expect(run.start).not.toHaveAttribute('aria-disabled', 'true');

    await run.start.click();
    await expect(tablet.state('Run')).toBeVisible();
    await expect(run.start).toHaveAttribute('aria-disabled', 'true');
    await expect(run.pause).not.toHaveAttribute('aria-disabled', 'true');
    await expect(run.status).toHaveText('Running');
    await expect.poll(() => run.readNumber(run.received)).toBeGreaterThan(0);
    // Grbl acknowledges lines as it buffers them, so the counters run ahead of the motion: only check they moved.
    await expect(page.getByTestId('tablet-run-elapsed')).not.toHaveText('--:--');

    await run.pause.click();
    await expect(run.status).toHaveText('Paused');
    await expect(tablet.state('Hold')).toBeVisible();
    await page.waitForTimeout(1500); // the machine stays in Hold until resume
    await expect(tablet.state('Hold')).toBeVisible();
    await expect(page.getByTestId('tablet-run-line')).not.toHaveText(/^\s*$/);
    await expect(run.resume).not.toHaveAttribute('aria-disabled', 'true');
    await expect(run.pause).toHaveAttribute('aria-disabled', 'true');

    await run.resume.click();
    await expect(run.status).toHaveText('Running');

    await expect(run.status).toHaveText('Finished', { timeout: 40000 });
    await expect(run.percent).toHaveText('100%');
    await expect(tablet.state('Idle')).toBeVisible({ timeout: 30000 });
    await tablet.expectNoHorizontalOverflow();
});

test('Stop while running asks first, Stop while paused is one tap', async ({ run, tablet, page }) => {
    test.setTimeout(90000);
    await run.upload(writeLongProgram('long.nc', 60, 600));
    await expect(run.fileName).toHaveText('long.nc');
    await run.start.click();
    await expect(tablet.state('Run')).toBeVisible();

    await run.stop.click();
    await expect(page.getByTestId('tablet-run-confirm-stop')).toBeVisible();
    await page.getByTestId('tablet-run-confirm-stop-cancel').click();
    await expect(page.getByTestId('tablet-run-confirm-stop')).toBeHidden();
    await expect(tablet.state('Run')).toBeVisible(); // still running

    await run.pause.click();
    await expect(run.status).toHaveText('Paused');
    await expect(tablet.state('Hold')).toBeVisible();
    await run.stop.click(); // no dialog while paused
    await expect(page.getByTestId('tablet-run-confirm-stop')).toBeHidden();
    await expect(run.status).toHaveText('Ready'); // workflow stopped, program still loaded
    // Stopping a held job soft-resets the machine (ALARM:3 from the simulator, like real Grbl)
    await expect(tablet.state('Alarm').or(tablet.state('Idle'))).toBeVisible({ timeout: 5000 });
    await tablet.ensureIdle();
    await expect(run.start).not.toHaveAttribute('aria-disabled', 'true');
});

test('feed override +10 % shows 110 %, reset returns to 100 %', async ({ run }) => {
    const feed = run.override('feed');
    await feed.plus10.click();
    await expect(feed.value).toHaveText('110%');
    await feed.reset.click();
    await expect(feed.value).toHaveText('100%');
    await expect(run.override('spindle').plus10).not.toHaveAttribute('aria-disabled', 'true');
});

test('uploading the same file twice asks: Keep both saves a numbered copy', async ({ run, page }) => {
    await run.upload();
    await expect(run.fileName).toHaveText('square.nc');

    await run.upload();
    await expect(run.duplicate).toBeVisible();
    await expect(page.getByTestId('tablet-run-duplicate-message')).toContainText('square.nc');
    await page.getByTestId('tablet-run-duplicate-rename').click();
    await expect(run.duplicate).toBeHidden();
    await expect(run.fileName).not.toHaveText('square.nc');
    await expect(run.fileName).toContainText('square');

    await run.openSheet();
    await expect(run.rows).toHaveCount(2);

    // a third upload: Cancel keeps both files and loads nothing new
    await page.keyboard.press('Escape');
    await run.upload();
    await page.getByTestId('tablet-run-duplicate-cancel').click();
    await expect(run.duplicate).toBeHidden();
    await run.openSheet();
    await expect(run.rows).toHaveCount(2);
});

test('Overwrite replaces the stored file', async ({ run, page }) => {
    await run.upload();
    await expect(run.fileName).toHaveText('square.nc');
    const short = path.join(__dirname, '../fixtures/short.nc');
    // same name, different content: copy short.nc over a temp file called square.nc
    const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'tablet-run-'));
    const clash = path.join(dir, 'square.nc');
    fs.copyFileSync(short, clash);
    try {
        await run.upload(clash);
        await page.getByTestId('tablet-run-duplicate-overwrite').click();
        await expect(run.duplicate).toBeHidden();
        await expect(run.fileName).toHaveText('square.nc');
        expect(fs.readFileSync(path.join(FILES_DIR, 'square.nc'), 'utf8')).toBe(fs.readFileSync(short, 'utf8'));
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('Unload asks first and clears the program', async ({ run, page }) => {
    await run.upload();
    await expect(run.fileName).toHaveText('square.nc');
    await run.unloadButton.click();
    await page.getByTestId('tablet-run-confirm-unload-cancel').click();
    await expect(run.fileName).toHaveText('square.nc');
    await run.unloadButton.click();
    await page.getByTestId('tablet-run-confirm-unload-confirm').click();
    await expect(run.fileName).toHaveText('No program loaded');
    await expect(run.start).toHaveAttribute('aria-disabled', 'true');
});
