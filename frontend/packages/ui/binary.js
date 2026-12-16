import { ANCHOR_SVG } from '@aiscatcher/core/icons.js';
// Application-specific (binary) AIS messages, for the viewer and the website: which DAC/FI payload is what, and
// its HTML. With init() the host sets the category colours and how a vessel is named and linked.

import { sanitizeString, formatTime, formatDateTime } from '@aiscatcher/core/text.js';
import { hasValidCoords } from '@aiscatcher/core/geo.js';
import { hexToRgb } from './color.js';
import { modal } from './components.js';
import { acknowledgedMessages } from '@aiscatcher/core/acknowledgements.js';

// server Item::Kind order, as packed into a ship row's badge
export const KIND_CAT = ['text', 'inland', 'data', 'aton', 'signal', 'zones', 'lock', 'safety', 'station', 'ack'];

// count (4b) | newest kind (3b) | age bucket (2b) | binary acknowledgment (1b)
export const decodeBadge = (v) => ({ count: v & 15, kind: v & 512 ? 9 : (v >> 4) & 7, age: (v >> 7) & 3 });

// Inland AIS gauge levels and bridge clearances have their own mark
const INLAND_GLYPH = { 24: 'level', 25: 'bridge', 26: 'level' };
export const inlandGlyph = (o) => o?.dac === 200 && INLAND_GLYPH[o.fi];

// Keep status/receipts available to hovers and dialogs without a vessel badge.
export const showsShipBadge = (v) => !!v && !(v & 512) && ((v >> 4) & 7) !== 3;

// fade per age bucket (fresh, past 15 min, past 30 min), the stations' steps
export const AGE_FADE = [1, 0.75, 0.5];
// the whole layer sits at the stations' opacity; the age steps are relative to it
export const LAYER_ALPHA = 0.9;
export const MAP_MARKER_RADIUS = 9;
export const MAP_MARKER_FILL_ALPHA = 0.9;
export const MAP_MARKER_BORDER_ALPHA = 0.5;

export const BINARY_CATEGORIES = ['data', 'lock', 'signal', 'inland', 'text', 'aton', 'zones', 'safety'];

// no red and no green: those mean invalid and validated on the map
// safety is the one kind that means danger, so it takes the red
export const CAT_COLORS = { data: '#0891b2', text: '#7c3aed', inland: '#0f766e', aton: '#d97706', zones: '#0857b1', lock: '#4338ca', signal: '#ea580c', safety: '#dc2626', station: '#008000', ack: '#64748b' };
// places other than ports take the "data" hue, the larger the place the darker its dot
const PLACE_SHADES = { section: '#0b6a86', anchorage: '#0b6a86', area: '#0b6a86', guardzone: '#0b6a86', sector: '#0b6a86', water: '#0b6a86',
    terminal: '#0891b2', marina: '#0891b2', mooring: '#3fb2d3', berth: '#3fb2d3' };
export const placeColor = (type) => PLACE_SHADES[type] || CAT_COLORS.data;

const host = {
    shipLabel: (mmsi) => `MMSI ${mmsi}`,
    shipLink: null,
};

// { shipLabel(mmsi) -> text, shipLink(mmsi) -> html }
export function init(h) { Object.assign(host, h); }

const shipLabel = (mmsi) => host.shipLabel(mmsi);
const shipLink = (mmsi) => (host.shipLink ? host.shipLink(mmsi) : sanitizeString(String(shipLabel(mmsi))));

// ─── the kinds ───────────────────────────────────────────────────────────────

// the decoder emits `fid` on some paths and `fi` on others
const fiOf = (m) => (m.fid != null ? m.fid : m.fi);
const has = (m, keys) => keys.some((k) => m[k] != null);

// 360 is the "not available" sentinel for every AIS direction field
const dirSuffix = (d) => (d != null && d !== 360 ? ` / ${d}&deg;` : '');
const periodSuffix = (p) => (p != null ? `, ${p}s` : '');
const pad2 = (n) => String(n).padStart(2, '0');
const text = (v) => sanitizeString(String(v));

// One row of a card; a row function returns a falsy value when its field is absent.
// While summaryOf() sets `gathered`, rows are collected there as [label, value] and not drawn.
let gathered = null;
const meteoRow = (label, value) => {
    if (gathered) { gathered.push([label, value]); return ''; }
    return `<div class="msg-row"><span>${label}</span><b>${value}</b></div>`;
};

const rowsOf = (m, table) => table.map(([label, format]) => { const v = format(m); return v ? meteoRow(typeof label === 'function' ? label(m) : label, v) : ''; }).join('');

const PRESSURE_TEND = ['steady', 'decreasing', 'increasing'];
const METEO_KEYS = ['wspeed', 'airtemp', 'pressure', 'waterlevel', 'watertemp', 'waveheight', 'swellheight', 'visibility', 'cspeed', 'water_flow', 'humidity', 'dewpoint', 'air_gap', 'salinity'];
const HYDRO_KEYS = ['watercurrent', 'currentspeed', 'currentdir', 'watertemp', 'waterlevel'];
const METEO_ROWS = [
    ['Wind', (m) => m.wspeed != null && `${m.wspeed.toFixed(1)} kn${dirSuffix(m.wdir)}`],
    ['Air', (m) => m.airtemp != null && `${m.airtemp.toFixed(1)}&deg;C`],
    ['Gust', (m) => m.wgust != null && `${m.wgust.toFixed(1)} kn${dirSuffix(m.wgustdir)}`],
    ['Dew Point', (m) => m.dewpoint != null && `${m.dewpoint.toFixed(1)}&deg;C`],
    ['Humidity', (m) => m.humidity != null && `${m.humidity}%`],
    ['Pressure', (m) => m.pressure != null && m.pressure > 799 &&
        `${m.pressure.toFixed(1)} hPa` + (m.pressuretend != null ? ` (${PRESSURE_TEND[m.pressuretend]})` : '')],
    ['Current', (m) => { const v = m.watercurrent || m.currentspeed; return v != null && `${v.toFixed(1)} kn${dirSuffix(m.currentdir || m.currentdirection)}`; }],
    ['Water Level', (m) => m.waterlevel != null && `${m.waterlevel.toFixed(2)} m`],
    ['Air Gap', (m) => m.air_gap != null && `${m.air_gap.toFixed(2)} m`],
    ['Salinity', (m) => m.salinity != null && `${m.salinity.toFixed(1)} &permil;`],
    ['Water', (m) => m.watertemp != null && `${m.watertemp.toFixed(1)}&deg;C`],
    ['Wave', (m) => m.waveheight != null && `${m.waveheight.toFixed(1)} m${dirSuffix(m.wavedir)}${periodSuffix(m.waveperiod)}`],
    ['Swell', (m) => m.swellheight != null && `${m.swellheight.toFixed(1)} m${dirSuffix(m.swelldir)}${periodSuffix(m.swellperiod)}`],
    ['Visibility', (m) => m.visibility != null && `${m.visibility.toFixed(1)} nm`],
    ['Flow', (m) => m.water_flow != null && `${m.water_flow} m&sup3;/s`],
    ['Station', (m) => { const v = m.station_id || m.station_name; return v && text(v); }],
];

