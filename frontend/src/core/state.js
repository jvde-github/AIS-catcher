// Mutated in place: importers can't reassign the imported binding.

export let settings = {};

// the Android app opens the viewer with ?android=true
const android = new URLSearchParams(window.location.search).get("android") === "true";
document.documentElement.classList.toggle("is-android", android);

export function isAndroid() {
    return android;
}

// URL parameters can leave this setting as the string "true".
export function isKiosk() {
    return settings.kiosk === true || settings.kiosk === "true";
}
