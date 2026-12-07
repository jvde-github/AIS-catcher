// The fleet on the map: updateMap fetches, redraw builds the markers, hulls, labels and track legs.

import { fromLonLat, transformExtent } from 'ol/proj';
import OlFeature from 'ol/Feature';
import Point from 'ol/geom/Point';
import LineString from 'ol/geom/LineString';
import { settings } from './core/state.js';
import * as filter from './core/filter.js';
import {
    ships as shipsDB, planes as planesDB, paths, station, clock, markerTracks as marker_tracks,
} from './core/store.js';
import { hasValidCoords } from '@aiscatcher/core/geo.js';
import { palette as validPalette, bucketColor, speedBucket } from '@aiscatcher/core/palette.js';
import * as markersLib from '@aiscatcher/map/markers.js';
import { predictorPath } from '@aiscatcher/map/predictor.js';
import {
    map, markerVector, planeVector, shapeVector, labelVector, trackVector, planeLayer, labelLayer,
} from './map.js';
import { fetchShips, fetchPlanes, fetchTracks, trackWindowStart, historyMinutes } from './data.js';
import { saveSettings } from './settings-store.js';

// set once by script.js, so that this module imports no features
const features = { paused: () => false, fetch: () => [], fetched: () => {}, drawn: () => {}, redrawn: () => {} };
export function wire(parts) {
    Object.assign(features, parts);
}

// legs whose points never reported a speed, in speed-colored mode
const TRACK_SPEED_UNKNOWN_COLOR = '#9aa0a6';

export let shapeFeatures = {};

// 0 follows the server's history
export const cutoffMinutes = () => settings.old_position_minutes || historyMinutes();

// on the map: a position, and the last position or signal within the cut-off
export function placed(ship) {
    if (!hasValidCoords(ship.lat, ship.lon)) return false;
    const at = settings.old_position_basis === "signal" ? ship.last_signal : ship.last_position;
    return at == null || clock - at <= cutoffMinutes() * 60;
}

const drawn = (entry) => placed(entry.raw) && filter.visible(entry);

// drawn and inside the map's view, which can cross 180 degrees
export function inView() {
    const [w, s, e, n] = transformExtent(map.getView().calculateExtent(map.getSize()), 'EPSG:3857', 'EPSG:4326');
    return (entry) => {
        const { lat, lon } = entry.raw;
        return drawn(entry) && lat >= s && lat <= n && (e - w >= 360 || (((lon - w) % 360) + 360) % 360 <= e - w);
    };
}

const getSprite = markersLib.applySprite;
const getPlaneSprite = markersLib.applyPlaneSprite;

export async function updateMap() {
    // replay hides the live layers: nothing to fetch while it is open
    if (features.paused()) return;

    const ok = await fetchShips();
    if (!ok) return;

    await Promise.all([
        fetchTracks(),
        planeLayer.getVisible() ? fetchPlanes() : Promise.resolve(true),
        ...features.fetch(),
    ]);

    if (settings.setcoord == "true" || settings.setcoord == true) {
        if (station != null && Object.hasOwn(station, "lat") && Object.hasOwn(station, "lon")) {
            settings.setcoord = false;
            let view = map.getView();
            view.setCenter(fromLonLat([station.lon, station.lat]));
            saveSettings();
        }
    }

    features.fetched();

    redraw();
}

