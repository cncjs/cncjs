// @ts-check
const { test, expect, Tablet } = require('../support/tablet');
const { JogScreen } = require('../support/tablet-jog');

// Runs on the tablet viewports (portrait 800x1280, landscape 1280x800). Serial: the specs share one machine.

test.describe.configure({ mode: 'serial' });

test('step jog X+ 1 mm moves work X to 1.000, X- brings it back', async ({ connectedTablet: tablet }) => {
    const jog = new JogScreen(tablet);
    await jog.open();
    await jog.setStep('1');
    await jog.button('x', 'plus').click();
    await expect(jog.dro('x')).toHaveText('1.000');
    await expect(tablet.state('Idle')).toBeVisible();
    await jog.button('x', 'minus').click();
    await expect(jog.dro('x')).toHaveText('0.000');
    await expect(tablet.state('Idle')).toBeVisible();
    await tablet.expectNoHorizontalOverflow();
});

test('Z and Y step jogs use their own axis; machine position is shown too', async ({ connectedTablet: tablet }) => {
    const jog = new JogScreen(tablet);
    await jog.open();
    await jog.setStep('1');
    await jog.button('y', 'plus').click();
    await expect(jog.dro('y')).toHaveText('1.000');
    await jog.button('z', 'minus').click();
    await expect(jog.dro('z')).toHaveText('-1.000');
    await expect(jog.dro('x')).toHaveText('0.000');
    await expect(jog.dro('y', 'machine')).toBeVisible();
    // one at a time: the simulator plans every jog from the position at parse time
    await jog.button('y', 'minus').click();
    await expect(jog.dro('y')).toHaveText('0.000');
    await expect(tablet.state('Idle')).toBeVisible();
    await jog.button('z', 'plus').click();
    await expect(jog.dro('z')).toHaveText('0.000');
});

test('continuous jog moves while held and stops when released', async ({ connectedTablet: tablet }) => {
    const jog = new JogScreen(tablet);
    await jog.open();
    await jog.setMode('continuous');
    await expect(jog.page.getByTestId('tablet-jog-step')).toHaveCount(0);

    await jog.page.getByTestId('tablet-jog-feed-1000').click();

    // hold ~800 ms, sampling the DRO while the finger is down (status reports lag the motion by ~300 ms)
    let farthest = 0;
    const box = await jog.page.getByTestId('tablet-jog-y-plus').boundingBox();
    await jog.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await jog.page.mouse.down();
    for (let i = 0; i < 8; i++) {
        await jog.page.waitForTimeout(100);
        farthest = Math.max(farthest, await jog.position('y'));
    }
    await jog.page.mouse.up();
    expect(farthest).toBeGreaterThan(0.5); // it moved while held
    expect(farthest).toBeLessThan(40); // 800 ms at 1000 mm/min

    // it stopped in place: the state returns to Idle and the DRO no longer changes. The simulator cancels like real
    // Grbl (no snap back to the jog start), so the final position is at or beyond the last sample (reports lag).
    await expect(tablet.state('Idle')).toBeVisible({ timeout: 3000 });
    await jog.page.waitForTimeout(500);
    const settled = await jog.position('y');
    await jog.page.waitForTimeout(700);
    expect(await jog.position('y')).toBe(settled);
    expect(settled).toBeGreaterThanOrEqual(farthest - 0.01);
    expect(settled).toBeLessThan(farthest + 12); // about 300 ms of lag at 1000 mm/min, not the 166 mm target
    await jog.page.getByTestId('tablet-jog-feed-2000').click();
    await jog.setMode('step');
});

test('holding Y+ for 1.5 s keeps moving (no travel cap) and releasing stops it', async ({ connectedTablet: tablet }) => {
    const jog = new JogScreen(tablet);
    await jog.open();
    await jog.setMode('continuous');
    await expect(jog.page.getByTestId('tablet-jog-hint')).toContainText('Hold a button');
    await jog.page.getByTestId('tablet-jog-feed-1000').click();

    let farthest = 0;
    const box = await jog.button('y', 'plus').boundingBox();
    await jog.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await jog.page.mouse.down();
    for (let i = 0; i < 15; i++) {
        await jog.page.waitForTimeout(100);
        farthest = Math.max(farthest, await jog.position('y'));
    }
    await jog.page.mouse.up();
    expect(farthest).toBeGreaterThan(8); // still moving after 1.5 s: no travel cap, no "hold again"
    await expect(jog.page.getByText('Release and hold again')).toHaveCount(0);

    await expect(tablet.state('Idle')).toBeVisible({ timeout: 3000 });
    await jog.page.waitForTimeout(500);
    const settled = await jog.position('y');
    await jog.page.waitForTimeout(700);
    expect(await jog.position('y')).toBe(settled);
    expect(settled).toBeLessThan(40);
    await jog.page.getByTestId('tablet-jog-feed-2000').click();
    await jog.setMode('step');
});

