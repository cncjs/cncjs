// @ts-check
const { test: base, expect } = require('../support/tablet');
const { JogScreen } = require('../support/tablet-jog');
const { SettingsScreen } = require('../support/tablet-settings');
const { KeypadApi } = require('../support/tablet-keypad');

// The server of the e2e stack runs a virtual keypad (CNCJS_KEYPAD_FAKE=1); keys are pressed through `keypad:fake`.
// Every test starts and ends with the keypad off and its defaults, because the config lives on the server.

const test = base.extend({
    keypad: async ({ request }, use) => {
        const api = new KeypadApi(request);
        await api.reset();
        await use(api);
        await api.reset();
    },
});

test.describe.configure({ mode: 'serial' });

test('enable, learn a key, restore the defaults; the top bar shows mode and step', async ({ tablet, page, keypad }) => {
    const settings = new SettingsScreen(tablet);
    await tablet.goto();
    await settings.open('keypad');

    await expect(page.getByTestId('tablet-keypad-status-text')).toHaveAttribute('data-connected', 'false');
    await expect(page.getByTestId('tablet-shell-keypad')).toHaveCount(0);
    await page.getByTestId('tablet-keypad-enabled-on').click();
    await expect(page.getByTestId('tablet-keypad-status-text')).toHaveAttribute('data-connected', 'true');
    await expect(page.getByTestId('tablet-keypad-status-text')).toContainText('Fake Keypad');
    await expect(page.getByTestId('tablet-keypad-device-1')).toContainText('Fake Keypad');

    // the chip follows the keypad's own step and mode
    const chip = page.getByTestId('tablet-shell-keypad-mode');
    await expect(chip).toHaveText('Step 1');
    await keypad.press('KEY_KPPLUS');
    await expect(chip).toHaveText('Step 10');
    await keypad.press('KEY_KP5');
    await expect(chip).toHaveText('Continuous');
    await keypad.press('KEY_KP5');
    await expect(chip).toHaveText('Step 10');
    await expect(page.getByTestId('tablet-keypad-lastkey')).toContainText('KEY_KP5');

    // learn: the next key press is captured and does not run its action (KPPLUS would change the step)
    await expect(page.getByTestId('tablet-keypad-key-jog-xplus')).toContainText('KP6');
    await page.getByTestId('tablet-keypad-learn-jog-xplus').click();
    await expect(page.getByTestId('tablet-keypad-key-jog-xplus')).toContainText('Press a key');
    await keypad.press('KEY_KPPLUS');
    await expect(page.getByTestId('tablet-keypad-key-jog-xplus')).toContainText('KP PLUS');
    await expect(chip).toHaveText('Step 10');
    // the key moved: "Next step size" lost it
    await expect(page.getByTestId('tablet-keypad-key-step-next')).toContainText('Not assigned');

    await tablet.expectNoHorizontalOverflow();

    await page.getByTestId('tablet-keypad-reset').click();
    await page.getByTestId('tablet-keypad-reset-confirm').getByRole('button', { name: 'Restore' }).click();
    await expect(page.getByTestId('tablet-keypad-key-jog-xplus')).toContainText('KP6');
    await expect(page.getByTestId('tablet-keypad-key-step-next')).toContainText('KP PLUS');
});

test('invalid step sizes and feed rates are refused', async ({ tablet, page, keypad }) => {
    const settings = new SettingsScreen(tablet);
    await tablet.goto();
    await settings.open('keypad');
    const steps = page.getByTestId('tablet-keypad-steps');
    await steps.fill('abc');
    await steps.press('Enter');
    await expect(page.getByTestId('tablet-keypad-steps-error')).toBeVisible();
    await steps.fill('0.5, 5');
    await steps.press('Enter');
    await expect(page.getByTestId('tablet-keypad-steps-error')).toHaveCount(0);
    await expect(steps).toHaveValue('0.5, 5');

    const feed = page.getByTestId('tablet-keypad-feed');
    await feed.fill('0');
    await feed.press('Enter');
    await expect(page.getByTestId('tablet-keypad-feed-error')).toBeVisible();
    await feed.fill('750');
    await feed.press('Enter');
    await expect(page.getByTestId('tablet-keypad-feed-error')).toHaveCount(0);
    const saved = await (await keypad.request.get('/api/keypad', { headers: await keypad.auth() })).json();
    expect(saved.config).toMatchObject({ steps: [0.5, 5], feedrate: 750 });
});

test('KP6 / KP4 jog the machine through the keypad service', async ({ connectedTablet: tablet, page, keypad }) => {
    const jog = new JogScreen(tablet);
    await jog.open();
    await keypad.update({ enabled: true });
    await expect(page.getByTestId('tablet-shell-keypad-mode')).toHaveText('Step 1');

    await keypad.press('KEY_KP6');
    await expect(jog.dro('x')).toHaveText('1.000');
    await keypad.press('KEY_KPPLUS'); // 10 mm
    await keypad.press('KEY_KP4');
    await expect(jog.dro('x')).toHaveText('-9.000');
    await keypad.press('KEY_KPMINUS'); // back to 1 mm
    for (let i = 0; i < 9; i += 1) {
        await keypad.press('KEY_KP6'); // eslint-disable-line no-await-in-loop
    }
    await expect(jog.dro('x')).toHaveText('0.000');
    await expect(tablet.state('Idle')).toBeVisible();

    // hold to move: the key held for a while moves the machine, the release stops it
    await keypad.press('KEY_KP5'); // continuous
    await keypad.press('KEY_KP8', 700);
    await expect(tablet.state('Idle')).toBeVisible();
    const y = await jog.position('y');
    expect(y).toBeGreaterThan(0);
    expect(y).toBeLessThan(50);
    await keypad.press('KEY_KP1'); // zero XYZ again, as a keypad action
    await expect(jog.dro('y')).toHaveText('0.000');
});