const ATON_KEYS = ['asm_voltage_data', 'asm_light_status', 'asm_battery_status', 'asm_off_position_status',
    'asm_power_supply_type', 'asm_current_data', 'ana_int', 'ana_ext1', 'ana_ext2', 'racon', 'health', 'stat_ext', 'off_position'];
const RACON_STATES = ['no RACON installed', 'RACON not monitored', 'RACON operational', 'RACON error'];
const ATON_ROWS = [
    ['Station', (m) => { const v = m.name || m.station_name || (typeof m.station_id === 'string' && m.station_id); return v && text(v); }],
    ['Position', (m) => { const off = m.off_position != null ? m.off_position : m.asm_off_position_status; return off != null && (off ? 'off station' : 'on station'); }],
    ['Health', (m) => m.health != null && (m.health ? 'alarm' : 'good')],
    ['RACON', (m) => m.racon != null && (RACON_STATES[m.racon] || text(m.racon))],
    ['Light', (m) => m.asm_light_status != null && text(m.asm_light_status)],
    ['Battery', (m) => m.asm_battery_status != null && text(m.asm_battery_status)],
    ['Supply', (m) => m.asm_power_supply_type != null && text(m.asm_power_supply_type)],
    ['Voltage', (m) => m.asm_voltage_data != null && `${m.asm_voltage_data} V`],
    ['Current', (m) => m.asm_current_data != null && `${m.asm_current_data} A`],
    ['Analogue', (m) => m.ana_int != null && text(m.ana_int)],
    ['Ext 1', (m) => m.ana_ext1 != null && text(m.ana_ext1)],
    ['Ext 2', (m) => m.ana_ext2 != null && text(m.ana_ext2)],
    ['Status', (m) => m.stat_ext != null && text(m.stat_ext)],
];

// Inland AIS (DAC 200): bridge clearance (FI 25) and gauge levels (FI 24, 26)
const cm = (v) => (Math.abs(v) >= 100 ? `${(v / 100).toFixed(2)} m` : `${v} cm`);
const GAUGE_REFERENCES = ['', 'reference 1', 'reference 2', 'reference 3', 'zero point'];
const gaugeRow = (n) => [(m) => `Gauge ${m[`gauge${n}_id`]}`, (m) => m[`gauge${n}_id`] != null && m[`gauge${n}_level`] != null &&
    cm(m[`gauge${n}_level`]) + (GAUGE_REFERENCES[m[`gauge${n}_reference`]] ? ` (${GAUGE_REFERENCES[m[`gauge${n}_reference`]]})` : '')];
const CLEARANCE_ROWS = [
    ['Bridge', (m) => (m.name || m.object_id) && text(m.name || m.object_id)],
    ['Clearance', (m) => m.bridge_clearance != null && cm(m.bridge_clearance) + (m.clearance_accuracy ? ` &plusmn; ${m.clearance_accuracy} cm` : '')],
    ['Measured', (m) => m.measurement_age != null && (m.measurement_age < 120 ? `${m.measurement_age} min ago` : `${Math.round(m.measurement_age / 60)} h ago`)],
    ['River km', (m) => m.fairway_hectometre != null && (m.fairway_hectometre / 10).toFixed(1)],
    ['Code', (m) => m.name && m.object_id && text(m.object_id)],
];
const LEVEL_ROWS = [['Name', (m) => m.name && text(m.name)], ...[1, 2, 3, 4].map(gaugeRow), ['Country', (m) => m.un_country && text(m.un_country)]];

const SIGNAL_STATES = ['not available', 'emergency: all vessels stop or divert', 'vessels shall not proceed',
    'vessels may proceed, one-way traffic', 'vessels may proceed, two-way traffic', 'proceed only on specific orders'];
const SIGNAL_ROWS = [
    ['Station', (m) => m.station_name && text(m.station_name)],
    ['Signal', (m) => m.traffic_signal != null && (SIGNAL_STATES[m.traffic_signal] || `signal ${m.traffic_signal}`)],
    ['Next', (m) => m.next_signal && (SIGNAL_STATES[m.next_signal] || `signal ${m.next_signal}`)],
    ['At', (m) => m.hour < 24 && m.minute < 60 && `${pad2(m.hour)}:${pad2(m.minute)} UTC`],
];

const NOTICE_TYPES = {
    0: 'Caution: marine mammals habitat', 1: 'Caution: marine mammals, reduce speed',
    2: 'Caution: marine mammals, report sightings', 3: 'Caution: marine mammals, avoid area',
    4: 'Caution: protected habitat, reduce speed', 5: 'Caution: protected habitat, report sightings',
    6: 'Caution: protected habitat, avoid area', 7: 'Caution: derelicts', 8: 'Caution: traffic congestion',
    9: 'Caution: marine event', 10: 'Caution: divers down', 11: 'Caution: swim area', 12: 'Caution: dredge operations',
    13: 'Caution: survey operations', 14: 'Caution: underwater operation', 15: 'Caution: seaplane operations',
    16: 'Caution: nets in water', 17: 'Caution: cluster of fishing vessels', 18: 'Caution: fairway closed',
    19: 'Caution: harbour closed', 20: 'Caution: risk, see text', 21: 'Caution: underwater vehicle operation',
    23: 'Storm front (line squall)', 24: 'Hazardous sea ice', 25: 'Storm warning', 26: 'High wind',
    27: 'High waves', 28: 'Restricted visibility', 29: 'Strong currents', 30: 'Heavy icing',
    32: 'Fishing prohibited', 33: 'No anchoring', 34: 'Entry approval required', 35: 'Entry prohibited',
    36: 'Active military OPAREA', 37: 'Firing danger area', 38: 'Drifting mines',
    40: 'Anchorage open', 41: 'Anchorage closed', 42: 'Anchoring prohibited',
    56: 'Security alert level 1', 57: 'Security alert level 2', 58: 'Security alert level 3',
    64: 'Distress: vessel disabled and adrift', 65: 'Distress: sinking', 66: 'Distress: abandoning ship',
    67: 'Distress: person overboard', 68: 'Distress: ship aground',
    80: 'Instruction: contact VTS here', 81: 'Instruction: contact port administration',
    82: 'Instruction: do not proceed beyond this point', 83: 'Instruction: await instructions before proceeding',
    88: 'Information: pilot boarding position', 89: 'Information: icebreaker waiting area',
    90: 'Information: place of refuge', 91: 'Information: position of icebreakers',
    96: 'Chart feature: sunken vessel', 97: 'Chart feature: submerged object', 99: 'Chart feature: shoal area',
    120: 'Route: recommended route', 121: 'Route: alternative route', 122: 'Route: recommended route through ice',
    125: 'Other', 126: 'Cancellation'
};
const durationLabel = (d) => (d >= 60 ? `${Math.floor(d / 60)}h${d % 60 ? ` ${d % 60}m` : ''}` : `${d} min`);
const AREA_ROWS = [
    ['Notice', (m) => m.area_notice_type != null && (NOTICE_TYPES[m.area_notice_type] || `type ${m.area_notice_type}`)],
    ['From', (m) => m.month && m.day && m.hour < 24 && m.minute < 60 && `${pad2(m.month)}-${pad2(m.day)} ${pad2(m.hour)}:${pad2(m.minute)} UTC`],
    ['Duration', (m) => m.area_notice_duration != null && durationLabel(m.area_notice_duration)],
];

