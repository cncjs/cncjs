// @ts-check
const { test, expect } = require('../support/test');

test('connect to the simulator as Grbl, reach Idle, disconnect', async ({ ws, page }) => {
    await ws.connect();
    await expect(ws.stateBadge('Idle')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Move X positive', exact: true })).toBeEnabled();

    await ws.disconnect();
    await expect(page.getByRole('button', { name: 'Move X positive', exact: true })).toBeDisabled();
});
