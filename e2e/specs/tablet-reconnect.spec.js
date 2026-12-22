// @ts-check
const fs = require('fs');
const { test: base, expect } = require('../support/tablet');
const { FILES_DIR } = require('../support/test');
const { RunScreen, writeLongProgram } = require('../support/tablet-run');
const { installSocketTap } = require('../support/socket-drop');

// PLAN 2.7c F8 on the tablet UI: after a dropped connection the screens hear the machine again without a reload.
const test = base.extend({
    cleanFiles: [async ({}, use) => { // eslint-disable-line no-empty-pattern
        fs.rmSync(FILES_DIR, { recursive: true, force: true });
        fs.mkdirSync(FILES_DIR, { recursive: true });
        await use();
    }, { auto: true }],
    tap: async ({ page }, use) => {
        await use(await installSocketTap(page));
    },
    // Same as the shared fixture, but the socket tap is installed before the page opens its connection
    connectedTablet: async ({ tablet, tap }, use) => { // eslint-disable-line no-unused-vars
        await tablet.goto();
        await tablet.connect();
        await tablet.ensureIdle();
        await use(tablet);
    }
});

test('an idle connection that drops resumes: motion started by another client shows up', async ({ connectedTablet: tablet, motionDriver, page, tap }) => {
    test.setTimeout(90000);
    await page.evaluate(() => { window.__e2eMarker = 'same-page'; });
    const before = tap.connections;

    await tap.drop();
    await expect.poll(() => tap.connections, { timeout: 30000 }).toBeGreaterThan(before);
    expect(await page.evaluate(() => window.__e2eMarker)).toBe('same-page');

    // The tablet did not send anything since the drop; it can only learn about this move from the server
    await expect(tablet.state('Idle')).toBeVisible();
    await motionDriver.moveRelativeX(10, 300); // about 2 s of motion
    await expect(tablet.state('Run')).toBeVisible({ timeout: 10000 });
    await expect(tablet.state('Idle')).toBeVisible({ timeout: 15000 });
});

test('a connection that drops during a job resumes: progress continues and the job finishes', async ({ connectedTablet: tablet, page, tap }) => {
    test.setTimeout(150000);
    const run = new RunScreen(tablet);
    await run.show();
    await run.unloadIfLoaded();
    await run.upload(writeLongProgram('long.nc', 30, 1800));
    await expect(run.fileName).toHaveText('long.nc');
    await run.start.click();
    await expect(tablet.state('Run')).toBeVisible();
    await expect.poll(() => run.readNumber(run.received)).toBeGreaterThan(0);

    const before = tap.connections;
    await tap.drop();
    await expect.poll(() => tap.connections, { timeout: 30000 }).toBeGreaterThan(before);

    // Still the same page, and the screen follows the running job again
    await expect(run.status).toHaveText(/^(Running|Finished)$/);
    await expect(run.status).toHaveText('Finished', { timeout: 90000 });
    await expect(run.percent).toHaveText('100%');
    await expect(tablet.state('Idle')).toBeVisible({ timeout: 30000 });
    await expect(page.getByTestId('tablet-run-file-name')).toHaveText('long.nc');
    await run.cleanUp();
});
