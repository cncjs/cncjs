// @ts-check
const { test, expect } = require('../support/tablet');
const { JogScreen } = require('../support/tablet-jog');
const { ConsoleScreen } = require('../support/tablet-console');

// B17: the jog stays inside the travel in POSITIVE machine space (the machine of the report: MPos > 0, soft limits
// off, homing on), a continuous jog is streamed in short segments and stops at the end, and a jog that was stopped
// does not leave the machine blocked. Runs on the tablet viewports; serial: the specs share one machine.

test.describe.configure({ mode: 'serial' });

/** Sends raw lines through the Console tab, then returns to Jog. */
const sendSettings = async (tablet, lines) => {
    const consoleScreen = new ConsoleScreen(tablet.page);
    await consoleScreen.open(tablet);
    for (const line of lines) {
        await consoleScreen.send(line);
        await tablet.page.waitForTimeout(150);
    }
    await consoleScreen.send('$$');
    await tablet.page.waitForTimeout(400);
};

test('positive machine space: step and continuous jogs stop at the end of the travel', async ({ connectedTablet: tablet }) => {
    test.setTimeout(90000);
    const jog = new JogScreen(tablet);
    await jog.open();
    await sendSettings(tablet, ['$22=1', '$131=300']);
    await jog.open();

    try {
        // Walk to a positive machine position: Y = 40 mm
        await jog.setStep('10');
        for (let i = 0; i < 4; i++) {
            await jog.button('y', 'plus').click();
            await expect(tablet.state('Idle')).toBeVisible();
            await jog.page.waitForTimeout(600);
        }
        const start = await jog.position('y', 'machine');
        expect(start).toBeGreaterThan(30);

        // Continuous Y- for 6 s: it runs towards zero and stops there, never below (it used to run to -1000)
        await jog.setMode('continuous');
        await jog.page.getByTestId('tablet-jog-feed-3000').click();
        await jog.hold('tablet-jog-y-minus', 6000);
        await expect(tablet.state('Idle')).toBeVisible({ timeout: 5000 });
        await jog.page.waitForTimeout(400);
        const end = await jog.position('y', 'machine');
        expect(end).toBeLessThan(start - 5); // it moved
        expect(end).toBeGreaterThanOrEqual(0.05); // and stopped at the end of the travel, with the margin
        expect(end).toBeLessThan(5);

        // A step beyond the end is cut down to what is left
        await jog.setMode('step');
        await jog.setStep('100');
        await jog.button('y', 'plus').click();
        await expect(tablet.state('Idle')).toBeVisible();
        await jog.button('y', 'minus').click();
        await expect(tablet.state('Idle')).toBeVisible({ timeout: 5000 });
        await jog.page.waitForTimeout(300);
        expect(await jog.position('y', 'machine')).toBeGreaterThanOrEqual(0.05);

        await jog.button('y', 'plus').click();
        await expect(tablet.state('Idle')).toBeVisible();
    } finally {
        await sendSettings(tablet, ['$22=0', '$131=200']);
    }
});

test('press and release in quick succession many times: control is never lost', async ({ connectedTablet: tablet }) => {
    test.setTimeout(60000);
    const jog = new JogScreen(tablet);
    await jog.open();
    await jog.setMode('continuous');
    await jog.page.getByTestId('tablet-jog-feed-1000').click();
    for (let i = 0; i < 12; i++) {
        await jog.hold(i % 2 ? 'tablet-jog-x-plus' : 'tablet-jog-x-minus', 60);
        await jog.page.waitForTimeout(40);
    }
    // everything stops, and a normal jog works afterwards
    await expect(tablet.state('Idle')).toBeVisible({ timeout: 8000 });
    await jog.page.waitForTimeout(600);
    const settled = await jog.position('x');
    await jog.page.waitForTimeout(600);
    expect(await jog.position('x')).toBe(settled);
    await jog.setMode('step');
    await jog.setStep('1');
    const before = await jog.position('x');
    await jog.button('x', 'plus').click();
    await expect(jog.dro('x')).toHaveText((before + 1).toFixed(3), { timeout: 8000 });
    await jog.button('x', 'minus').click();
    await expect(tablet.state('Idle')).toBeVisible();
});
