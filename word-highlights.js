export const HIGHLIGHTS_CHANGED = 'stcb-highlights-changed';
const cache = new WeakMap();

export function validateHighlight(rule) {
    if (!rule || typeof rule !== 'object' || Array.isArray(rule)
        || Object.keys(rule).some(key => !['text', 'color', 'caseSensitive', 'wholeWord', 'enabled', 'regex', 'background', 'bold', 'italic', 'underline', 'priority', 'group', 'chatId', 'persona'].includes(key))) throw new Error('Некорректные параметры подсветки.');
    if (typeof rule.text !== 'string' || !rule.text.trim() || rule.text.length > 200) throw new Error('Слово или фраза: от 1 до 200 символов.');
    if (typeof rule.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(rule.color)) throw new Error('Цвет подсветки: #RRGGBB.');
    for (const key of ['caseSensitive', 'wholeWord', 'enabled', 'regex', 'bold', 'italic', 'underline']) {
        if (rule[key] !== undefined && typeof rule[key] !== 'boolean') throw new Error(`${key}: требуется true или false.`);
    }
    if (rule.regex) {
        try { new RegExp(rule.text, rule.caseSensitive ? 'gu' : 'giu'); }
        catch (error) { throw new Error(`Ошибка регулярного выражения: ${error.message}`); }
    }
    if (rule.background && !/^#[0-9a-f]{6}$/i.test(rule.background)) throw new Error('Фон: #RRGGBB или пустая строка.');
    if (rule.priority !== undefined && (!Number.isInteger(rule.priority) || Math.abs(rule.priority) > 1000)) throw new Error('Приоритет: целое число -1000..1000.');
    for (const key of ['group', 'chatId', 'persona']) if (rule[key] !== undefined && (typeof rule[key] !== 'string' || rule[key].length > 200)) throw new Error(`${key}: строка до 200 символов.`);
    return { ...rule, text: rule.text, color: rule.color, regex: rule.regex ?? false, caseSensitive: rule.caseSensitive ?? false, wholeWord: rule.wholeWord ?? !rule.regex, enabled: rule.enabled ?? true };
}

export function sameHighlightRule(a, b) {
    return a.text === b.text && Boolean(a.regex) === Boolean(b.regex);
}

export function saveHighlight(state, rule) {
    const validated = validateHighlight(rule);
    state.highlights ??= [];
    const index = state.highlights.findIndex(item => sameHighlightRule(item, validated));
    if (index < 0) {
        if (state.highlights.length >= 100) throw new Error('Можно сохранить до 100 правил подсветки.');
        state.highlights.push(validated);
    } else state.highlights[index] = validated;
    return validated;
}

export function notifyHighlights(document) {
    document.dispatchEvent(new document.defaultView.Event(HIGHLIGHTS_CHANGED));
}

export function highlightMatches(text, rules, scope = {}) {
    const matches = [];
    const word = char => char !== undefined && /[\p{L}\p{N}\p{M}_]/u.test(char);
    for (const [order, raw] of rules.entries()) {
        let rule;
        try { rule = validateHighlight(raw); } catch { continue; }
        if (!rule.enabled) continue;
        if (rule.chatId && rule.chatId !== scope.chatId) continue;
        if (rule.persona && rule.persona !== scope.persona) continue;
        const pattern = new RegExp(rule.regex ? rule.text : rule.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), rule.caseSensitive ? 'gu' : 'giu');
        for (const match of text.matchAll(pattern)) {
            // Anchors/lookarounds may match an empty string: there is nothing to paint.
            if (!match[0].length) continue;
            const start = match.index;
            const end = start + match[0].length;
            const before = Array.from(text.slice(Math.max(0, start - 2), start)).at(-1);
            const after = Array.from(text.slice(end, end + 2))[0];
            if (rule.wholeWord && (word(before) || word(after))) continue;
            matches.push({ start, end, color: rule.color, order, priority: rule.priority ?? 0, background: rule.background, bold: rule.bold, italic: rule.italic, underline: rule.underline });
        }
    }
    matches.sort((a, b) => b.priority - a.priority || a.start - b.start || b.end - a.end || a.order - b.order);
    const selected = [];
    for (const match of matches) {
        let low = 0, high = selected.length;
        while (low < high) { const middle = (low + high) >>> 1; if (selected[middle].start < match.start) low = middle + 1; else high = middle; }
        if (low > 0 && selected[low - 1].end > match.start) continue;
        if (low < selected.length && selected[low].start < match.end) continue;
        selected.splice(low, 0, match);
    }
    return selected;
}

/** Decorate visible message text without reformatting HTML, links or chat data. */
export function highlightMessage(target, rules, scope = {}) {
    const signature = JSON.stringify([rules, scope]);
    const old = cache.get(target);
    if (old?.signature === signature && old.html === target.innerHTML) return;
    for (const mark of target.querySelectorAll('span[data-stcb-highlight]')) mark.replaceWith(...mark.childNodes);
    target.normalize();
    const document = target.ownerDocument;
    const runs = [];
    let run = [];
    function flush() { if (run.length) runs.push(run); run = []; }
    function visit(element) {
        for (const child of element.childNodes) {
            if (child.nodeType === 3) { run.push(child); continue; }
            if (child.nodeType !== 1) continue;
            if (child.matches('pre, code, textarea, input, button, script, style, .stcb-toolbar, [contenteditable], [hidden]')) { flush(); continue; }
            const boundary = /^(P|DIV|LI|UL|OL|BLOCKQUOTE|H[1-6]|BR|HR|TABLE|TR|TD|TH)$/.test(child.tagName);
            if (boundary) flush();
            visit(child);
            if (boundary) flush();
        }
    }
    visit(target);
    flush();
    for (const nodes of runs) {
        const matches = highlightMatches(nodes.map(node => node.data).join(''), rules, scope);
        if (!matches.length) continue;
        let offset = 0;
        for (const node of nodes) {
            const value = node.data;
            const overlaps = matches.filter(match => match.start < offset + value.length && match.end > offset);
            if (overlaps.length) {
                const fragment = document.createDocumentFragment();
                let cursor = 0;
                for (const match of overlaps) {
                    const start = Math.max(0, match.start - offset);
                    const end = Math.min(value.length, match.end - offset);
                    fragment.append(document.createTextNode(value.slice(cursor, start)));
                    const span = document.createElement('span');
                    span.dataset.stcbHighlight = '';
                    span.style.setProperty('color', match.color, 'important');
                    if (match.background) span.style.setProperty('background-color', match.background, 'important');
                    if (match.bold) span.style.setProperty('font-weight', 'bold', 'important');
                    if (match.italic) span.style.setProperty('font-style', 'italic', 'important');
                    if (match.underline) span.style.setProperty('text-decoration', 'underline', 'important');
                    span.textContent = value.slice(start, end);
                    fragment.append(span);
                    cursor = end;
                }
                fragment.append(document.createTextNode(value.slice(cursor)));
                node.replaceWith(fragment);
            }
            offset += value.length;
        }
    }
    cache.set(target, { signature, html: target.innerHTML });
}
