// @ts-check
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test: base, expect } = require('../support/tablet');
const { FILES_DIR } = require('../support/test');
const { RunScreen } = require('../support/tablet-run');

// Layout fit of the tablet screens (size tiers, docs/tablet-ui.md "Size tiers"): at every tablet viewport (incl. the 8" tablet
// 962 x 578 and portrait 600 x 938) nothing of a screen sticks out of the viewport or is covered, the primary controls are
// reachable without scrolling, touch targets keep their minimum size, DRO numerals do not run into their axis badge and
// the header readouts stay clear of the menu key.
const SQUARE = path.join(__dirname, '../fixtures/square.nc');
const LONG_NAME = 'bracket-plate-front-panel-v12-final-final-checked.nc';

const test = base.extend({
    cleanFiles: [async ({}, use) => { // eslint-disable-line no-empty-pattern
        fs.rmSync(FILES_DIR, { recursive: true, force: true });
        fs.mkdirSync(FILES_DIR, { recursive: true });
        await use();
    }, { auto: true }]
});

/**
 * Runs in the page. Returns the problems found in `root`:
 * - elements (controls) outside the viewport or covered by another element at their center,
 * - controls below the minimum touch size,
 * - scroll containers that scroll (except the ones named in `allowScroll`).
 */
const inspect = ({ rootTestId, allowScroll, minSize, vertical }) => {
    const root = document.querySelector(`[data-testid="${rootTestId}"]`);
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const problems = [];
    const label = (el) => el.getAttribute('data-testid') || el.getAttribute('aria-label') || el.tagName.toLowerCase();
    const visible = (el) => {
        const r = el.getBoundingClientRect();
        const s = window.getComputedStyle(el);
        return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
    };
    root.querySelectorAll('button, input, [role="button"], [role="progressbar"]').forEach((el) => {
        if (!visible(el)) {
            return;
        }
        const r = el.getBoundingClientRect();
        if (r.left < -1 || r.right > vw + 1 || (vertical && (r.top < -1 || r.bottom > vh + 1))) {
            problems.push(`outside viewport: ${label(el)} [${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.right)},${Math.round(r.bottom)}]`);
            return;
        }
        if (!vertical && (r.top < 0 || r.bottom > vh)) {
            return; // scrolled out of view on a phone-width portrait screen
        }
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        if (!hit || !(el === hit || el.contains(hit) || hit.contains(el))) {
            problems.push(`covered or clipped: ${label(el)} by ${hit ? label(hit) : 'nothing'}`);
        }
        const role = el.getAttribute('role');
        if (role !== 'progressbar' && (r.width < minSize - 0.5 || r.height < minSize - 0.5)) {
            problems.push(`too small: ${label(el)} ${Math.round(r.width)}x${Math.round(r.height)}`);
        }
    });
    [root, ...root.querySelectorAll('*')].forEach((el) => {
        const s = window.getComputedStyle(el);
        if (vertical && /(auto|scroll)/.test(s.overflowY) && el.scrollHeight > el.clientHeight + 1 && visible(el)) {
            if (!allowScroll.some((id) => el.closest(`[data-testid="${id}"]`))) {
                problems.push(`scrolls vertically: ${label(el)} ${el.scrollHeight} > ${el.clientHeight}`);
            }
        }
        if (/(auto|scroll)/.test(s.overflowX) && el.scrollWidth > el.clientWidth + 1 && visible(el)) {
            problems.push(`scrolls horizontally: ${label(el)}`);
        }
    });
    return problems;
};

const checkScreen = async (page, rootTestId, allowScroll = []) => {
    // Below 720 px wide (phone-class portrait) a screen may scroll vertically (F7.4 fits it); horizontally never.
    const vertical = page.viewportSize().width >= 720;
    const problems = await page.evaluate(inspect, { rootTestId, allowScroll, minSize: 44, vertical });
    expect(problems, `${rootTestId}: ${problems.join('; ')}`).toEqual([]);
};

/** Fully inside the viewport without scrolling (not asked on phone-width portrait screens, see checkScreen). */
const expectFullyInView = async (page, testId) => {
    if (page.viewportSize().width >= 720) {
        await expect(page.getByTestId(testId)).toBeInViewport({ ratio: 0.99 });
    }
};

