const GAP = 10;

function add(parent, tag, text = "") {
    const e = document.createElement(tag);
    e.textContent = text;
    parent.append(e);
    return e;
}

export function tooltip(host, point, leave = () => {}) {
    const tip = document.createElement("div");
    let at = null;
    tip.className = "plot-tip";
    host.style.position = "relative";

    function hide() {
        if (!at) return;
        at = null;
        tip.remove();
        leave();
    }

    function show() {
        if (!at) return;
        const box = host.getBoundingClientRect(), told = point(at.x, at.y, document.elementFromPoint(box.left + at.x, box.top + at.y));
        if (!told) return hide();
        const { title, rows, left = at.x, right = left, top = at.y + GAP, floor = host.clientHeight } = told;
        tip.replaceChildren();
        add(tip, "b", title);
        for (const [label, value, color, dashed] of rows) {
            const row = add(tip, "div");
            if (color) add(row, "i").style.borderTop = `2px ${dashed ? "dashed" : "solid"} ${color}`;
            row.append(label);
            if (value) add(row, "em", value);
        }
        host.append(tip);
        const w = tip.offsetWidth, h = tip.offsetHeight;
        tip.style.left = Math.max(0, right + GAP + w <= host.clientWidth ? right + GAP : left - GAP - w) + "px";
        tip.style.top = Math.max(0, Math.min(top, floor - h, innerHeight - box.top - h)) + "px";
    }

    function aim(e) {
        const box = host.getBoundingClientRect();
        at = { x: e.clientX - box.left, y: e.clientY - box.top };
        show();
    }

    host.addEventListener("pointermove", (e) => e.pointerType !== "touch" && aim(e));
    host.addEventListener("pointerleave", (e) => e.pointerType !== "touch" && hide());
    host.addEventListener("click", aim);
    document.addEventListener("pointerdown", (e) => host.contains(e.target) || hide());
    return show;
}
