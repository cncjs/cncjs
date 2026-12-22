// @ts-check
const { test, expect } = require('../support/tablet-macros');
const { JogScreen } = require('../support/tablet-jog');
const { SettingsScreen } = require('../support/tablet-settings');

// Runs on both tablet projects (see playwright.config.js). Preferences are per device (localStorage), and every test
// gets a fresh browser context, so a test never sees the choices of another one.

test.describe.configure({ mode: 'serial' });

test('edited step presets show up on the Jog screen and are used for jogging', async ({ connectedTablet: tablet, page }) => {
    const settings = new SettingsScreen(tablet);
    const jog = new JogScreen(tablet);
    await settings.open();
    await expect(page.getByTestId('tablet-settings-step-mm-4')).toHaveValue('10');
    await settings.setPreset('step', 'mm', 4, '2.5');
    // sorted: 0.01 0.1 1 2.5 100
    await expect(page.getByTestId('tablet-settings-step-mm-4')).toHaveValue('2.5');
    await expect(page.getByTestId('tablet-settings-step-mm-5')).toHaveValue('100');
    await expect(page.getByTestId('tablet-settings-default-step-2.5')).toBeVisible();
    await settings.setPreset('feed', 'mm', 5, '1500'); // sorted: 100 500 1000 1500 2000
    await expect(page.getByTestId('tablet-settings-feed-mm-4')).toHaveValue('1500');

    await jog.open();
    await expect(page.getByTestId('tablet-jog-step-2.5')).toBeVisible();
    await expect(page.getByTestId('tablet-jog-step-10')).toHaveCount(0);
    await expect(page.getByTestId('tablet-jog-feed-1500')).toBeVisible();
    await expect(page.getByTestId('tablet-jog-feed-3000')).toHaveCount(0);
    await jog.setStep('2.5');
    await jog.button('x', 'plus').click();
    await expect(jog.dro('x')).toHaveText('2.500');
    await expect(tablet.state('Idle')).toBeVisible();
    await jog.button('x', 'minus').click();
    await expect(jog.dro('x')).toHaveText('0.000');

    // a reload keeps the presets (per device storage)
    await page.reload();
    await expect(tablet.root).toBeVisible();
    await tablet.tab('jog').click();
    await expect(page.getByTestId('tablet-jog-step-2.5')).toBeVisible();
    await tablet.expectNoHorizontalOverflow();
});

test('a default step that is not in the list any more is replaced; the default selection applies on Jog', async ({ tablet, page }) => {
    const settings = new SettingsScreen(tablet);
    await tablet.goto();
    await settings.open();
    await page.getByTestId('tablet-settings-default-step-0.1').click();
    await settings.setPreset('step', 'mm', 2, '0.2');
    // 0.1 is gone: the default moves to the nearest value
    await expect(page.getByTestId('tablet-settings-default-step').locator('[aria-checked="true"]')).toHaveCount(1);
    await tablet.tab('jog').click();
    await expect(page.getByTestId('tablet-jog-step-0.2')).toBeVisible();
    await expect(page.getByTestId('tablet-jog-step-0.1')).toHaveCount(0);
});

test('invalid preset input is refused with a message and nothing is stored', async ({ tablet, page }) => {
    const settings = new SettingsScreen(tablet);
    await tablet.goto();
    await settings.open();
    await settings.setPreset('step', 'mm', 1, 'abc');
    await expect(page.getByTestId('tablet-settings-step-mm-error')).toBeVisible();
    await settings.setPreset('step', 'mm', 1, '1'); // duplicate of the third value
    await expect(page.getByTestId('tablet-settings-step-mm-error')).toBeVisible();
    await settings.setPreset('step', 'mm', 1, '5000'); // out of range
    await expect(page.getByTestId('tablet-settings-step-mm-error')).toBeVisible();
    await tablet.tab('jog').click();
    await expect(page.getByTestId('tablet-jog-step-0.01')).toBeVisible();
    await tablet.tab('settings').click();
    await settings.setPreset('step', 'mm', 1, '0,05'); // decimal comma, valid
    await expect(page.getByTestId('tablet-settings-step-mm-error')).toHaveCount(0);
    await expect(page.getByTestId('tablet-settings-step-mm-1')).toHaveValue('0.05');
    await settings.setPreset('step', 'mm', 1, '0.01');
    await page.getByTestId('tablet-settings-presets-restore').click();
    await expect(page.getByTestId('tablet-settings-step-mm-4')).toHaveValue('10');
});

test('inch presets are separate from mm presets', async ({ tablet, page }) => {
    const settings = new SettingsScreen(tablet);
    await tablet.goto();
    await settings.open();
    await page.getByTestId('tablet-settings-units-in').click();
    await expect(page.getByTestId('tablet-settings-step-in-1')).toHaveValue('0.001');
    await settings.setPreset('step', 'in', 1, '0.002');
    await page.getByTestId('tablet-settings-units-mm').click();
    await expect(page.getByTestId('tablet-settings-step-mm-1')).toHaveValue('0.01');
    await tablet.expectNoHorizontalOverflow();
});

