import { test } from 'node:test';
import assert from 'node:assert/strict';
import { migrateConfig } from '../control/js/config-migrate.js';

test('a file from before: station keys become station 0, the viewer section the main server and the tracking', () => {
    const cfg = migrateConfig({
        stations: [{ id: 7, name: 'Mast' }],
        services: [{ port: 8110, serve: ['api'] }],
        control: { wizard: false, viewer: { station: 'work', lat: 51.9, lon: 4.3, share_loc: true, use_gps: false,
            realtime: true, decoder: true, log: 'off', serve: ['api', 'mcp'], file: '/tmp/x.stats', backup: 10 } }
    });
    assert.deepEqual(cfg.stations, [{ id: 0, name: 'work', lat: 51.9, lon: 4.3 }, { id: 7, name: 'Mast' }]);
    assert.deepEqual(cfg.services, [{ main: true, api_v0: true, share_loc: true, realtime: true, decoder: true, log: 'off', serve: ['api', 'mcp'] }, { port: 8110, share_loc: false, serve: ['api'] }]);
    assert.deepEqual(cfg.tracking, { file: '/tmp/x.stats', backup: 10 });
    assert.deepEqual(cfg.control, { wizard: false });
});

test('a file of today is left as it is; a main server not first is put first', () => {
    const today = { stations: [{ id: 0, name: 'x', share_loc: false }], services: [{ port: 8110, serve: ['api'], share_loc: true }, { main: true, realtime: true, share_loc: false }], tracking: { file: 'a' }, control: { wizard: false } };
    const out = migrateConfig(JSON.parse(JSON.stringify(today)));
    assert.deepEqual(out.services, [{ main: true, realtime: true, share_loc: false }, { port: 8110, share_loc: true, serve: ['api'] }]);
    assert.deepEqual(out.stations, today.stations);
    assert.deepEqual(out.tracking, today.tracking);
});

test('the viewer section without station keys: GPS as the engine took it, 0,0 is no position, a listed station 0 stays', () => {
    const cfg = migrateConfig({ stations: [{ id: 0, name: 'kept' }], control: { viewer: { lat: 0, lon: 0, station: 'ignored' } } });
    assert.deepEqual(cfg.stations, [{ id: 0, name: 'kept' }]);
    const gps = migrateConfig({ control: { viewer: { station: 'boat', own_mmsi: 244000001 } } });
    assert.deepEqual(gps.stations, [{ id: 0, name: 'boat', mmsi: 244000001, gps: true }]);
    assert.deepEqual(gps.services, [{ main: true, api_v0: true, share_loc: false }]);
    assert.equal(gps.tracking, undefined);
});

test('the server section: each web viewer is a server of services, with ships of its own behind a filter or zones', () => {
    const cfg = migrateConfig({ server: [
        { port: 8100, geojson: true, prome: true, station: 'Home', lat: 52, lon: 4.3, share_loc: true, realtime: true, split: true, ip_bind: '0.0.0.0', file: '/var/lib/ais.bin', backup: 10 },
        { port: 8200, filter: true, allow_type: '1,2,3', unique: true, file: '/var/lib/a.bin', history: 3600 },
        { port: 8300, zone: ['north'], groups_in: 3 },
        { port: 8400, active: false }], services: [{ main: true }] });
    assert.equal(cfg.server, undefined);
    // the unfiltered viewer's tracking is the site's, its station is station 0, its title stays
    assert.deepEqual(cfg.tracking, { file: '/var/lib/ais.bin', backup: 10 });
    assert.deepEqual(cfg.stations, [{ id: 0, name: 'Home', lat: 52, lon: 4.3, gps: true }]);
    assert.deepEqual(cfg.services, [{ main: true, share_loc: false },
        { port: 8100, share_loc: true, api_v0: true, geojson: true, metrics: true, station: 'Home', realtime: true, bind: '0.0.0.0' },
        { port: 8200, api_v0: true, share_loc: false, bind: '0.0.0.0', tracking: { file: '/var/lib/a.bin', allow_type: '1,2,3', unique: true, history: 3600 } },
        { port: 8300, api_v0: true, share_loc: false, bind: '0.0.0.0', tracking: { zone: ['north'], groups_in: 3 } },
        { port: 8400, api_v0: true, share_loc: false, bind: '0.0.0.0', active: false }]);
});

