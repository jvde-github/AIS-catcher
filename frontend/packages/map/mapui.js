/* Chrome, markers, card shell, toolbar and context menu wired together, for a page laid out with map.css.
   create({ map, settings, chrome, markers, card: { mount }, toolbar: { bar, rail }, menu: { mount }, stack }):
   `map` is the OpenLayers map or a getter, `settings` a getter; the card, toolbar and menu exist only when
   their elements are passed, and their options go to their own modules.
   Call reveal([lon, lat]) after the card grew or the target moved, layout() after a resize or a panel toggle.
   Defaults: the free area is the pane less --map-inset-* and the pills and toolbar; a phone (max-width 500px or
   max-height 800px) shows the card full-bleed; the toolbar goes wide when settings().map_toolbar is "wide" and
   it fits. */

import * as chromeLib from "@aiscatcher/ui/chrome.js";
import * as markersLib from "./markers.js";
import * as cardLib from "@aiscatcher/ui/card.js";
import * as toolbarLib from "@aiscatcher/ui/toolbar.js";
import * as menuLib from "@aiscatcher/ui/menu.js";
import { fromLonLat } from "ol/proj.js";

let PHONE = "(max-width: 500px), (max-height: 800px)";

/* --- keeping a target visible ---------------------------------------------
   reveal() pans just far enough to clear the card and the borders by a margin: opts.margin in px, or twice
   the selection ring (sized by opts.settings), at most 10% of the free area so it stays in proportion on a
   phone. When the best strip is under 120px either way (a phone) nothing moves. */

let MIN_ROOM = 120;
let MARGIN_CAP = 0.1;

/* the breakpoints are tokens (tokens.css --bp-*); map.css repeats the numbers
   in its media and container queries, which cannot read custom properties */
function bp(name, dflt) {
    let v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name));
    return isNaN(v) ? dflt : v;
}

/* a pane that cannot hold both a map and an expanded card keeps the card
   minimized; it is the pane's width that counts, so a side table counts */
export function paneCramped(pane) {
    pane = pane || document.getElementById("map");
    let w = pane && pane.clientWidth ? pane.clientWidth : window.innerWidth;
    return window.innerHeight <= bp("--bp-cramped-height", 1250) && w <= bp("--bp-narrow", 500);
}

/* pans so that map pixel `from` ends up at map pixel `to` (default: centre) */
function panToOn(map, from, to) {
    let view = map.getView();
    let size = map.getSize();
    let dest = to || [size[0] / 2, size[1] / 2];
    let res = view.getResolution();
    let c = view.getCenter();
    view.animate({
        center: [c[0] + (from[0] - dest[0]) * res, c[1] - (from[1] - dest[1]) * res],
        duration: 1000,
    });
}

/* The map's own getPixelFromCoordinate() uses its last rendered frame: stale right after a setCenter, and
   absent on a map that has only just been shown. */
function pixelFromView(map, coord, size) {
    let view = map.getView();
    if (view.getRotation()) return map.getPixelFromCoordinate(coord);
    let c = view.getCenter(), res = view.getResolution();
    if (!c || !res) return null;
    return [size[0] / 2 + (coord[0] - c[0]) / res, size[1] / 2 - (coord[1] - c[1]) / res];
}

/* put map coordinate `coord` at pixel `dest` while flying to `zoom` */
function flyToOn(map, coord, dest, zoom) {
    let view = map.getView();
    let size = map.getSize();
    let res = view.getResolutionForZoom(zoom);
    view.cancelAnimations();
    view.animate({
        center: [coord[0] + (size[0] / 2 - dest[0]) * res, coord[1] - (size[1] / 2 - dest[1]) * res],
        zoom: zoom,
        duration: 600,
    });
}

/* a chrome free box as the rectangle reveal() works in */
export function freeRect(chrome, parent) {
    let box = chrome.freeBox(parent);
    return { left: box.left, top: box.top, right: box.left + box.width, bottom: box.top + box.height };
}

function center(s) { return [(s.left + s.right) / 2, (s.top + s.bottom) / 2]; }

/* rectangle `s` inset by `m` = { x, y } on every side (negative m grows it) */
function inset(s, m) {
    return { left: s.left + m.x, top: s.top + m.y, right: s.right - m.x, bottom: s.bottom - m.y };
}