// type 23: what a base station asks of the vessels in its rectangle
const STATION_TYPES = { 0: 'all mobiles', 1: 'Class A', 2: 'Class B', 3: 'SAR airborne', 4: 'Class B SO', 5: 'Class B CS', 6: 'inland waterways', 10: 'base station coverage' };
const TXRX_MODES = ['both channels', 'channel A only', 'channel B only'];
const INTERVALS = ['as autonomous', '10 min', '6 min', '3 min', '1 min', '30 s', '15 s', '10 s', '5 s', 'next shorter', 'next longer'];
const GROUP_ROWS = [
    ['Applies to', (m) => m.station_type != null && (STATION_TYPES[m.station_type] || `station type ${m.station_type}`)],
    ['Ship type', (m) => m.shiptype_text && m.shiptype_text !== 'Not available' && text(m.shiptype_text)],
    ['Channels', (m) => m.txrx != null && TXRX_MODES[m.txrx]],
    ['Report every', (m) => m.interval != null && m.interval > 0 && INTERVALS[m.interval]],
    ['Quiet time', (m) => m.quiet > 0 && `${m.quiet} min`],
    ['Area', (m) => m.ne_lon != null && `${m.sw_lat.toFixed(2)}, ${m.sw_lon.toFixed(2)} &ndash; ${m.ne_lat.toFixed(2)}, ${m.ne_lon.toFixed(2)}`],
];

const LOCK_STATUS = ['operational', 'limited operation', 'out of order'];
// 20-bit packed UTC used by berthing times: month-day-hour-minute
const fmtMDHM = (v) => `${pad2((v >> 16) & 15)}-${pad2((v >> 11) & 31)}T${pad2((v >> 6) & 31)}:${pad2(v & 63)}Z`;
const LOCK_ROWS = [
    ['Fairway', (m) => m.fairway_section && text(`${m.fairway_section} ${m.fairway_hectometre || ''}`.trim())],
    ['Location', (m) => (m.un_locode || m.terminal_code) && text(`${m.un_country || ''}${m.un_locode || ''} ${m.terminal_code || ''}`.trim())],
    ['RTA', (m) => m.rta && text(m.rta)],
    ['ETA', (m) => m.dac == 200 && m.eta && text(m.eta)],
    ['Status', (m) => m.lock_status != null && LOCK_STATUS[m.lock_status]],
    ['Tugs', (m) => m.tugboats != null && m.tugboats != 7 && m.tugboats],
    ['Air draught', (m) => m.air_draught && `${m.air_draught.toFixed(2)} m`],
    ['Berth', (m) => m.berth_name && text(`${m.berth_name}${m.berth_number ? ' #' + m.berth_number : ''}`)],
    ['Arrival', (m) => m.berth_arrival_time && fmtMDHM(m.berth_arrival_time)],
    ['Departure', (m) => m.berth_departure_time && fmtMDHM(m.berth_departure_time)],
    ['Position', (m) => m.berth_lat != null && m.berth_lon != null && `${m.berth_lat.toFixed(5)}, ${m.berth_lon.toFixed(5)}`],
    ['Lock', (m) => m.lock_id && text(m.lock_id)],
    ['Vessel', (m) => m.vessel_name && text(m.vessel_name)],
    ['Last', (m) => m.last_location && `${text(m.last_location)} ${text(m.last_ata || '')}`],
    ['Next', (m) => m.first_lock && `${text(m.first_lock)} ${text(m.first_lock_eta || '')}`],
    ['Then', (m) => m.second_lock && `${text(m.second_lock)} ${text(m.second_lock_eta || '')}`],
    ['Delay at', (m) => m.delay_lock && text(m.delay_lock)],
];
const lockExtras = (m) => {
    let rows = '';
    if (typeof m.tidal === 'string')
        m.tidal.split(';').forEach((seg, i) => {
            const [la, lo, dir, spd] = seg.split(',');
            rows += meteoRow(`Current ${i + 1}`, `${spd < 0 ? '?' : spd + ' kn'}${dir >= 0 ? ' / ' + dir + '&deg;' : ''} @ ${(+la).toFixed(3)}, ${(+lo).toFixed(3)}`);
        });
    if (typeof m.lock_schedule === 'string')
        for (const entry of m.lock_schedule.split(';')) {
            const [vessel, dir, eta] = entry.split(',');
            rows += meteoRow(text(vessel || ''), `${dir === '1' ? 'up' : 'down'} ${text(eta || '')}`);
        }
    return rows;
};
const lockLabel = (m) => m.rta != null ? 'Lock RTA' : m.dac == 200 && m.eta != null ? 'Lock ETA'
    : m.berth_name != null || m.berth_arrival_time != null ? 'Berthing' : m.tidal != null ? 'Tidal Currents'
    : m.message_id == 2 ? 'Estimated Lock Times' : 'Lockage Order';

const PERSONS_ROWS = [
    ['Crew', (m) => m.crew_count != null && m.crew_count],
    ['Passengers', (m) => m.passenger_count != null && m.passenger_count],
    ['Personnel', (m) => m.shipboard_personnel_count != null && m.shipboard_personnel_count],
];

const ACK_NOTE = '<div style="font-size: 11px; opacity: 0.6;">Reception acknowledged by AIS equipment</div>';

