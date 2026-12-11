import { test, expect } from '../support/fixture.mjs';

const html = (name, height) => `<!doctype html><html><body style="height:${height}px;margin:0"><main>${name}</main><script>
window.messages = [];
window.addEventListener('message', event => {
  if (event.source === parent && event.data && event.data.action) {
    const { type, payload } = event.data.action;
    window.messages.push({ type, payload });
  }
});
</script></body></html>`;

async function editWidget(page, widget, title, url) {
  await widget.getByRole('button', { name: 'Edit widget settings' }).click();
  await page.locator('.form-group').filter({ hasText: 'Title' }).locator('input').fill(title);
  await page.getByPlaceholder('/widget/').fill(url);
  await page.getByRole('button', { name: 'Save Changes' }).click();
}

async function frameOf(widget, expectedUrl) {
  const handle = await widget.locator('iframe').elementHandle();
  const frame = await handle.contentFrame();
  await expect.poll(() => frame.evaluate(() => ({
    url: location.origin + location.pathname,
    ready: Array.isArray(window.messages)
  })).catch(() => null)).toEqual({ url: expectedUrl, ready: true });
  return frame;
}

async function send(frame, origin, type, payload) {
  await frame.evaluate(({ origin, type, payload }) => {
    const token = new URL(location.href).searchParams.get('token');
    parent.postMessage({ token, action: { type, payload } }, origin);
  }, { origin, type, payload });
}

async function expectSnapshots(frame, count) {
  const expected = [
    { type: 'change', payload: { port: '', controller: '' } },
    { type: 'widget:state', payload: { fullscreen: false, expanded: true } }
  ];
  await expect.poll(() => frame.evaluate(() => window.messages.filter(({ type }) => type === 'change' || type === 'widget:state')))
    .toEqual(Array.from({ length: count }, () => expected).flat());
}

