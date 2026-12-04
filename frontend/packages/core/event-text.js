// Event contract of the receiver and the website:
// { seq, t, first?, format: 'ticker-v1', text, mmsi, lat?, lon?, level, count? }
// The producer words text, with names and repeat counts; lat/lon place the event, mmsi is its click target.
// ticker-v1: **bold**, ::muted:: and [[accent]]; no nesting or HTML, unknown or unclosed markers stay literal.
// A backslash escapes the next character. Producers escape each literal \ * : [ ] before they add the
// markers; JSON encoding comes last.
const styles = { '**': ['**', 'tk-name'], '::': ['::', 'tk-label'], '[[': [']]', 'tk-to'] };
const escapeHtml = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function renderEventText(input) {
    const source = String(input ?? '');
    let text = '', html = '', plain = '';
    const append = (value, style) => {
        text += value;
        html += style ? `<span class="${style}">${escapeHtml(value)}</span>` : escapeHtml(value);
    };
    for (let i = 0; i < source.length;) {
        if (source[i] === '\\' && i + 1 < source.length) { plain += source[i + 1]; i += 2; continue; }
        const marker = source.slice(i, i + 2), spec = styles[marker];
        if (spec) {
            let j = i + 2, value = '', closed = false;
            for (; j < source.length;) {
                if (source[j] === '\\' && j + 1 < source.length) { value += source[j + 1]; j += 2; continue; }
                if (source.slice(j, j + 2) === spec[0]) { closed = true; break; }
                value += source[j++];
            }
            if (closed) {
                append(plain); plain = '';
                append(value, spec[1]); i = j + 2; continue;
            }
        }
        plain += source[i++];
    }
    append(plain);
    return { text, html };
}
