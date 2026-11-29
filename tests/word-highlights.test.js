import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { highlightMatches, highlightMessage, validateHighlight, saveHighlight } from '../word-highlights.js';
import { applyAssistantAction, assistantState, buildAssistantMessages } from '../assistant-core.js';

const rule = (text, extra = {}) => ({ text, color: '#ff0000', ...extra });
test('Cyrillic word boundaries, case, literals and overlapping phrases', () => {
    assert.equal(highlightMatches('Магия, магия! магиям антимагия', [rule('магия')]).length, 2);
    assert.equal(highlightMatches('Магия магия', [rule('магия', { caseSensitive: true })]).length, 1);
    assert.equal(highlightMatches('антимагия', [rule('магия', { wholeWord: false })]).length, 1);
    assert.equal(highlightMatches('a+b aab', [rule('a+b')]).length, 1);
    const matches = highlightMatches('тёмная магия', [rule('тёмная'), rule('тёмная магия')]);
    assert.equal(matches.length, 1); assert.equal(matches[0].end, 12);
    assert.equal(highlightMatches('магия', [rule('магия', { enabled: false })]).length, 0);
});

test('highlight preserves inline formatting, links, code, copy blocks; removal and streaming refresh', () => {
    const dom = new JSDOM('<div id="message"><p>Тёмная <em>магия</em> и <a href="/магия">магия</a>.</p><pre>магия</pre><code>магия</code><div class="stcb-toolbar">магия</div></div>');
    const target = dom.window.document.getElementById('message');
    const original = target.innerHTML;
    highlightMessage(target, [rule('тёмная магия'), rule('магия')]);
    assert.equal(target.querySelectorAll('[data-stcb-highlight]').length, 3);
    assert.equal(target.querySelector('a').getAttribute('href'), '/магия');
    assert.equal(target.querySelector('pre span'), null);
    const html = target.innerHTML;
    highlightMessage(target, [rule('тёмная магия'), rule('магия')]);
    assert.equal(target.innerHTML, html);
    highlightMessage(target, []);
    assert.equal(target.innerHTML, original);
    target.innerHTML = '<p>магия</p>';
    highlightMessage(target, [rule('магия')]);
    target.innerHTML = '<p>магия и магия</p>';
    highlightMessage(target, [rule('магия')]);
    assert.equal(target.querySelectorAll('span').length, 2);
    dom.window.close();
});

test('invalid rules rejected, same text updates without duplicates', () => {
    assert.throws(() => validateHighlight(rule('')));
    assert.throws(() => validateHighlight(rule('x', { color: 'red;display:none' })));
    assert.throws(() => validateHighlight(rule('x', { wholeWord: 'false' })));
    const state = { highlights: [] };
    saveHighlight(state, rule('магия'));
    saveHighlight(state, rule('магия', { color: '#123456' }));
    assert.equal(state.highlights.length, 1);
    assert.equal(state.highlights[0].color, '#123456');
});

test('assistant applies highlight rule with refresh event and includes rules in future prompts', async () => {
    const dom = new JSDOM('<body></body>');
    const context = { extensionSettings: {}, saveSettingsDebounced() {} };
    const state = assistantState(context);
    let refreshed = 0;
    dom.window.document.addEventListener('stcb-highlights-changed', () => refreshed++);
    await applyAssistantAction({ type: 'highlight', title: 'Магия', data: rule('магия') }, context, state, dom.window.document);
    assert.equal(refreshed, 1);
    assert.equal(state.highlights[0].wholeWord, true);
    assert.match(buildAssistantMessages(state).systemPrompt, /магия/);
    dom.window.close();
});
