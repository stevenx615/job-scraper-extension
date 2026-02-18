// Override visibility API so LinkedIn renders content even in background tabs.
// Injected at document_start — runs before LinkedIn's scripts.
Object.defineProperty(document, 'visibilityState', {
  get: () => 'visible',
  configurable: true,
});
Object.defineProperty(document, 'hidden', {
  get: () => false,
  configurable: true,
});

// Suppress visibilitychange events so LinkedIn never knows the tab is hidden
document.addEventListener('visibilitychange', (e) => {
  e.stopImmediatePropagation();
}, true);
