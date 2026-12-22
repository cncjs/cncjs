// @ts-check
const fs = require('fs');
const { test, expect } = require('../support/test');
const { LOCKED_SERIAL_PATH, SERIAL_PATH } = require('../support/app');

// B16: another program holds the serial port. The open fails with a clear message, the server stays responsive
// and the simulator port opens afterwards. The stack holds a second PTY with flock (scripts/e2e/stack.js).
test.skip(!fs.existsSync(LOCKED_SERIAL_PATH), 'the e2e stack has no locked port (python3 missing)');

test('a port held by another program shows a clear message and the server keeps working', async ({ ws, page }) => {
    await expect(ws.openButton).toBeVisible();
    await page.getByRole('button', { name: 'Grbl', exact: true }).click();
    await page.getByText('Choose a port').click();
    await page.getByRole('option', { name: LOCKED_SERIAL_PATH }).click();

    // Repeated attempts end the same way and do not wedge anything
    for (let i = 0; i < 3; i++) {
        await ws.openButton.click();
        await expect(page.getByText(`The serial port '${LOCKED_SERIAL_PATH}' is already in use by another program`)).toBeVisible();
        await expect(ws.openButton).toBeEnabled();
    }
    await expect(ws.closeButton).toBeHidden();

    // The server answers and the simulator opens (the failed port is still selected: pick the other one)
    await page.getByRole('combobox', { name: 'Port' }).click();
    await page.getByRole('option', { name: SERIAL_PATH, exact: false }).filter({ hasNotText: 'ttyLOCKED' }).click();
    await ws.openButton.click();
    await expect(ws.closeButton).toBeVisible();
    await ws.ensureIdle();
    await ws.disconnect();
});

test('the message is localized (German)', async ({ page }) => {
    await page.goto('/?lang=de');
    await page.getByRole('button', { name: 'Grbl', exact: true }).click();
    await page.getByText('Schnittstelle wählen').click();
    await page.getByRole('option', { name: LOCKED_SERIAL_PATH }).click();
    await page.getByRole('button', { name: 'Öffnen', exact: true }).click();
    await expect(page.getByText(`Die Schnittstelle '${LOCKED_SERIAL_PATH}' wird bereits von einem anderen Programm verwendet`)).toBeVisible();
});
