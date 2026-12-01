import { postST, stModule, quickReplyAPI } from './assistant-access.js';
import { sameHighlightRule, notifyHighlights, validateHighlight, saveHighlight } from './word-highlights.js';

export const CARD_TEXT_FIELDS = ['name', 'description', 'personality', 'scenario', 'first_mes', 'mes_example', 'creator_notes', 'system_prompt', 'post_history_instructions', 'creator', 'character_version'];
export const EXTENDED_ACTIONS = ['character_edit', 'character_delete', 'character_avatar', 'character_tags', 'highlight_edit', 'highlight_delete', 'function_delete', 'lore_entry', 'lorebook_delete', 'lore_link', 'quick_reply', 'profile'];
export function objectKeys(value, allowed) {
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !allowed.includes(key))) throw new Error('Неизвестные поля или неверный формат параметров.');
}
function string(value, max = 200, empty = false) {
    if (typeof value !== 'string' || (!empty && !value.trim()) || value.length > max) throw new Error(`Ожидается текст длиной до ${max} символов.`);
}
function safeJSON(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Ожидается JSON-объект.');
    JSON.stringify(value, (key, item) => {
        if (['__proto__', 'constructor', 'prototype'].includes(key)) throw new Error('Недопустимое поле.');
        return item;
    });
}
export function validateCard(data, requireName = false) {
    objectKeys(data, [...CARD_TEXT_FIELDS, 'tags', 'alternate_greetings', 'character_book', 'depth_prompt', 'world', 'fav', 'talkativeness']);
    for (const key of CARD_TEXT_FIELDS) if (key in data) string(data[key], key === 'name' ? 100 : 30000, key !== 'name');
    if (requireName) string(data.name, 100);
    for (const key of ['tags', 'alternate_greetings']) if (key in data) {
        if (!Array.isArray(data[key]) || data[key].length > 100) throw new Error(`${key}: нужен массив строк (до 100).`);
        data[key].forEach(value => string(value, key === 'tags' ? 100 : 20000, true));
    }
    if ('character_book' in data) { safeJSON(data.character_book); if (!Array.isArray(data.character_book.entries)) throw new Error('character_book.entries: нужен массив записей Character Card V2.'); }
    if ('depth_prompt' in data) {
        objectKeys(data.depth_prompt, ['prompt', 'depth', 'role']); string(data.depth_prompt.prompt, 30000, true);
        if (!Number.isInteger(data.depth_prompt.depth) || data.depth_prompt.depth < 0 || data.depth_prompt.depth > 1000) throw new Error('Depth: целое число 0..1000.');
        if (!['system', 'user', 'assistant'].includes(data.depth_prompt.role)) throw new Error('Неверная роль depth prompt.');
    }
    if ('world' in data) string(data.world, 200, true);
    if ('fav' in data && typeof data.fav !== 'boolean') throw new Error('fav: boolean');
    if ('talkativeness' in data && (!Number.isFinite(data.talkativeness) || data.talkativeness < 0 || data.talkativeness > 1)) throw new Error('talkativeness: 0..1');
}
export function validateFunction(data) {
    objectKeys(data, ['name', 'description', 'script', 'arguments', 'hotkey']);
    string(data.name, 80); string(data.description, 1000, true); string(data.script, 20000);
    if (!data.script.trim().startsWith('/')) throw new Error('Нужен STscript, начинающийся с /.');
    if (data.arguments !== undefined) {
        if (!Array.isArray(data.arguments) || data.arguments.length > 10) throw new Error('Не более 10 аргументов.');
        const names = new Set();
        for (const arg of data.arguments) {
            objectKeys(arg, ['name', 'label', 'default']);
            if (typeof arg.name !== 'string' || !/^[a-zA-Z][a-zA-Z0-9_]{0,30}$/.test(arg.name) || names.has(arg.name)) throw new Error('Аргументы: уникальные латинские имена.');
            names.add(arg.name); string(arg.label, 100); string(arg.default ?? '', 4000, true);
        }
    }
    if (data.hotkey && !/^Ctrl\+Alt\+[A-Z0-9]$/.test(data.hotkey)) throw new Error('Хоткей: Ctrl+Alt+буква/цифра.');
}
export function validateExtended(type, data) {
    if (type === 'character_tags') {
        objectKeys(data, ['avatar', 'tagIds']); string(data.avatar);
        if (!Array.isArray(data.tagIds) || data.tagIds.length > 100) throw new Error('tagIds: массив существующих ID тегов/папок.');
        data.tagIds.forEach(id => string(id, 200));
    }
    if (type === 'character_edit') { objectKeys(data, ['avatar', 'changes']); string(data.avatar); validateCard(data.changes); }
    if (type === 'character_delete') {
        objectKeys(data, ['avatar', 'deleteChats']); string(data.avatar);
        if (data.deleteChats !== undefined && typeof data.deleteChats !== 'boolean') throw new Error('deleteChats: boolean');
    }
    if (type === 'character_avatar') { objectKeys(data, ['avatar']); string(data.avatar); }
    if (type === 'highlight_delete' || type === 'highlight_edit') {
        objectKeys(data, type === 'highlight_delete' ? ['text', 'regex'] : ['text', 'regex', 'replacement']); string(data.text);
        if (data.regex !== undefined && typeof data.regex !== 'boolean') throw new Error('regex: boolean');
        if (type === 'highlight_edit') validateHighlight(data.replacement);
    }
    if (type === 'function_delete') { objectKeys(data, ['name']); string(data.name, 80); }
    if (type === 'lore_entry') {
        objectKeys(data, ['book', 'operation', 'uid', 'entry', 'createBook']); string(data.book);
        if (!['create', 'edit', 'delete'].includes(data.operation)) throw new Error('operation: create/edit/delete');
        if (data.operation !== 'create' && (!Number.isInteger(data.uid) || data.uid < 0)) throw new Error('Нужен uid существующей записи.');
        if (data.createBook !== undefined && typeof data.createBook !== 'boolean') throw new Error('createBook: boolean');
        if (data.operation !== 'delete') {
            objectKeys(data.entry, ['key', 'keysecondary', 'comment', 'content', 'constant', 'selective', 'order', 'position', 'disable', 'depth', 'probability', 'useProbability']);
            for (const key of ['key', 'keysecondary']) if (key in data.entry) { if (!Array.isArray(data.entry[key])) throw new Error(`${key}: массив строк`); data.entry[key].forEach(value => string(value, 1000, true)); }
            for (const key of ['comment', 'content']) if (key in data.entry) string(data.entry[key], 30000, true);
            for (const key of ['constant', 'selective', 'disable', 'useProbability']) if (key in data.entry && typeof data.entry[key] !== 'boolean') throw new Error(`${key}: boolean`);
            for (const key of ['order', 'position', 'depth', 'probability']) if (key in data.entry && !Number.isFinite(data.entry[key])) throw new Error(`${key}: число`);
        }
    }
    if (type === 'lorebook_delete') { objectKeys(data, ['book']); string(data.book); }
    if (type === 'lore_link') { objectKeys(data, ['book', 'avatar']); string(data.book, 200, true); string(data.avatar); }
    if (type === 'quick_reply') {
        objectKeys(data, ['set', 'label', 'functionName', 'operation']); string(data.set); string(data.label); string(data.functionName ?? '', 80, data.operation === 'delete');
        if (!['save', 'delete'].includes(data.operation)) throw new Error('operation: save/delete');
    }
    if (type === 'profile') {
        objectKeys(data, ['kind', 'operation', 'name']); string(data.name, 80);
        if (!['theme', 'highlights'].includes(data.kind) || !['save', 'load', 'delete'].includes(data.operation)) throw new Error('Неверная операция профиля.');
    }
}

