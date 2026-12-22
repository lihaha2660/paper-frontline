import { SKIN_KINDS, createDoc, sanitizeDoc } from './drawing-core.js';

export const STORAGE_KEY = 'paperWarSkins.v1';

export function emptySkinDocs() {
  const docs = {};
  for (const kind of SKIN_KINDS) docs[kind] = createDoc(kind);
  return docs;
}

export function loadSkinDocs() {
  const result = emptySkinDocs();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return result;
    const parsed = JSON.parse(raw);
    for (const kind of SKIN_KINDS) {
      if (parsed && parsed[kind]) result[kind] = sanitizeDoc(parsed[kind], kind);
    }
  } catch (err) {
    console.warn('读取涂鸦存档失败', err);
  }
  return result;
}

export function saveSkinDocs(docs) {
  const payload = {};
  for (const kind of SKIN_KINDS) payload[kind] = sanitizeDoc(docs[kind], kind);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  return payload;
}
