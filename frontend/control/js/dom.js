import { icon } from './icons.js';

// Sets properties, else attributes; a string for a boolean property (spellcheck: 'false') is an attribute.
export function el(tag, cls, attrs, ...kids) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    for (const [k, v] of Object.entries(attrs || {})) {
        if (v === null || v === undefined || v === false) continue;
        if (k.startsWith('on')) n.addEventListener(k.slice(2).toLowerCase(), v);
        else if (k === 'dataset') Object.assign(n.dataset, v);
        else if (k === 'text') n.textContent = v;
        else if (k === 'html') n.innerHTML = v;
        else if (k in n && k !== 'list' && !(typeof n[k] === 'boolean' && typeof v === 'string')) n[k] = v;
        else n.setAttribute(k, v === true ? '' : v);
    }
    for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) n.append(k);
    return n;
}

export function fromHtml(markup) {
    const t = document.createElement('template');
    t.innerHTML = markup.trim();
    return t.content.firstElementChild;
}

// a switch as the receiver reads it: true, "true" or "on", in any case; `unset` when it is not there
export const on = (v, unset = false) => (v === undefined || v === null ? unset : v === true || ['true', 'on'].includes(String(v).trim().toLowerCase()));
export const isActive = item => on(item?.active, true);
export const listOf = v => (Array.isArray(v) ? v : []);

// a copy that shares nothing with the original; what JSON cannot carry is dropped, as on the way to the receiver
export const clone = value => JSON.parse(JSON.stringify(value));

// "3 s ago", "5 min ago", "2 h ago"; `soon` replaces the seconds where the page would not keep them current
export const ago = (s, soon) => (s < 60 ? soon || `${s} s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`);

// The switch itself: a checkbox and its track, in a <label> unless the row around it is one (tag: 'span').
// `label` names it for a screen reader; `kids` follow the track.
export function switchEl(checked, onChange, { tag = 'label', title, label, disabled } = {}, ...kids) {
    return el(tag, 'st-switch', { title },
        el('input', '', { type: 'checkbox', checked: !!checked, disabled: !!disabled, 'aria-label': label, onChange: e => onChange(e.target.checked) }),
        el('span', 'st-switch__track'), ...kids);
}

export function highlightJson(text) {
    const esc = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    return esc.replace(/("(?:\\.|[^"\\])*")(\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g, (m, str, colon) => {
        if (str) return colon ? `<span class="j-key">${str}</span>${colon}` : `<span class="j-str">${str}</span>`;
        if (m === 'true' || m === 'false') return `<span class="j-bool">${m}</span>`;
        if (m === 'null') return `<span class="j-null">${m}</span>`;
        return `<span class="j-num">${m}</span>`;
    });
}

// `actions`: [label, onClick, danger]. While the menu is open, Escape closes it before anything
// else hears the key.
export function moreMenu(label, actions) {
    const summary = el('summary', 'st-icon-btn', { 'aria-label': label, title: 'More actions', html: icon('more') });
    const menu = el('details', 'st-menu', {}, summary,
        el('div', 'st-menu__items', {}, actions.map(([text, onClick, danger]) =>
            el('button', 'st-menu__item' + (danger ? ' st-menu__item--danger' : ''), { type: 'button', text, onClick }))));
    const escape = e => {
        if (!menu.isConnected) return window.removeEventListener('keydown', escape, true);
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        menu.open = false;
        summary.focus();
    };
    menu.addEventListener('toggle', () => {
        if (menu.open) window.addEventListener('keydown', escape, true);
        else window.removeEventListener('keydown', escape, true);
    });
    return menu;
}
