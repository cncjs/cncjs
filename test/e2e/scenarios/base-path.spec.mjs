import { test, expect } from '../support/fixture.mjs';

test.use({ basePath: '/cnc/', locale: 'de' });

test('loads and connects under a base path without requesting anything outside it', async ({ cnc }) => {
  const { page } = cnc;
  const paths = [];
  const failed = [];
  const sockets = [];
  page.on('response', response => {
    const { hostname, pathname } = new URL(response.url());
    if (hostname !== '127.0.0.1') {
      return;
    }
    paths.push(pathname);
    if (response.status() >= 400) {
      failed.push(`${response.status()} ${pathname}`);
    }
  });
  page.on('websocket', socket => sockets.push(new URL(socket.url()).pathname));

  // The fixture has already loaded the page. Load it again to record every request.
  await page.reload();
  await expect(page.locator('#sidebar')).toBeVisible();
  await expect.poll(() => sockets).toContain('/cnc/socket.io/');

  expect(paths).toContain('/cnc/api/signin');
  expect(paths).toContain('/cnc/i18n/de/resource.json');
  expect(paths.filter(pathname => !pathname.startsWith('/cnc/'))).toEqual([]);
  expect(failed).toEqual([]);
});
