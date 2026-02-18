# Job Description Scraper

Browser extension that scrapes job descriptions from LinkedIn, Indeed, and Glassdoor and saves them to Firestore.

Companion extension for the [Gmail Job Ads](https://github.com/your-username/gmail-job-ads-fetching) dashboard.

## Setup

### Chrome
1. Clone this repo
2. Go to `chrome://extensions/` → enable **Developer mode** → **Load unpacked** → select the `chrome/` folder
3. Click extension icon → **Options** → enter your Firebase config

### Firefox
1. Clone this repo
2. Go to `about:debugging` → **This Firefox** → **Load Temporary Add-on** → select `firefox/manifest.json`
3. Click extension icon → **Options** → enter your Firebase config

## Usage

- Visit a job page on LinkedIn, Indeed, or Glassdoor
- Click the extension icon → **Scrape Description**
- Or toggle **Auto-fetch** to scrape automatically when visiting job pages
