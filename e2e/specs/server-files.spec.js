// @ts-check
const fs = require('fs');
const path = require('path');
const { test, expect, FILES_DIR } = require('../support/test');

const fixture = (name) => fs.readFileSync(path.join(__dirname, '../fixtures', name));
const SCREENSHOTS = path.join(__dirname, '../artifacts/file-library');

/** Upload through the Visualizer's "Upload G-code" input. */
const upload = (page, name, buffer = fixture('short.nc')) => {
    return page.locator('input[type="file"]').first().setInputFiles({ name, mimeType: 'text/plain', buffer });
};

const openPicker = async (page) => {
    await page.getByRole('button', { name: 'Server files', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Browse...' }).or(page.getByText('Browse...')).first().click();
    await expect(page.getByTestId('server-files')).toBeVisible();
};

const row = (page, name) => page.getByTestId('server-files').locator(`tr[data-name="${name}"]`);

test('upload is stored on the server, listed in the picker, loaded from it and run', async ({ connectedWs: ws, page }) => {
    await upload(page, 'short.nc');
    await expect(page.getByText('short.nc', { exact: true }).last()).toBeVisible();
    expect(fs.readFileSync(path.join(FILES_DIR, 'short.nc'), 'utf8')).toBe(fixture('short.nc').toString());

    // Another file replaces the loaded one; the picker brings the first one back.
    await upload(page, 'other.nc', fixture('square.nc'));
    await expect(page.getByText('other.nc', { exact: true }).last()).toBeVisible();

    await openPicker(page);
    await expect(row(page, 'short.nc')).toBeVisible();
    await expect(row(page, 'other.nc')).toBeVisible();
    fs.mkdirSync(SCREENSHOTS, { recursive: true });
    await page.screenshot({ path: path.join(SCREENSHOTS, 'picker.png') });

    await page.getByRole('searchbox', { name: 'Filter by name' }).fill('SHO');
    await expect(row(page, 'other.nc')).toHaveCount(0);
    await row(page, 'short.nc').click();
    await page.getByRole('button', { name: 'Load G-code', exact: true }).click();
    await expect(page.getByTestId('server-files')).toHaveCount(0);
    await expect(page.getByText('short.nc', { exact: true }).last()).toBeVisible();

    const machineState = page.getByTestId('controller-state');
    const run = page.getByRole('button', { name: 'Run', exact: true });
    await expect(run).toBeEnabled();
    await run.click();
    await expect(machineState).toHaveText('Run');
    await expect(machineState).toHaveText('Idle', { timeout: 30000 });
    expect(await ws.position('X')).toBe(0);
});

test('uploading an existing name asks: Cancel, Keep both, Overwrite', async ({ connectedWs: ws, page }) => {
    await upload(page, 'dup.nc', Buffer.from('G0 X1\n'));
    await expect(page.getByText('dup.nc', { exact: true }).last()).toBeVisible();

    // Cancel: nothing is saved
    await upload(page, 'dup.nc', Buffer.from('G0 X2\n'));
    const dialog = page.getByTestId('duplicate-message');
    await expect(dialog).toContainText('"dup.nc" already exists');
    fs.mkdirSync(SCREENSHOTS, { recursive: true });
    await page.screenshot({ path: path.join(SCREENSHOTS, 'duplicate-dialog.png') });
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    expect(fs.readdirSync(FILES_DIR)).toEqual(['dup.nc']);
    expect(fs.readFileSync(path.join(FILES_DIR, 'dup.nc'), 'utf8')).toBe('G0 X1\n');

    // Keep both: saved as "dup (1).nc" and that one is loaded
    await upload(page, 'dup.nc', Buffer.from('G0 X3\n'));
    await page.getByRole('button', { name: 'Keep both', exact: true }).click();
    await expect(page.getByText('dup (1).nc', { exact: true }).last()).toBeVisible();
    expect(fs.readFileSync(path.join(FILES_DIR, 'dup (1).nc'), 'utf8')).toBe('G0 X3\n');

    // Overwrite replaces the original
    await upload(page, 'dup.nc', Buffer.from('G0 X4\n'));
    await page.getByRole('button', { name: 'Overwrite', exact: true }).click();
    await expect.poll(() => fs.readFileSync(path.join(FILES_DIR, 'dup.nc'), 'utf8')).toBe('G0 X4\n');

    await openPicker(page);
    await expect(row(page, 'dup.nc')).toBeVisible();
    await expect(row(page, 'dup (1).nc')).toBeVisible();
    await page.keyboard.press('Escape');
});

test('a file name the server refuses is reported', async ({ connectedWs: ws, page }) => {
    await upload(page, 'notes.pdf', Buffer.from('x'));
    await expect(page.getByTestId('upload-error')).toContainText('not supported');
    await page.getByRole('button', { name: 'OK', exact: true }).click();
    expect(fs.readdirSync(FILES_DIR)).toEqual([]);
});