test('custom widgets handle only their own iframe messages across reload', async ({ cnc }) => {
  const { page } = cnc;
  const origin = new URL(page.url()).origin;
  const sameUrl = `${origin}/e2e-widget-a`;
  const crossUrl = `http://localhost:${new URL(origin).port}/e2e-widget-b`;
  const thirdUrl = `${origin}/e2e-widget-c`;
  const fixtures = new Map([[sameUrl, ['Widget A', 100]], [crossUrl, ['Widget B', 150]], [thirdUrl, ['Widget C', 200]]]);
  await page.route(url => fixtures.has(`${url.origin}${url.pathname}`), route => {
    const url = new URL(route.request().url());
    const [name, height] = fixtures.get(`${url.origin}${url.pathname}`);
    return route.fulfill({ status: 200, contentType: 'text/html', body: html(name, height) });
  });

  await page.getByRole('button', { name: /Manage Widgets/ }).first().click();
  await page.locator('.panel').filter({ hasText: 'Custom Widget' }).locator('.react-toggle').click();
  await page.getByRole('button', { name: 'OK', exact: true }).click();
  const a = page.locator('[data-widget-id="custom"]');
  await editWidget(page, a, 'Protocol A', sameUrl);
  await a.getByRole('button', { name: 'More options' }).click();
  await a.getByRole('menuitem', { name: 'Fork Widget' }).click();
  await page.getByRole('button', { name: 'OK', exact: true }).click();
  const b = page.locator('[data-widget-id^="custom:"]').first();
  await editWidget(page, b, 'Protocol B', crossUrl);
  await a.getByRole('button', { name: 'More options' }).click();
  await a.getByRole('menuitem', { name: 'Fork Widget' }).click();
  await page.getByRole('button', { name: 'OK', exact: true }).click();
  const c = page.locator('[data-widget-id^="custom:"]').last();
  await editWidget(page, c, 'Protocol C', thirdUrl);
  let frameA = await frameOf(a, sameUrl);
  let frameB = await frameOf(b, crossUrl);
  let frameC = await frameOf(c, thirdUrl);
  await expect(frameA.locator('main')).toHaveText('Widget A');
  await expect(frameB.locator('main')).toHaveText('Widget B');
  await expect(frameC.locator('main')).toHaveText('Widget C');

  const initialHeightA = await a.locator('iframe').evaluate(element => element.style.height);
  const initialHeightC = await c.locator('iframe').evaluate(element => element.style.height);
  await send(frameB, origin, 'connect');
  await expectSnapshots(frameB, 1);
  await expectSnapshots(frameA, 0);
  await expectSnapshots(frameC, 0);
  await send(frameB, origin, 'resize', { scrollHeight: 240 });
  await expect.poll(() => b.locator('iframe').evaluate(element => element.style.height)).toBe('240px');
  expect(await a.locator('iframe').evaluate(element => element.style.height)).toBe(initialHeightA);
  expect(await c.locator('iframe').evaluate(element => element.style.height)).toBe(initialHeightC);
  await send(frameA, origin, 'resize', { scrollHeight: 280 });
  await expect.poll(() => a.locator('iframe').evaluate(element => element.style.height)).toBe('280px');
  expect(await b.locator('iframe').evaluate(element => element.style.height)).toBe('240px');
  expect(await c.locator('iframe').evaluate(element => element.style.height)).toBe(initialHeightC);
  await send(frameA, origin, 'connect');
  await expectSnapshots(frameA, 1);
  await expectSnapshots(frameB, 1);
  await expectSnapshots(frameC, 0);
  await send(frameC, origin, 'resize', { scrollHeight: 320 });
  await expect.poll(() => c.locator('iframe').evaluate(element => element.style.height)).toBe('320px');
  expect(await a.locator('iframe').evaluate(element => element.style.height)).toBe('280px');
  expect(await b.locator('iframe').evaluate(element => element.style.height)).toBe('240px');
  await send(frameC, origin, 'connect');
  await expectSnapshots(frameC, 1);
  await expectSnapshots(frameA, 1);
  await expectSnapshots(frameB, 1);

  await send(frameB, origin, 'widget:setState', { expanded: false });
  await expect(b.getByRole('button', { name: 'Expand' })).toBeVisible();
  await expect.poll(() => frameB.evaluate(() => window.messages.filter(message => message.type === 'widget:state').at(-1).payload.expanded)).toBe(false);
  await expect(a.getByRole('button', { name: 'Collapse' })).toBeVisible();
  await expect(c.getByRole('button', { name: 'Collapse' })).toBeVisible();
  await send(frameB, origin, 'widget:setState', { expanded: true });
  await expect(b.getByRole('button', { name: 'Collapse' })).toBeVisible();
  await send(frameB, origin, 'widget:setState', { fullscreen: true });
  await expect(b.getByRole('button', { name: 'Collapse' })).toHaveAttribute('disabled', '');
  await expect.poll(() => frameB.evaluate(() => window.messages.filter(message => message.type === 'widget:state').at(-1).payload.fullscreen)).toBe(true);
  await send(frameB, origin, 'widget:setState', { expanded: false });
  await expect(b.getByRole('button', { name: 'Collapse' })).toHaveAttribute('disabled', '');
  await send(frameB, origin, 'widget:setState', { fullscreen: false });
  await expect(b.getByRole('button', { name: 'Collapse' })).not.toHaveAttribute('disabled', '');
  await expect.poll(() => frameB.evaluate(() => window.messages.filter(message => message.type === 'widget:state').at(-1).payload.fullscreen)).toBe(false);
  await expect(a.getByRole('button', { name: 'Collapse' })).not.toHaveAttribute('disabled', '');
  await expect(c.getByRole('button', { name: 'Collapse' })).not.toHaveAttribute('disabled', '');

  await a.getByRole('button', { name: 'Collapse' }).click();
  await expect.poll(() => page.evaluate(() => {
    const state = JSON.parse(localStorage.cnc).state.widgets.custom;
    return { title: state.title, url: state.url, disabled: state.disabled, minimized: state.minimized };
  })).toEqual({ title: 'Protocol A', url: sameUrl, disabled: false, minimized: true });
  await page.reload();
  await expect(a.getByRole('button', { name: 'Expand' })).toBeVisible();
  await expect(b).toBeVisible();
  await expect(c).toBeVisible();
  frameA = await frameOf(a, sameUrl);
  frameB = await frameOf(b, crossUrl);
  frameC = await frameOf(c, thirdUrl);
  await a.getByRole('button', { name: 'Expand' }).click();
  const expandedState = { type: 'widget:state', payload: { fullscreen: false, expanded: true } };
  await expect.poll(() => frameA.evaluate(() => window.messages)).toEqual([expandedState]);
  await send(frameB, origin, 'connect');
  await expectSnapshots(frameB, 1);
  await expect.poll(() => frameA.evaluate(() => window.messages)).toEqual([expandedState]);
  await send(frameA, origin, 'connect');
  await expect.poll(() => frameA.evaluate(() => window.messages)).toEqual([
    expandedState,
    { type: 'change', payload: { port: '', controller: '' } },
    expandedState
  ]);
  await expectSnapshots(frameB, 1);
  await expectSnapshots(frameC, 0);
  await send(frameC, origin, 'connect');
  await expectSnapshots(frameC, 1);
  expect(await cnc.stats()).toMatchObject({ open: 0, attach: 0 });
});
