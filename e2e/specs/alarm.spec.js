// @ts-check
const { test, expect } = require('../support/test');

test('reset during motion raises an alarm, unlock returns to Idle', async ({ connectedWs: ws }) => {
    await ws.sendConsole('G1 X100 F60'); // slow move (1 mm/s) so we can interrupt it
    await expect(ws.stateBadge('Run')).toBeVisible();

    await ws.header('Reset').click();
    await expect(ws.stateBadge('Alarm')).toBeVisible();

    await ws.header('Unlock').click();
    await expect(ws.stateBadge('Idle')).toBeVisible();
});