/* the nearest point to `px` inside `s`: moves only along the axes that need it */
function clampInto(px, s) {
    return [Math.min(Math.max(px[0], s.left), s.right), Math.min(Math.max(px[1], s.top), s.bottom)];
}
function biggest(strips) { return strips.reduce(function (a, s) { return area(s) > area(a) ? s : a; }); }
function roomy(s) { return s.right - s.left >= MIN_ROOM && s.bottom - s.top >= MIN_ROOM; }

/* the card's rectangle in map pixels, or null without a card */
function cardRect(map, card) {
    if (!card || !card.offsetWidth) return null;
    let m = map.getTargetElement().getBoundingClientRect();
    let c = card.getBoundingClientRect();
    return { left: c.left - m.left, top: c.top - m.top, right: c.right - m.left, bottom: c.bottom - m.top };
}

/* the rectangles the card leaves free within `whole` (the map less the
   pills and strips), so a target behind the chrome counts as hidden too */
function freeStrips(cr, w) {
    if (!cr) return [w];
    return [
        { left: Math.max(cr.right, w.left), top: w.top, right: w.right, bottom: w.bottom },
        { left: w.left, top: w.top, right: Math.min(cr.left, w.right), bottom: w.bottom },
        { left: w.left, top: Math.max(cr.bottom, w.top), right: w.right, bottom: w.bottom },
        { left: w.left, top: w.top, right: w.right, bottom: Math.min(cr.top, w.bottom) },
    ];
}

function area(s) {
    return Math.max(0, s.right - s.left) * Math.max(0, s.bottom - s.top);
}

function inside(px, s) {
    return px[0] >= s.left && px[0] <= s.right && px[1] >= s.top && px[1] <= s.bottom;
}

export function reveal(map, lonLat, card, opts) {
    opts = opts || {};
    map.updateSize();
    let size = map.getSize();
    // a position not given (91, 181) has no place on the map, and would leave the view nowhere
    if (!size || !size[0] || !size[1] || !(Math.abs(lonLat[0]) <= 180 && Math.abs(lonLat[1]) <= 90)) return null;
    let viewport = { left: 0, top: 0, right: size[0], bottom: size[1] };
    let whole = opts.free || viewport;
    let cr = cardRect(map, card);
    let strips = freeStrips(cr, whole);
    let best = biggest(strips);
    let coord = fromLonLat(lonLat);

    /* from further out, fly to the target at the minimum zoom */
    if (opts.minZoom != null && map.getView().getZoom() < opts.minZoom) {
        flyToOn(map, coord, roomy(best) ? center(best) : center(whole), opts.minZoom);
        return "panned";
    }

    let px = opts.pixel || pixelFromView(map, coord, size);
    if (!px) return null;

    /* a focus: the target goes to the middle of the free area, wherever it was */
    if (opts.center) {
        panToOn(map, px, center(roomy(best) ? best : whole));
        return "panned";
    }
    let mg = opts.margin != null ? opts.margin : 2 * markersLib.selectionRadius(opts.settings);
    let m = { x: Math.min(mg, (whole.right - whole.left) * MARGIN_CAP), y: Math.min(mg, (whole.bottom - whole.top) * MARGIN_CAP) };
    let safe = inset(whole, m);                       // clear of the borders
    let covered = cr && inset(cr, { x: -m.x, y: -m.y }); // the card and its margin
    let hidden = !!covered && inside(px, covered);
    if (!hidden && inside(px, safe)) return null;
    if (!roomy(best)) return null;

    let intoBest = function () { return clampInto(px, inset(best, m)); };

    let dest;
    if (!inside(px, viewport)) dest = center(best);          // off screen
    else if (hidden) dest = intoBest();                      // behind the card
    else {
        dest = clampInto(px, safe);                          // inside a border margin
        if (covered && inside(dest, covered)) dest = intoBest();
    }
    panToOn(map, px, dest);
    return "panned";
}

