// The viewer's settings as a store; core/state.js holds the live object and the
// panel is features/settings/settings.js.

import { settings } from './core/state.js';
import { config } from './core/config.js';
import { ShippingClass } from '@aiscatcher/core/constants.js';
import { setTimeZone } from '@aiscatcher/core/time-zone.js';
import * as settingsStorage from '@aiscatcher/ui/settings.js';
import { debounce } from '@aiscatcher/ui/components.js';
import * as markersLib from '@aiscatcher/map/markers.js';
import { showNotification } from './dialog.js';

export const urlParams = new URLSearchParams(window.location.search);

// times are written in the zone the setting names
setTimeZone(() => settings.time_zone);

// ─── defaults and migrations ─────────────────────────────────────────────────

// a track takes the colour of its class's marker until the user picks another
export function defaultTrackColors() {
    return { ...markersLib.TRACK_COLORS };
}

// the track colours before the markers were tinted: a saved colour still equal
// to one of these was never chosen, and follows the marker to its new colour
const TRACK_COLORS_BEFORE_TINT = {
    [ShippingClass.CARGO]: '#00ff7f',
    [ShippingClass.B]: '#ff00ff',
    [ShippingClass.PASSENGER]: '#0000ff',
    [ShippingClass.SPECIAL]: '#a52a2a',
    [ShippingClass.TANKER]: '#ff0000',
    [ShippingClass.HIGHSPEED]: '#ffff00',
    [ShippingClass.OTHER]: '#12a5ed',
    [ShippingClass.UNKNOWN]: '#12a5ed',
    [ShippingClass.FISHING]: '#ff1493',
    [ShippingClass.ATON]: '#0000f1',
    [ShippingClass.STATION]: '#0000f1',
    [ShippingClass.SARTEPIRB]: '#ff0000',
    [ShippingClass.PLANE]: '#ff0040',
    [ShippingClass.HELICOPTER]: '#d01616'
};

const DEFAULT_SETTINGS = {
        fading: false,
        kiosk: false,
        welcome: true,
        coordinate_format: "decimal",
        time_zone: "local",
        icon_scale: 1,
        plane_palette: "classic",
        track_weight: 1,
        track_opacity: 1,
        track_history: 30,
        track_trash_threshold: 30,
        track_color_mode: "class",
        track_speed_palette: "turbo",
        track_speed_max: 20,
        show_range: false,
        distance_circles: true,
        distance_circle_color: '#1c71d8',
        map_day: "OpenStreetMap",
        map_overlay: [],
        map_night: "OpenStreetMap",
        zoom: 3,
        lat: 0,
        lon: 0,
        table_shiptype_use_icon: true,
        tableside_column: "shipname",
        tableside_order: "ascending",
        range_timeframe: '24h',
        range_color: "#FFA500",
        range_color_short: "#FFDAB9",
        range_color_dark: "#FFA500",
        range_color_dark_short: "#FFDAB9",
        fix_center: false,
        center_point: "station",
        tooltipLabelColor: "#ffffff",
        tooltipLabelColorDark: "#ffffff",
        tooltipLabelShadowColor: "#000000",
        tooltipLabelShadowColorDark: "#000000",
        tooltipLabelFontSize: 9,
        shiphover_color: "#FFA500",
        shipselection_color: "#2563eb",
        shipoutline_border: "#A9A9A9",
        shipoutline_inner: "#808080",
        shipoutline_opacity: 0.9,
        circle_scale: 6.0,
        targetcard_pinned: false,
        targetcard_pinned_x: null,
        targetcard_pinned_y: null,
        dark_mode: false, // follows theme
        theme: "",
        day_start: 9,
        day_end: 18,
        show_station: true,
        show_ports: true,
        show_places: true,
        ticker: true,
        ticker_bottom: true,
        metric: "DEFAULT",
        setcoord: true,
        tab: "map",
        dashboard: "overview",
        show_labels: "dynamic",
        labels_declutter: true,
        labels_prioritize_active: true,
        labels_active_only: false,
        label_class_background: true,
        map_opacity: 0.5,
        layer_opacity: { Aircraft: 1 },
        basemap_opacity: {
            "AIS-catcher Light": 1, "AIS-catcher Light (no labels)": 1, "AIS-catcher Dark": 1,
            "OpenFreeMap Positron": 1, "OpenFreeMap Positron (no labels)": 1,
            "OpenFreeMap Bright": 1, "OpenFreeMap Liberty": 1,
            "OpenFreeMap Dark": 1, "OpenFreeMap Dark (no labels)": 1,
            "OpenStreetMap": 0.6, "Satellite": 0.6,
        },
        show_track_on_hover: false,
        show_track_on_select: false,
        show_all_tracks: false,
        show_predictor: false,
        old_position_basis: "position",
        old_position_minutes: 0, // follows the server's history
        predictor_minutes: 6,
        targetcard_top_left: true,
        shipcard_active_tab: "summary",
        map_toolbar: "compact",
        menu_labels: "icons",
        show_signal_graphs: true,
        show_ppm_graphs: true,
        plot_absolute_time: true,
        kiosk_rotation_speed: 5,
        kiosk_pan_map: true,
        shiptable_sort: null,
        shiptable_columns: ["shipname", "mmsi", "imo", "callsign", "shipclass", "lat", "lon", "last_signal", "level", "distance", "bearing", "speed", "repeat", "ppm", "status"],
        realtime_background_streaming: false,
        realtime_filters: [],
        ship_filter: {},
        binary_messages: "badge",
        binary_color_class: true,
        binary_id_labels: true,
        binary_group_areas: false,
        binary_exclude: ["aton"]
};

