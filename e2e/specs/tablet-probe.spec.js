// @ts-check
const { test, expect } = require('../support/tablet');
const { JogScreen } = require('../support/tablet-jog');

// Z probing on the Jog screen against the Grbl simulator. The simulator's touch plate sits at machine Z -2
// (`$SIM:PROBEZ=-2`); the tool starts at machine Z 5. Serial: one shared machine.
test.describe.configure({ mode: 'serial' });

/** Puts the machine in a known state: WCS Z offset 0, tool at machine Z 5, plate at Z -2, probe open. */
async function prepare(tablet, motionDriver, page) {
    const { ws } = motionDriver;
    await ws.sendConsole('G54 G90 G21');
    await ws.sendConsole('G10 L2 P1 X0 Y0 Z0');
    await ws.sendConsole('G0 Z5');
    await ws.sendConsole('$SIM:PROBE=0');
    await ws.sendConsole('$SIM:PROBEZ=-2');
    await tablet.ensureIdle();
    await tablet.tab('jog').click();
    await expect(page.getByTestId('tablet-jog-dro-machine-z')).toHaveText('5.000');
    await expect(tablet.state('Idle')).toBeVisible();
}

/** Leaves the shared simulator as the other specs expect it. */
async function restore(tablet, motionDriver, page) {
    const { ws } = motionDriver;
    await tablet.ensureIdle();
    await ws.sendConsole('G90 G21');
    await ws.sendConsole('$SIM:PROBE=0');
    await ws.sendConsole('$SIM:PROBEZ=auto');
    await ws.sendConsole('G10 L2 P1 X0 Y0 Z0');
    await ws.sendConsole('G0 Z0');
    await tablet.tab('jog').click();
    await expect(page.getByTestId('tablet-jog-dro-machine-z')).toHaveText('0.000');
    await expect(tablet.state('Idle')).toBeVisible();
}

async function openSheet(tablet, page) {
    await tablet.tab('jog').click();
    await page.getByTestId('tablet-jog-probe').click();
    await expect(page.getByTestId('tablet-probe-sheet')).toBeVisible();
}

test('the Probe Z key sits in the Z row next to Zero Z and Go to zero, large enough, without overflow', async ({ connectedTablet: tablet, page }) => {
    await tablet.tab('jog').click();
    const key = page.getByTestId('tablet-jog-probe');
    await expect(key).toBeVisible();
    await expect(key).toHaveAttribute('aria-label', 'Probe Z');
    const keyBox = await key.boundingBox();
    const row = await page.getByTestId('tablet-jog-row-z').boundingBox();
    const zero = await page.getByTestId('tablet-jog-zero-z').boundingBox();
    const goTo = await page.getByTestId('tablet-jog-goto-z').boundingBox();
    expect(keyBox && keyBox.height).toBeGreaterThanOrEqual(48);
    expect(keyBox && keyBox.width).toBeGreaterThanOrEqual(48);
    expect(keyBox.x + keyBox.width).toBeLessThanOrEqual(row.x + row.width + 1);
    // same line, no overlap with the other two keys
    expect(Math.abs(keyBox.y - zero.y)).toBeLessThan(8);
    expect(goTo.x + goTo.width).toBeLessThanOrEqual(keyBox.x + 1);
    expect(zero.x + zero.width).toBeLessThanOrEqual(goTo.x + 1);
    // the Z numerals do not run into the keys
    const numerals = await page.getByTestId('tablet-jog-dro-work-z').boundingBox();
    expect(numerals.x + numerals.width).toBeLessThanOrEqual(zero.x + 1);
    await tablet.expectNoHorizontalOverflow();
});

