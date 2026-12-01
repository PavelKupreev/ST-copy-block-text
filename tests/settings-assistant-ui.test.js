import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { initializeSettingsAssistant } from '../settings-assistant.js';
import { assistantState } from '../assistant-core.js';

function setup(t) {
    const dom = new JSDOM('<head></head><body><div id="extensions_settings2"></div><div><a id="option_select_chat"></a></div></body>');
    const page = new JSDOM('<head></head><body><div id="stcb-assistant-root"></div></body>');
    page.window.opener = dom.window;
    page.window.closed = true;
    page.window.focus = () => {};
    page.window.close = () => { page.window.closed = true; page.window.dispatchEvent(new page.window.Event('pagehide')); };
    dom.window.open = url => {
        page.reconfigure({ url });
        page.window.closed = false;
        queueMicrotask(() => dom.window.__stcbAssistantPage.attach(page.window));
        return page.window;
    };
    const context = { extensionSettings: {}, mainApi: 'openai', chatCompletionSettings: { chat_completion_source: 'custom' },
        chat: [{ mes: 'RP history' }], chatId: 'roleplay', saveSettingsDebounced() {},
        generateRaw: async () => JSON.stringify({ message: 'Готово предложение', actions: [{ type: 'theme', title: 'Шрифт', data: { fontSize: 20 } }] }),
    };
    dom.window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    dom.window.HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new dom.window.Event('close')); };
    const oldDocument = globalThis.document;
    const oldST = globalThis.SillyTavern;
    globalThis.document = dom.window.document;
    globalThis.SillyTavern = { getContext: () => context };
    t.after(() => { globalThis.document = oldDocument; globalThis.SillyTavern = oldST; dom.window.close(); });
    initializeSettingsAssistant();
    return { context, document: page.window.document, hostDocument: dom.window.document, state: assistantState(context) };
}
const settle = () => new Promise(resolve => setImmediate(resolve));
function click(document, text) {
    const button = [...document.querySelectorAll('main button')].find(node => node.textContent === text);
    assert.ok(button, text);
    button.click();
}
async function ask(document, message = 'Увеличь шрифт') {
    document.defaultView.opener.document.querySelector('#stcb-assistant-menu').click();
    await settle();
    document.querySelector('.stcb-assistant-input').value = message;
    click(document, 'Отправить');
    await settle();
}

test('assistant chats switch independently and switching is locked during a request', async t => {
    const { document, state, context } = setup(t);
    await ask(document, 'First chat'); const first = state.activeChatId;
    click(document, 'Новый чат помощника'); assert.equal(state.history.length, 0);
    const second = state.activeChatId;
    document.querySelector('[aria-label="Название чата помощника"]').value = 'Other'; click(document, 'Переименовать');
    assert.equal(state.chats[1].name, 'Other');
    let resolve; context.generateRaw = () => new Promise(done => { resolve = done; });
    document.querySelector('.stcb-assistant-input').value = 'Second chat'; click(document, 'Отправить');
    assert.equal(document.querySelector('[aria-label="Чаты помощника"]').disabled, true);
    click(document, 'Новый чат помощника'); assert.equal(state.activeChatId, second);
    resolve('{"message":"Second answer","actions":[]}'); await settle();
    const select = document.querySelector('[aria-label="Чаты помощника"]'); select.value = first; select.dispatchEvent(new document.defaultView.Event('change'));
    assert.equal(state.history[0].content, 'First chat'); assert.ok(!document.querySelector('.stcb-assistant-history').textContent.includes('Second answer'));
});

test('response waits for explicit apply, edits parameters, persists history, undo restores theme', async t => {
    const { document, hostDocument, state, context } = setup(t);
    initializeSettingsAssistant();
    assert.equal(hostDocument.querySelectorAll('#stcb-assistant-menu').length, 1);
    await ask(document);
    assert.deepEqual(state.theme, {});
    assert.equal(state.history[1].actions[0].status, 'pending');
    document.querySelector('.stcb-assistant-json').value = '{"fontSize":22}';
    click(document, 'Применить');
    await settle();
    assert.equal(state.theme.fontSize, 22);
    assert.equal(state.history[1].actions[0].status, 'applied');
    click(document, 'Закрыть');
    hostDocument.querySelector('#stcb-assistant-menu').click();
    await settle();
    assert.match(document.querySelector('.stcb-assistant-history').textContent, /Увеличь шрифт/);
    click(document, 'Отменить оформление');
    assert.deepEqual(state.theme, {});
    assert.equal(hostDocument.querySelector('#stcb-assistant-theme').textContent, '');
    assert.deepEqual(context.chat, [{ mes: 'RP history' }]);
});

test('rejecting and invalid edits have no side effects; generated HTML stays text', async t => {
    const { document, context, state } = setup(t);
    context.generateRaw = async () => JSON.stringify({ message: '<img src=x onerror=alert(1)>', actions: [{ type: 'theme', title: 'test', data: { radius: 5 } }] });
    await ask(document);
    assert.equal(document.querySelector('main img'), null);
    document.querySelector('.stcb-assistant-json').value = '{"fontSize":999}';
    click(document, 'Применить');
    assert.deepEqual(state.theme, {});
    assert.match(document.querySelector('.stcb-assistant-history').textContent, /Проверьте параметры/);
    click(document, 'Отклонить');
    assert.equal(state.history[1].actions[0].status, 'dismissed');
});

