import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { assistantState, parseAssistantReply, validateAction, themeCss, buildAssistantMessages, requestAssistant, applyAssistantAction } from '../assistant-core.js';

function setup() {
    const context = { extensionSettings: {}, saveSettingsDebounced() {}, getRequestHeaders: () => ({}), getCharacters: async () => {} };
    return { context, state: assistantState(context) };
}

test('parses JSON and fenced JSON, treats prose as non-executable text', () => {
    const response = { message: 'Предлагаю', actions: [{ type: 'theme', title: 'Шрифт', data: { fontSize: 20 } }] };
    assert.equal(parseAssistantReply(JSON.stringify(response)).actions.length, 1);
    assert.equal(parseAssistantReply('```json\n' + JSON.stringify(response) + '\n```').actions.length, 1);
    assert.equal(parseAssistantReply('Привет! <script>bad()</script>').actions.length, 0);
    const invalid = parseAssistantReply(JSON.stringify({ message: 'Нет', actions: [{ type: 'javascript', title: 'Код', data: {} }] }));
    assert.equal(invalid.actions.length, 0);
    assert.match(invalid.warning, /не поддерживается/);
});

test('rejects invalid colors, unsafe selectors, unknown keys and invalid scripts', () => {
    for (const data of [{ text: 'red; display:none' }, { fontSize: 500 }, { chatWidth: 0 }, { css: '*{display:none}' }]) {
        assert.throws(() => validateAction({ type: 'theme', title: 'Bad', data }));
    }
    assert.throws(() => validateAction(JSON.parse('{"type":"theme","title":"bad","data":{"__proto__":{}}}')));
    assert.throws(() => validateAction({ type: 'function', title: 'JS', data: { name: 'bad', description: '', script: 'alert(1)' } }));
    assert.throws(() => validateAction({ type: 'character', title: 'Пустой', data: { name: '' } }));
    assert.throws(() => validateAction({ type: 'character', title: 'Опасный параметр', data: { name: 'A', file_name: 'existing' } }));
});

test('request uses configured generateRaw with assistant-only context and action outcomes', async () => {
    const { context, state } = setup();
    state.readContext = false;
    context.chat = [{ mes: 'PRIVATE ROLEPLAY' }];
    context.chatCompletionSettings = { api_key: 'PRIVATE KEY' };
    state.history = [{ role: 'assistant', content: 'Создаю', actions: [{ action: { type: 'theme', title: 'Фон', data: { background: '#000000' } }, status: 'dismissed', result: 'Отклонено' }] }, { role: 'user', content: 'Сделай красиво' }];
    let request;
    context.generateRaw = async args => { request = args; return '{"message":"Хорошо","actions":[]}'; };
    const result = await requestAssistant(context, state);
    assert.equal(result.message, 'Хорошо');
    assert.equal(request.trimNames, false);
    assert.equal(request.responseLength, 2048);
    assert.match(request.prompt[0].content, /dismissed/);
    assert.equal(JSON.stringify(request).includes('PRIVATE'), false);
    assert.deepEqual(context.chat, [{ mes: 'PRIVATE ROLEPLAY' }]);
    state.responseLength = -1;
    await assert.rejects(requestAssistant(context, state), /Длина ответа/);
});

test('context history is bounded without copying old RP messages', () => {
    const { state } = setup();
    state.history = Array.from({ length: 100 }, (_, index) => ({ role: 'user', content: String(index) + 'x'.repeat(4000) }));
    const messages = buildAssistantMessages(state).prompt;
    assert.ok(messages.length <= 24);
    assert.ok(messages.reduce((size, msg) => size + msg.content.length, 0) <= 40000);
    assert.ok(messages.at(-1).content.startsWith('99'));
});

test('theme applies reversible partial changes; saved functions never execute on apply', async () => {
    const { context, state } = setup();
    const dom = new JSDOM('<head></head><body></body>');
    state.theme = { text: '#ffffff' };
    await applyAssistantAction({ type: 'theme', title: 'Фон', data: { background: '#123456', radius: 0 } }, context, state, dom.window.document);
    assert.deepEqual(state.previousTheme, { text: '#ffffff' });
    assert.deepEqual(state.theme, { text: '#ffffff', background: '#123456', radius: 0 });
    assert.match(dom.window.document.querySelector('style').textContent, /#123456/);
    assert.match(themeCss(state.theme), /border-radius:0px/);
    context.executeSlashCommandsWithOptions = () => assert.fail('Must not execute before explicit Run');
    const action = { type: 'function', title: 'Приветствие', data: { name: 'Привет', description: 'Показывает сообщение', script: '/echo Привет' } };
    await applyAssistantAction(action, context, state, dom.window.document);
    await applyAssistantAction({ ...action, data: { ...action.data, script: '/echo Пока' } }, context, state, dom.window.document);
    assert.equal(state.functions.length, 1);
    assert.equal(state.functions[0].script, '/echo Пока');
    dom.window.close();
});

test('character creation sends allowlisted fields, reports success even if list refresh fails', async () => {
    const { context, state } = setup();
    context.getRequestHeaders = options => { assert.equal(options.omitContentType, true); return { 'X-CSRF-Token': 'token' }; };
    context.getCharacters = async () => { throw new Error('refresh'); };
    let calls = 0;
    const result = await applyAssistantAction({ type: 'character', title: 'Маг', data: { name: 'Маг', first_mes: 'Здравствуйте' } }, context, state, null, async (url, init) => {
        calls++;
        assert.equal(url, '/api/characters/create');
        assert.equal(init.body.get('ch_name'), 'Маг');
        assert.equal(init.body.get('first_mes'), 'Здравствуйте');
        assert.equal(init.body.has('file_name'), false);
        return { ok: true, text: async () => 'Mage.png' };
    });
    assert.equal(calls, 1);
    assert.match(result, /создан/);
    assert.match(result, /Обновите страницу/);
});

test('network and server failures do not report a successful creation', async () => {
    const { context, state } = setup();
    const action = { type: 'character', title: 'A', data: { name: 'A' } };
    await assert.rejects(applyAssistantAction(action, context, state, null, async () => ({ ok: false, status: 403 })), /403/);
    await assert.rejects(applyAssistantAction(action, context, state, null, async () => { throw new Error('Offline'); }), /Offline/);
});