test('the sheet shows the defaults, the exact G-code and the confirm; Back and Cancel send nothing', async ({ connectedTablet: tablet, motionDriver, page }) => {
    await prepare(tablet, motionDriver, page);
    try {
        await openSheet(tablet, page);
        await expect(page.getByTestId('tablet-probe-depth')).toHaveValue('10');
        await expect(page.getByTestId('tablet-probe-feed')).toHaveValue('20');
        await expect(page.getByTestId('tablet-probe-plateHeight')).toHaveValue('10');
        await expect(page.getByTestId('tablet-probe-retraction')).toHaveValue('4');
        await expect(page.getByTestId('tablet-probe-command-G38.2')).toHaveAttribute('aria-checked', 'true');
        const code = page.getByTestId('tablet-probe-code');
        await expect(code).toContainText('G38.2 Z-10 F20');
        await expect(code).toContainText('G10 L20 P1 Z10');
        await expect(code).toContainText('G0 Z4');
        await expect(page.getByTestId('tablet-probe-test-hint')).toBeVisible();
        await expect(page.getByTestId('tablet-probe-pin')).toHaveAttribute('data-triggered', 'false');

        // the G-code follows the inputs
        await page.getByTestId('tablet-probe-command-G38.3').click();
        await page.getByTestId('tablet-probe-depth').fill('7,5');
        await expect(code).toContainText('G38.3 Z-7.5 F20');

        // confirm step; Back returns to the form, nothing moved
        await page.getByTestId('tablet-probe-start').click();
        await expect(page.getByTestId('tablet-probe-confirm')).toContainText('touch plate');
        await page.getByTestId('tablet-probe-confirm-back').click();
        await expect(page.getByTestId('tablet-probe-confirm')).toHaveCount(0);
        await expect(tablet.state('Idle')).toBeVisible();
        await page.getByTestId('tablet-probe-cancel').click();
        await expect(page.getByTestId('tablet-probe-sheet')).toBeHidden();
        await expect(tablet.state('Idle')).toBeVisible();
        const jog = new JogScreen(tablet);
        await expect(jog.dro('z', 'machine')).toHaveText('5.000');
    } finally {
        await restore(tablet, motionDriver, page);
    }
});

test('invalid input is flagged and Probe Z stays off', async ({ connectedTablet: tablet, page }) => {
    await openSheet(tablet, page);
    const start = page.getByTestId('tablet-probe-start');
    await page.getByTestId('tablet-probe-depth').fill('abc');
    await expect(page.getByTestId('tablet-probe-depth-error')).toBeVisible();
    await expect(start).toHaveAttribute('aria-disabled', 'true');
    await page.getByTestId('tablet-probe-depth').fill('0');
    await expect(page.getByTestId('tablet-probe-depth-error')).toContainText('greater than 0');
    await page.getByTestId('tablet-probe-depth').fill('10');
    await expect(page.getByTestId('tablet-probe-depth-error')).toHaveCount(0);
    await expect(start).not.toHaveAttribute('aria-disabled', 'true');
    await page.getByTestId('tablet-probe-cancel').click();
});

test('probing sets the new Z zero, retracts, toasts, and the inputs are kept per device', async ({ connectedTablet: tablet, motionDriver, page }) => {
    test.setTimeout(90000);
    await prepare(tablet, motionDriver, page);
    try {
        const jog = new JogScreen(tablet);
        await openSheet(tablet, page);
        // a quick probe: 600 mm/min, plate 12.5 mm, retract 3 mm
        await page.getByTestId('tablet-probe-feed').fill('600');
        await page.getByTestId('tablet-probe-plateHeight').fill('12.5');
        await page.getByTestId('tablet-probe-retraction').fill('3');
        await page.getByTestId('tablet-probe-start').click();
        await page.getByTestId('tablet-probe-confirm-start').click();
        await expect(page.getByTestId('tablet-probe-sheet')).toBeHidden({ timeout: 30000 });
        await expect(page.getByTestId('tablet-toast').first()).toContainText('Z zero set by probing');
        await expect(tablet.state('Idle')).toBeVisible({ timeout: 30000 });
        // contact at machine Z -2 became work Z 12.5, then 3 mm up
        await expect(jog.dro('z')).toHaveText('15.500');
        await expect(jog.dro('z', 'machine')).toHaveText('1.000');

        // stored per device: a reload shows the same values
        await page.reload();
        await expect(tablet.root).toBeVisible();
        await openSheet(tablet, page);
        await expect(page.getByTestId('tablet-probe-feed')).toHaveValue('600');
        await expect(page.getByTestId('tablet-probe-plateHeight')).toHaveValue('12.5');
        await expect(page.getByTestId('tablet-probe-retraction')).toHaveValue('3');
        await page.getByTestId('tablet-probe-cancel').click();
    } finally {
        await restore(tablet, motionDriver, page);
        await page.evaluate(() => window.localStorage.removeItem('cncjs.tablet.prefs'));
    }
});

