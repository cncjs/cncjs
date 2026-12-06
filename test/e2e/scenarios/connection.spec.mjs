import { test, expect } from '../support/fixture.mjs';

const connectionWidget = (cnc) => cnc.page.getByRole('region', { name: 'Connection widget' });
const disconnectedBanner = (cnc) => cnc.page.getByText('Disconnected from the server.', { exact: true });
const restoringStatus = (cnc) => connectionWidget(cnc).getByRole('status').filter({ hasText: 'Restoring connection' });
const openButton = (cnc) => connectionWidget(cnc).getByRole('button', { name: 'Open', exact: true });
const closeButton = (cnc) => connectionWidget(cnc).getByRole('button', { name: 'Close', exact: true });

async function selectVirtualPort(cnc) {
  const widget = connectionWidget(cnc);
  const portField = widget.locator('.form-group').filter({ hasText: 'Port' }).first();

  await expect(widget.getByRole('button', { name: 'Refresh ports' })).toBeEnabled();
  await widget.getByRole('checkbox', { name: 'Connect automatically' }).check();
  await portField.locator('.Select-control').click();
  await portField.getByRole('option', { name: cnc.port, exact: true }).click();
  await expect(portField.getByText(cnc.port, { exact: true })).toBeVisible();
  await expect(openButton(cnc)).toBeEnabled();
}

async function openVirtualPort(cnc) {
  await selectVirtualPort(cnc);
  await openButton(cnc).click();
  await expect(closeButton(cnc)).toBeEnabled();
  await expect.poll(async () => (await cnc.stats()).open).toBe(1);
}

async function refreshPorts(cnc) {
  const refresh = connectionWidget(cnc).getByRole('button', { name: 'Refresh ports' });
  await expect(refresh).toBeEnabled();
  await refresh.click();
  await expect(refresh).toBeEnabled();
}

async function expectOfflineRecovery(cnc) {
  await expect(disconnectedBanner(cnc)).toBeVisible();
  await expect(restoringStatus(cnc)).toBeVisible();
  await expect(restoringStatus(cnc).getByRole('link')).toHaveCount(0);
  await expect(closeButton(cnc)).toBeDisabled();
}

async function expectAttached(cnc) {
  await expect(disconnectedBanner(cnc)).toBeHidden({ timeout: 15000 });
  await expect(restoringStatus(cnc)).toBeHidden({ timeout: 15000 });
  await expect(closeButton(cnc)).toBeEnabled({ timeout: 15000 });
}

test('reconnecting with no open port does not open or attach the selected port', async ({ cnc }) => {
  await selectVirtualPort(cnc);
  await cnc.drop();
  await expect(disconnectedBanner(cnc)).toBeVisible();
  await expect(restoringStatus(cnc)).toBeHidden();
  await expect(openButton(cnc)).toBeEnabled();
  await cnc.screenshot('no-machine-offline');

  // An offline Open must not be buffered and sent when the transport returns.
  await openButton(cnc).click();
  await cnc.release();
  await expect(disconnectedBanner(cnc)).toBeHidden({ timeout: 15000 });
  await refreshPorts(cnc);
  await expect(openButton(cnc)).toBeEnabled();
  expect(await cnc.stats()).toMatchObject({ open: 0, attach: 0 });
  await cnc.screenshot('no-machine-reconnected');
});

test('reconnect attaches without reopening and retains the loaded G-code', async ({ cnc }) => {
  await openVirtualPort(cnc);
  const visualizer = cnc.page.getByRole('region', { name: '3D Visualizer widget' });
  const upload = visualizer.getByRole('button', { name: 'Upload G-code', exact: true });
  const filename = visualizer.getByText('recovery-part.nc', { exact: true }).filter({ visible: true });
  await expect(upload).toBeEnabled();
  const [chooser] = await Promise.all([
    cnc.page.waitForEvent('filechooser'),
    upload.click()
  ]);
  await chooser.setFiles({
    name: 'recovery-part.nc',
    mimeType: 'text/plain',
    buffer: Buffer.from('G21\nG90\nG0 X1 Y1\n')
  });
  await expect(filename).toBeVisible();
  await expect(visualizer.getByRole('button', { name: 'Close G-code file' })).toBeEnabled();
  await cnc.screenshot('machine-open-gcode-loaded');

  await cnc.drop();
  await expectOfflineRecovery(cnc);
  await expect(filename).toBeVisible();
  await cnc.screenshot('machine-offline-restoring');

  await cnc.release();
  await expectAttached(cnc);
  await expect(filename).toBeVisible();
  await expect(visualizer.getByRole('button', { name: 'Close G-code file' })).toBeEnabled();
  expect(await cnc.stats()).toMatchObject({ open: 1, attach: 1 });
  await cnc.screenshot('machine-reattached-gcode-retained');
});

