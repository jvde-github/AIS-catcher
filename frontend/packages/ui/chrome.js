/* Where a floating panel may sit. The host's stylesheet says on the body what occupies each edge, in the
   registered <length> properties --map-inset-top, -right, -bottom and -left:
       body.ticker-open { --map-inset-top: calc(var(--size-map-gap) + var(--size-ticker)); }
   A side panel is not an inset: it takes its slice out of the map pane, whose size freeBox() measures.
   Controls that float inside that box are passed as create({ obstacles: [{ selector, edge }] }); freeBox()
   reports what is left. */

/* --- placement: geometry only; the side, pinning and what to do when nothing fits are up to the host --- */

export function clamp(box, w, h, left, top) {
    let maxLeft = Math.max(box.left, box.left + box.width - w);
    let maxTop = Math.max(box.top, box.top + box.height - h);
    return {
        left: Math.min(Math.max(left, box.left), maxLeft),
        top: Math.min(Math.max(top, box.top), maxTop),
    };
}

/* Leans away from `at` along `angle` so the label clears the target's own
   track, tries the other sides when that lands outside or on an `avoid` rect,
   then clamps on the side that covers the least of them. */
function alongCourse(box, w, h, at, distance, angle, avoid) {
    let a = angle || 0;
    let rects = avoid || [];

    function candidate(deg) {
        let rad = (deg + 45) * Math.PI / 180;
        let s = Math.sin(rad);
        let c = -Math.cos(rad);
        return {
            left: at[0] + distance * s + (s < 0 ? -w : 0),
            top: at[1] + distance * c + (c < 0 ? -h : 0),
        };
    }

    function covered(p) {
        let area = 0;
        for (let i = 0; i < rects.length; i++) {
            let r = rects[i];
            let x = Math.min(p.left + w, r.right) - Math.max(p.left, r.left);
            let y = Math.min(p.top + h, r.bottom) - Math.max(p.top, r.top);
            if (x > 0 && y > 0) area += x * y;
        }
        return area;
    }

    let dirs = rects.length ? [a, a + 180, a + 90, a - 90] : [a, a + 180];
    let best = null;
    let least = Infinity;
    for (let i = 0; i < dirs.length; i++) {
        let p = candidate(dirs[i]);
        let c = clamp(box, w, h, p.left, p.top);
        let area = covered(c);
        if (!area && c.left === p.left && c.top === p.top) return p;
        if (i && area < least) {
            least = area;
            best = c;
        }
    }
    return best;
}

/* Beside `at` on a side with room, centred on it vertically; null when neither side fits. */
function beside(view, w, h, at, opts) {
    opts = opts || {};
    let margin = opts.margin || 0;
    let rightSpace = view.width - (at[0] + w + margin + (opts.reserveRight || 0));
    let leftSpace = at[0] - (w + margin);

    if (!(rightSpace > 0 || leftSpace > 0)) return null;
    if (!(view.height > h + 2 * margin)) return null;

    let minTop = Math.max(margin, opts.topInset || 0);
    let maxTop = view.height - h - Math.max(margin, opts.bottomInset || 0);
    let top = Math.max(minTop, Math.min(maxTop, at[1] - h / 2));
    let left = rightSpace >= 0 ? at[0] + margin : at[0] - w - margin;

    return { left: left, top: top };
}

/* --- one chrome per map: two maps on one page can each describe their own --- */

export function create(opts) {
    let fallback = (opts && opts.fallback) || null;   // host hook for browsers without @property support
    let obstacles = (opts && opts.obstacles) || [];   // [{ selector, edge }] floating over the free box

    let EDGES = ["top", "right", "bottom", "left"];
    let freeCache = [];    // one entry per parent asked about, cleared together

    function readInset(style, edge) {
        let px = parseFloat(style.getPropertyValue("--map-inset-" + edge));
        if (!isNaN(px)) return px;
        return fallback ? fallback(edge) : 0;
    }

    // an unregistered property comes back as the unresolved calc(), so the host
    // is asked to rebuild the number from the same facts its CSS derives it from
    let insetCache = [];   // one entry per element asked about, cleared with the free boxes

    function insets(el) {
        for (let i = 0; i < insetCache.length; i++) if (insetCache[i].el === el) return insetCache[i].insets;
        let style = getComputedStyle(el || document.body);
        let out = {};
        EDGES.forEach(function (edge) { out[edge] = readInset(style, edge); });
        insetCache.push({ el: el, insets: out });
        return out;
    }

    function inset(edge, el) {
        return insets(el)[edge];
    }

    let pxCache = {};

    function px(name, dflt) {
        if (!(name in pxCache)) {
            let v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name));
            pxCache[name] = isNaN(v) ? null : v;
        }
        return pxCache[name] === null ? dflt : pxCache[name];
    }

    function gap() {
        return px("--size-map-gap", 10);
    }

    // the box a panel may occupy inside `parent`, in parent-relative coordinates
    function availableBox(parent, el) {
        let w = parent ? parent.clientWidth : window.innerWidth;
        let h = parent ? parent.clientHeight : window.innerHeight;
        let i = insets(el);
        return {
            left: i.left,
            top: i.top,
            width: Math.max(0, w - i.left - i.right),
            height: Math.max(0, h - i.top - i.bottom),
        };
    }

    /* availableBox() less the floating controls; cached, as hover asks once per feature the pointer crosses */
    function freeBox(parent, el) {
        for (let i = 0; i < freeCache.length; i++) {
            if (freeCache[i].parent === parent && freeCache[i].el === el) return freeCache[i].box;
        }

        let box = availableBox(parent, el);
        let g = gap();
        let base = parent && parent.getBoundingClientRect
            ? parent.getBoundingClientRect() : { left: 0, top: 0 };
        let right = box.left + box.width;
        let bottom = box.top + box.height;

        obstacles.forEach(function (o) {
            let node = document.querySelector(o.selector);
            if (!node || !node.offsetParent) return;
            let r = node.getBoundingClientRect();
            if (!r.width || !r.height) return;

            if (o.edge === "right") right = Math.min(right, r.left - base.left - g);
            else if (o.edge === "bottom") bottom = Math.min(bottom, r.top - base.top - g);
            else if (o.edge === "left") box.left = Math.max(box.left, r.right - base.left + g);
            else if (o.edge === "top") box.top = Math.max(box.top, r.bottom - base.top + g);
        });

        box.width = Math.max(0, right - box.left);
        box.height = Math.max(0, bottom - box.top);
        freeCache.push({ parent: parent, el: el, box: box });
        return box;
    }

    /* the chrome moved: free boxes and insets are re-measured; the size tokens are constants */
    function invalidate() { freeCache = []; insetCache = []; }

    return {
        inset: inset, px: px, gap: gap, freeBox: freeBox, invalidate: invalidate,
        clamp: clamp, alongCourse: alongCourse, beside: beside,
    };
}