test('no contact within the probe depth shows ALARM:5 clearly and sets no zero', async ({ connectedTablet: tablet, motionDriver, page }) => {
    test.setTimeout(90000);
    await prepare(tablet, motionDriver, page);
    try {
        const jog = new JogScreen(tablet);
        await openSheet(tablet, page);
        await page.getByTestId('tablet-probe-depth').fill('2'); // 5 -> 3, the plate is at -2
        await page.getByTestId('tablet-probe-feed').fill('600');
        await page.getByTestId('tablet-probe-start').click();
        await page.getByTestId('tablet-probe-confirm-start').click();
        const error = page.getByTestId('tablet-probe-error');
        await expect(error).toBeVisible({ timeout: 30000 });
        await expect(error).toContainText('ALARM:5');
        await expect(error).toContainText('No zero was set');
        await expect(tablet.state('Alarm')).toBeVisible();
        await page.getByTestId('tablet-probe-cancel').click();
        await expect(tablet.alarmBanner).toBeVisible();
        await tablet.unlockButton.click();
        await expect(tablet.state('Idle')).toBeVisible();
        await expect(jog.dro('z')).toHaveText(/^(2\.\d+|3\.000)$/); // stopped near the end of the move, work = machine
    } finally {
        await restore(tablet, motionDriver, page);
        await page.evaluate(() => window.localStorage.removeItem('cncjs.tablet.prefs'));
    }
});

test('the probe input is shown live and a probe that already reads triggered gives ALARM:4', async ({ connectedTablet: tablet, motionDriver, page }) => {
    await prepare(tablet, motionDriver, page);
    try {
        await openSheet(tablet, page);
        const pin = page.getByTestId('tablet-probe-pin');
        await expect(pin).toHaveAttribute('data-triggered', 'false');
        await motionDriver.ws.sendConsole('$SIM:PROBE=1');
        await expect(pin).toHaveAttribute('data-triggered', 'true');
        await page.getByTestId('tablet-probe-start').click();
        await page.getByTestId('tablet-probe-confirm-start').click();
        const error = page.getByTestId('tablet-probe-error');
        await expect(error).toContainText('ALARM:4', { timeout: 30000 });
        await page.getByTestId('tablet-probe-cancel').click();
        await tablet.unlockButton.click();
        await expect(tablet.state('Idle')).toBeVisible();
    } finally {
        await restore(tablet, motionDriver, page);
    }
});

test('Stop in the sheet halts the probe move', async ({ connectedTablet: tablet, motionDriver, page }) => {
    test.setTimeout(90000);
    await prepare(tablet, motionDriver, page);
    try {
        await motionDriver.ws.sendConsole('$SIM:PROBEZ=-50');
        await openSheet(tablet, page);
        await page.getByTestId('tablet-probe-depth').fill('60');
        await page.getByTestId('tablet-probe-feed').fill('60');
        await page.getByTestId('tablet-probe-start').click();
        await page.getByTestId('tablet-probe-confirm-start').click();
        await expect(page.getByTestId('tablet-probe-running')).toBeVisible();
        await expect(tablet.state('Run')).toBeVisible();
        // the sheet cannot be dismissed while the machine moves
        await page.keyboard.press('Escape');
        await expect(page.getByTestId('tablet-probe-sheet')).toBeVisible();
        await page.getByTestId('tablet-probe-stop').click();
        await expect(tablet.state('Alarm')).toBeVisible();
        await expect(page.getByTestId('tablet-probe-error')).toBeVisible();
        await page.getByTestId('tablet-probe-cancel').click();
        await tablet.unlockButton.click();
        await expect(tablet.state('Idle')).toBeVisible();
    } finally {
        await restore(tablet, motionDriver, page);
    }
});

test('values follow the machine units (inch) and are converted back', async ({ connectedTablet: tablet, motionDriver, page }) => {
    await prepare(tablet, motionDriver, page);
    try {
        await motionDriver.ws.sendConsole('G20');
        await expect(page.getByTestId('tablet-shell-state')).toBeVisible();
        await openSheet(tablet, page);
        await expect(page.getByTestId('tablet-probe-depth')).toHaveValue('0.3937');
        await expect(page.getByTestId('tablet-probe-code')).toContainText('G38.2 Z-0.3937 F0.7874');
        await page.getByTestId('tablet-probe-cancel').click();
    } finally {
        await restore(tablet, motionDriver, page);
    }
});

test('the key is off while the machine runs and when not connected', async ({ connectedTablet: tablet, motionDriver, page }) => {
    await tablet.tab('jog').click();
    await motionDriver.moveRelativeX(20, 60);
    await expect(tablet.state('Run')).toBeVisible();
    await expect(page.getByTestId('tablet-jog-probe')).toHaveAttribute('aria-disabled', 'true');
    await tablet.resetButton.click();
    await tablet.ensureIdle();
    await expect(page.getByTestId('tablet-jog-probe')).not.toHaveAttribute('aria-disabled', 'true');
});

test('not connected: the key is disabled', async ({ tablet, page }) => {
    await tablet.goto();
    await tablet.tab('jog').click();
    await expect(page.getByTestId('tablet-jog-probe')).toHaveAttribute('aria-disabled', 'true');
});
