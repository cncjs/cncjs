// @ts-check
const { test, expect } = require('../support/tablet');

// Spindle and coolant sheet (opened from the spindle readout in the status bar), against the Grbl simulator.
test.describe.configure({ mode: 'serial' });

const sheetKey = (page, name) => page.getByTestId(`tablet-spindle-${name}`);

async function openSheet(page) {
    await page.getByTestId('tablet-shell-spindle').click();
    await expect(page.getByTestId('tablet-spindle-sheet')).toBeVisible();
}

/** Leaves the machine with spindle and coolant off so later specs start clean. */
async function allOff(page) {
    await openSheet(page);
    await sheetKey(page, 'stop').click();
    await sheetKey(page, 'off').click();
    await expect(page.getByTestId('tablet-spindle-state')).toHaveAttribute('data-spindle', 'off');
    await page.getByTestId('tablet-sheet-close').click();
}

test('the spindle readout opens the sheet; keys are large and the page does not overflow', async ({ connectedTablet: tablet, page }) => {
    await openSheet(page);
    await expect(page.getByRole('dialog', { name: 'Spindle & coolant' })).toBeVisible();
    for (const name of ['cw', 'ccw', 'stop', 'mist', 'flood', 'off']) {
        const box = await sheetKey(page, name).boundingBox();
        expect(box && box.height).toBeGreaterThanOrEqual(48);
        expect(box && box.width).toBeGreaterThanOrEqual(48);
    }
    // $30 of the simulator is 1000
    await expect(page.getByTestId('tablet-spindle-speed-hint')).toContainText('1000');
    await tablet.expectNoHorizontalOverflow();
    await page.getByTestId('tablet-sheet-close').click();
    await expect(page.getByTestId('tablet-spindle-sheet')).toBeHidden();
});

test('CW needs a confirm, then M3 S runs and the state, speed and readout follow', async ({ connectedTablet: tablet, page }) => {
    await openSheet(page);
    await page.getByTestId('tablet-spindle-speed').fill('600');
    await sheetKey(page, 'cw').click();
    await expect(page.getByTestId('tablet-spindle-confirm')).toContainText('S600');
    // Cancel sends nothing
    await page.getByTestId('tablet-spindle-confirm-cancel').click();
    await expect(page.getByTestId('tablet-spindle-state')).toHaveAttribute('data-spindle', 'off');

    await sheetKey(page, 'cw').click();
    await page.getByTestId('tablet-spindle-confirm-confirm').click();
    await expect(page.getByTestId('tablet-spindle-state')).toHaveAttribute('data-spindle', 'cw');
    await expect(sheetKey(page, 'cw')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('tablet-spindle-state-speed')).toContainText('600');
    await page.getByTestId('tablet-sheet-close').click();
    await expect(page.getByTestId('tablet-shell-spindle')).toContainText('600');

    // the direction can be changed by starting again; Stop works
    await openSheet(page);
    await sheetKey(page, 'ccw').click();
    await page.getByTestId('tablet-spindle-confirm-confirm').click();
    await expect(page.getByTestId('tablet-spindle-state')).toHaveAttribute('data-spindle', 'ccw');
    await sheetKey(page, 'stop').click();
    await expect(page.getByTestId('tablet-spindle-state')).toHaveAttribute('data-spindle', 'off');
    await page.getByTestId('tablet-sheet-close').click();
    await allOff(page);
});

test('the speed is remembered on this device and invalid input blocks the start', async ({ connectedTablet: tablet, page }) => {
    await openSheet(page);
    await page.getByTestId('tablet-spindle-speed').fill('abc');
    await expect(page.getByTestId('tablet-spindle-speed-invalid')).toBeVisible();
    await expect(sheetKey(page, 'cw')).toHaveAttribute('aria-disabled', 'true');
    await expect(sheetKey(page, 'stop')).not.toHaveAttribute('aria-disabled', 'true');
    await page.getByTestId('tablet-spindle-speed').fill('450');
    await sheetKey(page, 'cw').click();
    await page.getByTestId('tablet-spindle-confirm-confirm').click();
    await expect(page.getByTestId('tablet-spindle-state')).toHaveAttribute('data-spindle', 'cw');
    await page.getByTestId('tablet-sheet-close').click();
    await allOff(page);

    await page.reload();
    await expect(tablet.state('Idle')).toBeVisible();
    await openSheet(page);
    await expect(page.getByTestId('tablet-spindle-speed')).toHaveValue('450');
    await page.getByTestId('tablet-sheet-close').click();
});

test('mist and flood are independent, Off switches both off, no confirm', async ({ connectedTablet: tablet, page }) => {
    await openSheet(page);
    await sheetKey(page, 'mist').click();
    await expect(page.getByTestId('tablet-spindle-state')).toHaveAttribute('data-mist', 'true');
    await expect(page.getByTestId('tablet-spindle-confirm')).toHaveCount(0);
    await sheetKey(page, 'flood').click();
    await expect(page.getByTestId('tablet-spindle-state')).toHaveAttribute('data-flood', 'true');
    await expect(page.getByTestId('tablet-spindle-state')).toHaveAttribute('data-mist', 'true');
    await expect(sheetKey(page, 'mist')).toHaveAttribute('aria-pressed', 'true');
    await sheetKey(page, 'off').click();
    await expect(page.getByTestId('tablet-spindle-state')).toHaveAttribute('data-flood', 'false');
    await expect(page.getByTestId('tablet-spindle-state')).toHaveAttribute('data-mist', 'false');
    await page.getByTestId('tablet-sheet-close').click();
});

test('starting is off while the machine is not Idle', async ({ connectedTablet: tablet, motionDriver, page }) => {
    await motionDriver.moveRelativeX(20, 60);
    await expect(tablet.state('Run')).toBeVisible();
    await openSheet(page);
    await expect(sheetKey(page, 'cw')).toHaveAttribute('aria-disabled', 'true');
    await expect(sheetKey(page, 'ccw')).toHaveAttribute('aria-disabled', 'true');
    await expect(page.getByTestId('tablet-spindle-blocked')).toBeVisible();
    await page.getByTestId('tablet-sheet-close').click();
    await tablet.resetButton.click();
    await expect(tablet.state('Alarm')).toBeVisible();
    await tablet.unlockButton.click();
    await expect(tablet.state('Idle')).toBeVisible();
});

test('the readout is not a button while disconnected', async ({ tablet, page }) => {
    await tablet.goto();
    await expect(tablet.connectionButton).toBeVisible();
    if (await tablet.connectionButton.getAttribute('data-connected') === 'true') {
        test.skip(true, 'the server keeps the port open from an earlier spec');
    }
    await expect(page.getByTestId('tablet-shell-spindle')).not.toHaveJSProperty('tagName', 'BUTTON');
});
