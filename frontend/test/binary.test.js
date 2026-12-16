import { test } from "node:test";
import assert from "node:assert/strict";
import { setupDom } from "./dom.js";

setupDom("");
const binary = await import("@aiscatcher/ui/binary.js");

// records as the store's message list carries them
const record = (sender, anchor, ts, text) => binary.decorate({
    key: ts, seq: ts, type: anchor ? 6 : 8, dac: 1, fi: 0, timestamp: ts, first: ts, count: 1, ttl: 2700,
    sender, anchor, message: { mmsi: sender, dac: 1, fi: 0, text },
});

test("binary: a vessel's dialog splits received from sent and switches tabs", () => {
    const list = [record(111, 0, 100, "a"), record(111, 222, 90, "b"), record(333, 111, 80, "c")];
    document.body.innerHTML = binary.getBinaryMessageTabs(list, 111);

    const tabs = [...document.querySelectorAll(".msg-tabs .tab")];
    assert.deepEqual(tabs.map((t) => t.textContent.replace(/\s+/g, " ").trim()), ["Received 1", "Sent 2"]);
    assert.ok(tabs[0].classList.contains("active"));
    const pane = (id) => document.querySelector(`.msg-pane[data-pane="${id}"]`);
    assert.equal(pane("received").querySelectorAll(".meteo-tooltip").length, 1);
    assert.equal(pane("sent").querySelectorAll(".meteo-tooltip").length, 2);
    assert.equal(pane("received").style.display, "");
    assert.equal(pane("sent").style.display, "none");

    tabs[1].click();
    assert.ok(tabs[1].classList.contains("active") && !tabs[0].classList.contains("active"));
    assert.equal(pane("sent").style.display, "");
    assert.equal(pane("received").style.display, "none");
});

test("binary: one direction only still shows both tabs, the full one in front", () => {
    const sentOnly = [record(111, 0, 100, "a"), record(111, 222, 90, "b")];
    document.body.innerHTML = binary.getBinaryMessageTabs(sentOnly, 111);
    const tabs = [...document.querySelectorAll(".msg-tabs .tab")];
    assert.deepEqual(tabs.map((t) => t.textContent.replace(/\s+/g, " ").trim()), ["Received 0", "Sent 2"]);
    assert.ok(tabs[1].classList.contains("active"));
    const pane = (id) => document.querySelector(`.msg-pane[data-pane="${id}"]`);
    assert.equal(pane("sent").style.display, "");
    assert.equal(pane("sent").querySelectorAll(".meteo-tooltip").length, 2);
    assert.equal(pane("received").style.display, "none");
    assert.equal(pane("received").textContent.trim(), "");

    document.body.innerHTML = binary.getBinaryMessageTabs([], 111);
    const none = [...document.querySelectorAll(".msg-tabs .tab")];
    assert.deepEqual(none.map((t) => t.textContent.replace(/\s+/g, " ").trim()), ["Received 0", "Sent 0"]);
    assert.ok(none[0].classList.contains("active"));
    assert.equal(document.querySelector(".msg-pane[data-pane='received']").textContent.trim(), "");
});

test("binary: a message no kind claims is captioned by its id, or by its type when the payload has none", () => {
    const empty = binary.decorate({ key: 5, seq: 5, type: 6, dac: 0, fi: 0, timestamp: 5, first: 5, count: 1, ttl: 2700, sender: 111, anchor: 222, message: { mmsi: 111, dest_mmsi: 222 } });
    const html = binary.getBinaryMessageList([empty], { mmsi: 222 });
    assert.ok(html.includes("Binary Message (addressed), no application data"), html);
    assert.ok(!html.includes("undefined"), html);
    const app = binary.decorate({ key: 6, seq: 6, type: 8, dac: 235, fi: 10, timestamp: 6, first: 6, count: 1, ttl: 2700, sender: 111, anchor: 0, message: { mmsi: 111 } });
    assert.ok(binary.getBinaryMessageList([app], {}).includes("DAC 235, FI 10"));
});

test("binary: an inland gauge or bridge the server placed leads with its name", () => {
    const item = (fi, message) => binary.decorate({
        key: fi, seq: fi, type: 8, dac: 200, fi, timestamp: 100, first: 100, count: 1, ttl: 2700, sender: 2039121,
        message: { mmsi: 2039121, dac: 200, fid: fi, un_country: "AT", ...message },
    });
    const rows = (msg) => {
        document.body.innerHTML = binary.tooltipSections([msg]);
        return [...document.querySelectorAll(".msg-row")].map((r) => `${r.querySelector("span").textContent}: ${r.querySelector("b").textContent}`);
    };
    assert.deepEqual(rows(item(26, { gauge1_id: 7, gauge1_reference: 0, gauge1_level: 309, name: "Wildungsmauer" })),
        ["Name: Wildungsmauer", "Gauge 7: 3.09 m", "Country: AT"]);
    assert.deepEqual(rows(item(26, { gauge2_id: 19, gauge2_reference: 0, gauge2_level: 84 })), ["Gauge 19: 84 cm", "Country: AT"]);
    const bridge = { object_id: "AT00001BRGA119289", fairway_hectometre: 19289, bridge_clearance: 802, clearance_accuracy: 7 };
    assert.deepEqual(rows(item(25, { ...bridge, name: "Reichsbruecke (Wien)" })),
        ["Bridge: Reichsbruecke (Wien)", "Clearance: 8.02 m ± 7 cm", "River km: 1928.9", "Code: AT00001BRGA119289"]);
    assert.equal(rows(item(25, bridge))[0], "Bridge: AT00001BRGA119289");
});

test("binary: a bridge and a gauge have their own mark", () => {
    assert.equal(binary.inlandGlyph({ dac: 200, fi: 25 }), "bridge");
    assert.equal(binary.inlandGlyph({ dac: 200, fi: 26 }), "level");
    assert.ok(!binary.inlandGlyph({ dac: 1, fi: 31 }) && !binary.inlandGlyph({ dac: 200, fi: 21 }) && !binary.inlandGlyph(undefined));
});
