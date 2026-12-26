// The zone times are written in: the browser's, or UTC. One switch for the page: the host sets it from its
// setting, and whatever writes a time asks here.

let zone = () => "local";

// "utc", or anything else for the browser's zone; a getter keeps it in step with a setting
export const setTimeZone = (value) => { zone = typeof value === "function" ? value : () => value; };

const utc = () => zone() === "utc";

// the `timeZone` option of toLocaleString and its kin; undefined leaves the browser's zone
export const timeZone = () => (utc() ? "UTC" : undefined);

// A date whose UTC getters read the clock on the wall in that zone: wall(d).getUTCHours() is the hour to show.
export const wall = (date) => new Date(date.getTime() - (utc() ? 0 : date.getTimezoneOffset() * 60000));

// the day on that wall, "2026-12-26"
export const wallDay = (date) => wall(date).toISOString().slice(0, 10);

// the zone's short name at that moment: "UTC", "CET", "GMT+10"
export function zoneName(date = new Date()) {
    if (utc()) return "UTC";
    const part = new Intl.DateTimeFormat([], { timeZoneName: "short" }).formatToParts(date).find((p) => p.type === "timeZoneName");
    return part ? part.value : "";
}
