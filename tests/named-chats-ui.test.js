import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { NAME_KEY, NAME_OWNER_KEY, initializeNamedChats } from '../named-chats.js';

async function setup(t) {
    const dom = new JSDOM('<body><div><a id="option_select_chat">Все чаты</a></div><form><div id="hidden-divs"></div></form></body>');
    const events = new Map();
    const stored = [{ file_name: 'one.jsonl', chat_metadata: {} }, { file_name: 'two.jsonl', chat_metadata: { [NAME_KEY]: 'Второй' } }];
    const context = {
        characters: [{ avatar: 'A.png', name: 'Персонаж' }], characterId: 0, chatId: 'one', chatMetadata: {},
        eventTypes: { CHAT_CHANGED: 'chat', GENERATION_STARTED: 'start', GENERATION_ENDED: 'end' },
        eventSource: { on: (name, handler) => events.set(name, handler) },
        getRequestHeaders: () => ({}),
        saveMetadata: async () => { stored.find(chat => chat.file_name === `${context.chatId}.jsonl`).chat_metadata = structuredClone(context.chatMetadata); },
        saveChat: async () => {},
        openCharacterChat: async id => { context.chatId = id; events.get('chat')(); },
    };
    dom.window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    dom.window.HTMLDialogElement.prototype.close = function () {
        this.open = false;
        this.dispatchEvent(new dom.window.Event('close'));
    };
    t.mock.method(globalThis, 'fetch', async () => ({ ok: true, json: async () => structuredClone(stored) }));
    const oldDocument = globalThis.document;
    const oldST = globalThis.SillyTavern;
    globalThis.document = dom.window.document;
    globalThis.SillyTavern = { getContext: () => context };
    t.after(() => {
        globalThis.document = oldDocument;
        globalThis.SillyTavern = oldST;
        dom.window.close();
    });
    initializeNamedChats();
    return { context, stored, events, document: dom.window.document };
}

const settle = () => new Promise(resolve => setImmediate(resolve));

test('opening a branch shows no inherited name; explicitly naming it preserves parent', async t => {
    const { document, context, stored, events } = await setup(t);
    const parent = { [NAME_KEY]: 'Родитель', [NAME_OWNER_KEY]: 'one' };
    stored[0].chat_metadata = structuredClone(parent);
    context.chatId = 'two';
    context.chatMetadata = { ...parent, main_chat: 'one' };
    stored[1].chat_metadata = structuredClone(context.chatMetadata);
    events.get('chat')();
    assert.match(document.querySelector('.stcb-card-naming').textContent, /не задано/);
    document.querySelector('#stcb-named-chats-menu').click();
    await settle();
    assert.equal(document.querySelectorAll('.stcb-named-row').length, 1);
    clickText(document, 'Назвать текущий чат');
    assert.equal(document.querySelector('dialog input').value, '');
    document.querySelector('dialog input').value = 'Ветка';
    clickText(document, 'Сохранить');
    await settle();
    assert.deepEqual(stored[0].chat_metadata, parent);
    assert.equal(stored[1].chat_metadata[NAME_OWNER_KEY], 'two');
    document.querySelector('#stcb-named-chats-menu').click();
    await settle();
    assert.equal(document.querySelectorAll('.stcb-named-row').length, 2);
});
function clickText(document, text) {
    const target = [...document.querySelectorAll('dialog button')].find(button => button.textContent === text);
    assert.ok(target, `Button exists: ${text}`);
    target.click();
}

