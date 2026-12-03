import { settings } from '../../core/state.js';
import { updateMapLayer } from '../../map.js';
import { redraw } from '../../fleet.js';
import { saveSettings, effects } from '../../settings-store.js';
import { syncThemedSettings } from '../settings/settings.js';
import { loaded as loadedTab } from '../../tabs/index.js';
import { register } from '../../actions.js';

const systemDark = window.matchMedia("(prefers-color-scheme: dark)");

// night is 18:00 to 09:00 on the viewer's clock
function wantDark() {
    const { theme } = settings, h = new Date().getHours();
    return theme === "system" ? systemDark.matches : theme === "night" ? h >= 18 || h < 9 : theme === "dark";
}

export function updateDarkMode() {
    settings.dark_mode = wantDark();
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
});

register({
    toggleDarkMode: () => toggleDarkMode(),
});