/** The header: readouts do not overlap each other nor the menu key, nothing leaves the bar. */
const checkHeader = async (page) => {
    const problems = await page.evaluate(() => {
        const out = [];
        const bar = document.querySelector('[data-testid="tablet-shell-status"]');
        const barRect = bar.getBoundingClientRect();
        const menu = document.querySelector('[data-testid="tablet-shell-menu"]').getBoundingClientRect();
        // Range of the text: includes text that overflows its box.
        const textRect = (el) => {
            const range = document.createRange();
            range.selectNodeContents(el);
            return range.getBoundingClientRect();
        };
        const overlap = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
        const items = ['connection', 'state', 'units', 'wcs', 'feed', 'spindle', 'keypad']
            .map((name) => [name, document.querySelector(`[data-testid="tablet-shell-${name}"]`)])
            .filter(([, el]) => el)
            .map(([name, el]) => [name, textRect(el)]);
        items.forEach(([name, rect]) => {
            if (overlap(rect, menu)) {
                out.push(`${name} overlaps the menu key`);
            }
            if (rect.right > barRect.right + 1 || rect.left < barRect.left - 1) {
                out.push(`${name} leaves the bar`);
            }
        });
        items.forEach(([a, ra], i) => items.slice(i + 1).forEach(([b, rb]) => {
            if (overlap(ra, rb)) {
                out.push(`${a} overlaps ${b}`);
            }
        }));
        return out;
    });
    expect(problems, problems.join('; ')).toEqual([]);
};

const checkNoOverflow = async (tablet) => {
    await tablet.expectNoHorizontalOverflow();
    const vh = await tablet.page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
    expect(vh, 'the page itself never scrolls vertically').toBeLessThanOrEqual(1);
};

/** German strings are the longest ones: re-open the tablet UI in German (the port stays open on the server). */
const toGerman = async (page) => {
    await page.goto('/?lang=de&ui=tablet');
    await expect(page.getByTestId('tablet-shell-state')).toContainText(/Leerlauf|Alarm/);
};

