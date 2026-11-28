/** Literal, non-nested delimiters. Incomplete blocks remain ordinary text. */
export function splitBlocks(text, open, close) {
    if (!open || !close) return [{ type: 'text', text }];
    const parts = [];
    let cursor = 0;
    while (cursor < text.length) {
        const start = text.indexOf(open, cursor);
        if (start < 0) break;
        const end = text.indexOf(close, start + open.length);
        if (end < 0) break;
        if (start > cursor) parts.push({ type: 'text', text: text.slice(cursor, start) });
        parts.push({ type: 'block', text: text.slice(start + open.length, end) });
        cursor = end + close.length;
    }
    if (cursor < text.length) parts.push({ type: 'text', text: text.slice(cursor) });
    return parts;
}