test('a frozen client stops the jog on the server within about half a second', async ({ connectedTablet: tablet, browser }) => {
    const jog = new JogScreen(tablet);
    await jog.open();
    await jog.setMode('continuous');
    await jog.page.getByTestId('tablet-jog-feed-1000').click();

    // A second client only observes the machine (the state pill of the shell)
    const observerContext = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'en-US', hasTouch: true });
    try {
        const observer = new Tablet(await observerContext.newPage());
        await observer.goto();
        await observer.connect();
        await observer.ensureIdle();

        const box = await jog.button('y', 'plus').boundingBox();
        await jog.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await jog.page.mouse.down();
        await expect(observer.state('Jog')).toBeVisible({ timeout: 3000 });

        // Freeze the JavaScript thread of the tablet page: no more heartbeats, the socket stays open
        const cdp = await jog.page.context().newCDPSession(jog.page);
        await cdp.send('Debugger.enable');
        const frozenAt = Date.now();
        await cdp.send('Debugger.pause');
        await expect(observer.state('Idle')).toBeVisible({ timeout: 2000 });
        const stoppedAfter = Date.now() - frozenAt;
        expect(stoppedAfter, 'server cancelled the jog without help from the frozen client').toBeLessThan(1500);

        // Still frozen for 1.5 more seconds: the machine must stay Idle
        await observer.page.waitForTimeout(1500);
        await expect(observer.state('Idle')).toBeVisible();

        await cdp.send('Debugger.resume');
        await cdp.send('Debugger.disable');
        await jog.page.mouse.up();
        await expect(tablet.state('Idle')).toBeVisible();
    } finally {
        await observerContext.close();
    }
    await jog.page.getByTestId('tablet-jog-feed-2000').click();
    await jog.setMode('step');
});

test('closing the page mid-hold (socket disconnect) stops the jog', async ({ connectedTablet: tablet, browser }) => {
    const jog = new JogScreen(tablet);
    await jog.open();
    await jog.setMode('continuous');
    await jog.page.getByTestId('tablet-jog-feed-1000').click();

    const observerContext = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'en-US', hasTouch: true });
    try {
        const observer = new Tablet(await observerContext.newPage());
        await observer.goto();
        await observer.connect();
        await observer.ensureIdle();

        const box = await jog.button('y', 'plus').boundingBox();
        await jog.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await jog.page.mouse.down();
        await expect(observer.state('Jog')).toBeVisible({ timeout: 3000 });
        await jog.page.close({ runBeforeUnload: false });
        await expect(observer.state('Idle')).toBeVisible({ timeout: 2000 });
        await observer.page.waitForTimeout(800);
        await expect(observer.state('Idle')).toBeVisible();
    } finally {
        await observerContext.close();
    }
});

test('zero X sets the work offset, go to zero moves back (Z asks first)', async ({ connectedTablet: tablet }) => {
    const jog = new JogScreen(tablet);
    await jog.open();
    await jog.setStep('10');
    await jog.button('x', 'plus').click();
    await expect(jog.dro('x')).toHaveText('10.000');

    const machineX = await jog.position('x', 'machine');
    await jog.zero('x');
    expect(await jog.position('x', 'machine')).toBe(machineX); // only the offset changed

    await jog.button('x', 'minus').click();
    await expect(jog.dro('x')).toHaveText('-10.000');
    await jog.page.getByTestId('tablet-jog-goto-x').click(); // X needs no confirmation
    await expect(jog.dro('x')).toHaveText('0.000', { timeout: 10000 });
    await expect(tablet.state('Idle')).toBeVisible();

    // Z: confirmation, cancel keeps the position
    await jog.setStep('1');
    await jog.button('z', 'plus').click();
    await expect(jog.dro('z')).toHaveText('1.000');
    await jog.page.getByTestId('tablet-jog-goto-z').click();
    await expect(jog.page.getByTestId('tablet-jog-confirm-goto-z')).toBeVisible();
    await jog.page.getByTestId('tablet-jog-confirm-goto-z-cancel').click();
    await expect(jog.page.getByTestId('tablet-jog-confirm-goto-z')).toBeHidden();
    await expect(jog.dro('z')).toHaveText('1.000');
    await jog.page.getByTestId('tablet-jog-goto-z').click();
    await jog.page.getByTestId('tablet-jog-confirm-goto-z-confirm').click();
    await expect(jog.dro('z')).toHaveText('0.000', { timeout: 10000 });
    await expect(tablet.state('Idle')).toBeVisible();
});

