import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

test('copy-block renderer and highlights cooperate on existing, streamed and edited messages', async t => {
    const dom = new JSDOM('<head></head><body><div id="extensions_settings2"></div><div><a id="option_select_chat"></a></div><div id="chat"><div class="mes" mesid="0"><div class="mes_text"></div></div><div class="mes" mesid="1"><div class="mes_text"></div></div></div></body>');
    const events = new Map();
    const queue = [];
    const context = {
        characters: [], chat: [{ mes: 'магия <<<магия>>> магия', name: 'A' }, { mes: 'магия', name: 'A' }],
        extensionSettings: { stcb_assistant: { highlights: [{ text: 'магия', color: '#ff0000' }] } },
        event_types: { APP_READY: 'ready' }, eventSource: { on: (event, fn) => events.set(event, fn) },
        saveSettingsDebounced() {}, messageFormatting: text => text.replaceAll('<', '&lt;').replaceAll('>', '&gt;'),
    };
    const globals = { document: dom.window.document, MutationObserver: dom.window.MutationObserver,
        requestAnimationFrame: callback => queue.push(callback), SillyTavern: { getContext: () => context } };
    const previous = Object.fromEntries(Object.keys(globals).map(key => [key, globalThis[key]]));
    Object.assign(globalThis, globals);
    t.after(() => { dom.window.close(); Object.assign(globalThis, previous); });
    const targets = dom.window.document.querySelectorAll('.mes_text');
    for (let i = 0; i < targets.length; i++) targets[i].textContent = context.chat[i].mes;
    await import('../index.js');
    events.get('ready')();
    assert.equal(targets[0].querySelectorAll('[data-stcb-highlight]').length, 2);
    assert.equal(targets[0].querySelector('.stcb-content').textContent, 'магия');
    assert.equal(targets[1].querySelectorAll('[data-stcb-highlight]').length, 1);
    const flush = async () => {
        await new Promise(resolve => setImmediate(resolve));
        let iterations = 0;
        while (queue.length) {
            assert.ok(++iterations < 5, 'No observer feedback loop');
            queue.shift()();
            await new Promise(resolve => setImmediate(resolve));
        }
    };
    context.chat[1].mes = 'магия и магия';
    targets[1].textContent = context.chat[1].mes;
    await flush();
    assert.equal(targets[1].querySelectorAll('[data-stcb-highlight]').length, 2);
    context.extensionSettings.stcb_assistant.highlights = [];
    dom.window.document.dispatchEvent(new dom.window.Event('stcb-highlights-changed'));
    await flush();
    assert.equal(dom.window.document.querySelectorAll('[data-stcb-highlight]').length, 0);
    assert.equal(targets[0].querySelector('.stcb-content').textContent, 'магия');
    assert.equal(context.chat[0].mes, 'магия <<<магия>>> магия');
});
