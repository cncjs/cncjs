// @ts-check
const { expect } = require('@playwright/test');

/** Page object for the tablet Jog screen (test ids `tablet-jog-*`, see docs/tablet-ui.md). */
class JogScreen {
    /** @param {import('./tablet').Tablet} tablet */
    constructor(tablet) {
        this.tablet = tablet;
        this.page = tablet.page;
        this.screen = tablet.screen('jog');
        this.reason = this.page.getByTestId('tablet-jog-reason');
        this.stop = this.page.getByTestId('tablet-jog-stop');
    }

    /** Opens the Jog tab, step mode, 2000 mm/min, and puts the work zero here (Idle machine required). */
    async open() {
        await this.tablet.tab('jog').click();
        await expect(this.screen).toBeVisible();
        await this.setMode('step');
        await this.page.getByTestId('tablet-jog-feed-2000').click();
        await this.page.getByTestId('tablet-jog-primary-work').click();
        for (const axis of ['x', 'y', 'z']) {
            await this.zero(axis);
        }
    }

    async setMode(mode) {
        await this.page.getByTestId(`tablet-jog-mode-${mode}`).click();
        await expect(this.page.getByTestId(`tablet-jog-mode-${mode}`)).toHaveAttribute('aria-checked', 'true');
    }

    async setStep(step) {
        await this.page.getByTestId(`tablet-jog-step-${step}`).click();
    }

    button(axis, sign) {
        return this.page.getByTestId(`tablet-jog-${axis}-${sign}`);
    }

    /** @param {'x'|'y'|'z'} axis @param {'work'|'machine'} kind */
    dro(axis, kind = 'work') {
        return this.page.getByTestId(`tablet-jog-dro-${kind}-${axis}`);
    }

    async position(axis, kind = 'work') {
        // innerText puts whitespace between the sign column and the digits ("- 0.917")
        const value = Number((await this.dro(axis, kind).innerText()).replace(/\s+/g, ''));
        if (Number.isNaN(value)) {
            throw new Error(`DRO ${kind} ${axis} is not a number`);
        }
        return value;
    }

    async zero(axis) {
        await this.page.getByTestId(`tablet-jog-zero-${axis}`).click();
        await expect(this.dro(axis)).toHaveText('0.000');
    }

    /** Presses a pad button with the mouse (pointer events, like a finger) for `ms`, then releases. */
    async hold(testId, ms) {
        const box = await this.page.getByTestId(testId).boundingBox();
        if (!box) {
            throw new Error(`${testId} is not visible`);
        }
        await this.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await this.page.mouse.down();
        await this.page.waitForTimeout(ms);
        await this.page.mouse.up();
    }
}

module.exports = { JogScreen };
