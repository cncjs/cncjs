// @ts-check
const { expect } = require('@playwright/test');

/** Page object for the tablet Settings screen (test ids `tablet-settings-*`, see docs/tablet-ui.md). */
class SettingsScreen {
    /** @param {import('./tablet').Tablet} tablet */
    constructor(tablet) {
        this.tablet = tablet;
        this.page = tablet.page;
        this.screen = tablet.screen('settings');
        this.search = this.page.getByTestId('tablet-settings-search');
        this.refresh = this.page.getByTestId('tablet-settings-refresh');
    }

    /** Opens the Settings tab on its "This tablet" section. */
    async open(section = 'prefs') {
        await this.tablet.tab('settings').click();
        await expect(this.screen).toBeVisible();
        await this.page.getByTestId(`tablet-settings-section-${section}`).click();
    }

    /** Edits one preset field and leaves it (Enter commits). */
    async setPreset(kind, units, index, text) {
        const field = this.page.getByTestId(`tablet-settings-${kind}-${units}-${index}`);
        await field.fill(text);
        await field.press('Enter');
    }

    value(id) {
        return this.page.getByTestId(`tablet-settings-value-${id}`);
    }

    /** Opens the edit dialog of one `$N` on the Grbl section (which must be open). */
    async edit(id) {
        await this.page.getByTestId(`tablet-settings-edit-${id}`).click();
        await expect(this.page.getByTestId('tablet-settings-edit')).toBeVisible();
    }

    get dialog() {
        return this.page.getByTestId('tablet-settings-edit');
    }

    get input() {
        return this.page.getByTestId('tablet-settings-edit-input');
    }

    get save() {
        return this.page.getByTestId('tablet-settings-edit-save');
    }

    get cancel() {
        return this.page.getByTestId('tablet-settings-edit-cancel');
    }

    /** Edits a number setting and saves it (no confirmation step). */
    async setNumber(id, text) {
        await this.edit(id);
        await this.input.fill(text);
        await this.save.click();
        await expect(this.dialog).toBeHidden();
    }

    row(id) {
        return this.page.getByTestId(`tablet-settings-row-${id}`);
    }
}

module.exports = { SettingsScreen };