export function create(opts) {
    let getMap = typeof opts.map === "function" ? opts.map : function () { return opts.map; };
    let settings = opts.settings || function () { return {}; };
    let phone = typeof matchMedia === "function" ? matchMedia(PHONE) : { matches: false };
    let fullBleed = opts.fullBleed || function () { return phone.matches; };

    /* --- chrome: where the free map is --------------------------------------- */

    let chrome = chromeLib.create(Object.assign({
        obstacles: [
            { selector: ".map-button-box.map-pill:not(.map-bottom)", edge: "right" },
            { selector: ".map-button-box.map-bottom", edge: "right" },
            { selector: ".map-toolbar", edge: "bottom" },
        ],
    }, opts.chrome || {}));

    /* the map pane already ends where a side panel begins */
    function freeWidth() {
        let map = getMap();
        let size = map ? map.getSize() : null;
        return size && size[0] > 0 ? size[0] : window.innerWidth;
    }

    /* --- markers ---------------------------------------------------------------- */

    let markers = markersLib.create(Object.assign({ settings: settings }, opts.markers || {}));

    /* --- card ------------------------------------------------------------------- */

    /* exported for a host's second card (a station's); the host's layout options
       go over the pane's own */
    function createCard(c) {
        return cardLib.create(Object.assign({}, c, {
            layout: Object.assign({
                chrome: chrome,
                fullBleed: fullBleed,
                topInset: function () { return fullBleed() ? 0 : chrome.inset("top"); },
                viewSize: function () { let m = getMap(); return (m && m.getSize()) || [window.innerWidth, window.innerHeight]; },
                freeWidth: freeWidth,
            }, c.layout || {}),
        }));
    }

    let card = opts.card && opts.card.mount ? createCard(opts.card) : null;

    /* --- toolbar ---------------------------------------------------------------- */

    let toolbar = null;
    if (opts.toolbar && opts.toolbar.bar && opts.toolbar.rail) {
        toolbar = toolbarLib.create(Object.assign({
            wantWide: function () { return settings().map_toolbar === "wide"; },
            freeWidth: freeWidth,
            gap: chrome.gap,
            reserve: function () { return chrome.px("--size-map-controls", 44) + chrome.gap() * 2; },
            onChange: function () { chrome.invalidate(); },
        }, opts.toolbar));
    }

    /* --- menu ------------------------------------------------------------------- */

    let menu = opts.menu && opts.menu.mount ? menuLib.create(opts.menu) : null;

    /* --- what can be open, topmost first: [{ isOpen, close, stage }] -------------
       Escape closes the topmost open one, or stops at one without close (a modal that closes itself).
       dismiss(), for a card taking the stage, closes those marked stage (menus, panels, drawers). */

    let stack = opts.stack || [];

    function dismiss() {
        stack.forEach(function (e) { if (e.stage && e.isOpen()) e.close(); });
    }

    if (stack.length && typeof document !== "undefined") {
        document.addEventListener("keydown", function (ev) {
            if (ev.key !== "Escape") return;
            for (let i = 0; i < stack.length; i++) {
                if (!stack[i].isOpen()) continue;
                if (stack[i].close) stack[i].close();
                return;
            }
        });
    }

    /* --- the moves a host makes ------------------------------------------------ */

    function revealTarget(lonLat, pixel, opts) {
        let free = freeRect(chrome, getMap().getTargetElement());
        return reveal(getMap(), lonLat, card && card.el, Object.assign({ pixel: pixel, free: free, settings: settings() }, opts || {}));
    }

    function panTo(pixel, to) {
        panToOn(getMap(), pixel, to);
    }

    /* After a resize or a panel toggle: the chrome moved. */
    function layout() {
        chrome.invalidate();
        if (toolbar) toolbar.apply();
        if (card) card.fit();
    }

    return {
        chrome: chrome,
        markers: markers,
        card: card,
        createCard: createCard,
        toolbar: toolbar,
        menu: menu,
        reveal: revealTarget,
        dismiss: dismiss,
        panTo: panTo,
        layout: layout,
    };
}

/* The map pane animates its width when a side panel opens; OpenLayers only
   learns about a new size when told, so keep telling it until the slide ends. */
export function trackResize(map, ms) {
    let until = Date.now() + (ms || 400);
    let step = function () {
        map.updateSize();
        if (Date.now() < until) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
}
