import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { initializeSettingsAssistant } from '../settings-assistant.js';
import { assistantState } from '../assistant-core.js';

function setup(t) {
    const dom = new JSDOM('<head></head><body><div id="extensions_settings2"></div><div><a id="option_select_chat"></a></div></body>');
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
    return { context, document: dom.window.document, state: assistantState(context) };
}
const settle = () => new Promise(resolve => setImmediate(resolve));
function click(document, text) {
    const button = [...document.querySelectorAll('dialog button')].find(node => node.textContent === text);
    assert.ok(button, text);
    button.click();
}
async function ask(document, message = 'Увеличь шрифт') {
    document.querySelector('#stcb-assistant-menu').click();
    document.querySelector('.stcb-assistant-input').value = message;
    click(document, 'Отправить');
    await settle();
}

test('response waits for explicit apply, edits parameters, persists history, undo restores theme', async t => {
    const { document, state, context } = setup(t);
    initializeSettingsAssistant();
    assert.equal(document.querySelectorAll('#stcb-assistant-menu').length, 1);
    await ask(document);
    assert.deepEqual(state.theme, {});
    assert.equal(state.history[1].actions[0].status, 'pending');
    document.querySelector('.stcb-assistant-json').value = '{"fontSize":22}';
    click(document, 'Применить');
    await settle();
    assert.equal(state.theme.fontSize, 22);
    assert.equal(state.history[1].actions[0].status, 'applied');
    click(document, 'Закрыть');
    document.querySelector('#stcb-assistant-menu').click();
    assert.match(document.querySelector('.stcb-assistant-history').textContent, /Увеличь шрифт/);
    click(document, 'Отменить оформление');
    assert.deepEqual(state.theme, {});
    assert.equal(document.querySelector('#stcb-assistant-theme').textContent, '');
    assert.deepEqual(context.chat, [{ mes: 'RP history' }]);
});

test('rejecting and invalid edits have no side effects; generated HTML stays text', async t => {
    const { document, context, state } = setup(t);
    context.generateRaw = async () => JSON.stringify({ message: '<img src=x onerror=alert(1)>', actions: [{ type: 'theme', title: 'test', data: { radius: 5 } }] });
    await ask(document);
    assert.equal(document.querySelector('dialog img'), null);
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
    document.querySelector('#stcb-assistant-menu').click();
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
