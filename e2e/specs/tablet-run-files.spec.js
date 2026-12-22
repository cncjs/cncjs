// @ts-check
const fs = require('fs');
const path = require('path');
const { test: base, expect } = require('../support/tablet');
const { FILES_DIR } = require('../support/test');
const { RunScreen } = require('../support/tablet-run');

// The Open sheet with a big file library: search, sort, "recently used", paging. The server library is flat (no folders).
const COUNT = 150;
const test = base.extend({
    seeded: [async ({}, use) => { // eslint-disable-line no-empty-pattern
        fs.rmSync(FILES_DIR, { recursive: true, force: true });
        fs.mkdirSync(FILES_DIR, { recursive: true });
        const now = Date.now();
        for (let i = 1; i <= COUNT; ++i) {
            const name = `part-${String(i).padStart(3, '0')}.nc`;
            // file i is i minutes old and has i x 10 lines, so date and size orders are exact opposites of each other
            const body = ['G21 G90', ...Array.from({ length: i * 10 }, (_, n) => `G1 X${n % 50} Y${n % 30} F600`), 'M2', ''].join('\n');
            fs.writeFileSync(path.join(FILES_DIR, name), body);
            const when = new Date(now - i * 60000);
            fs.utimesSync(path.join(FILES_DIR, name), when, when);
        }
        fs.writeFileSync(path.join(FILES_DIR, 'Bracket.nc'), 'G21\nM2\n');
        await use();
    }, { auto: true }],
    run: async ({ connectedTablet }, use) => {
        const run = new RunScreen(connectedTablet);
        await run.show();
        await run.unloadIfLoaded();
        await use(run);
        await run.cleanUp();
    }
});

const names = (rows) => rows.evaluateAll((els) => els.map((el) => el.getAttribute('data-name')));

test('150 files: paged list, search, sort and count', async ({ run, page, tablet }) => {
    await run.openSheet();
    const list = page.getByTestId('tablet-run-file-list');
    await expect(list).toHaveAttribute('data-total', String(COUNT + 1));
    await expect(page.getByTestId('tablet-run-file-count')).toHaveText(`${COUNT + 1} files`);
    // newest first by default (Bracket.nc was written last, so it is the newest only if its mtime is; seeded ones are staggered)
    await expect(run.rows).toHaveCount(50);
    const more = page.getByTestId('tablet-run-file-more');
    await expect(more).toContainText('101 left');
    await more.click();
    await expect(run.rows).toHaveCount(100);
    await more.click();
    await expect(run.rows).toHaveCount(150);
    await more.click();
    await expect(run.rows).toHaveCount(COUNT + 1);
    await expect(more).toHaveCount(0);
    await tablet.expectNoHorizontalOverflow();

    // sort by name: natural, case-insensitive; again reverses
    await page.getByTestId('tablet-run-file-sort-name').click();
    await expect(page.getByTestId('tablet-run-file-sort-name')).toHaveAttribute('data-dir', 'asc');
    expect((await names(run.rows)).slice(0, 3)).toEqual(['Bracket.nc', 'part-001.nc', 'part-002.nc']);
    await page.getByTestId('tablet-run-file-sort-name').click();
    await expect(run.rows.first()).toHaveAttribute('data-name', 'part-150.nc');

    // size: biggest first, then smallest first
    await page.getByTestId('tablet-run-file-sort-size').click();
    await expect(run.rows.first()).toHaveAttribute('data-name', 'part-150.nc');
    await page.getByTestId('tablet-run-file-sort-size').click();
    await expect(run.rows.first()).toHaveAttribute('data-name', 'Bracket.nc');

    // date: newest first = smallest part number (Bracket.nc is the newest)
    await page.getByTestId('tablet-run-file-sort-date').click();
    await expect(run.rows.first()).toHaveAttribute('data-name', 'Bracket.nc');
    await expect(run.rows.nth(1)).toHaveAttribute('data-name', 'part-001.nc');
    await page.getByTestId('tablet-run-file-sort-date').click();
    await expect(page.getByTestId('tablet-run-file-sort-date')).toHaveAttribute('data-dir', 'asc');
    await expect(run.rows.first()).toHaveAttribute('data-name', 'part-150.nc');

    // search narrows, shows "x of y", empty state, and clearing brings everything back
    const filter = page.getByTestId('tablet-run-file-filter');
    await filter.fill('part-14');
    await expect(run.rows).toHaveCount(10);
    await expect(page.getByTestId('tablet-run-file-count')).toHaveText(`10 of ${COUNT + 1} files`);
    await filter.fill('BRACKET');
    await expect(run.rows).toHaveCount(1);
    await filter.fill('zzz');
    await expect(run.rows).toHaveCount(0);
    await expect(page.getByTestId('tablet-run-file-empty')).toContainText('No files match');
    await filter.fill('');
    await expect(list).toHaveAttribute('data-total', String(COUNT + 1));

    // the sort choice is remembered per device
    await page.getByTestId('tablet-run-file-sort-size').click();
    await tablet.goto();
    await tablet.connect();
    await run.show();
    await run.openSheet();
    await expect(page.getByTestId('tablet-run-file-sort-size')).toHaveAttribute('data-dir', 'desc');
});

