/* The header's tab pill; each item is an icon with the tab's name in <span class="mb-name">.
   create({ box, title, pill, chip, mode, minTabs }): box is .header-title and title its first child; chip is
   optional; mode() gives "names", "icons" or "adaptive" (names, or icons once those no longer fit).
   Call apply() after the mode or the set of tabs changed. When the row is still too narrow, in this order: the
   chip takes its short form (fit-short) and then leaves the row (fit-hidden; its "fit" event lets the host show
   it elsewhere), tabs go from the end (never the active one, never below three), then the pill, then the title.
   The icons on the right always stay. The gaps are --header-gap and --header-title-gap (header.css). */

export function create(opts) {
    let box = opts.box, title = opts.title, pill = opts.pill, chip = opts.chip;
    let mode = opts.mode || function () { return "icons"; };
    let minTabs = opts.minTabs || 3;

    function apply() {
        if (!box || !title || !pill) return;
        let want = mode();
        pill.classList.toggle("labels", want !== "icons");
        let all = Array.prototype.slice.call(pill.children);
        [title, pill].concat(all).forEach(function (el) { el.classList.remove("fit-hidden"); });
        box.classList.remove("no-pill");
        if (chip) chip.classList.remove("fit-short", "fit-hidden");
        /* tabs the host hides do not count */
        let tabs = all.filter(function (t) { return getComputedStyle(t).display !== "none"; });
        let room = function () { return box.clientWidth - parseFloat(getComputedStyle(box).paddingRight); };
        let fits = function () { return title.scrollWidth + pill.offsetWidth <= room(); };
        /* adaptive: icons buy room before any tab is dropped */
        if (want === "adaptive" && !fits()) pill.classList.remove("labels");
        /* the chip gives way before a tab does: short, then out of the row */
        if (chip && !chip.hidden && !fits()) {
            chip.classList.add("fit-short");
            if (!fits()) chip.classList.replace("fit-short", "fit-hidden");
        }
        if (chip) chip.dispatchEvent(new CustomEvent("fit"));
        let spare = tabs.filter(function (t) {
            return !t.classList.contains("active") && !t.querySelector(".active");
        }).reverse();
        for (let i = 0, shown = tabs.length; i < spare.length && !fits() && shown > minTabs; i++, shown--)
            spare[i].classList.add("fit-hidden");
        if (!fits()) {
            pill.classList.add("fit-hidden");
            box.classList.add("no-pill");
        }
        /* the title is never truncated: it fits whole or it goes */
        if (title.scrollWidth > room()) title.classList.add("fit-hidden");
    }

    window.addEventListener("resize", apply);
    /* something beside the box came or went: an icon on the right, the chip */
    if (window.ResizeObserver && box) new ResizeObserver(apply).observe(box);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(apply);
    apply();
    return { apply: apply };
}
