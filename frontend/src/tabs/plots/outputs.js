// The installation's outputs, not a station's: its feeds and services. The server judges them (api/health).

import { head, figure, tone, cell, wrong } from './head.js';
import { tooltip } from './tip.js';
import { WORDS, outputsTitle } from '../../features/status/health-data.js';
import { compactCount, formatBytes, sanitizeString } from '@aiscatcher/core/text.js';
import { timeZone } from '@aiscatcher/core/time-zone.js';

const TITLE = { connected: "Connected", sending: "Sending", dropped: "Dropped messages", reconnects: "Reconnects", feed: "Community feed", services: "Services" };
const HINT = {
    connected: "Every output that dials out, as TCP, MQTT or a database, holds its connection. UDP, HTTP and a listener hold none.",
    sending: "Something went out in the last 15 minutes while messages came in.",
    dropped: "Messages an output could not pass on. A drop now and then is no trouble; drops minute after minute count.",
    reconnects: "A connection that is made again minute after minute counts.",
    feed: "The feed to the community hub, when the station shares.",
    services: "Every server that is set up, as this viewer and the API, listens on its port.",
};
// what a server offers, in the words of the pages
const OFFERS = { ui: "viewer", api_v0: "", api: "API", mcp: "MCP", system: "system", geojson: "GeoJSON", kml: "KML", metrics: "metrics" };
const GUIDE = "https://docs.aiscatcher.org/configuration/output/overview/";
const STATE_WORD = { connected: "Connected", disconnected: "Connecting", listening: "Listening", sending: "Sending", idle: "Idle" };