export function cardMerge(changes) {
    const data = {}; const extensions = {};
    for (const [key, value] of Object.entries(changes)) {
        if (['depth_prompt', 'world', 'fav', 'talkativeness'].includes(key)) extensions[key] = value;
        else data[key] = value;
    }
    if (Object.keys(extensions).length) data.extensions = extensions;
    const result = { data };
    for (const key of ['name', 'description', 'personality', 'scenario', 'first_mes', 'mes_example', 'tags', 'fav', 'talkativeness']) if (key in changes) result[key] = changes[key];
    return result;
}
export async function editCharacter(context, avatar, changes, fetcher = fetch) {
    // Stable avatar identity, not the character's mutable list index.
    await postST(context, '/api/characters/get', { avatar_url: avatar }, fetcher);
    const response = await fetcher('/api/characters/merge-attributes', { method: 'POST', headers: context.getRequestHeaders(), body: JSON.stringify({ avatar, ...cardMerge(changes) }) });
    if (!response.ok) throw new Error(`Изменение карточки: HTTP ${response.status}`);
    try { await context.getCharacters(); }
    catch { return `Карточка ${avatar} обновлена. Перезагрузите страницу для обновления списка.`; }
    return `Карточка ${avatar} обновлена.`;
}

export async function applyExtended(action, context, state, document, fetcher = fetch) {
    const { type, data } = action;
    if (type === 'character_tags') {
        const tags = await stModule('tags', context);
        const key = tags.getTagKeyForEntity(data.avatar);
        if (!key || !context.characters.some(character => character.avatar === data.avatar)) throw new Error('Карточка не найдена.');
        const selected = data.tagIds.map(id => context.tags.find(tag => tag.id === id));
        if (selected.some(tag => !tag)) throw new Error('Один из тегов/папок больше не существует.');
        for (const tag of context.tags) if (!data.tagIds.includes(tag.id)) tags.removeTagFromEntity(tag, key);
        tags.addTagsToEntity(selected, key);
        return 'Теги/папки персонажа обновлены.';
    }
    if (type === 'character_edit') return editCharacter(context, data.avatar, data.changes, fetcher);
    if (type === 'character_delete') {
        const main = await stModule('main', context);
        const deleted = await main.deleteCharacter(data.avatar, { deleteChats: data.deleteChats === true });
        if (!deleted) throw new Error('Карточка не удалена (возможно, операция отменена).');
        return `Удалён персонаж ${data.avatar}. ${data.deleteChats ? 'Его чаты также удалены.' : 'Файлы чатов сохранены.'}`;
    }
    if (type === 'character_avatar') throw new Error('Выберите файл изображения в предложении перед применением.');
    if (type.startsWith('highlight_')) {
        const index = state.highlights.findIndex(rule => sameHighlightRule(rule, data));
        if (index < 0) throw new Error('Правило не найдено.');
        const backup = structuredClone(state.highlights);
        state.highlights.splice(index, 1);
        try { if (type === 'highlight_edit') saveHighlight(state, data.replacement); }
        catch (error) { state.highlights = backup; throw error; }
        context.saveSettingsDebounced(); notifyHighlights(document);
        return type === 'highlight_delete' ? 'Правило удалено полностью.' : 'Правило изменено.';
    }
    if (type === 'function_delete') {
        if (!state.functions.some(item => item.name === data.name)) throw new Error('Функция не найдена.');
        state.functions = state.functions.filter(item => item.name !== data.name); context.saveSettingsDebounced(); return 'Функция удалена.';
    }
    if (type === 'lore_entry') {
        const world = await stModule('world', context);
        const exists = world.world_names.includes(data.book);
        if (!exists && !(data.createBook && data.operation === 'create')) throw new Error('Лорбук не найден. Для нового лорбука нужен createBook:true.');
        const book = exists ? structuredClone(await context.loadWorldInfo(data.book)) : { entries: {} };
        if (!book?.entries) throw new Error('Не удалось прочитать лорбук.');
        let uid = data.uid;
        if (data.operation === 'create') {
            const entry = world.createWorldInfoEntry(data.book, book);
            if (!entry) throw new Error('Не удалось выделить uid.');
            uid = entry.uid; Object.assign(entry, data.entry);
        } else {
            if (!book.entries[uid]) throw new Error('Запись uid не найдена.');
            if (data.operation === 'delete') delete book.entries[uid];
            else Object.assign(book.entries[uid], data.entry);
        }
        await context.saveWorldInfo(data.book, book, true);
        const verified = await postST(context, '/api/worldinfo/get', { name: data.book }, fetcher);
        if (JSON.stringify(verified.entries) !== JSON.stringify(book.entries)) throw new Error('Запись лорбука не подтверждена сервером.');
        await context.updateWorldInfoList?.();
        await context.reloadWorldInfoEditor?.(data.book, true);
        return `Лорбук «${data.book}», запись ${uid}: ${data.operation}.`;
    }
    if (type === 'lorebook_delete') {
        if (!await (await stModule('world', context)).deleteWorldInfo(data.book)) throw new Error('Лорбук не удалён.');
        return 'Лорбук удалён.';
    }
    if (type === 'lore_link') {
        if (data.book && !await context.loadWorldInfo(data.book)) throw new Error('Лорбук не найден.');
        return editCharacter(context, data.avatar, { world: data.book }, fetcher);
    }
    if (type === 'quick_reply') {
        const api = await quickReplyAPI(context);
        if (data.operation === 'delete') { api.deleteQuickReply(data.set, data.label); await api.getSetByName(data.set).save(); return 'Quick Reply удалён.'; }
        const item = state.functions.find(item => item.name === data.functionName);
        if (!item) throw new Error('Сначала сохраните функцию.');
        if (item.arguments?.length) throw new Error('Для Quick Reply используйте функцию без внешних полей аргументов или с /input внутри скрипта.');
        if (!api.getSetByName(data.set)) await api.createSet(data.set);
        const props = { message: item.script, title: item.description, showLabel: true, executeOnStartup: false, executeOnUser: false, executeOnAi: false, executeOnChatChange: false, executeOnGroupMemberDraft: false, executeOnNewChat: false, executeBeforeGeneration: false, automationId: '' };
        if (api.getQrByLabel(data.set, data.label)) api.updateQuickReply(data.set, data.label, props);
        else api.createQuickReply(data.set, data.label, props);
        await api.getSetByName(data.set).save();
        api.addGlobalSet(data.set, true);
        return 'Кнопка добавлена в Quick Reply. Если панель скрыта, включите Quick Reply в настройках ST.';
    }
    if (type === 'profile') {
        state.profiles ??= [];
        const index = state.profiles.findIndex(profile => profile.kind === data.kind && profile.name === data.name);
        if (data.operation === 'save') {
            const profile = { kind: data.kind, name: data.name, value: structuredClone(data.kind === 'theme' ? state.theme : state.highlights) };
            if (index < 0) state.profiles.push(profile); else state.profiles[index] = profile;
        } else {
            if (index < 0) throw new Error('Профиль не найден.');
            if (data.operation === 'delete') state.profiles.splice(index, 1);
            else if (data.kind === 'theme') { state.previousTheme = structuredClone(state.theme); state.theme = structuredClone(state.profiles[index].value); }
            else { state.highlights = structuredClone(state.profiles[index].value); notifyHighlights(document); }
        }
        context.saveSettingsDebounced(); return `Профиль «${data.name}»: ${data.operation}.`;
    }
    throw new Error('Действие не поддерживается.');
}

export async function uploadCharacterAvatar(avatar, file, context, fetcher = fetch) {
    if (!file || !/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > 10 * 1024 * 1024) throw new Error('Выберите PNG/JPEG/WebP до 10 МБ.');
    const form = new FormData(); form.set('avatar_url', avatar); form.set('avatar', file, file.name);
    const response = await fetcher('/api/characters/edit-avatar', { method: 'POST', headers: context.getRequestHeaders({ omitContentType: true }), body: form });
    if (!response.ok) throw new Error(`Аватар: HTTP ${response.status}`);
    await context.getCharacters(); return `Аватар ${avatar} обновлён.`;
}

export async function executeAssistantFunction(item, values, context) {
    const options = { handleParserErrors: false, handleExecutionErrors: false };
    if (item.arguments?.length) {
        const { SlashCommandScope } = await stModule('slash', context);
        options.scope = new SlashCommandScope();
        for (const arg of item.arguments) options.scope.letVariable(arg.name, String(values[arg.name] ?? arg.default ?? ''));
    }
    const result = await context.executeSlashCommandsWithOptions(item.script, options);
    if (result?.isError || result?.isAborted) throw new Error(result.errorMessage || result.abortReason || 'Выполнение прервано.');
    return result;
}
