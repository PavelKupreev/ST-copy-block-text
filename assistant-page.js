// The opener owns the connection and persisted state. Reattach after either page reloads.
let attachedBridge;
const status = document.getElementById('stcb-assistant-connection-status');
const root = document.getElementById('stcb-assistant-root');
function connect() {
    try {
        const bridge = window.opener && !window.opener.closed ? window.opener.__stcbAssistantPage : null;
        if (!bridge) {
            root.inert = true;
            status.hidden = false;
            status.textContent = 'Нет связи с основной вкладкой SillyTavern. Держите её открытой. Если она закрыта, откройте SillyTavern и нажмите «AI-помощник» в меню.';
            attachedBridge = null;
            return;
        }
        if (bridge !== attachedBridge) {
            if (!bridge.attach(window)) throw new Error('Cannot attach');
            attachedBridge = bridge;
        }
        root.inert = false;
        status.hidden = true;
    } catch {
        root.inert = true;
        status.hidden = false;
        status.textContent = 'Ожидаем загрузки SillyTavern в основной вкладке…';
        attachedBridge = null;
    }
}
connect();
const timer = window.setInterval(connect, 1000);
window.addEventListener('pagehide', () => window.clearInterval(timer), { once: true });