test('reattaching clears G-code unloaded by another client while offline', async ({ cnc }) => {
  test.setTimeout(60000);
  await openVirtualPort(cnc);

  const visualizer = cnc.page.getByRole('region', { name: '3D Visualizer widget' });
  const filename = visualizer.getByText('shared-recovery.nc', { exact: true }).filter({ visible: true });
  const closeFile = visualizer.getByRole('button', { name: 'Close G-code file' });
  const [chooser] = await Promise.all([
    cnc.page.waitForEvent('filechooser'),
    visualizer.getByRole('button', { name: 'Upload G-code', exact: true }).click()
  ]);
  await chooser.setFiles({
    name: 'shared-recovery.nc',
    mimeType: 'text/plain',
    buffer: Buffer.from('G21\nG90\nG0 X1 Y1\n')
  });
  await expect(filename).toBeVisible();
  await expect(closeFile).toBeEnabled();

  const other = await cnc.newClient();
  await selectVirtualPort(other);
  await openButton(other).click();
  await expect(closeButton(other)).toBeEnabled();
  await expect.poll(async () => (await cnc.stats()).open).toBe(2);
  const otherVisualizer = other.page.getByRole('region', { name: '3D Visualizer widget' });
  const otherFilename = otherVisualizer.getByText('shared-recovery.nc', { exact: true }).filter({ visible: true });
  const otherCloseFile = otherVisualizer.getByRole('button', { name: 'Close G-code file' });
  await expect(otherFilename).toBeVisible();
  await expect(otherCloseFile).toBeEnabled();

  await cnc.dropPrimary();
  await expectOfflineRecovery(cnc);
  await expect(filename).toBeVisible();
  await expect(disconnectedBanner(other)).toBeHidden();
  await expect(closeButton(other)).toBeEnabled();
  await cnc.screenshot('primary-offline-with-gcode');
  await cnc.screenshot('other-client-online-with-gcode', other.page);

  await otherCloseFile.click();
  await expect(otherCloseFile).toBeDisabled();
  await expect(otherFilename).toBeHidden();
  await expect(filename).toBeVisible();
  await cnc.screenshot('other-client-unloaded-gcode', other.page);
  await cnc.screenshot('primary-offline-retains-stale-gcode');

  await cnc.releasePrimary();
  await expectAttached(cnc);
  await expect(filename).toBeHidden();
  await expect(closeFile).toBeDisabled();
  await expect(visualizer.getByRole('button', { name: 'Upload G-code', exact: true })).toBeEnabled();
  expect(await cnc.stats()).toMatchObject({ open: 2, attach: 1 });
  await cnc.screenshot('primary-reattached-gcode-cleared');
});

test('an acknowledgement from a disconnected attach cannot complete a newer restoration', async ({ cnc }) => {
  test.setTimeout(60000);
  await openVirtualPort(cnc);
  const consoleWidget = cnc.page.getByRole('region', { name: 'Console widget' });
  await consoleWidget.getByRole('button', { name: 'Show command input' }).click();
  const command = consoleWidget.getByRole('textbox', { name: 'Command' });
  await expect(command).toBeVisible();
  const before = await cnc.stats();
  const receivedFrames = [];
  cnc.page.on('websocket', socket => {
    socket.on('framereceived', event => {
      receivedFrames.push(String(event.payload));
    });
  });

  await cnc.holdAttach();
  await cnc.drop();
  await expectOfflineRecovery(cnc);
  await cnc.release();
  await expect(disconnectedBanner(cnc)).toBeHidden({ timeout: 15000 });
  await expect.poll(async () => (await cnc.stats()).queuedAttaches, { timeout: 15000 }).toBe(1);
  await expect(restoringStatus(cnc)).toBeVisible();
  await expect(closeButton(cnc)).toBeDisabled();
  await cnc.screenshot('first-attach-awaiting-acknowledgement');

  await cnc.drop();
  await expectOfflineRecovery(cnc);
  await cnc.screenshot('second-disconnect-restoring');
  await cnc.release();
  await expect(disconnectedBanner(cnc)).toBeHidden({ timeout: 15000 });
  await expect.poll(async () => (await cnc.stats()).queuedAttaches, { timeout: 15000 }).toBe(2);
  await expect(restoringStatus(cnc)).toBeVisible();
  await expect(closeButton(cnc)).toBeDisabled();

  // Deliver the old ACK ID on the active transport while the new ACK is held.
  const staleAckId = await cnc.sendStaleAttachAck();
  await expect.poll(() => receivedFrames.some(frame => frame === `43${staleAckId}["Stale attach failed"]`)).toBe(true);
  expect(await cnc.stats()).toMatchObject({ open: 1, attach: 2, queuedAttaches: 1 });
  await expect(restoringStatus(cnc)).toBeVisible();
  await expect(closeButton(cnc)).toBeDisabled();
  await cnc.screenshot('stale-ack-delivered-new-attach-pending');

  await command.fill('?');
  await command.press('Enter');
  await expect(command).toHaveValue('');
  expect((await cnc.stats()).write).toBe(before.write);

  await cnc.releaseAttach();
  await expectAttached(cnc);
  await cnc.screenshot('new-attach-acknowledged');
  await command.fill('?');
  await command.press('Enter');
  await expect.poll(async () => (await cnc.stats()).write).toBe(before.write + 1);
  // The ordered Close acknowledgement also proves the blocked write was not sent.
  await closeButton(cnc).click();
  await expect(openButton(cnc)).toBeEnabled();
  expect(await cnc.stats()).toMatchObject({ open: 1, attach: 2, write: before.write + 1, queuedAttaches: 0 });
});

