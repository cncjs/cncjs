// @ts-check
const { test, expect } = require('../support/test');

// PLAN 2.4/2.5: a Grbl port advertises `machine:state`, so the client store is fed by the server.
test('the machine-state inspector shows the server as source for a Grbl port', async ({ ws, page }) => {
    await page.goto('/?lang=en#/workspace?debug=machine');
    await expect(ws.header('Reset')).toBeVisible();
    const source = page.getByTestId('machine-state-source');
    await expect(source).toHaveAttribute('data-source', 'local'); // nothing open yet

    await ws.connect();
    await expect(source).toHaveAttribute('data-source', 'server');
    await expect(ws.stateBadge('Idle')).toBeVisible();

    // The snapshots keep arriving: seq grows past the open snapshot and the JSON mirrors the open port
    await expect.poll(async () => Number(await source.getAttribute('data-seq'))).toBeGreaterThan(0);
    await expect(page.getByTestId('machine-state-json')).toContainText('"isOpen": true');
    await expect(page.getByTestId('machine-state-json')).toContainText('"activeState": "Idle"');
});
