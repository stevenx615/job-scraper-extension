import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.3.0/firebase-app.js';
import {
  getFirestore,
  collection,
  query,
  where,
  getDocs,
  updateDoc,
  doc,
} from 'https://www.gstatic.com/firebasejs/11.3.0/firebase-firestore.js';

let app = null;
let db = null;

// Cache persisted to chrome.storage.local so it survives service worker restarts
const CACHE_TTL = 10 * 60 * 1000; // 10 minutes
const CACHE_KEY = 'jobLookupCache';

async function getFirebaseConfig() {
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
      resolve(result.firebaseConfig);
    });
  });
}

async function initFirebase() {
  if (db) return db;
  const config = await getFirebaseConfig();
  app = initializeApp(config);
  db = getFirestore(app, 'gmail-job-ads');
  return db;
}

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
      // Try JL ID in path (e.g. ...JL1234567890.htm)
      const jlMatch = url.match(/JL(\d+)/i);
      if (jlMatch) return jlMatch[1];
      // Try jobListingId param
      return u.searchParams.get('jobListingId') || null;
    }
  } catch { /* ignore */ }
  return null;
}

/**
 * Load the lookup cache from chrome.storage.local.
 * Returns null if missing or expired.
 */
function loadCache() {
  return new Promise((resolve) => {
    chrome.storage.local.get(CACHE_KEY, (result) => {
      const cached = result[CACHE_KEY];
      if (cached && (Date.now() - cached.timestamp) < CACHE_TTL) {
        resolve(cached.byJobKey); // plain object: jobId -> docId
      } else {
        resolve(null);
      }
    });
  });
}

function saveCache(byJobKey) {
  chrome.storage.local.set({
    [CACHE_KEY]: { byJobKey, timestamp: Date.now() },
  });
}

/**
 * Build lookup cache by scanning all jobs. Persists to chrome.storage.local
 * so the expensive full scan only runs once per 10 minutes across restarts.
 */
async function buildLookupCache(firestore) {
  const existing = await loadCache();
  if (existing) return existing;

  const snapshot = await getDocs(query(collection(firestore, 'jobs')));
  const byJobKey = {};
  for (const d of snapshot.docs) {
    const jobId = extractJobId(d.data().url || '');
    if (jobId) byJobKey[jobId] = d.id;
  }

  saveCache(byJobKey);
  return byJobKey;
}

async function findJobDocId(firestore, url) {
  const jobId = extractJobId(url);
  if (!jobId) return null;

  const cache = await buildLookupCache(firestore);
  return cache[jobId] || null;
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
    // Silent auto-save — no badge/status updates, just save if job exists
    handleAutoSave(message.data);
    sendResponse({ started: true });
    return false;
  }

  return false;
});

function getContentScript(url) {
  if (/linkedin\.com\/(jobs|job)\b/i.test(url)) return 'content-scripts/linkedin.js';
  if (/indeed\.com/i.test(url)) return 'content-scripts/indeed.js';
  if (/glassdoor\./i.test(url)) return 'content-scripts/glassdoor.js';
  return null;
}

async function handleScrapeAndSave(tabId) {
  setStatus('Extracting job description...', 'info');

  try {
    // Get tab URL to determine which content script to inject
    const tab = await chrome.tabs.get(tabId);
    const script = getContentScript(tab.url || '');

    if (!script) {
      setStatus('Not a supported job page', 'error');
      return;
    }

    // Inject content script to ensure it's loaded (idempotent — listeners just re-register)
    await chrome.scripting.executeScript({
      target: { tabId },
      files: [script],
    });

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
    const firestore = await initFirebase();
    const { url, description, title, company } = data;

    if (!description) {
      setStatus(`No description to save. Scraped title: "${title || 'none'}", content length: ${description?.length || 0}`, 'error');
      return;
    }

    const scrapedJobId = extractJobId(url);
    const docId = await findJobDocId(firestore, url);

    if (!docId) {
      setStatus(`No matching job found. Job ID: "${scrapedJobId || 'none'}", Title: "${title || 'unknown'}"`, 'error');
      return;
    }

    await updateDoc(doc(firestore, 'jobs', docId), { description });

    setStatus(`Saved description for "${title || 'job'}"`, 'success');
  } catch (err) {
    setStatus(`Error: ${err.message}`, 'error');
  }
}

async function handleAutoSave(data) {
  try {
    const firestore = await initFirebase();
    const { url, description, title, company } = data;
    if (!description) return;

    const scrapedJobId = extractJobId(url);
    console.log(`[Job Scraper] Auto-save: URL="${url}", extracted ID="${scrapedJobId}", title="${title}"`);

    const docId = await findJobDocId(firestore, url);
    if (!docId) {
      console.log(`[Job Scraper] No match found for job ID "${scrapedJobId}". Cache has ${lookupCache?.byJobKey?.size || 0} entries.`);
      return;
    }

    await updateDoc(doc(firestore, 'jobs', docId), { description });
    console.log(`[Job Scraper] Auto-saved description for "${title || 'job'}"`);
  } catch (err) {
    console.warn('[Job Scraper] Auto-save failed:', err.message);
  }
}
