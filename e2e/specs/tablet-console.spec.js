// @ts-check
const { test: base, expect } = require('../support/tablet');
const { ConsoleScreen, startSlowJob } = require('../support/tablet-console');

// Runs on the tablet viewports only. Everything is driven through the tablet Console screen; the second
// desktop context is used only to load and start a job, which the tablet cannot do yet.

const test = base.extend({
    cons: async ({ connectedTablet, page }, use) => {
        const cons = new ConsoleScreen(page);
        await cons.open(connectedTablet);
        await use(cons);
        // leave the machine Idle and back at X0, whatever the test did
        await connectedTablet.ensureIdle();
        await cons.send('G0 X0');
        await expect(connectedTablet.state('Idle')).toBeVisible();
    }
});

test('G0 X10 shows the sent line, ok, and moves the machine', async ({ cons, connectedTablet: tablet, page }) => {
    // Work offsets differ between specs, so compare machine positions instead of expecting absolute values.
    // Position from a status report taken while the report says Idle (the shell pill can lag a move's end).
    const machineX = async () => {
        let x = NaN;
        await expect(async () => {
            const before = await cons.lines('recv').count();
            await cons.chip('status').click();
            await expect(cons.lines('recv')).toHaveCount(before + 1, { timeout: 2000 });
            const text = await cons.lines('recv').last().innerText();
            const match = /^<Idle\|MPos:(-?[\d.]+),/.exec(text);
            expect(match, `Idle status report in "${text}"`).not.toBeNull();
            x = Number(match[1]);
        }).toPass({ timeout: 15000 });
        return x;
    };
    // earlier specs may have left the machine in G91: start in absolute mode
    await cons.clearButton.click(); // the connect-time `$$` may still be arriving
    await cons.send('G90');
    await cons.send('G0 X0');
    await expect(tablet.state('Idle')).toBeVisible();
    await cons.send('G0 X20');
    await expect(cons.lines('ok').last()).toBeVisible();
    await expect(tablet.state('Idle')).toBeVisible({ timeout: 15000 });
    const start = await machineX();

    await cons.send('G1 X10 F300');
    await expect(cons.lines('sent').filter({ hasText: 'G1 X10 F300' })).toBeVisible();
    await expect(cons.input).toHaveValue('');
    // 10 mm at 300 mm/min takes 2 s: the shell pill goes through Run back to Idle
    await expect(tablet.state('Run')).toBeVisible();
    await expect(tablet.state('Idle')).toBeVisible({ timeout: 10000 });
    expect(await machineX()).toBeCloseTo(start - 10, 2);
    await tablet.expectNoHorizontalOverflow();
    await expect(page.getByTestId('tablet-console-log')).toBeVisible();
});

test('$$ shows the settings, errors are highlighted', async ({ cons }) => {
    await cons.clearButton.click();
    await cons.chip('settings').click();
    await expect(cons.lines('recv').filter({ hasText: /^\$110=/ })).toBeVisible();
    await expect(cons.lines('sent').filter({ hasText: '$$' })).toBeVisible();

    await cons.send('$999');
    await expect(cons.lines('error').first()).toBeVisible();
});

test('history: up/down recall, the history sheet, persistence per device', async ({ cons, page }) => {
    await cons.send('$G');
    await cons.send('$#');
    await expect(cons.prev).not.toHaveAttribute('aria-disabled', 'true');
    await cons.input.fill('draft');
    await cons.prev.click();
    await expect(cons.input).toHaveValue('$#');
    await cons.prev.click();
    await expect(cons.input).toHaveValue('$G');
    await cons.next.click();
    await expect(cons.input).toHaveValue('$#');
    await cons.next.click();
    await expect(cons.input).toHaveValue('draft');
    await expect(cons.next).toHaveAttribute('aria-disabled', 'true');

    await cons.historyButton.click();
    await expect(cons.historySheet).toBeVisible();
    await expect(page.getByTestId('tablet-console-history-item-0')).toContainText('$#');
    await expect(page.getByTestId('tablet-console-history-item-1')).toContainText('$G');
    await page.getByTestId('tablet-console-history-item-1').click();
    await expect(cons.historySheet).toBeHidden();
    await expect(cons.input).toHaveValue('$G');

    const stored = await page.evaluate(() => window.localStorage.getItem('cncjs.tablet.console.history'));
    expect(JSON.parse(stored)).toEqual(expect.arrayContaining(['$G', '$#']));
});

