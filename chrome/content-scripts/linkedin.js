// Auto-scrape on page load if enabled
chrome.storage.sync.get('autoFetchEnabled', (result) => {
  if (result.autoFetchEnabled === true) autoScrape(); // default: off
});

// LinkedIn is an SPA — watch for URL changes and re-scrape if enabled
let lastUrl = location.href;
new MutationObserver(() => {
  if (location.href !== lastUrl) {
    lastUrl = location.href;
    if (/\/jobs\/|\/job\//i.test(location.href)) {
      chrome.storage.sync.get('autoFetchEnabled', (result) => {
        if (result.autoFetchEnabled === true) runAutoScrape();
      });
    }
  }
}).observe(document.body, { childList: true, subtree: true });

// Also respond to manual scrape messages from popup
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type !== 'SCRAPE_JOB') return false;

  scrapeWithFallback()
    .then(result => sendResponse(result))
    .catch(err => sendResponse({ success: false, error: err.message }));

  return true;
});

function autoScrape() {
  if (document.readyState === 'complete') {
    runAutoScrape();
  } else {
    window.addEventListener('load', runAutoScrape);
  }
}

async function runAutoScrape() {
  const result = await scrapeWithFallback();
  if (result.success) {
    chrome.runtime.sendMessage({
      type: 'AUTO_SAVE_DESCRIPTION',
      data: result.data,
    });
  }
}

/**
 * Try DOM first (better formatting when tab is visible),
 * fall back to API (works in background tabs).
 */
async function scrapeWithFallback() {
  // Try DOM scrape first — quick check (2s), gives best formatted HTML
  const domResult = await waitForDescription(2000);
  if (domResult.success) return domResult;

  // Tab is likely in background — use API (works regardless of visibility)
  const jobId = extractLinkedInJobId();
  if (jobId) {
    const apiResult = await scrapeViaApi(jobId);
    if (apiResult.success) return apiResult;
  }

  // Last resort: longer DOM wait in case page is still loading
  return waitForDescription(12000);
}

// --- API-based scraping ---

function extractLinkedInJobId() {
  const match = location.pathname.match(/\/jobs\/view\/(\d+)/);
  if (match) return match[1];
  const params = new URLSearchParams(location.search);
  return params.get('currentJobId') || null;
}

function getCsrfToken() {
  const match = document.cookie.match(/JSESSIONID="?([^";]+)"?/);
  return match ? match[1] : '';
}

async function scrapeViaApi(jobId) {
  try {
    const csrfToken = getCsrfToken();
    if (!csrfToken) {
      console.log('[Job Scraper] No CSRF token found, skipping API scrape');
      return { success: false };
    }

    const resp = await fetch(
      `https://www.linkedin.com/voyager/api/jobs/jobPostings/${jobId}`,
      {
        headers: {
          'csrf-token': csrfToken,
          'accept': 'application/vnd.linkedin.normalized+json+2.1',
        },
      }
    );

    if (!resp.ok) {
      console.log(`[Job Scraper] API returned ${resp.status}`);
      return { success: false };
    }

    const json = await resp.json();

    // Navigate the response structure
    const posting = json.included?.find(item =>
      item.$type === 'com.linkedin.voyager.jobs.JobPosting' ||
      item.$type === 'com.linkedin.voyager.jobs.FullJobPosting'
    ) || json.data || json;

    const descObj = posting?.description || {};
    const rawText = descObj.text || '';

    if (!rawText || rawText.length < 50) {
      console.log(`[Job Scraper] API description too short (${rawText.length} chars)`);
      return { success: false };
    }

    const attributes = descObj.attributes || [];
    const description = convertToHtml(rawText, attributes);

    // Extract title
    const title = posting?.title || document.querySelector('h1')?.innerText?.trim() || null;

    // Extract company name
    let company = null;
    if (json.included) {
      const companyEntity = json.included.find(item =>
        item.$type === 'com.linkedin.voyager.organization.Company' ||
        item.name
      );
      if (companyEntity?.name) company = companyEntity.name;
    }
    if (!company) {
      const companyEl =
        document.querySelector('.job-details-jobs-unified-top-card__company-name') ||
        document.querySelector('.jobs-unified-top-card__company-name');
      company = companyEl ? companyEl.innerText.trim() : null;
    }

    return {
      success: true,
      data: { title, company, description, url: window.location.href },
    };
  } catch (err) {
    console.warn('[Job Scraper] API scrape failed:', err.message);
    return { success: false };
  }
}