test('a saved function runs only with the dedicated run button', async t => {
    const { document, context, state } = setup(t);
    let calls = 0;
    context.generateRaw = async () => JSON.stringify({ message: 'Функция', actions: [{ type: 'function', title: 'Привет', data: { name: 'Hi', description: 'Сообщение', script: '/echo Привет' } }] });
    context.executeSlashCommandsWithOptions = async script => { assert.equal(script, '/echo Привет'); calls++; return { pipe: 'Привет' }; };
    await ask(document, 'Напиши приветствие');
    click(document, 'Применить');
    await settle();
    assert.equal(calls, 0);
    assert.equal(state.functions.length, 1);
    click(document, 'Выполнить в текущем чате');
    await settle();
    assert.equal(calls, 1);
    click(document, 'Удалить функцию');
    assert.equal(state.functions.length, 0);
});

test('failed and pending model calls unlock UI correctly; closing does not lose response', async t => {
    const { document, context, state } = setup(t);
    let resolve;
    context.generateRaw = () => new Promise(done => { resolve = done; });
    await ask(document);
    assert.ok(document.querySelector('.stcb-assistant-input').disabled);
    click(document, 'Закрыть');
    document.defaultView.opener.document.querySelector('#stcb-assistant-menu').click();
    await settle();
    assert.ok(document.querySelector('.stcb-assistant-input').disabled);
    resolve('{"message":"Ответ","actions":[]}');
    await settle();
    assert.equal(state.history.at(-1).content, 'Ответ');
    assert.equal(document.querySelector('.stcb-assistant-input').disabled, false);
    context.generateRaw = async () => { throw new Error('No connection'); };
    await ask(document, 'Ещё');
    assert.match(state.history.at(-1).content, /No connection/);
    assert.equal(document.querySelector('.stcb-assistant-input').disabled, false);
});

test('reset in the separate page or host restores apply/dismiss only for applied themes', async t => {
    const { document, hostDocument, state } = setup(t);
    const untouched = { action: { type: 'character', title: 'Персонаж', data: { name: 'A' } }, status: 'applied', result: 'Создан' };
    state.history.push({ role: 'assistant', content: 'Старый результат', actions: [untouched] });
    await ask(document);
    click(document, 'Применить');
    await settle();
    const proposal = state.history.at(-1).actions[0];
    assert.equal(proposal.status, 'applied');
    assert.match(hostDocument.getElementById('stcb-assistant-theme').textContent, /20px/);
    assert.equal(document.getElementById('stcb-assistant-theme'), null);
    click(document, 'Сбросить оформление');
    assert.equal(proposal.status, 'pending');
    assert.equal(untouched.status, 'applied');
    assert.ok([...document.querySelectorAll('button')].some(button => button.textContent === 'Отклонить'));
    click(document, 'Применить');
    await settle();
    assert.equal(proposal.status, 'applied');
    [...hostDocument.querySelectorAll('button')].find(button => button.textContent === 'Сбросить оформление помощника').click();
    assert.equal(proposal.status, 'pending');
    click(document, 'Отклонить');
    assert.equal(proposal.status, 'dismissed');
});

test('opens a separate page, reuses its tab and reports popup blocking', async t => {
    const { document, hostDocument } = setup(t);
    await ask(document);
    assert.equal(hostDocument.querySelector('#stcb-assistant-dialog'), null);
    assert.ok(document.querySelector('main#stcb-assistant-dialog'));
    const original = document.querySelector('main');
    hostDocument.querySelector('#stcb-assistant-menu').click();
    await settle();
    assert.equal(document.querySelector('main'), original);
    click(document, 'Закрыть');
    hostDocument.defaultView.open = () => null;
    hostDocument.querySelector('#stcb-assistant-menu').click();
    assert.match(hostDocument.querySelector('#stcb-assistant-settings').textContent, /заблокировал/);
});

test('highlight proposals need apply; manual controls update, disable and delete the rule', async t => {
    const { document, hostDocument, context, state } = setup(t);
    context.generateRaw = async () => JSON.stringify({ message: 'Цвет слова', actions: [{ type: 'highlight', title: 'Магия', data: { text: 'магия', color: '#aa66ff' } }] });
    await ask(document, 'Подсвети магию');
    assert.equal(state.highlights.length, 0);
    click(document, 'Применить');
    await settle();
    assert.equal(state.highlights.length, 1);
    const row = hostDocument.querySelector('.stcb-highlight-rule');
    row.querySelector('[name="enabled"]').checked = false;
    row.querySelector('button').click();
    assert.equal(state.highlights[0].enabled, false);
    const remove = [...document.querySelector('.stcb-assistant-highlights').querySelectorAll('button')].find(button => button.textContent === 'Удалить правило');
    remove.click();
    assert.equal(state.highlights.length, 0);
    assert.equal(state.history.at(-1).actions[0].status, 'pending');
});

test('regex editor rejects invalid syntax and saves a working pattern', async t => {
    const { document, state } = setup(t);
    await ask(document);
    const row = document.querySelector('.stcb-assistant-highlights .stcb-highlight-rule');
    const regex = row.querySelector('[name="regex"]');
    regex.checked = true;
    regex.dispatchEvent(new document.defaultView.Event('change'));
    assert.equal(row.querySelector('[name="wholeWord"]').checked, false);
    row.querySelector('[name="text"]').value = '[';
    row.querySelector('button').click();
    assert.equal(state.highlights.length, 0);
    assert.match(row.textContent, /Ошибка регулярного выражения/);
    row.querySelector('[name="text"]').value = 'магия|опасность';
    row.querySelector('button').click();
    assert.equal(state.highlights[0].regex, true);
    assert.equal(state.highlights[0].wholeWord, false);
});