test('zero all asks for confirmation', async ({ connectedTablet: tablet }) => {
    const jog = new JogScreen(tablet);
    await jog.open();
    await jog.setStep('1');
    await jog.button('x', 'plus').click();
    await expect(jog.dro('x')).toHaveText('1.000');
    await expect(tablet.state('Idle')).toBeVisible();
    await jog.button('y', 'plus').click();
    await expect(jog.dro('y')).toHaveText('1.000');
    await jog.page.getByTestId('tablet-jog-zero-all').click();
    await jog.page.getByTestId('tablet-jog-confirm-zero-all-cancel').click();
    await expect(jog.dro('x')).toHaveText('1.000');
    await jog.page.getByTestId('tablet-jog-zero-all').click();
    await jog.page.getByTestId('tablet-jog-confirm-zero-all-confirm').click();
    for (const axis of ['x', 'y', 'z']) {
        await expect(jog.dro(axis)).toHaveText('0.000');
    }
});

test('step, feed, mode and the work/machine toggle are remembered on this device', async ({ connectedTablet: tablet, page }) => {
    const jog = new JogScreen(tablet);
    await jog.open();
    await jog.setStep('10');
    await page.getByTestId('tablet-jog-feed-500').click();
    await page.getByTestId('tablet-jog-primary-machine').click();
    await page.reload();
    await expect(tablet.connectionButton).toHaveAttribute('data-connected', 'true');
    await expect(page.getByTestId('tablet-jog-step-10')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('tablet-jog-feed-500')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('tablet-jog-primary-machine')).toHaveAttribute('aria-checked', 'true');
    await page.getByTestId('tablet-jog-primary-work').click();
    await page.getByTestId('tablet-jog-feed-2000').click();
});

test('jog controls are disabled during Alarm and come back after Unlock; Stop stays enabled', async ({ connectedTablet: tablet, motionDriver }) => {
    const jog = new JogScreen(tablet);
    await jog.open();
    await motionDriver.moveRelativeX(20, 60); // slow: 20 s
    await expect(tablet.state('Run')).toBeVisible();
    await expect(jog.button('x', 'plus')).toHaveAttribute('aria-disabled', 'true');
    await expect(jog.reason).toContainText('program is running');

    await tablet.resetButton.click();
    await expect(tablet.state('Alarm')).toBeVisible();
    for (const [axis, sign] of [['x', 'plus'], ['x', 'minus'], ['y', 'plus'], ['y', 'minus'], ['z', 'plus'], ['z', 'minus']]) {
        await expect(jog.button(axis, sign)).toHaveAttribute('aria-disabled', 'true');
    }
    await expect(jog.page.getByTestId('tablet-jog-zero-x')).toHaveAttribute('aria-disabled', 'true');
    await expect(jog.page.getByTestId('tablet-jog-goto-x')).toHaveAttribute('aria-disabled', 'true');
    await expect(jog.page.getByTestId('tablet-jog-zero-all')).toHaveAttribute('aria-disabled', 'true');
    await expect(jog.reason).toContainText('Alarm');
    await expect(jog.stop).not.toHaveAttribute('aria-disabled', 'true');

    await tablet.unlockButton.click();
    await expect(tablet.state('Idle')).toBeVisible();
    await expect(jog.button('x', 'plus')).not.toHaveAttribute('aria-disabled', 'true');
    await expect(jog.reason).toHaveCount(0);
});

test('jog controls are disabled when not connected', async ({ tablet }) => {
    await tablet.goto();
    await expect(tablet.state('Offline')).toBeVisible();
    const jog = new JogScreen(tablet);
    await expect(jog.screen).toBeVisible();
    await expect(jog.button('x', 'plus')).toHaveAttribute('aria-disabled', 'true');
    await expect(jog.reason).toContainText('Not connected');
    await expect(jog.dro('x')).toHaveText('--.---');
});

