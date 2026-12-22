import { SKIN_DEFS, hasInk, inkBounds } from './drawing-core.js';

export const INK = '#2b2118';
export const PAPER = '#efe2c8';
export const PAPER_LIGHT = '#f7edd8';
export const TEAM_COLORS = ['#a33028', '#2f5f8c'];
export const TEAM_COLORS_SOFT = ['rgba(163,48,40,0.18)', 'rgba(47,95,140,0.18)'];

export function makeCanvas(width, height) {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  return c;
}

export function fitRect(srcW, srcH, dstW, dstH, padding = 0) {
  const sw = Math.max(1, srcW);
  const sh = Math.max(1, srcH);
  const scale = Math.min((dstW - padding * 2) / sw, (dstH - padding * 2) / sh);
  const w = sw * scale;
  const h = sh * scale;
  return { x: (dstW - w) / 2, y: (dstH - h) / 2, w, h };
}

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function createPaperTexture(size = 768) {
  const canvas = makeCanvas(size, size);
  const ctx = canvas.getContext('2d');
  const rand = rng(0x5eed1234);
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, size, size);

  const image = ctx.getImageData(0, 0, size, size);
  const data = image.data;
  for (let i = 0; i < data.length; i += 4) {
    const n = (rand() - 0.5) * 13;
    data[i] = Math.max(0, Math.min(255, data[i] + n));
    data[i + 1] = Math.max(0, Math.min(255, data[i + 1] + n * 0.92));
    data[i + 2] = Math.max(0, Math.min(255, data[i + 2] + n * 0.78));
  }
  ctx.putImageData(image, 0, 0);

  for (let i = 0; i < 9; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 60 + rand() * 180;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(105,72,36,${0.04 + rand() * 0.04})`);
    g.addColorStop(1, 'rgba(105,72,36,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  ctx.lineCap = 'round';
  for (let i = 0; i < 420; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const len = 4 + rand() * 26;
    const ang = rand() * Math.PI;
    ctx.strokeStyle = rand() > 0.5 ? `rgba(95,70,40,${0.025 + rand() * 0.035})` : `rgba(255,250,236,${0.12 + rand() * 0.16})`;
    ctx.lineWidth = 0.5 + rand() * 0.9;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    ctx.stroke();
  }
  return canvas;
}

export function drawStrokes(ctx, strokes, options = {}) {
  const minWidth = options.minWidth || 0;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const stroke of strokes || []) {
    const pts = stroke.points || [];
    if (!pts.length) continue;
    ctx.globalCompositeOperation = stroke.tool === 'eraser' ? 'destination-out' : 'source-over';
    ctx.strokeStyle = stroke.tool === 'eraser' ? 'rgba(0,0,0,1)' : (stroke.color || INK);
    ctx.fillStyle = ctx.strokeStyle;
    let width = Math.max(0.8, stroke.width || 6);
    if (minWidth > 0) width = Math.max(width, stroke.tool === 'eraser' ? minWidth * 1.6 : minWidth);
    ctx.lineWidth = width;

    if (pts.length === 1) {
      ctx.beginPath();
      ctx.arc(pts[0].x, pts[0].y, ctx.lineWidth / 2, 0, Math.PI * 2);
      ctx.fill();
      continue;
    }
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    if (pts.length === 2) {
      ctx.lineTo(pts[1].x, pts[1].y);
    } else {
      for (let i = 1; i < pts.length - 1; i++) {
        const midX = (pts[i].x + pts[i + 1].x) / 2;
        const midY = (pts[i].y + pts[i + 1].y) / 2;
        ctx.quadraticCurveTo(pts[i].x, pts[i].y, midX, midY);
      }
      ctx.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
    }
    ctx.stroke();
  }
  ctx.restore();
}

function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

function drawFlag(ctx, x, y, poleH, teamColor, dir = 1) {
  ctx.save();
  ctx.strokeStyle = INK;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x, y - poleH);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x, y - poleH);
  ctx.lineTo(x + dir * 46, y - poleH + 14);
  ctx.lineTo(x, y - poleH + 30);
  ctx.closePath();
  ctx.fillStyle = teamColor;
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.restore();
}

function rotateCopy(source, angle) {
  if (!angle) return source;
  const out = makeCanvas(source.width, source.height);
  const ctx = out.getContext('2d');
  ctx.translate(source.width / 2, source.height / 2);
  ctx.rotate(angle);
  ctx.drawImage(source, -source.width / 2, -source.height / 2);
  return out;
}

// 基础单兵朝右绘制，再统一旋转为红方朝上 / 蓝方朝下，涂鸦与默认美术方向一致。
function drawDefaultUnit(teamColor, facingDown) {
  const temp = makeCanvas(256, 256);
  const ctx = temp.getContext('2d');
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  ctx.fillStyle = '#e6d5b6';
  ctx.strokeStyle = INK;
  ctx.lineWidth = 7;
  roundRect(ctx, 34, 176, 188, 46, 23);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = PAPER_LIGHT;
  ctx.lineWidth = 6;
  for (const cx of [78, 144, 198]) {
    ctx.beginPath();
    ctx.arc(cx, 199, 19, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, 199, 6, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.fillStyle = '#ead9ba';
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(64, 150);
  ctx.lineTo(184, 150);
  ctx.lineTo(214, 180);
  ctx.lineTo(40, 180);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.strokeStyle = teamColor;
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(72, 165);
  ctx.lineTo(198, 165);
  ctx.stroke();

  ctx.strokeStyle = INK;
  ctx.fillStyle = '#efdfc1';
  ctx.lineWidth = 7;
  roundRect(ctx, 100, 94, 88, 58, 14);
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(178, 124);
  ctx.lineTo(232, 108);
  ctx.lineWidth = 12;
  ctx.stroke();

  ctx.fillStyle = PAPER_LIGHT;
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(126, 94, 14, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = PAPER_LIGHT;
  ctx.strokeStyle = INK;
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(82, 66, 11, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(82, 77);
  ctx.lineTo(82, 112);
  ctx.moveTo(82, 86);
  ctx.lineTo(100, 98);
  ctx.stroke();

  drawFlag(ctx, 44, 148, 64, teamColor);
  return rotateCopy(temp, facingDown ? Math.PI / 2 : -Math.PI / 2);
}

function drawDefaultFortress(teamColor, facingDown) {
  const temp = makeCanvas(256, 256);
  const ctx = temp.getContext('2d');
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.fillStyle = '#ead9ba';
  ctx.strokeStyle = INK;
  ctx.lineWidth = 7;

  for (const x of [48, 92, 136, 180]) {
    ctx.fillStyle = '#efdfc1';
    ctx.fillRect(x, 52, 30, 50);
    ctx.strokeRect(x, 52, 30, 50);
  }
  ctx.fillStyle = '#e6d5b6';
  ctx.lineWidth = 7;
  roundRect(ctx, 38, 92, 180, 138, 8);
  ctx.fill();
  ctx.stroke();
  ctx.strokeStyle = 'rgba(43,33,24,0.38)';
  ctx.lineWidth = 3;
  for (const y of [130, 168]) {
    ctx.beginPath();
    ctx.moveTo(44, y);
    ctx.lineTo(212, y);
    ctx.stroke();
  }
  for (const [x1, y1, x2, y2] of [[96, 96, 96, 130], [156, 130, 156, 168], [110, 168, 110, 226], [178, 168, 178, 226]]) {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }
  ctx.fillStyle = '#6b4f33';
  ctx.globalAlpha = 0.55;
  ctx.strokeStyle = INK;
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(106, 226);
  ctx.lineTo(106, 184);
  ctx.quadraticCurveTo(128, 158, 150, 184);
  ctx.lineTo(150, 226);
  ctx.closePath();
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.stroke();
  drawFlag(ctx, 128, 106, 80, teamColor);
  return rotateCopy(temp, facingDown ? Math.PI : 0);
}

// 宽版城墙：红方城垛朝上迎敌，蓝方整体旋转 180° 朝下。
function drawDefaultWall(teamColor, facingDown) {
  const temp = makeCanvas(512, 288);
  const ctx = temp.getContext('2d');
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const body = '#e6d5b6';

  ctx.fillStyle = body;
  ctx.strokeStyle = INK;
  ctx.lineWidth = 8;
  roundRect(ctx, 20, 94, 472, 168, 10);
  ctx.fill();
  ctx.stroke();

  // 城垛
  ctx.fillStyle = '#efdfc1';
  ctx.lineWidth = 7;
  for (let i = 0; i < 7; i++) {
    const x = 42 + i * 64;
    roundRect(ctx, x, 54, 42, 60, 4);
    ctx.fill();
    ctx.stroke();
  }
  // 重新盖住城垛底部，让它们融入墙体
  ctx.fillStyle = body;
  ctx.fillRect(28, 100, 456, 14);

  // 砖缝
  ctx.strokeStyle = 'rgba(43,33,24,0.28)';
  ctx.lineWidth = 3;
  for (const y of [136, 178, 220]) {
    ctx.beginPath();
    ctx.moveTo(26, y);
    ctx.lineTo(486, y);
    ctx.stroke();
  }
  const joints = [
    [86, 102, 86, 136], [168, 102, 168, 136], [262, 102, 262, 136], [350, 102, 350, 136], [430, 102, 430, 136],
    [52, 136, 52, 178], [132, 136, 132, 178], [218, 136, 218, 178], [308, 136, 308, 178], [398, 136, 398, 178], [462, 136, 462, 178],
    [88, 178, 88, 220], [176, 178, 176, 220], [262, 178, 262, 220], [344, 178, 344, 220], [422, 178, 422, 220],
    [56, 220, 56, 262], [146, 220, 146, 262], [366, 220, 366, 262], [454, 220, 454, 262],
  ];
  for (const [x1, y1, x2, y2] of joints) {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }

  // 队色饰带
  ctx.strokeStyle = teamColor;
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.moveTo(44, 248);
  ctx.lineTo(204, 248);
  ctx.moveTo(308, 248);
  ctx.lineTo(468, 248);
  ctx.stroke();

  // 城门
  ctx.fillStyle = '#6b4f33';
  ctx.globalAlpha = 0.58;
  ctx.strokeStyle = INK;
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(210, 262);
  ctx.lineTo(210, 214);
  ctx.quadraticCurveTo(256, 168, 302, 214);
  ctx.lineTo(302, 262);
  ctx.closePath();
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(256, 198);
  ctx.lineTo(256, 262);
  ctx.stroke();

  drawFlag(ctx, 256, 106, 92, teamColor, -1);
  return rotateCopy(temp, facingDown ? Math.PI : 0);
}

export function createDefaultSprites() {
  return {
    unit: { red: drawDefaultUnit(TEAM_COLORS[0], false), blue: drawDefaultUnit(TEAM_COLORS[1], true) },
    fortress: { red: drawDefaultFortress(TEAM_COLORS[0], false), blue: drawDefaultFortress(TEAM_COLORS[1], true) },
    wall: { red: drawDefaultWall(TEAM_COLORS[0], false), blue: drawDefaultWall(TEAM_COLORS[1], true) },
  };
}

export function skinBakeSize(kind) {
  if (kind === 'wall') return { width: 512, height: 288 };
  return { width: 256, height: 256 };
}

function addOutline(source, color, thickness) {
  if (!(thickness > 0)) return source;
  const out = makeCanvas(source.width, source.height);
  const ctx = out.getContext('2d');
  const mask = makeCanvas(source.width, source.height);
  const mctx = mask.getContext('2d');
  mctx.drawImage(source, 0, 0);
  mctx.globalCompositeOperation = 'source-in';
  mctx.fillStyle = color;
  mctx.fillRect(0, 0, mask.width, mask.height);
  const steps = 20;
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    ctx.drawImage(mask, Math.cos(a) * thickness, Math.sin(a) * thickness);
  }
  ctx.drawImage(source, 0, 0);
  return out;
}

function rotateForOrientation(source, orientation) {
  if (orientation === 'right') return rotateCopy(source, Math.PI / 2);
  if (orientation === 'down') return rotateCopy(source, Math.PI);
  if (orientation === 'left') return rotateCopy(source, -Math.PI / 2);
  return source;
}

/* ---------- 烘焙缓存（LRU）----------
 * bakeDoc 包含裁剪、重采样和 20 次轮廓扩散，低端手机上每次可感知。
 * 用“朝向 + 笔画几何/颜色/笔宽”的内容指纹做键：内容没变直接复用整张成品贴图；
 * 撤销回到旧状态、工坊预览与战场应用同一份涂鸦、重复保存都能命中缓存。 */
const BAKE_CACHE_LIMIT = 16;
const bakeCache = new Map();

function bakeFingerprint(doc, kind) {
  let h1 = 2166136261;
  let h2 = 3735928559;
  const mix = (value) => {
    const v = value >>> 0;
    h1 = Math.imul(h1 ^ v, 16777619) >>> 0;
    h2 = Math.imul(h2 ^ (v + 0x9e3779b9 + (h2 << 6) + (h2 >>> 2)), 2246822519) >>> 0;
  };
  const str = (text) => {
    for (let i = 0; i < text.length; i++) mix(text.charCodeAt(i));
    mix(31);
  };
  const num = (n) => {
    const q = Math.round((Number.isFinite(n) ? n : 0) * 1000);
    mix(q & 0xffffffff);
    mix(Math.floor(q / 4294967296));
    mix(23);
  };
  str(kind); str(doc.orientation || 'up'); num(doc.width); num(doc.height);
  const strokes = doc.strokes || [];
  num(strokes.length);
  for (const s of strokes) {
    str(s.tool || 'pen'); str(String(s.color || '')); num(s.width || 0);
    const pts = s.points || [];
    num(pts.length);
    for (const p of pts) { num(p.x); num(p.y); }
  }
  return `${kind}:${h1.toString(36)}:${h2.toString(36)}`;
}

export function clearBakeCache() {
  bakeCache.clear();
}

// 把矢量涂鸦烘焙成战场贴图：按实际墨迹包围盒裁剪 + 8% 留白 + 等比缩放 +
// 最小笔画宽度 + 纸色描边。只影响外观，不影响碰撞、血量或攻击。
export function bakeDoc(doc, kind) {
  if (!doc || !hasInk(doc)) return null;
  const def = SKIN_DEFS[kind] || SKIN_DEFS.unit;
  const cacheKey = bakeFingerprint(doc, def.key);
  if (bakeCache.has(cacheKey)) {
    const hit = bakeCache.get(cacheKey);
    bakeCache.delete(cacheKey);
    bakeCache.set(cacheKey, hit);
    return hit;
  }
  const { width, height } = skinBakeSize(def.key);
  const bounds = inkBounds(doc.strokes);
  if (!bounds) return null;

  const pad = Math.min(width, height) * def.padFraction;
  const innerW = width - pad * 2;
  const innerH = height - pad * 2;
  let scale;
  if (bounds.width < 2 && bounds.height < 2) {
    scale = 1;
  } else {
    const sx = bounds.width > 0.01 ? innerW / bounds.width : 12;
    const sy = bounds.height > 0.01 ? innerH / bounds.height : 12;
    scale = Math.max(0.02, Math.min(12, Math.min(sx, sy)));
  }
  const offsetX = (width - bounds.width * scale) / 2;
  const offsetY = (height - bounds.height * scale) / 2;
  const minW = def.minBakedWidth;

  const adjusted = [];
  for (const stroke of doc.strokes || []) {
    if (!stroke || !stroke.points || !stroke.points.length) continue;
    adjusted.push({
      tool: stroke.tool === 'eraser' ? 'eraser' : 'pen',
      color: stroke.color || INK,
      width: Math.max(stroke.width || 6, 1) * scale,
      points: stroke.points.map((p) => ({
        x: (p.x - bounds.minX) * scale + offsetX,
        y: (p.y - bounds.minY) * scale + offsetY,
      })),
    });
  }

  const canvas = makeCanvas(width, height);
  const ctx = canvas.getContext('2d');
  drawStrokes(ctx, adjusted, { minWidth: minW });
  const oriented = def.key === 'unit' ? rotateForOrientation(canvas, doc.orientation) : canvas;
  const baked = addOutline(oriented, 'rgba(248,238,219,0.97)', def.halo);
  bakeCache.set(cacheKey, baked);
  while (bakeCache.size > BAKE_CACHE_LIMIT) {
    bakeCache.delete(bakeCache.keys().next().value);
  }
  return baked;
}

export function paintGuideCanvas(canvas, doc, guideSprite, paperCanvas, showGuide) {
  const ctx = canvas.getContext('2d');
  const sx = canvas.width / doc.width;
  const sy = canvas.height / doc.height;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(sx, 0, 0, sy, 0, 0);
  const pattern = ctx.createPattern(paperCanvas, 'repeat');
  ctx.fillStyle = pattern || PAPER;
  ctx.fillRect(0, 0, doc.width, doc.height);
  ctx.strokeStyle = 'rgba(43,33,24,0.16)';
  ctx.lineWidth = 2;
  ctx.setLineDash([8, 8]);
  ctx.strokeRect(8, 8, doc.width - 16, doc.height - 16);
  ctx.setLineDash([]);
  if (showGuide && guideSprite) {
    const r = fitRect(guideSprite.width, guideSprite.height, doc.width, doc.height, doc.kind === 'wall' ? 30 : 38);
    ctx.globalAlpha = 0.17;
    ctx.drawImage(guideSprite, r.x, r.y, r.w, r.h);
    ctx.globalAlpha = 1;
  }
  ctx.restore();
}

export function paintInkCanvas(canvas, doc) {
  const ctx = canvas.getContext('2d');
  const sx = canvas.width / doc.width;
  const sy = canvas.height / doc.height;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(sx, 0, 0, sy, 0, 0);
  drawStrokes(ctx, doc.strokes);
  ctx.restore();
}