// The first match wins. `test`, `label` and `rows` take the payload; `test` and `label` also the whole item.
const KINDS = [
    { cat: 'safety', name: 'Safety acknowledgement', test: (m, item) => item.type === 13,
      label: () => 'Safety message acknowledgement', rows: () => ACK_NOTE },
    // Message details only: this category is excluded from ship badges.
    { cat: 'ack', name: 'Acknowledgments', test: (m, item) => item.type === 7,
      label: () => 'Binary message acknowledgement', rows: () => ACK_NOTE },
    { cat: 'safety', name: 'Safety message',
      // types 12 and 14
      test: (m, item) => item.type == 12 || item.type == 14,
      label: (m, item) => (item.type == 12 ? 'Safety Message (addressed)' : 'Safety Message') + (isUrgent(item) ? '' : ' (routine)'),
      rows: (m) => `<div class="msg-text">${text(m.text || '')}</div>` },
    { cat: 'text', name: 'Text',
      // free text (DAC 1 FI 0/29/30)
      test: (m) => m.text != null,
      label: (m, item) => (item.type == 6 || fiOf(m) == 30 ? 'Text Message (addressed)' : 'Text Message'),
      rows: (m) => `<div class="msg-text">${text(m.text || '')}</div>` +
          (m.ack_required ? meteoRow('Ack', 'requested') : '') },
    { cat: 'inland', name: 'Persons on board',
      test: (m) => m.dac == 200 && fiOf(m) == 55,
      label: () => 'Persons on Board', rows: (m) => rowsOf(m, PERSONS_ROWS) },
    { cat: 'zones', name: 'Area',
      // an area notice (DAC 1 FI 22) or a base station's group assignment rectangle (type 23)
      test: (m) => m.area_notice_type != null || m.area_shapes != null || m.ne_lon != null,
      label: (m) => (m.ne_lon != null && m.area_notice_type == null ? 'Group Assignment' : 'Area Notice'),
      rows: (m) => (m.area_notice_name ? `<div style="font-size: 11px; font-weight: bold;">${text(m.area_notice_name)}</div>` : '') +
          rowsOf(m, AREA_ROWS) + rowsOf(m, GROUP_ROWS) },
    { cat: 'aton', name: 'AtoN status',
      test: (m) => has(m, ATON_KEYS),
      label: () => 'AtoN Status', rows: (m) => rowsOf(m, ATON_ROWS) },
    { cat: 'lock', name: 'Lock',
      test: (m) => ((m.dac == 316 || m.dac == 366) && fiOf(m) == 2) || (m.dac == 200 && [21, 22].includes(fiOf(m))) || (m.dac == 1 && [20, 32].includes(fiOf(m))),
      label: lockLabel, rows: (m) => rowsOf(m, LOCK_ROWS) + lockExtras(m) },
    { cat: 'data', name: 'Bridge clearance',
      test: (m) => m.bridge_clearance != null,
      label: () => 'Bridge Clearance', rows: (m) => rowsOf(m, CLEARANCE_ROWS) },
    { cat: 'data', name: 'Water level',
      test: (m) => m.dac == 200 && [24, 26].includes(fiOf(m)),
      label: () => 'Water Level', rows: (m) => rowsOf(m, LEVEL_ROWS) },
    { cat: 'signal', name: 'Traffic signal',
      test: (m) => m.traffic_signal != null,
      label: () => 'Traffic Signal', rows: (m) => rowsOf(m, SIGNAL_ROWS) },
    { cat: 'data', name: 'Meteo',
      test: (m) => (m.dac == 1 && fiOf(m) == 31) || ((m.dac == 316 || m.dac == 366) && fiOf(m) == 1) || has(m, METEO_KEYS),
      label: (m) => (has(m, HYDRO_KEYS) ? 'Meteo & Hydro' : 'Meteo'), rows: (m) => rowsOf(m, METEO_ROWS) },
];
const kindOf = (msg) => (msg.message && KINDS.find((k) => k.test(msg.message, msg))) || null;

// ─── urgency ─────────────────────────────────────────────────────────────────

// A safety message has no priority field, so its words decide or its sender: AIS-SART 970, man-overboard
// 972 or EPIRB 974.
const DISTRESS_DEVICE = /^97[024]/;
const URGENT_WORDS = /\b(MAYDAY|PAN ?PAN|SECURITE|MOB|MAN ?OVER ?BOARD|OVERBOARD|SOS|DISTRESS|EMERGENCY|ACCIDENT|COLLISION|AGROUND|GROUND(ING)?|FIRE|SINKING|CAPSIZ|DANGER|WARNING|KEEP AWAY|STAY AWAY|KEEP CLEAR|NOT UNDER COMMAND|NUC)\b/i;
const isDistressDevice = (mmsi) => DISTRESS_DEVICE.test(String(mmsi));

export function isUrgent(msg) {
    if (!msg.message || (msg.type != 12 && msg.type != 14)) return false;
    const sender = msg.sender || msg.message.mmsi;
    const words = String(msg.message.text || '');
    if (isDistressDevice(sender)) return !/\bTEST\b/i.test(words);
    return URGENT_WORDS.test(words);
}


export const KIND_LABEL = Object.fromEntries(KINDS.map((k) => [k.cat, k.name]));

export function categoryOf(msg) {
    const k = kindOf(msg);
    return k ? k.cat : 'data';
}

// one decoded record, ready for the renderers
export function decorate(msg) {
    msg.cat = categoryOf(msg);
    msg.sender = msg.sender || msg.message.mmsi;
    msg.anchor = msg.anchor || msg.message.dest_mmsi || 0;
    msg.formattedTime = formatTime(msg.timestamp);
    const mlat = msg.message.lat != null ? msg.message.lat : msg.message.area_notice_lat;
    const mlon = msg.message.lon != null ? msg.message.lon : msg.message.area_notice_lon;
    if (mlat != null && mlon != null) {
        msg.message_lat = mlat;
        msg.message_lon = mlon;
    }
    return msg;
}

// ─── rendering ───────────────────────────────────────────────────────────────

// red is for distress alone: any other safety message takes the amber
const ROUTINE_COLOR = '#ca8a04';
const toneOf = (cat, item) => (cat !== 'safety' ? '' : isUrgent(item) ? ' msg-urgent' : ' msg-routine');

export const cardOpen = (tone = '') => `<div class="meteo-tooltip${tone}">`;

const dirIcon = (m, ctx) => {
    if (!ctx || !ctx.mmsi) return '';
    if (m.anchor && m.anchor === ctx.mmsi) return '<span class="msg-dir" title="addressed to this vessel">&#8601;</span>';
    if ((m.sender || (m.message && m.message.mmsi)) === ctx.mmsi) return '<span class="msg-dir" title="sent by this vessel">&#8599;</span>';
    return '';
};

// The head of a card: the kind's glyph, the title and, as `end`, what it is on the map or a pin to its place.
const meteoHeader = (label, icon = '', cat = null, end = '', square = false, tone = '') =>
    `<div class="msg-head">${cat ? glyphImg(cat, square, tone) : ''}<span class="msg-title msg-kind">${icon}${label}</span>${end}</div>`;

const glyphImg = (cat, square, tone = '') => {
    try { return `<img class="msg-glyph" src="${glyphURL(cat, square, tone === ' msg-routine')}" alt="">`; } catch { return ''; }
};

const PIN_SVG = '<svg viewBox="0 0 24 24"><path d="M12 2C8.1 2 5 5.1 5 9c0 5.2 7 13 7 13s7-7.8 7-13c0-3.9-3.1-7-7-7zm0 9.5a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5z"/></svg>';

