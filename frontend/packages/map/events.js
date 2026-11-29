/* The receiver's events (safety messages, changes of destination, status or draught) as ticker items, fetched
   after the last sequence seen. The host supplies eventsUrl(since), fetchJSON(url) and map(). */
import { fromLonLat } from 'ol/proj.js';
import { hasValidCoords } from '@aiscatcher/core/geo.js';
import { renderEventText } from '@aiscatcher/core/event-text.js';

export function create(host) {
    /* ---- the event strip ---------------------------------------------------- */

    // Urgent events always pass, the rest when in view (with a margin) or zoomed out to the world. An event
    // is as old as when it began: a repeat raises its count but does not make it news.
    let eventsSince = 0, eventsEpoch = 0;
    async function pollEvents(push) {
        try {
            const data = await host.fetchJSON(host.eventsUrl(eventsSince));
            const seen = seenList();
            const events = (data.events || []).filter(relevant).map((e) => tickerEvent(e, seen));
            if (events.length) push(events);
            if (data.seq) eventsSince = Math.max(eventsSince, data.seq);
        } catch { /* next poll */ }
    }

    // another receiver has its own sequence, and its keys must not meet the old ones
    function resetEvents() { eventsSince = 0; eventsEpoch++; }

    const EVENT_URGENT = 2, WORLD_ZOOM = 6, VIEW_MARGIN = 0.5, WORLD_M = 2 * 20037508.342789244;
    function relevant(e) {
        if ((e.level || 0) >= EVENT_URGENT || !hasValidCoords(e.lat, e.lon)) return true;
        const map = host.map && host.map();
        if (!map || (map.getView().getZoom() || 0) < WORLD_ZOOM) return true;
        // in the projected plane the extent stays one range across the antimeridian
        const ext = map.getView().calculateExtent(map.getSize());
        const w = ext[2] - ext[0], h = ext[3] - ext[1];
        const [x, y] = fromLonLat([e.lon, e.lat]);
        const inX = (v) => v >= ext[0] - w * VIEW_MARGIN && v <= ext[2] + w * VIEW_MARGIN;
        return y >= ext[1] - h * VIEW_MARGIN && y <= ext[3] + h * VIEW_MARGIN && (inX(x) || inX(x + WORLD_M) || inX(x - WORLD_M));
    }

    // A vessel the user has opened from the strip is seen: for an hour its events
    // surface less often. Kept in the browser, one entry per vessel.
    const SEEN_KEY = 'events_seen', SEEN_MS = 60 * 60 * 1000;
    function seenList() {
        try { const v = JSON.parse(localStorage.getItem(SEEN_KEY) || '{}'); return v && typeof v === 'object' ? v : {}; } catch { return {}; }
    }
    function noteSeen(mmsi) {
        if (!mmsi) return;
        const now = Date.now(), list = seenList();
        for (const k in list) if (list[k] < now) delete list[k];
        list[mmsi] = now + SEEN_MS;
        try { localStorage.setItem(SEEN_KEY, JSON.stringify(list)); } catch { /* no storage */ }
    }
    const isSeen = (mmsi, list) => !!mmsi && (list[mmsi] || 0) > Date.now();

    function tickerEvent(e, seen) {
        return { key: `ev-${eventsEpoch}-${e.seq}`, at: (e.first || e.t || 0) * 1000,
            id: e.mmsi, lat: e.lat, lon: e.lon, fresh: true, level: e.level || 0,
            demoted: isSeen(e.mmsi, seen), ...renderEventText(e.text) };
    }

    return { pollEvents, resetEvents, noteSeen };
}
