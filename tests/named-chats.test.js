import test from 'node:test';
import assert from 'node:assert/strict';
import { NAME_KEY, NAME_OWNER_KEY, chatTitle, namedChats, fetchCharacterChats } from '../named-chats.js';

test('copied metadata does not name a branch or grandchild; explicit branch names work', () => {
    const parent = { [NAME_KEY]: 'Родитель', [NAME_OWNER_KEY]: 'parent' };
    const child = { ...parent, main_chat: 'parent' };
    assert.equal(chatTitle(parent, 'parent'), 'Родитель');
    assert.equal(chatTitle(child, 'child'), '');
    child[NAME_KEY] = 'Своя история';
    child[NAME_OWNER_KEY] = 'child';
    assert.equal(chatTitle(child, 'child'), 'Своя история');
    assert.equal(chatTitle({ ...child, main_chat: 'child' }, 'grandchild'), '');
    assert.equal(chatTitle(parent, 'copy'), '');
    assert.deepEqual(namedChats([
        { file_name: 'parent.jsonl', chat_metadata: parent },
        { file_name: 'child.jsonl', chat_metadata: child },
        { file_name: 'grandchild.jsonl', chat_metadata: { ...child, main_chat: 'child' } },
    ]).map(chat => chat.id).sort(), ['child', 'parent']);
});

test('legacy root keeps its name, legacy branch inheritance is hidden', () => {
    const legacy = { [NAME_KEY]: 'Старое имя' };
    assert.equal(chatTitle(legacy, 'parent'), 'Старое имя');
    assert.equal(chatTitle({ ...legacy, main_chat: 'parent' }, 'branch'), '');
});

test('only explicitly named chats appear; default filenames are not names', () => {
    assert.deepEqual(namedChats([
        { file_name: 'automatic.jsonl', chat_metadata: {} },
        { file_name: 'old manual name.jsonl' },
        { file_name: 'blank.jsonl', chat_metadata: { [NAME_KEY]: '  ' } },
        { file_name: 'named.jsonl', chat_metadata: { [NAME_KEY]: '  Мой сюжет  ' }, mes: 'Привет' },
    ]), [{ id: 'named', title: 'Мой сюжет', preview: 'Привет' }]);
});

test('duplicate display names remain independently selectable; strip only final extension', () => {
    const chats = namedChats(['a.jsonl.backup.jsonl', 'b.jsonl'].map(file_name => ({
        file_name, chat_metadata: { [NAME_KEY]: 'Одинаковое имя' },
    })));
    assert.deepEqual(chats.map(chat => chat.id), ['a.jsonl.backup', 'b']);
    assert.equal(chats.length, 2);
});

test('malformed metadata does not count as a title, HTML stays literal', () => {
    assert.equal(chatTitle({ [NAME_KEY]: { title: 'bad' } }), '');
    assert.equal(chatTitle({ [NAME_KEY]: '<img src=x onerror=alert(1)>' }), '<img src=x onerror=alert(1)>');
    assert.throws(() => namedChats({ error: true }));
});

test('request is scoped to avatar and asks for metadata with ST headers', async () => {
    let request;
    const result = await fetchCharacterChats({ getRequestHeaders: () => ({ 'X-CSRF-Token': 'test' }) }, 'Alice.png', async (url, options) => {
        request = { url, options };
        return { ok: true, json: async () => ({ 0: { file_name: 'story.jsonl' } }) };
    });
    assert.equal(request.url, '/api/characters/chats');
    assert.deepEqual(JSON.parse(request.options.body), { avatar_url: 'Alice.png', metadata: true });
    assert.equal(request.options.headers['X-CSRF-Token'], 'test');
    assert.deepEqual(result, [{ file_name: 'story.jsonl' }]);
});

test('server errors are not presented as an empty list', async () => {
    const context = { getRequestHeaders: () => ({}) };
    await assert.rejects(fetchCharacterChats(context, 'Alice.png', async () => ({ ok: false, status: 403 })), /403/);
    await assert.rejects(fetchCharacterChats(context, 'Alice.png', async () => ({ ok: true, json: async () => ({ error: true }) })), /Не удалось/);
});
