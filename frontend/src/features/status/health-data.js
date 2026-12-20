// The server's health (api/health) for one station, or all as one, and the words for its issue codes.

const RANK = { ok: 0, degraded: 1, down: 2 };
const worse = (a, b) => (RANK[b] > RANK[a] ? b : a);

export const WORDS = {
    engine_stopped: "The receiver engine is stopped",
    input_lost: "lost its device",
    input_not_streaming: "is not streaming",
    no_messages: "No messages for 15 minutes",
    rate_low: "Fewer messages than usual for this hour",
    channel_a_low: "Little heard on channel A",
    channel_b_low: "Little heard on channel B",
    rf_noise_high: "Noise floor higher than usual",
    rf_noise_low: "Noise floor lower than usual",
    rf_clipping: "The signal clips: lower the gain",
    freq_offset: "The receiver is off frequency",
    no_data: "The GPS is silent",
    no_fix: "No fix",
    fix_2d: "2D fix only",
    jamming_suspected: "Jamming suspected",
    spoofing_suspected: "Position off: spoofing suspected",
    not_connected: "Not connected",
    not_sending: "Sends nothing",
    dropping: "Dropping messages",
    reconnecting: "Keeps reconnecting",
};

// of several stations a check is its worst, and one that passed somewhere counts over one still learning
const CHECKS = ["input", "reception", "rate", "channels", "gain", "frequency"];
const VERDICTS = ["down", "degraded", "ok", "learning", "unknown"];

let latest = null, at = 0, pending = null;

// told of every answer, whoever asked: the header then never says other than the card
const watchers = [];
export function onHealth(fn) {
    watchers.push(fn);
}

function ask(url) {
    return (
        fetch(url)
            // 503 says nothing receives: the body tells why
            .then((r) => (r.ok || r.status === 503 ? r.json() : null))
            .then((h) => {
                if (h && h.stations) {
                    latest = h;
                    at = Date.now();
                    watchers.forEach((fn) => fn(h));
                    return h;
                }
                return null;
            })
            .catch(() => null)
    );
}

// one request serves all who ask within ten seconds: the verdicts are worked out only every half minute
export function fetchHealth() {
    if (latest && Date.now() - at < 10000) return Promise.resolve(latest);
    if (!pending) pending = ask("api/health").then(() => latest).finally(() => (pending = null));
    return pending;
}

// What each output sent in each ten minutes of the last day, by the output's number: entries of
// [start, bytes, messages, dropped, reconnects, readings online, readings]. The day is asked once, after
// that only the ten minutes still running and what closed since.
const day = { of: {}, from: 0, list: 0, at: 0, pending: null };
export function fetchHealthWithDay() {
    if (latest && Date.now() - day.at < 10000) return Promise.resolve(latest);
    if (!day.pending) day.pending = askDay().finally(() => (day.pending = null));
    return day.pending;
}

function askDay() {
    return ask("api/health?history=" + day.from).then((h) => {
        if (!h || !h.outputs) return latest;
        const items = Object.entries(h.outputs.items), list = h.outputs.list_changed;
        // another list of outputs, or the program began again: what is held by number may be another output's
        if (list !== day.list) {
            const again = day.from > 0;
            Object.assign(day, { of: {}, from: 0, list });
            if (again) return askDay();
        }
        for (const [id, o] of items) {
            const got = o.history || [];
            if (!got.length) continue;
            const last = got[got.length - 1][0];
            day.of[id] = (day.of[id] || []).filter((e) => e[0] < got[0][0] && e[0] > last - 86400).concat(got);
            day.from = Math.max(day.from, last);
        }
        day.slot = h.outputs.history_s;
        day.at = Date.now();
        return h;
    });
}

export function words(issue, receivers) {
    const r = issue.receiver !== undefined && receivers ? receivers.find((x) => x.id === issue.receiver && x.station === issue.station) : null;
    const text = WORDS[issue.code] || issue.code;
    return issue.receiver !== undefined ? `${(r && r.label) || "Receiver " + issue.receiver} ${text.charAt(0).toLowerCase() + text.slice(1)}` : text;
}

