import { api } from './api.js';
import { clone } from './dom.js';
import { migrateConfig } from './config-migrate.js';

// the loaded pages' editors, by id
const editors = new Map();
const anyDirty = () => [...editors.values()].some(m => m.dirty);

// edits typed into a field go after a pause; a save sends the waiting ones first
const pendingDebounces = new Set();
export function debounce(fn, ms) {
    let t, args;
    const flush = () => { clearTimeout(t); pendingDebounces.delete(flush); fn(...args); };
    const wrapped = (...a) => { args = a; clearTimeout(t); pendingDebounces.add(flush); t = setTimeout(flush, ms); };
    wrapped.cancel = () => { clearTimeout(t); pendingDebounces.delete(flush); };
    return wrapped;
}
export const flushDebounces = () => { [...pendingDebounces].forEach(f => f()); };

export const getNested = (obj, path) => path?.split('.').reduce((a, p) => a?.[p], obj);
export function setNested(obj, path, val) {
    const keys = path.split('.'), last = keys.pop();
    keys.reduce((a, k) => (a[k] && typeof a[k] === 'object') ? a[k] : (a[k] = {}), obj)[last] = val;
}

// Shared /api/config fetch: readers reuse one request, each getting its
// own copy to mutate. Keep the revision that the editors started from until a save succeeds.
export const ConfigStore = {
    promise: null,
    // the configuration as last read or saved, never changed in place
    cached: null,
    snapshot() {
        if (!this.promise) {
            const p = api('/api/config', { withRevision: true }).then(({ data, revision }) => {
                const cfg = migrateConfig(data);
                if (this.promise === p) this.cached = cfg;
                return { cfg, revision };
            });
            p.catch(() => { if (this.promise === p) this.promise = null; });
            this.promise = p;
        }
        return this.promise;
    },
    // after the saves under way: a reader never starts from what one of them replaces
    fetch() { return this.queue.then(() => this.snapshot()).then(({ cfg }) => clone(cfg)); },
    invalidate() { this.promise = null; },
    // one at a time, so each starts from what the one before wrote
    queue: Promise.resolve(),
    save(change) {
        const run = this.queue.then(() => this.write(change));
        this.queue = run.catch(() => {});
        return run;
    },
    // a working copy, changed by `change` and posted; nothing is written when `change` returns false
    async write(change) {
        flushDebounces();
        const pending = this.snapshot();
        const base = await pending;
        const cfg = clone(base.cfg);
        if (change(cfg) === false) return cfg;
        if (!cfg.config) cfg.config = 'aiscatcher';
        if (!cfg.version) cfg.version = 1;
        const saved = clone(cfg);
        const { revision } = await api('/api/config?revision=' + base.revision, { body: saved, withRevision: true });
        if (this.promise === pending) {
            this.cached = saved;
            this.promise = Promise.resolve({ cfg: saved, revision });
        }
        return cfg;
    }
};

export const App = {
    state: { unsaved: false },

    // the app shows these in its message bar once it has one
    notify(type, message) {
        console[type === 'error' ? 'error' : 'log'](message);
        return () => {};
    },

    setUnsaved(bool) {
        if (bool && this.state.unsaved) return;
        if (!bool) editors.forEach(m => { m.dirty = false; });
        this.state.unsaved = bool;
        const footer = document.getElementById('st-footer');
        if (footer) {
            footer.querySelector('.st-dirty').hidden = !bool;
            footer.querySelector('[data-st-save]').disabled = !bool;
        }
        window.onbeforeunload = bool ? () => true : null;
    },

    // at most one tab can hold unsaved edits, but a tab may span several editors
    async saveDirty() {
        flushDebounces();
        for (const m of [...editors.values()])
            if (m.dirty) await m.save();
    }
};

// `touched` marks an edit, `write` saves them (`clean`: they went some other way), `destroy` leaves. After a
// save, rebuild the working data only while `dirty` is false: an edit made during the save is not in it.
export function registerEditor(id, save) {
    const editor = {
        dirty: false,
        edits: 0,
        save,
        touched() {
            editor.edits++;
            editor.dirty = true;
            App.setUnsaved(true);
        },
        clean() {
            editor.dirty = false;
            App.setUnsaved(anyDirty());
        },
        // false, with the reason shown, when the save failed
        async write(change, what) {
            const edits = editor.edits;
            try {
                await ConfigStore.save(change);
            } catch (e) {
                App.notify('error', `Could not save ${what}: ${e.message}`);
                return false;
            }
            if (editor.edits === edits) editor.clean();
            return true;
        },
        destroy() { if (editors.get(id) === editor) editors.delete(id); }
    };
    editors.set(id, editor);
    return editor;
}
