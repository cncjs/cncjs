// @ts-check
const { test, expect } = require('../support/tablet');
const { JogScreen } = require('../support/tablet-jog');

// Work coordinate system switch (G54-G59) from the status bar on the tablet viewports (serial: one shared machine).
test.describe.configure({ mode: 'serial' });

const NAMES = ['G54', 'G55', 'G56', 'G57', 'G58', 'G59'];

async function openWcsSheet(tablet) {
    await tablet.page.getByTestId('tablet-shell-wcs').click();
    const sheet = tablet.page.getByTestId('tablet-wcs-sheet');
    await expect(sheet).toBeVisible();
    return sheet;
}

test('the WCS readout opens a sheet with six large choices that fit the screen', async ({ connectedTablet: tablet, page }) => {
    await expect(page.getByTestId('tablet-shell-wcs')).toContainText('G54');
    const sheet = await openWcsSheet(tablet);
    for (const name of NAMES) {
        const choice = page.getByTestId(`tablet-wcs-${name}`);
        await expect(choice).toBeVisible();
        const box = await choice.boundingBox();
        expect(box && box.height).toBeGreaterThanOrEqual(48);
        expect(box && box.width).toBeGreaterThanOrEqual(48);
    }
    await expect(page.getByTestId('tablet-wcs-G54')).toHaveAttribute('data-active', 'true');
    await expect(page.getByTestId('tablet-wcs-G55')).toHaveAttribute('data-active', 'false');
    // offsets come from $# when the sheet opens
    await expect(page.getByTestId('tablet-wcs-G56-x')).toContainText('0.000');
    const viewport = page.viewportSize();
    await page.waitForTimeout(400); // the sheet slides in
    const panel = await sheet.getByRole('dialog').boundingBox();
    expect(panel && panel.y).toBeGreaterThanOrEqual(0);
    expect(panel && panel.y + panel.height).toBeLessThanOrEqual(viewport.height);
    await tablet.expectNoHorizontalOverflow();
    await page.getByTestId('tablet-sheet-close').click();
    await expect(sheet).toBeHidden();
});

test('selecting G55 switches the system, shows its offsets and G54 comes back', async ({ connectedTablet: tablet, motionDriver, page }) => {
    const jog = new JogScreen(tablet);
    try {
        await jog.open();
        await jog.setStep('10');
        await jog.button('x', 'plus').click();
        await expect(jog.dro('x')).toHaveText('10.000');
        await expect(tablet.state('Idle')).toBeVisible();
        const machineX = (await jog.position('x', 'machine')).toFixed(3); // earlier specs may have left the machine off 0

        await openWcsSheet(tablet);
        await page.getByTestId('tablet-wcs-G55').click();
        await expect(page.getByTestId('tablet-wcs-sheet')).toBeHidden();
        await expect(page.getByTestId('tablet-shell-wcs')).toContainText('G55');
        await expect(jog.dro('x')).toHaveText(machineX); // the G55 offset is still 0: work = machine

        // zeroing now writes G55 (P2), not G54
        await jog.zero('x');
        await expect(jog.dro('x')).toHaveText('0.000');
        await openWcsSheet(tablet);
        await expect(page.getByTestId('tablet-wcs-G55')).toHaveAttribute('data-active', 'true');
        await expect(page.getByTestId('tablet-wcs-G55-x')).toContainText(machineX);

        await page.getByTestId('tablet-wcs-G54').click();
        await expect(page.getByTestId('tablet-shell-wcs')).toContainText('G54');
        await expect(jog.dro('x')).toHaveText('10.000');
        await jog.button('x', 'minus').click();
        await expect(jog.dro('x')).toHaveText('0.000');
    } finally {
        await motionDriver.ws.sendConsole('G10 L2 P2 X0 Y0 Z0');
        await motionDriver.ws.sendConsole('G54');
    }
});

test('choices are off while the machine runs and nothing is sent', async ({ connectedTablet: tablet, motionDriver, page }) => {
    await motionDriver.moveRelativeX(20, 60);
    await expect(tablet.state('Run')).toBeVisible();
    await openWcsSheet(tablet);
    await expect(page.getByTestId('tablet-wcs-G56')).toHaveAttribute('aria-disabled', 'true');
    await expect(page.getByTestId('tablet-wcs-hint')).toContainText('Idle');
    await page.getByTestId('tablet-wcs-G56').click({ force: true }); // aria-disabled: Playwright would wait for it
    await expect(page.getByTestId('tablet-wcs-sheet')).toBeVisible();
    await expect(page.getByTestId('tablet-shell-wcs')).toContainText('G54');
    await page.getByTestId('tablet-sheet-close').click();
    await tablet.resetButton.click();
    await expect(tablet.state('Alarm')).toBeVisible();
    await tablet.ensureIdle();
    await motionDriver.ws.sendConsole('G54'); // in case a choice slipped through
});
