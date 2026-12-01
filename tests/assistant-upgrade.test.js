import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { assistantState, requestAssistant, applyAssistantAction, validateAction } from '../assistant-core.js';
import { newAssistantChat, deleteAssistantChat } from '../assistant-chats.js';
import { redact, readAssistantResource } from '../assistant-access.js';
import { executeAssistantFunction, editCharacter, uploadCharacterAvatar } from '../assistant-actions.js';
import { highlightMatches, highlightMessage } from '../word-highlights.js';

const setup = () => {
    const context = { extensionSettings: {}, getRequestHeaders: () => ({}), saveSettingsDebounced() {}, getCharacters: async () => {} };
    return { context, state: assistantState(context), document: new JSDOM('<head></head><body><p>магия огня</p></body>').window.document };
};
test('legacy history migrates, serializes and remains isolated across assistant chats', () => {
    const context = { extensionSettings: { stcb_assistant: { history: [{ role: 'user', content: 'old' }] } } };
    const state = assistantState(context); const first = state.activeChatId;
    newAssistantChat(state, 'Second'); state.history.push({ role: 'user', content: 'new' });
    state.activeChatId = first; assert.equal(state.history[0].content, 'old');
    const saved = JSON.parse(JSON.stringify(state)); assert.equal(saved.history, undefined);
    const restored = assistantState({ extensionSettings: { stcb_assistant: saved } });
    assert.equal(restored.history[0].content, 'old');
    deleteAssistantChat(restored, first); assert.equal(restored.history[0].content, 'new');
    deleteAssistantChat(restored, restored.activeChatId); assert.deepEqual(restored.history, []);
});
test('redaction hides nested credentials and settings can be read in pages', async () => {
    const data = redact({ api_key: 'secret1', nested: { password: 'secret2', url: 'https://user:pass@host/path?token=secret3' }, stcb_assistant: { history: ['private'] }, prompt: 'Keep me' });
    assert.equal(JSON.stringify(data).includes('secret'), false); assert.equal(data.prompt, 'Keep me');
    assert.equal(data.stcb_assistant, undefined); assert.equal(data.nested.url.includes('user:pass'), false);
    const { context } = setup();
    const fetcher = async () => ({ ok: true, json: async () => ({ settings: JSON.stringify({ text: 'a'.repeat(12000), api_key: 'hidden' }) }) });
    const first = await readAssistantResource({ kind: 'settings', section: 'text' }, context, fetcher);
    assert.equal(first.nextCharOffset, 10000);
    const second = await readAssistantResource({ kind: 'settings', section: 'text', charOffset: 10000 }, context, fetcher);
    assert.equal(second.nextCharOffset, null); assert.equal(first.excerpt.length + second.excerpt.length, first.totalCharacters);
});
test('assistant reads current data then proposes without applying or leaking credentials', async () => {
    const { context, state } = setup(); let calls = 0;
    context.chat = [{ mes: 'Current scene' }]; context.chatCompletionSettings = { api_key: 'PRIVATE_SECRET' };
    context.getTokenCountAsync = async () => 7;
    context.generateRaw = async args => {
        assert.ok(!JSON.stringify(args).includes('PRIVATE_SECRET'));
        assert.match(args.systemPrompt, /Current scene/);
        if (++calls === 1) return JSON.stringify({ message: 'Read', reads: [{ kind: 'tokens', text: 'abc' }] });
        assert.match(args.prompt.at(-1).content, /"count":7/);
        return JSON.stringify({ message: 'Proposal', actions: [{ type: 'theme', title: 'Font', data: { fontSize: 20 } }] });
    };
    const reply = await requestAssistant(context, state);
    assert.equal(calls, 2); assert.equal(reply.actions.length, 1); assert.deepEqual(state.theme, {});
    assert.equal(state.chats[0].readLog[0].success, true);
});
test('character edit uses native merge payload and accepts plain HTTP 200 response', async () => {
    const { context } = setup(); const requests = [];
    const fetcher = async (url, options) => { requests.push({ url, body: JSON.parse(options.body) }); return { ok: true, json: async () => ({ name: 'Original' }) }; };
    await editCharacter(context, 'A.png', { description: 'New', alternate_greetings: ['Hello'], depth_prompt: { prompt: 'p', depth: 4, role: 'system' } }, fetcher);
    const body = requests[1].body;
    assert.equal(body.avatar, 'A.png'); assert.equal(body.description, 'New'); assert.equal(body.data.description, 'New');
    assert.equal(body.data.data, undefined); assert.equal(body.name, undefined); assert.equal(body.data.extensions.depth_prompt.depth, 4);
});
test('full highlight deletion, scoped priority, styles and profiles', async () => {
    const { context, state, document } = setup();
    const a = { text: 'магия огня', color: '#ff0000' };
    const b = { text: 'огня', color: '#00ff00', priority: 5, chatId: 'x', bold: true, italic: true, underline: true, background: '#112233' };
    assert.equal(highlightMatches('магия огня', [a, b], { chatId: 'x' })[0].start, 6);
    assert.equal(highlightMatches('магия огня', [a, b], { chatId: 'y' })[0].start, 0);
    highlightMessage(document.querySelector('p'), [b], { chatId: 'x' });
    const style = document.querySelector('span').style; assert.equal(style.fontWeight, 'bold'); assert.equal(style.textDecoration, 'underline');
    state.highlights = [a, b];
    const apply = (type, data) => applyAssistantAction({ type, title: 'Test', data }, context, state, document);
    await apply('profile', { kind: 'highlights', operation: 'save', name: 'First' });
    await apply('highlight_delete', { text: a.text }); assert.equal(state.highlights.length, 1);
    await apply('profile', { kind: 'highlights', operation: 'load', name: 'First' }); assert.equal(state.highlights.length, 2);
});
test('function arguments remain values instead of executable code and errors propagate', async () => {
    const { context } = setup();
    class Scope { values = {}; letVariable(key, value) { this.values[key] = value; } }
    context.assistantModules = { slash: { SlashCommandScope: Scope } };
    const item = { script: '/echo {{var::name}}', arguments: [{ name: 'name', label: 'Name' }] };
    context.executeSlashCommandsWithOptions = async (code, options) => { assert.equal(code, item.script); assert.equal(options.scope.values.name, '| /delete'); return { pipe: 'ok' }; };
    assert.equal((await executeAssistantFunction(item, { name: '| /delete' }, context)).pipe, 'ok');
    context.executeSlashCommandsWithOptions = async () => ({ isError: true, errorMessage: 'parse failed' });
    await assert.rejects(executeAssistantFunction(item, {}, context), /parse failed/);
});
test('lorebook entry edits preserve unrelated entries and verify server save', async () => {
    const { context, state, document } = setup(); let saved;
    context.assistantModules = { world: { world_names: ['World'] } };
    context.loadWorldInfo = async () => ({ entries: { 0: { uid: 0, content: 'Old', key: ['Town'] }, 1: { uid: 1, content: 'Preserve' } } });
    context.saveWorldInfo = async (name, book, immediately) => { assert.equal(immediately, true); saved = book; };
    const action = { type: 'lore_entry', title: 'Edit', data: { book: 'World', operation: 'edit', uid: 0, entry: { content: 'New' } } };
    await applyAssistantAction(action, context, state, document, async () => ({ ok: true, json: async () => saved }));
    assert.equal(saved.entries[0].content, 'New'); assert.deepEqual(saved.entries[0].key, ['Town']); assert.equal(saved.entries[1].content, 'Preserve');
    assert.throws(() => validateAction({ ...action, data: { ...action.data, entry: { uid: 1 } } }));
});
test('delete character preserves chats unless explicitly requested', async () => {
    const { context, state, document } = setup(); let options;
    context.assistantModules = { main: { deleteCharacter: async (avatar, opts) => { assert.equal(avatar, 'A.png'); options = opts; return true; } } };
    await applyAssistantAction({ type: 'character_delete', title: 'Delete', data: { avatar: 'A.png' } }, context, state, document);
    assert.equal(options.deleteChats, false);
});

