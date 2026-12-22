// @ts-check
const path = require('path');
const { test, expect } = require('../support/test');

const ARTIFACTS = path.join(__dirname, '../artifacts/grbl-bugs');

test('jog clicks in a row are serialized and every step arrives', async ({ connectedWs: ws, page }) => {
    const move = page.getByRole('button', { name: 'Move X positive', exact: true });
    await move.click();
    await move.click();
    await move.click();
    await expect(ws.dro('X')).toHaveText('3.000');
    await expect(ws.stateBadge('Idle')).toBeVisible();
    await page.screenshot({ path: path.join(ARTIFACTS, 'jog-sequence.png') });
});

// The desktop disables the jog/MDI controls while a program runs, so the server-side rejection of
// `gcode` commands during a job (B9) is covered by the Grbl unit tests, not here.