export function redraw() {
    shapeFeatures = {};

    markerVector.clear();
    planeVector.clear();
    shapeVector.clear();
    labelVector.clear();
    trackVector.clear();

    labelLayer.declutter_ = settings.labels_declutter;

    const zoom = map.getView().getZoom();
    const showShapeOutlines = zoom > 11.5;
    const speedPalette = validPalette(settings.track_speed_palette);
    const speedTop = Number(settings.track_speed_max) || 20;
    const showPredictor = settings.show_predictor, predictorMinutes = Number(settings.predictor_minutes) || 6;
    const includeLabels = (settings.show_labels === "dynamic" && showShapeOutlines) || settings.show_labels === "always";

    const counts = { total: 0, shown: 0, buckets: {} };

    for (const entry of Object.values(shipsDB)) {
        const ship = entry.raw;
        if (!placed(ship)) continue;
        const bucket = filter.bucketOf(ship);
        counts.total++;
        counts.buckets[bucket] = (counts.buckets[bucket] || 0) + 1;
        if (!filter.visible(entry)) continue;
        counts.shown++;

        getSprite(ship)

        const lon = ship.lon
        const lat = ship.lat

        const point = new Point(fromLonLat([lon, lat]))
        let feature = new OlFeature({
            geometry: point
        })

        feature.ship = ship;

        markerVector.addFeature(feature)

        if (includeLabels)
            labelVector.addFeature(feature)

        const outline = showShapeOutlines ? markersLib.shipOutlineGeometry(ship) : null;
        if (outline) {
            const shapeFeature = new OlFeature({ geometry: outline })
            shapeFeature.ship = ship
            shapeFeatures[ship.mmsi] = shapeFeature

            shapeVector.addFeature(shapeFeature)
        }

        if (showPredictor && ship.cog != null && ship.speed > 0.5) {
            const path = predictorPath(lat, lon, ship.speed, ship.cog, ship.turn, predictorMinutes);
            const feature = new OlFeature({ geometry: new LineString(path.coords.map(c => fromLonLat(c))) });
            feature.mmsi = ship.mmsi;
            feature.shipclass = ship.shipclass;
            feature.predictedAt = fromLonLat(path.coords[path.end]);
            feature.marks = path.marks.map(m => ({ at: fromLonLat(m.at), bearing: m.bearing }));
            feature.heading = ship.heading ?? ship.cog;
            feature.minutes = predictorMinutes;
            feature.speedColor = bucketColor(speedPalette, speedBucket(ship.speed, speedTop));
            trackVector.addFeature(feature);
        }
    }
    features.drawn();

    if (planeLayer.getVisible()) {

        for (let [hexident, entry] of Object.entries(planesDB)) {
            let plane = entry.raw;
            if (hasValidCoords(plane.lat, plane.lon)) {
                getPlaneSprite(plane, settings.plane_palette)

                const lon = plane.lon
                const lat = plane.lat

                const point = new Point(fromLonLat([lon, lat]))
                const feature = new OlFeature({
                    geometry: point
                })

                feature.plane = plane;

                planeVector.addFeature(feature)

                if (includeLabels)
                    labelVector.addFeature(feature)
            }
        }
    }

    const cutoff = trackWindowStart();
    const speedMode = settings.track_color_mode === "speed";

    // Speeds are in tenths of a knot. Unknown is neutral: the bottom of the ramp would read as "stopped".
    const legBucket = (newer, older) => {
        if (!speedMode) return 0;
        const a = newer[4], b = older[4];
        const sog = a != null && b != null ? (a + b) / 2 : (a != null ? a : b);
        return sog == null ? -1 : speedBucket(sog / 10, speedTop);
    };

    for (let [mmsi, entry] of Object.entries(paths)) {

        if (shipsDB[mmsi] && !drawn(shipsDB[mmsi])) continue;

        if (marker_tracks.has(Number(mmsi)) || settings.show_all_tracks) {
            const path = paths[mmsi];
            const ship = shipsDB[mmsi]?.raw;
            const shipclass = ship?.shipclass;

            // Path: [lat, lon, start_time, end_time, sog, cog, hdg]
            if (path.length > 0 && path[0].length >= 4) {
                const emitSegment = (coords, dashed, bucket) => {
                    if (coords.length < 2) return;
                    const feature = new OlFeature(new LineString(coords));
                    feature.mmsi = mmsi;
                    feature.isDashed = dashed;
                    feature.shipclass = shipclass;
                    if (speedMode)
                        feature.speedColor = bucket < 0 ? TRACK_SPEED_UNKNOWN_COLOR : bucketColor(speedPalette, bucket);
                    trackVector.addFeature(feature);
                };

                let currentSegment = [];
                let currentDashed = false;
                let currentBucket = 0;

                for (let i = 0; i < path.length; i++) {
                    const point = path[i];
                    if (cutoff && point[3] < cutoff)
                        break;
                    const coord = fromLonLat([point[1], point[0]]);

                    let isDashed = false;
                    let bucket = 0;
                    if (i > 0) {
                        const timeBetweenPoints = path[i - 1][2] - point[3]; // newer start_time - older end_time
                        isDashed = timeBetweenPoints > settings.track_trash_threshold;
                        bucket = legBucket(path[i - 1], point);
                    }

                    if (currentSegment.length === 0) {
                        // First point
                        currentSegment.push(coord);
                        currentDashed = false; // First segment is always solid
                    } else if (currentSegment.length === 1 || (currentDashed === isDashed && currentBucket === bucket)) {
                        // Continue current segment
                        currentSegment.push(coord);
                        currentDashed = isDashed;
                        currentBucket = bucket;
                    } else {
                        emitSegment(currentSegment, currentDashed, currentBucket);
                        // Start new segment
                        currentSegment = [currentSegment[currentSegment.length - 1], coord];
                        currentDashed = isDashed;
                        currentBucket = bucket;
                    }
                }

                emitSegment(currentSegment, currentDashed, currentBucket);
            }
        }
    }

    features.redrawn(counts);
}