test('recently used files lead the list and the sheet stays usable with the keyboard up', async ({ run, page }) => {
    await run.openSheet();
    await expect(page.getByTestId('tablet-run-file-recent')).toHaveCount(0);
    await page.getByTestId('tablet-run-file-filter').fill('part-077');
    await run.rows.first().click();
    await expect(run.fileName).toHaveText('part-077.nc');

    await run.unloadIfLoaded();
    await run.openSheet();
    await page.getByTestId('tablet-run-file-filter').fill('Bracket');
    await run.rows.first().click();
    await expect(run.fileName).toHaveText('Bracket.nc');

    await run.unloadIfLoaded();
    await run.openSheet();
    const recent = page.getByTestId('tablet-run-file-recent-row');
    expect(await names(recent)).toEqual(['Bracket.nc', 'part-077.nc']);
    // searching hides the recent block
    await page.getByTestId('tablet-run-file-filter').fill('part-02');
    await expect(page.getByTestId('tablet-run-file-recent')).toHaveCount(0);
    await page.getByTestId('tablet-run-file-filter').fill('');
    // picking from the recent block moves that file to the front
    await recent.nth(1).click();
    await expect(run.fileName).toHaveText('part-077.nc');
    await run.openSheet();
    expect(await names(page.getByTestId('tablet-run-file-recent-row'))).toEqual(['part-077.nc', 'Bracket.nc']);
});

test('search focused: sheet fits the viewport with a short window (on-screen keyboard)', async ({ run, page }) => {
    await run.openSheet();
    const viewport = page.viewportSize();
    // an on-screen keyboard takes about half of a landscape tablet screen
    await page.setViewportSize({ width: viewport.width, height: Math.round(viewport.height * 0.55) });
    const filter = page.getByTestId('tablet-run-file-filter');
    await filter.click();
    await expect(page.getByTestId('tablet-run-upload')).toHaveCount(0); // footer makes room while typing
    const sheetBox = await page.getByRole('dialog').boundingBox();
    expect(sheetBox.y).toBeGreaterThanOrEqual(0);
    expect(sheetBox.y + sheetBox.height).toBeLessThanOrEqual(Math.round(viewport.height * 0.55) + 1);
    const box = await filter.boundingBox();
    expect(box.y).toBeGreaterThanOrEqual(0);
    await filter.fill('part-1');
    const first = await run.rows.first().boundingBox();
    expect(first.y + first.height).toBeLessThanOrEqual(Math.round(viewport.height * 0.55) + 1);
    await filter.press('Enter'); // Done: keyboard closes, upload is back
    await expect(page.getByTestId('tablet-run-upload')).toBeVisible();
});
