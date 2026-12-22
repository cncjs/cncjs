// @ts-check
const base = require('@playwright/test');
const { Workspace, SERIAL_PATH } = require('./app');

const { expect } = base;

/**
 * Page object for the tablet UI (`#/tablet`). Test ids follow `tablet-<screen>-<thing>`;
 * shell parts use `tablet-shell-<thing>` (see docs/tablet-ui.md).
 */
class Tablet {
    /** @param {import('@playwright/test').Page} page */
    constructor(page) {
        this.page = page;
        this.root = page.getByTestId('tablet-root');
        this.pill = page.getByTestId('tablet-shell-state');
        this.connectionButton = page.getByTestId('tablet-shell-connection');
        this.connectSheet = page.getByTestId('tablet-connect-sheet');
        this.menuSheet = page.getByTestId('tablet-menu-sheet');
        this.feedHoldButton = page.getByTestId('tablet-shell-feedhold');
        this.resumeButton = page.getByTestId('tablet-shell-resume');
        this.resetButton = page.getByTestId('tablet-shell-reset');
        this.alarmBanner = page.getByTestId('tablet-shell-alarm-banner');
        this.unlockButton = page.getByTestId('tablet-shell-unlock');
    }

    /** Opens the tablet UI for this device (`?ui=tablet` stores the mode and redirects). */
    async goto({ colorMode, lang = 'en' } = {}) {
        if (colorMode) {
            await this.page.addInitScript((mode) => {
                try {
                    window.localStorage.setItem('cncjs.tablet.colorMode', mode);
                } catch (e) { /* storage unavailable */ }
            }, colorMode);
        }
        await this.page.goto(`/?lang=${lang}&ui=tablet`);
        await expect(this.page).toHaveURL(/#\/tablet$/);
        await expect(this.root).toBeVisible();
    }

    tab(name) {
        return this.page.getByTestId(`tablet-shell-tab-${name}`);
    }

    screen(name) {
        return this.page.getByTestId(`tablet-screen-${name}`);
    }

    /** The state pill with exactly this label (e.g. "Idle"). */
    state(name) {
        return this.pill.filter({ hasText: new RegExp(`^${name}`) });
    }

    async openConnectSheet() {
        await this.connectionButton.click();
        await expect(this.connectSheet).toBeVisible();
    }

    /** Opens the simulator port as Grbl through the connect sheet (idempotent). */
    async connect() {
        await expect(this.connectionButton).toBeVisible();
        if (await this.connectionButton.getAttribute('data-connected') === 'true') {
            return;
        }
        await this.openConnectSheet();
        await this.connectSheet.getByTestId('tablet-connect-port').and(this.page.locator(`[data-port="${SERIAL_PATH}"]`)).click();
        await this.connectSheet.getByTestId('tablet-connect-open').click();
        await expect(this.connectSheet).toBeHidden();
        await expect(this.state('Idle').or(this.state('Alarm'))).toBeVisible();
    }

    /** Recovers from a leftover Alarm and waits for Idle. */
    async ensureIdle() {
        await expect(this.state('Idle').or(this.state('Alarm'))).toBeVisible();
        if (await this.state('Alarm').isVisible()) {
            await this.unlockButton.click();
        }
        await expect(this.state('Idle')).toBeVisible();
    }

    async openMenu() {
        await this.page.getByTestId('tablet-shell-menu').click();
        await expect(this.menuSheet).toBeVisible();
    }

    /** Sets the per-device color mode through the menu. @param {'auto'|'light'|'dark'} mode */
    async setColorMode(mode) {
        await this.openMenu();
        await this.page.getByTestId(`tablet-menu-color-${mode}`).click();
        await this.page.getByTestId('tablet-sheet-close').click();
        await expect(this.menuSheet).toBeHidden();
    }

    /** Fails when the page scrolls horizontally. */
    async expectNoHorizontalOverflow() {
        const { scrollWidth, innerWidth } = await this.page.evaluate(() => ({
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth
        }));
        expect(scrollWidth, 'no horizontal page overflow').toBeLessThanOrEqual(innerWidth + 1);
    }
}

/**
 * Drives the machine from a second browser context running the desktop UI (its console widget sends
 * G-code). Needed until the tablet Console screen exists; the contexts only share the server.
 */
class MotionDriver {
    /** @param {Workspace} ws */
    constructor(ws) {
        this.ws = ws;
    }

    /** Relative move in X at `feed` mm/min; leaves the modal distance mode absolute again. */
    async moveRelativeX(distance, feed) {
        await this.ws.sendConsole(`G91 G1 X${distance} F${feed}`);
        await this.ws.sendConsole('G90');
    }
}

const test = base.test.extend({
    tablet: async ({ page }, use) => {
        await use(new Tablet(page));
    },
    connectedTablet: async ({ tablet }, use) => {
        await tablet.goto();
        await tablet.connect();
        await tablet.ensureIdle();
        await use(tablet);
    },
    motionDriver: async ({ browser }, use) => {
        const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US' });
        const page = await context.newPage();
        const ws = new Workspace(page);
        await ws.goto();
        await ws.connect(); // attaches this second client to the port the tablet opened
        await use(new MotionDriver(ws));
        await context.close();
    }
});

module.exports = { test, expect, Tablet, MotionDriver };