test('G0 X0 Y0 asks for confirmation, favourites are saved per device', async ({ cons, connectedTablet: tablet, page }) => {
    await cons.clearButton.click();
    await cons.chip('origin').click();
    await expect(cons.confirm).toBeVisible();
    await page.getByTestId('tablet-console-confirm-cancel').click();
    await expect(cons.confirm).toBeHidden();
    await expect(cons.lines('sent')).toHaveCount(0);

    await cons.chip('origin').click();
    await page.getByTestId('tablet-console-confirm-confirm').click();
    await expect(cons.lines('sent').filter({ hasText: 'G0 X0 Y0' })).toBeVisible();
    await expect(tablet.state('Idle')).toBeVisible();

    // favourites
    await cons.input.fill('G4 P0.1');
    await page.getByTestId('tablet-console-favourite-add').click();
    const favourite = page.getByTestId('tablet-console-favourite-0');
    await expect(favourite).toContainText('G4 P0.1');
    await page.reload();
    await tablet.state('Idle').waitFor();
    await cons.open(tablet);
    await expect(favourite).toContainText('G4 P0.1');
    await favourite.click();
    await expect(cons.lines('sent').filter({ hasText: 'G4 P0.1' })).toBeVisible();

    await page.getByTestId('tablet-console-favourites-edit').click();
    await page.getByTestId('tablet-console-favourite-remove-0').click();
    await expect(favourite).toHaveCount(0);
});

test('auto-scroll pauses when scrolled up, jump to latest resumes it', async ({ cons, connectedTablet: tablet, page }) => {
    for (let i = 0; i < 4; i++) {
        await cons.chip('settings').click();
    }
    await expect(cons.log).toHaveAttribute('data-following', 'true');
    await cons.log.evaluate((el) => {
        el.scrollTop = 0;
    });
    await expect(cons.log).toHaveAttribute('data-following', 'false');
    const jump = page.getByTestId('tablet-console-jump');
    await expect(jump).toBeVisible();

    // output from elsewhere (the soft reset prints the Grbl banner) does not move the view
    await tablet.resetButton.click();
    await expect(jump).toContainText(/new/);
    expect(await cons.log.evaluate((el) => el.scrollTop)).toBeLessThan(5);
    await jump.click();
    await expect(cons.log).toHaveAttribute('data-following', 'true');
    await expect(jump).toBeHidden();
});

