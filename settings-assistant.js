import { assistantState, requestAssistant, validateAction, applyAssistantAction, renderAssistantTheme, reopenThemeProposals } from './assistant-core.js';
import { HIGHLIGHTS_CHANGED, notifyHighlights } from './word-highlights.js';
import { renderHighlightControls } from './highlight-controls.js';
import { activeAssistantChat, newAssistantChat, deleteAssistantChat, allAssistantEntries } from './assistant-chats.js';
import { uploadCharacterAvatar, executeAssistantFunction } from './assistant-actions.js';

function node(tag, text = '', className = '') {
    const element = document.createElement(tag);
    element.textContent = text;
    element.className = className;
    return element;
}

function button(label, handler) {
    const element = node('button', label, 'menu_button');
    element.type = 'button';
    element.addEventListener('click', handler);
    return element;
}

const ACTION_LABELS = { theme: 'Оформление', character: 'Новый персонаж', function: 'Пользовательская функция', highlight: 'Подсветка слов' };

export function initializeSettingsAssistant() {
    if (document.getElementById('stcb-assistant-settings')) return;
    const container = document.querySelector('#extensions_settings2') ?? document.querySelector('#extensions_settings');
    if (!container) return;
    const context = () => SillyTavern.getContext();
    const hostDocument = document;
    const hostWindow = document.defaultView;
    const pageUrl = new URL('./assistant.html', import.meta.url).href;
    let assistantWindow;
    const state = assistantState(context());
    let requestPending = false;
    let actionPending = false;
    let dialog;
    let view;
    let focusFunction;
    function onHotkey(event) {
        if (!event.ctrlKey || !event.altKey || event.shiftKey || event.repeat) return;
        const item = state.functions.find(item => item.hotkey === `Ctrl+Alt+${event.key.toUpperCase()}`);
        if (!item) return;
        event.preventDefault(); focusFunction = item.name; open(); view?.revealFunction();
    }
    hostDocument.addEventListener('keydown', onHotkey);
    const persist = () => context().saveSettingsDebounced();
    try { renderAssistantTheme(state, document); }
    catch (error) { console.warn('[ST assistant] Invalid saved theme', error); }

    function resetTheme() {
        if (actionPending) return;
        state.previousTheme = structuredClone(state.theme);
        state.theme = {};
        reopenThemeProposals(state, true);
        renderAssistantTheme(state, document);
        persist();
        view?.render();
    }

    const panel = node('details');
    panel.id = 'stcb-assistant-settings';
    panel.append(node('summary', 'AI-помощник SillyTavern'));
    panel.append(node('p', 'Обсуждайте оформление, создавайте персонажей и свои функции. Изменения применяются только по кнопке.'));
    panel.append(button('Открыть помощника', open), button('Сбросить оформление помощника', resetTheme));
    const launchStatus = node('p');
    launchStatus.setAttribute('role', 'status');
    panel.append(launchStatus);
    container.append(panel);
    const highlightPanel = node('details');
    highlightPanel.id = 'stcb-highlight-settings';
    container.append(highlightPanel);
    const highlightsChanged = () => { persist(); notifyHighlights(hostDocument); };
    const renderHostHighlights = () => renderHighlightControls(highlightPanel, state, highlightsChanged);
    hostDocument.addEventListener(HIGHLIGHTS_CHANGED, () => { renderHostHighlights(); view?.render(); });
    renderHostHighlights();
    const menuAnchor = document.querySelector('#option_select_chat');
    if (menuAnchor) {
        const item = node('a');
        item.id = 'stcb-assistant-menu';
        item.tabIndex = 0;
        item.setAttribute('role', 'button');
        item.append(node('i', '', 'fa-lg fa-solid fa-wand-magic-sparkles'), node('span', 'AI-помощник'));
        item.addEventListener('click', open);
        item.addEventListener('keydown', event => {
            if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open(); }
        });
        menuAnchor.after(item);
    }

    function open() {
        if (assistantWindow && !assistantWindow.closed) { assistantWindow.focus(); return; }
        assistantWindow = hostWindow.open(pageUrl, '_blank');
        launchStatus.textContent = assistantWindow ? '' : 'Браузер заблокировал новую вкладку. Разрешите всплывающие окна для SillyTavern и нажмите ещё раз.';
        if (!assistantWindow) { panel.open = true; panel.scrollIntoView?.({ block: 'nearest' }); }
    }

    // The separate page uses the original ST instance for settings and model requests.
    // This avoids loading a second ST instance and overwriting settings from two tabs.
    hostWindow.__stcbAssistantPage = {
        attach(childWindow) {
            if (childWindow.opener !== hostWindow || childWindow.location.href !== pageUrl) return false;
            assistantWindow = childWindow;
            mount(childWindow.document);
            return true;
        },
    };

    function mount(document) {
        function node(tag, text = '', className = '') {
            const element = document.createElement(tag);
            element.textContent = text;
            element.className = className;
            return element;
        }
        function button(label, handler) {
            const element = node('button', label, 'menu_button');
            element.type = 'button';
            element.addEventListener('click', handler);
            return element;
        }
        dialog = node('main', '', 'stcb-dialog stcb-assistant stcb-assistant-page');
        dialog.id = 'stcb-assistant-dialog';
        const openedDialog = dialog;
        dialog.setAttribute('aria-label', 'AI-помощник SillyTavern');
        const header = node('div', '', 'stcb-dialog-header');
        header.append(node('h3', 'AI-помощник'), button('Закрыть', () => document.defaultView.close()));
        const connection = node('p', '', 'stcb-assistant-connection');
        const history = node('div', '', 'stcb-assistant-history');
        history.setAttribute('role', 'log');
        history.setAttribute('aria-label', 'Переписка с помощником');
        const functions = node('details', '', 'stcb-assistant-functions');
        const highlights = node('details', '', 'stcb-assistant-highlights');
        const tools = node('div', '', 'stcb-assistant-tools');
        const chatTools = node('div', '', 'stcb-assistant-tools');
        const chats = node('select', '', 'text_pole');
        chats.setAttribute('aria-label', 'Чаты помощника');
        const chatName = node('input', '', 'text_pole');
        chatName.setAttribute('aria-label', 'Название чата помощника');
        chats.addEventListener('change', () => {
            if (requestPending || actionPending) return;
            activeAssistantChat(state).draft = input.value;
            state.activeChatId = chats.value;
            input.value = activeAssistantChat(state).draft ?? '';
            persist(); render();
        });
        const createChat = button('Новый чат помощника', () => {
            if (requestPending || actionPending) return;
            activeAssistantChat(state).draft = input.value;
            newAssistantChat(state); input.value = ''; persist(); render();
        });
        const renameChat = button('Переименовать', () => {
            if (requestPending || actionPending || !chatName.value.trim()) return;
            activeAssistantChat(state).name = chatName.value.trim().slice(0, 120); persist(); render();
        });
        const removeChat = button('Удалить этот чат', () => {
            if (requestPending || actionPending || !document.defaultView.confirm('Удалить переписку этого чата помощника?')) return;
            deleteAssistantChat(state, state.activeChatId); input.value = activeAssistantChat(state).draft ?? ''; persist(); render();
        });
        chatTools.append(chats, chatName, createChat, renameChat, removeChat);
        const accessLabel = node('label', ' Читать настройки ST и RP-историю (передаются текущей модели; ключи скрываются)');
        const access = node('input'); access.type = 'checkbox'; access.checked = state.readContext;
        access.addEventListener('change', () => { state.readContext = access.checked; persist(); });
        accessLabel.prepend(access);
        const reads = node('details');
        const profiles = node('details');
        profiles.append(node('summary', 'Профили оформления и подсветки'));
        const profileKind = node('select', '', 'text_pole');
        for (const [value, text] of [['theme', 'Оформление'], ['highlights', 'Подсветка']]) { const option = node('option', text); option.value = value; profileKind.append(option); }
        const profileName = node('input', '', 'text_pole'); profileName.placeholder = 'Название профиля'; profileName.setAttribute('aria-label', 'Название профиля');
        const profileList = node('p'); const profileStatus = node('p');
        profiles.append(profileList, profileKind, profileName);
        for (const [operation, label] of [['save', 'Сохранить профиль'], ['load', 'Загрузить профиль'], ['delete', 'Удалить профиль']]) profiles.append(button(label, async () => {
            if (actionPending || requestPending) return;
            actionPending = true;
            try { profileStatus.textContent = await applyAssistantAction({ type: 'profile', title: label, data: { kind: profileKind.value, operation, name: profileName.value.trim() } }, context(), state, hostDocument); }
            catch (error) { profileStatus.textContent = error.message; }
            finally { actionPending = false; persist(); render(); }
        }));
        profiles.append(profileStatus);
        const undo = button('Отменить оформление', () => {
            if (state.previousTheme === null) return;
            state.theme = state.previousTheme;
            state.previousTheme = null;
            reopenThemeProposals(state);
            renderAssistantTheme(state, hostDocument);
            persist();
            render();
        });
        const clear = button('Очистить переписку', () => {
            if (requestPending || actionPending) return;
            state.history = [];
            persist();
            render();
        });
        tools.append(undo, button('Сбросить оформление', resetTheme), clear);
        const label = node('label', 'Ваш запрос');
        const input = node('textarea', '', 'text_pole stcb-assistant-input');
        input.rows = 3;
        input.maxLength = 16000;
        input.placeholder = 'Сделай тёмно-синее оформление и увеличь шрифт…';
        label.append(input);
        const lengthLabel = node('label', 'Максимум токенов ответа ');
        const length = node('input', '', 'text_pole');
        length.type = 'number'; length.min = '256'; length.max = '8192'; length.step = '1';
        length.value = String(state.responseLength);
        lengthLabel.append(length);
        const status = node('p', '', 'stcb-assistant-status');
        status.setAttribute('role', 'status');
        const send = button('Отправить', sendMessage);
        const controls = node('div', '', 'stcb-assistant-tools');
        controls.append(lengthLabel, send);
        dialog.append(header, connection, chatTools, accessLabel, reads, tools, profiles, functions, highlights, history, label, controls, status);
        input.value = activeAssistantChat(state).draft ?? '';
        document.getElementById('stcb-assistant-root').replaceChildren(dialog);
        document.defaultView.addEventListener('pagehide', () => {
            openedDialog.remove();
            if (dialog === openedDialog) view = null;
        }, { once: true });
        function revealFunction() {
            if (!focusFunction) return;
            functions.open = true;
            const block = [...functions.querySelectorAll('[data-function-name]')].find(element => element.dataset.functionName === focusFunction);
            if (block) { block.querySelector('details').open = true; block.scrollIntoView?.({ block: 'center' }); focusFunction = null; }
        }
        document.addEventListener('keydown', onHotkey);
        view = { render, status, revealFunction };
        render();
        revealFunction();
        input.focus();

        function render() {
            const current = context();
            const provider = current.chatCompletionSettings?.chat_completion_source;
            connection.textContent = `Текущее подключение: ${current.mainApi ?? 'SillyTavern'}${current.mainApi === 'openai' && provider ? ` / ${provider}` : ''}. Отдельная история помощника.`;
            chats.replaceChildren(...state.chats.map(chat => { const option = node('option', chat.name); option.value = chat.id; return option; }));
            chats.value = state.activeChatId;
            profileList.textContent = state.profiles.map(profile => `${profile.kind === 'theme' ? 'Оформление' : 'Подсветка'}: ${profile.name}`).join('; ') || 'Профилей пока нет.';
            chatName.value = activeAssistantChat(state).name;
            for (const control of [chats, chatName, createChat, renameChat, removeChat, access]) control.disabled = requestPending || actionPending;
            reads.replaceChildren(node('summary', 'Что помощник прочитал в последнем запросе'), node('pre', JSON.stringify(activeAssistantChat(state).readLog ?? [], null, 2), 'stcb-assistant-text'));
            send.disabled = clear.disabled = input.disabled = length.disabled = requestPending || actionPending;
            undo.disabled = state.previousTheme === null || actionPending;
            status.textContent = requestPending ? 'Модель готовит ответ… Окно можно закрыть и открыть снова.' : '';
            history.replaceChildren();
            if (!state.history.length) {
                history.append(node('p', 'Например: «Создай персонажа — библиотекаря фэнтезийного города» или «Добавь функцию, которая показывает случайную идею для сцены».'));
            }
            for (const entry of state.history) {
                const message = node('article', '', `stcb-assistant-message stcb-assistant-${entry.role}`);
                message.append(node('strong', entry.role === 'user' ? 'Вы' : 'Помощник'));
                message.append(node('div', entry.content, 'stcb-assistant-text'));
                if (entry.warning) message.append(node('p', entry.warning, 'stcb-assistant-status'));
                for (const proposal of entry.actions ?? []) message.append(renderProposal(proposal));
                history.append(message);
            }
            history.scrollTop = history.scrollHeight;
            renderFunctions();
            renderHighlightControls(highlights, state, highlightsChanged);
        }

        function renderProposal(proposal) {
            const section = node('section', '', 'stcb-assistant-proposal');
            section.append(node('strong', `${ACTION_LABELS[proposal.action.type] ?? 'Предложение'}: ${proposal.action.title}`));
            const preview = node('details');
            preview.open = proposal.status === 'pending';
            preview.append(node('summary', 'Параметры изменения (можно отредактировать)'));
            const editor = node('textarea', '', 'text_pole stcb-assistant-json');
            editor.rows = 8;
            editor.value = JSON.stringify(proposal.action.data, null, 2);
            editor.setAttribute('aria-label', `Параметры: ${proposal.action.title}`);
            editor.readOnly = proposal.status !== 'pending';
            preview.append(editor);
            section.append(preview);
            const avatarFile = node('input'); avatarFile.type = 'file'; avatarFile.accept = 'image/png,image/jpeg,image/webp';
            if (proposal.action.type === 'character_avatar' && proposal.status === 'pending') section.append(node('p', 'Выберите аватар PNG/JPEG/WebP до 10 МБ'), avatarFile);
            if (proposal.action.type.endsWith('_delete') || proposal.action.data.operation === 'delete') section.append(node('p', 'Удаление необратимо. Проверьте имя и параметры перед применением.'));
            if (proposal.action.type === 'function') section.append(node('small', '«Применить» сохраняет кнопку. Запуск кода — отдельно в «Мои функции». Совпадающее имя заменит сохранённую функцию.'));
            if (proposal.action.type === 'theme') section.append(node('small', `Текущие настройки помощника: ${JSON.stringify(state.theme)}`));
            const result = node('p', proposal.result ?? '', 'stcb-assistant-status');
            result.setAttribute('role', 'status');
            if (proposal.status === 'pending') {
                const apply = button('Применить', async () => {
                    if (actionPending || requestPending) return;
                    let action;
                    try { action = validateAction({ ...proposal.action, data: JSON.parse(editor.value) }); }
                    catch (error) { result.textContent = `Проверьте параметры: ${error.message}`; return; }
                    const file = avatarFile.files?.[0];
                    if (action.type === 'character_avatar' && !file) { result.textContent = 'Сначала выберите файл аватара.'; return; }
                    actionPending = true;
                    proposal.action = action;
                    // Persist intent before sending a mutation: interrupted requests are not retried silently.
                    proposal.status = 'applying';
                    proposal.result = 'Применяем…';
                    persist();
                    render();
                    try {
                        proposal.result = action.type === 'character_avatar'
                            ? await uploadCharacterAvatar(action.data.avatar, file, context())
                            : await applyAssistantAction(action, context(), state, hostDocument);
                        proposal.status = 'applied';
                    } catch (error) {
                        proposal.status = 'failed';
                        proposal.result = `Ошибка: ${error.message}. Если связь прервалась при создании персонажа, проверьте список персонажей перед повторным запросом.`;
                    } finally {
                        actionPending = false;
                        persist();
                        view?.render();
                    }
                });
                const dismiss = button('Отклонить', () => {
                    proposal.status = 'dismissed';
                    proposal.result = 'Предложение отклонено.';
                    persist(); render();
                });
                apply.disabled = dismiss.disabled = actionPending || requestPending;
                section.append(apply, dismiss);
            }
            section.append(result);
            return section;
        }

        function renderFunctions() {
            functions.replaceChildren(node('summary', `Мои функции (${state.functions.length})`));
            if (!state.functions.length) functions.append(node('p', 'Попросите помощника написать функцию на STscript.'));
            for (const item of state.functions) {
                const block = node('section', '', 'stcb-assistant-proposal');
                block.append(node('strong', item.name), node('p', item.description));
                const code = node('details');
                code.append(node('summary', 'Код и запуск'));
                const source = node('pre', item.script, 'stcb-assistant-text');
                const argumentInputs = {};
                for (const arg of item.arguments ?? []) {
                    const field = node('label', arg.label || arg.name);
                    const value = node('input', '', 'text_pole'); value.value = arg.default ?? '';
                    argumentInputs[arg.name] = value; field.append(value); code.append(field);
                }
                const output = node('p', '', 'stcb-assistant-status');
                output.setAttribute('role', 'status');
                const run = button('Выполнить в текущем чате', async () => {
                    if (actionPending || requestPending) return;
                    const current = context();
                    if (hostDocument.body.dataset.generating === 'true') { output.textContent = 'Дождитесь конца генерации в чате.'; return; }
                    if (!current.chatId) { output.textContent = 'Сначала откройте чат для выполнения функции.'; return; }
                    if (typeof current.executeSlashCommandsWithOptions !== 'function') { output.textContent = 'В этой версии ST нет API запуска STscript.'; return; }
                    actionPending = true;
                    run.disabled = true;
                    output.textContent = 'Выполняем…';
                    try {
                        const result = await executeAssistantFunction(item, Object.fromEntries(Object.entries(argumentInputs).map(([key, value]) => [key, value.value])), current);
                        item.lastError = null;
                        output.textContent = `Готово.${result?.pipe ? ` ${String(result.pipe)}` : ''}`;
                    } catch (error) { item.lastError = { script: item.script, message: error.message }; output.textContent = `Ошибка: ${error.message}`; }
                    finally { actionPending = false; run.disabled = false; persist(); }
                });
                run.disabled = actionPending || requestPending;
                code.append(source, node('small', 'Команда выполнится в открытом RP-чате. Проверьте код перед запуском.'), run, output);
                const remove = button('Удалить функцию', () => {
                    if (actionPending) return;
                    state.functions = state.functions.filter(saved => saved !== item);
                    persist(); renderFunctions();
                });
                block.append(code, remove);
                block.append(button('Добавить в Quick Reply', () => {
                    if (requestPending || actionPending) return;
                    state.history.push({ role: 'assistant', content: 'Проверьте имя набора и подпись кнопки перед экспортом.', actions: [{ status: 'pending', action: { type: 'quick_reply', title: item.name, data: { set: 'ST Assistant', label: item.name, functionName: item.name, operation: 'save' } } }] });
                    persist(); render();
                }));
                block.append(button('Изменить / исправить', () => {
                    input.value = `Исправь сохранённую функцию, сохрани имя. Предложи изменения, не запускай автоматически.\n${JSON.stringify(item)}`;
                    input.focus();
                }));
                if (item.hotkey) block.append(node('small', `Открыть функцию: ${item.hotkey}`));
                block.dataset.functionName = item.name;
                functions.append(block);
            }
        }

        async function sendMessage() {
            if (requestPending || actionPending || !input.value.trim()) return;
            if (hostDocument.body.dataset.generating === 'true') { status.textContent = 'Дождитесь конца ответа в RP-чате.'; return; }
            const limit = Number(length.value);
            if (!Number.isInteger(limit) || limit < 256 || limit > 8192) { status.textContent = 'Максимум токенов: целое число от 256 до 8192.'; return; }
            state.responseLength = limit;
            state.history.push({ role: 'user', content: input.value.trim() });
            activeAssistantChat(state).draft = '';
            input.value = '';
            requestPending = true;
            persist(); render();
            try {
                const reply = await requestAssistant(context(), state);
                state.history.push({ role: 'assistant', content: reply.message, warning: reply.warning,
                    actions: reply.actions.map(action => ({ action, status: 'pending' })) });
            } catch (error) {
                state.history.push({ role: 'assistant', content: `Не удалось получить ответ: ${error?.message || String(error)}. Проверьте текущее подключение и напишите «Повтори последний запрос».`, actions: [] });
            } finally {
                requestPending = false;
                persist();
                view?.render();
            }
        }
        input.addEventListener('keydown', event => {
            if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); void sendMessage(); }
        });
    }

    // A page reload can interrupt an in-flight mutation; don't offer an automatic retry.
    for (const entry of allAssistantEntries(state)) {
        for (const proposal of entry.actions ?? []) {
            if (proposal.status === 'applying') {
                proposal.status = 'failed';
                proposal.result = 'Страница закрылась во время применения. Проверьте результат перед повторным запросом.';
            }
        }
    }
}