test('DRO decimals follow the setting', async ({ connectedTablet: tablet, page }) => {
    const settings = new SettingsScreen(tablet);
    const jog = new JogScreen(tablet);
    await jog.open();
    await expect(jog.dro('x')).toHaveText('0.000');
    await settings.open();
    await page.getByTestId('tablet-settings-decimals-mm-2').click();
    await tablet.tab('jog').click();
    await expect(jog.dro('x')).toHaveText('0.00');
    await expect(jog.dro('x', 'machine')).toHaveText(/^-?\d+\.\d{2}$/);
    await settings.open();
    await page.getByTestId('tablet-settings-decimals-mm-3').click();
    await tablet.tab('jog').click();
    await expect(jog.dro('x')).toHaveText('0.000');
});

test('the Grbl $$ list shows the values of the simulator, search filters, a refresh is sent while Idle', async ({ connectedTablet: tablet, page }) => {
    const settings = new SettingsScreen(tablet);
    await settings.open('grbl');
    await expect(settings.row(100)).toBeVisible();
    await expect(settings.value(100)).toHaveText(/^\d+(\.\d+)?$/);
    await expect(settings.row(130)).toBeVisible();
    await expect(page.getByTestId('tablet-settings-group-x')).toBeVisible();
    await expect(page.getByTestId('tablet-settings-group-steppers')).toBeVisible();
    const total = await page.getByTestId('tablet-settings-count').innerText();

    await settings.search.fill('$130');
    await expect(settings.row(130)).toBeVisible();
    await expect(settings.row(100)).toHaveCount(0);
    await settings.search.fill('steps per');
    await expect(settings.row(100)).toBeVisible();
    await expect(settings.row(101)).toBeVisible();
    await expect(settings.row(130)).toHaveCount(0);
    await settings.search.fill('qqqq');
    await expect(page.getByTestId('tablet-settings-empty')).toBeVisible();
    await settings.search.fill('');
    await expect(page.getByTestId('tablet-settings-count')).toHaveText(total);

    // Refresh sends `$$` (visible in the Console log) while the machine is Idle
    await expect(settings.refresh).not.toHaveAttribute('aria-disabled', 'true');
    await settings.refresh.click();
    await tablet.tab('console').click();
    await expect(tablet.screen('console')).toContainText('$$');
    await tablet.expectNoHorizontalOverflow();
});

test('Refresh is off while the machine moves', async ({ connectedTablet: tablet, motionDriver, page }) => {
    const settings = new SettingsScreen(tablet);
    await settings.open('grbl');
    await motionDriver.moveRelativeX(6, 120);
    await expect(tablet.state('Run')).toBeVisible();
    await expect(settings.refresh).toHaveAttribute('aria-disabled', 'true');
    await expect(page.getByTestId('tablet-settings-refresh-hint')).toBeVisible();
    await expect(tablet.state('Idle')).toBeVisible({ timeout: 15000 });
    await expect(settings.refresh).not.toHaveAttribute('aria-disabled', 'true');
    await motionDriver.ws.resetWorkZero();
});

test('not connected: the list says so and Refresh is off', async ({ tablet, page }) => {
    const settings = new SettingsScreen(tablet);
    await tablet.goto();
    await settings.open('grbl');
    await expect(page.getByTestId('tablet-settings-notice')).toBeVisible();
    await expect(settings.refresh).toHaveAttribute('aria-disabled', 'true');
});

test('the language switch reloads in German and is remembered, English brings it back', async ({ tablet, page }) => {
    const settings = new SettingsScreen(tablet);
    await tablet.goto({ lang: 'en' });
    await settings.open();
    await page.getByTestId('tablet-settings-language-de').click();
    await expect(page).toHaveURL(/lang=de/);
    await expect(tablet.tab('settings')).toContainText('Einstellungen');
    await expect(page.getByTestId('tablet-settings-section-prefs')).toContainText('Dieses Tablet');
    await expect(page.getByTestId('tablet-settings-language-de')).toHaveAttribute('aria-checked', 'true');

    // without ?lang= the choice is still German
    await page.goto('/#/tablet');
    await expect(tablet.tab('settings')).toContainText('Einstellungen');

    await tablet.tab('settings').click();
    await page.getByTestId('tablet-settings-language-en').click();
    await expect(page).toHaveURL(/lang=en/);
    await expect(tablet.tab('settings')).toContainText('Settings');
});

