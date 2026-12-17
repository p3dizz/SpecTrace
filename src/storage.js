import { DEFAULT_SETTINGS, ONBOARDING_STORAGE_KEY, STORAGE_KEY } from './config.js';

export function loadSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_SETTINGS };
    const merged = { ...DEFAULT_SETTINGS };
    for (const key of Object.keys(DEFAULT_SETTINGS)) {
      if (key in parsed && typeof parsed[key] === typeof DEFAULT_SETTINGS[key]) {
        merged[key] = parsed[key];
      }
    }
    return merged;
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore quota/storage errors in private browsing
  }
}

export function resetSettings(targetSettings) {
  Object.assign(targetSettings, DEFAULT_SETTINGS);
  saveSettings(targetSettings);
  return targetSettings;
}

export function isOnboardingDone() {
  try {
    return localStorage.getItem(ONBOARDING_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setOnboardingDone(done) {
  try {
    if (done) localStorage.setItem(ONBOARDING_STORAGE_KEY, '1');
    else localStorage.removeItem(ONBOARDING_STORAGE_KEY);
  } catch {
    // Ignore
  }
}
