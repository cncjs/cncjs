// @ts-check
const { expect } = require('@playwright/test');
const { Workspace } = require('./app');

/** Page object for the tablet Console screen. */
class ConsoleScreen {
    /** @param {import('@playwright/test').Page} page */
    constructor(page) {
        this.page = page;
        this.screen = page.getByTestId('tablet-screen-console');
        this.log = page.getByTestId('tablet-console-log');
        this.input = page.getByTestId('tablet-console-input');
        this.sendButton = page.getByTestId('tablet-console-send');
        this.prev = page.getByTestId('tablet-console-history-prev');
        this.next = page.getByTestId('tablet-console-history-next');
        this.historyButton = page.getByTestId('tablet-console-history-open');
        this.historySheet = page.getByTestId('tablet-console-history-sheet');
        this.blockedHint = page.getByTestId('tablet-console-blocked');
        this.clearButton = page.getByTestId('tablet-console-clear');
        this.confirm = page.getByTestId('tablet-console-confirm');
    }

    /** Opens the Console tab. @param {import('./tablet').Tablet} tablet */
    async open(tablet) {
        await tablet.tab('console').click();
        await expect(this.screen).toBeVisible();
    }

    chip(id) {
        return this.page.getByTestId(`tablet-console-chip-${id}`);
    }

    /** Log lines of one kind: sent, ok, recv, error, alarm, info, system. */
    lines(kind) {
        return this.log.locator(`[data-kind="${kind}"]`);
    }

    async send(line) {
        await this.input.fill(line);
        await this.sendButton.click();
    }
}

/**
 * Starts a slow G-code job from a second desktop-UI context (the tablet has no way to load a file in this
 * step). Resolves once the machine runs. `finish()` pauses and stops it and closes the context.
 * @param {import('@playwright/test').Browser} browser
 */
async function startSlowJob(browser) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US' });
    const page = await context.newPage();
    const ws = new Workspace(page);
    await ws.goto();
    await ws.connect();
    // 2 x 20 mm at 60 mm/min: about 40 s, plenty for a spec.
    const gcode = 'G21 G90\nG1 X20 F60\nG1 X0\nM2\n';
    // The name is unique: the server keeps uploaded files and asks before overwriting one.
    await page.locator('input[type="file"]').first().setInputFiles({
        name: `slow-${Date.now()}.nc`, mimeType: 'text/plain', buffer: Buffer.from(gcode)
    });
    const run = page.getByRole('button', { name: 'Run', exact: true });
    await expect(run).toBeEnabled();
    await run.click();
    await expect(page.getByTestId('controller-state')).toHaveText('Run');
    return {
        async finish() {
            const state = page.getByTestId('controller-state');
            await page.getByRole('button', { name: 'Pause', exact: true }).click();
            await expect(state).toHaveText('Hold');
            await page.getByRole('button', { name: 'Stop', exact: true }).click();
            await expect(state).toHaveText(/^(Idle|Alarm)$/);
            if ((await state.textContent()) === 'Alarm') {
                await ws.header('Unlock').click();
            }
            await expect(state).toHaveText('Idle');
            await context.close();
        }
    };
}

module.exports = { ConsoleScreen, startSlowJob };