test('a viewer section of a long-used station: keys a server of the site has no use for are left behind', () => {
    const cfg = migrateConfig({ control: { viewer: {
        station: 'Home', lat: 52, lon: 4.3, share_loc: true, use_gps: false, realtime: true, decoder: true, log: true,
        msg: true, replay: true, geojson: true, prome: true, context: 'settings', webcontrol_http: 'http://pi:8118',
        file: '/var/lib/ais.stats', backup: 10, history: 3600, track_time: 7200, track_memory: 2048, expire: true,
        places: '/var/lib/places', server_mode: false, replay_time: 3600,
        port: 8100, ip_bind: '0.0.0.0', split: true, zone: ['north'], groups_in: 3, cdn: '/cdn', msgs: true, zlib: true,
        reuse_port: true, stats_on_close: true } } });
    assert.deepEqual(cfg.services, [{ main: true, api_v0: true, share_loc: true, realtime: true, decoder: true, log: true, msg: true, replay: true,
        geojson: true, prome: true, context: 'settings', webcontrol_http: 'http://pi:8118' }]);
    assert.deepEqual(cfg.tracking, { file: '/var/lib/ais.stats', backup: 10, history: 3600, track_time: 7200,
        track_memory: 2048, expire: true, places: '/var/lib/places', server_mode: false });
    assert.deepEqual(cfg.stations, [{ id: 0, name: 'Home', lat: 52, lon: 4.3 }]);
});

test('location sharing follows the stations a server filters, leaving mixed sets undecided', () => {
    const cfg = migrateConfig({
        stations: [{ id: 0, share_loc: true }, { id: 3, share_loc: false }],
        services: [{ main: true }, { port: 8100, filter: true, id: [0] }, { port: 8101, tracking: { stations: [3] } }]
    });
    assert.deepEqual(cfg.services, [{ main: true },
        { port: 8100, filter: true, id: [0], share_loc: true },
        { port: 8101, tracking: { stations: [3] }, share_loc: false }]);
});

test('a web viewer with filter switched on but no term reads the site, and a viewer on 127.0.0.1 stays local', () => {
    const cfg = migrateConfig({ server: [{ port: 8100, filter: true, file: '/var/lib/ais.bin', backup: 10 }, { port: 8101, ip_bind: '127.0.0.1' }], services: [{ main: true }] });
    assert.deepEqual(cfg.services, [{ main: true, share_loc: false }, { port: 8100, bind: '0.0.0.0', api_v0: true, share_loc: false }, { port: 8101, api_v0: true, share_loc: false }]);
    assert.deepEqual(cfg.tracking, { file: '/var/lib/ais.bin', backup: 10 });
});

test('a web viewer switched off is a server switched off, keeping its settings and leaving the site as it is', () => {
    const cfg = migrateConfig({ server: [{ port: 8100, active: false, station: 'Pier', lat: 52, lon: 4, file: '/var/lib/pier.bin', realtime: true }], services: [{ main: true }] });
    assert.deepEqual(cfg.services[1], { port: 8100, api_v0: true, share_loc: false, active: false, station: 'Pier', lat: 52, lon: 4, file: '/var/lib/pier.bin', realtime: true, bind: '0.0.0.0' });
    assert.equal(cfg.tracking, undefined);
    assert.equal(cfg.stations, undefined);
});

test('a service keeps its view when its message and tracking settings are migrated', () => {
    const cfg = migrateConfig({ services: [{ main: true, message: false, view: { place_geometry: false } },
        { port: 8120, tracking: { replay_time: 60 }, view: { seen: 10, place_geometry: true } }] });
    assert.deepEqual(cfg.services[0], { main: true, share_loc: false, msg: false, view: { place_geometry: false } });
    assert.deepEqual(cfg.services[1], { port: 8120, share_loc: false, tracking: { track_time: 60 }, view: { seen: 10, place_geometry: true } });
});
