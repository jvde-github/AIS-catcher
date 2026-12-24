/* Which cell of the sprite sheet a vessel class uses. Keep it free of DOM and OpenLayers: a worker (the tile
   decoder) imports it too. The sheet, icons-tint.png, has a white cell with a grey outline per shape, coloured
   where it is drawn (ol/style/Icon `color`, or .sprites-tint in sprites.css). icons.png, the pre-coloured
   sheet, is served for KML, GeoJSON and anything outside that loads it. */

import { ShippingClass } from "./constants.js";

/* Cell origins in icons-tint.png (1x; icons-tint-2x.png doubles them) */
export const CELLS = {
    // row 0, 20 px
    arrow: { cx: 0, cy: 0, imgSize: 20 },        // vessel under way, turned to its course
    dot: { cx: 20, cy: 0, imgSize: 20 },         // vessel stopped or without a course
    diamond: { cx: 40, cy: 0, imgSize: 20 },     // base station, SART: open in the centre
    aton: { cx: 60, cy: 0, imgSize: 20 },        // AtoN: a cross in the centre
    atonVirtual: { cx: 80, cy: 0, imgSize: 20 }, // virtual AtoN: dashed
    // row 1, 25 px, nose up
    airliner: { cx: 0, cy: 20, imgSize: 25 },    // A3 A4
    widebody: { cx: 25, cy: 20, imgSize: 25 },   // A5
    bizjet: { cx: 50, cy: 20, imgSize: 25 },     // A2
    light: { cx: 75, cy: 20, imgSize: 25 },      // A1 B4
    fighter: { cx: 100, cy: 20, imgSize: 25 },   // A6
    helicopter: { cx: 125, cy: 20, imgSize: 25 },// A7
    glider: { cx: 150, cy: 20, imgSize: 25 },    // B1
    balloon: { cx: 175, cy: 20, imgSize: 25, noRotate: true },   // B2
    uav: { cx: 200, cy: 20, imgSize: 25 },       // B6
    vehicle: { cx: 225, cy: 20, imgSize: 25 },   // C1 C2
    obstacle: { cx: 250, cy: 20, imgSize: 25, noRotate: true },  // C3-C7
    unknown: { cx: 275, cy: 20, imgSize: 25 },   // A0 B0 B3 B7, none
};

/* ADS-B emitter category, stored as TC*10+ST: A = 4x, B = 3x, C = 2x */
const PLANE_BY_CATEGORY = {
    41: "light", 42: "bizjet", 43: "airliner", 44: "airliner", 45: "widebody",
    46: "fighter", 47: "helicopter",
    31: "glider", 32: "balloon", 34: "light", 36: "uav",
    21: "vehicle", 22: "vehicle", 23: "obstacle", 24: "obstacle", 25: "obstacle", 26: "obstacle", 27: "obstacle",
};
export const planeCell = (category) => CELLS[PLANE_BY_CATEGORY[category] || "unknown"];

/* Marker colours and, by default, track colours: mid lightness, to show on light and on dark tiles. Tanker,
   fishing and special also differ in lightness. A vessel that reported no type takes Other's colour. */
export const CLASS_COLORS = {
    [ShippingClass.CARGO]: "#1fbf5c",
    [ShippingClass.TANKER]: "#d93a2b",
    [ShippingClass.PASSENGER]: "#2c4fd0",
    [ShippingClass.HIGHSPEED]: "#f2c81a",
    [ShippingClass.SPECIAL]: "#6b3d10",
    [ShippingClass.FISHING]: "#ff86b4",
    [ShippingClass.B]: "#c04ef0",
    [ShippingClass.OTHER]: "#22bdf0",
    [ShippingClass.UNKNOWN]: "#22bdf0",
    [ShippingClass.ATON]: "#f2c81a",
    [ShippingClass.STATION]: "#2c4fd0",
    [ShippingClass.SARTEPIRB]: "#d93a2b",
    // aircraft heard on AIS carry no altitude band: the middle of the orange scale
    [ShippingClass.PLANE]: "#ff9340",
    [ShippingClass.HELICOPTER]: "#ff9340",
};

/* A track and a label plate take the class colour too */
export const TRACK_COLORS = { ...CLASS_COLORS };

/* Aircraft colours by band of altitude (feet), not a continuous scale: every colour is one more tinted copy of
   the sheet. "orange" is bright in every band, so a low aircraft still shows on dark water; "pastel" is
   tar1090's order of hues at a lightness no vessel class has. */
export const PLANE_PALETTES = {
    classic: [[Infinity, "#ff5400"]],
    orange: [[2000, "#ff5a1f"], [5000, "#ff7a2e"], [10000, "#ff9340"], [15000, "#ffaa4d"],
             [20000, "#ffbf5c"], [30000, "#ffd36b"], [Infinity, "#ffe27a"]],
    pastel: [[2000, "#fec394"], [10000, "#b9e092"], [20000, "#6ee8e1"], [30000, "#c7cdff"], [Infinity, "#fab7f3"]],
};
const DEFAULT_PLANE_PALETTE = "classic";
const PLANE_GROUND = "#a3a8b0";

