/* How vessels and aircraft are drawn on an OpenLayers map: hull and range geometry, and the style functions
   for markers, hulls, tracks, labels and the hover and selection rings. The host's dependencies need `ol`.
   create({ settings, hover, selected, opacity, lookup, sheet, sheet2x }): settings() returns the settings;
   hover() and selected() return { type, id }; opacity(ship) is how faded it is; lookup(type, id) returns the
   vessel that the selection ring draws. The sheet defaults to icons-tint.png, and icons-tint-2x.png on dense
   screens. A feature carries its vessel as `feature.ship` (or `feature.plane`) with the sprite fields that
   applySprite() (or applyPlaneSprite()) puts on it. A layer takes a style as is: style: m.marker. */

import Style from "ol/style/Style.js";
import Stroke from "ol/style/Stroke.js";
import Fill from "ol/style/Fill.js";
import Icon from "ol/style/Icon.js";
import CircleStyle from "ol/style/Circle.js";
import Text from "ol/style/Text.js";
import Polygon from "ol/geom/Polygon.js";
import Point from "ol/geom/Point.js";
import LineString from "ol/geom/LineString.js";
import MultiLineString from "ol/geom/MultiLineString.js";
import { fromLonLat } from "ol/proj.js";

import { calcOffset1M, calcMove, shipOutlineLocal } from "@aiscatcher/core/geo.js";
import { hexToRgb, deriveLabelBackground } from "@aiscatcher/ui/color.js";

/* the registry is pure and lives in core/sprites.js so a worker can import
   it without OpenLayers; re-exported here for hosts that use it via markers */
export { TRACK_COLORS, PLANE_PALETTES, spriteFor, applySprite, spriteCSS } from "@aiscatcher/core/sprites.js";
import { planeCell, planeColor, isAircraft, atonCell, AIRCRAFT_SCALE } from "@aiscatcher/core/sprites.js";
import { ShippingClass } from "@aiscatcher/core/constants.js";

const DEG = Math.PI / 180;
const TOPMARK_RESOLUTION = 40;   // metres a pixel

/* ADS-B: the icon follows the emitter category, the size its wake class,
   the colour the altitude in the bands of `palette` (PLANE_PALETTES) */
export function applyPlaneSprite(plane, palette) {
    const cell = planeCell(plane.category);

    let scaling = 0.75;
    if (plane.category) {
        switch (plane.category % 10) {
            case 1: scaling = 0.5; break;
            case 2: case 3: scaling = 0.75; break;
            case 4: case 5: scaling = 1.0; break;
            case 6: scaling = 0.8; break;
            case 7: scaling = 0.6; break;
        }
    }

    plane.scaling = scaling * 1.45;
    plane.rot = cell.noRotate || plane.heading == null ? 0 : plane.heading * DEG;
    plane.cx = cell.cx;
    plane.cy = cell.cy;
    plane.imgSize = cell.imgSize;
    plane.hint = plane.category == 47 ? "Helicopter" : "Aircraft";
    plane.color = planeColor(plane, palette);
    return cell;
}

/* radius of a hover/selection ring drawn with base `radiusBase`, in pixels */
function ringRadius(radiusBase, s) {
    const iconS = s.icon_scale || 1.0;
    const circleS = s.circle_scale || 6.0;
    return radiusBase * iconS * (1 + (circleS - 2.0) * 0.08);
}

/* outer radius of the selection ring, stroke included: what must stay clear */
export function selectionRadius(s) {
    s = s || {};
    return ringRadius(13, s) + ((s.circle_scale || 6.0) * (s.icon_scale || 1.0)) / 2;
}

export function iconScale(length, shipClass) {
    if (isAircraft(shipClass)) return AIRCRAFT_SCALE;
    return length >= 100 && length <= 200 ? 0.9 : length > 200 ? 1.1 : 0.75;
}

/* age-based fade: from full to a fifth over half an hour */
export function fadeCurve(age) {
    return Math.max(0.2, Math.min(1, 1 - (age / 1800) * 0.8));
}

