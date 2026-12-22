// @ts-check
const { test, expect } = require('../support/tablet');

// Runs on the tablet viewports only (see playwright.config.js): portrait 800x1280 and landscape 1280x800.

test('?ui=tablet opens the tablet UI, not connected, without page overflow', async ({ tablet, page }) => {
    await tablet.goto();
    await expect(tablet.state('Offline')).toBeVisible();
    await expect(tablet.connectionButton).toContainText('Not connected');
    await expect(page.getByTestId('tablet-shell-feedhold')).toHaveAttribute('aria-disabled', 'true');
    // desktop chrome is not rendered
    await expect(page.getByTitle('Reset', { exact: true })).toHaveCount(0);
    await tablet.expectNoHorizontalOverflow();

    // the mode is remembered: the plain URL goes to the tablet UI as well
    await page.goto('/?lang=en');
    await expect(page).toHaveURL(/#\/tablet$/);
    await expect(tablet.root).toBeVisible();
});

test('tap targets are at least 48 px, the tab bar 56 px', async ({ tablet }) => {
    await tablet.goto();
    for (const name of ['jog', 'run', 'console', 'macros', 'settings']) {
        const box = await tablet.tab(name).boundingBox();
        expect(box && box.height).toBeGreaterThanOrEqual(56);
    }
    for (const locator of [tablet.connectionButton, tablet.resetButton, tablet.page.getByTestId('tablet-shell-menu')]) {
        const box = await locator.boundingBox();
        expect(box && box.height).toBeGreaterThanOrEqual(48);
        expect(box && box.width).toBeGreaterThanOrEqual(48);
    }
});

test('the five tabs fit the rail on every viewport, Settings sits at its bottom above Feed Hold / Reset', async ({ tablet, page }) => {
    await tablet.goto();
    const viewport = page.viewportSize();
    const boxes = {};
    for (const name of ['jog', 'run', 'console', 'macros', 'settings']) {
        boxes[name] = await tablet.tab(name).boundingBox();
        expect(boxes[name], name).toBeTruthy();
        expect(boxes[name].y).toBeGreaterThanOrEqual(0);
        expect(boxes[name].y + boxes[name].height).toBeLessThanOrEqual(viewport.height);
    }
    // no overlap: each tab starts below the previous one
    const order = ['jog', 'run', 'console', 'macros', 'settings'];
    for (let i = 1; i < order.length; i++) {
        expect(boxes[order[i]].y).toBeGreaterThanOrEqual(boxes[order[i - 1]].y + boxes[order[i - 1]].height - 1);
    }
    const hold = await tablet.feedHoldButton.boundingBox();
    if (viewport.width < viewport.height) {
        // portrait: the keys are pinned to the rail bottom, Settings ends above them
        expect(boxes.settings.y + boxes.settings.height).toBeLessThanOrEqual(hold.y + 1);
    } else {
        // landscape: Settings is the bottom item of the rail
        expect(boxes.settings.y + boxes.settings.height).toBeGreaterThan(viewport.height - 140);
    }
    await tablet.tab('settings').click();
    await expect(tablet.screen('settings')).toBeVisible();
    await expect(tablet.tab('settings')).toHaveAttribute('aria-selected', 'true');
    await tablet.expectNoHorizontalOverflow();
});

test('connect through the sheet, reach Idle, switch tabs', async ({ tablet, page }) => {
    await tablet.goto();
    await tablet.connect();
    await tablet.ensureIdle();
    await expect(tablet.connectionButton).toContainText(process.env.CNCJS_E2E_SERIAL || '/tmp/ttyGRBL-e2e');
    await expect(page.getByTestId('tablet-shell-units')).toContainText('mm');

    for (const name of ['run', 'console', 'macros', 'settings', 'jog']) {
        await tablet.tab(name).click();
        await expect(tablet.tab(name)).toHaveAttribute('aria-selected', 'true');
        await expect(tablet.screen(name)).toBeVisible();
    }
    await tablet.expectNoHorizontalOverflow();

    // disconnect from the sheet
    await tablet.openConnectSheet();
    await page.getByTestId('tablet-connect-close').click();
    await expect(tablet.state('Offline')).toBeVisible();
});

test('the last port is remembered per device and reconnects after a reload', async ({ tablet, page }) => {
    await tablet.goto();
    await tablet.connect();
    await tablet.ensureIdle();
    await page.reload();
    await expect(tablet.root).toBeVisible();
    await expect(tablet.state('Idle').or(tablet.state('Alarm'))).toBeVisible();
    await expect(tablet.connectionButton).toHaveAttribute('data-connected', 'true');
});

test('Feed Hold during a move holds the machine, Resume continues it', async ({ connectedTablet: tablet, motionDriver }) => {
    await motionDriver.moveRelativeX(8, 120); // 4 s
    await expect(tablet.state('Run')).toBeVisible();
    await expect(tablet.feedHoldButton).not.toHaveAttribute('aria-disabled', 'true');

    await tablet.feedHoldButton.click();
    await expect(tablet.state('Hold')).toBeVisible();
    await expect(tablet.resumeButton).toBeVisible();

    await tablet.resumeButton.click();
    await expect(tablet.state('Run').or(tablet.state('Idle'))).toBeVisible();
    await expect(tablet.state('Idle')).toBeVisible({ timeout: 15000 });
});

test('Reset during motion shows the Alarm banner, Unlock returns to Idle', async ({ connectedTablet: tablet, motionDriver }) => {
    await motionDriver.moveRelativeX(20, 60); // slow: 20 s
    await expect(tablet.state('Run')).toBeVisible();

    await tablet.resetButton.click(); // one tap, no confirmation
    await expect(tablet.state('Alarm')).toBeVisible();
    await expect(tablet.alarmBanner).toBeVisible();
    await expect(tablet.alarmBanner).toContainText('Alarm');

    await tablet.unlockButton.click();
    await expect(tablet.state('Idle')).toBeVisible();
    await expect(tablet.alarmBanner).toBeHidden();
});

test('Desktop UI entry switches this device to the desktop UI and back', async ({ tablet, page }) => {
    await tablet.goto();
    await tablet.openMenu();
    await page.getByTestId('tablet-menu-desktop').click();
    await expect(page).toHaveURL(/#\/workspace$/);
    await expect(page.getByTitle('Reset', { exact: true })).toBeVisible();

    // the choice sticks: the plain URL stays on the desktop UI
    await page.goto('/?lang=en');
    await expect(page).toHaveURL(/#\/workspace$/);

    // desktop header entry brings the tablet UI back
    await page.getByRole('button', { name: 'Options', exact: true }).click();
    await page.getByText('Tablet UI', { exact: true }).click();
    await expect(page).toHaveURL(/#\/tablet$/);
    await expect(tablet.root).toBeVisible();

    // ...and `?ui=desktop` works as the other direction of the URL switch
    await page.goto('/?lang=en&ui=desktop');
    await expect(page).toHaveURL(/#\/workspace$/);
});

test('the per-device color mode override follows the menu', async ({ tablet, page }) => {
    await tablet.goto({ colorMode: 'auto' });
    await tablet.setColorMode('dark');
    await expect(page.locator('html')).toHaveAttribute('data-color-mode', 'dark');
    await tablet.setColorMode('light');
    await expect(page.locator('html')).toHaveAttribute('data-color-mode', 'light');
});

test('Android Back closes an open sheet and stays in the tablet UI', async ({ tablet, page }) => {
    await tablet.goto();
    await page.getByTestId('tablet-shell-menu').click();
    await expect(tablet.menuSheet).toBeVisible();
    await page.evaluate(() => window.history.back());
    await expect(tablet.menuSheet).toBeHidden();
    await expect(page).toHaveURL(/#\/tablet$/);
    await expect(tablet.root).toBeVisible();
});
