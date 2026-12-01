const PRIVATE_KEY = /(?:api.?key|password|secret|authorization|credential|access.?token|refresh.?token|csrf|headers|^token$|cookie)/i;
export function redact(value, depth = 0, seen = new WeakSet()) {
    if (depth > 20) return '[глубина ограничена]';
    if (typeof value === 'string') {
        if (/^https?:\/\//i.test(value)) {
            try {
                const url = new URL(value); url.username = ''; url.password = '';
                for (const key of [...url.searchParams.keys()]) if (PRIVATE_KEY.test(key)) url.searchParams.set(key, '[скрыто]');
                return url.href;
            } catch { /* plain string */ }
        }
        return value.replace(/Bearer\s+[\w.+\/=:-]+/gi, 'Bearer [скрыто]');
    }
    if (!value || typeof value !== 'object') return typeof value === 'function' ? undefined : value;
    if (seen.has(value)) return '[повторная ссылка]';
    seen.add(value);
    const result = Array.isArray(value) ? value.map(item => redact(item, depth + 1, seen)) : Object.fromEntries(Object.entries(value)
        .filter(([key]) => !['stcb_assistant', '__proto__', 'constructor', 'prototype'].includes(key))
        .map(([key, item]) => [key, PRIVATE_KEY.test(key) ? '[скрыто]' : redact(item, depth + 1, seen)]));
    seen.delete(value);
    return result;
}
export function boundedData(value, max = 50000) {
    const data = redact(value);
    const json = JSON.stringify(data ?? null);
    return json.length <= max ? data : { truncated: true, characters: json.length, excerpt: json.slice(0, max), note: 'Запросите конкретный ресурс или другую страницу данных.' };
}
export async function postST(context, path, body, fetcher = fetch) {
    const response = await fetcher(path, { method: 'POST', headers: context.getRequestHeaders(), body: JSON.stringify(body) });
    if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
    const data = await response.json();
    if (data?.error) throw new Error(`${path}: ${typeof data.error === 'string' ? data.error : 'ошибка сервера'}`);
    return data;
}
export function assistantSnapshot(context) {
    const character = context.characters?.[context.characterId];
    return boundedData({
        current: { avatar: character?.avatar, chatId: context.chatId, character, persona: context.name1 },
        characters: context.characters?.map(item => ({ avatar: item.avatar, name: item.name, tags: item.tags })),
        chat: context.chat?.slice(-30), chatTotal: context.chat?.length,
        prompts: { extensionPrompts: context.extensionPrompts, chatMetadata: context.chatMetadata, powerUser: context.powerUserSettings },
        generation: { api: context.mainApi, chatCompletion: context.chatCompletionSettings, textCompletion: context.textCompletionSettings },
        tags: context.tags, tagMap: context.tagMap,
        extensions: context.extensionSettings,
        lorebooks: context.worldInfo, tokenizer: typeof context.getTokenizerModel === 'function' ? context.getTokenizerModel() : undefined,
    }, 60000);
}

export async function stModule(name, context) {
    if (context.assistantModules?.[name]) return context.assistantModules[name];
    const paths = { main: '../../../../script.js', tags: '../../../../scripts/tags.js', world: '../../../../scripts/world-info.js', quickReply: '../../../../scripts/extensions/quick-reply/index.js', slash: '../../../../scripts/slash-commands/SlashCommandScope.js' };
    if (!paths[name]) throw new Error('Неизвестный модуль');
    return import(new URL(paths[name], import.meta.url).href);
}
export async function quickReplyAPI(context) {
    const api = (await stModule('quickReply', context)).quickReplyApi;
    if (!api) throw new Error('Quick Reply недоступен. Включите штатное расширение Quick Reply.');
    return api;
}

export const READ_KINDS = ['snapshot', 'settings', 'character', 'chats', 'chat', 'lorebooks', 'lorebook', 'presets', 'preset', 'quickReplies', 'tokens'];
export async function readAssistantResource(request, context, fetcher = fetch) {
    if (!request || !READ_KINDS.includes(request.kind)) throw new Error('Неизвестный запрос чтения.');
    let value;
    switch (request.kind) {
        case 'snapshot': value = assistantSnapshot(context); break;
        case 'settings': {
            const data = await postST(context, '/api/settings/get', {}, fetcher);
            const settings = typeof data.settings === 'string' ? JSON.parse(data.settings) : data.settings;
            value = request.section ? settings?.[request.section] : { settings, world_names: data.world_names, quickReplyPresets: data.quickReplyPresets };
            break;
        }
        case 'character': value = await postST(context, '/api/characters/get', { avatar_url: request.avatar }, fetcher); break;
        case 'chats': value = await postST(context, '/api/characters/chats', { avatar_url: request.avatar, metadata: true }, fetcher); break;
        case 'chat': {
            const data = await postST(context, '/api/chats/get', { avatar_url: request.avatar, file_name: request.name }, fetcher);
            const offset = Math.max(0, Number(request.offset) || 0);
            value = { total: data.length, offset, messages: data.slice(offset, offset + 40) }; break;
        }
        case 'lorebooks': value = (await stModule('world', context)).world_names; break;
        case 'lorebook': value = await context.loadWorldInfo(request.name); break;
        case 'presets': {
            const manager = context.getPresetManager(request.api ?? context.mainApi);
            value = { selected: manager.getSelectedPresetName(), names: manager.getPresetList().preset_names }; break;
        }
        case 'preset': value = context.getPresetManager(request.api ?? context.mainApi).getCompletionPresetByName(request.name); break;
        case 'quickReplies': {
            const api = await quickReplyAPI(context);
            value = request.name ? api.getSetByName(request.name)?.qrList.map(qr => ({ id: qr.id, label: qr.label, message: qr.message, title: qr.title })) : api.listSets(); break;
        }
        case 'tokens': value = { count: await context.getTokenCountAsync(String(request.text ?? '')), tokenizer: context.getTokenizerModel?.() }; break;
    }
    if (value === undefined || value === null) throw new Error('Данные не найдены или недоступны в этой версии ST.');
    value = redact(value);
    if (Array.isArray(request.path)) {
        for (const key of request.path) {
            if (!value || !Object.hasOwn(value, key) || ['__proto__', 'prototype', 'constructor'].includes(key)) throw new Error('Путь данных не найден.');
            value = value[key];
        }
    }
    const json = JSON.stringify(value);
    if (json.length > 10000) {
        const offset = Math.max(0, Math.floor(Number(request.charOffset) || 0));
        return { totalCharacters: json.length, charOffset: offset, nextCharOffset: offset + 10000 < json.length ? offset + 10000 : null, excerpt: json.slice(offset, offset + 10000), note: 'Страница JSON; продолжение — тот же запрос с charOffset:nextCharOffset. path — массив ключей для выбора раздела.' };
    }
    return value;
}
