const FIELDS = ['apiKey', 'authDomain', 'projectId', 'storageBucket', 'messagingSenderId', 'appId'];
const statusEl = document.getElementById('status');

function showStatus(message, type) {
  statusEl.textContent = message;
  statusEl.className = `status visible ${type}`;
  setTimeout(() => { statusEl.className = 'status'; }, 3000);
}

// Load saved config on page open
chrome.storage.sync.get('firebaseConfig', (result) => {
  if (result.firebaseConfig) {
    for (const field of FIELDS) {
      const input = document.getElementById(field);
      if (input && result.firebaseConfig[field]) {
        input.value = result.firebaseConfig[field];
      }
    }
  }
});

document.getElementById('save-btn').addEventListener('click', () => {
  const config = {};
  for (const field of FIELDS) {
    const value = document.getElementById(field).value.trim();
    if (!value) {
      showStatus(`${field} is required`, 'error');
      return;
    }
    config[field] = value;
  }

  chrome.storage.sync.set({ firebaseConfig: config }, () => {
    if (chrome.runtime.lastError) {
      showStatus(`Error: ${chrome.runtime.lastError.message}`, 'error');
    } else {
      showStatus('Configuration saved successfully', 'success');
    }
  });
});

document.getElementById('clear-btn').addEventListener('click', () => {
  for (const field of FIELDS) {
    document.getElementById(field).value = '';
  }
  chrome.storage.sync.remove('firebaseConfig', () => {
    showStatus('Configuration cleared', 'success');
  });
});
