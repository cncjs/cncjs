// @ts-check
const { test: tabletTest, expect } = require('./tablet');

/**
 * REST helper for the macros of the e2e stack. With sessions disabled (the e2e config) `POST /api/signin`
 * hands out a token without credentials; it is sent as a Bearer header like the web client does.
 */
class MacroApi {
    /** @param {import('@playwright/test').APIRequestContext} request */
    constructor(request) {
        this.request = request;
        this.headers = null;
    }

    async auth() {
        if (!this.headers) {
            const res = await this.request.post('/api/signin', { data: {} });
            expect(res.ok()).toBeTruthy();
            this.headers = { Authorization: `Bearer ${(await res.json()).token}` };
        }
        return this.headers;
    }

    async list() {
        const res = await this.request.get('/api/macros', { headers: await this.auth() });
        expect(res.ok()).toBeTruthy();
        return (await res.json()).records;
    }

    /** Creates a macro and returns its record (the create call itself does not return the id). */
    async create(name, content) {
        const res = await this.request.post('/api/macros', { data: { name, content }, headers: await this.auth() });
        expect(res.ok()).toBeTruthy();
        const record = (await this.list()).find((m) => m.name === name);
        expect(record).toBeTruthy();
        return record;
    }

    async remove(id) {
        const res = await this.request.delete(`/api/macros/${id}`, { headers: await this.auth() });
        expect(res.ok()).toBeTruthy();
    }

    async clear() {
        const records = await this.list();
        await Promise.all(records.map((m) => this.remove(m.id)));
    }
}

const test = tabletTest.extend({
    // Starts and ends with an empty macro list so specs are independent of each other.
    macroApi: async ({ request }, use) => {
        const api = new MacroApi(request);
        await api.clear();
        await use(api);
        await api.clear();
    }
});

module.exports = { test, expect, MacroApi };
