// The zone times are written in: the browser's, or "utc". The host sets it, as a value or as a getter on its setting.

let zone = () => "local";

export const setTimeZone = (value) => { zone = typeof value === "function" ? value : () => value; };

const utc = () => zone() === "utc";

// for the timeZone option of toLocaleString
export const timeZone = () => (utc() ? "UTC" : undefined);

// a date whose UTC getters read the clock in that zone
export const wall = (date) => new Date(date.getTime() - (utc() ? 0 : date.getTimezoneOffset() * 60000));

export const wallDay = (date) => wall(date).toISOString().slice(0, 10);

export function zoneName(date = new Date()) {
    if (utc()) return "UTC";
    const part = new Intl.DateTimeFormat([], { timeZoneName: "short" }).formatToParts(date).find((p) => p.type === "timeZoneName");
    return part ? part.value : "";
}
