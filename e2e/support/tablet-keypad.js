// @ts-check
const { expect } = require('@playwright/test');
const { io } = require('socket.io-client');

const PORT = Number(process.env.CNCJS_E2E_PORT || 8100);

/**
 * Helper for the wireless keypad of the e2e stack. The stack starts the server with CNCJS_KEYPAD_FAKE=1, which gives it a
 * virtual keypad and the `keypad:fake` socket event (never available in production). REST calls use a token
 * from `/api/signin` (sessions are off in the e2e config).
 */
class KeypadApi {
    /** @param {import('@playwright/test').APIRequestContext} request */
    constructor(request) {
        this.request = request;
        this.headers = null;
    }

    async auth() {
        if (!this.headers) {
            const res = await this.request.post('/api/signin', { data: {} });
            expect(res.ok()).toBeTruthy();
            this.token = (await res.json()).token;
            this.headers = { Authorization: `Bearer ${this.token}` };
        }
        return this.headers;
    }

    async update(data) {
        const res = await this.request.put('/api/keypad', { data, headers: await this.auth() });
        expect(res.ok()).toBeTruthy();
        return (await res.json());
    }

    /** Back to the defaults, switched off (what the stack starts with). */
    async reset() {
        await this.update({
            enabled: false, device: '', port: '', mode: 'step', steps: [0.01, 0.1, 1, 10], feedrate: 1000,
            mapping: {
                KEY_KP8: 'jog:y+', KEY_KP2: 'jog:y-', KEY_KP4: 'jog:x-', KEY_KP6: 'jog:x+', KEY_KP9: 'jog:z+', KEY_KP3: 'jog:z-',
                KEY_KP5: 'mode:toggle', KEY_KPPLUS: 'step:next', KEY_KPMINUS: 'step:prev', KEY_KP7: 'goto:xy', KEY_KP1: 'zero:all',
                KEY_KP0: 'feed:hold', KEY_KPENTER: 'cycle:start', KEY_KPDOT: 'program:stop', KEY_KPASTERISK: 'unlock',
            },
        });
    }

    /** Presses a key of the virtual keypad and releases it again (`hold` ms later). */
    async press(key, hold = 0) {
        await this.auth();
        const socket = io(`http://127.0.0.1:${PORT}`, { forceNew: true, reconnection: false, auth: { token: this.token } });
        try {
            await new Promise((resolve, reject) => {
                socket.on('startup', resolve);
                socket.on('connect_error', reject);
            });
            socket.emit('keypad:fake', { key, value: 1 });
            if (hold > 0) {
                await new Promise((resolve) => setTimeout(resolve, hold));
            }
            socket.emit('keypad:fake', { key, value: 0 });
            // the event is processed in order on the server; give the round trip a moment
            await new Promise((resolve) => setTimeout(resolve, 60));
        } finally {
            socket.close();
        }
    }
}

module.exports = { KeypadApi };