/* undefined leaves the cell as drawn, white: an aircraft in the air whose
   altitude is not known, in a palette that colours by altitude */
export function planeColor(plane, mode) {
    if (plane.airborne == 0) return PLANE_GROUND;
    const bands = PLANE_PALETTES[mode] || PLANE_PALETTES[DEFAULT_PLANE_PALETTE];
    if (plane.altitude == null) return bands.length == 1 ? bands[0][1] : undefined;
    for (const [below, color] of bands) if (plane.altitude < below) return color;
    return undefined;
}

const VESSEL = "vessel";
const CLASSES = {
    [ShippingClass.OTHER]: { cell: VESSEL, hint: "Other" },
    [ShippingClass.UNKNOWN]: { cell: VESSEL, hint: "Unknown" },
    [ShippingClass.CARGO]: { cell: VESSEL, hint: "Cargo" },
    [ShippingClass.TANKER]: { cell: VESSEL, hint: "Tanker" },
    [ShippingClass.PASSENGER]: { cell: VESSEL, hint: "Passenger" },
    [ShippingClass.HIGHSPEED]: { cell: VESSEL, hint: "High Speed" },
    [ShippingClass.SPECIAL]: { cell: VESSEL, hint: "Special" },
    [ShippingClass.FISHING]: { cell: VESSEL, hint: "Fishing" },
    [ShippingClass.B]: { cell: VESSEL, hint: "Class B" },
    [ShippingClass.ATON]: { cell: "aton", hint: "AtoN" },
    [ShippingClass.STATION]: { cell: "diamond", hint: "Base Station" },
    [ShippingClass.SARTEPIRB]: { cell: "diamond", hint: "SART/EPIRB" },
    [ShippingClass.PLANE]: { cell: "airliner", hint: "Aircraft", turns: true },
    [ShippingClass.HELICOPTER]: { cell: "helicopter", hint: "Helicopter", turns: true },
};

/* aircraft are drawn in outline and read smaller than a vessel's solid shape
   at the same size: an aircraft heard on AIS is drawn this much larger */
export const AIRCRAFT_SCALE = 1.15;
export const isAircraft = (shipClass) => shipClass === ShippingClass.PLANE || shipClass === ShippingClass.HELICOPTER;

const MOVING_KNOTS = 0.5;
const DEG = Math.PI / 180;

/* `colors` overrides the class colours, keyed like CLASS_COLORS */
export function spriteFor(shipClass, speed, cog, colors) {
    const cls = CLASSES[shipClass] || { cell: VESSEL, hint: "" };

    let cell = cls.cell;
    let rot = 0;

    if (cell === VESSEL) {
        cell = "dot";
        if (speed != null && speed > MOVING_KNOTS && cog != null) {
            cell = "arrow";
            rot = cog * DEG;
        }
    } else if (cls.turns && cog != null) {
        rot = cog * DEG;
    }

    const c = CELLS[cell];
    const color = (colors && colors[shipClass]) || CLASS_COLORS[shipClass] || CLASS_COLORS[ShippingClass.UNKNOWN];
    return { cx: c.cx, cy: c.cy, imgSize: c.imgSize, hint: cls.hint, rot: rot, color: color };
}

/* An AtoN's own cell, or null for its class's: with `topmark` the topmark of its type (rows 2 and 3, 22 x 33 px,
   the position in the diamond). Types 9-19 are beacons and 20-30 buoys, in one order of topmarks. */
const TOPMARK_OF = [0, 1, 2, 3, 4, 5, 4, 5, 6, 7, 8];
export function atonCell(aidType, virtual, topmark) {
    if (topmark && aidType >= 9 && aidType <= 30)
        return { cx: TOPMARK_OF[(aidType - 9) % 11] * 22, cy: virtual ? 78 : 45, imgSize: 22, imgHeight: 33, anchorY: 26 / 36 };
    return virtual ? CELLS.atonVirtual : null;
}

/* puts the sprite fields on the vessel the style functions read */
export function applySprite(ship, colors) {
    const s = spriteFor(ship.shipclass, ship.speed, ship.cog, colors);
    ship.rot = s.rot;
    ship.cx = s.cx;
    ship.cy = s.cy;
    ship.imgSize = s.imgSize;
    ship.hint = s.hint;
    ship.color = s.color;
    return s;
}

/* the inline style that shows a sprite in a .sprites-tint element (sprites.css) */
export function spriteCSS(sprite) {
    const pos = `-${sprite.cx}px -${sprite.cy}px`;
    return `background-position: ${pos}; -webkit-mask-position: ${pos}; mask-position: ${pos}; ` +
        `width: ${sprite.imgSize}px; height: ${sprite.imgSize}px;` +
        (sprite.color ? ` --sprite-color: ${sprite.color};` : "");
}
