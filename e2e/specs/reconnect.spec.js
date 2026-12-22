// @ts-check
const base = require('@playwright/test');
const { expect } = base;
const { Workspace } = require('../support/app');
const { FILES_DIR } = require('../support/test');
const { installSocketTap } = require('../support/socket-drop');
const { writeLongProgram } = require('../support/tablet-run');
const fs = require('fs');

// PLAN 2.7c F8: a dropped socket used to leave the UI deaf until a reload. The client now re-attaches to the open
// port (`session:resume`) and the server replays the state.
const test = base.test.extend({
    cleanFiles: [async ({}, use) => { // eslint-disable-line no-empty-pattern
        fs.rmSync(FILES_DIR, { recursive: true, force: true });
        fs.mkdirSync(FILES_DIR, { recursive: true });
        await use();
    }, { auto: true }],
    tap: async ({ page }, use) => {
        await use(await installSocketTap(page));
    },
    ws: async ({ page, tap }, use) => { // eslint-disable-line no-unused-vars
        const ws = new Workspace(page);
        await ws.goto();
        await ws.connect();
        await ws.ensureIdle();
        await ws.resetWorkZero();
        await use(ws);
        await page.keyboard.press('Escape');
    }
});

test('an idle connection that drops resumes live updates without a reload', async ({ ws, page, tap }) => {
    test.setTimeout(90000);
    const before = tap.connections;
    await page.evaluate(() => { window.__e2eMarker = 'same-page'; });

    await tap.drop();
    await expect.poll(() => tap.connections, { timeout: 30000 }).toBeGreaterThan(before);

    // The page was not reloaded and still shows the open port
    expect(await page.evaluate(() => window.__e2eMarker)).toBe('same-page');
    await expect(ws.closeButton).toBeVisible();
    await expect(ws.stateBadge('Idle')).toBeVisible();

    // The server tells the new socket what happens on the machine: the DRO follows a move
    await ws.sendConsole('G90');
    await ws.sendConsole('G0 X7');
    await expect(ws.dro('X')).toHaveText('7.000');
    await ws.sendConsole('G0 X0');
    await expect(ws.dro('X')).toHaveText('0.000');
});

test('a connection that drops during a job resumes, and the job keeps running to the end', async ({ ws, page, tap }) => {
    test.setTimeout(150000);
    await page.locator('input[type="file"]').first().setInputFiles(writeLongProgram('reconnect-long.nc', 30, 1800));
    const run = page.getByRole('button', { name: 'Run', exact: true });
    const machineState = page.getByTestId('controller-state');
    await expect(page.getByText('reconnect-long.nc', { exact: true }).last()).toBeVisible();
    await expect(run).toBeEnabled();
    await run.click();
    await expect(machineState).toHaveText('Run');

    const before = tap.connections;
    await tap.drop();
    await expect.poll(() => tap.connections, { timeout: 30000 }).toBeGreaterThan(before);

    // Live again: the program is still being sent (or already done), and the DRO moves with it
    await expect(machineState).toHaveText(/^(Run|Idle)$/);
    // The job ends by itself: the page hears the controller go back to Idle and the workflow finish
    await expect(machineState).toHaveText('Idle', { timeout: 90000 });
    await expect(page.getByRole('button', { name: 'Run', exact: true })).toBeEnabled();
    await expect(ws.dro('X')).toHaveText('0.000');
});
