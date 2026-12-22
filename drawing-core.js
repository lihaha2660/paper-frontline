export const SKIN_DEFS = Object.freeze({
  unit: { key: 'unit', label: '单兵', width: 480, height: 480, pad: 30, epsilon: 1.6 },
  wall: { key: 'wall', label: '城墙', width: 360, height: 600, pad: 26, epsilon: 1.8 },
  fortress: { key: 'fortress', label: '堡垒', width: 480, height: 480, pad: 30, epsilon: 1.6 },
});

export const SKIN_KINDS = Object.keys(SKIN_DEFS);

export function createDoc(kind) {
  const def = SKIN_DEFS[kind] || SKIN_DEFS.unit;
  return { version: 1, kind: def.key, width: def.width, height: def.height, strokes: [] };
}

export function cloneStroke(stroke) {
  return {
    tool: stroke.tool === 'eraser' ? 'eraser' : 'pen',
    color: stroke.color || '#2b2218',
    width: stroke.width || 6,
    points: (stroke.points || []).map((p) => ({ x: p.x, y: p.y })),
  };
}

export function cloneDoc(doc) {
  return {
    version: 1,
    kind: doc.kind,
    width: doc.width,
    height: doc.height,
    strokes: (doc.strokes || []).map(cloneStroke),
  };
}

export function pathLength(points) {
  let len = 0;
  for (let i = 1; i < points.length; i++) {
    len += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  }
  return len;
}

export function countPoints(doc) {
  let n = 0;
  for (const s of doc.strokes || []) n += (s.points || []).length;
  return n;
}

export function inkBounds(strokes) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const stroke of strokes) {
    if (stroke.tool === 'eraser') continue;
    for (const p of stroke.points || []) {
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x);
      minY = Math.min(minY, p.y);
      maxY = Math.max(maxY, p.y);
    }
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY) || !Number.isFinite(maxX) || !Number.isFinite(maxY)) {
    return null;
  }
  return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
}

export function hasInk(doc) {
  return (doc.strokes || []).some((s) => s.tool !== 'eraser' && (s.points || []).length > 0);
}

function round2(v) {
  return Math.round(v * 100) / 100;
}

function smoothPoints(points, passes = 2) {
  let current = points.map((p) => ({ x: p.x, y: p.y }));
  for (let pass = 0; pass < passes; pass++) {
    if (current.length < 3) break;
    const next = current.map((p) => ({ x: p.x, y: p.y }));
    for (let i = 1; i < current.length - 1; i++) {
      next[i].x = current[i - 1].x * 0.25 + current[i].x * 0.5 + current[i + 1].x * 0.25;
      next[i].y = current[i - 1].y * 0.25 + current[i].y * 0.5 + current[i + 1].y * 0.25;
    }
    current = next;
  }
  return current;
}