// The last day of an output in bars of ten minutes, as tall as what it sent; a bar is marked where it was not
// online at every reading or dropped messages. Ten minutes the program did not run leave a gap.
const SLOTS = 144, TALL = 26;
const share = (p) => (p >= 1 ? "100%" : (Math.floor(p * 1000) / 10).toFixed(1) + "%");
const hour = (t) => new Date(t * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", timeZone: timeZone() });
function day(o, when) {
    if (!o.day.length || !when.slot) return "";
    const first = when.end - (SLOTS - 1) * when.slot, shown = o.day.filter((e) => e[0] >= first);
    if (!shown.length) return "";
    const most = Math.max(1, ...shown.map((e) => e[1])), read = shown.reduce((n, e) => n + e[6], 0);
    const bars = shown.map((e) => {
        const x = (e[0] - first) / when.slot, h = e[1] ? 2 + ((TALL - 2) * e[1]) / most : 1.5, cls = !e[5] && e[6] ? "off" : e[5] < e[6] || e[3] ? "part" : "";
        return (cls ? `<rect class="${cls} back" x="${x}" width="1" height="${TALL}"/>` : "") + `<rect class="${cls}" x="${x + 0.1}" y="${(TALL - h).toFixed(1)}" width="0.8" height="${h.toFixed(1)}"/>`;
    });
    const since = shown[0][0] - first < 6 * when.slot ? "Last 24 h" : "Since " + hour(shown[0][0]);
    return `<div class="hc-day"><div class="hc-day-top"><span>${since}</span><span>Uptime <b>${share(read ? shown.reduce((n, e) => n + e[5], 0) / read : 1)}</b></span>
        <span>Data <b>${formatBytes(shown.reduce((n, e) => n + e[1], 0))}</b></span></div>
        <svg class="hc-spark" data-id="${o.id}" viewBox="0 0 ${SLOTS} ${TALL}" preserveAspectRatio="none" role="img" aria-label="Data sent in each ten minutes">${bars.join("")}</svg></div>`;
}

// what the ten minutes under the pointer were
function told(host, out, el, x) {
    const svg = el && el.closest && el.closest(".hc-spark"), o = svg && out.list.find((v) => v.id === svg.dataset.id);
    if (!o) return null;
    const box = svg.getBoundingClientRect(), hostBox = host.getBoundingClientRect();
    const first = out.day.end - (SLOTS - 1) * out.day.slot, i = Math.min(SLOTS - 1, Math.max(0, Math.floor(((x + hostBox.left - box.left) / box.width) * SLOTS)));
    const at = first + i * out.day.slot, e = o.day.find((v) => v[0] === at);
    const left = box.left - hostBox.left + (i * box.width) / SLOTS, top = box.bottom - hostBox.top + 4;
    const title = `${hour(at)} to ${at === out.day.end ? "now" : hour(at + out.day.slot)}`;
    if (!e) return { title, rows: [["Not running"]], left, right: left + box.width / SLOTS, top };
    const rows = [["Data", formatBytes(e[1])]];
    if (o.messages !== undefined) rows.push(["Messages", e[2].toLocaleString()]);
    rows.push(["Online", share(e[6] ? e[5] / e[6] : 1)]);
    if (e[3]) rows.push(["Dropped", e[3].toLocaleString()]);
    if (e[4]) rows.push(["Reconnects", String(e[4])]);
    return { title, rows, left, right: left + box.width / SLOTS, top };
}

// several feeds as one: their entries added up for each ten minutes, by its start
function together(feeds) {
    const at = new Map();
    for (const o of feeds)
        for (const e of o.day) {
            const sum = at.get(e[0]);
            if (sum) for (let i = 1; i < e.length; i++) sum[i] += e[i];
            else at.set(e[0], e.slice());
        }
    return at;
}

// The feeds' last day for the plots: what was sent in every ten minutes, one on top of the other, and the share
// of the readings that found a feed online. A line for each feed up to six; more feeds are drawn by their type.
// x counts the ten minutes back from those under way; ten minutes the program did not run have no value.
const COLORS = ["--color-chart-1", "--color-chart-4", "--color-chart-2", "--color-chart-5", "--color-chart-6", "--color-chart-3"];
export function plots(out) {
    const feeds = out.list.filter((o) => o.kind !== "service" && o.day.length), { slot, end } = out.day;
    if (!feeds.length) return null;
    const ran = together(feeds), times = [];
    for (let t = Math.max(end - (SLOTS - 1) * slot, Math.min(...ran.keys())); t <= end; t += slot) times.push(t);
    let lines = feeds.map((o) => [o.label || o.type, together([o])]);
    if (feeds.length > COLORS.length) {
        const types = new Map();
        for (const o of feeds) types.set(o.type, [...(types.get(o.type) || []), o]);
        lines = [...types].map(([type, of]) => [`${type} (${of.length})`, together(of)]);
    }
    const series = (value, more) =>
        lines.map(([label, at], i) => ({ label, color: COLORS[i % COLORS.length], width: 2, ...more, points: times.map((t) => ({ x: (t - end) / slot, y: ran.has(t) ? value(at.get(t)) : NaN })) }));
    return {
        ring: { now: end, interval: slot },
        data: series((e) => (e ? e[1] : 0), { fill: "stack", width: 1 }),
        online: series((e) => (e && e[6] ? (100 * e[5]) / e[6] : NaN)),
    };
}

let shown = null;
export function render(host, out) {
    host.hidden = !out;
    if (!out) return;
    shown = out;
    if (!host.dataset.tip) {
        host.dataset.tip = "1";
        tooltip(host, (x, y, el) => told(host, shown, el, x));
    }
    const c = out.checks;
    const feeds = out.list.filter((o) => o.kind !== "service"), services = out.list.filter((o) => o.kind === "service"), n = feeds.length;
    const dials = feeds.filter((o) => o.kind === "connection"), up = dials.filter((o) => o.state === "connected").length;
    const shut = services.filter((o) => o.state === "closed"), clients = services.reduce((sum, o) => sum + o.clients, 0);
    const total = (key) => out.list.reduce((sum, o) => sum + o[key], 0);
    const name = (o) => sanitizeString(o.label || o.type);
    // the output an issue is of, for the check that names it
    const of = (code) => {
        const issue = out.issues.find((i) => i.code === code), o = issue && out.list.find((x) => x.id === issue.output);
        return o ? name(o) : "An output";
    };
    const bad = (state) => (wrong(state) ? "warn" : "");
    const many = (k, one) => `${k} ${one}${k === 1 ? "" : "s"}`;
    const figures = [
        // how many there are, and of those that hold a connection how many have it: never a fraction that reads as feeds failing
        figure("Feeds", n, !n ? "None configured" : dials.length ? `${up} of ${many(dials.length, "connection")} up` : "None holds a connection", bad(c.connected)),
        figure("Services", services.length, shut.length ? `${shut.length} not listening` : `${many(clients, "client")} now`, bad(c.services)),
        figure("Data", formatBytes(total("bytes_out")), "Sent since the start"),
        figure("Dropped", total("dropped").toLocaleString(), "Messages, since the start", bad(c.dropped)),
    ];
    // the viewer is a service itself, so the view is never empty: without a feed it says so here, with the way to add one
    const aside = n ? "" : `<p class="hc-hint">No feeds are configured: nothing is sent on to other programs. <a href="${GUIDE}" target="_blank" rel="noopener">Read the setup guide</a></p>`;
    const note = {
        connected: c.connected === "unknown" ? "No feed dials out" : `${up} of ${dials.length} up`,
        sending: c.sending === "ok" ? "Data going out" : c.sending === "unknown" ? "Nothing sent yet" : `${of("not_sending")}: nothing for 15 minutes`,
        dropped: c.dropped === "ok" ? "None lately" : c.dropped === "unknown" ? "Not available" : `${of("dropping")} keeps dropping`,
        reconnects: c.reconnects === "ok" ? "Stable" : c.reconnects === "unknown" ? "No feed dials out" : `${of("reconnecting")} keeps reconnecting`,
        feed: c.feed === "ok" ? "Connected" : c.feed === "unknown" ? "Not sharing" : c.feed === "down" ? "Not connected" : "Needs a look",
        services: c.services === "ok" ? `${services.length} listening` : c.services === "unknown" ? "Not available" : `${shut.length ? name(shut[0]) : "A port"} could not be opened`,
    };
    const checks = Object.keys(TITLE).map((k) => ({ state: c[k], title: TITLE[k], note: note[k], hint: HINT[k] }));

    const count = (label, value) => (value === undefined ? "" : cell(label, value.toLocaleString()));
    const sent = (n) => (n === undefined ? "" : `<div title="${n.toLocaleString()} messages"><span>Messages</span><strong>${compactCount(n)}</strong></div>`);
    const cells = (o) => count("Clients now", o.clients) + sent(o.messages) + cell("Data", formatBytes(o.bytes_out)) + count("Dropped", o.dropped) + count("Reconnects", o.reconnects);
    const card = (o, sub, state) => `<article class="hc-rx" style="--tone:${tone(o.status)}">
        <div class="hc-rx-top"><i class="hc-rx-dot"></i><strong>${name(o)}</strong>${sub ? `<small>${sub}</small>` : ""}<span>${state}</span></div>
        <div class="hc-rx-figs">${cells(o)}</div>${day(o, out.day)}</article>`;
    const feed = (o) => {
        const issue = out.issues.find((i) => i.output === o.id);
        return card(o, o.label && !o.label.startsWith(o.type) ? sanitizeString(o.type) : "", issue ? WORDS[issue.code] || issue.code : STATE_WORD[o.state] || o.state);
    };
    const service = (o) => card(o, o.offers.map((x) => (x in OFFERS ? OFFERS[x] : sanitizeString(x))).filter(Boolean).join(", "), o.state === "closed" ? "Not listening" : "Listening");
    const group = (title, cards) => (cards.length ? `<div class="hc-group">${title}</div><div class="hc-receivers">${cards.join("")}</div>` : "");
    head(host, {
        state: out.status, title: outputsTitle(out), live: "Live", label: "Output health", figures, aside, checks,
        foot: { more: "Output details", details: group("Feeds", feeds.map(feed)) + group("Services", services.map(service)) },
    });
}