test('name, persist, list, search, open, clear name without deleting chat', async t => {
    const { document, context, stored } = await setup(t);
    document.querySelector('#stcb-name-chat-menu').click();
    document.querySelector('dialog input').value = 'Первый';
    clickText(document, 'Сохранить');
    await settle();
    assert.equal(stored[0].chat_metadata[NAME_KEY], 'Первый');
    assert.equal(document.querySelector('dialog'), null);
    assert.match(document.querySelector('.stcb-card-naming').textContent, /Первый/);
    document.querySelector('#stcb-named-chats-menu').click();
    await settle();
    assert.equal(document.querySelectorAll('.stcb-named-row').length, 2);
    const search = document.querySelector('dialog input');
    search.value = 'втор';
    search.dispatchEvent(new document.defaultView.Event('input'));
    assert.equal(document.querySelectorAll('.stcb-named-row').length, 1);
    document.querySelector('.stcb-named-row').click();
    await settle();
    assert.equal(context.chatId, 'two');
    assert.equal(document.querySelector('dialog'), null);
    context.chatId = 'one';
    document.querySelector('#stcb-name-chat-menu').click();
    clickText(document, 'Убрать имя');
    await settle();
    assert.equal(stored.length, 2);
    assert.equal(stored[0].chat_metadata[NAME_KEY], undefined);
});

test('save failures keep editor open and restore local metadata', async t => {
    const { document, context } = await setup(t);
    context.saveMetadata = async () => {}; // ST may swallow server failures.
    document.querySelector('#stcb-name-chat-menu').click();
    document.querySelector('dialog input').value = 'Не сохранено';
    clickText(document, 'Сохранить');
    await settle();
    assert.match(document.querySelector('[role="status"]').textContent, /не подтверждено/);
    assert.equal(context.chatMetadata[NAME_KEY], undefined);
    assert.ok(document.querySelector('dialog').open);
});

test('generation guard, character changes, and idempotent initialization', async t => {
    const { document, context, events } = await setup(t);
    initializeNamedChats();
    assert.equal(document.querySelectorAll('#stcb-named-chats-menu').length, 1);
    document.querySelector('#stcb-named-chats-menu').click();
    await settle();
    document.body.dataset.generating = 'true';
    document.querySelector('.stcb-named-row').click();
    assert.equal(context.chatId, 'one');
    assert.match(document.querySelector('[role="status"]').textContent, /генерации/);
    context.characterId = undefined;
    events.get('chat')();
    assert.equal(document.querySelector('dialog'), null);
    document.querySelector('#stcb-named-chats-menu').click();
    assert.match(document.querySelector('dialog').textContent, /Сначала откройте/);
});

test('dry-run start and stale streaming processor do not block naming or switching', async t => {
    const { document, context, stored, events } = await setup(t);
    events.get('start')?.('normal', {}, true);
    context.streamingProcessor = { isFinished: false };
    document.querySelector('#stcb-name-chat-menu').click();
    document.querySelector('dialog input').value = 'После проверки промпта';
    clickText(document, 'Сохранить');
    await settle();
    assert.equal(stored[0].chat_metadata[NAME_KEY], 'После проверки промпта');
    document.querySelector('#stcb-named-chats-menu').click();
    await settle();
    [...document.querySelectorAll('.stcb-named-row')].find(row => row.textContent.includes('Второй')).click();
    await settle();
    assert.equal(context.chatId, 'two');
});

test('live generation and visible editing block, clearing them immediately unblocks', async t => {
    const { document, stored } = await setup(t);
    document.querySelector('#stcb-name-chat-menu').click();
    document.querySelector('dialog input').value = 'Готово';
    document.body.dataset.generating = 'true';
    clickText(document, 'Сохранить');
    assert.match(document.querySelector('[role="status"]').textContent, /генерации/);
    delete document.body.dataset.generating;
    const chat = document.createElement('div');
    chat.id = 'chat';
    chat.innerHTML = '<div><textarea class="edit_textarea"></textarea></div>';
    document.body.append(chat);
    clickText(document, 'Сохранить');
    assert.match(document.querySelector('[role="status"]').textContent, /редактирование/);
    chat.firstElementChild.style.display = 'none';
    clickText(document, 'Сохранить');
    await settle();
    assert.equal(stored[0].chat_metadata[NAME_KEY], 'Готово');
});
