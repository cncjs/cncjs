// @ts-check
const { test, expect } = require('../support/tablet');
const { SettingsScreen } = require('../support/tablet-settings');

// Editing Grbl settings ($N=value) on the tablet. One shared simulator: every test puts back what it changed.
test.describe.configure({ mode: 'serial' });

/** Reads what the Console shows (sent lines are echoed there). */
async function consoleText(tablet) {
    await tablet.tab('console').click();
    return tablet.screen('console').innerText();
}

test('a tap on a row opens the editor with name, number, unit and current value; edit changes the value after Save', async ({ connectedTablet: tablet, page }) => {
    const settings = new SettingsScreen(tablet);
    await settings.open('grbl');
    const before = (await settings.value(110).innerText()).trim();
    await settings.edit(110);
    await expect(settings.dialog).toContainText('X max rate');
    await expect(page.getByTestId('tablet-settings-edit-key')).toHaveText('$110');
    await expect(settings.dialog).toContainText('mm/min');
    await expect(page.getByTestId('tablet-settings-edit-current')).toHaveText(before);
    await expect(settings.input).toHaveAttribute('inputmode', 'decimal');
    for (const button of [settings.save, settings.cancel]) {
        const box = await button.boundingBox();
        expect(box && box.height).toBeGreaterThanOrEqual(48);
    }
    // unchanged: nothing to send
    await expect(settings.save).toHaveAttribute('aria-disabled', 'true');

    // $110 is a danger setting: the first Save asks again
    await settings.input.fill('777,5');
    await expect(settings.save).not.toHaveAttribute('aria-disabled', 'true');
    await settings.save.click();
    await expect(page.getByTestId('tablet-settings-edit-warning')).toBeVisible();
    await expect(settings.save).toContainText(/Save anyway/);
    await expect(settings.dialog).toBeVisible();
    await settings.save.click();
    await expect(settings.dialog).toBeHidden();
    await expect(settings.value(110)).toHaveText('777.5');
    await expect(page.getByText('Saved $110 = 777.5')).toBeVisible();
    expect(await consoleText(tablet)).toContain('$110=777.5');

    await tablet.tab('settings').click();
    await settings.edit(110);
    await settings.input.fill(before);
    await settings.save.click();
    await settings.save.click();
    await expect(settings.value(110)).toHaveText(before);
    await tablet.expectNoHorizontalOverflow();
});

test('Cancel and Escape send nothing', async ({ connectedTablet: tablet }) => {
    const settings = new SettingsScreen(tablet);
    await settings.open('grbl');
    const before = await settings.value(111).innerText();
    await settings.edit(111);
    await settings.input.fill('4242');
    await settings.cancel.click();
    await expect(settings.dialog).toBeHidden();
    await expect(settings.value(111)).toHaveText(before);
    await settings.edit(111);
    await settings.input.fill('4242');
    await tablet.page.keyboard.press('Escape');
    await expect(settings.dialog).toBeHidden();
    expect(await consoleText(tablet)).not.toContain('$111=4242');
});

test('invalid input is blocked in the dialog and never sent', async ({ connectedTablet: tablet, page }) => {
    const settings = new SettingsScreen(tablet);
    await settings.open('grbl');
    await settings.edit(100);
    for (const text of ['abc', '', '1e3', '0', '-5', '1.2.3']) {
        await settings.input.fill(text);
        await expect(settings.save).toHaveAttribute('aria-disabled', 'true');
        await expect(page.getByTestId('tablet-settings-edit-invalid')).toBeVisible();
    }
    // Enter does not send either
    await settings.input.fill('abc');
    await settings.input.press('Enter');
    await expect(settings.dialog).toBeVisible();
    await settings.cancel.click();
    await settings.edit(0); // $0 has a minimum of 3
    await settings.input.fill('2');
    await expect(settings.save).toHaveAttribute('aria-disabled', 'true');
    await settings.cancel.click();
    const text = await consoleText(tablet);
    expect(text).not.toContain('$100=abc');
    expect(text).not.toContain('$0=2');
});

test('a switch is edited with On / Off', async ({ connectedTablet: tablet, page }) => {
    const settings = new SettingsScreen(tablet);
    await settings.open('grbl');
    await expect(settings.value(4)).toHaveText('0');
    await settings.edit(4);
    await expect(page.getByTestId('tablet-settings-edit-bool-off')).toHaveAttribute('aria-checked', 'true');
    await page.getByTestId('tablet-settings-edit-bool-on').click();
    await settings.save.click();
    await expect(settings.dialog).toBeHidden();
    await expect(settings.value(4)).toHaveText('1');
    await expect(settings.row(4)).toContainText('On');
    await settings.edit(4);
    await page.getByTestId('tablet-settings-edit-bool-off').click();
    await settings.save.click();
    await expect(settings.value(4)).toHaveText('0');
});

