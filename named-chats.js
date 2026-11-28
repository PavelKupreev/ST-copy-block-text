export const NAME_KEY = 'stcb_chat_name';
export const NAME_OWNER_KEY = 'stcb_chat_name_owner';

export function chatTitle(metadata, chatId) {
    // Branches copy metadata. A title belongs only to the chat explicitly named.
    if (metadata?.[NAME_OWNER_KEY] !== undefined) {
        if (metadata[NAME_OWNER_KEY] !== chatId) return '';
    } else if (metadata?.main_chat) {
        // Legacy branches have no provenance: never present inherited titles.
        return '';
    }
    return typeof metadata?.[NAME_KEY] === 'string' ? metadata[NAME_KEY].trim() : '';
}

export function namedChats(data) {
    if (!data || typeof data !== 'object' || data.error) throw new Error('Не удалось загрузить чаты персонажа.');
    return Object.values(data)
        .filter(chat => typeof chat?.file_name === 'string')
        .map(chat => ({
            id: chat.file_name.replace(/\.jsonl$/, ''),
            title: chatTitle(chat.chat_metadata, chat.file_name.replace(/\.jsonl$/, '')),
            preview: typeof chat.mes === 'string' ? chat.mes : '',
        }))
        .filter(chat => chat.title)
        .sort((a, b) => a.title.localeCompare(b.title, 'ru', { numeric: true }));
}

export async function fetchCharacterChats(context, avatar, fetcher = fetch) {
    const response = await fetcher('/api/characters/chats', {
        method: 'POST',
        headers: context.getRequestHeaders(),
        body: JSON.stringify({ avatar_url: avatar, metadata: true }),
    });
    if (!response.ok) throw new Error(`Не удалось загрузить чаты (HTTP ${response.status}).`);
    const data = await response.json();
    if (!data || typeof data !== 'object' || data.error) throw new Error('Не удалось загрузить чаты персонажа.');
    return Object.values(data);
}

function selection() {
    const context = SillyTavern.getContext();
    const character = context.characters[context.characterId];
    if (context.groupId || !character?.avatar || !context.chatId) return null;
    return { context, avatar: character.avatar, characterName: character.name, id: context.chatId };
}

function sameSelection(selected) {
    const current = selection();
    return current?.avatar === selected.avatar && current?.id === selected.id;
}

function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
}

function button(text, handler) {
    const node = element('button', text, 'menu_button');
    node.type = 'button';
    node.addEventListener('click', handler);
    return node;
}

