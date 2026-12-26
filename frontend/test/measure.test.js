import { test } from "node:test";
import assert from "node:assert/strict";
import { setupDom } from "./dom.js";

setupDom('<table><tbody id="rows"></tbody></table>');
const { create } = await import("@aiscatcher/map/measure.js");
const { default: VectorSource } = await import("ol/source/Vector.js");

function setup() {
    const rows = document.createElement("tbody");
    const ships = { 1: { lon: 3, lat: 51, name: "SHIP" } };
    const measure = create({
        source: new VectorSource(), rows, mapEl: document.createElement("div"),
        vessel: (id) => ships[id] || null, distance: { value: (d) => d.toFixed(1), unit: () => "nm" },
    });
    return {
        measure, ships, rows,
        point: (lon, lat) => measure.handleMapClick(null, () => [lon, lat]),
        remove: (i) => rows.querySelectorAll(".delete_icon")[i].click(),
    };
}

test("two clicks make a measure", () => {
    const { measure, point, rows } = setup();
    measure.arm();
    point(4, 52);
    assert.equal(measure.isMeasuring(), true);
    assert.equal(rows.children.length, 1);
    measure.handleMapClick(1);
    assert.equal(measure.isActive(), false);
    assert.deepEqual(measure.all(), [{ start_type: "point", start_value: [4, 52], end_type: "ship", end_value: 1, visible: true }]);
});

test("deleting the open measure leaves the finished one alone", () => {
    const { measure, point, remove } = setup();
    point(4, 52); point(5, 52);
    point(6, 53);
    remove(1);
    assert.equal(measure.isActive(), false);
    point(9, 59);
    assert.deepEqual(measure.all()[0].end_value, [5, 52]);
    assert.equal(measure.count(), 2);
});

test("a ship that goes ends the open measure from it", () => {
    const { measure, ships, point } = setup();
    point(4, 52); point(5, 52);
    measure.handleMapClick(1);
    delete ships[1];
    measure.refresh();
    measure.updateEnd(null, () => [9, 59]);
    assert.equal(measure.isActive(), false);
    assert.equal(measure.count(), 1);
    assert.deepEqual(measure.all()[0].end_value, [5, 52]);
});

test("rows keep working after a measure dropped out", () => {
    const { measure, ships, point, remove } = setup();
    measure.handleMapClick(1); point(4, 52);
    point(6, 52); point(7, 52);
    delete ships[1];
    measure.refresh();
    assert.equal(measure.count(), 1);
    remove(0);
    assert.equal(measure.count(), 0);
});

test("loading while a measure is open keeps the finished ones only", () => {
    const { measure, point } = setup();
    point(4, 52); point(5, 52);
    point(6, 53);
    assert.equal(measure.count(), 2);
    measure.load(measure.all());
    assert.equal(measure.isActive(), false);
    assert.equal(measure.count(), 1);
    point(6, 53);
    measure.load([]);
    assert.equal(measure.isActive(), false);
    assert.equal(measure.count(), 0);
});

test("cancel drops the open measure", () => {
    const { measure, point } = setup();
    point(4, 52);
    measure.updateEnd(null, () => [5, 52]);
    measure.cancel();
    assert.equal(measure.count(), 0);
});
