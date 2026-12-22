// @ts-check
const fs = require('fs');
const os = require('os');
const path = require('path');
const { expect } = require('./tablet');

const SQUARE = path.join(__dirname, '../fixtures/square.nc');

/** Page object for the tablet Run screen (test ids `tablet-run-*`). */
class RunScreen {
    /** @param {import('./tablet').Tablet} tablet */
    constructor(tablet) {
        this.tablet = tablet;
        const page = tablet.page;
        this.page = page;
        this.root = page.getByTestId('tablet-run-screen');
        this.fileName = page.getByTestId('tablet-run-file-name');
        this.openButton = page.getByTestId('tablet-run-open');
        this.unloadButton = page.getByTestId('tablet-run-unload');
        this.start = page.getByTestId('tablet-run-start');
        this.pause = page.getByTestId('tablet-run-pause');
        this.resume = page.getByTestId('tablet-run-resume');
        this.stop = page.getByTestId('tablet-run-stop');
        this.percent = page.getByTestId('tablet-run-percent');
        this.received = page.getByTestId('tablet-run-received');
        this.status = page.getByTestId('tablet-run-status');
        this.sheet = page.getByTestId('tablet-run-file-sheet');
        this.rows = page.getByTestId('tablet-run-file-row');
        this.uploadInput = page.getByTestId('tablet-run-upload-input');
        this.duplicate = page.getByTestId('tablet-run-duplicate');
    }

    async show() {
        await this.tablet.tab('run').click();
        await expect(this.root).toBeVisible();
    }

    async openSheet() {
        await this.openButton.click();
        await expect(this.sheet).toBeVisible();
    }

    /** Uploads a file from "this device" through the Open sheet. Leaves the sheet closed (or the duplicate dialog open). */
    async upload(file = SQUARE) {
        await this.openSheet();
        await this.uploadInput.setInputFiles(file);
    }

    /** Unloads a program left over from an earlier test (the server keeps it). */
    async unloadIfLoaded() {
        if (await this.unloadButton.getAttribute('aria-disabled') !== 'true') {
            await this.unloadButton.click();
            await this.page.getByTestId('tablet-run-confirm-unload-confirm').click();
        }
        await expect(this.fileName).toHaveText('No program loaded');
    }

    async readNumber(locator) {
        return Number(await locator.innerText());
    }

    override(name) {
        return {
            value: this.page.getByTestId(`tablet-run-ov-${name}-value`),
            plus10: this.page.getByTestId(`tablet-run-ov-${name}-plus10`),
            minus10: this.page.getByTestId(`tablet-run-ov-${name}-minus10`),
            reset: this.page.getByTestId(`tablet-run-ov-${name}-reset`)
        };
    }

    /**
     * Best effort and bounded (about 15 s at most): stop a running job right away instead of waiting for it to finish, and
     * leave the machine Idle. Never throws; the next test starts from a fresh page anyway.
     */
    async cleanUp() {
        const short = { timeout: 4000 };
        try {
            const disabled = await this.stop.getAttribute('aria-disabled', short);
            if (disabled !== 'true') {
                await this.stop.click({ timeout: 4000 });
                const confirm = this.page.getByTestId('tablet-run-confirm-stop-confirm');
                try {
                    await confirm.waitFor({ state: 'visible', timeout: 1000 });
                    await confirm.click({ timeout: 2000 });
                } catch (e) { /* paused or not running: Stop needs no confirmation */ }
            }
            await expect(this.tablet.state('Idle').or(this.tablet.state('Alarm'))).toBeVisible(short);
            if (await this.tablet.state('Alarm').isVisible()) {
                await this.tablet.unlockButton.click({ timeout: 4000 });
            }
        } catch (e) { /* see above */ }
    }
}

/**
 * Writes a back and forth program with more moves than the planner holds, so the sender stays behind the
 * motion for a while (square.nc is fully buffered within a second). Returns the file path.
 * @param {string} name file name
 * @param {number} moves number of 20 mm moves
 * @param {number} feed mm/min
 */
function writeLongProgram(name, moves, feed) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tablet-run-'));
    const lines = ['G21 G90', 'G0 X0 Y0 Z0', `F${feed}`];
    for (let i = 0; i < moves; ++i) {
        lines.push(`G1 X${i % 2 === 0 ? 20 : 0}`);
    }
    lines.push('G0 X0', 'M2', '');
    const file = path.join(dir, name);
    fs.writeFileSync(file, lines.join('\n'));
    return file;
}

module.exports = { RunScreen, SQUARE, writeLongProgram };
