import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from './dom.js';
import * as store from '../src/core/store.js';

setupDom();
const { fetchTracks, resetTrackCursor } = await import('../src/data.js');
const { settings } = await import('../src/core/state.js');

test('stale track responses and errors leave the newest selection intact', async t => {
    const pending = [];
    t.mock.method(globalThis, 'fetch', () => new Promise((resolve, reject) => pending.push({ resolve, reject })));
    store.setShips({ 1: { raw: {} }, 2: { raw: {} } });
    store.setMarkerTracks(new Set([1]));
    const oldest = fetchTracks();
    const older = fetchTracks();
    store.markerTracks.add(2);
    const latest = fetchTracks();
    const both = { 1: [[51, 4, 0, 100]], 2: [[52, 4, 0, 101]] };
    pending[2].resolve(Response.json(both));
    assert.ok(await latest);
    pending[1].resolve(Response.json({ 1: both[1] }));
    await older;
    assert.deepEqual(store.paths, both);
    pending[0].reject(new Error('late failure'));
    await oldest;
    assert.deepEqual(store.paths, both);
});

test('the hourly full fetch of all tracks is not lost to a request that overtakes it', async t => {
    let now = Date.now();
    t.mock.method(Date, 'now', () => now);
    const urls = [], pending = [];
    t.mock.method(globalThis, 'fetch', url => { urls.push(String(url)); return new Promise(resolve => pending.push(resolve)); });
    settings.show_all_tracks = true;
    t.after(() => { settings.show_all_tracks = false; });
    resetTrackCursor();
    const first = fetchTracks();
    pending[0](Response.json({ 1: [[51, 4, 0, 100]] }));
    await first;

    now += 3601 * 1000;
    const hourly = fetchTracks();
    const overtaking = fetchTracks();
    pending[2](Response.json({}));
    pending[1](Response.json({}));
    await Promise.all([hourly, overtaking]);
    assert.ok(!urls[2].includes('since=100'), urls[2]);
});
