const SUPPORTED_SITES = [
  { pattern: /linkedin\.com\/(jobs|job)\b/i, name: 'LinkedIn' },
  { pattern: /indeed\.com/i, name: 'Indeed' },
  { pattern: /glassdoor\./i, name: 'Glassdoor' },
];

const siteInfo = document.getElementById('site-info');
const scrapeBtn = document.getElementById('scrape-btn');
const statusEl = document.getElementById('status');
const autoFetchToggle = document.getElementById('auto-fetch-toggle');
const toggleHint = document.getElementById('toggle-hint');

// --- Auto-fetch toggle ---

// Load saved preference
chrome.storage.sync.get('autoFetchEnabled', (result) => {
  const enabled = result.autoFetchEnabled === true; // default: off
  autoFetchToggle.checked = enabled;
  updateToggleHint(enabled);
});

autoFetchToggle.addEventListener('change', () => {
  const enabled = autoFetchToggle.checked;
  chrome.storage.sync.set({ autoFetchEnabled: enabled });
  updateToggleHint(enabled);
});

function updateToggleHint(enabled) {
  if (enabled) {
    toggleHint.textContent = 'When enabled, job descriptions are automatically fetched when you visit a job page or click a job link from the dashboard.';
  } else {
    toggleHint.textContent = 'Auto-fetch is off. Use the button below to manually scrape the current page.';
  }
}

// --- Status display ---

function showStatus(message, type = 'info') {
  statusEl.textContent = message;
  statusEl.className = `status visible ${type}`;
}

function detectSite(url) {
  for (const site of SUPPORTED_SITES) {
    if (site.pattern.test(url)) return site.name;
  }
  return null;
}

// Poll storage for status updates (background worker writes here)
function startStatusPolling() {
  const poll = () => {
    chrome.storage.local.get('lastStatus', (result) => {
      if (result.lastStatus) {
        const { message, type, timestamp } = result.lastStatus;
        const age = Date.now() - timestamp;

        // Discard stale "info" statuses older than 30s (means the operation died)
        if (type === 'info' && age > 30000) {
          chrome.storage.local.remove('lastStatus');
          chrome.action.setBadgeText({ text: '' });
          return;
        }

        // Show success/error up to 5 minutes
        if (age < 5 * 60 * 1000) {
          const ago = age < 5000 ? '' : age < 60000 ? ` (${Math.floor(age / 1000)}s ago)` : ` (${Math.floor(age / 60000)}m ago)`;
          showStatus(`${message}${ago}`, type);

          if (type === 'success' || type === 'error') {
            scrapeBtn.disabled = false;
            scrapeBtn.textContent = 'Scrape Description';
            scrapeBtn.classList.remove('loading');
          }
        } else {
          // Older than 5 minutes — clear it
          chrome.storage.local.remove('lastStatus');
          chrome.action.setBadgeText({ text: '' });
        }
      }
    });
  };
  poll();
  return setInterval(poll, 1000);
}

const pollInterval = startStatusPolling();

// Check current tab on popup open
chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
  const tab = tabs[0];
  if (!tab?.url) {
    siteInfo.textContent = 'Cannot access this page';
    siteInfo.className = 'site-info unsupported';
    return;
  }

  const site = detectSite(tab.url);
  if (site) {
    siteInfo.textContent = `${site} job page detected`;
    siteInfo.className = 'site-info supported';
    scrapeBtn.disabled = false;
  } else {
    siteInfo.textContent = 'Not a supported job page';
    siteInfo.className = 'site-info unsupported';
  }
});

scrapeBtn.addEventListener('click', async () => {
  scrapeBtn.disabled = true;
  scrapeBtn.textContent = 'Scraping...';
  scrapeBtn.classList.add('loading');
  showStatus('Starting...', 'info');

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

    // Hand off entirely to background service worker
    chrome.runtime.sendMessage({ type: 'SCRAPE_AND_SAVE', tabId: tab.id });
    // Status updates come via storage polling above
  } catch (err) {
    showStatus(`Error: ${err.message}`, 'error');
    scrapeBtn.disabled = false;
    scrapeBtn.textContent = 'Scrape Description';
    scrapeBtn.classList.remove('loading');
  }
});
