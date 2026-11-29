import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

test('separate page disables controls when host disappears and reconnects after reload', t => {
    const dom = new JSDOM('<p id="stcb-assistant-connection-status"></p><div id="stcb-assistant-root"></div>', { runScripts: 'outside-only' });
    t.after(() => dom.window.close());
    let poll;
    let mounts = 0;
    dom.window.setInterval = callback => { poll = callback; return 1; };
    const bridge = { attach: () => { mounts++; return true; } };
    dom.window.opener = { closed: false, __stcbAssistantPage: bridge };
    dom.window.eval(readFileSync(new URL('../assistant-page.js', import.meta.url), 'utf8'));
    const root = dom.window.document.getElementById('stcb-assistant-root');
    assert.equal(mounts, 1);
    poll();
    assert.equal(mounts, 1);
    dom.window.opener.__stcbAssistantPage = null;
    poll();
    assert.equal(root.inert, true);
    dom.window.opener.__stcbAssistantPage = { attach: bridge.attach };
    poll();
    assert.equal(mounts, 2);
    assert.equal(root.inert, false);
    dom.window.opener.closed = true;
    poll();
    assert.equal(root.inert, true);
});