/* --- geometry ------------------------------------------------------------- */

export function shipOutlineGeometry(ship) {
    if (!ship) return null;
    const coordinate = [ship.lon, ship.lat];

    let heading = ship.heading;
    const { to_bow, to_stern, to_port, to_starboard } = ship;
    if (to_bow == null || to_stern == null || to_port == null || to_starboard == null) return null;

    // true heading; without one (absent, or 511 "not available") the course while moving faster
    // than half a knot; neither: no hull, the marker alone shows the vessel
    if (heading == null || heading === 511) {
        if (ship.cog == null || !(ship.speed > 0.5)) return null;
        heading = ship.cog;
    }

    const deltaBow = calcOffset1M(coordinate, heading % 360);
    const deltaStarboard = calcOffset1M(coordinate, (heading + 90) % 360);

    const ring = shipOutlineLocal(to_bow, to_stern, to_port, to_starboard)
        .map(([f, s]) => calcMove(calcMove(coordinate, deltaBow, f), deltaStarboard, s));
    ring.push(ring[0]);

    return new Polygon([ring.map((c) => fromLonLat(c))]);
}

export function rangeGeometry(lat, lon, radius) {
    const deltaNorth = calcOffset1M([lon, lat], 0)[0];
    const deltaEast = calcOffset1M([lon, lat], 90)[1];
    const N = 50;

    const outline = [];
    for (let i = 0; i < N; i++) {
        outline.push([
            lon + radius * deltaEast * Math.sin(((i * 2) / N) * Math.PI),
            lat + radius * deltaNorth * Math.cos(((i * 2) / N) * Math.PI),
        ]);
    }
    return new Polygon([outline.map((p) => fromLonLat(p))]);
}

/* --- styles --------------------------------------------------------------- */

const SETTING_DEFAULTS = {
    icon_scale: 1,
    circle_scale: 6,
    shipoutline_inner: "#12a5ed",
    shipoutline_opacity: 0.3,
    shipoutline_border: "#12a5ed",
    shiphover_color: "#ff0000",
    shipselection_color: "#2563eb",
    track_weight: 2,
    track_opacity: 1,
    track_class_colors: {},
    label_class_background: false,
    labels_active_only: false,
    labels_prioritize_active: true,
    tooltipLabelFontSize: 12,
    tooltipLabelColor: "#000000",
    tooltipLabelShadowColor: "#ffffff",
    tooltipLabelColorDark: "#ffffff",
    tooltipLabelShadowColorDark: "#000000",
    dark_mode: false,
};

