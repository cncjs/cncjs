// @ts-check

/**
 * Cuts the page's Socket.IO connection from the outside, the way a flaky network does: the WebSocket is
 * closed on both ends (so the server sees a disconnect) and the context stays offline for `downMs`, then the
 * client's Manager reconnects on its own. Install it BEFORE the page loads: `routeWebSocket` only sees
 * connections that are opened after it is set.
 *
 * @param {import('@playwright/test').Page} page
 */
async function installSocketTap(page) {
    /** @type {Array<{ page: import('@playwright/test').WebSocketRoute, server: import('@playwright/test').WebSocketRoute }>} */
    let open = [];
    let connections = 0;

    await page.routeWebSocket(/\/socket\.io\//, (route) => {
        connections += 1;
        const server = route.connectToServer();
        open.push({ page: route, server });
    });

    return {
        /** Number of WebSocket connections the page has opened so far. */
        get connections() {
            return connections;
        },

        /** @param {{ downMs?: number }} [options] */
        async drop({ downMs = 2000 } = {}) {
            const context = page.context();
            await context.setOffline(true);
            const closing = open;
            open = [];
            await Promise.all(closing.map(async (entry) => {
                await entry.server.close({ code: 1006, reason: 'e2e drop' }).catch(() => {});
                await entry.page.close({ code: 1006, reason: 'e2e drop' }).catch(() => {});
            }));
            await page.waitForTimeout(downMs);
            await context.setOffline(false);
        }
    };
}

module.exports = { installSocketTap };
