// Firefox background service worker
// Uses Firestore REST API directly — no Firebase SDK required.

let firebaseConfig = null;

const CACHE_TTL = 10 * 60 * 1000; // 10 minutes
const CACHE_KEY = 'jobLookupCache';

// --- Firebase config ---

async function getFirebaseConfig() {
  if (firebaseConfig) return firebaseConfig;
  return new Promise((resolve, reject) => {
    chrome.storage.sync.get('firebaseConfig', (result) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      if (!result.firebaseConfig) {
        reject(new Error('Firebase config not set. Please configure it in extension options.'));
        return;
      }
      firebaseConfig = result.firebaseConfig;
      resolve(firebaseConfig);
    });
  });
}

function getBaseUrl(config) {
  return `https://firestore.googleapis.com/v1/projects/${config.projectId}/databases/gmail-job-ads/documents`;
}

// --- Job ID extraction ---

function extractJobId(url) {
  try {
    const u = new URL(url);
    if (u.hostname.includes('indeed.')) {
      return u.searchParams.get('jk') || null;
    }
    if (u.hostname.includes('linkedin.com')) {
      const pathMatch = u.pathname.match(/\/jobs\/view\/(\d+)/);
      if (pathMatch) return pathMatch[1];
      return u.searchParams.get('currentJobId') || null;
    }
    if (u.hostname.includes('glassdoor.')) {
      const jlMatch = url.match(/JL(\d+)/i);
      if (jlMatch) return jlMatch[1];
      return u.searchParams.get('jobListingId') || null;
    }
  } catch { /* ignore */ }
  return null;
}

// --- Lookup cache (persisted to storage.local across restarts) ---

function loadCache() {
  return new Promise((resolve) => {
    chrome.storage.local.get(CACHE_KEY, (result) => {
      const cached = result[CACHE_KEY];
      if (cached && (Date.now() - cached.timestamp) < CACHE_TTL) {
        resolve(cached.byJobKey);
      } else {
        resolve(null);
      }
    });
  });
}

function saveCache(byJobKey) {
  chrome.storage.local.set({ [CACHE_KEY]: { byJobKey, timestamp: Date.now() } });
}

/**
 * Fetch all job URLs via REST API (only the `url` field) and build jobId -> docId map.
 * Uses field mask to minimize data transfer.
 */
async function buildLookupCache(config) {
  const existing = await loadCache();
  if (existing) return existing;

  const baseUrl = getBaseUrl(config);
  const byJobKey = {};
  let pageToken = null;

  do {
    const url = `${baseUrl}/jobs?key=${config.apiKey}&pageSize=300&mask.fieldPaths=url${pageToken ? `&pageToken=${pageToken}` : ''}`;
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`Firestore list failed: ${resp.status}`);
    const json = await resp.json();

    for (const document of (json.documents || [])) {
      const docUrl = document.fields?.url?.stringValue || '';
      const jobId = extractJobId(docUrl);
      if (jobId) {
        const docId = document.name.split('/').pop();
        byJobKey[jobId] = docId;
      }
    }

    pageToken = json.nextPageToken || null;
  } while (pageToken);

  saveCache(byJobKey);
  return byJobKey;
}

async function findJobDocId(config, url) {
  const jobId = extractJobId(url);
  if (!jobId) return null;
  const cache = await buildLookupCache(config);
  return cache[jobId] || null;
}

async function updateJobDescription(config, docId, description) {
  const baseUrl = getBaseUrl(config);
  const resp = await fetch(
    `${baseUrl}/jobs/${docId}?updateMask.fieldPaths=description&key=${config.apiKey}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fields: { description: { stringValue: description } },
      }),
    }
  );
  if (!resp.ok) {
    const err = await resp.json();
    throw new Error(err.error?.message || 'Firestore update failed');
  }
}

// --- Status helpers ---

function setStatus(message, type) {
  chrome.storage.local.set({
    lastStatus: { message, type, timestamp: Date.now() },
  });
  if (type === 'success') {
    chrome.action.setBadgeText({ text: '✓' });
    chrome.action.setBadgeBackgroundColor({ color: '#16a34a' });
  } else if (type === 'error') {
    chrome.action.setBadgeText({ text: '!' });
    chrome.action.setBadgeBackgroundColor({ color: '#dc2626' });
  } else {
    chrome.action.setBadgeText({ text: '...' });
    chrome.action.setBadgeBackgroundColor({ color: '#6366f1' });
  }
}

// --- Message handlers ---

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type === 'SCRAPE_AND_SAVE') {
    handleScrapeAndSave(message.tabId);
    sendResponse({ started: true });
    return false;
  }
  if (message.type === 'SAVE_DESCRIPTION') {
    handleSaveDescription(message.data);
    sendResponse({ started: true });
    return false;
  }
  if (message.type === 'AUTO_SAVE_DESCRIPTION') {
    handleAutoSave(message.data);
    sendResponse({ started: true });
    return false;
  }
  return false;
});

function getContentScript(url) {
  if (/linkedin\.com\/(jobs|job)\b/i.test(url)) return 'content-scripts/linkedin.js';
  if (/indeed\./i.test(url)) return 'content-scripts/indeed.js';
  if (/glassdoor\./i.test(url)) return 'content-scripts/glassdoor.js';
  return null;
}

async function handleScrapeAndSave(tabId) {
  setStatus('Extracting job description...', 'info');
  try {
    const tab = await chrome.tabs.get(tabId);
    const script = getContentScript(tab.url || '');
    if (!script) {
      setStatus('Not a supported job page', 'error');
      return;
    }

    await chrome.scripting.executeScript({ target: { tabId }, files: [script] });
    const response = await chrome.tabs.sendMessage(tabId, { type: 'SCRAPE_JOB' });

    if (!response?.success) {
      setStatus(response?.error || 'Failed to scrape job description', 'error');
      return;
    }

    setStatus('Saving to Firestore...', 'info');
    await handleSaveDescription(response.data);
  } catch (err) {
    setStatus(`Error: ${err.message}`, 'error');
  }
}

async function handleSaveDescription(data) {
  try {
    const config = await getFirebaseConfig();
    const { url, description, title } = data;

    if (!description) {
      setStatus(`No description to save`, 'error');
      return;
    }

    const scrapedJobId = extractJobId(url);
    const docId = await findJobDocId(config, url);

    if (!docId) {
      setStatus(`No matching job found. Job ID: "${scrapedJobId || 'none'}", Title: "${title || 'unknown'}"`, 'error');
      return;
    }

    await updateJobDescription(config, docId, description);
    setStatus(`Saved description for "${title || 'job'}"`, 'success');
  } catch (err) {
    setStatus(`Error: ${err.message}`, 'error');
  }
}

async function handleAutoSave(data) {
  try {
    const config = await getFirebaseConfig();
    const { url, description, title } = data;
    if (!description) return;

    const scrapedJobId = extractJobId(url);
    console.log(`[Job Scraper] Auto-save: URL="${url}", extracted ID="${scrapedJobId}", title="${title}"`);

    const docId = await findJobDocId(config, url);
    if (!docId) {
      console.log(`[Job Scraper] No match found for job ID "${scrapedJobId}"`);
      return;
    }

    await updateJobDescription(config, docId, description);
    console.log(`[Job Scraper] Auto-saved description for "${title || 'job'}"`);
  } catch (err) {
    console.warn('[Job Scraper] Auto-save failed:', err.message);
  }
}