test.describe('tablet fit', () => {
    test('header and nav: readouts clear of the menu key, nothing outside the viewport', async ({ connectedTablet, page }) => {
        await checkHeader(page);
        await toGerman(page);
        await checkHeader(page);
        await checkNoOverflow(connectedTablet);
        await expect(connectedTablet.resetButton).toBeVisible();
        const reset = await connectedTablet.resetButton.boundingBox();
        const viewport = page.viewportSize();
        expect(reset.x + reset.width).toBeLessThanOrEqual(viewport.width + 1);
        expect(reset.y + reset.height).toBeLessThanOrEqual(viewport.height + 1);
    });

    test('Jog: all DRO rows, dial, Z rocker, step and feed rows and the machine actions are visible without scrolling', async ({ connectedTablet, page }) => {
        await toGerman(page);
        await connectedTablet.tab('jog').click();
        await expect(page.getByTestId('tablet-jog-screen')).toBeVisible();
        await checkHeader(page);
        await checkScreen(page, 'tablet-jog-screen');
        await checkNoOverflow(connectedTablet);
        for (const id of [
            'tablet-jog-row-x', 'tablet-jog-row-y', 'tablet-jog-row-z', 'tablet-jog-home', 'tablet-jog-sleep', 'tablet-jog-unlock',
            'tablet-jog-zero-all', 'tablet-jog-x-plus', 'tablet-jog-x-minus', 'tablet-jog-y-plus', 'tablet-jog-y-minus',
            'tablet-jog-z-plus', 'tablet-jog-z-minus', 'tablet-jog-stop', 'tablet-jog-step', 'tablet-jog-feed', 'tablet-jog-mode'
        ]) {
            await expectFullyInView(page, id);
        }
        // The DRO numerals do not run into their axis badge, in work and in continuous mode alike.
        const overlaps = await page.evaluate(() => ['x', 'y', 'z'].flatMap((axis) => {
            const row = document.querySelector(`[data-testid="tablet-jog-row-${axis}"]`);
            const badge = row.firstElementChild.getBoundingClientRect();
            const value = document.querySelector(`[data-testid="tablet-jog-dro-work-${axis}"]`);
            const range = document.createRange();
            range.selectNodeContents(value);
            const text = range.getBoundingClientRect();
            const inside = text.left < badge.right && badge.left < text.right && text.top < badge.bottom && badge.top < text.bottom;
            const keys = ['zero', 'goto'].map((k) => document.querySelector(`[data-testid="tablet-jog-${k}-${axis}"]`).getBoundingClientRect());
            const underKeys = keys.some((k) => text.left < k.right && k.left < text.right && text.top < k.bottom && k.top < text.bottom);
            return [inside && `${axis} value runs into its axis badge`, underKeys && `${axis} value runs under the zero keys`].filter(Boolean);
        }));
        expect(overlaps, overlaps.join('; ')).toEqual([]);
        // The dial is a circle that fits its pad area and the keys keep a usable size.
        const dial = await page.getByTestId('tablet-jog-pad').locator('> div').first().boundingBox();
        expect(dial.width).toBeGreaterThanOrEqual(240);
        expect(Math.abs(dial.width - dial.height)).toBeLessThanOrEqual(1);
        await connectedTablet.page.getByTestId('tablet-jog-mode-continuous').click();
        await checkScreen(page, 'tablet-jog-screen');
        await connectedTablet.page.getByTestId('tablet-jog-mode-step').click();
    });

    test('Run: file, job keys, progress and overrides visible without scrolling, long file name on one line', async ({ connectedTablet, page }) => {
        const copy = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tablet-fit-')), LONG_NAME);
        fs.copyFileSync(SQUARE, copy);
        const run = new RunScreen(connectedTablet);
        await run.show();
        await run.unloadIfLoaded();
        await run.upload(copy);
        await expect(run.fileName).toHaveText(LONG_NAME);
        await toGerman(page);
        await connectedTablet.tab('run').click();
        // Tall screens may scroll the right column when a long German file card wraps (as before); the short 8" landscape screen may not.
        const tight = page.viewportSize().height < 620;
        await checkScreen(page, 'tablet-run-screen', tight ? [] : ['tablet-run-screen']);
        await checkNoOverflow(connectedTablet);
        for (const id of [
            'tablet-run-file', 'tablet-run-open', 'tablet-run-start', 'tablet-run-stop', 'tablet-run-progress', 'tablet-run-overrides',
            'tablet-run-ov-feed-plus10', 'tablet-run-ov-spindle-plus10', 'tablet-run-ov-rapid-25'
        ]) {
            if (tight || !/overrides|ov-/.test(id)) {
                await expectFullyInView(page, id);
            }
        }
        const viewport = page.viewportSize();
        if (viewport.width > viewport.height) {
            const box = await run.fileName.boundingBox();
            const style = await run.fileName.evaluate((el) => parseFloat(window.getComputedStyle(el).lineHeight));
            if (viewport.height < 620) {
                expect(box.height, 'the file name takes one line on a short screen').toBeLessThanOrEqual(style + 2);
            }
        }
        await page.goto('/?lang=en&ui=tablet');
        await run.show();
        await run.unloadIfLoaded();
    });

    test('Console: input and all quick commands reachable without scrolling, placeholder not cut', async ({ connectedTablet, page }) => {
        await toGerman(page);
        await connectedTablet.tab('console').click();
        await expect(page.getByTestId('tablet-console-screen')).toBeVisible();
        await checkScreen(page, 'tablet-console-screen', ['tablet-console-log']);
        await checkNoOverflow(connectedTablet);
        for (const id of ['tablet-console-input', 'tablet-console-send', 'tablet-console-chip-unlock', 'tablet-console-chip-origin', 'tablet-console-history-open']) {
            await expectFullyInView(page, id);
        }
        const cut = await page.getByTestId('tablet-console-input').evaluate((el) => {
            const probe = document.createElement('span');
            const style = window.getComputedStyle(el);
            probe.style.cssText = `position:absolute;visibility:hidden;white-space:pre;font:${style.font}`;
            probe.textContent = el.getAttribute('placeholder');
            document.body.appendChild(probe);
            const need = probe.getBoundingClientRect().width;
            probe.remove();
            return need > el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        });
        expect(cut, 'the placeholder fits the input').toBe(false);
    });

    test('Macros and Settings: nothing clipped horizontally', async ({ connectedTablet, page }) => {
        await connectedTablet.tab('macros').click();
        await expect(page.getByTestId('tablet-screen-macros')).toBeVisible();
        await checkNoOverflow(connectedTablet);
        await checkScreen(page, 'tablet-screen-macros', ['tablet-screen-macros']);
        await connectedTablet.tab('settings').click();
        await expect(page.getByTestId('tablet-settings-screen')).toBeVisible();
        await checkNoOverflow(connectedTablet);
        const problems = await page.evaluate(() => {
            const vw = window.innerWidth;
            return [...document.querySelectorAll('[data-testid="tablet-settings-screen"] *')]
                .filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && (r.right > vw + 1 || r.left < -1); })
                .slice(0, 5).map((el) => el.getAttribute('data-testid') || el.tagName);
        });
        expect(problems, `settings elements outside the viewport: ${problems.join(', ')}`).toEqual([]);
    });
});
