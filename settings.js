import { DIFFICULTIES } from './config.js';

export const SETTINGS_KEY = 'paperWarSettings.v2';

export function defaultSettings() {
  return { difficulty: 'easy', unlocked: false, muted: false };
}

export function loadSettings() {
  const result = defaultSettings();
  try {
    if (typeof localStorage === 'undefined') return result;
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return result;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return result;
    result.unlocked = parsed.unlocked === true;
    result.muted = parsed.muted === true;
    result.difficulty = result.unlocked && DIFFICULTIES[parsed.difficulty] ? parsed.difficulty : 'easy';
  } catch (err) {
    console.warn('读取设置失败，使用默认值', err);
  }
  return result;
}

export function saveSettings(settings) {
  try {
    if (typeof localStorage === 'undefined') return false;
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({
      difficulty: DIFFICULTIES[settings.difficulty] ? settings.difficulty : 'easy',
      unlocked: settings.unlocked === true,
      muted: settings.muted === true,
    }));
    return true;
  } catch (err) {
    console.warn('保存设置失败', err);
    return false;
  }
}
