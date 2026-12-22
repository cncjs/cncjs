// @ts-check
const { test, expect } = require('../support/test');

test('workspace loads with the main widgets', async ({ ws, page }) => {
    await expect(page).toHaveTitle(/CNCjs/);
    for (const name of ['Cycle Start', 'Feedhold', 'Homing', 'Sleep', 'Unlock', 'Reset']) {
        await expect(ws.header(name)).toBeVisible();
    }
    await expect(ws.openButton).toBeVisible();
    await expect(page.getByRole('button', { name: 'Upload G-code' })).toBeVisible();
    await expect(ws.dro('X')).toHaveText('0.000');
    // Not connected yet: jogging is disabled
    await expect(page.getByRole('button', { name: 'Move X positive', exact: true })).toBeDisabled();
});