export function initializeNamedChats() {
    if (document.querySelector('#stcb-named-chats-menu')) return;
    const anchor = document.querySelector('#option_select_chat');
    if (!anchor) return;
    let activeDialog;
    const context = SillyTavern.getContext();
    const events = context.eventTypes ?? context.event_types;

    function busyReason() {
        // ST sets/clears this in deactivateSendButtons/activateSendButtons.
        // GENERATION_STARTED also fires for dry runs and early-aborted requests;
        // neither that event nor a retained streamingProcessor proves activity.
        if (document.body.dataset.generating === 'true') return 'Дождитесь конца генерации.';
        const editing = [...document.querySelectorAll('#chat .edit_textarea')].some(editor => {
            for (let node = editor; node; node = node.parentElement) {
                const style = document.defaultView.getComputedStyle(node);
                if (node.hidden || style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false;
            }
            return true;
        });
        return editing ? 'Завершите редактирование сообщения.' : '';
    }

    function createDialog(title) {
        activeDialog?.close();
        const dialog = element('dialog', '', 'stcb-dialog');
        const heading = element('h3', title);
        heading.id = 'stcb-dialog-title';
        dialog.setAttribute('aria-labelledby', heading.id);
        const close = button('Закрыть', () => dialog.close());
        const header = element('div', '', 'stcb-dialog-header');
        header.append(heading, close);
        dialog.append(header);
        dialog.addEventListener('close', () => {
            dialog.remove();
            if (activeDialog === dialog) activeDialog = null;
        });
        document.body.append(dialog);
        activeDialog = dialog;
        return dialog;
    }

    function unavailable() {
        const dialog = createDialog('Названные чаты');
        dialog.append(element('p', 'Сначала откройте чат персонажа. Групповые чаты здесь не отображаются.'));
        dialog.showModal();
    }

    function editName() {
        const selected = selection();
        if (!selected) return unavailable();
        const dialog = createDialog('Название текущего чата');
        dialog.append(element('p', selected.characterName));
        const label = element('label', 'Имя чата');
        const input = element('input', '', 'text_pole');
        input.type = 'text';
        input.maxLength = 160;
        input.value = chatTitle(selected.context.chatMetadata, selected.id);
        input.placeholder = 'Например: Поездка к морю';
        label.append(input);
        const status = element('p');
        status.setAttribute('role', 'status');
        const actions = element('div', '', 'stcb-name-actions');
        const save = button('Сохранить', () => persist(false));
        const remove = button('Убрать имя', () => persist(true));
        actions.append(save, remove);
        dialog.append(label, element('small', 'Без имени чат не показывается в списке «Все названные чаты».'), actions, status);
        let saving = false;
        async function persist(clear) {
            if (saving) return;
            if (!sameSelection(selected)) {
                status.textContent = 'Открытый чат изменился. Откройте это окно заново.';
                return;
            }
            const blockedReason = busyReason();
            if (blockedReason) {
                status.textContent = blockedReason;
                return;
            }
            const title = clear ? '' : input.value.trim();
            if (!clear && !title) {
                status.textContent = 'Введите имя или нажмите «Убрать имя».';
                return;
            }
            saving = true;
            save.disabled = remove.disabled = input.disabled = true;
            status.textContent = 'Сохраняем…';
            const current = SillyTavern.getContext();
            const metadata = current.chatMetadata;
            const previous = metadata[NAME_KEY];
            const previousOwner = metadata[NAME_OWNER_KEY];
            if (title) {
                metadata[NAME_KEY] = title;
                metadata[NAME_OWNER_KEY] = selected.id;
            } else {
                delete metadata[NAME_KEY];
                delete metadata[NAME_OWNER_KEY];
            }
            try {
                await current.saveMetadata();
                // ST can swallow save errors: read back before reporting success.
                const chats = await fetchCharacterChats(current, selected.avatar);
                const saved = chats.find(chat => chat.file_name === `${selected.id}.jsonl`);
                if (!saved || chatTitle(saved.chat_metadata, selected.id) !== title) {
                    throw new Error('Сохранение имени не подтверждено. Повторите попытку.');
                }
                updateCard();
                dialog.close();
            } catch (error) {
                if (previous === undefined) delete metadata[NAME_KEY];
                else metadata[NAME_KEY] = previous;
                if (previousOwner === undefined) delete metadata[NAME_OWNER_KEY];
                else metadata[NAME_OWNER_KEY] = previousOwner;
                status.textContent = error.message;
            } finally {
                saving = false;
                save.disabled = remove.disabled = input.disabled = false;
            }
        }
        input.addEventListener('keydown', event => {
            if (event.key === 'Enter') {
                event.preventDefault();
                void persist(false);
            }
        });
        dialog.showModal();
        input.focus();
    }

    async function showList() {
        const selected = selection();
        if (!selected) return unavailable();
        const dialog = createDialog('Все названные чаты');
        dialog.append(element('p', selected.characterName));
        const search = element('input', '', 'text_pole');
        search.type = 'search';
        search.placeholder = 'Поиск по имени';
        search.setAttribute('aria-label', 'Поиск по имени чата');
        const status = element('p', 'Загружаем…');
        status.setAttribute('role', 'status');
        const list = element('div', '', 'stcb-named-list');
        const nameCurrent = button('Назвать текущий чат', editName);
        dialog.append(search, nameCurrent, status, list);
        dialog.showModal();
        let chats = [];
        let opening = false;
        function draw() {
            list.replaceChildren();
            const query = search.value.trim().toLocaleLowerCase();
            const filtered = chats.filter(chat => chat.title.toLocaleLowerCase().includes(query));
            status.textContent = !chats.length
                ? 'Названных чатов пока нет. Задайте имя текущему чату.'
                : !filtered.length ? 'Ничего не найдено.' : `Чатов: ${filtered.length}`;
            for (const chat of filtered) {
                const row = button('', async () => {
                    if (opening) return;
                    if (!sameSelection(selected)) {
                        status.textContent = 'Открытый чат изменился. Откройте список заново.';
                        return;
                    }
                    const blockedReason = busyReason();
                    if (blockedReason) {
                        status.textContent = blockedReason;
                        return;
                    }
                    if (chat.id === selected.id) return dialog.close();
                    opening = true;
                    search.disabled = nameCurrent.disabled = true;
                    list.querySelectorAll('button').forEach(node => node.disabled = true);
                    status.textContent = 'Открываем…';
                    try {
                        await SillyTavern.getContext().saveChat();
                        const available = await fetchCharacterChats(SillyTavern.getContext(), selected.avatar);
                        if (!sameSelection(selected)) throw new Error('Открытый чат изменился. Откройте список заново.');
                        if (!available.some(item => item.file_name === `${chat.id}.jsonl`)) throw new Error('Этот чат уже удалён. Обновите список.');
                        await SillyTavern.getContext().openCharacterChat(chat.id);
                        dialog.close();
                    } catch (error) {
                        status.textContent = `Не удалось открыть чат: ${error.message}`;
                    } finally {
                        opening = false;
                        search.disabled = nameCurrent.disabled = false;
                        list.querySelectorAll('button').forEach(node => node.disabled = false);
                    }
                });
                row.classList.add('stcb-named-row');
                row.append(element('strong', chat.title));
                if (chat.id === selected.id) row.append(element('small', 'Текущий чат'));
                row.append(element('small', chat.id, 'stcb-chat-id'));
                if (chat.preview) row.append(element('span', chat.preview.slice(0, 180), 'stcb-chat-preview'));
                list.append(row);
            }
        }
        search.addEventListener('input', draw);
        try {
            chats = namedChats(await fetchCharacterChats(selected.context, selected.avatar));
            if (dialog.open) draw();
        } catch (error) {
            status.textContent = error.message;
        }
    }

    function menuItem(id, title, icon, action) {
        const item = element('a');
        item.id = id;
        item.tabIndex = 0;
        item.setAttribute('role', 'button');
        item.append(element('i', '', `fa-lg fa-solid ${icon}`), element('span', title));
        item.addEventListener('click', () => { void action(); });
        item.addEventListener('keydown', event => {
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                item.click();
            }
        });
        return item;
    }
    const rename = menuItem('stcb-name-chat-menu', 'Назвать текущий чат', 'fa-pen', editName);
    const all = menuItem('stcb-named-chats-menu', 'Все названные чаты', 'fa-bookmark', showList);
    anchor.after(rename, all);

    const card = element('div', '', 'stcb-card-naming');
    const currentName = element('span');
    card.append(currentName, button('Назвать чат', editName), button('Все названные чаты', showList));
    document.querySelector('#hidden-divs')?.before(card);
    function updateCard() {
        const current = selection();
        card.hidden = !current;
        currentName.textContent = current ? `Имя чата: ${chatTitle(current.context.chatMetadata, current.id) || 'не задано'}` : '';
    }
    if (events.CHAT_CHANGED) context.eventSource.on(events.CHAT_CHANGED, () => {
        activeDialog?.close();
        updateCard();
    });
    if (events.CHAT_RENAMED) context.eventSource.on(events.CHAT_RENAMED, async data => {
        const current = selection();
        if (!current || data.groupId || data.avatarId !== current.avatar) return;
        const oldId = data.oldFileName?.replace(/\.jsonl$/, '');
        const newId = data.newFileName?.replace(/\.jsonl$/, '');
        if (current.id !== newId || current.context.chatMetadata[NAME_OWNER_KEY] !== oldId) return;
        current.context.chatMetadata[NAME_OWNER_KEY] = newId;
        await current.context.saveMetadata();
        updateCard();
    });
    updateCard();
}