/**
 * Convert LinkedIn API text + attributes to formatted HTML.
 * Attributes mark bold, italic, underline, list items, paragraphs, and links.
 */
function convertToHtml(text, attributes) {
  if (!attributes || attributes.length === 0) {
    // No attributes — use text-based formatting
    return formatPlainText(text);
  }

  // Sort attributes by start position
  const sorted = [...attributes].sort((a, b) => a.start - b.start);

  // Build HTML by processing character ranges
  let html = '';
  let i = 0;

  // Group attributes by type for processing
  const lineBreaks = new Set();
  const paragraphs = new Set();
  const bolds = [];
  const italics = [];
  const underlines = [];
  const listItems = [];
  const links = [];

  for (const attr of sorted) {
    const typeName = Object.keys(attr.type || {})[0] || attr.$type || '';

    if (typeName.includes('LineBreak')) {
      lineBreaks.add(attr.start);
    } else if (typeName.includes('Paragraph')) {
      paragraphs.add(attr.start);
    } else if (typeName.includes('Bold')) {
      bolds.push({ start: attr.start, end: attr.start + attr.length });
    } else if (typeName.includes('Italic')) {
      italics.push({ start: attr.start, end: attr.start + attr.length });
    } else if (typeName.includes('Underline')) {
      underlines.push({ start: attr.start, end: attr.start + attr.length });
    } else if (typeName.includes('ListItem')) {
      listItems.push({ start: attr.start, end: attr.start + attr.length });
    } else if (typeName.includes('Hyperlink')) {
      const url = attr.type?.[typeName]?.url || attr.url || '#';
      links.push({ start: attr.start, end: attr.start + attr.length, url });
    }
  }

  // Build HTML character by character
  for (let pos = 0; pos < text.length; pos++) {
    // Check for paragraph/line breaks at this position
    if (paragraphs.has(pos) && pos > 0) {
      html += '</p><p>';
    } else if (lineBreaks.has(pos)) {
      html += '<br>';
    }

    // Opening tags
    for (const b of bolds) { if (b.start === pos) html += '<strong>'; }
    for (const it of italics) { if (it.start === pos) html += '<em>'; }
    for (const u of underlines) { if (u.start === pos) html += '<u>'; }
    for (const li of listItems) { if (li.start === pos) html += '<li>'; }
    for (const lk of links) { if (lk.start === pos) html += `<a href="${escapeAttr(lk.url)}">`; }

    // The character itself
    html += escapeHtml(text[pos]);

    // Closing tags (at end position)
    const nextPos = pos + 1;
    for (const lk of links) { if (lk.end === nextPos) html += '</a>'; }
    for (const li of listItems) { if (li.end === nextPos) html += '</li>'; }
    for (const u of underlines) { if (u.end === nextPos) html += '</u>'; }
    for (const it of italics) { if (it.end === nextPos) html += '</em>'; }
    for (const b of bolds) { if (b.end === nextPos) html += '</strong>'; }
  }

  // Wrap in paragraphs if we used paragraph breaks
  if (paragraphs.size > 0) {
    html = '<p>' + html + '</p>';
  }

  // Wrap list items in <ul> if any
  if (listItems.length > 0) {
    html = html.replace(/(<li>)/g, (match, p1, offset) => {
      // Check if this is the first list item (no preceding </li>)
      const before = html.substring(0, offset);
      if (!before.includes('</li>') || before.lastIndexOf('</p>') > before.lastIndexOf('</li>')) {
        return '<ul>' + p1;
      }
      return p1;
    });
    // Close unclosed <ul> tags
    html = html.replace(/<\/li>(?![\s\S]*?<li>)/g, '</li></ul>');
  }

  return html || formatPlainText(text);
}

