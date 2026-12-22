// @ts-check
const { test, expect } = require('../support/tablet-macros');

// Create, edit and delete macros on the tablet (same server records as the desktop widget).
// Runs on the tablet projects and on the real 8" tablet (962 x 578).

const openMacros = async (tablet) => {
    await tablet.tab('macros').click();
    await expect(tablet.screen('macros')).toBeVisible();
};

const tile = (page, name) => page.getByTestId('tablet-macros-tile').and(page.locator(`[data-macro-name="${name}"]`));

test('New Macro validates name and content, saves, and the list refreshes', async ({ connectedTablet: tablet, macroApi, page }) => {
    await openMacros(tablet);
    await page.getByTestId('tablet-macros-new-empty').click();
    const dialog = page.getByTestId('tablet-macro-edit');
    await expect(dialog).toBeVisible();
    const save = page.getByTestId('tablet-macro-edit-save');
    await expect(save).toHaveAttribute('aria-disabled', 'true');
    await expect(page.getByTestId('tablet-macro-edit-delete')).toHaveCount(0);

    // only a name: content is still missing
    await page.getByTestId('tablet-macro-edit-name').fill('Park');
    await expect(save).toHaveAttribute('aria-disabled', 'true');
    await page.getByTestId('tablet-macro-edit-content').fill('   ');
    await expect(page.getByTestId('tablet-macro-edit-content-invalid')).toBeVisible();
    await page.getByTestId('tablet-macro-edit-content').fill('G53 G0 Z0\nM5');
    await expect(save).not.toHaveAttribute('aria-disabled', 'true');
    await page.getByTestId('tablet-macro-edit-name').fill(' ');
    await expect(page.getByTestId('tablet-macro-edit-name-invalid')).toBeVisible();
    await expect(save).toHaveAttribute('aria-disabled', 'true');
    await page.getByTestId('tablet-macro-edit-name').fill('Park');

    for (const id of ['tablet-macro-edit-cancel', 'tablet-macro-edit-save', 'tablet-macro-edit-variables']) {
        const box = await page.getByTestId(id).boundingBox();
        expect(box && box.height).toBeGreaterThanOrEqual(48);
    }
    await save.click();
    await expect(dialog).toBeHidden();
    await expect(page.getByTestId('tablet-toast').filter({ hasText: 'saved' })).toBeVisible();
    await expect(tile(page, 'Park')).toBeVisible();
    await expect(tile(page, 'Park')).toContainText('G53 G0 Z0');
    expect(await macroApi.list()).toEqual([expect.objectContaining({ name: 'Park', content: 'G53 G0 Z0\nM5' })]);
    await expect(page.getByTestId('tablet-macros-new')).toBeVisible();
    await tablet.expectNoHorizontalOverflow();
});

test('Edit changes name and content of the same record; Cancel changes nothing', async ({ connectedTablet: tablet, macroApi, page }) => {
    const macro = await macroApi.create('Spindle', 'M3 S1000\nM5');
    await openMacros(tablet);
    await tile(page, 'Spindle').click();
    await page.getByTestId('tablet-macros-edit').click();
    await expect(page.getByTestId('tablet-macros-sheet')).toBeHidden();
    await expect(page.getByTestId('tablet-macro-edit-name')).toHaveValue('Spindle');
    await expect(page.getByTestId('tablet-macro-edit-content')).toHaveValue('M3 S1000\nM5');

    await page.getByTestId('tablet-macro-edit-name').fill('Changed');
    await page.getByTestId('tablet-macro-edit-cancel').click();
    await expect(page.getByTestId('tablet-macro-edit')).toBeHidden();
    expect((await macroApi.list())[0].name).toBe('Spindle');

    await tile(page, 'Spindle').click();
    await page.getByTestId('tablet-macros-edit').click();
    await page.getByTestId('tablet-macro-edit-name').fill('Spindle slow');
    await page.getByTestId('tablet-macro-edit-content').fill('M3 S500\nM5');
    await page.getByTestId('tablet-macro-edit-save').click();
    await expect(page.getByTestId('tablet-macro-edit')).toBeHidden();
    await expect(tile(page, 'Spindle slow')).toBeVisible();
    await expect(tile(page, 'Spindle slow')).toContainText('M3 S500');
    await expect(tile(page, 'Spindle')).toHaveCount(0);
    expect(await macroApi.list()).toEqual([expect.objectContaining({ id: macro.id, name: 'Spindle slow', content: 'M3 S500\nM5' })]);
});

test('Delete asks first; No keeps the macro, Delete removes it', async ({ connectedTablet: tablet, macroApi, page }) => {
    await macroApi.create('Spindle', 'M3 S1000\nM5');
    await macroApi.create('Park', 'G53 G0 Z0');
    await openMacros(tablet);
    await tile(page, 'Spindle').click();
    await page.getByTestId('tablet-macros-edit').click();
    await page.getByTestId('tablet-macro-edit-delete').click();
    await expect(page.getByTestId('tablet-macro-delete-confirm')).toBeVisible();
    await expect(page.getByTestId('tablet-macro-delete-confirm')).toContainText('"Spindle"');
    await page.getByTestId('tablet-macro-delete-confirm-cancel').click();
    await expect(page.getByTestId('tablet-macro-edit')).toBeVisible();
    expect(await macroApi.list()).toHaveLength(2);

    await page.getByTestId('tablet-macro-edit-delete').click();
    await page.getByTestId('tablet-macro-delete-confirm-confirm').click();
    await expect(page.getByTestId('tablet-macro-edit')).toBeHidden();
    await expect(tile(page, 'Spindle')).toHaveCount(0);
    await expect(tile(page, 'Park')).toBeVisible();
    expect((await macroApi.list()).map((m) => m.name)).toEqual(['Park']);
});