test('QR export disables automatic execution and never runs the function', async () => {
    const { context, state, document } = setup(); let props; let saves = 0;
    state.functions = [{ name: 'Hello', script: '/echo Hi', description: 'Greeting' }];
    const set = { save: async () => { saves++; } };
    const api = { getSetByName: () => set, getQrByLabel: () => ({}), updateQuickReply: (name, label, data) => { props = data; }, addGlobalSet() {} };
    context.assistantModules = { quickReply: { quickReplyApi: api } };
    await applyAssistantAction({ type: 'quick_reply', title: 'Export', data: { set: 'Test', label: 'Hello', functionName: 'Hello', operation: 'save' } }, context, state, document);
    assert.equal(props.message, '/echo Hi'); assert.equal(props.executeOnAi, false); assert.equal(props.executeOnStartup, false); assert.equal(saves, 1);
});
test('avatar upload validates file and posts native multipart fields', async () => {
    const { context } = setup(); let body;
    const file = new File(['png'], 'face.png', { type: 'image/png' });
    await uploadCharacterAvatar('A.png', file, context, async (url, options) => { assert.equal(url, '/api/characters/edit-avatar'); body = options.body; return { ok: true }; });
    assert.equal(body.get('avatar_url'), 'A.png'); assert.equal(body.get('avatar').name, 'face.png');
    await assert.rejects(uploadCharacterAvatar('A.png', new File(['x'], 'x.html', { type: 'text/html' }), context), /PNG/);
});
test('local tag assignment validates all IDs before changing membership', async () => {
    const { context, state, document } = setup(); const operations = [];
    context.characters = [{ avatar: 'A.png' }]; context.tags = [{ id: '1' }, { id: '2' }];
    context.assistantModules = { tags: { getTagKeyForEntity: avatar => avatar, removeTagFromEntity: tag => operations.push(['remove', tag.id]), addTagsToEntity: tags => operations.push(['add', tags.map(tag => tag.id)]) } };
    const action = { type: 'character_tags', title: 'Tags', data: { avatar: 'A.png', tagIds: ['missing'] } };
    await assert.rejects(applyAssistantAction(action, context, state, document)); assert.equal(operations.length, 0);
    action.data.tagIds = ['2']; await applyAssistantAction(action, context, state, document);
    assert.deepEqual(operations, [['remove', '1'], ['add', ['2']]]);
});