// For the header's two dots: the brief view of the station on view, or a full answer that is still fresh.
export function fetchStatus(focus) {
    if (latest && Date.now() - at < 30000) return Promise.resolve(view(latest, focus));
    const of = (h, type) => ({ status: h[type], issues: h.issues.filter((i) => i.type === type), receivers: [] });
    return fetch("api/health?view=brief" + (focus >= 0 ? "&station=" + focus : ""))
        .then((r) => (r.ok || r.status === 503 ? r.json() : null))
        .then((h) => h && { ais: of(h, "ais"), gps: h.gps ? of(h, "gps") : null })
        .catch(() => null);
}

// ais null: not judged; gps, outputs null: there are none. The outputs are the installation's, not a station's.
export function view(h, focus) {
    if (!h || !h.stations) return { ais: null, gps: null, outputs: null };
    const outputs = h.outputs
        ? { ...h.outputs, list: Object.entries(h.outputs.items).map(([id, o]) => ({ ...o, id, day: day.of[id] || [] })), day: { slot: day.slot, end: day.from }, issues: (h.issues || []).filter((i) => i.type === "output") }
        : null;
    const ids = focus >= 0 ? (h.stations[focus] ? [String(focus)] : []) : Object.keys(h.stations);
    const issues = (h.issues || []).filter((i) => (i.station === undefined ? focus < 0 : ids.includes(i.station)));
    const stations = ids.map((id) => h.stations[id]);
    let ais = null, gps = null;
    if (stations.length || focus < 0) {
        const ages = stations.map((s) => s.ais.last_msg_age_s).filter((v) => v !== null);
        // of several stations the noise floor furthest from its usual, the most clipping, the largest offset
        const rfs = stations.map((s) => s.ais.rf).filter(Boolean), off = (r) => Math.abs(r.noise_delta_db || 0);
        const clips = rfs.map((r) => r.clip_pct).filter((v) => v !== undefined);
        const ppms = rfs.filter((r) => r.freq_offset_ppm !== undefined).sort((x, y) => Math.abs(y.freq_offset_ppm) - Math.abs(x.freq_offset_ppm));
        ais = {
            several: stations.length > 1,
            status: focus < 0 ? h.ais : stations.reduce((w, s) => worse(w, s.ais.status), "ok"),
            last: ages.length ? Math.min(...ages) : null,
            msgs: stations.reduce((n, s) => n + s.ais.msgs_1m, 0),
            a: stations.reduce((n, s) => n + s.ais.ch_a_1m, 0),
            b: stations.reduce((n, s) => n + s.ais.ch_b_1m, 0),
            checks: Object.fromEntries(CHECKS.map((c) => [c, VERDICTS.find((v) => stations.some((s) => s.ais.checks[c] === v)) || "unknown"])),
            rf: rfs.length ? { ...rfs.filter((r) => r.noise !== undefined).sort((x, y) => off(y) - off(x))[0], clip_pct: clips.length ? Math.max(...clips) : undefined, freq_offset_ppm: ppms[0]?.freq_offset_ppm, freq_offset_margin_ppm: ppms[0]?.freq_offset_margin_ppm } : null,
            // of several stations each receiver is told with the station it feeds
            receivers: ids.flatMap((id) => Object.entries(h.stations[id].ais.receivers).map(([r, v]) => ({ ...v, id: r, station: id, of: ids.length > 1 ? h.stations[id].name || "Station " + id : "" }))),
            issues: issues.filter((i) => i.type === "ais"),
        };
    }
    // of several stations with a GPS, the one that needs a look
    const id = ids.filter((x) => h.stations[x].gps).sort((x, y) => RANK[h.stations[y].gps.status] - RANK[h.stations[x].gps.status])[0];
    if (id !== undefined) gps = { ...h.stations[id].gps, station: id, issues: issues.filter((i) => i.type === "gps" && i.station === id) };
    return { ais, gps, outputs };
}

export const aisTitle = (ais) => (ais.status === "ok" ? "AIS reception active" : ais.status === "down" ? "AIS not receiving" : "AIS reception needs a look");
export const outputsTitle = (out) => (out.status === "ok" ? "Outputs operating normally" : out.status === "down" ? "Feeds not connected" : "Outputs need a look");
export const gpsTitle = (gps) => {
    if (gps.status === "ok") return "GPS operating normally";
    const first = gps.issues.slice().sort((x, y) => RANK[y.level] - RANK[x.level])[0];
    return first ? WORDS[first.code] || first.code : "GPS needs a look";
};