export function create(opts) {
    opts = opts || {};
    /* a host with its own sheet names the 2x copy for dense screens too, or draws from the one */
    const sheet1x = opts.sheet || "icons-tint.png?v=360430";
    const sheet2x = opts.sheet2x || (opts.sheet ? null : "icons-tint-2x.png?v=360430");
    const px = sheet2x && typeof window !== "undefined" && window.devicePixelRatio > 1 ? 2 : 1;
    const sheet = px === 2 ? sheet2x : sheet1x;
    const host = opts.settings || (() => ({}));
    const view = new Proxy({}, { get: (_, k) => { const v = host()[k]; return v === undefined ? SETTING_DEFAULTS[k] : v; } });
    const settings = () => view;
    const hover = opts.hover || (() => ({ type: null, id: null }));
    const selected = opts.selected || (() => ({ type: null, id: null }));
    const opacity = opts.opacity || (() => 1);
    const lookup = opts.lookup || (() => null);      // (type, id) -> vessel, for the selection ring

    const isHovered = (ship) => { const h = hover(); return h.type === "ship" && ship.mmsi == h.id; };
    const isSelected = (ship) => { const s = selected(); return s.type === "ship" && ship.mmsi == s.id; };

    /* Styles are shared between features: the Icon's rotation, scale and opacity are set for each feature.
       The keys hold every setting a part depends on, so a changed setting gets a new entry. */
    const CACHE_MAX = 512;
    function memo(map, key, make) {
        let v = map.get(key);
        if (v === undefined) {
            if (map.size >= CACHE_MAX) map.clear();
            v = make(); map.set(key, v);
        }
        return v;
    }
    const iconStyles = new Map();   // sprite -> Style with a mutable Icon
    const strokes = new Map();
    const fills = new Map();
    // `join` is optional: a round join comes with round caps
    const stroke = (color, width, dash, join) => memo(strokes, color + "|" + width + "|" + (dash ? dash.join(",") : "") + "|" + (join || ""),
        () => new Stroke(join ? { color, width, lineDash: dash, lineJoin: join, lineCap: join === "round" ? "round" : undefined } : { color, width, lineDash: dash }));
    const fill = (color) => memo(fills, color, () => new Fill({ color }));

    /* `color` multiplies: the white body takes it and the grey outline becomes a darker shade of it.
       Scales are in 1x pixels; sheetScale() turns one into the scale the Icon needs. */
    const sheetScale = (scale) => scale / px;
    function spriteIcon(sprite, more) {
        return new Icon({ src: sheet, offset: [sprite.cx * px, sprite.cy * px], size: [sprite.imgSize * px, (sprite.imgHeight || sprite.imgSize) * px],
                          anchor: [0.5, sprite.anchorY || 0.5], color: sprite.color, ...more });
    }
    function spriteStyle(cx, cy, imgSize, color, imgHeight, anchorY) {
        return memo(iconStyles, cx + "," + cy + "," + imgSize + "," + (color || ""), () => new Style({
            image: spriteIcon({ cx, cy, imgSize, color, imgHeight, anchorY }),
        }));
    }
    /* what lifts an aircraft off the map: its own shape in black, under it */
    function shadowStyle(cx, cy, imgSize) {
        return memo(iconStyles, "shadow," + cx + "," + cy + "," + imgSize, () => new Style({
            image: spriteIcon({ cx, cy, imgSize, color: "#000000" }, { opacity: 0.35, displacement: [1, -2] }),
        }));
    }

    function marker(feature, resolution) {
        const s = settings();
        const ship = feature.ship;
        // zoomed in, an AtoN shows the topmark of its type, a negative ship type
        const cell = (ship.shipclass === ShippingClass.ATON && atonCell(-ship.shiptype, ship.virtual_aid, resolution < TOPMARK_RESOLUTION)) || ship;
        const mult = cell.imgHeight ? 1 : iconScale((ship.to_bow || 0) + (ship.to_stern || 0), ship.shipclass);
        const highlighted = isHovered(ship) || isSelected(ship);
        const style = spriteStyle(cell.cx, cell.cy, cell.imgSize, ship.color, cell.imgHeight, cell.anchorY), icon = style.getImage();
        icon.setRotation(ship.rot);
        icon.setScale(sheetScale(s.icon_scale * mult));
        icon.setOpacity(highlighted ? 1 : opacity(ship));
        return style;
    }

    function plane(feature) {
        const s = settings();
        const p = feature.plane;
        const style = spriteStyle(p.cx, p.cy, p.imgSize, p.color), icon = style.getImage();
        icon.setRotation(p.rot);
        icon.setScale(sheetScale(s.icon_scale * p.scaling));
        icon.setOpacity(1);
        if (p.airborne == 0) return [style];
        const shadow = shadowStyle(p.cx, p.cy, p.imgSize), under = shadow.getImage();
        under.setRotation(p.rot);
        under.setScale(sheetScale(s.icon_scale * p.scaling));
        return [shadow, style];
    }

    function hull(feature) {
        const s = settings();
        // the colours set in the settings: outline, fill and its opacity
        const [r, g, b] = hexToRgb(s.shipoutline_inner);
        return new Style({
            fill: fill(`rgba(${r}, ${g}, ${b}, ${s.shipoutline_opacity})`),
            // round joins soften the stern corners and the stem; a slightly heavier line than before
            stroke: stroke(feature.ship && isHovered(feature.ship) ? s.shiphover_color : s.shipoutline_border, 3, undefined, "round"),
        });
    }

    /* a track feature carries mmsi, shipclass, optional speedColor and isDashed */
    function track(feature, resolution) {
        const s = settings();
        let w = Number(s.track_weight);
        let c = "#12a5ed";
        let highlighted = false;

        if (feature.speedColor) c = feature.speedColor;
        else if (feature.shipclass != null && s.track_class_colors[feature.shipclass]) c = s.track_class_colors[feature.shipclass];

        const h = hover(), sel = selected();
        if (h.type === "ship" && feature.mmsi == h.id) { c = s.shiphover_color; w += 2; highlighted = true; }
        else if (sel.type === "ship" && feature.mmsi == sel.id) { c = s.shipselection_color; w += 2; highlighted = true; }

        const o = Number(s.track_opacity);
        if (!highlighted && o < 1) {
            const [r, g, b] = hexToRgb(c);
            c = `rgba(${r}, ${g}, ${b}, ${o})`;
        }

        // an AIS target's vector, minute marks and heading line as SN.1/Circ.243 draws them
        if (feature.predictedAt) {
            // the speed colour half way to white: the dark ends of the scales are lost on the edge
            const edge = "rgba(16, 32, 44, 0.65)", ink = `rgb(${hexToRgb(feature.speedColor).map(v => Math.round((v + 255) / 2))})`;
            const px = n => n * resolution;
            const from = (p, bearing, len) => new LineString([p, [p[0] + len * Math.sin(bearing * DEG), p[1] + len * Math.cos(bearing * DEG)]]);
            const across = (p, bearing, len) => from([p[0] - len / 2 * Math.cos(bearing * DEG), p[1] + len / 2 * Math.sin(bearing * DEG)], bearing + 90, len);
            const start = feature.getGeometry().getFirstCoordinate(), [ex, ey] = feature.predictedAt;
            const reach = Math.hypot(ex - start[0], ey - start[1]);
            // half a minute of the ship's way: in proportion at every zoom
            const heading = from(start, feature.heading, Math.min(Math.max(reach / (feature.minutes || 6) / 2, px(12)), px(30 * (s.icon_scale || 1))));
            const thin = [heading];
            const marks = feature.marks || [];
            if (reach / (marks.length + 1) >= px(24))
                for (const m of marks) thin.push(across(m.at, m.bearing, px(7)));
            const lines = new MultiLineString(thin);
            return [
                new Style({ stroke: stroke(edge, 4.5, undefined, "round") }),
                new Style({ geometry: lines, stroke: stroke(edge, 3.5, undefined, "round") }),
                new Style({ stroke: stroke(ink, 2, [4, 4]) }),
                new Style({ geometry: lines, stroke: stroke(ink, 1.25) }),
                new Style({ geometry: new Point(feature.predictedAt), image: new CircleStyle({ radius: 3, fill: new Fill({ color: ink }), stroke: new Stroke({ color: edge, width: 1.25 }) }) })];
        }
        const line = new Style({ stroke: stroke(c, w, feature.isDashed ? [6, 6] : undefined) });
        if (feature.isDashed) return line;
        // a dark edge, as a thin coloured line alone is lost on water of a like tone
        const edge = (0.45 * (highlighted || !(o < 1) ? 1 : o)).toFixed(2);
        return [new Style({ stroke: stroke(`rgba(0, 0, 0, ${edge})`, w + 2, undefined, "round"), zIndex: -1 }), line];
    }

    /* the text part of a label, right of an icon of radius `r`; `cls` picks the class colour in background mode */
    function labelText(txt, op, cls, r) {
        const s = settings();
        const text = new Text({
            text: txt,
            overflow: true,
            textAlign: "left",
            textBaseline: "middle",
            offsetX: r + 2 + (s.label_class_background ? 4 : 2.5),
            font: "600 " + s.tooltipLabelFontSize + "px system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif",
        });

        if (s.label_class_background) {
            const base = s.track_class_colors[cls] || "#12a5ed";
            text.setFill(new Fill({ color: `rgba(255, 255, 255, ${op})` }));
            const bg = deriveLabelBackground(base, 0.88 * op);
            text.setBackgroundFill(new Fill({ color: bg }));
            // a stroke in the same colour with round joins rounds the box's corners
            // the stroke itself adds half its width all round, so the padding stays small
            text.setBackgroundStroke(new Stroke({ color: bg, width: 5, lineJoin: "round" }));
            text.setPadding([0, 1.5, 0, 1.5]);   // 1.5 + half the 5px stroke = 4px each side
        } else {
            const [lr, lg, lb] = hexToRgb(s.dark_mode ? s.tooltipLabelColorDark : s.tooltipLabelColor);
            const [sr, sg, sb] = hexToRgb(s.dark_mode ? s.tooltipLabelShadowColorDark : s.tooltipLabelShadowColor);
            text.setFill(new Fill({ color: `rgba(${lr}, ${lg}, ${lb}, ${op})` }));
            text.setStroke(new Stroke({ color: `rgba(${sr}, ${sg}, ${sb}, ${op})`, width: 5 }));
        }
        return text;
    }

    /* `name(feature)` gives the label's text; the host decides what a vessel is called */
    function label(name) {
        return function (feature) {
            const s = settings();
            const sel = selected();
            const isShip = "ship" in feature;
            const obj = isShip ? feature.ship : feature.plane;
            const active = isShip
                ? sel.type === "ship" && feature.ship.mmsi == sel.id
                : sel.type === "plane" && feature.plane.hexident == sel.id;

            if (s.labels_active_only && !active) return new Style({});

            const op = !isShip || active || isHovered(feature.ship) ? 1 : opacity(feature.ship);
            const r = (obj.imgSize / 2) * s.icon_scale * (isShip ? iconScale((obj.to_bow || 0) + (obj.to_stern || 0), obj.shipclass) : obj.scaling);
            const text = labelText(name(feature), op, obj.shipclass, r);
            const onTop = (s.labels_prioritize_active ?? true) && active;
            return new Style({ text: text, zIndex: onTop ? 1000 : 0 });
        };
    }

    /* a soft halo under a thinner ring, in the colour of that setting */
    function haloRing(radiusBase, colorKey) {
        const s = settings();
        const iconS = s.icon_scale || 1.0, circleS = s.circle_scale || 6.0;
        const hex = /^#([0-9a-f]{6})$/i.exec(s[colorKey] || '');
        const rgb = hex ? [0, 2, 4].map(i => parseInt(hex[1].slice(i, i + 2), 16)) : [37, 99, 235];
        const r = ringRadius(radiusBase, s);
        return [
            new Style({ image: new CircleStyle({ radius: r, stroke: new Stroke({ color: [...rgb, 0.22], width: circleS * iconS * 2.2 }) }) }),
            new Style({ image: new CircleStyle({ radius: r, stroke: new Stroke({ color: s[colorKey], width: Math.max(2, circleS * iconS * 0.5) }) }) }),
        ];
    }

    function hoverRing() {
        return haloRing(16, "shiphover_color");
    }

    /* the selection ring redraws the selected vessel's icon on top of it */
    function selectRing(feature, resolution) {
        // a soft halo under a thinner ring: selected, not alarmed
        const styles = haloRing(13, "shipselection_color");
        const sel = selected();
        const v = lookup(sel.type, sel.id);
        if (v && v.imgSize) {
            if (sel.type === "ship") styles.push(marker({ ship: v }, resolution));
            else if (sel.type === "plane") styles.push(...plane({ plane: v }));
        }
        return styles;
    }

    return { sheet, spriteIcon, sheetScale, marker, plane, hull, track, label, labelText, hoverRing, selectRing };
}
