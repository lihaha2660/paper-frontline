export const SKIN_DEFS = Object.freeze({
  unit: { key: 'unit', label: '单兵', width: 480, height: 480, padFraction: 0.08, epsilon: 1.6, minDocWidth: 11, minBakedWidth: 26, halo: 16 },
  wall: { key: 'wall', label: '城墙', width: 640, height: 360, padFraction: 0.08, epsilon: 1.8, minDocWidth: 8, minBakedWidth: 8, halo: 6 },
  fortress: { key: 'fortress', label: '堡垒', width: 480, height: 480, padFraction: 0.08, epsilon: 1.6, minDocWidth: 9, minBakedWidth: 12, halo: 8 },
});

export const SKIN_KINDS = Object.keys(SKIN_DEFS);
export const ORIENTATIONS = Object.freeze(['up', 'down', 'left', 'right']);
export const ORIENTATION_LABELS = Object.freeze({ up: '上', down: '下', left: '左', right: '右' });
// 单幅涂鸦的硬上限；工坊据此显示实时额度与 80% 预警，绘制时也不再静默超限。
export const INK_LIMITS = Object.freeze({ maxStrokes: 220, maxPointsPerStroke: 4000, maxTotalPoints: 30000 });

export function createDoc(kind) {
  const def = SKIN_DEFS[kind] || SKIN_DEFS.unit;
  return { version: 2, kind: def.key, width: def.width, height: def.height, orientation: 'up', strokes: [] };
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
    version: 2,
    kind: doc.kind,
    width: doc.width,
    height: doc.height,
    orientation: ORIENTATIONS.includes(doc.orientation) ? doc.orientation : 'up',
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

export function countStrokes(doc) {
  return (doc && Array.isArray(doc.strokes)) ? doc.strokes.length : 0;
}

// 工坊额度条：点数或笔数任一接近上限都会进入预警。
export function inkQuota(doc) {
  const points = countPoints(doc);
  const strokes = countStrokes(doc);
  const pointsRatio = points / INK_LIMITS.maxTotalPoints;
  const strokesRatio = strokes / INK_LIMITS.maxStrokes;
  const ratio = Math.max(pointsRatio, strokesRatio);
  return {
    points, strokes,
    maxPoints: INK_LIMITS.maxTotalPoints,
    maxStrokes: INK_LIMITS.maxStrokes,
    ratio,
    level: ratio >= 1 ? 'full' : (ratio >= 0.8 ? 'near' : 'ok'),
  };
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

export function estimateInkCoverage(doc) {
  const area = Math.max(1, (doc.width || 1) * (doc.height || 1));
  let inkArea = 0;
  let length = 0;
  for (const stroke of doc.strokes || []) {
    if (stroke.tool === 'eraser') continue;
    const pts = stroke.points || [];
    const w = Math.max(1, stroke.width || 6);
    if (pts.length === 1) {
      inkArea += Math.PI * (w / 2) * (w / 2);
      length += w;
    } else {
      const len = pathLength(pts);
      length += len;
      inkArea += len * w + Math.PI * (w / 2) * (w / 2);
    }
  }
  return { coverage: inkArea / area, length };
}

// 只提醒、不拦截：笔画太少时提醒玩家补几笔，玩家仍可保存。
export function assessInk(doc) {
  const { coverage, length } = estimateInkCoverage(doc);
  if (!hasInk(doc)) {
    return { level: 'empty', coverage, length, message: '空画布保存后会使用默认美术' };
  }
  const minLength = Math.min(doc.width, doc.height) * 0.22;
  if (coverage < 0.02 || length < minLength) {
    return {
      level: 'low', coverage, length,
      message: '画得太小啦，进战场会看不清，再补几笔？',
    };
  }
  return { level: 'ok', coverage, length, message: '墨量充足，进战场也能认出来' };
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
      const avgX = current[i - 1].x * 0.25 + current[i].x * 0.5 + current[i + 1].x * 0.25;
      const avgY = current[i - 1].y * 0.25 + current[i].y * 0.5 + current[i + 1].y * 0.25;
      let dx = avgX - current[i].x;
      let dy = avgY - current[i].y;
      const shift = Math.hypot(dx, dy);
      // 只抹平手抖级别的小偏移；大转角/尖角最多移动 1.6 个文档像素，避免稀疏的折线被抹成直线。
      const maxShift = 1.6;
      if (shift > maxShift) {
        dx = (dx / shift) * maxShift;
        dy = (dy / shift) * maxShift;
      }
      next[i].x = current[i].x + dx;
      next[i].y = current[i].y + dy;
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

// 闭合或近似闭合的笔画（首尾很接近）不能直接拿首尾当基线做 RDP，
// 否则五角星、圆、坦克履带这类回环会被压成一条直线。这里从离起点最远的点
// 拆成两条开放曲线分别简化，保留整个回环的形状。
function simplifyCurve(points, epsilon) {
  if (points.length <= 4) return points.map((p) => ({ x: p.x, y: p.y }));
  const len = pathLength(points);
  const first = points[0];
  const last = points[points.length - 1];
  const gap = Math.hypot(first.x - last.x, first.y - last.y);
  const closed = len > 12 && gap < Math.max(3, len * 0.04);
  if (!closed) return rdp(points, epsilon);
  let farIdx = 1;
  let farDist = -1;
  for (let i = 1; i < points.length - 1; i++) {
    const d = Math.hypot(points[i].x - first.x, points[i].y - first.y);
    if (d > farDist) {
      farDist = d;
      farIdx = i;
    }
  }
  if (farDist < 2) return rdp(points, epsilon);
  const a = rdp(points.slice(0, farIdx + 1), epsilon);
  const b = rdp(points.slice(farIdx), epsilon);
  return a.slice(0, -1).concat(b);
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
  const targetW = docW * (1 - def.padFraction * 2);
  const targetH = docH * (1 - def.padFraction * 2);
  let scale;
  if (bounds.width < 8 && bounds.height < 8) {
    scale = 1;
  } else {
    const sx = bounds.width > 0.01 ? targetW / bounds.width : 8;
    const sy = bounds.height > 0.01 ? targetH / bounds.height : 8;
    scale = Math.max(0.05, Math.min(8, Math.min(sx, sy)));
  }
  const offsetX = (docW - bounds.width * scale) / 2;
  const offsetY = (docH - bounds.height * scale) / 2;
  return strokes.map((stroke) => ({
    ...stroke,
    width: stroke.tool === 'eraser'
      ? Math.max(1, Math.min(64, stroke.width * scale))
      : Math.max(def.minDocWidth, Math.min(60, stroke.width * scale)),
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
      pts = simplifyCurve(pts, def.epsilon);
    }
    if (kind === 'wall') {
      pts = snapWallSegments(pts);
      if (pts.length >= 3) pts = simplifyCurve(pts, def.epsilon * 0.75);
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

function migrateOldWallPoints(p, rawW, rawH, newW, newH) {
  // v1 的城墙画布是竖版 360×600，v2 改为横版宽墙；顺时针旋转并适配。
  return {
    x: round2((rawH - p.y) * (newW / rawH)),
    y: round2(p.x * (newH / rawW)),
  };
}

export function sanitizeDoc(raw, kind) {
  const def = SKIN_DEFS[kind] || SKIN_DEFS.unit;
  const empty = createDoc(def.key);
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.strokes)) return empty;
  const isLegacyWall = def.key === 'wall' && raw.version !== 2 && raw.width === 360 && raw.height === 600;
  const orientation = def.key === 'unit' && ORIENTATIONS.includes(raw.orientation) ? raw.orientation : 'up';
  const strokes = [];
  let totalPoints = 0;
  for (const s of raw.strokes.slice(0, INK_LIMITS.maxStrokes)) {
    if (!s || typeof s !== 'object' || !Array.isArray(s.points)) continue;
    const points = [];
    for (const p of s.points.slice(0, INK_LIMITS.maxPointsPerStroke)) {
      if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
      points.push(isLegacyWall ? migrateOldWallPoints(p, raw.width, raw.height, def.width, def.height) : { x: p.x, y: p.y });
    }
    if (!points.length) continue;
    // 严格守住总点数上限：只截取还能容纳的尾部点数，不静默丢整幅或让总量超标。
    if (totalPoints + points.length > INK_LIMITS.maxTotalPoints) {
      points.length = INK_LIMITS.maxTotalPoints - totalPoints;
      if (!points.length) break;
    }
    totalPoints += points.length;
    strokes.push({
      tool: s.tool === 'eraser' ? 'eraser' : 'pen',
      color: typeof s.color === 'string' ? s.color.slice(0, 24) : '#2b2218',
      width: Number.isFinite(s.width) ? Math.max(1, Math.min(32, s.width)) : 6,
      points,
    });
  }
  const doc = { version: 2, kind: def.key, width: def.width, height: def.height, orientation, strokes };
  if (isLegacyWall) {
    doc.strokes = doc.strokes.map((s) => ({ ...s, points: s.points.map((p) => ({ x: round2(Math.max(0, Math.min(def.width, p.x))), y: round2(Math.max(0, Math.min(def.height, p.y))) })) }));
  }
  return doc;
}

export function normalizeDrawing(doc) {
  const def = SKIN_DEFS[doc.kind] || SKIN_DEFS.unit;
  const next = cloneDoc(doc);
  next.width = def.width;
  next.height = def.height;
  next.strokes = transformStrokes(next.strokes, def.key, def.width, def.height);
  return next;
}