test('an axis mask is edited with X / Y / Z checkboxes and shows the resulting number', async ({ connectedTablet: tablet, page }) => {
    const settings = new SettingsScreen(tablet);
    await settings.open('grbl');
    await settings.edit(2);
    await expect(page.getByTestId('tablet-settings-edit-mask-value')).toHaveText('0');
    await page.getByTestId('tablet-settings-edit-axis-x').check();
    await page.getByTestId('tablet-settings-edit-axis-z').check();
    await expect(page.getByTestId('tablet-settings-edit-mask-value')).toHaveText('5');
    await settings.save.click();
    await expect(settings.dialog).toBeHidden();
    await expect(settings.value(2)).toHaveText('5');
    await expect(settings.row(2)).toContainText('X, Z');
    await settings.edit(2);
    await page.getByTestId('tablet-settings-edit-axis-x').uncheck();
    await page.getByTestId('tablet-settings-edit-axis-z').uncheck();
    await settings.save.click();
    await expect(settings.value(2)).toHaveText('0');
});

test('an error of Grbl is shown in the dialog, which stays open', async ({ connectedTablet: tablet, page }) => {
    const settings = new SettingsScreen(tablet);
    await settings.open('grbl');
    await settings.edit(20); // soft limits without homing: Grbl answers error:10
    await page.getByTestId('tablet-settings-edit-bool-on').click();
    await expect(page.getByTestId('tablet-settings-edit-hint')).toBeVisible();
    await settings.save.click();
    await expect(page.getByTestId('tablet-settings-edit-error')).toContainText('error:10');
    await expect(settings.dialog).toBeVisible();
    await expect(settings.value(20)).toHaveText('0');
    await settings.cancel.click();
});

test('editing is off while the machine moves, with a reason', async ({ connectedTablet: tablet, motionDriver, page }) => {
    const settings = new SettingsScreen(tablet);
    await settings.open('grbl');
    await expect(settings.row(110)).toBeVisible();
    await motionDriver.moveRelativeX(6, 120);
    await expect(tablet.state('Run')).toBeVisible();
    await expect(page.getByTestId('tablet-settings-edit-110')).toHaveAttribute('aria-disabled', 'true');
    await expect(page.getByTestId('tablet-settings-edit-disabled')).toBeVisible();
    await page.getByTestId('tablet-settings-edit-110').click({ force: true }); // a plain click would wait for aria-disabled to end
    await expect(settings.dialog).toHaveCount(0);
    await expect(tablet.state('Idle')).toBeVisible({ timeout: 15000 });
    await expect(page.getByTestId('tablet-settings-edit-110')).not.toHaveAttribute('aria-disabled', 'true');
    await motionDriver.ws.resetWorkZero();
});

test('the dialog fits a short viewport (on-screen keyboard open): input and buttons stay reachable', async ({ connectedTablet: tablet, page }) => {
    const settings = new SettingsScreen(tablet);
    await settings.open('grbl');
    await page.setViewportSize({ width: 962, height: 300 });
    await settings.edit(110);
    await settings.input.fill('600');
    for (const locator of [settings.input, settings.save, settings.cancel]) {
        await locator.scrollIntoViewIfNeeded();
        const box = await locator.boundingBox();
        expect(box).not.toBeNull();
        expect(box.y).toBeGreaterThanOrEqual(0);
        expect(box.y + box.height).toBeLessThanOrEqual(300);
    }
    await tablet.expectNoHorizontalOverflow();
    await settings.cancel.click();
});

test('the dialog is German with the German app language', async ({ connectedTablet: tablet, page }) => {
    const settings = new SettingsScreen(tablet);
    await page.goto('/?lang=de#/tablet');
    await expect(tablet.root).toBeVisible();
    await tablet.tab('settings').click();
    await page.getByTestId('tablet-settings-section-grbl').click();
    await settings.edit(110);
    await expect(settings.save).toHaveText('Speichern');
    await expect(settings.cancel).toHaveText('Abbrechen');
    await expect(settings.dialog).toContainText('Aktueller Wert');
    await settings.input.fill('abc');
    await expect(page.getByTestId('tablet-settings-edit-invalid')).toContainText('Grbl-Zahl');
});
