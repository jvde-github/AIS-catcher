import { test } from 'node:test';
import assert from 'node:assert/strict';
import { vesselBand } from '@aiscatcher/ui/vessel-tooltip.js';

const names = { 3: 'Harwich', 5: 'Felixstowe', 7: 'Norfolk', 9: '<b>Dover</b>' };
const label = (id) => names[id];

test('the band shows speed, reception age and the latest station first', () => {
    const html = vesselBand({ country: 'NL', validated: 1, shiptype: 70, stations: [5, 3] },
        { name: 'MAERSK', speed: '12.3 kn', age: 75, label });
    assert.match(html, /translate="no">MAERSK<\/strong><span class="tip-value">12\.3 kn/);
    assert.match(html, /data-state="fresh".*1m 15s ago/);
    assert.match(html, /class="tip-last" title="Heard it last">Felixstowe<\/span> &middot; Harwich/);
});

test('the first two station names are escaped and extra stations counted', () => {
    const html = vesselBand({ stations: [9, 7, 5, 3] }, { name: 'X', speed: null, age: 0, label });
    assert.match(html, /&lt;b&gt;Dover&lt;\/b&gt;<\/span> &middot; Norfolk \+2/);
    assert.ok(!html.includes('Felixstowe'));
});

test('without speed the band shows vessel type and marks unknown reception', () => {
    const html = vesselBand({ shiptype: 70, stations: [5, 3] }, { name: '244000001', speed: null, age: null, label: null });
    assert.ok(!html.includes('tip-stations'));
    assert.ok(!html.includes('tip-value'));
    assert.match(html, /class="tip-kind">Cargo/);
    assert.match(html, /data-state="unknown".*not heard/);
});