// where a message belongs: its own point when it carries one, else its sender's marker when that is on the map
const messagePlace = (m, ctx) => {
    if (m.message_lat != null && m.message_lon != null) return [m.message_lat, m.message_lon];
    const sender = m.sender || (m.message && m.message.mmsi);
    return sender && ctx && ctx.locate ? ctx.locate(sender) : null;
};

// only a host with a map to show it on passes `locate`
const pinHTML = (m, ctx) => {
    const at = ctx && ctx.locate ? messagePlace(m, ctx) : null;
    return at ? `<a href="#" class="msg-pin" data-lat="${at[0]}" data-lon="${at[1]}">${PIN_SVG}Show on map</a>` : '';
};

// who sent it and, for an addressed message, to whom; a vessel's own
// broadcast in its own card says nothing. Links when the host wants them, and then the pin to its place ends the line.
const routeLine = (m, ctx) => {
    const name = (mmsi) => (ctx && ctx.link ? shipLink(mmsi) : text(shipLabel(mmsi)));
    const sender = m.sender || (m.message && m.message.mmsi);
    const pin = pinHTML(m, ctx);
    let line = '';
    if (sender && m.anchor) line = `${name(sender)} &rarr; ${name(m.anchor)}`;
    // a card that names its senders under its title does not name one again
    else if (sender && !(ctx && ctx.source) && (!ctx || ctx.mmsi !== sender)) line = `From ${name(sender)}`;
    return line || pin ? `<div class="msg-foot msg-route"><span>${line}</span>${pin}</div>` : '';
};

// the foot of a card: when it came, unless its head says so, and how often since when
const footLine = (m, time) => {
    const line = [time, m.count > 1 ? `${m.count} receptions &middot; since ${formatDateTime(m.first)}` : ''].filter(Boolean).join(' &middot; ');
    return line ? `<div class="msg-foot">${line}</div>` : '';
};

// The caption of a message no kind claims; the application id can be in the payload or in the store's row.
const unknownLabel = (m, item) => {
    const dac = m.dac != null ? m.dac : item.dac, fi = fiOf(m) != null ? fiOf(m) : item.fi;
    if (dac != null && fi != null && (dac || fi)) return `DAC ${dac}, FI ${fi}`;
    return item.type == 6 ? 'Binary Message (addressed), no application data' : item.type == 8 ? 'Binary Message, no application data' : `Message type ${item.type}`;
};

// One line for a hover: the first two rows, with the label only before a number; without rows, the text.
function summaryOf(kind, m) {
    if (!kind) return '';
    gathered = [];
    let rest, rows;
    try { rest = kind.rows(m); } finally { rows = gathered; gathered = null; }
    const line = rows.length ? rows.slice(0, 2).map(([label, value]) => (/^[-+\u2212\d]/.test(value) ? `${label} ${value}` : value)).join(' &middot; ')
        : rest.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    return line.charAt(0).toUpperCase() + line.slice(1);
}

// One card, from the newest of `messages`. `ctx.mmsi` is the vessel it is about; for a map object `ctx.tag`
// says what the object is and `ctx.source` who sent it. `ctx.brief` asks for the short form of a hover.
function card(kind, messages, ctx) {
    const sorted = [...messages].sort((a, b) => b.timestamp - a.timestamp);
    const item = sorted[0], m = item.message;
    const label = kind ? kind.label(m, item) : unknownLabel(m, item);
    const cat = kind ? kind.cat : 'data', glyph = inlandGlyph(item) || cat;
    const tag = ctx && ctx.tag && ctx.tag !== label ? `<span class="msg-tag">${text(ctx.tag)}</span>` : '';
    const tone = toneOf(cat, item), what = `<span class="msg-kind">${dirIcon(item, ctx)}${label}</span>`;
    // in a hover over its vessel: the kind's mark, what it is and one line of it, and how many more stand behind;
    // a message of words leads with its words
    if (ctx && ctx.brief) {
        const line = summaryOf(kind, m), words = cat === 'safety' || cat === 'text';
        return `<div class="meteo-tooltip msg-brief${tone}">${glyphImg(glyph, true, tone)}<div class="msg-lines"><div class="msg-title${words ? ' msg-said' : ''}">${words ? line : what}</div>` +
            `<div class="msg-sub">${words ? what : line}</div></div>${ctx.more > 0 ? `<span class="msg-tag">+${ctx.more}</span>` : ''}</div>`;
    }
    // the time ends the head, unless a tag says there what the object is on the map
    return cardOpen(tone) +
        meteoHeader(label + (ctx?.acknowledged?.has(item) ? ' <span class="msg-acknowledged" role="img" aria-label="Reception acknowledged" title="Reception acknowledged by AIS equipment; does not indicate that a person read it">&#10003;</span>' : ''), dirIcon(item, ctx), glyph,
            tag || `<time class="msg-tag">${item.formattedTime}</time>`, !!(ctx && ctx.mmsi), tone) +
        (ctx && ctx.source ? `<div class="msg-source">${ctx.source}</div>` : '') +
        (kind ? kind.rows(m) : '') + footLine(item, tag ? item.formattedTime : '') + routeLine(item, ctx) + '</div>';
}

// A hover's cards, one per kind in KINDS order; only the first gets ctx.tag and ctx.source. Text only where
// asked for: a map point never carries any.
export function tooltipSections(messages, includeText = false, ctx = null) {
    if (!messages || messages.length === 0) return '';
    let content = '';
    const next = () => (content && ctx && (ctx.tag || ctx.source) ? { ...ctx, tag: null, source: null } : ctx);
    for (const kind of KINDS) {
        if (kind.cat === 'text' && !includeText) continue;
        const of = messages.filter((msg) => kindOf(msg) === kind);
        if (of.length) content += card(kind, of, next());
    }
    if (!content) content = card(null, messages, ctx);
    return content;
}

// every message as its own card, newest first; the route lines link
export function getBinaryMessageList(messages, ctx = null) {
    if (!messages || messages.length === 0) return '<p>No messages available</p>';
    const linked = { ...(ctx || {}), acknowledged: ctx?.acknowledged || acknowledgedMessages(messages), mmsi: 0, link: true };
    const sorted = [...messages].sort((a, b) => b.timestamp - a.timestamp);
    return '<div class="binary-messages-list">' + sorted.map((msg) => card(kindOf(msg), [msg], linked)).join('') + '</div>';
}

// which way a message went for the vessel a list is about
const isSentBy = (m, mmsi) => (m.sender || (m.message && m.message.mmsi)) === mmsi;

// the dialog every message list opens in, level with the ship card below the header
export function messageDialog() {
    const dlg = modal({ id: 'binary-messages', cardClass: 'modal-messages' });
    const css = getComputedStyle(document.documentElement);
    const inset = parseFloat(css.getPropertyValue('--map-inset-top')) || 10;
    const gap = parseFloat(css.getPropertyValue('--size-map-gap')) || 0;
    const map = document.getElementById('map');
    dlg.root.style.setProperty('--msg-dialog-top', `${Math.round((map ? map.getBoundingClientRect().top : 0) + inset - gap)}px`);
    return dlg;
}