/**
 * Format plain text (no attributes) into HTML using heuristics.
 */
function formatPlainText(text) {
  if (!text) return '';

  const lines = text.split('\n');
  let html = '';
  let inList = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      if (inList) { html += '</ul>'; inList = false; }
      html += '<br>';
      continue;
    }

    // Bullet points
    if (/^[•·\-–—\*]\s+/.test(trimmed)) {
      if (!inList) { html += '<ul>'; inList = true; }
      html += `<li>${escapeHtml(trimmed.replace(/^[•·\-–—\*]\s+/, ''))}</li>`;
      continue;
    }

    if (inList) { html += '</ul>'; inList = false; }

    // Short lines (likely headers)
    if (trimmed.length < 60 && trimmed === trimmed.replace(/[.!?,;:]$/, '') &&
        /^[A-Z]/.test(trimmed) && !trimmed.includes('.')) {
      html += `<strong>${escapeHtml(trimmed)}</strong><br>`;
      continue;
    }

    html += `<p>${escapeHtml(trimmed)}</p>`;
  }

  if (inList) html += '</ul>';
  return html;
}

function escapeHtml(str) {
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeAttr(str) {
  return str.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// --- DOM-based scraping (fallback, requires visible tab) ---

function waitForDescription(maxWait = 8000) {
  return new Promise((resolve) => {
    const start = Date.now();

    function attempt() {
      const result = scrapeDom();
      if (result.success) {
        resolve(result);
        return;
      }
      if (Date.now() - start < maxWait) {
        setTimeout(attempt, 500);
        return;
      }
      resolve({ success: false, error: 'Timed out waiting for description' });
    }

    attempt();
  });
}

function scrapeDom() {
  const expandableBox = document.querySelector('[data-testid="expandable-text-box"]');
  const descEl = expandableBox ? findDescriptionContainer(expandableBox) : null;

  const titleEl =
    document.querySelector('.job-details-jobs-unified-top-card__job-title') ||
    document.querySelector('.jobs-unified-top-card__job-title') ||
    document.querySelector('[class*="top-card"] h1') ||
    document.querySelector('h1.t-24') ||
    document.querySelector('h1');

  const companyEl =
    document.querySelector('.job-details-jobs-unified-top-card__company-name') ||
    document.querySelector('.jobs-unified-top-card__company-name') ||
    document.querySelector('[class*="top-card"] [class*="company"]') ||
    document.querySelector('[class*="top-card"] span a');

  if (!descEl) return { success: false };

  let description = descEl.innerHTML.trim();
  description = cleanDescription(description);

  if (!description || description.length < 50) return { success: false };

  const title = titleEl ? titleEl.innerText.trim() : null;
  const company = companyEl ? companyEl.innerText.trim() : null;

  return {
    success: true,
    data: { title, company, description, url: window.location.href },
  };
}

function findDescriptionContainer(expandableBox) {
  let el = expandableBox.parentElement;
  for (let i = 0; i < 5; i++) {
    if (!el) break;
    if (el.querySelector('hr') && el.querySelector('[data-testid="expandable-text-box"]')) {
      return el;
    }
    el = el.parentElement;
  }
  return expandableBox;
}

function cleanDescription(html) {
  const container = document.createElement('div');
  container.innerHTML = html;

  container.querySelectorAll('button, [class*="show-more"], [class*="see-more"]').forEach(el => el.remove());
  container.querySelectorAll('[aria-hidden="true"], [style*="display: none"], [style*="display:none"]').forEach(el => el.remove());
  container.querySelectorAll('h2').forEach(el => {
    if (el.textContent.trim() === 'About the job') el.remove();
  });

  return container.innerHTML.trim();
}
