# Job Description Scraper

A Chrome extension that scrapes job descriptions from LinkedIn, Indeed, and Glassdoor and saves them to Firebase Firestore. Designed as a companion to the [Gmail Job Ads](https://github.com/your-username/gmail-job-ads-fetching) dashboard app.

## Features

- **Multi-site support** — Scrapes job descriptions from LinkedIn, Indeed, and Glassdoor (including regional variants like `.ca`, `.co.uk`, `.co.in`)
- **Manual & auto-fetch** — Scrape the current page with a button click, or enable auto-fetch to scrape descriptions automatically when you visit job pages
- **LinkedIn API fallback** — Uses LinkedIn's API when the tab is in the background, falls back to DOM scraping when the tab is active (better formatting)
- **Firestore integration** — Writes directly to the same Firestore database used by the main dashboard, matching jobs by their extracted job ID
- **Real-time dashboard updates** — Descriptions appear on the dashboard in real-time via Firestore listeners
- **Status indicators** — Badge icon and persistent status messages show scraping progress and results

## How It Works

1. When you visit a job page (or click a job title from the dashboard), the extension's content script extracts the job description from the page
2. The background service worker matches the job to an existing entry in Firestore using the site-specific job ID (e.g., Indeed's `jk` parameter, LinkedIn's job view ID, Glassdoor's `JL` ID)
3. The `description` field is written to the matching Firestore document
4. The dashboard picks up the change in real-time

## Installation

1. Clone this repository
2. Open `chrome://extensions/` in Chrome
3. Enable **Developer mode** (top right)
4. Click **Load unpacked** and select the extension folder
5. Click the extension icon → go to **Options** to enter your Firebase config

## Configuration

Open the extension's options page and enter your Firebase project credentials:

| Field | Description |
|-------|-------------|
| API Key | Firebase API key |
| Auth Domain | `your-project.firebaseapp.com` |
| Project ID | Firebase project ID |
| Storage Bucket | `your-project.appspot.com` |
| Messaging Sender ID | Firebase messaging sender ID |
| App ID | Firebase app ID |

These should match the credentials used by the main dashboard app. The extension connects to the Firestore database named `gmail-job-ads`.

## Usage

### Manual Scrape
1. Navigate to a job page on LinkedIn, Indeed, or Glassdoor
2. Click the extension icon
3. Click **Scrape Description**
4. Status shows success or error

### Auto-Fetch
1. Click the extension icon and toggle **Auto-fetch descriptions** on
2. Job descriptions are automatically scraped whenever you visit a supported job page
3. Also enable auto-fetch in the dashboard settings (Settings → Job Management → Auto-fetch job descriptions) to see the scraping indicator when clicking job titles

## Project Structure

```
job-scraper-extension/
├── manifest.json                # MV3 config: permissions, content scripts, popup
├── background.js                # Service worker: Firebase init, job matching, Firestore writes
├── popup/
│   ├── popup.html               # Extension popup UI
│   ├── popup.js                 # Popup logic: site detection, scrape trigger, status polling
│   └── popup.css                # Dark theme popup styling
├── content-scripts/
│   ├── linkedin.js              # LinkedIn scraper (API + DOM strategies)
│   ├── indeed.js                # Indeed scraper (DOM-based)
│   └── glassdoor.js             # Glassdoor scraper (DOM-based)
├── options/
│   ├── options.html             # Firebase config form
│   └── options.js               # Save/load config from chrome.storage
├── lib/
│   └── firebase-config.js       # Firebase initialization helper
└── icons/
    ├── icon16.png
    ├── icon48.png
    └── icon128.png
```

## Supported Sites

| Site | Job ID Source | Scraping Method |
|------|-------------|-----------------|
| LinkedIn | `/jobs/view/{id}` path or `currentJobId` param | API (background) + DOM (foreground) |
| Indeed | `jk` query parameter | DOM |
| Glassdoor | `JL{id}` in URL path or `jobListingId` param | DOM |

## Permissions

| Permission | Reason |
|-----------|--------|
| `activeTab` | Access the current tab to inject content scripts |
| `storage` | Persist Firebase config and auto-fetch preference |
| `scripting` | Programmatically inject content scripts |
| `tabs` | Detect tab URL for site-specific scraping |
| Host permissions | Access LinkedIn, Indeed, and Glassdoor pages |

## Related

- [Gmail Job Ads Dashboard](https://github.com/your-username/gmail-job-ads-fetching) — The main React app that fetches job postings from Gmail and displays them in a dashboard
