import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from './dom.js';
import { renderStationActivity } from '@aiscatcher/ui/station-activity.js';
import { setTimeZone } from '@aiscatcher/core/time-zone.js';

// ten hours ahead of UTC all year
process.env.TZ = 'Australia/Brisbane';
setTimeZone('utc');

setupDom('<div id="host"></div>');
const slots = (host) => [...host.querySelectorAll('.activity-slots i')];

test("the last day is one strip of the slots that started in the last 24 hours, the viewer's an hour each", () => {
    const host = document.getElementById('host');
    const now = Date.parse('2026-10-23T10:30:00Z');
    const hourly = (fill) => Array.from({ length: 24 }, (_, h) => fill(h));
    renderStationActivity(host, { '2026-10-22': hourly(() => 'no_data'), '2026-10-23': hourly(h => (h < 9 ? 'no_data' : h === 9 ? 'connected' : 'active')) },
        { lastDay: true, now, states: ['active', 'connected', 'not_active', 'no_data'] });
    const s = slots(host);
    assert.equal(s.length, 24);
    assert.equal(s.at(-1).getAttribute('aria-label'), '2026-10-23 10:00 UTC · Receiving');
    assert.equal(s.at(-2).className, 'quiet');
    assert.deepEqual([...host.querySelectorAll('.activity-legend span')].map(x => x.textContent), ['Receiving', 'Connected', 'Not active', 'No data']);
});

test("the hub's twelve slots a day still draw, the week as seven days", () => {
    const host = document.getElementById('host');
    const now = Date.parse('2026-10-23T10:30:00Z');
    renderStationActivity(host, { '2026-10-23': Array(12).fill('active') }, { fillWeek: true, now });
    assert.equal(host.querySelectorAll('.activity-day').length, 7);
    assert.equal(slots(host).length, 7 * 12);
});

test("in the browser's zone a day runs from its own midnight, and a slot tells its time there", () => {
    const host = document.getElementById('host');
    const now = Date.parse('2026-10-23T10:30:00Z');
    setTimeZone('local');
    renderStationActivity(host, { '2026-10-23': Array(12).fill('active') }, { fillWeek: true, now });
    setTimeZone('utc');
    const days = [...host.querySelectorAll('.activity-day')];
    assert.deepEqual(days.map(d => d.querySelector('span').textContent), ['17 Oct', '18 Oct', '19 Oct', '20 Oct', '21 Oct', '22 Oct', '23 Oct']);
    assert.ok(days.every(d => d.querySelectorAll('i').length === 12));
    // 23 October there starts at 14:00 UTC the day before: five slots unreported, then seven of the reported day
    const today = [...days.at(-1).querySelectorAll('i')];
    assert.deepEqual(today.map(i => i.className), [...Array(5).fill('no-data'), ...Array(7).fill('')]);
    assert.match(today[0].getAttribute('aria-label'), /^2026-10-23 00:00 \S+ · No data$/);
    assert.match(today.at(-1).getAttribute('aria-label'), /^2026-10-23 22:00 \S+ · Receiving$/);
});

test("without a week to fill, the days are those the reported slots fall on", () => {
    const host = document.getElementById('host');
    const timeline = { '2026-10-22': Array(12).fill('active'), '2026-10-23': Array(12).fill('connected') };
    renderStationActivity(host, timeline, {});
    assert.deepEqual([...host.querySelectorAll('.activity-day span')].map(x => x.textContent), ['22 Oct', '23 Oct']);
    assert.equal(slots(host).length, 24);
    setTimeZone('local');
    renderStationActivity(host, timeline, {});
    setTimeZone('utc');
    assert.deepEqual([...host.querySelectorAll('.activity-day span')].map(x => x.textContent), ['22 Oct', '23 Oct', '24 Oct']);
    assert.equal(slots(host).length, 36);
});

test("the week ends on today in the zone, also before today's first slot has started", () => {
    const host = document.getElementById('host');
    process.env.TZ = 'Europe/Amsterdam';
    setTimeZone('local');
    renderStationActivity(host, {}, { fillWeek: true, now: Date.parse('2026-12-25T23:30:00Z') });
    setTimeZone('utc');
    process.env.TZ = 'Australia/Brisbane';
    const days = [...host.querySelectorAll('.activity-day')];
    assert.deepEqual(days.map(d => d.querySelector('span').textContent), ['20 Dec', '21 Dec', '22 Dec', '23 Dec', '24 Dec', '25 Dec', '26 Dec']);
    assert.ok(days.every(d => d.querySelectorAll('i').length === 12));
    assert.match(days.at(-1).querySelector('i').getAttribute('aria-label'), /^2026-12-26 01:00 /);
});
