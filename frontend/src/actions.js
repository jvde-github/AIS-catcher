// The page's actions, by name. data-action="name" (a click), data-on-change, data-on-input and
// data-on-contextmenu call the handler with (event, dataset, element). Each module registers its own, a
// lazy tab when it loads; plugins use the same registry as AISCatcher.ACTIONS.

export const ACTIONS = {};

export function register(table) {
    Object.assign(ACTIONS, table);
}

// a function gets a name of its own, a string must be a registered one: a strict CSP runs no inline JS
let pluginActions = 0;

export function nameAction(action) {
    if (typeof action === 'function') {
        const name = '_plugin_' + ++pluginActions;
        ACTIONS[name] = action;
        return name;
    }
    if (typeof action === 'string' && ACTIONS[action]) return action;

    console.warn('addTargetcardItem: action must be a function or a registered ACTIONS key. Got:', action);
    return null;
}

function bind() {
    const handlers = [
        ['click',       '[data-action]',         'action'],
        ['change',      '[data-on-change]',      'onChange'],
        ['input',       '[data-on-input]',       'onInput'],
        ['contextmenu', '[data-on-contextmenu]', 'onContextmenu'],
    ];
    for (const [evt, sel, key] of handlers) {
        document.body.addEventListener(evt, (e) => {
            const el = e.target.closest(sel);
            if (!el) return;
            const fn = ACTIONS[el.dataset[key]];
            if (fn) fn(e, el.dataset, el);
        });
    }
}

if (document.body) bind();
else document.addEventListener('DOMContentLoaded', bind);