const SETTINGS_VERSION = 2;

// what the control panel keeps for the map inside it goes over the browser's own at every load
function panelSettings(found) {
    const saved = { ...config.ui_settings };
    if ((saved.settings_version || 1) < SETTINGS_VERSION) return {};
    // a browser in use keeps its own view
    if (found) ['lat', 'lon', 'zoom'].forEach((k) => delete saved[k]);
    const kind = (v) => (Array.isArray(v) ? 'array' : typeof v);
    return Object.fromEntries(Object.entries(saved).filter(([k, v]) => (DEFAULT_SETTINGS[k] ?? null) === null || kind(v) === kind(DEFAULT_SETTINGS[k])));
}

const settingsStore = settingsStorage.create({
    key: config.context,
    defaults: DEFAULT_SETTINGS,
    target: settings,
    version: SETTINGS_VERSION,
    migrate: (values, found) => {
        Object.assign(settings, panelSettings(found));
        updateForLegacySettings(values, found);
    },
});

export function restoreDefaultSettings() {
    settingsStore.applyDefaults();
    settings.track_class_colors = defaultTrackColors();
}

function updateForLegacySettings(values, found) {
    settings.basemap_opacity = { ...DEFAULT_SETTINGS.basemap_opacity, ...(settings.basemap_opacity || {}) };
    if (!markersLib.PLANE_PALETTES[settings.plane_palette]) settings.plane_palette = DEFAULT_SETTINGS.plane_palette;

    if (!settings.tinted_markers) {
        settings.tinted_markers = true;
        const now = defaultTrackColors(), saved = settings.track_class_colors || {};
        for (const cls of Object.keys(now)) {
            if (!saved[cls] || String(saved[cls]).toLowerCase() === TRACK_COLORS_BEFORE_TINT[cls]) saved[cls] = now[cls];
        }
        settings.track_class_colors = saved;
    }

    // the white ring around a vessel with a message was the default: it is a choice now, and off
    // until it is made. Once, for settings saved before that.
    if (!settings.badge_ring_asked) {
        settings.badge_ring_asked = true;
        if (settings.binary_messages === "highlight") settings.binary_messages = "badge";
    }

    // the Hide switch is gone: off showed every vessel the server sends
    if (settings.hide_old_positions === false) Object.assign(settings, { old_position_basis: "signal", old_position_minutes: 0 });
    delete settings.hide_old_positions;

    if (!settings.theme) settings.theme = settings.dark_mode ? "dark" : found ? "light" : "system";

    if (!("showPlanesAtFirst" in settings)) {
        settings.showPlanesAtFirst = true;
        settings.map_overlay.push("Aircraft");
    }
}

