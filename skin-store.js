import { SKIN_DEFS, SKIN_KINDS, createDoc, hasInk, sanitizeDoc } from './drawing-core.js';

export const STORAGE_KEY = 'paperWarSkins.v1';
export const SHARE_PREFIX = 'PF1.';
const SHARE_FORMAT = 'paper-frontline-skins';
const SHARE_VERSION = 1;
// 分享码纯文本可能有数百 KB；上限用于防止误粘贴超大文本拖死页面。
const MAX_SHARE_CHARS = 2500000;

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

function toBase64Url(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(encoded) {
  const normalized = encoded.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

const round1 = (v) => Math.round(v * 10) / 10;

// 把有墨迹的涂鸦编码成可复制、可发到群聊的分享码：PF1.<base64url(UTF-8 JSON)>。
// 只序列化向量笔画（不含位图），导入端始终重新走 sanitizeDoc 校验，不执行任何代码。
export function encodeSkinShare(docs) {
  const skins = [];
  for (const kind of SKIN_KINDS) {
    const doc = sanitizeDoc(docs && docs[kind], kind);
    if (!hasInk(doc)) continue;
    skins.push({
      k: kind,
      o: doc.orientation,
      s: doc.strokes.map((stroke) => [
        stroke.tool === 'eraser' ? 1 : 0,
        stroke.color,
        round1(stroke.width),
        stroke.points.flatMap((p) => [round1(p.x), round1(p.y)]),
      ]),
    });
  }
  if (!skins.length) return { ok: false, error: '还没有画好的涂鸦可分享，先画几笔吧' };
  const payload = { format: SHARE_FORMAT, version: SHARE_VERSION, skins };
  const code = SHARE_PREFIX + toBase64Url(JSON.stringify(payload));
  if (code.length > MAX_SHARE_CHARS) return { ok: false, error: '涂鸦细节太多，分享码过长；可先点“一键优化”清理杂点再复制' };
  return { ok: true, code, bytes: code.length };
}

export function decodeSkinShare(input) {
  if (typeof input !== 'string') return { ok: false, error: '分享码为空，请先粘贴' };
  const raw = input.trim().replace(/\s+/g, '');
  if (!raw) return { ok: false, error: '分享码为空，请先粘贴' };
  if (raw.length > MAX_SHARE_CHARS) return { ok: false, error: '分享码过长或无效' };
  if (!raw.startsWith(SHARE_PREFIX)) return { ok: false, error: '分享码无效：应以 PF1. 开头' };
  let payload;
  try {
    payload = JSON.parse(fromBase64Url(raw.slice(SHARE_PREFIX.length)));
  } catch (err) {
    return { ok: false, error: '分享码无效或已损坏，请确认完整复制' };
  }
  if (!payload || typeof payload !== 'object' || payload.format !== SHARE_FORMAT || payload.version !== SHARE_VERSION || !Array.isArray(payload.skins)) {
    return { ok: false, error: '分享码格式不受支持' };
  }
  const docs = {};
  let imported = 0;
  for (const entry of payload.skins) {
    if (!entry || typeof entry !== 'object') continue;
    const kind = entry.k;
    if (!SKIN_DEFS[kind]) continue;
    if (!Array.isArray(entry.s)) continue;
    const strokes = [];
    for (const st of entry.s) {
      if (!Array.isArray(st) || st.length < 4 || !Array.isArray(st[3])) continue;
      const coords = st[3];
      const points = [];
      for (let i = 0; i + 1 < coords.length; i += 2) {
        points.push({ x: Number(coords[i]), y: Number(coords[i + 1]) });
      }
      strokes.push({
        tool: st[0] === 1 ? 'eraser' : 'pen',
        color: typeof st[1] === 'string' ? st[1] : '#2b2218',
        width: Number(st[2]),
        points,
      });
    }
    const doc = sanitizeDoc({
      version: 2, kind, orientation: entry.o,
      strokes,
    }, kind);
    if (hasInk(doc)) {
      docs[kind] = doc;
      imported++;
    }
  }
  if (!imported) return { ok: false, error: '分享码里没有可导入的涂鸦' };
  return { ok: true, docs, kinds: Object.keys(docs) };
}
