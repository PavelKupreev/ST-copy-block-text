import test from 'node:test';
import assert from 'node:assert/strict';
import { splitBlocks } from '../parser.js';

test('multiple blocks preserve surrounding text and exact whitespace', () => {
    assert.deepEqual(splitBlocks('До<<<\n  один\r\n>>>между<<<два>>>после', '<<<', '>>>'), [
        { type: 'text', text: 'До' }, { type: 'block', text: '\n  один\r\n' },
        { type: 'text', text: 'между' }, { type: 'block', text: 'два' }, { type: 'text', text: 'после' },
    ]);
});
test('unfinished streaming block remains text', () => {
    assert.deepEqual(splitBlocks('<<<готово>>><<<ещё', '<<<', '>>>'), [
        { type: 'block', text: 'готово' }, { type: 'text', text: '<<<ещё' },
    ]);
});
test('literal regexp symbols, identical markers and empty content', () => {
    assert.deepEqual(splitBlocks('.*a.*', '.*', '.*'), [{ type: 'block', text: 'a' }]);
    assert.deepEqual(splitBlocks('<<<>>>', '<<<', '>>>'), [{ type: 'block', text: '' }]);
});
test('HTML and Markdown payload remain raw', () => {
    const payload = '<script>alert(1)</script> & **текст**';
    assert.equal(splitBlocks(`<<<${payload}>>>`, '<<<', '>>>')[0].text, payload);
});
test('invalid markers and unmatched closing markers are harmless', () => {
    assert.deepEqual(splitBlocks('>>>текст', '<<<', '>>>'), [{ type: 'text', text: '>>>текст' }]);
    assert.deepEqual(splitBlocks('abc', '', '>'), [{ type: 'text', text: 'abc' }]);
});