test('the $$ descriptions follow the language', async ({ connectedTablet: tablet, page }) => {
    const settings = new SettingsScreen(tablet);
    await settings.open('grbl');
    await expect(settings.row(100)).toContainText('X steps per mm');
    await page.goto('/?lang=de#/tablet');
    await expect(tablet.root).toBeVisible();
    await tablet.tab('settings').click();
    await page.getByTestId('tablet-settings-section-grbl').click();
    await expect(settings.row(100)).toContainText('X Schritte pro mm');
});

test('the appearance setting uses the same preference as the menu', async ({ tablet, page }) => {
    const settings = new SettingsScreen(tablet);
    await tablet.goto();
    await settings.open();
    await page.getByTestId('tablet-settings-color-light').click();
    await expect(page.locator('html')).toHaveAttribute('data-color-mode', 'light');
    await tablet.openMenu();
    await expect(page.getByTestId('tablet-menu-color-light')).toHaveAttribute('aria-checked', 'true');
    await page.getByTestId('tablet-menu-color-dark').click();
    await page.getByTestId('tablet-sheet-close').click();
    await expect(page.locator('html')).toHaveAttribute('data-color-mode', 'dark');
    await expect(page.getByTestId('tablet-settings-color-dark')).toHaveAttribute('aria-checked', 'true');
});

test('keep screen awake requests a wake lock while the tablet UI is open', async ({ tablet, page }) => {
    await page.addInitScript(() => {
        const state = { requests: 0, releases: 0 };
        window.__wakeLock = state;
        Object.defineProperty(navigator, 'wakeLock', {
            configurable: true,
            value: {
                request: async () => {
                    state.requests += 1;
                    return { release: async () => { state.releases += 1; }, addEventListener() {} };
                }
            }
        });
    });
    const settings = new SettingsScreen(tablet);
    await tablet.goto();
    await settings.open();
    expect(await page.evaluate(() => window.__wakeLock.requests)).toBe(0);
    await page.getByTestId('tablet-settings-keep-awake-on').click();
    await expect.poll(() => page.evaluate(() => window.__wakeLock.requests)).toBe(1);
    await page.getByTestId('tablet-settings-keep-awake-off').click();
    await expect.poll(() => page.evaluate(() => window.__wakeLock.releases)).toBe(1);
});

test('"ask before macros that move" off runs a motion macro without the confirmation', async ({ connectedTablet: tablet, macroApi, motionDriver, page }) => {
    const settings = new SettingsScreen(tablet);
    await macroApi.create('Nudge X', 'G91 G0 X1\nG90');
    await motionDriver.ws.resetWorkZero();
    await settings.open();
    await page.getByTestId('tablet-settings-confirm-macros-off').click();
    await tablet.tab('macros').click();
    await page.getByTestId('tablet-macros-tile').and(page.locator('[data-macro-name="Nudge X"]')).click();
    await page.getByTestId('tablet-macros-run').click();
    await expect(page.getByTestId('tablet-macros-confirm')).toHaveCount(0);
    await expect(motionDriver.ws.dro('X', 'work')).toHaveText('1.000');
    await expect(tablet.state('Idle')).toBeVisible();
    await motionDriver.ws.resetWorkZero();
});

test('reset brings every tablet preference back after a confirmation', async ({ tablet, page }) => {
    const settings = new SettingsScreen(tablet);
    await tablet.goto();
    await settings.open();
    await page.getByTestId('tablet-settings-color-light').click();
    await settings.setPreset('step', 'mm', 4, '2.5');
    await page.getByTestId('tablet-settings-keep-awake-on').click();
    await page.getByTestId('tablet-settings-reset').click();
    await expect(page.getByTestId('tablet-settings-reset-confirm')).toBeVisible();
    await page.getByTestId('tablet-settings-reset-confirm-cancel').click();
    await expect(page.getByTestId('tablet-settings-step-mm-4')).toHaveValue('2.5');

    await page.getByTestId('tablet-settings-reset').click();
    await page.getByTestId('tablet-settings-reset-confirm-confirm').click();
    await expect(tablet.root).toBeVisible();
    await tablet.tab('settings').click();
    await expect(page.getByTestId('tablet-settings-step-mm-4')).toHaveValue('10');
    await expect(page.getByTestId('tablet-settings-keep-awake-off')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('tablet-settings-color-dark')).toHaveAttribute('aria-checked', 'true');
});

test('both sections fit the screen without page overflow and the body scrolls inside', async ({ tablet, page }) => {
    const settings = new SettingsScreen(tablet);
    await tablet.goto();
    await settings.open();
    await tablet.expectNoHorizontalOverflow();
    for (const id of ['tablet-settings-jog-card', 'tablet-settings-display-card', 'tablet-settings-device-card']) {
        const box = await page.getByTestId(id).boundingBox();
        expect(box && box.width).toBeGreaterThan(300);
    }
    await settings.open('grbl');
    await tablet.expectNoHorizontalOverflow();
});