function pointSegmentDistance(p, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (dx === 0 && dy === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
}

function rdp(points, epsilon) {
  if (points.length <= 2) return points.map((p) => ({ x: p.x, y: p.y }));
  let maxDist = -1;
  let index = 0;
  const a = points[0];
  const b = points[points.length - 1];
  for (let i = 1; i < points.length - 1; i++) {
    const d = pointSegmentDistance(points[i], a, b);
    if (d > maxDist) {
      maxDist = d;
      index = i;
    }
  }
  if (maxDist > epsilon) {
    const left = rdp(points.slice(0, index + 1), epsilon);
    const right = rdp(points.slice(index), epsilon);
    return left.slice(0, -1).concat(right);
  }
  return [
    { x: points[0].x, y: points[0].y },
    { x: points[points.length - 1].x, y: points[points.length - 1].y },
  ];
}

function snapWallSegments(points) {
  if (points.length < 2) return points;
  const out = points.map((p) => ({ x: p.x, y: p.y }));
  for (let i = 1; i < out.length; i++) {
    const a = out[i - 1];
    const b = out[i];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const adx = Math.abs(dx);
    const ady = Math.abs(dy);
    if (adx > 4 && adx > ady * 2.15) {
      const y = (a.y + b.y) / 2;
      a.y = y;
      b.y = y;
    } else if (ady > 4 && ady > adx * 2.15) {
      const x = (a.x + b.x) / 2;
      a.x = x;
      b.x = x;
    }
  }
  return out;
}

function closeWallGaps(points, maxGap) {
  if (points.length < 2) return points;
  const a = points[0];
  const b = points[points.length - 1];
  if (Math.hypot(a.x - b.x, a.y - b.y) <= maxGap) {
    return points.concat([{ x: a.x, y: a.y }]);
  }
  return points;
}

function transformStrokes(strokes, kind, docW, docH) {
  const bounds = inkBounds(strokes);
  if (!bounds) return strokes;
  const def = SKIN_DEFS[kind] || SKIN_DEFS.unit;
  const targetW = docW - def.pad * 2;
  const targetH = docH - def.pad * 2;
  let scale;
  if (bounds.width < 8 && bounds.height < 8) {
    scale = 1;
  } else {
    const sx = bounds.width > 0.01 ? targetW / bounds.width : 4;
    const sy = bounds.height > 0.01 ? targetH / bounds.height : 4;
    scale = Math.max(0.12, Math.min(4, Math.min(sx, sy)));
  }
  const offsetX = (docW - bounds.width * scale) / 2;
  const offsetY = (docH - bounds.height * scale) / 2;
  return strokes.map((stroke) => ({
    ...stroke,
    width: Math.max(1, Math.min(28, stroke.width * scale)),
    points: stroke.points.map((p) => ({
      x: round2((p.x - bounds.minX) * scale + offsetX),
      y: round2((p.y - bounds.minY) * scale + offsetY),
    })),
  }));
}

export function optimizeDoc(doc, kind = doc.kind) {
  const def = SKIN_DEFS[kind] || SKIN_DEFS.unit;
  const next = cloneDoc(doc);
  next.kind = def.key;
  next.width = def.width;
  next.height = def.height;

  const cleaned = [];
  for (const stroke of next.strokes) {
    const points = (stroke.points || []).filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
    if (!points.length) continue;
    const len = pathLength(points);
    if (stroke.tool !== 'eraser' && len < 3 && stroke.width < 5) continue;
    let pts = points.map((p) => ({ x: p.x, y: p.y }));
    if (pts.length >= 3) {
      pts = smoothPoints(pts, 2);
      pts = rdp(pts, def.epsilon);
    }
    if (kind === 'wall') {
      pts = snapWallSegments(pts);
      if (pts.length >= 3) pts = rdp(pts, def.epsilon * 0.75);
      pts = closeWallGaps(pts, 52);
    }
    cleaned.push({ ...stroke, points: pts });
  }

  if (!hasInk({ ...next, strokes: cleaned })) {
    next.strokes = cleaned;
    return next;
  }
  next.strokes = transformStrokes(cleaned, kind, def.width, def.height);
  return next;
}

export function sanitizeDoc(raw, kind) {
  const def = SKIN_DEFS[kind] || SKIN_DEFS.unit;
  const empty = createDoc(def.key);
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.strokes)) return empty;
  const strokes = [];
  let totalPoints = 0;
  for (const s of raw.strokes.slice(0, 220)) {
    if (!s || typeof s !== 'object' || !Array.isArray(s.points)) continue;
    const points = [];
    for (const p of s.points.slice(0, 4000)) {
      if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
      points.push({ x: p.x, y: p.y });
    }
    totalPoints += points.length;
    if (totalPoints > 30000) break;
    if (!points.length) continue;
    strokes.push({
      tool: s.tool === 'eraser' ? 'eraser' : 'pen',
      color: typeof s.color === 'string' ? s.color.slice(0, 24) : '#2b2218',
      width: Number.isFinite(s.width) ? Math.max(1, Math.min(32, s.width)) : 6,
      points,
    });
  }
  return { version: 1, kind: def.key, width: def.width, height: def.height, strokes };
}

export function normalizeDrawing(doc) {
  const def = SKIN_DEFS[doc.kind] || SKIN_DEFS.unit;
  const next = cloneDoc(doc);
  next.width = def.width;
  next.height = def.height;
  next.strokes = transformStrokes(next.strokes, def.key, def.width, def.height);
  return next;
}
