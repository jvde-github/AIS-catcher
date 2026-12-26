import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeZone, timeZone, wall, wallDay, zoneName } from '@aiscatcher/core/time-zone.js';
import { formatTime } from '@aiscatcher/core/text.js';

// five and a half hours ahead of UTC all year
process.env.TZ = 'Asia/Kolkata';
const at = new Date('2026-12-26T20:15:30Z');

test("the browser's zone unless UTC is asked for", () => {
    assert.equal(timeZone(), undefined);
    assert.equal(wall(at).getUTCHours(), 1);
    assert.equal(wall(at).getUTCMinutes(), 45);
    assert.equal(wallDay(at), '2026-12-27');
    assert.notEqual(zoneName(at), 'UTC');
    assert.match(formatTime(at.getTime() / 1000), /01.45.30/);
});

test("UTC, as a value or as a getter that follows a setting", () => {
    const settings = { time_zone: 'utc' };
    setTimeZone(() => settings.time_zone);
    assert.equal(timeZone(), 'UTC');
    assert.equal(wall(at).getUTCHours(), 20);
    assert.equal(wallDay(at), '2026-12-26');
    assert.equal(zoneName(at), 'UTC');
    assert.match(formatTime(at.getTime() / 1000), /(20|08).15.30/);
    settings.time_zone = 'local';
    assert.equal(wallDay(at), '2026-12-27');
    setTimeZone('utc');
    assert.equal(wallDay(at), '2026-12-26');
});
