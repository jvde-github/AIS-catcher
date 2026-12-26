// A station's activity as a strip of coloured slots. `timeline`: { 'YYYY-MM-DD': [state, ...] }, a UTC day's
// slots spread evenly over its 24 hours (the hub reports twelve, the viewer twenty-four). The days drawn are
// those of the chosen zone (time-zone.js): a slot goes to the day it starts on there, so away from UTC a day
// begins at the first slot after its midnight.
import { wall, wallDay, zoneName } from '@aiscatcher/core/time-zone.js';

const DAY = 86400000;
const STATES = {
    active: ['', 'Receiving'],
    connected: ['quiet', 'Connected'],
    not_active: ['offline', 'Not active'],
    no_data: ['no-data', 'No data'],
    system_error: ['system-error', 'System error'],
};

// `only` limits the legend to the states a host reports
function legendHTML(only) {
    const keys = only || Object.keys(STATES);
    return '<div class="activity-legend">' + keys.filter(k => STATES[k]).map(k => STATES[k]).map(([style, name]) =>
        '<span><i class="' + style + '" aria-hidden="true"></i>' + name + '</span>').join('') + '</div>';
}

// the slots of the UTC days from `first` to `last` (ms at their midnight), each with the moment it starts
function slotsBetween(timeline, first, last) {
    const all = [];
    for (let midnight = first; midnight <= last; midnight += DAY) {
        const reported = timeline?.[new Date(midnight).toISOString().slice(0, 10)];
        const slots = Array.isArray(reported) && reported.length ? reported : Array(12).fill('no_data');
        slots.forEach((value, i) => all.push({ start: midnight + i * DAY / slots.length, value }));
    }
    return all;
}

function slotHTML({ start, value }, nativeTooltips) {
    const [style, name] = Object.hasOwn(STATES, value) ? STATES[value] : STATES.no_data;
    const at = wall(new Date(start)).toISOString();
    const description = at.slice(0, 10) + ' ' + at.slice(11, 16) + ' ' + zoneName(new Date(start)) + ' · ' + name;
    return '<i class="' + style + '" aria-label="' + description + '"' + (nativeTooltips ? ' title="' + description + '"' : '') + '></i>';
}

function renderLastDay(container, timeline, nativeTooltips, now, midnight, only) {
    const shown = slotsBetween(timeline, midnight - DAY, midnight).filter(s => s.start <= now && s.start > now - DAY);
    const hours = shown.map(s => slotHTML(s, nativeTooltips)).join('');
    container.innerHTML = '<div class="station-activity one-day"><div class="activity-day"><div class="activity-slots">' + hours
        + '</div><div class="activity-ends"><span>24 h ago</span><span>now</span></div></div></div>' + legendHTML(only);
}

/* o: { nativeTooltips: a title on each slot; fillWeek: seven days ending today, reported or not;
   lastDay: one strip of the last 24 hours; now: ms; states: the states the legend names } */
export function renderStationActivity(container, timeline, { nativeTooltips = true, fillWeek = false, lastDay = false, now = Date.now(), states } = {}) {
    const today = new Date(now).toISOString().slice(0, 10);
    const midnight = Date.parse(today + 'T00:00:00Z');
    if (lastDay) return renderLastDay(container, timeline, nativeTooltips, now, midnight, states);
    const reported = Object.keys(timeline || {}).filter(date => /^\d{4}-\d{2}-\d{2}$/.test(date)).sort().slice(-7);
    if (!fillWeek && !reported.length) {
        container.innerHTML = '<p class="activity-empty">No activity recorded.</p>';
        return;
    }
    const [first, last] = fillWeek ? [midnight - 6 * DAY, midnight] : [reported[0], reported.at(-1)].map(date => Date.parse(date + 'T00:00:00Z'));
    // a day of the zone can take slots of the UTC day before it and of the one after
    const all = slotsBetween(timeline, first - DAY, last + DAY);
    const dayOf = s => wallDay(new Date(s.start));
    const wallNow = wall(new Date(now)).getTime();
    const dates = fillWeek
        ? Array.from({ length: 7 }, (_, i) => new Date(wallNow - (6 - i) * DAY).toISOString().slice(0, 10))
        : [...new Set(all.filter(s => s.start >= first && s.start < last + DAY).map(dayOf))].slice(-7);
    const days = dates.map(date => {
        const label = new Date(date + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
        const hours = all.filter(s => dayOf(s) === date).map(s => slotHTML(s, nativeTooltips)).join('');
        return '<div class="activity-day"><span>' + label + '</span><div class="activity-slots">' + hours + '</div></div>';
    }).join('');
    container.innerHTML = '<div class="station-activity">' + days + '</div>' + legendHTML(states);
}
