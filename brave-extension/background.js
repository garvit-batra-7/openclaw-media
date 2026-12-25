// Passes messages between a video tab and Openclaw on this computer. Openclaw listens only while it has a command.
const OPENCLAW = "http://127.0.0.1:18797/";
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message.focus) {
    if (sender.tab) {
      chrome.tabs.update(sender.tab.id, { active: true });
      chrome.windows.update(sender.tab.windowId, { focused: true });
    }
    respond({});
    return;
  }
  if (message.state) message.state.tab = sender.tab?.id ?? 0;
  fetch(OPENCLAW, { method: "POST", body: JSON.stringify(message) })
    .then((r) => (r.ok ? r.json() : {}))
    .catch(() => ({}))
    .then(respond);
  return true;
});
