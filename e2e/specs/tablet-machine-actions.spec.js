// @ts-check
const { test, expect } = require('../support/tablet');

// Homing, Sleep and Unlock on the Jog screen and in the menu (tablet viewports, serial: one shared machine).
test.describe.configure({ mode: 'serial' });

const ACTIONS = ['home', 'sleep', 'unlock'];

/** Starts a slow move from the desktop context so the machine reports Run. */
async function startSlowMove(tablet, motionDriver) {
    await motionDriver.moveRelativeX(20, 60);
    await expect(tablet.state('Run')).toBeVisible();
}

test('Homing, Sleep and Unlock are on the Jog screen and in the menu, large enough and without overflow', async ({ connectedTablet: tablet, page }) => {
    await tablet.tab('jog').click();
    for (const action of ACTIONS) {
        const button = page.getByTestId(`tablet-jog-${action}`);
        await expect(button).toBeVisible();
        const box = await button.boundingBox();
        expect(box && box.height).toBeGreaterThanOrEqual(48);
        expect(box && box.width).toBeGreaterThanOrEqual(48);
    }
    // the jog pad is still fully on screen
    const viewport = page.viewportSize();
    const stop = await page.getByTestId('tablet-jog-stop').boundingBox();
    expect(stop && stop.y + stop.height).toBeLessThanOrEqual(viewport.height);
    await tablet.expectNoHorizontalOverflow();

    // reachable from another screen through the menu
    await tablet.tab('console').click();
    await tablet.openMenu();
    for (const action of ACTIONS) {
        await expect(page.getByTestId(`tablet-menu-${action}`)).toBeVisible();
    }
    await tablet.expectNoHorizontalOverflow();
});

test('Homing is off while $22=0 and Unlock works in Idle without a dialog', async ({ connectedTablet: tablet, page }) => {
    await tablet.tab('jog').click();
    await expect(page.getByTestId('tablet-jog-home')).toHaveAttribute('aria-disabled', 'true');
    await expect(page.getByTestId('tablet-jog-sleep')).not.toHaveAttribute('aria-disabled', 'true');
    await expect(page.getByTestId('tablet-jog-unlock')).not.toHaveAttribute('aria-disabled', 'true');
    await page.getByTestId('tablet-jog-unlock').click();
    await expect(page.getByTestId('tablet-confirm')).toHaveCount(0);
    await expect(tablet.state('Idle')).toBeVisible();
});

test('Unlock on the Jog screen clears an Alarm', async ({ connectedTablet: tablet, motionDriver, page }) => {
    await tablet.tab('jog').click();
    await startSlowMove(tablet, motionDriver);
    await tablet.resetButton.click();
    await expect(tablet.state('Alarm')).toBeVisible();
    // the same lock is offered by the banner; the Jog key is highlighted (warn look)
    await expect(page.getByTestId('tablet-jog-unlock')).not.toHaveAttribute('aria-disabled', 'true');
    await page.getByTestId('tablet-jog-unlock').click();
    await expect(tablet.state('Idle')).toBeVisible();
    await expect(tablet.alarmBanner).toBeHidden();
});

test('Unlock from the menu clears an Alarm and closes the menu', async ({ connectedTablet: tablet, motionDriver, page }) => {
    await startSlowMove(tablet, motionDriver);
    await tablet.resetButton.click();
    await expect(tablet.state('Alarm')).toBeVisible();
    await tablet.openMenu();
    await page.getByTestId('tablet-menu-unlock').click();
    await expect(tablet.menuSheet).toBeHidden();
    await expect(tablet.state('Idle')).toBeVisible();
});

test('Sleep asks first (Cancel does nothing), Confirm puts the machine to sleep, Reset wakes it', async ({ connectedTablet: tablet, page }) => {
    await tablet.tab('jog').click();
    await page.getByTestId('tablet-jog-sleep').click();
    const dialog = page.getByTestId('tablet-jog-confirm-sleep');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('Reset');
    await page.getByTestId('tablet-jog-confirm-sleep-cancel').click();
    await expect(dialog).toBeHidden();
    await expect(tablet.state('Idle')).toBeVisible();

    await page.getByTestId('tablet-jog-sleep').click();
    await page.getByTestId('tablet-jog-confirm-sleep-confirm').click();
    await expect(tablet.state('Sleep')).toBeVisible();
    for (const action of ACTIONS) {
        await expect(page.getByTestId(`tablet-jog-${action}`)).toHaveAttribute('aria-disabled', 'true');
    }
    await tablet.resetButton.click();
    await tablet.ensureIdle();
});

test('Sleep from the menu asks first and closes the menu', async ({ connectedTablet: tablet, page }) => {
    await tablet.openMenu();
    await page.getByTestId('tablet-menu-sleep').click();
    await expect(page.getByTestId('tablet-menu-confirm-sleep')).toBeVisible();
    await page.getByTestId('tablet-menu-confirm-sleep-confirm').click();
    await expect(tablet.menuSheet).toBeHidden();
    await expect(tablet.state('Sleep')).toBeVisible();
    await tablet.resetButton.click();
    await tablet.ensureIdle();
});

test('Homing with $22=1 asks first, then runs the homing cycle', async ({ connectedTablet: tablet, motionDriver, page }) => {
    test.setTimeout(90000);
    const { ws } = motionDriver;
    await ws.sendConsole('$22=1');
    await ws.sendConsole('$$'); // the tablet learns the setting from the settings dump
    try {
        await tablet.tab('jog').click();
        const home = page.getByTestId('tablet-jog-home');
        await expect(home).not.toHaveAttribute('aria-disabled', 'true');
        await home.click();
        const dialog = page.getByTestId('tablet-jog-confirm-home');
        await expect(dialog).toContainText('work area');
        await page.getByTestId('tablet-jog-confirm-home-cancel').click();
        await expect(dialog).toBeHidden();
        await expect(tablet.state('Idle')).toBeVisible();

        await home.click();
        await page.getByTestId('tablet-jog-confirm-home-confirm').click();
        await expect(tablet.state('Home')).toBeVisible();
        // every machine action is off while the cycle runs
        await expect(page.getByTestId('tablet-jog-unlock')).toHaveAttribute('aria-disabled', 'true');
        await expect(tablet.state('Idle')).toBeVisible({ timeout: 60000 });
    } finally {
        await ws.sendConsole('$22=0');
        await ws.sendConsole('$$');
    }
});

test('all three are off while the machine runs, and off when not connected', async ({ connectedTablet: tablet, motionDriver, page }) => {
    await tablet.tab('jog').click();
    await startSlowMove(tablet, motionDriver);
    for (const action of ACTIONS) {
        await expect(page.getByTestId(`tablet-jog-${action}`)).toHaveAttribute('aria-disabled', 'true');
    }
    await tablet.openMenu();
    for (const action of ACTIONS) {
        await expect(page.getByTestId(`tablet-menu-${action}`)).toHaveAttribute('aria-disabled', 'true');
    }
    await page.getByTestId('tablet-sheet-close').click();
    await tablet.resetButton.click();
    await tablet.ensureIdle();
});

test('not connected: all three are disabled', async ({ tablet, page }) => {
    await tablet.goto();
    await tablet.tab('jog').click();
    for (const action of ACTIONS) {
        await expect(page.getByTestId(`tablet-jog-${action}`)).toHaveAttribute('aria-disabled', 'true');
    }
});
