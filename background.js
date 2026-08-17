// The only job here is opening the panel. No tab listeners, no injection,
// nothing that touches a chess.com page.

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: true })
    .catch((err) => console.error('Could not set panel behavior:', err));
});
