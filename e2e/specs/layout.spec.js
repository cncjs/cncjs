// @ts-check
const { test, expect } = require('../support/test');

// Runs on the tablet viewports only (see playwright.config.js). No pixel assertions yet:
// we only guard against a collapsed layout and keep a screenshot as artifact.
test('workspace renders without layout collapse', async ({ ws, page }, testInfo) => {
    const viewport = page.viewportSize();
    await expect(ws.header('Reset')).toBeVisible();
    await expect(ws.dro('X')).toBeVisible();

    const { scrollWidth, innerWidth } = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth
    }));
    expect(scrollWidth, 'no horizontal page overflow').toBeLessThanOrEqual(innerWidth + 1);

    for (const locator of [ws.openButton, page.getByRole('button', { name: 'Upload G-code' }), ws.dro('X')]) {
        const box = await locator.boundingBox();
        expect(box).not.toBeNull();
        expect(box.width).toBeGreaterThan(10);
        expect(box.height).toBeGreaterThan(10);
        expect(box.x + box.width).toBeLessThanOrEqual(viewport.width + 1);
    }

    await page.screenshot({ path: testInfo.outputPath(`layout-${testInfo.project.name}.png`), fullPage: true });
});
