// @ts-check
const path = require('path');
const { test, expect } = require('../support/test');

test('upload, run, feed hold, resume and stop a G-code job', async ({ connectedWs: ws, page }) => {
    await page.locator('input[type="file"]').first().setInputFiles(path.join(__dirname, '../fixtures/square.nc'));
    const run = page.getByRole('button', { name: 'Run', exact: true });
    const pause = page.getByRole('button', { name: 'Pause', exact: true });
    const stop = page.getByRole('button', { name: 'Stop', exact: true });
    // The unscoped text locator `ws.stateBadge('Run')` also matches the "Run" button (and "Hold"/"Idle" can
    // match other widgets), so it is satisfied immediately and never waits for the controller. Wait on the
    // machine state element of the visualizer toolbar instead.
    const machineState = page.getByTestId('controller-state');

    await expect(page.getByText('square.nc', { exact: true }).last()).toBeVisible(); // file loaded
    await expect(run).toBeEnabled();
    await run.click();
    await expect(machineState).toHaveText('Run');

    await pause.click();
    await expect(machineState).toHaveText('Hold');
    // The simulator keeps the machine in Hold until cycle start (it used to flip back to Run after ~600 ms)
    await page.waitForTimeout(1500);
    await expect(machineState).toHaveText('Hold');

    // The run button turns into "Resume" while paused.
    await page.getByRole('button', { name: 'Run', exact: true }).click();
    // Must really leave Hold before pausing again, otherwise the next "Hold" check passes on the stale state.
    await expect(machineState).toHaveText('Run');

    // Stop is only enabled while the workflow is paused, so pause again first.
    await pause.click();
    await expect(machineState).toHaveText('Hold');
    await expect(stop).toBeEnabled();
    await stop.click();
    // Stopping mid-motion soft-resets the controller; the simulator raises ALARM:3 like real Grbl.
    await expect(machineState).toHaveText(/^(Idle|Alarm)$/);
    if ((await machineState.textContent()) === 'Alarm') {
        await ws.header('Unlock').click();
    }
    await expect(machineState).toHaveText('Idle');
});
