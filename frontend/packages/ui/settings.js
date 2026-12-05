/* A plain settings object kept in localStorage, merged over the host's defaults on load. Which keys exist and
   when to save stay with the host.
   create({ key, defaults, target, version, migrate }): namespace `key` per station, as one origin can serve
   many; with `version`, an entry saved by an older one is discarded; migrate(values, found) runs after a load, to
   rename keys, `found` when a saved entry was read. set(k, v) writes and saves; all() is the live object. */

export function create(opts) {
    if (!opts || !opts.key) throw new Error("settings.create needs a key");

    let key = opts.key;
    /* a host with an existing state object hands it over as `target`: the
       store fills and persists that object, so bindings elsewhere hold */
    let values = opts.target || {};
    let listeners = [];
    let defaults = opts.defaults || {};
    let version = opts.version || 0;
    let upgraded = false, found = false;

    for (let d in defaults) if (Object.prototype.hasOwnProperty.call(defaults, d)) values[d] = JSON.parse(JSON.stringify(defaults[d]));

    /* A corrupt or foreign entry must not take the page down with it: the
       defaults are a working configuration, so fall back to them and say so. */
    function load(skip) {
        if (!skip) try {
            let raw = localStorage.getItem(key);
            if (raw !== null) {
                let parsed = JSON.parse(raw);
                if (parsed && typeof parsed === "object") {
                    /* an entry without a version is from before versions existed: 1 */
                    upgraded = version > 0 && (parsed.settings_version || 1) < version;
                    found = !upgraded;
                    if (found)
                        for (let k in parsed) if (Object.prototype.hasOwnProperty.call(parsed, k)) values[k] = parsed[k];
                }
            }
        } catch (e) {
            console.warn("settings: ignoring unreadable entry for " + key, e);
        }
        if (version) values.settings_version = version;
        if (opts.migrate) opts.migrate(values, found);
        return values;
    }

    function applyDefaults() {
        for (let k in values) if (Object.prototype.hasOwnProperty.call(values, k)) delete values[k];
        for (let d in defaults) if (Object.prototype.hasOwnProperty.call(defaults, d)) values[d] = JSON.parse(JSON.stringify(defaults[d]));
        if (version) values.settings_version = version;
    }

    function save() {
        try {
            localStorage.setItem(key, JSON.stringify(values));
        } catch (e) {
            /* a full or blocked store must not break the interaction that
               triggered the write; the value stays live for this session */
            console.warn("settings: could not persist " + key, e);
        }
        for (let i = 0; i < listeners.length; i++) listeners[i](values);
    }

    return {
        all: function () { return values; },
        get: function (k) { return values[k]; },
        set: function (k, v) { values[k] = v; save(); },
        stage: function (k, v) { values[k] = v; },   // live, unsaved: a slider mid-drag
        assign: function (patch) {
            for (let k in patch) if (Object.prototype.hasOwnProperty.call(patch, k)) values[k] = patch[k];
            save();
        },
        save: save,
        load: load,
        upgraded: function () { return upgraded; },   // the last load discarded an older entry
        /* In place, as other modules hold this object. It must not save: startup fills before it loads, and
           saving would erase what it is about to read. */
        applyDefaults: applyDefaults,
        reset: function () { applyDefaults(); save(); },
        onChange: function (fn) { listeners.push(fn); },
        key: key,
    };
}