// the tabs switch through one listener on the document: the viewer's content
// security policy allows no inline handlers, and no host has to wire anything
let tabsBound = false;
function bindTabs() {
    if (tabsBound || typeof document === 'undefined') return;
    tabsBound = true;
    document.addEventListener('click', (e) => {
        const t = e.target.closest ? e.target.closest('.msg-tabs .tab') : null;
        if (!t) return;
        const r = t.closest('.msg-tabs');
        r.querySelectorAll('.tab').forEach((x) => x.classList.toggle('active', x === t));
        r.querySelectorAll('.msg-pane').forEach((p) => { p.style.display = p.dataset.pane === t.dataset.tab ? '' : 'none'; });
    });
}

// A vessel's dialog: what it received on one tab, what it sent on the other,
// the side with anything in front, an empty side simply empty.
export function getBinaryMessageTabs(messages, mmsi, ctx = null) {
    bindTabs();
    ctx = { ...(ctx || {}), acknowledged: acknowledgedMessages(messages || []) };
    const sent = (messages || []).filter((m) => isSentBy(m, mmsi));
    const received = (messages || []).filter((m) => !isSentBy(m, mmsi));
    const front = !received.length && sent.length ? 'sent' : 'received';
    const tab = (id, label, n) =>
        `<div class="tab${id === front ? ' active' : ''}" data-tab="${id}">${label} <span class="msg-tab-n">${n}</span></div>`;
    const pane = (id, list) =>
        `<div class="msg-pane" data-pane="${id}"${id === front ? '' : ' style="display: none"'}>` +
        (list.length ? getBinaryMessageList(list, ctx) : '') + '</div>';
    return '<div class="msg-tabs"><div class="tabs msg-tabbar">' +
        tab('received', 'Received', received.length) + tab('sent', 'Sent', sent.length) + '</div>' +
        pane('received', received) + pane('sent', sent) + '</div>';
}

// ─── marks on the map ────────────────────────────────────────────────────────

const ANTENNA_D = 'M198-278q-60-58-89-133T80-560q0-74 29-149t89-133l35 35q-50 49-76.5 116.5T130-560q0 63 26.5 130.5T233-313l-35 35Zm92-92q-40-37-59-89.5T212-560q0-48 19-100.5t59-89.5l35 35q-29 29-46 72.5T262-560q0 35 17.5 79.5T325-405l-35 35Zm4 290 133-405q-17-12-27.5-31T389-560q0-38 26.5-64.5T480-651q38 0 64.5 26.5T571-560q0 25-10.5 44T533-485L666-80h-59l-29-90H383l-30 90h-59Zm108-150h156l-78-238-78 238Zm268-140-35-35q29-29 46-72.5t17-82.5q0-35-17.5-79.5T635-715l35-35q39 37 58.5 89.5T748-560q0 47-19.5 100T670-370Zm92 92-35-35q49-49 76-116.5T830-560q0-63-27-130.5T727-807l35-35q60 58 89 133t29 149q0 75-27.5 149.5T762-278Z';
let antenna = null;

let placeAnchor;

