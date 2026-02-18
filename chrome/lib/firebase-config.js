// Firebase configuration is loaded from chrome.storage.sync
// Set via the extension options page (options/options.html)
//
// Required fields:
//   apiKey, authDomain, projectId, storageBucket, messagingSenderId, appId
//
// The config should match the main Gmail Job Ads app's Firebase project
// Database name: 'gmail-job-ads'

export async function getFirebaseConfig() {
  return new Promise((resolve, reject) => {
    chrome.storage.sync.get('firebaseConfig', (result) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve(result.firebaseConfig || null);
    });
  });
}

export async function saveFirebaseConfig(config) {
  return new Promise((resolve, reject) => {
    chrome.storage.sync.set({ firebaseConfig: config }, () => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve();
    });
  });
}
