// @ts-check
const fs = require('fs');
const { test, expect } = require('../support/tablet');
const { LOCKED_SERIAL_PATH } = require('../support/app');

// B16 on the tablet UI: the connect sheet explains that another program holds the port.
test.skip(!fs.existsSync(LOCKED_SERIAL_PATH), 'the e2e stack has no locked port (python3 missing)');

test('the connect sheet says that another program uses the port, then the simulator connects', async ({ tablet, page }) => {
    await tablet.goto();
    await tablet.openConnectSheet();
    const sheet = tablet.connectSheet;
    await sheet.getByTestId('tablet-connect-port').and(page.locator(`[data-port="${LOCKED_SERIAL_PATH}"]`)).click();

    for (let i = 0; i < 2; i++) {
        await sheet.getByTestId('tablet-connect-open').click();
        await expect(sheet.getByTestId('tablet-connect-error')).toContainText('already in use by another program');
        await expect(sheet.getByTestId('tablet-connect-open')).toBeEnabled();
    }
    await tablet.page.keyboard.press('Escape');

    await page.reload();
    await tablet.connect();
    await tablet.ensureIdle();
});