// a kind as a small white glyph; `s` is the half size
export function kindGlyph(ctx, cat, x, y, s) {
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.95)';
    ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
    ctx.lineWidth = Math.max(1.2, s * 0.32);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    switch (cat) {
    case 'anchorage': {
        const k = (2.7 * s) / 960;
        ctx.save();
        ctx.translate(x - 480 * k, y + 480 * k);
        ctx.scale(k, k);
        placeAnchor ||= new Path2D(ANCHOR_SVG.match(/ d="([^"]+)"/)[1]);
        ctx.fill(placeAnchor);
        ctx.restore();
        break;
    }
    case 'berth': {
        // Mooring bollard: broad head, short stem and quay edge.
        ctx.fillRect(x - s * .85, y - s * .65, s * 1.7, s * .55);
        ctx.fillRect(x - s * .3, y - s * .1, s * .6, s * .9);
        ctx.beginPath();
        ctx.moveTo(x - s, y + s * .85);
        ctx.lineTo(x + s, y + s * .85);
        ctx.stroke();
        break;
    }
    case 'terminal': {
        // Quay crane: two legs, a boom reaching over the water and its hoist.
        ctx.beginPath();
        ctx.moveTo(x - s * .55, y + s * .9);
        ctx.lineTo(x - s * .55, y - s * .55);
        ctx.moveTo(x + s * .15, y + s * .9);
        ctx.lineTo(x + s * .15, y - s * .55);
        ctx.moveTo(x - s, y - s * .55);
        ctx.lineTo(x + s, y - s * .55);
        ctx.moveTo(x + s * .7, y - s * .55);
        ctx.lineTo(x + s * .7, y + s * .2);
        ctx.stroke();
        break;
    }
    case 'waterway': {
        // three swells across the marker
        for (let i = -1; i <= 1; i++) {
            const yy = y + i * s * .6;
            ctx.beginPath();
            ctx.moveTo(x - s, yy);
            ctx.bezierCurveTo(x - s * .5, yy - s * .45, x - s * .2, yy + s * .45, x, yy);
            ctx.bezierCurveTo(x + s * .2, yy - s * .45, x + s * .5, yy + s * .45, x + s, yy);
            ctx.stroke();
        }
        break;
    }
    case 'section':
    case 'marina':
    case 'mooring':
    case 'place':
    case 'area':
    case 'guardzone': {
        ctx.beginPath();
        ctx.moveTo(x, y - s);
        ctx.lineTo(x + s, y);
        ctx.lineTo(x, y + s);
        ctx.lineTo(x - s, y);
        ctx.closePath();
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(x, y, s * .2, 0, 2 * Math.PI);
        ctx.fill();
        break;
    }
    case 'lock': {
        ctx.beginPath();
        ctx.arc(x, y - s * 0.25, s * 0.55, Math.PI, 0);
        ctx.stroke();
        ctx.fillRect(x - s * 0.8, y - s * 0.25, s * 1.6, s * 1.15);
        break;
    }
    case 'aton': {
        ctx.beginPath();
        ctx.moveTo(x, y - s);
        ctx.lineTo(x + s * 0.8, y);
        ctx.lineTo(x, y + s);
        ctx.lineTo(x - s * 0.8, y);
        ctx.closePath();
        ctx.fill();
        break;
    }
    case 'signal': {
        for (const dy of [-1, 0, 1]) {
            ctx.beginPath();
            ctx.arc(x, y + dy * s * 0.72, s * 0.3, 0, 2 * Math.PI);
            ctx.fill();
        }
        break;
    }
    case 'zones': {
        ctx.strokeRect(x - s * 0.8, y - s * 0.8, s * 1.6, s * 1.6);
        break;
    }
    case 'inland': {
        ctx.beginPath();
        ctx.arc(x, y - s * 0.5, s * 0.36, 0, 2 * Math.PI);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(x, y + s * 0.95, s * 0.85, Math.PI, 0);
        ctx.fill();
        break;
    }
    case 'text': {
        ctx.strokeRect(x - s * 0.9, y - s * 0.65, s * 1.8, s * 1.2);
        break;
    }
    case 'ack': {
        ctx.beginPath();
        ctx.moveTo(x - s * 0.9, y);
        ctx.lineTo(x - s * 0.25, y + s * 0.65);
        ctx.lineTo(x + s * 0.9, y - s * 0.75);
        ctx.stroke();
        break;
    }
    case 'station': {
        // the antenna the viewer has always used, drawn from its path
        const k = (2.7 * s) / 960;
        ctx.save();
        ctx.translate(x - 480 * k, y + 480 * k);
        ctx.scale(k, k);
        ctx.fill(antenna || (antenna = new Path2D(ANTENNA_D)));
        ctx.restore();
        break;
    }
    case 'bridge': {
        ctx.beginPath();
        ctx.moveTo(x - s * 1.05, y - s * .7);
        ctx.lineTo(x + s * 1.05, y - s * .7);
        ctx.lineTo(x + s * 1.05, y + s * .75);
        ctx.lineTo(x + s * .68, y + s * .75);
        ctx.ellipse(x, y + s * .75, s * .68, s * 1.05, 0, 0, Math.PI, true);
        ctx.lineTo(x - s * 1.05, y + s * .75);
        ctx.closePath();
        ctx.fill();
        break;
    }
    case 'level': {
        // a wedge standing on the water surface
        ctx.beginPath();
        ctx.moveTo(x - s * .62, y - s * .95);
        ctx.lineTo(x + s * .62, y - s * .95);
        ctx.lineTo(x, y - s * .05);
        ctx.closePath();
        ctx.fill();
        ctx.lineWidth = Math.max(1, s * .24);
        ctx.beginPath();
        for (const [w, dy] of [[1, .15], [.6, .58], [.22, 1]]) {
            ctx.moveTo(x - s * w, y + s * dy);
            ctx.lineTo(x + s * w, y + s * dy);
        }
        ctx.stroke();
        break;
    }
    case 'data': {
        // a thermometer: the tube with its rounded top, the bulb, the column inside
        const w = s * .55, top = y - s * .95, bulb = y + s * .5, r = s * .45;
        ctx.lineWidth = Math.max(1, s * .22);
        ctx.beginPath();
        ctx.moveTo(x - w / 2, top + w / 2);
        ctx.arc(x, top + w / 2, w / 2, Math.PI, 0);
        ctx.lineTo(x + w / 2, bulb - r * .8);
        ctx.arc(x, bulb, r, -Math.PI * .3, Math.PI * 1.3);
        ctx.closePath();
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(x, bulb, r * .55, 0, 2 * Math.PI);
        ctx.fill();
        ctx.fillRect(x - s * .1, y - s * .3, s * .2, bulb - (y - s * .3));
        break;
    }
    case 'safety': {
        // a warning triangle with its mark
        ctx.beginPath();
        ctx.moveTo(x, y - s);
        ctx.lineTo(x + s * 1.05, y + s * 0.8);
        ctx.lineTo(x - s * 1.05, y + s * 0.8);
        ctx.closePath();
        ctx.stroke();
        ctx.fillRect(x - s * 0.12, y - s * 0.35, s * 0.24, s * 0.7);
        ctx.fillRect(x - s * 0.12, y + s * 0.45, s * 0.24, s * 0.22);
        break;
    }
    default: {
        for (const dy of [-0.4, 0.4]) {
            const yy = y + dy * s;
            ctx.beginPath();
            ctx.moveTo(x - s, yy);
            ctx.quadraticCurveTo(x - s / 2, yy - s * 0.6, x, yy);
            ctx.quadraticCurveTo(x + s / 2, yy + s * 0.6, x + s, yy);
            ctx.stroke();
        }
    }
    }
}

// A mark on the map is a disc. One carried by a vessel (its badge, or at the head of its message card) is a
// rounded `square`, so that the badge is not taken for a second marker.
function disc(ctx, cat, cx, cy, R, [r, g, b], fade, ring = `rgba(255, 255, 255, ${MAP_MARKER_BORDER_ALPHA * fade})`, square = false) {
    ctx.beginPath();
    if (square) {
        const k = R * 0.35, x0 = cx - R, y0 = cy - R, x1 = cx + R, y1 = cy + R;
        ctx.moveTo(x0 + k, y0);
        ctx.arcTo(x1, y0, x1, y1, k);
        ctx.arcTo(x1, y1, x0, y1, k);
        ctx.arcTo(x0, y1, x0, y0, k);
        ctx.arcTo(x0, y0, x1, y0, k);
        ctx.closePath();
    } else ctx.arc(cx, cy, R, 0, 2 * Math.PI);
    ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${MAP_MARKER_FILL_ALPHA * fade})`;
    ctx.fill();
    ctx.strokeStyle = ring;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.globalAlpha = fade;
    kindGlyph(ctx, cat, cx, cy, R * 0.52);
    ctx.globalAlpha = 1;
}

// A nameless marker standing on its own: the disc with its glyph, centred.
// `ring` overrides the white edge where the disc sits on a light ground.
export function discCanvas(cat, rgb, fade = 1, ring, square = false) {
    const scale = window.devicePixelRatio || 1;
    const R = MAP_MARKER_RADIUS, SIZE = 2 * (R + 2);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = SIZE * scale;
    const ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);
    disc(ctx, cat, SIZE / 2, SIZE / 2, R, rgb, fade, ring, square);
    return { canvas, size: SIZE };
}

// The badge on a vessel marker: at the upper left, clear of the name on the right, and well under the marker's
// own size. The canvas is centred on the vessel; the host wraps it in an icon.
export function badgeCanvas(cat, rgb, fade = 1) {
    const scale = window.devicePixelRatio || 1;
    const R = 6, OFF = 8, SIZE = 2 * (OFF + R + 2);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = SIZE * scale;
    const ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);
    const c = SIZE / 2, cx = c - OFF, cy = c - OFF;
    const [r, g, b] = rgb;
    ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, ${MAP_MARKER_FILL_ALPHA * fade})`;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(c, c);
    ctx.lineTo(cx, cy);
    ctx.stroke();
    // a station riding the vessel keeps its disc
    disc(ctx, cat, cx, cy, R, rgb, fade, undefined, cat !== 'station');
    return { canvas, size: SIZE };
}

// ─── map objects: what both maps derive from a marker row ────────────────────

const FRESH_S = 900, STALE_S = 1800;

