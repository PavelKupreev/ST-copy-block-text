import { saveHighlight, sameHighlightRule } from './word-highlights.js';
import { allAssistantEntries } from './assistant-chats.js';

export function renderHighlightControls(root, state, onChange) {
    const document = root.ownerDocument;
    const node = (tag, text = '') => { const element = document.createElement(tag); element.textContent = text; return element; };
    const button = (text, action) => {
        const element = node('button', text); element.type = 'button'; element.className = 'menu_button';
        element.addEventListener('click', action); return element;
    };
    root.replaceChildren(node('summary', `Подсветка слов (${state.highlights.length})`));
    root.append(node('p', 'Без условий правила действуют во всех чатах. При пересечениях побеждает больший приоритет. Одинаковый текст и режим обновляют правило. Код и блоки для копирования пропускаются.'));
    for (const group of new Set(state.highlights.map(rule => rule.group).filter(Boolean))) {
        for (const enabled of [true, false]) root.append(button(`${enabled ? 'Включить' : 'Выключить'} группу ${group}`, () => {
            state.highlights.filter(rule => rule.group === group).forEach(rule => { rule.enabled = enabled; }); onChange();
        }));
    }
    function editor(rule) {
        const row = node('div'); row.className = 'stcb-highlight-rule';
        const inputs = {};
        for (const [key, labelText, type] of [
            ['text', 'Текст или шаблон', 'text'], ['color', 'Цвет', 'color'], ['regex', 'Регулярное выражение', 'checkbox'],
            ['caseSensitive', 'Учитывать регистр', 'checkbox'], ['wholeWord', 'Целое слово', 'checkbox'], ['enabled', 'Включено', 'checkbox'],
            ['background', 'Цвет фона (#RRGGBB или пусто)', 'text'],
            ['bold', 'Жирный', 'checkbox'], ['italic', 'Курсив', 'checkbox'], ['underline', 'Подчёркивание', 'checkbox'],
            ['priority', 'Приоритет', 'number'], ['group', 'Группа', 'text'], ['chatId', 'Только чат (ID; пусто = все)', 'text'], ['persona', 'Только persona (имя; пусто = все)', 'text'],
        ]) {
            const label = node('label', labelText);
            const input = node('input'); input.type = type; input.name = key;
            if (type === 'checkbox') input.checked = rule?.[key] ?? (key === 'enabled' || (key === 'wholeWord' && !rule?.regex));
            else { input.value = rule?.[key] ?? (key === 'color' ? '#ff6666' : key === 'priority' ? 0 : ''); input.className = 'text_pole'; }
            if (key === 'text') input.maxLength = 200;
            label.append(input); row.append(label); inputs[key] = input;
        }
        inputs.regex.addEventListener('change', () => { inputs.wholeWord.checked = !inputs.regex.checked; });
        row.append(node('small', 'Regex: шаблон без /…/ и флагов, например опасност[ьи]|магия или \\d+. Регистр задаётся галочкой. Окрашивается всё совпадение; «Целое слово» можно включить отдельно.'));
        const status = node('p'); status.setAttribute('role', 'status');
        row.append(button(rule ? 'Сохранить правило' : 'Добавить правило', () => {
            try {
                const data = Object.fromEntries(Object.entries(inputs).map(([key, input]) => [key, input.type === 'checkbox' ? input.checked : input.type === 'number' ? Number(input.value) : input.value]));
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
            for (const entry of allAssistantEntries(state)) for (const proposal of entry.actions ?? []) {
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
