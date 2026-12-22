// @ts-check
const path = require('path');
const { expect } = require('@playwright/test');

const SERIAL_PATH = process.env.CNCJS_E2E_SERIAL || '/tmp/ttyGRBL-e2e';
// A port that another program holds (see scripts/e2e/stack.js); the link does not exist when the stack could not hold one
const LOCKED_SERIAL_PATH = path.join(path.dirname(SERIAL_PATH), `ttyLOCKED-${path.basename(SERIAL_PATH)}`);

/** Page object for the CNCjs workspace. Prefers aria-labels; DRO cells use data-testid (dro-work-x, dro-machine-x). */
class Workspace {
    /** @param {import('@playwright/test').Page} page */
    constructor(page) {
        this.page = page;
        this.openButton = page.getByRole('button', { name: 'Open', exact: true });
        this.closeButton = page.getByRole('button', { name: 'Close', exact: true });
    }

    /** Workflow buttons in the page header (Cycle Start, Feedhold, Homing, Sleep, Unlock, Reset). */
    header(name) {
        // getByRole is ambiguous for "Reset" (the Spindle widget has an aria-label="Reset" button); the header uses title.
        return this.page.getByTitle(name, { exact: true });
    }

    async goto() {
        await this.page.goto('/?lang=en');
        await expect(this.header('Reset')).toBeVisible();
    }

    /** Opens the simulator port as Grbl (idempotent). */
    async connect() {
        const page = this.page;
        // Either "Open" (disconnected) or "Close" (already connected, e.g. by auto-connect) shows up.
        await expect(this.openButton.or(this.closeButton)).toBeVisible();
        if (await this.closeButton.isVisible()) {
            return;
        }
        await page.getByRole('button', { name: 'Grbl', exact: true }).click();
        await page.getByText('Choose a port').click();
        await page.getByRole('option', { name: SERIAL_PATH }).click();
        await this.openButton.click();
        await expect(this.closeButton).toBeVisible();
        await expect(this.stateBadge('Idle').or(this.stateBadge('Alarm'))).toBeVisible();
    }

    async disconnect() {
        if (await this.closeButton.isVisible()) {
            await this.closeButton.click();
        }
        await expect(this.openButton).toBeVisible();
    }

    /** Badge showing the controller state, e.g. "Idle". Scoped to the visualizer toolbar. */
    // Scoped to the Visualizer's controller-state badge; an unscoped text match also hit the "Run" button
    stateBadge(name) {
        return this.page.getByTestId('controller-state').filter({ hasText: new RegExp(`^${name}$`) });
    }

    /** Waits for Idle, recovering from an Alarm left over by a previous spec. */
    async ensureIdle() {
        const page = this.page;
        await expect(this.stateBadge('Idle').or(this.stateBadge('Alarm'))).toBeVisible();
        if (await this.stateBadge('Alarm').isVisible()) {
            await this.header('Unlock').click();
        }
        await expect(this.stateBadge('Idle')).toBeVisible();
    }

    /** @param {'X'|'Y'|'Z'} axis @param {'work'|'machine'} kind */
    dro(axis, kind = 'work') {
        return this.page.getByTestId(`dro-${kind}-${axis.toLowerCase()}`);
    }

    /** Current DRO value as a number. */
    async position(axis, kind = 'work') {
        return Number(await this.dro(axis, kind).innerText());
    }

    /** Sends a line through the command input field of the Console widget (its terminal only shows output). */
    async sendConsole(line) {
        const input = this.page.getByTestId('console-input').first();
        await input.fill(line);
        await input.press('Enter');
    }

    /** Puts the work position to 0 on all axes so specs are independent of each other. */
    async resetWorkZero() {
        for (const axis of ['X', 'Y', 'Z']) {
            await this.page.getByRole('button', { name: `Zero out ${axis} work offsets` }).click();
        }
        for (const axis of ['X', 'Y', 'Z']) {
            await expect(this.dro(axis)).toHaveText('0.000');
        }
    }
}

module.exports = { Workspace, SERIAL_PATH, LOCKED_SERIAL_PATH };
