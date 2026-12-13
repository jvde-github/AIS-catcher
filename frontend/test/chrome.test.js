import { test } from "node:test";
import assert from "node:assert/strict";
import * as chromeLib from "@aiscatcher/ui/chrome.js";

const chrome = chromeLib.create();
const box = { left: 10, top: 10, width: 1000, height: 700 };

function overlaps(p, w, h, r) {
    return p.left < r.right && p.left + w > r.left && p.top < r.bottom && p.top + h > r.top;
}

test("alongCourse flips away from a docked card on the left", () => {
    const card = { left: 0, top: 0, right: 400, bottom: 720 };
    // vessel just right of the card; angle 200 leans bottom-left into the card
    const at = chrome.alongCourse(box, 220, 60, [440, 300], 15, 200, [card]);
    assert.equal(overlaps(at, 220, 60, card), false);
    assert.ok(at.left >= card.right);
});

test("alongCourse tries perpendicular quadrant when opposite side is also blocked", () => {
    const card = { left: 0, top: 0, right: 400, bottom: 720 };
    const rightCard = { left: 600, top: 0, right: 1010, bottom: 290 };
    // vessel at [440, 280], angle 200 -> bottom-left hits left card, top-right hits rightCard;
    // bottom-right (a - 90 = 110) clears both
    const at = chrome.alongCourse(box, 220, 60, [440, 280], 15, 200, [card, rightCard]);
    assert.equal(overlaps(at, 220, 60, card), false);
    assert.equal(overlaps(at, 220, 60, rightCard), false);
});

test("alongCourse still clamps within box when no side clears", () => {
    const narrow = { left: 10, top: 10, width: 500, height: 400 };
    const card = { left: 0, top: 0, right: 400, bottom: 420 };
    const at = chrome.alongCourse(narrow, 220, 60, [440, 200], 15, 200, [card]);
    assert.ok(at.left >= narrow.left && at.left + 220 <= narrow.left + narrow.width);
    assert.ok(at.top >= narrow.top && at.top + 60 <= narrow.top + narrow.height);
});
