import { splitBlocks } from './parser.js';
import { initializeNamedChats } from './named-chats.js';
import { initializeSettingsAssistant } from './settings-assistant.js';
import { highlightMessage, HIGHLIGHTS_CHANGED } from './word-highlights.js';

const KEY = 'st_copy_blocks';
const defaults = { enabled: true, open: '<<<', close: '>>>' };
const rendered = new WeakMap();
let observer;
let scheduled = false;

function settings() {
    const { extensionSettings } = SillyTavern.getContext();
    return extensionSettings[KEY] ??= { ...defaults };
}

async function copyText(text) {
    try {
        if (navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(text);
            return;
        }
    } catch { /* HTTP and permission restrictions: try legacy clipboard. */ }
    const previous = document.activeElement;
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.cssText = 'position:fixed;left:-9999px;top:0';
    document.body.append(textarea);
    textarea.select();
    try {
        if (!document.execCommand('copy')) throw new Error('Clipboard unavailable');
    } finally {
        textarea.remove();
        previous?.focus({ preventScroll: true });
    }
}

function createBlock(text) {
    const block = document.createElement('div');
    block.className = 'stcb-block';
    const toolbar = document.createElement('div');
    toolbar.className = 'stcb-toolbar';
    const title = document.createElement('span');
    title.textContent = 'Текст для копирования';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'menu_button stcb-copy';
    button.textContent = 'Копировать';
    button.setAttribute('aria-label', 'Скопировать текст блока');
    button.addEventListener('click', async () => {
        button.disabled = true;
        try {
            await copyText(text);
            button.textContent = 'Скопировано!';
        } catch {
            button.textContent = 'Не удалось скопировать';
            button.title = 'Выделите текст блока и скопируйте вручную';
        } finally {
            setTimeout(() => {
                button.disabled = false;
                button.textContent = 'Копировать';
            }, 1600);
        }
    });
    const content = document.createElement('pre');
    content.className = 'stcb-content';
    // Never interpret the block payload as HTML or Markdown.
    content.textContent = text;
    toolbar.append(title, button);
    block.append(toolbar, content);
    return block;
}

function refresh() {
    scheduled = false;
    const chatElement = document.querySelector('#chat');
    if (!chatElement) return;
    observer?.disconnect();
    try {
        const context = SillyTavern.getContext();
        const config = settings();
        const highlights = context.extensionSettings.stcb_assistant?.highlights ?? [];
        const highlightScope = { chatId: context.chatId, persona: context.name1 };
        for (const element of chatElement.querySelectorAll('.mes[mesid]')) {
            const target = element.querySelector('.mes_text');
            const id = Number(element.getAttribute('mesid'));
            const message = context.chat[id];
            if (!target || !message || typeof message.mes !== 'string') continue;
            if (element.querySelector('.edit_textarea')) continue;
            const signature = JSON.stringify([message.mes, message.name, message.is_user, message.is_system, config]);
            const old = rendered.get(target);
            if (old?.signature === signature && old.html === target.innerHTML) {
                highlightMessage(target, highlights, highlightScope);
                old.html = target.innerHTML;
                continue;
            }
            const parts = config.enabled ? splitBlocks(message.mes, config.open, config.close) : [];
            const format = text => context.messageFormatting(text, message.name, message.is_system, message.is_user, id);
            if (!parts.some(part => part.type === 'block')) {
                if (old) target.innerHTML = format(message.mes);
                rendered.delete(target);
                highlightMessage(target, highlights, highlightScope);
                continue;
            }
            const fragment = document.createDocumentFragment();
            for (const part of parts) {
                if (part.type === 'block') fragment.append(createBlock(part.text));
                else {
                    const wrapper = document.createElement('div');
                    wrapper.className = 'stcb-prose';
                    wrapper.innerHTML = format(part.text);
                    fragment.append(wrapper);
                }
            }
            target.replaceChildren(fragment);
            highlightMessage(target, highlights, highlightScope);
            rendered.set(target, { signature, html: target.innerHTML });
        }
    } finally {
        observer?.observe(chatElement, { childList: true, subtree: true, characterData: true });
    }
}

function scheduleRefresh() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(refresh);
}

function initialize() {
    initializeSettingsAssistant();
    initializeNamedChats();
    if (document.querySelector('#stcb-settings')) return;
    document.addEventListener(HIGHLIGHTS_CHANGED, scheduleRefresh);
    const container = document.querySelector('#extensions_settings2') ?? document.querySelector('#extensions_settings');
    if (!container) return;
    const panel = document.createElement('details');
    panel.id = 'stcb-settings';
    panel.innerHTML = `
        <summary>Copy Blocks — копирование блоков</summary>
        <label class="checkbox_label"><input type="checkbox" name="enabled"> Включить</label>
        <label>Открывающие символы<input class="text_pole" name="open" type="text" autocomplete="off"></label>
        <label>Закрывающие символы<input class="text_pole" name="close" type="text" autocomplete="off"></label>
        <small>Копируется весь текст между маркерами, включая пробелы и переносы строк.</small>
        <button class="menu_button" type="button">Применить</button>
        <div class="stcb-status" role="status"></div>`;
    const config = settings();
    for (const key of ['open', 'close']) panel.querySelector(`[name="${key}"]`).value = config[key] ?? defaults[key];
    panel.querySelector('[name="enabled"]').checked = config.enabled;
    panel.querySelector('button').addEventListener('click', () => {
        const open = panel.querySelector('[name="open"]').value;
        const close = panel.querySelector('[name="close"]').value;
        const status = panel.querySelector('.stcb-status');
        if (!open.trim() || !close.trim()) {
            status.textContent = 'Укажите оба маркера: они не могут быть пустыми.';
            return;
        }
        Object.assign(settings(), { open, close, enabled: panel.querySelector('[name="enabled"]').checked });
        SillyTavern.getContext().saveSettingsDebounced();
        status.textContent = 'Настройки применены.';
        scheduleRefresh();
    });
    container.append(panel);
    observer = new MutationObserver(records => {
        if (records.some(record => !record.target.parentElement?.closest('.stcb-block'))) scheduleRefresh();
    });
    const { eventSource, event_types } = SillyTavern.getContext();
    for (const name of ['CHAT_CHANGED', 'PERSONA_CHANGED', 'USER_MESSAGE_RENDERED', 'CHARACTER_MESSAGE_RENDERED', 'MESSAGE_UPDATED', 'MESSAGE_SWIPED', 'MESSAGE_DELETED', 'GENERATION_ENDED']) {
        if (event_types[name]) eventSource.on(event_types[name], scheduleRefresh);
    }
    refresh();
}

const { eventSource, event_types } = SillyTavern.getContext();
eventSource.on(event_types.APP_READY, initialize);
