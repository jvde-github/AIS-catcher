/* Distance and bearing between two points or vessels: keeps the measures, draws them on `source` (the host owns
   its layer) and fills `rows`, the body of the measure card.
   create({ source, rows, map, vessel, notify, ensureCard, onChange, distance }): vessel(id) returns
   { lon, lat, name }, or null when out of range; notify(text, kind) tells the user; ensureCard() shows the card
   for a new measure; onChange() follows a change of the rows; distance is { value(nm), unit() }.
   handleMapClick(vesselId or null, () => lonLat) takes one click per end; preview(pixel) and cancel().
   A measure is { start_type, start_value, end_type?, end_value?, visible }. */

import OlFeature from "ol/Feature.js";
import Point from "ol/geom/Point.js";
import LineString from "ol/geom/LineString.js";
import Style from "ol/style/Style.js";
import Stroke from "ol/style/Stroke.js";
import Fill from "ol/style/Fill.js";
import Text from "ol/style/Text.js";
import { fromLonLat, toLonLat } from "ol/proj.js";
import { getLength } from "ol/sphere.js";

import { calculateBearing } from "@aiscatcher/core/geo.js";
import { sanitizeString } from "@aiscatcher/core/text.js";
import { token } from "@aiscatcher/ui/color.js";

export function create(opts) {
    let source = opts.source;
    let rows = opts.rows;
    let vessel = opts.vessel;
    let notify = opts.notify || function () {};
    let ensureCard = opts.ensureCard || function () {};
    let onChange = opts.onChange || function () {};
    let distance = opts.distance;
    let mapEl = opts.mapEl || document.getElementById("map");
    let getMap = typeof opts.map === "function" ? opts.map : function () { return opts.map; };

    let measures = [];
    let open = null;         // the measure whose end is being chosen
    let armed = false;       // the next click starts a measure
    let previewLine = null;

    let lineStyle = new Style({ stroke: new Stroke({ color: token("--color-success", "green"), lineDash: [20, 20], width: 2 }) });
    let lineStyleWhite = new Style({ stroke: new Stroke({ color: "white", lineDash: [20, 20], lineDashOffset: 20, width: 2 }) });
    let labelStyle = new Style({
        text: new Text({
            font: "14px Calibri,sans-serif",
            fill: new Fill({ color: "rgba(255, 255, 255, 1)" }),
            backgroundFill: new Fill({ color: token("--color-success", "green") }),
            padding: [3, 3, 3, 3],
            textBaseline: "bottom",
            offsetY: -15,
        }),
    });

    function style(feature) {
        let styles = [lineStyle, lineStyleWhite];
        let geometry = feature.getGeometry();
        if (geometry.getType() === "LineString") {
            labelStyle.setGeometry(new Point(geometry.getLastCoordinate()));
            labelStyle.getText().setText(feature.measureDistance + " " + distance.unit() + ", " + feature.measureBearing + " degrees");
            styles.push(labelStyle);
        }
        return styles;
    }

    /* map coordinate and caption of one end, or null when a vessel is gone */
    function end(type, value) {
        if (type === "point") return { coord: fromLonLat(value), label: "(" + value[1].toFixed(1) + "," + value[0].toFixed(1) + ")" };
        let v = vessel(value);
        return v ? { coord: fromLonLat([v.lon, v.lat]), label: v.name || String(value) } : null;
    }

    function measured(geometry) {
        let c = geometry.getCoordinates();
        return {
            distance: distance.value(getLength(geometry) / 1852),
            bearing: calculateBearing(toLonLat(c[0]), toLonLat(c[c.length - 1])).toFixed(0),
        };
    }

    function lineFeature(a, b) {
        let geometry = new LineString([a, b]);
        let m = measured(geometry);
        let feature = new OlFeature(geometry);
        feature.measureDistance = m.distance;
        feature.measureBearing = m.bearing;
        return feature;
    }

    function listed() { return open ? measures.concat(open) : measures; }

    function available(measure) {
        if (end(measure.start_type, measure.start_value) &&
            (!("end_type" in measure) || end(measure.end_type, measure.end_value))) return true;
        notify("Ship out of range for measurement.", "warning");
        return false;
    }

    function refresh() {
        if (open && !available(open)) { cancel(); return; }
        measures = measures.filter(available);
        source.clear();
        let content = "";
        listed().forEach(function (measure, index) {
            let from = end(measure.start_type, measure.start_value);
            let to = "end_type" in measure ? end(measure.end_type, measure.end_value) : { coord: null, label: "" };

            let dist = 0, bearing = 0;
            if (to.coord) {
                let feature = lineFeature(from.coord, to.coord);
                dist = feature.measureDistance; bearing = feature.measureBearing;
                if (measure.visible) source.addFeature(feature);
            }
            let icon = measure.visible ? "visibility" : "visibility_off";
            content += '<tr data-index="' + index + '">' +
                '<td style="padding: 2px;"><i style="padding-left:2px; font-size: 15px;" class="' + icon + '_icon visibility_icon"></i></td>' +
                "<td>" + sanitizeString(String(from.label)) + "</td><td>" + sanitizeString(String(to.label)) + "</td>" +
                "<td>" + dist + " " + distance.unit() + "</td><td>" + bearing + "°</td>" +
                '<td style="padding: 2px;"><i style="padding-left:2px; font-size: 15px;" class="delete_icon"></i></td></tr>';
        });
        if (rows) rows.innerHTML = content;
        if (previewLine) { let p = previewLine; previewLine = null; preview(p.pixel); }
        onChange();
    }

    /* a line from the open measure's start to `pixel`, while the end is chosen */
    function preview(pixel) {
        let map = getMap();
        if (!open || !map) return;
        let from = end(open.start_type, open.start_value);
        if (!from) return;
        if (previewLine) source.removeFeature(previewLine.feature);
        let feature = lineFeature(from.coord, map.getCoordinateFromPixel(pixel));
        feature.isPreview = true;
        source.addFeature(feature);
        previewLine = { feature: feature, pixel: pixel };
    }

    function setArmed(on) {
        armed = on;
        if (mapEl) mapEl.classList.toggle("crosshair_cursor", on);
    }

    function start(type, value) {
        open = { start_value: value, start_type: type, visible: true };
        setArmed(true);
        ensureCard();
        notify("Select end point or object");
        refresh();
    }

    function setEnd(type, value) {
        Object.assign(open, { end_value: value, end_type: type });
    }

    function finish(type, value) {
        setEnd(type, value);
        measures.push(open);
        notify("Measurement added.", "success");
        cancel();
    }

    function cancel() {
        open = null;
        previewLine = null;
        setArmed(false);
        refresh();
    }

    /* `vesselId` is null for a bare map point; `getLonLat` is lazy because the
       pixel-to-coordinate conversion is only needed in the point case */
    function handleMapClick(vesselId, getLonLat) {
        if (open) {
            if (vesselId != null) finish("ship", vesselId); else finish("point", getLonLat());
            return;
        }
        if (vesselId != null) start("ship", vesselId); else start("point", getLonLat());
    }

    function updateEnd(vesselId, getLonLat) {
        if (!open) return;
        if (vesselId != null) setEnd("ship", vesselId); else setEnd("point", getLonLat());
        refresh();
    }

    if (rows) {
        rows.addEventListener("click", function (event) {
            let row = event.target.closest("tr");
            if (!row) return;
            let i = Number(row.getAttribute("data-index"));
            if (event.target.classList.contains("visibility_icon")) { let m = listed()[i]; m.visible = !m.visible; refresh(); }
            else if (event.target.classList.contains("delete_icon")) { if (i < measures.length) { measures.splice(i, 1); refresh(); } else cancel(); }
        });
    }

    return {
        style: style,
        refresh: refresh,
        preview: preview,
        arm: function () { setArmed(true); },
        cancel: cancel,
        handleMapClick: handleMapClick,
        updateEnd: updateEnd,
        isActive: function () { return armed || !!open; },
        isMeasuring: function () { return !!open; },
        count: function () { return listed().length; },
        all: function () { return measures; },
        load: function (list) { measures = Array.isArray(list) ? list.slice() : []; cancel(); },
    };
}