export function loadSettings() {
    settingsStore.load(urlParams.has("reset"));
    if (settingsStore.upgraded()) showNotification("Settings were reset for this version of the viewer");
}

function convertStringSettingsToActual() {
    for (const key of Object.keys(DEFAULT_SETTINGS)) {
        const v = settings[key];
        if (typeof v !== 'string') continue;
        const want = typeof DEFAULT_SETTINGS[key];
        if (want === 'boolean')
            settings[key] = v === "true";
        else if (want === 'number')
            settings[key] = v !== '' && !isNaN(v) ? Number(v) : DEFAULT_SETTINGS[key];
    }
}

export function loadSettingsFromURL() {
    for (const [key, value] of urlParams.entries()) {
        if (Object.hasOwn(settings, key)) {
            if (key === 'map_overlay') {
                if (!Array.isArray(settings[key])) settings[key] = [];
                settings[key].push(value);
            } else if (typeof DEFAULT_SETTINGS[key] !== 'object' || DEFAULT_SETTINGS[key] === null) {
                settings[key] = value;
            }
        }
    }

    // an overlay is in the list once, also when the address names one that is saved already
    if (Array.isArray(settings.map_overlay)) settings.map_overlay = [...new Set(settings.map_overlay)];

    convertStringSettingsToActual();
    if (urlParams.has("dark_mode") && !urlParams.has("theme")) settings.theme = settings.dark_mode ? "dark" : "light";
}

// ─── writing ─────────────────────────────────────────────────────────────────

const before = [], after = [], saved = [];

// fn brings what is kept outside the settings into them, before every write
export function beforeWrite(fn) {
    before.push(fn);
}

export function afterWrite(fn) {
    after.push(fn);
}

// fn follows a save of the settings; not a resting map writing its view
export function onSaved(fn) {
    saved.push(fn);
}

function write() {
    for (const fn of before) fn();
    settingsStore.save();
    for (const fn of after) fn();
}

export function saveSettings() {
    write();
    for (const fn of saved) fn();
}

// the map moved: its view is kept once it rests
export const saveMapView = debounce(write, 250);

const PER_BROWSER = ['tab', 'focusStation', 'welcome', 'kiosk', 'targetcard_pinned', 'targetcard_pinned_x', 'targetcard_pinned_y'];

async function keepInPanel(kept) {
    try {
        const r = await fetch('../api/ui-settings', { method: 'POST', body: JSON.stringify(kept) });
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.status);
        config.ui_settings = kept;
        return true;
    } catch (e) {
        showNotification("Control panel: " + e.message, "error");
        return false;
    }
}

export async function saveToPanel() {
    saveSettings();
    if (await keepInPanel(Object.fromEntries(Object.entries(settings).filter(([k]) => !PER_BROWSER.includes(k)))))
        showNotification("Settings saved in the control panel", "success");
}

export const clearPanel = () => keepInPanel({});

// ─── what a change means ─────────────────────────────────────────────────────

/* What a change means beyond its value and the panel's redraw; each owner registers its own with effects(). */
const SETTING_EFFECTS = {};

export function effects(table) {
    Object.assign(SETTING_EFFECTS, table);
}

export function runEffect(key, value) {
    SETTING_EFFECTS[key]?.(value);
}

export function runAllEffects() {
    const done = new Set();
    for (const [key, fn] of Object.entries(SETTING_EFFECTS)) {
        if (done.has(fn)) continue;
        done.add(fn);
        fn(settings[key]);
    }
}