// the age bucket of a mark, from its timestamp and the server's clock
export const ageBucket = (t, ref) => { const age = ref - t; return age > STALE_S ? 2 : age > FRESH_S ? 1 : 0; };

const ageText = (t, ref) => { const min = Math.max(0, Math.round((ref - t) / 60)); return min < 1 ? 'just now' : `${min} min ago`; };

// notice types below 80 are cautions and warnings; -1 is no notice at all
export const isDangerArea = (o) => o.atype != null && o.atype >= 0 && o.atype < 80;
// a group assignment's rectangle: an area with no notice type
export const isGroupArea = (o) => !!o.shapes && (o.atype == null || o.atype < 0);

// What an object on the map is, in a word, and who sent its messages, each told once on its card:
// the first three senders by name or number.
export function markerAbout(o, shipLabel) {
    const cat = KIND_CAT[o.kind] || 'data', from = o.senders || [];
    return {
        tag: o.label || KIND_LABEL[cat] || cat,
        source: from.length ? from.slice(0, 3).map(([mmsi]) => text(shipLabel(mmsi))).join(', ') + (from.length > 3 ? ` and ${from.length - 3} more` : '') : '',
    };
}

// a marker's hover card before its messages are fetched: what it is, who sent it, and when
export function markerCaption(o, ref, shipLabel) {
    const cat = KIND_CAT[o.kind] || 'data', about = markerAbout(o, shipLabel);
    return cardOpen() + meteoHeader(text(about.tag), '', inlandGlyph(o) || cat) + (about.source ? `<div class="msg-source">${about.source}</div>` : '') +
        `<div class="msg-foot">${ageText(o.t, ref)} &middot; ${formatTime(o.t)}</div></div>`;
}

// ─── area geometry ───────────────────────────────────────────────────────────

const DEG = Math.PI / 180;
const offsetLonLat = (lon, lat, east, north) => [lon + east / (111320 * Math.cos(lat * DEG)), lat + north / 111320];

// one shape record - c,lon,lat,radius | r,lon,lat,east,north,orient | s,lon,lat,radius,from,to - as a lon/lat ring
function shapeRing(rec) {
    const p = rec.split(',');
    const lon = +p[1], lat = +p[2];
    if (!hasValidCoords(lat, lon)) return null;
    if (p[0] === 'c') {
        const r = +p[3];
        if (!(r > 0)) return null;
        const ring = [];
        for (let d = 0; d <= 360; d += 10) ring.push(offsetLonLat(lon, lat, r * Math.sin(d * DEG), r * Math.cos(d * DEG)));
        return ring;
    }
    if (p[0] === 'r') {
        const e = +p[3], n = +p[4], o = +p[5] * DEG;
        const ex = [Math.cos(o), -Math.sin(o)], nx = [Math.sin(o), Math.cos(o)];
        return [[0, 0], [e, 0], [e, n], [0, n], [0, 0]].map(([x, y]) => offsetLonLat(lon, lat, x * ex[0] + y * nx[0], x * ex[1] + y * nx[1]));
    }
    if (p[0] === 's') {
        const r = +p[3];
        let a = +p[4];
        const b = +p[5] > a ? +p[5] : +p[5] + 360;
        if (!(r > 0)) return null;
        const ring = [[lon, lat]];
        for (; a < b; a += 5) ring.push(offsetLonLat(lon, lat, r * Math.sin(a * DEG), r * Math.cos(a * DEG)));
        ring.push(offsetLonLat(lon, lat, r * Math.sin(b * DEG), r * Math.cos(b * DEG)));
        ring.push([lon, lat]);
        return ring;
    }
    return null;
}

// every ring a marker's shapes describe, in lon/lat
export const areaRings = (shapes) => shapes.split(';').map(shapeRing).filter(Boolean);

// ─── more marks ──────────────────────────────────────────────────────────────

// a hatched 8 px tile in a colour, for an area's fill pattern
export function hatchCanvas([r, g, b]) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 8;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = `rgba(${r}, ${g}, ${b}, 0.07)`;
    ctx.fillRect(0, 0, 8, 8);
    ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, 0.3)`;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(-2, 10); ctx.lineTo(10, -2);
    ctx.moveTo(-6, 6); ctx.lineTo(6, -6);
    ctx.moveTo(2, 14); ctx.lineTo(14, 2);
    ctx.stroke();
    return canvas;
}

// a rounded pill with a label: map text backgrounds are sharp rectangles
export function pillCanvas(label, color) {
    const scale = window.devicePixelRatio || 1;
    const font = 'bold 9px Arial';
    const meas = document.createElement('canvas').getContext('2d');
    meas.font = font;
    const w = Math.ceil(meas.measureText(label).width) + 14, h = 17;
    const canvas = document.createElement('canvas');
    canvas.width = (w + 2) * scale;
    canvas.height = (h + 2) * scale;
    const ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(1, 1, w, h, h / 2); else ctx.rect(1, 1, w, h);   // roundRect needs Safari 16.4+
    ctx.fillStyle = color;
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.6)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.font = font;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, 1 + w / 2, 1 + h / 2 + 0.5);
    return { canvas, width: w + 2, height: h + 2 };
}

// ─── glyphs in HTML ──────────────────────────────────────────────────────────

const glyphUrls = new Map();

// a kind's mark as a data URL: a subtle black edge in day mode, a white one in dark mode
function glyphURL(cat, square, routine) {
    const dark = document.documentElement.classList.contains('dark');
    const key = cat + (dark ? ':dark' : ':light') + (square ? ':square' : '') + (routine ? ':routine' : '');
    let url = glyphUrls.get(key);
    if (!url) {
        const [r, g, b] = hexToRgb(routine ? ROUTINE_COLOR : CAT_COLORS[cat] || CAT_COLORS.data);
        url = discCanvas(cat, [r, g, b], 1, dark ? undefined : 'rgba(0, 0, 0, 0.35)', square).canvas.toDataURL();
        glyphUrls.set(key, url);
    }
    return url;
}

// one disc per kind, as a link the host wires up with `attrs` (an onclick or a data-action)
export function glyphsHTML(cats, attrs = '') {
    if (!cats.length) return '';
    const title = cats.map((c) => KIND_LABEL[c] || (c === 'station' ? 'Receiving station' : c)).join(', ') + ' \u00b7 show';
    return `<a href="#" class="msg-count" title="${text(title)}" ${attrs}>` +
        cats.map((c) => `<img src="${glyphURL(c)}" alt="${text(KIND_LABEL[c] || c)}">`).join('') + '</a>';
}

// The kinds behind a vessel badge: newest first, no repeats. Acknowledgments
// and AtoN status stay in details without adding a glyph beside the ship's name.
export function kindsOf(messages) {
    const cats = [];
    for (const m of messages.filter(m => m.cat !== 'ack' && m.cat !== 'aton').sort((x, y) => y.timestamp - x.timestamp)) if (!cats.includes(m.cat)) cats.push(m.cat);
    return cats;
}
