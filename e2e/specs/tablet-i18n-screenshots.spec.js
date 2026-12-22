// @ts-check
const path = require('path');
const { test, expect } = require('../support/tablet');
const { SERIAL_PATH } = require('../support/app');

// German review screenshots of the tablet UI plus an automatic truncation check. On demand only:
// `E2E_SCREENSHOTS=1 yarn e2e e2e/specs/tablet-i18n-screenshots.spec.js`.
// Output: e2e/artifacts/pwa-i18n/<project>-de-<shot>.png (Playwright wipes e2e/artifacts at the start of a run).
const OUT_DIR = path.join(__dirname, '..', 'artifacts', 'pwa-i18n');

test.skip(!process.env.E2E_SCREENSHOTS, 'screenshots are produced on demand');

// Elements whose text is clipped (ellipsis or hidden overflow) or that overflow their own box.
const findClipped = () => {
    const out = [];
    const root = document.querySelector('[data-testid="tablet-root"]');
    if (!root) return out;
    for (const el of root.querySelectorAll('*')) {
        const style = getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden' || !el.getClientRects().length) continue;
        const hasOwnText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
        if (!hasOwnText) continue;
        // Only boxes that really cut their content count: scroll/hidden overflow or an ellipsis. Glyph boxes that
        // are a few px taller than their line box (overflow: visible) are not clipped, just font metrics.
        const cuts = (axis) => style[axis] !== 'visible' || style.textOverflow === 'ellipsis';
        const clippedX = cuts('overflowX') && el.scrollWidth > el.clientWidth + 1 && style.display !== 'inline';
        const clippedY = cuts('overflowY') && el.scrollHeight > el.clientHeight + 1 && style.display !== 'inline';
        // A single word that broke over several lines ("Vorschub-stopp") is a wrap problem even without clipping.
        const text = el.textContent.trim();
        let brokenWord = false;
        if (!/\s/.test(text) && el.children.length === 0 && el.childNodes.length === 1) {
            const range = document.createRange();
            range.selectNodeContents(el);
            const tops = new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top / 4)));
            brokenWord = tops.size > 1;
        }
        if (brokenWord) {
            out.push(`${el.tagName.toLowerCase()}[${el.getAttribute('data-testid') || el.className}] "${text.slice(0, 40)}" wraps inside a word`);
        }
        if (clippedX || clippedY) {
            out.push(`${el.tagName.toLowerCase()}[${el.getAttribute('data-testid') || el.className}] "${el.textContent.trim().slice(0, 40)}" ${el.scrollWidth}x${el.scrollHeight} in ${el.clientWidth}x${el.clientHeight}`);
        }
    }
    return out;
};

test('German tablet UI screenshots and truncation check', async ({ page, tablet }, testInfo) => {
    test.setTimeout(120000);
    const clipped = [];
    const shot = async (name) => {
        await page.waitForTimeout(500);
        const found = await page.evaluate(findClipped);
        clipped.push(...found.map((f) => `${testInfo.project.name} ${name}: ${f}`));
        await page.screenshot({ path: path.join(OUT_DIR, `${testInfo.project.name}-de-${name}.png`) });
    };

    await page.goto('/?lang=de&ui=tablet');
    await expect(tablet.root).toBeVisible();
    await shot('shell-offline');

    await tablet.openConnectSheet();
    await shot('connect-sheet');
    await tablet.connectSheet.getByTestId('tablet-connect-port').and(page.locator(`[data-port="${SERIAL_PATH}"]`)).click();
    await tablet.connectSheet.getByTestId('tablet-connect-open').click();
    await expect(tablet.connectSheet).toBeHidden();
    await expect(tablet.connectionButton).toHaveAttribute('data-connected', 'true');
    if (await tablet.unlockButton.isVisible()) {
        await tablet.unlockButton.click();
    }
    await page.waitForTimeout(500);

    for (const name of ['jog', 'run', 'console', 'macros']) {
        await tablet.tab(name).click();
        await shot(name);
    }
    await tablet.openMenu();
    await shot('menu');

    expect(clipped, 'clipped German texts').toEqual([]);
});
