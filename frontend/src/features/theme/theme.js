import { settings } from '../../core/state.js';
import { updateMapLayer } from '../../map.js';
import { redraw } from '../../fleet.js';
import { saveSettings, effects } from '../../settings-store.js';
import { syncThemedSettings } from '../settings/settings.js';
import { loaded as loadedTab } from '../../tabs/index.js';
import { register } from '../../actions.js';

const systemDark = window.matchMedia("(prefers-color-scheme: dark)");

function wantDark() {
    const { theme, day_start, day_end } = settings, now = new Date(), h = now.getHours() + now.getMinutes() / 60;
    return theme === "system" ? systemDark.matches : theme === "scheduled" ? h < day_start || h >= day_end : theme === "dark";
}

const hhmm = (h) => String(Math.floor(h)).padStart(2, "0") + (h % 1 ? ":30" : ":00");

function paintDay() {
    const row = document.getElementById("settings_day");
    if (!row) return;
    const { day_start, day_end } = settings, label = document.getElementById("settings_day_label");
    row.hidden = label.hidden = settings.theme !== "scheduled";
    document.getElementById("settings_system_desc").hidden = !row.hidden;
    row.querySelector(".dr-min").value = day_start;
    row.querySelector(".dr-max").value = day_end;
    const fill = row.querySelector(".dr-fill");
    fill.style.left = (day_start / 24) * 100 + "%";
    fill.style.right = (1 - day_end / 24) * 100 + "%";
    label.textContent = `Light from ${hhmm(day_start)} to ${hhmm(day_end)}`;
}

function setDay(moved, other) {
    if (settings.day_start > settings.day_end) settings[other] = settings[moved];
    paintDay();
    follow();
}

export function updateDarkMode() {
    settings.dark_mode = wantDark();
    paintDay();
    document.documentElement.classList.toggle("dark", settings.dark_mode);
    loadedTab('plots')?.updateColors();
    updateMapLayer();
    redraw();
    syncThemedSettings();
}

function toggleDarkMode() {
    settings.theme = settings.dark_mode ? "light" : "dark";
    updateDarkMode();
    saveSettings();
}

function follow() {
    if (wantDark() !== settings.dark_mode) updateDarkMode();
}

systemDark.addEventListener("change", follow);
setInterval(follow, 60000);

effects({
    theme: () => updateDarkMode(),
    day_start: () => setDay("day_start", "day_end"),
    day_end: () => setDay("day_end", "day_start"),
});

register({
    toggleDarkMode: () => toggleDarkMode(),
});
