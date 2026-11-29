import { saveHighlight, sameHighlightRule } from './word-highlights.js';

export function renderHighlightControls(root, state, onChange) {
    const document = root.ownerDocument;
    const node = (tag, text = '') => { const element = document.createElement(tag); element.textContent = text; return element; };
    const button = (text, action) => {
        const element = node('button', text); element.type = 'button'; element.className = 'menu_button';
        element.addEventListener('click', action); return element;
    };
    root.replaceChildren(node('summary', `Подсветка слов (${state.highlights.length})`));
    root.append(node('p', 'Правила действуют во всех чатах. Одинаковый текст и режим обновляют правило. Код и блоки для копирования пропускаются.'));
    function editor(rule) {
        const row = node('div'); row.className = 'stcb-highlight-rule';
        const inputs = {};
        for (const [key, labelText, type] of [
            ['text', 'Текст или шаблон', 'text'], ['color', 'Цвет', 'color'], ['regex', 'Регулярное выражение', 'checkbox'],
            ['caseSensitive', 'Учитывать регистр', 'checkbox'], ['wholeWord', 'Целое слово', 'checkbox'], ['enabled', 'Включено', 'checkbox'],
        ]) {
            const label = node('label', labelText);
            const input = node('input'); input.type = type; input.name = key;
            if (type === 'checkbox') input.checked = rule?.[key] ?? (key === 'enabled' || (key === 'wholeWord' && !rule?.regex));
            else { input.value = rule?.[key] ?? (key === 'color' ? '#ff6666' : ''); input.className = 'text_pole'; }
            if (key === 'text') input.maxLength = 200;
            label.append(input); row.append(label); inputs[key] = input;
        }
        inputs.regex.addEventListener('change', () => { inputs.wholeWord.checked = !inputs.regex.checked; });
        row.append(node('small', 'Regex: шаблон без /…/ и флагов, например опасност[ьи]|магия или \\d+. Регистр задаётся галочкой. Окрашивается всё совпадение; «Целое слово» можно включить отдельно.'));
        const status = node('p'); status.setAttribute('role', 'status');
        row.append(button(rule ? 'Сохранить правило' : 'Добавить правило', () => {
            try {
                const data = Object.fromEntries(Object.entries(inputs).map(([key, input]) => [key, input.type === 'checkbox' ? input.checked : input.value]));
                // Validate before removing an old entry when the text changes.
                const previous = state.highlights;
                state.highlights = previous.filter(item => item !== rule);
                try { saveHighlight(state, data); }
                catch (error) { state.highlights = previous; throw error; }
                onChange();
            } catch (error) { status.textContent = error.message; }
        }));
        if (rule) row.append(button('Удалить правило', () => {
            state.highlights = state.highlights.filter(item => item !== rule);
            for (const entry of state.history) for (const proposal of entry.actions ?? []) {
                if (proposal.action.type === 'highlight' && sameHighlightRule(proposal.action.data, rule) && proposal.status === 'applied') {
                    proposal.status = 'pending'; proposal.result = 'Правило удалено. Можно применить снова.';
                }
            }
            onChange();
        }));
        row.append(status);
        return row;
    }
    for (const rule of state.highlights) root.append(editor(rule));
    root.append(editor(null));
}
