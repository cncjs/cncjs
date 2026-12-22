// @ts-check
const fs = require('fs');
const { test: base, expect } = require('../support/tablet');
const { FILES_DIR } = require('../support/test');
const { RunScreen, writeLongProgram } = require('../support/tablet-run');

// G-code simulation on the Run screen: a visual dry run in the preview that never talks to the machine.
// Runs on the landscape, portrait and small tablet projects.
const test = base.extend({
    cleanFiles: [async ({}, use) => { // eslint-disable-line no-empty-pattern
        fs.rmSync(FILES_DIR, { recursive: true, force: true });
        fs.mkdirSync(FILES_DIR, { recursive: true });
        await use();
    }, { auto: true }],
    consoleErrors: async ({ page }, use) => {
        const errors = [];
        page.on('console', (msg) => {
            if (msg.type() === 'error') {
                errors.push(msg.text());
            }
        });
        page.on('pageerror', (err) => errors.push(String(err)));
        await use(errors);
    },
    run: async ({ connectedTablet }, use) => {
        const run = new RunScreen(connectedTablet);
        await run.show();
        await run.unloadIfLoaded();
        await use(run);
        await run.cleanUp();
    }
});

/** Records the names of every Socket.IO event this page sends from now on (websocket and polling transport). */
const recordEmits = (page) => page.evaluate(() => {
    const sent = [];
    window.__emits = sent;
    const note = (payload) => {
        if (typeof payload !== 'string') {
            return;
        }
        payload.split('\u001e').forEach((packet) => {
            const match = /^42(?:\/[^,]*,)?(\[.*)$/s.exec(packet);
            if (match) {
                try {
                    sent.push(String(JSON.parse(match[1])[0]));
                } catch (e) {
                    sent.push('?');
                }
            }
        });
    };
    const wsSend = WebSocket.prototype.send;
    WebSocket.prototype.send = function send(data) {
        note(data);
        return wsSend.call(this, data);
    };
    const xhrSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.send = function send(body) {
        note(body);
        return xhrSend.call(this, body);
    };
});

const chooseSpeed = async (page, speed) => {
    await page.getByTestId('tablet-run-sim-speed-toggle').click();
    await page.getByTestId(`tablet-run-sim-speed-${speed}`).click();
};

const emits = (page) => page.evaluate(() => window.__emits);

test('plays, pauses, scrubs, changes speed, steps and stops without touching the machine', async ({ run, page, tablet, consoleErrors }) => {
    test.setTimeout(120000);
    await expect(page.getByTestId('tablet-run-sim-start')).toHaveCount(0); // no program, no simulation
    await run.upload();
    await expect(run.fileName).toHaveText('square.nc');
    const preview = page.getByTestId('tablet-run-preview');
    const view = page.getByTestId('tablet-run-preview-3d');
    await expect(view).toHaveAttribute('data-ready', '1');

    const start = page.getByTestId('tablet-run-sim-start');
    await expect(start).toBeVisible();
    await expect(start).not.toHaveAttribute('aria-disabled', 'true');
    expect((await start.boundingBox()).height).toBeGreaterThanOrEqual(48);

    // machine position before (other specs may have left it anywhere)
    const readPosition = async () => {
        await tablet.tab('jog').click();
        const values = [];
        for (const axis of ['x', 'y', 'z']) {
            values.push(await page.getByTestId(`tablet-jog-dro-work-${axis}`).innerText());
        }
        await run.show();
        return values;
    };
    const positionBefore = await readPosition();
    await recordEmits(page);
    const bar = page.getByTestId('tablet-run-sim');
    const num = async (name) => Number(await bar.getAttribute(name));
    await page.getByTestId('tablet-run-sim-start').click();
    await expect(bar).toBeVisible();
    await expect(page.getByTestId('tablet-run-sim-badge')).toBeVisible();
    await expect(preview).toHaveAttribute('data-simulating', '1');
    await expect(page.getByTestId('tablet-run-sim-estimate')).toContainText('Estimate');
    await expect(bar).toHaveAttribute('data-state', 'playing');

    // the progress attribute advances, in the bar and in the 3D view
    await chooseSpeed(page, 5);
    await expect(bar).toHaveAttribute('data-speed', '5');
    await expect.poll(() => num('data-progress'), { timeout: 15000 }).toBeGreaterThan(0.05);
    await expect.poll(async () => Number(await view.getAttribute('data-progress'))).toBeGreaterThan(0);

    // pause holds
    await page.getByTestId('tablet-run-sim-play').click();
    await expect(bar).toHaveAttribute('data-state', 'paused');
    const held = await bar.getAttribute('data-time');
    await page.waitForTimeout(700);
    expect(await bar.getAttribute('data-time')).toBe(held);
    await page.getByTestId('tablet-run-sim-play').click();
    await expect(bar).toHaveAttribute('data-state', 'playing');
    await expect.poll(async () => Number(await bar.getAttribute('data-time'))).toBeGreaterThan(Number(held));
    await page.getByTestId('tablet-run-sim-play').click();
    await expect(bar).toHaveAttribute('data-state', 'paused');

    // scrub: half way moves the line number and colors about half of the part
    await page.getByTestId('tablet-run-sim-scrub').fill('0');
    await expect(bar).toHaveAttribute('data-time', '0.000');
    const firstLine = await num('data-line');
    // (only the zero length first rapid counts as done at time 0)
    await expect.poll(async () => Number(await view.getAttribute('data-progress'))).toBeLessThan(0.1);
    await page.getByTestId('tablet-run-sim-scrub').fill('500');
    await expect.poll(() => num('data-progress')).toBeCloseTo(0.5, 1);
    const midLine = await num('data-line');
    expect(midLine).toBeGreaterThan(firstLine);
    await expect.poll(async () => Number(await view.getAttribute('data-progress'))).toBeGreaterThan(0.3);
    await expect(page.getByTestId('tablet-run-sim-line')).toContainText(`Line ${midLine} /`);
    await expect(page.getByTestId('tablet-run-sim-code')).toContainText(/G\d/);
    // scrubbing back un-colors
    await page.getByTestId('tablet-run-sim-scrub').fill('100');
    await expect.poll(async () => Number(await view.getAttribute('data-progress'))).toBeLessThan(0.3);

    // step forward and back by one line
    const before = await num('data-line');
    await page.getByTestId('tablet-run-sim-forward').click();
    await expect.poll(() => num('data-line')).toBeGreaterThan(before);
    const after = await num('data-line');
    await page.getByTestId('tablet-run-sim-back').click();
    await expect.poll(() => num('data-line')).toBeLessThan(after);

    // speed: a faster clock covers more program time in the same wall time; the choice is stored on the device
    await chooseSpeed(page, 100);
    await expect(bar).toHaveAttribute('data-speed', '100');
    expect(await page.evaluate(() => window.localStorage.getItem('cncjs.tablet.runSimSpeed'))).toBe('100');
    await page.getByTestId('tablet-run-sim-scrub').fill('900');
    await page.getByTestId('tablet-run-sim-play').click();
    await expect(bar).toHaveAttribute('data-ended', '1', { timeout: 15000 });
    await expect(bar).toHaveAttribute('data-state', 'paused');
    await expect(view).toHaveAttribute('data-progress', '1.000');
    await expect(page.getByTestId('tablet-run-sim-time')).toHaveText(/^(\d+:)?\d+:\d\d \/ (\d+:)?\d+:\d\d$/);

    // stop leaves the simulation and resets the coloring
    await page.getByTestId('tablet-run-sim-stop').click();
    await expect(bar).toHaveCount(0);
    await expect(page.getByTestId('tablet-run-sim-badge')).toHaveCount(0);
    await expect(preview).toHaveAttribute('data-simulating', '0');
    await expect(view).toHaveAttribute('data-progress', '0.000');
    await expect(page.getByTestId('tablet-run-sim-start')).toBeVisible();

    // nothing was sent to the controller and the machine did not move
    expect(await emits(page)).toEqual([]);
    expect(await readPosition()).toEqual(positionBefore);
    await run.show();
    expect(consoleErrors).toEqual([]);
});

test('the speed is remembered and the 2D view works too', async ({ run, page, consoleErrors }) => {
    await page.getByTestId('tablet-run-preview-mode-2d').click();
    await run.upload();
    await expect(run.fileName).toHaveText('square.nc');
    await page.getByTestId('tablet-run-sim-start').click();
    const bar = page.getByTestId('tablet-run-sim');
    await expect(bar).toBeVisible();
    await chooseSpeed(page, 25);
    await expect.poll(async () => Number(await bar.getAttribute('data-progress')), { timeout: 15000 }).toBeGreaterThan(0.1);
    await expect(page.getByTestId('tablet-run-preview')).toHaveAttribute('data-mode', '2d');
    await page.getByTestId('tablet-run-sim-stop').click();
    await page.reload();
    await run.show();
    await expect(run.fileName).toHaveText('square.nc');
    await page.getByTestId('tablet-run-sim-start').click();
    await expect(bar).toHaveAttribute('data-speed', '25');
    await page.getByTestId('tablet-run-sim-stop').click();
    await page.getByTestId('tablet-run-preview-mode-3d').click();
    expect(consoleErrors).toEqual([]);
});

test('Simulate is off while a real job runs, and a job start ends a running simulation', async ({ run, page, tablet }) => {
    test.setTimeout(90000);
    await run.upload(writeLongProgram('long-sim.nc', 24, 3600));
    await expect(run.fileName).toHaveText('long-sim.nc');
    const start = page.getByTestId('tablet-run-sim-start');
    await expect(start).not.toHaveAttribute('aria-disabled', 'true');

    // a simulation is running when the real job starts: it ends at once
    await start.click();
    const bar = page.getByTestId('tablet-run-sim');
    await expect(bar).toBeVisible();
    await recordEmits(page);
    await run.start.click();
    await expect(tablet.state('Run')).toBeVisible();
    await expect(bar).toHaveCount(0);
    await expect(page.getByTestId('tablet-run-sim-badge')).toHaveCount(0);
    await expect(start).toHaveAttribute('aria-disabled', 'true');
    await start.click({ force: true });
    await expect(bar).toHaveCount(0);
    expect(await emits(page)).toContain('command'); // the recorder sees real commands (the Start key)

    // paused is still a job
    await run.pause.click();
    await expect(run.status).toHaveText('Paused');
    await expect(start).toHaveAttribute('aria-disabled', 'true');
});

test('the playback bar fits the screen', async ({ run, page }) => {
    await run.upload();
    await expect(run.fileName).toHaveText('square.nc');
    await page.getByTestId('tablet-run-sim-start').click();
    const bar = page.getByTestId('tablet-run-sim');
    await expect(bar).toBeVisible();
    await page.getByTestId('tablet-run-sim-play').click();
    const viewport = page.viewportSize();
    const barBox = await bar.boundingBox();
    const previewBox = await page.getByTestId('tablet-run-preview').boundingBox();
    expect(barBox.x).toBeGreaterThanOrEqual(0);
    expect(barBox.x + barBox.width).toBeLessThanOrEqual(viewport.width + 0.5);
    expect(previewBox.height).toBeGreaterThanOrEqual(175);
    const screenBox = await page.getByTestId('tablet-run-screen').boundingBox();
    expect(barBox.y + barBox.height).toBeLessThanOrEqual(screenBox.y + screenBox.height + 0.5);
    // every control is a real touch target and inside the bar
    await page.getByTestId('tablet-run-sim-speed-toggle').click();
    for (const id of ['back', 'play', 'forward', 'stop', 'speed-toggle', 'speed-1', 'speed-10', 'speed-100', 'scrub']) {
        const box = await page.getByTestId(`tablet-run-sim-${id}`).boundingBox();
        expect(box.height).toBeGreaterThanOrEqual(47.5);
        expect(box.width).toBeGreaterThanOrEqual(47.5);
        expect(box.x).toBeGreaterThanOrEqual(barBox.x - 0.5);
        expect(box.x + box.width).toBeLessThanOrEqual(barBox.x + barBox.width + 0.5);
    }
    const scroll = await page.getByTestId('tablet-run-screen').evaluate((el) => ({
        x: el.scrollWidth - el.clientWidth
    }));
    expect(scroll.x).toBeLessThanOrEqual(1);
});