test('output is collected while the screen is hidden', async ({ cons, connectedTablet: tablet }) => {
    await cons.clearButton.click();
    await cons.chip('parser').click();
    await expect(cons.lines('sent')).toHaveCount(1);
    await tablet.tab('jog').click();
    await expect(cons.screen).toBeHidden();
    await tablet.tab('console').click();
    await expect(cons.lines('recv').filter({ hasText: /^\[GC:/ })).toBeVisible();
});

test('input and chips are disabled while a job runs, ? stays available', async ({ cons, connectedTablet: tablet, browser }) => {
    const job = await startSlowJob(browser);
    try {
        await expect(tablet.state('Run')).toBeVisible();
        await expect(cons.blockedHint).toContainText('Pause the job to send commands');
        await expect(cons.input).toBeDisabled();
        await expect(cons.sendButton).toHaveAttribute('aria-disabled', 'true');
        await expect(cons.chip('settings')).toHaveAttribute('aria-disabled', 'true');
        await expect(cons.chip('unlock')).toHaveAttribute('aria-disabled', 'true');
        await expect(cons.chip('status')).not.toHaveAttribute('aria-disabled', 'true');
        await cons.chip('status').click();
        await expect(cons.lines('sent').filter({ hasText: '?' }).first()).toBeVisible();
        // the program's own lines do not flood the log
        await expect(cons.lines('sent').filter({ hasText: 'G1 X20' })).toHaveCount(0);
    } finally {
        await job.finish();
    }
    await expect(cons.blockedHint).toBeHidden();
    await expect(cons.input).toBeEnabled();
    await tablet.ensureIdle();
});

test('Reset raises the alarm, the $X chip returns to Idle', async ({ cons, connectedTablet: tablet }) => {
    await cons.send('G1 X20 F60');
    await expect(tablet.state('Run')).toBeVisible();
    await tablet.resetButton.click();
    await expect(tablet.state('Alarm')).toBeVisible();
    await expect(cons.chip('origin')).toHaveAttribute('aria-disabled', 'true'); // no motion in Alarm
    await cons.chip('unlock').click();
    await expect(tablet.state('Idle')).toBeVisible();
    await expect(cons.lines('sent').filter({ hasText: '$X' })).toBeVisible();
});

test('the input is configured for touch keyboards and the layout has no overflow', async ({ cons, connectedTablet: tablet }) => {
    await expect(cons.input).toHaveAttribute('autocapitalize', 'off');
    await expect(cons.input).toHaveAttribute('autocorrect', 'off');
    await expect(cons.input).toHaveAttribute('spellcheck', 'false');
    await expect(cons.input).toHaveAttribute('enterkeyhint', 'send');
    for (const locator of [cons.input, cons.sendButton, cons.chip('settings'), cons.prev]) {
        const box = await locator.boundingBox();
        expect(box && box.height).toBeGreaterThanOrEqual(48);
    }
    await tablet.expectNoHorizontalOverflow();
});

// Review screenshots, on demand: `E2E_SCREENSHOTS=1 yarn e2e e2e/specs/tablet-console.spec.js -g screenshots`.
// Output: e2e/artifacts/cockpit-console/<project>-<light|dark>-<shot>.png (Playwright wipes e2e/artifacts at the start of a run).
for (const colorMode of ['light', 'dark']) {
    test(`screenshots ${colorMode}`, async ({ tablet, page, browser }, testInfo) => {
        test.skip(!process.env.E2E_SCREENSHOTS, 'screenshots are produced on demand');
        const path = require('path');
        const shot = async (name) => {
            await page.waitForTimeout(500);
            await page.screenshot({ path: path.join(__dirname, '..', 'artifacts', 'cockpit-console', `${testInfo.project.name}-${colorMode}-${name}.png`) });
        };
        await tablet.goto({ colorMode });
        await tablet.connect();
        await tablet.ensureIdle();
        const cons = new ConsoleScreen(page);
        await cons.open(tablet);

        await cons.send('$$');
        await expect(cons.lines('recv').filter({ hasText: /^\$132=/ })).toBeVisible();
        await cons.send('$G');
        await cons.send('$999');
        await expect(cons.lines('error').first()).toBeVisible();
        await cons.input.fill('G0 X10');
        await shot('idle-output');

        await cons.historyButton.click();
        await expect(cons.historySheet).toBeVisible();
        await shot('history');
        await page.getByTestId('tablet-sheet-close').click();

        const job = await startSlowJob(browser);
        await expect(tablet.state('Run')).toBeVisible();
        await expect(cons.blockedHint).toBeVisible();
        await shot('disabled-during-job');
        await job.finish();
        await tablet.ensureIdle();

        // German idle state, to check for overflow.
        await page.goto('/?lang=de&ui=tablet');
        await expect(tablet.root).toBeVisible();
        await cons.open(tablet);
        await cons.input.fill('G0 X10');
        await shot('idle-de');
    });
}
