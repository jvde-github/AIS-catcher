import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CELLS, spriteFor, atonCell } from '@aiscatcher/core/sprites.js';
import { ShippingClass } from '@aiscatcher/core/constants.js';
import { getShipTypeShort, getShipTypeFull } from '@aiscatcher/core/text.js';

test('an AtoN is the diamond with a cross, a base station keeps the open one', () => {
    assert.equal(spriteFor(ShippingClass.ATON).cx, CELLS.aton.cx);
    assert.equal(spriteFor(ShippingClass.STATION).cx, CELLS.diamond.cx);
});

test('a beacon and a buoy of one kind share a topmark, preferred channel takes the lateral one', () => {
    const column = (type) => atonCell(type, false, true).cx / 22;
    assert.deepEqual([9, 10, 11, 12].map(column), [0, 1, 2, 3]);                 // cardinal N E S W
    assert.deepEqual([20, 21, 22, 23].map(column), [0, 1, 2, 3]);
    assert.deepEqual([13, 14, 15, 16].map(column), [4, 5, 4, 5]);               // port, starboard, preferred channel
    assert.deepEqual([24, 25, 26, 27].map(column), [4, 5, 4, 5]);
    assert.deepEqual([17, 18, 19, 28, 29, 30].map(column), [6, 7, 8, 6, 7, 8]); // danger, safe water, special
});

test('the topmark cell is taller than wide and anchored in its diamond; a virtual AtoN has its own row', () => {
    const cell = atonCell(20, false, true), virtual = atonCell(20, true, true);
    assert.ok(cell.imgHeight > cell.imgSize && cell.anchorY > 0.5);
    assert.equal(virtual.cx, cell.cx);
    assert.notEqual(virtual.cy, cell.cy);
});

test('zoomed out, or without a topmark, an AtoN keeps its class cell unless it is virtual', () => {
    for (const type of [0, 1, 5, 8, 31, 40, NaN])
        assert.equal(atonCell(type, false, true), null);
    assert.equal(atonCell(20, false, false), null);
    assert.equal(atonCell(20, true, false), CELLS.atonVirtual);
    assert.equal(atonCell(5, true, true), CELLS.atonVirtual);
});

test('a negative ship type names the type of aid', () => {
    assert.equal(getShipTypeFull(-20), 'Cardinal Mark N');
    assert.equal(getShipTypeShort(-2), 'RACON');
    assert.equal(getShipTypeShort(-99), 'Unknown (99)');
    assert.equal(getShipTypeShort(70), 'Cargo');
});