test('layout: targets are at least 48 px, no overflow, pad on the right in landscape', async ({ connectedTablet: tablet, page }) => {
    const jog = new JogScreen(tablet);
    await jog.open();
    for (const id of ['x-plus', 'x-minus', 'y-plus', 'y-minus', 'z-plus', 'z-minus', 'stop', 'zero-x', 'goto-z', 'zero-all']) {
        const box = await page.getByTestId(`tablet-jog-${id}`).boundingBox();
        expect(box && box.height, id).toBeGreaterThanOrEqual(48);
        expect(box && box.width, id).toBeGreaterThanOrEqual(48);
    }
    await tablet.expectNoHorizontalOverflow();
    const dro = await page.getByTestId('tablet-jog-dro').boundingBox();
    const pad = await page.getByTestId('tablet-jog-pad').boundingBox();
    const viewport = page.viewportSize();
    expect(dro && pad && viewport).toBeTruthy();
    if (viewport && viewport.width > viewport.height) {
        expect(pad.x).toBeGreaterThan(dro.x + dro.width - 1);
    } else {
        expect(pad.y).toBeGreaterThan(dro.y + dro.height - 1);
    }
    expect(pad.y + pad.height).toBeLessThanOrEqual(viewport.height);

    // every pad button (and Stop) is fully visible without scrolling, above the shell's control bar, in both modes.
    // Landscape: the control bar is a dock under the screen. Portrait: Feed Hold / Reset sit in the nav rail, so the
    // screen may use the full height.
    const landscape = viewport.width > viewport.height;
    const barTop = landscape ? (await tablet.feedHoldButton.boundingBox()).y : viewport.height;
    for (const mode of ['step', 'continuous']) {
        await jog.setMode(mode);
        for (const id of ['x-plus', 'x-minus', 'y-plus', 'y-minus', 'z-plus', 'z-minus', 'stop']) {
            const box = await page.getByTestId(`tablet-jog-${id}`).boundingBox();
            expect(box, `${mode} ${id}`).toBeTruthy();
            expect(box.x, `${mode} ${id} left`).toBeGreaterThanOrEqual(0);
            expect(box.y, `${mode} ${id} top`).toBeGreaterThanOrEqual(0);
            expect(box.x + box.width, `${mode} ${id} right`).toBeLessThanOrEqual(viewport.width);
            expect(box.y + box.height, `${mode} ${id} bottom above control bar`).toBeLessThanOrEqual(barTop);
            expect(box.height, `${mode} ${id} height`).toBeGreaterThanOrEqual(72);
            expect(box.width, `${mode} ${id} width`).toBeGreaterThanOrEqual(72);
        }
    }
    await jog.setMode('step');

    // Idle: nothing in the Jog screen scrolls (neither the screen nor a column), in both orientations.
    const scrollers = await page.getByTestId('tablet-jog-screen').evaluate((root) => [root, ...root.querySelectorAll('*')]
        .filter((el) => /(auto|scroll)/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight + 1)
        .map((el) => `${el.className}: ${el.scrollHeight} > ${el.clientHeight}`));
    expect(scrollers, 'no scrolling in Idle').toEqual([]);
});

// Review screenshots, on demand only: `E2E_SCREENSHOTS=1 yarn e2e e2e/specs/tablet-jog.spec.js -g screenshots`.
// Output: e2e/artifacts/tablet-jog/<project>-<light|dark>-<shot>.png (Playwright wipes e2e/artifacts at the start of a run).
for (const colorMode of ['light', 'dark']) {
    test(`screenshots ${colorMode}`, async ({ tablet, page, motionDriver }, testInfo) => {
        test.skip(!process.env.E2E_SCREENSHOTS, 'screenshots are produced on demand');
        const path = require('path');
        const shot = async (name) => {
            await page.waitForTimeout(500);
            await page.screenshot({ path: path.join(__dirname, '..', 'artifacts', 'tablet-jog', `${testInfo.project.name}-${colorMode}-${name}.png`) });
        };
        await tablet.goto({ colorMode });
        await tablet.connect();
        await tablet.ensureIdle();
        const jog = new JogScreen(tablet);
        await jog.open();
        await jog.setStep('1');
        await jog.button('x', 'plus').click();
        await expect(jog.dro('x')).toHaveText('1.000');
        await expect(tablet.state('Idle')).toBeVisible();
        await shot('idle');

        await jog.setStep('10');
        await shot('step-10');

        await jog.setMode('continuous');
        await page.getByTestId('tablet-jog-feed-1000').click();
        const box = await jog.button('y', 'plus').boundingBox();
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        await expect(tablet.state('Jog')).toBeVisible();
        await shot('continuous-jog');
        await page.mouse.up();
        await expect(tablet.state('Idle')).toBeVisible({ timeout: 3000 });
        await jog.setMode('step');

        await motionDriver.moveRelativeX(20, 60);
        await expect(tablet.state('Run')).toBeVisible();
        await tablet.resetButton.click();
        await expect(tablet.alarmBanner).toBeVisible();
        await shot('disabled-alarm');
        await tablet.unlockButton.click();
        await expect(tablet.state('Idle')).toBeVisible();
    });
}
