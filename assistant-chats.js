export function ensureAssistantChats(state) {
    if (Object.getOwnPropertyDescriptor(state, 'history')?.get) return;
    const legacy = state.history ?? [];
    state.chats ??= [{ id: crypto.randomUUID(), name: 'Основной чат', history: legacy }];
    if (!state.chats.length) state.chats.push({ id: crypto.randomUUID(), name: 'Новый чат', history: [] });
    if (!state.chats.some(chat => chat.id === state.activeChatId)) state.activeChatId = state.chats[0].id;
    delete state.history;
    Object.defineProperty(state, 'history', {
        configurable: true, enumerable: false,
        get: () => activeAssistantChat(state).history,
        set: value => { activeAssistantChat(state).history = value; },
    });
}
export function activeAssistantChat(state) { return state.chats.find(chat => chat.id === state.activeChatId) ?? state.chats[0]; }
export function newAssistantChat(state, name = 'Новый чат') {
    const chat = { id: crypto.randomUUID(), name, history: [] };
    state.chats.push(chat); state.activeChatId = chat.id;
    return chat;
}
export function deleteAssistantChat(state, id) {
    state.chats = state.chats.filter(chat => chat.id !== id);
    if (!state.chats.length) newAssistantChat(state);
    if (!state.chats.some(chat => chat.id === state.activeChatId)) state.activeChatId = state.chats[0].id;
}
export function allAssistantEntries(state) { return state.chats ? state.chats.flatMap(chat => chat.history) : state.history ?? []; }
