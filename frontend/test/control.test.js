import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from './dom.js';
import { ConfigStore, App } from '../control/js/config-store.js';
import { ConfigForm } from '../control/js/config-form.js';
import { outputProblem } from '../control/js/flow-editor.js';

function response(data, revision, status = 200) {
    return Response.json(data, { status, headers: { 'X-Config-Revision': revision } });
}

test('saving keeps the revision the form loaded, including on retry after a conflict', async t => {
    ConfigStore.invalidate();
    const urls = [];
    t.mock.method(globalThis, 'fetch', async url => {
        urls.push(url);
        return url === '/api/config'
            ? response({ udp: [{ port: 8100 }] }, 'initial')
            : response({ status: false, error: 'Configuration changed elsewhere' }, 'newer', 400);
    });
    const form = await ConfigStore.fetch();
    form.udp[0].port = 8200;
    const save = () => ConfigStore.save(cfg => { cfg.udp = form.udp; });
    await assert.rejects(save(), /changed elsewhere/);
    await assert.rejects(save(), /changed elsewhere/);
    assert.deepEqual(urls, ['/api/config', '/api/config?revision=initial', '/api/config?revision=initial']);
    assert.equal(ConfigStore.cached.udp[0].port, 8100);
});

test('queued saves use the revision and contents from the previous successful save', async t => {
    ConfigStore.invalidate();
    const writes = [];
    t.mock.method(globalThis, 'fetch', async (url, opts) => {
        if (opts.method === 'GET') return response({}, 'r0');
        writes.push([url, JSON.parse(opts.body)]);
        return response({ status: true }, 'r' + writes.length);
    });
    await Promise.all([
        ConfigStore.save(cfg => { cfg.udp = [{ port: 8100 }]; }),
        ConfigStore.save(cfg => { cfg.sharing = false; }),
    ]);
    assert.deepEqual(writes.map(([url]) => url), ['/api/config?revision=r0', '/api/config?revision=r1']);
    assert.deepEqual(writes[1][1].udp, [{ port: 8100 }]);
    assert.equal(writes[1][1].sharing, false);
});

test('a reader during a save gets what the save wrote', async t => {
    ConfigStore.invalidate();
    let release;
    t.mock.method(globalThis, 'fetch', async (url, opts) => {
        if (opts.method === 'GET') return response({ udp: [{ port: 8100 }] }, 'r0');
        await new Promise(r => { release = r; });
        return response({ status: true }, 'r1');
    });
    await ConfigStore.fetch();
    const save = ConfigStore.save(cfg => { cfg.udp[0].port = 8200; });
    const reader = ConfigStore.fetch();
    while (!release) await new Promise(r => setImmediate(r));
    release();
    await save;
    assert.equal((await reader).udp[0].port, 8200);
});

test('a destroyed form no longer handles invalid input in a reused container', async t => {
    setupDom('<div id="output"></div>');
    ConfigStore.invalidate();
    t.mock.method(globalThis, 'fetch', async () => response({}, 'r0'));
    const form = new ConfigForm({ containerId: 'output', schema: {} });
    form.destroy();
    const input = document.createElement('input');
    input.className = 'invalid';
    form.container.replaceChildren(input);
    await form.ready;
    assert.equal(form.container.firstChild, input);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    assert.equal(App.state.unsaved, false);
});

test('Flow routes each active engine with its own zones and the receiver zones', () => {
    const input = { engines: [{ zone: ['north'] }, {}] };
    const reaches = (...zones) => outputProblem({ zones }, [input]) === null;
    assert.ok(reaches('north'));
    assert.ok(reaches());
    input.engines[0].active = false;
    assert.ok(!reaches('north'));
    assert.ok(reaches());
    input.engines[1].active = false;
    assert.ok(reaches(), 'the receiver creates a default decoder');
    input.engines[0].active = true;
    input.zone = ['south'];
    assert.ok(reaches('south'));
    assert.ok(reaches('north'));
    assert.ok(!reaches());
});
