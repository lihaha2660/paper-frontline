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

  // Warm stains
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

  // Paper fibres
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

export function drawStrokes(ctx, strokes) {
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const stroke of strokes || []) {
    const pts = stroke.points || [];
    if (!pts.length) continue;
    ctx.globalCompositeOperation = stroke.tool === 'eraser' ? 'destination-out' : 'source-over';
    ctx.strokeStyle = stroke.tool === 'eraser' ? 'rgba(0,0,0,1)' : (stroke.color || INK);
    ctx.fillStyle = ctx.strokeStyle;
    ctx.lineWidth = Math.max(0.8, stroke.width || 6);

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

function drawFlag(ctx, x, y, poleH, teamColor) {
  ctx.save();
  ctx.strokeStyle = INK;
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x, y - poleH);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x, y - poleH);
  ctx.lineTo(x + 46, y - poleH + 14);
  ctx.lineTo(x, y - poleH + 30);
  ctx.closePath();
  ctx.fillStyle = teamColor;
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.restore();
}

function drawDefaultUnit(teamColor) {
  const c = makeCanvas(256, 256);
  const ctx = c.getContext('2d');
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // Track and wheels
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

  // Hull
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

  // Turret and barrel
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

  // Hatch
  ctx.fillStyle = PAPER_LIGHT;
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(126, 94, 14, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Stick commander behind the turret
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
  return c;
}

function drawDefaultFortress(teamColor) {
  const c = makeCanvas(256, 256);
  const ctx = c.getContext('2d');
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.fillStyle = '#ead9ba';
  ctx.strokeStyle = INK;
  ctx.lineWidth = 7;

  // Crenellations
  for (const x of [48, 92, 136, 180]) {
    ctx.fillStyle = '#efdfc1';
    ctx.fillRect(x, 52, 30, 50);
    ctx.strokeRect(x, 52, 30, 50);
  }
  // Tower body
  ctx.fillStyle = '#e6d5b6';
  ctx.lineWidth = 7;
  roundRect(ctx, 38, 92, 180, 138, 8);
  ctx.fill();
  ctx.stroke();
  // Stone courses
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
  // Gate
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
  return c;
}

function drawDefaultWall(teamColor) {
  const c = makeCanvas(256, 493);
  const ctx = c.getContext('2d');
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.fillStyle = '#e6d5b6';
  ctx.strokeStyle = INK;
  ctx.lineWidth = 8;
  roundRect(ctx, 26, 34, 204, 432, 6);
  ctx.fill();
  ctx.stroke();

  // Crenellations at the top
  for (const x of [34, 90, 146, 202]) {
    ctx.fillStyle = '#efdfc1';
    ctx.fillRect(x, 8, 34, 30);
    ctx.strokeRect(x, 8, 34, 30);
  }

  // Stone courses
  ctx.strokeStyle = 'rgba(43,33,24,0.35)';
  ctx.lineWidth = 3;
  for (const y of [108, 182, 256, 330, 404]) {
    ctx.beginPath();
    ctx.moveTo(30, y);
    ctx.lineTo(226, y);
    ctx.stroke();
  }
  for (const [x1, y1, x2, y2] of [
    [92, 38, 92, 108], [164, 38, 164, 108],
    [64, 108, 64, 182], [132, 108, 132, 182], [196, 108, 196, 182],
    [98, 182, 98, 256], [170, 182, 170, 256],
    [58, 256, 58, 330], [126, 256, 126, 330], [200, 256, 200, 330],
    [92, 330, 92, 404], [164, 330, 164, 404],
  ]) {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }

  // Gate
  ctx.fillStyle = '#6b4f33';
  ctx.globalAlpha = 0.55;
  ctx.strokeStyle = INK;
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(96, 466);
  ctx.lineTo(96, 360);
  ctx.quadraticCurveTo(128, 316, 160, 360);
  ctx.lineTo(160, 466);
  ctx.closePath();
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.stroke();

  drawFlag(ctx, 128, 52, 84, teamColor);
  return c;
}

export function createDefaultSprites() {
  return {
    unit: { red: drawDefaultUnit(TEAM_COLORS[0]), blue: drawDefaultUnit(TEAM_COLORS[1]) },
    fortress: { red: drawDefaultFortress(TEAM_COLORS[0]), blue: drawDefaultFortress(TEAM_COLORS[1]) },
    wall: { red: drawDefaultWall(TEAM_COLORS[0]), blue: drawDefaultWall(TEAM_COLORS[1]) },
  };
}

export function skinBakeSize(kind) {
  if (kind === 'wall') return { width: 256, height: 493 };
  return { width: 256, height: 256 };
}

export function bakeDoc(doc, kind) {
  if (!doc || !hasInk(doc)) return null;
  const { width, height } = skinBakeSize(kind);
  const canvas = makeCanvas(width, height);
  const ctx = canvas.getContext('2d');
  const bounds = inkBounds(doc.strokes);
  if (!bounds) return null;
  const pad = Math.min(width, height) * 0.06;
  let scale;
  if (bounds.width < 2 && bounds.height < 2) {
    scale = 1;
  } else {
    const sx = bounds.width > 0.01 ? (width - pad * 2) / bounds.width : 4;
    const sy = bounds.height > 0.01 ? (height - pad * 2) / bounds.height : 4;
    scale = Math.max(0.1, Math.min(4, Math.min(sx, sy)));
  }
  const offsetX = (width - bounds.width * scale) / 2;
  const offsetY = (height - bounds.height * scale) / 2;
  ctx.save();
  ctx.translate(offsetX, offsetY);
  ctx.scale(scale, scale);
  ctx.translate(-bounds.minX, -bounds.minY);
  drawStrokes(ctx, doc.strokes);
  ctx.restore();
  return canvas;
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
  // A subtle inner drawing boundary.
  ctx.strokeStyle = 'rgba(43,33,24,0.16)';
  ctx.lineWidth = 2;
  ctx.setLineDash([8, 8]);
  ctx.strokeRect(8, 8, doc.width - 16, doc.height - 16);
  ctx.setLineDash([]);
  if (showGuide && guideSprite) {
    const r = fitRect(guideSprite.width, guideSprite.height, doc.width, doc.height, 36);
    ctx.globalAlpha = 0.16;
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
