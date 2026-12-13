import { test } from "node:test";
import assert from "node:assert/strict";
import { setupDom } from "./dom.js";

setupDom('<aside id="c" class="mapcard card-max"><header class="mapcard-header"></header><div class="mapcard-content"></div><footer class="mapcard-footer"></footer></aside>');
const cardLib = await import("@aiscatcher/ui/card.js");

test("card: updating fields preserves the scroll position", () => {
    const c = cardLib.create({ mount: document.getElementById("c") });
    const body = c.el.querySelector(".mapcard-content");
    body.scrollTop = 42;
    const value = c.keepScroll(() => {
        body.scrollTop = 0;
        body.textContent = "ROTTERDAM";
        return body.textContent;
    });
    assert.equal(value, "ROTTERDAM");
    assert.equal(body.scrollTop, 42);
});

test("card: footer pages only when more than fit", () => {
    document.querySelector("#c .mapcard-footer").innerHTML = "";
    const c = cardLib.create({ mount: document.getElementById("c"), iconMax: 2 });
    c.footer.add({ icon: "more_horiz", label: "More", action: "more", group: "ship", more: true });
    ["a", "b"].forEach((a) => c.footer.add({ icon: a, label: a, action: a, group: "ship" }));
    c.footer.show("ship");
    const vis = () => [...document.querySelectorAll("#c .mapcard-footer > div")].filter((d) => d.style.display === "flex").map((d) => d.dataset.action);
    assert.deepEqual(vis(), ["a", "b"]);                    // fits: no More
    c.footer.add({ icon: "c", label: "c", action: "c", group: "ship" });
    c.footer.show("ship");
    assert.deepEqual(vis(), ["more", "a", "b"]);
    c.footer.rotate("ship");
    assert.deepEqual(vis(), ["more", "c"]);
});

test("card: validation states replace one another and can be cleared", () => {
    const c = cardLib.create({ mount: document.getElementById("c") });
    const header = c.el.querySelector(".mapcard-header");
    c.header.state("card-warning");
    assert.ok(header.classList.contains("card-warning"));
    c.header.state("card-validated");
    assert.ok(!header.classList.contains("card-warning"));
    assert.ok(header.classList.contains("card-validated"));
    c.header.state(null);
    assert.equal(header.className, "mapcard-header");
});
