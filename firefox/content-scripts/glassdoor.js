// Auto-scrape on page load if enabled
chrome.storage.sync.get('autoFetchEnabled', (result) => {
  if (result.autoFetchEnabled === true) autoScrape(); // default: off
});

// Also respond to manual scrape messages from popup
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type !== 'SCRAPE_JOB') return false;

  waitForDescription()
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

function runAutoScrape() {
  waitForDescription(10000).then(result => {
    if (result.success) {
      chrome.runtime.sendMessage({
        type: 'AUTO_SAVE_DESCRIPTION',
        data: result.data,
      });
    }
  });
}

function waitForDescription(maxWait = 8000) {
  return new Promise((resolve) => {
    const start = Date.now();

    function attempt() {
      const result = scrape();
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

function scrape() {
  const descEl =
    document.querySelector('.jobDescriptionContent') ||
    document.querySelector('[class*="JobDetails_jobDescription"]') ||
    document.querySelector('.desc');

  const titleEl =
    document.querySelector('[data-test="job-title"]') ||
    document.querySelector('[class*="JobDetails_jobTitle"]');

  const companyEl =
    document.querySelector('[data-test="employer-name"]') ||
    document.querySelector('[class*="EmployerProfile_employerName"]');

  const description = descEl ? descEl.innerHTML.trim() : null;
  const title = titleEl ? titleEl.innerText.trim() : null;
  // Strip trailing rating (e.g. "Matts Staffing 1.0" → "Matts Staffing")
  let company = companyEl ? companyEl.innerText.trim() : null;
  if (company) {
    company = company.replace(/\s+\d+\.\d+\s*$/, '').trim();
  }

  if (!description) return { success: false };

  return {
    success: true,
    data: { title, company, description, url: window.location.href },
  };
}