test('the variables picker inserts at the caret and keeps the text around it', async ({ connectedTablet: tablet, macroApi, page }) => {
    await macroApi.create('Back', 'G0 X1\nG0 Z5');
    await openMacros(tablet);
    await tile(page, 'Back').click();
    await page.getByTestId('tablet-macros-edit').click();
    const content = page.getByTestId('tablet-macro-edit-content');
    // caret at the end of line 1
    await content.focus();
    await content.evaluate((el) => {
        const textarea = /** @type {HTMLTextAreaElement} */ (el);
        textarea.setSelectionRange(5, 5);
    });
    await page.getByTestId('tablet-macro-edit-variables').click();
    await expect(page.getByTestId('tablet-macro-vars')).toBeVisible();
    await expect(page.getByTestId('tablet-macro-edit')).toBeHidden();
    await page.getByTestId('tablet-macro-var').filter({ hasText: '%wait' }).click();
    await expect(page.getByTestId('tablet-macro-vars')).toBeHidden();
    await expect(content).toHaveValue('G0 X1%wait\n\nG0 Z5');
    await expect(content).toBeFocused();
    // the caret stands behind the inserted text: the next variable goes there
    await page.getByTestId('tablet-macro-edit-variables').click();
    await page.getByTestId('tablet-macro-var').filter({ hasText: '[posx]' }).click();
    await expect(content).toHaveValue('G0 X1%wait\n[posx]\nG0 Z5');
});

test('while a macro runs, Save and Delete are off and say why', async ({ connectedTablet: tablet, macroApi, page }) => {
    await macroApi.create('Slow', 'G4 P3');
    await openMacros(tablet);
    await tile(page, 'Slow').click();
    await page.getByTestId('tablet-macros-run').click();
    await expect(page.getByTestId('tablet-toast').filter({ hasText: 'started' })).toBeVisible();
    // the macro waits 3 s in the feeder: open the editor right away
    await tile(page, 'Slow').click();
    await page.getByTestId('tablet-macros-edit').click();
    await expect(page.getByTestId('tablet-macro-edit-blocked')).toBeVisible();
    await expect(page.getByTestId('tablet-macro-edit-save')).toHaveAttribute('aria-disabled', 'true');
    await expect(page.getByTestId('tablet-macro-edit-delete')).toHaveAttribute('aria-disabled', 'true');
    // and it comes back when the macro is done
    await expect(page.getByTestId('tablet-macro-edit-blocked')).toBeHidden({ timeout: 15000 });
    await expect(page.getByTestId('tablet-macro-edit-save')).not.toHaveAttribute('aria-disabled', 'true');
    await page.getByTestId('tablet-macro-edit-cancel').click();
});

test('a macro deleted elsewhere is reported by Save, not silently re-created', async ({ connectedTablet: tablet, macroApi, page }) => {
    const macro = await macroApi.create('Spindle', 'M3 S1000\nM5');
    await openMacros(tablet);
    await tile(page, 'Spindle').click();
    await page.getByTestId('tablet-macros-edit').click();
    await macroApi.remove(macro.id);
    await page.getByTestId('tablet-macro-edit-name').fill('Spindle 2');
    await page.getByTestId('tablet-macro-edit-save').click();
    await expect(page.getByTestId('tablet-macro-edit-error')).toContainText('could not be saved');
    await expect(page.getByTestId('tablet-macro-edit')).toBeVisible();
    expect(await macroApi.list()).toHaveLength(0);
});

test('with the on-screen keyboard open (short viewport) the footer buttons and the text field stay reachable', async ({ connectedTablet: tablet, macroApi, page }) => {
    await macroApi.create('Spindle', 'M3 S1000\nM5');
    await openMacros(tablet);
    await tile(page, 'Spindle').click();
    await page.getByTestId('tablet-macros-edit').click();
    const size = page.viewportSize();
    expect(size).toBeTruthy();
    // Chrome on Android shrinks the layout viewport by the keyboard (about 250 px of 578)
    await page.setViewportSize({ width: size ? size.width : 962, height: 330 });
    for (const id of ['tablet-macro-edit-save', 'tablet-macro-edit-cancel', 'tablet-macro-edit-delete', 'tablet-macro-edit-name', 'tablet-macro-edit-content']) {
        const box = await page.getByTestId(id).boundingBox();
        expect(box).toBeTruthy();
        expect(box && box.y >= 0 && box.y + box.height <= 330).toBe(true);
    }
    const textarea = await page.getByTestId('tablet-macro-edit-content').boundingBox();
    expect(textarea && textarea.height).toBeGreaterThanOrEqual(80);
    await page.setViewportSize(size || { width: 962, height: 578 });
});