test('a delayed attach keeps Close disabled and blocks writes until acknowledged', async ({ cnc }) => {
  await openVirtualPort(cnc);
  const consoleWidget = cnc.page.getByRole('region', { name: 'Console widget' });
  await consoleWidget.getByRole('button', { name: 'Show command input' }).click();
  const command = consoleWidget.getByRole('textbox', { name: 'Command' });
  await expect(command).toBeVisible();
  const before = await cnc.stats();

  await cnc.holdAttach();
  await cnc.drop();
  await expectOfflineRecovery(cnc);
  await cnc.release();
  await expect(disconnectedBanner(cnc)).toBeHidden({ timeout: 15000 });
  await expect.poll(async () => (await cnc.stats()).attach, { timeout: 15000 }).toBe(1);
  await expect(restoringStatus(cnc)).toBeVisible();
  await expect(closeButton(cnc)).toBeDisabled();
  await cnc.screenshot('attach-awaiting-acknowledgement');

  await command.fill('?');
  await command.press('Enter');
  await expect(command).toHaveValue('');
  expect((await cnc.stats()).write).toBe(before.write);

  await cnc.releaseAttach();
  await expectAttached(cnc);
  await cnc.screenshot('delayed-attach-complete');

  // A post-attach write and Close form an ordered barrier for the blocked write.
  await command.fill('?');
  await command.press('Enter');
  await expect.poll(async () => (await cnc.stats()).write).toBe(before.write + 1);
  await closeButton(cnc).click();
  await expect(openButton(cnc)).toBeEnabled();
  expect(await cnc.stats()).toMatchObject({ open: 1, attach: 1, write: before.write + 1 });
});

test('a missing server target fails attachment without reopening the port', async ({ cnc }) => {
  await openVirtualPort(cnc);
  await cnc.drop();
  await expectOfflineRecovery(cnc);
  await cnc.closeServerPort();
  await cnc.release();
  await expect(disconnectedBanner(cnc)).toBeHidden({ timeout: 15000 });
  await expect(restoringStatus(cnc)).toBeHidden({ timeout: 15000 });
  await expect(openButton(cnc)).toBeEnabled({ timeout: 15000 });
  await refreshPorts(cnc);
  expect(await cnc.stats()).toMatchObject({ open: 1, attach: 1 });
  await cnc.screenshot('missing-target-attach-failed');

  // Once recovery has failed, a new connection requires an explicit Open.
  await openButton(cnc).click();
  await expect(closeButton(cnc)).toBeEnabled();
  await expect.poll(async () => (await cnc.stats()).open).toBe(2);
  await cnc.screenshot('missing-target-manually-reopened');
});

test('returning to Workspace while offline preserves the recovery state', async ({ cnc }) => {
  await openVirtualPort(cnc);
  await cnc.drop();
  await expectOfflineRecovery(cnc);

  // The app keeps Workspace mounted while Settings is displayed.
  await cnc.page.getByRole('link', { name: 'Settings', exact: true }).click();
  await expect(cnc.page).toHaveURL(/#\/settings(?:\/|$)/);
  await expect(connectionWidget(cnc)).toBeHidden();
  await cnc.page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Workspace', exact: true }).click();
  await expect(cnc.page).toHaveURL(/#\/workspace$/);
  await expectOfflineRecovery(cnc);
  await cnc.screenshot('workspace-returned-offline');

  await cnc.release();
  await expectAttached(cnc);
  expect(await cnc.stats()).toMatchObject({ open: 1, attach: 1 });
  await cnc.screenshot('workspace-returned-reattached');
});

test('manual Close prevents automatic reopening on refresh and reconnect', async ({ cnc }) => {
  await openVirtualPort(cnc);
  await closeButton(cnc).click();
  await expect(openButton(cnc)).toBeEnabled();
  await refreshPorts(cnc);
  await expect(openButton(cnc)).toBeEnabled();
  expect(await cnc.stats()).toMatchObject({ open: 1, attach: 0 });
  await cnc.screenshot('manual-close');

  await cnc.drop();
  await expect(disconnectedBanner(cnc)).toBeVisible();
  await cnc.release();
  await expect(disconnectedBanner(cnc)).toBeHidden({ timeout: 15000 });
  await refreshPorts(cnc);
  await expect(openButton(cnc)).toBeEnabled();
  expect(await cnc.stats()).toMatchObject({ open: 1, attach: 0 });
  await cnc.screenshot('manual-close-after-reconnect');
});
