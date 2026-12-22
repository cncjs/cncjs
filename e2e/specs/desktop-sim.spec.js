// @ts-check
const path = require('path');
const { test, expect } = require('../support/test');
const { writeLongProgram } = require('../support/tablet-run');

// G-code simulation in the desktop Visualizer: a visual dry run that never talks to the machine.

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
const emits = (page) => page.evaluate(() => window.__emits);

const upload = async (page, file) => {
    await page.locator('input[type="file"]').first().setInputFiles(file);
};

const closeProgram = async (page) => {
    const close = page.getByRole('button', { name: 'Close G-code file' });
    if (await close.isEnabled().catch(() => false)) {
        await close.click();
        await expect(page.getByTestId('sim-start')).toBeDisabled();
    }
};

test.describe('desktop simulation', () => {
    let consoleErrors = [];
    test.beforeEach(async ({ page }) => {
        consoleErrors = [];
        page.on('console', (msg) => {
            if (msg.type() === 'error') {
                consoleErrors.push(msg.text());
            }
        });
        page.on('pageerror', (err) => consoleErrors.push(String(err)));
    });

    test('plays, pauses, scrubs, changes speed, steps and stops without touching the machine', async ({ connectedWs: ws, page }) => {
        test.setTimeout(90000);
        await closeProgram(page); // earlier specs may have left a program loaded
        const start = page.getByTestId('sim-start');
        await expect(start).toBeDisabled(); // no program, no simulation
        await upload(page, path.join(__dirname, '../fixtures/square.nc'));
        await expect(page.getByText('square.nc', { exact: true }).last()).toBeVisible();
        await expect(start).toBeEnabled();

        await recordEmits(page);
        const bar = page.getByTestId('sim-bar');
        const num = async (name) => Number(await bar.getAttribute(name));
        await start.click();
        await expect(bar).toBeVisible();
        await expect(page.getByTestId('sim-badge')).toBeVisible();
        await expect(page.getByTestId('sim-estimate')).toContainText('Estimate');
        await expect(start).toBeDisabled();
        await expect(bar).toHaveAttribute('data-state', 'playing');

        // progress advances
        await page.getByTestId('sim-speed').selectOption('5');
        await expect(bar).toHaveAttribute('data-speed', '5');
        expect(await page.evaluate(() => window.localStorage.getItem('cncjs.desktop.simSpeed'))).toBe('5');
        await expect.poll(() => num('data-progress'), { timeout: 15000 }).toBeGreaterThan(0.05);

        // pause holds
        await page.getByTestId('sim-play').click();
        await expect(bar).toHaveAttribute('data-state', 'paused');
        const held = await bar.getAttribute('data-time');
        await page.waitForTimeout(700);
        expect(await bar.getAttribute('data-time')).toBe(held);

        // scrub moves the line
        await page.getByTestId('sim-scrub').fill('0');
        await expect(bar).toHaveAttribute('data-time', '0.000');
        const firstLine = await num('data-line');
        await page.getByTestId('sim-scrub').fill('500');
        await expect.poll(() => num('data-progress')).toBeCloseTo(0.5, 1);
        const midLine = await num('data-line');
        expect(midLine).toBeGreaterThan(firstLine);
        await expect(page.getByTestId('sim-line')).toContainText(`Line ${midLine} /`);
        await expect(page.getByTestId('sim-code')).toContainText(/G\d/);

        // step forward and back by one line
        await page.getByTestId('sim-forward').click();
        await expect.poll(() => num('data-line')).toBeGreaterThan(midLine);
        const after = await num('data-line');
        await page.getByTestId('sim-back').click();
        await expect.poll(() => num('data-line')).toBeLessThan(after);

        // faster clock runs to the end
        await page.getByTestId('sim-speed').selectOption('100');
        await expect(bar).toHaveAttribute('data-speed', '100');
        await page.getByTestId('sim-scrub').fill('900');
        await page.getByTestId('sim-play').click();
        await expect(bar).toHaveAttribute('data-ended', '1', { timeout: 15000 });
        await expect(page.getByTestId('sim-time')).toHaveText(/^(\d+:)?\d+:\d\d \/ (\d+:)?\d+:\d\d$/);

        // stop restores the live view
        await page.getByTestId('sim-stop').click();
        await expect(bar).toHaveCount(0);
        await expect(page.getByTestId('sim-badge')).toHaveCount(0);
        await expect(start).toBeEnabled();

        // nothing was sent to the controller
        expect(await emits(page)).toEqual([]);
        await closeProgram(page);
        expect(consoleErrors).toEqual([]);
        await ws.page.keyboard.press('Escape');
    });

    test('the speed is remembered after a reload', async ({ connectedWs: ws, page }) => {
        await closeProgram(page);
        await upload(page, path.join(__dirname, '../fixtures/square.nc'));
        await expect(page.getByTestId('sim-start')).toBeEnabled();
        await page.getByTestId('sim-start').click();
        await page.getByTestId('sim-speed').selectOption('25');
        await page.getByTestId('sim-stop').click();
        await page.reload();
        await expect(ws.header('Reset')).toBeVisible();
        await expect(page.getByTestId('sim-start')).toBeEnabled();
        await page.getByTestId('sim-start').click();
        await expect(page.getByTestId('sim-bar')).toHaveAttribute('data-speed', '25');
        await page.getByTestId('sim-stop').click();
        await closeProgram(page);
        expect(consoleErrors).toEqual([]);
    });

    test('Simulate is off during a real job, and a job start ends a running simulation', async ({ connectedWs: ws, page }) => {
        test.setTimeout(90000);
        await closeProgram(page);
        await upload(page, writeLongProgram('long-sim.nc', 24, 3600));
        await expect(page.getByText('long-sim.nc', { exact: true }).last()).toBeVisible();
        const start = page.getByTestId('sim-start');
        await expect(start).toBeEnabled();
        await start.click();
        const bar = page.getByTestId('sim-bar');
        await expect(bar).toBeVisible();

        const machineState = page.getByTestId('controller-state');
        await page.getByRole('button', { name: 'Run', exact: true }).click();
        await expect(machineState).toHaveText('Run');
        await expect(bar).toHaveCount(0);
        await expect(page.getByTestId('sim-badge')).toHaveCount(0);
        await expect(start).toBeDisabled();

        // paused is still a job
        await page.getByRole('button', { name: 'Pause', exact: true }).click();
        await expect(machineState).toHaveText('Hold');
        await expect(start).toBeDisabled();
        await page.getByRole('button', { name: 'Stop', exact: true }).click();
        await expect(machineState).toHaveText(/^(Idle|Alarm)$/);
        if ((await machineState.textContent()) === 'Alarm') {
            await ws.header('Unlock').click();
        }
        await expect(machineState).toHaveText('Idle');
        await closeProgram(page);
    });
});
