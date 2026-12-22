// @ts-check
const { test, expect } = require('../support/test');

// The simulator keeps its machine position across specs, so machine-position checks are relative.
const fmt = (n) => n.toFixed(3);

test('jog X+ by 1 mm moves work X to 1.000', async ({ connectedWs: ws, page }) => {
    const machineBefore = await ws.position('X', 'machine');
    await expect(page.getByRole('button', { name: /^1\s*mm/ })).toBeVisible(); // default step
    await page.getByRole('button', { name: 'Move X positive', exact: true }).click();
    await expect(ws.dro('X')).toHaveText('1.000');
    await expect(ws.dro('X', 'machine')).toHaveText(fmt(machineBefore + 1));
    await expect(ws.stateBadge('Idle')).toBeVisible();
});

test('zero out work X resets the DRO to 0.000', async ({ connectedWs: ws, page }) => {
    const machineBefore = await ws.position('X', 'machine');
    await page.getByRole('button', { name: 'Move X positive', exact: true }).click();
    await expect(ws.dro('X')).toHaveText('1.000');

    await page.getByRole('button', { name: 'Zero out X work offsets' }).click();
    await expect(ws.dro('X')).toHaveText('0.000');
    // Machine position is unaffected by a work offset
    await expect(ws.dro('X', 'machine')).toHaveText(fmt(machineBefore + 1));
});

test('G0 X10 sent through the console moves to 10.000', async ({ connectedWs: ws }) => {
    await ws.sendConsole('G0 X10');
    await expect(ws.dro('X')).toHaveText('10.000');
    await expect(ws.stateBadge('Idle')).toBeVisible();
});

test('clicking the console terminal focuses the command input; typing goes there', async ({ connectedWs: ws, page }) => {
    await page.locator('.xterm').first().click();
    const input = page.getByTestId('console-input').first();
    await expect(input).toBeFocused();
    await page.keyboard.type('G4 P0');
    await expect(input).toHaveValue('G4 P0');
});
