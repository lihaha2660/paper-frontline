import { CONFIG, TEAM, nextUpgradeInfo } from './config.js';
import {
  createGame,
  stepGame,
  purchaseUnit,
  upgradeUnit,
  upgradeWall,
  wallUpgradeQuote,
  canPlaceFortress,
  placeFortress,
  issueOrder,
  unitCount,
} from './simulation.js';
import { runAI } from './ai.js';
import { Renderer } from './renderer.js';
import { DrawingWorkshop } from './workshop.js';
import { loadSkinDocs } from './skin-store.js';

const $ = (id) => document.getElementById(id);
const RED = TEAM.RED;
const FIXED_DT = 1 / 30;

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function formatTime(seconds, roundUp = false) {
  const s = Math.max(0, roundUp ? Math.ceil(seconds) : Math.floor(seconds));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

const canvas = $('game-canvas');
const gameArea = $('game-area');
const toastEl = $('toast');
const buildBanner = $('build-banner');
const pauseOverlay = $('pause-overlay');
const helpOverlay = $('help-overlay');
const endOverlay = $('end-overlay');
const startOverlay = $('start-overlay');

const renderer = new Renderer(canvas);

let state = createGame();
let mode = 'menu';
let selectedUnitId = null;
let buildMode = false;
let drag = null;
let pan = null;
let pinch = null;
let pendingBuild = null;
let lastWorldPointer = null;
let lastScreenPointer = null;
let helpReturnMode = 'menu';
let workshopReturnMode = 'menu';
let lastFrame = performance.now();
let accumulator = 0;
let toastTimer = null;
const pointers = new Map();

const textCache = new Map();
function setText(id, value) {
  const el = $(id);
  if (!el) return;
  const text = String(value);
  if (textCache.get(id) !== text) {
    el.textContent = text;
    textCache.set(id, text);
  }
}

function showToast(message, duration = 1900) {
  if (!message) return;
  toastEl.textContent = message;
  toastEl.classList.add('show');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), duration);
}

const workshop = new DrawingWorkshop({
  onSave: (docs) => renderer.setCustomSkins(docs),
  onClose: () => {
    mode = workshopReturnMode;
    accumulator = 0;
  },
  onNotify: (message) => showToast(message),
});

function applySavedSkins() {
  renderer.setCustomSkins(loadSkinDocs());
}

function cancelBuildMode() {
  buildMode = false;
  pendingBuild = null;
  updateHud();
}

function updateHud() {
  const red = state.castles[TEAM.RED];
  const blue = state.castles[TEAM.BLUE];
  const redFill = $('red-hp-fill');
  const blueFill = $('blue-hp-fill');
  redFill.style.width = `${clamp(red.hp / red.maxHp, 0, 1) * 100}%`;
  blueFill.style.width = `${clamp(blue.hp / blue.maxHp, 0, 1) * 100}%`;
  setText('red-hp-text', `${Math.ceil(red.hp)} / ${red.maxHp}`);
  setText('blue-hp-text', `${Math.ceil(blue.hp)} / ${blue.maxHp}`);
  setText('red-res', state.resources[RED]);
  setText('blue-res', state.resources[TEAM.BLUE]);
  setText('red-count', `${unitCount(state, RED)}/${CONFIG.unitCap}`);
  setText('blue-count', `${unitCount(state, TEAM.BLUE)}/${CONFIG.unitCap}`);

  const remaining = Math.max(0, CONFIG.match.timeLimit - state.time);
  setText('timer', formatTime(remaining, true));
  let phaseText = '准备开战';
  if (mode === 'playing') phaseText = '剩余时间';
  else if (mode === 'paused') phaseText = '已暂停';
  else if (mode === 'workshop') phaseText = '涂鸦中';
  else if (mode === 'help') phaseText = '已暂停';
  else if (mode === 'ended' || state.phase === 'ended') phaseText = '战斗结束';
  setText('phase-label', phaseText);

  const canAct = mode === 'playing' && state.phase === 'playing';
  const redUnits = unitCount(state, RED);

  // Selected unit info and upgrade button.
  let unit = selectedUnitId === null ? null : state.units.find((u) => u.id === selectedUnitId && u.team === RED);
  if (!unit) {
    selectedUnitId = null;
    setText('unit-info-text', '点选己方单位；按住拖动改道');
    setText('upgrade-cost', '—');
    $('btn-upgrade').disabled = true;
  } else {
    setText('unit-info-text', `Lv.${unit.level} · 血 ${Math.ceil(unit.hp)}/${unit.maxHp} · 攻 ${unit.atk}`);
    const info = nextUpgradeInfo(unit.level);
    if (!info) {
      setText('upgrade-cost', '满');
      $('btn-upgrade').disabled = true;
    } else {
      setText('upgrade-cost', info.cost);
      $('btn-upgrade').disabled = !canAct || state.resources[RED] < info.cost;
    }
  }

  $('btn-buy').disabled = !canAct || state.resources[RED] < CONFIG.purchaseCost || redUnits >= CONFIG.unitCap;
  $('btn-fortress').disabled = !buildMode && (
    !canAct ||
    state.resources[RED] < CONFIG.fortress.cost ||
    state.fortresses.filter((f) => f.team === RED).length >= CONFIG.fortress.max
  );
  $('btn-fortress').classList.toggle('active', buildMode);
  buildBanner.classList.toggle('hidden', !buildMode);
  $('app').classList.toggle('building', buildMode);

  const quote = canAct ? wallUpgradeQuote(state, RED) : null;
  if (!quote) {
    setText('wall-label', '城墙已满');
    setText('wall-cost', '—');
    $('btn-wall').disabled = true;
  } else {
    setText('wall-label', `城墙 +${quote.amount}`);
    setText('wall-cost', quote.cost);
    $('btn-wall').disabled = !canAct || state.resources[RED] < quote.cost;
  }
}

function showOverlay(el) { el.classList.remove('hidden'); }
function hideOverlay(el) { el.classList.add('hidden'); }

function newBattle() {
  state = createGame();
  mode = 'playing';
  selectedUnitId = null;
  buildMode = false;
  pendingBuild = null;
  drag = null;
  pan = null;
  pinch = null;
  pointers.clear();
  lastWorldPointer = null;
  lastScreenPointer = null;
  accumulator = 0;
  hideOverlay(startOverlay);
  hideOverlay(pauseOverlay);
  hideOverlay(helpOverlay);
  hideOverlay(endOverlay);
  toastEl.classList.remove('show');
  renderer.fitCamera();
  updateHud();
}

function toMenu() {
  state = createGame();
  mode = 'menu';
  selectedUnitId = null;
  buildMode = false;
  pendingBuild = null;
  drag = null;
  pan = null;
  pinch = null;
  pointers.clear();
  lastWorldPointer = null;
  accumulator = 0;
  hideOverlay(pauseOverlay);
  hideOverlay(helpOverlay);
  hideOverlay(endOverlay);
  showOverlay(startOverlay);
  renderer.fitCamera();
  updateHud();
}

function pauseGame() {
  if (mode !== 'playing') return;
  mode = 'paused';
  buildMode = false;
  pendingBuild = null;
  drag = null;
  pan = null;
  pinch = null;
  pointers.clear();
  showOverlay(pauseOverlay);
  updateHud();
}

function resumeGame() {
  if (mode !== 'paused') return;
  if (state.phase !== 'playing') return;
  mode = 'playing';
  hideOverlay(pauseOverlay);
  accumulator = 0;
  updateHud();
}

function openHelp(returnMode) {
  if (mode !== 'playing' && mode !== 'paused' && mode !== 'menu') return;
  helpReturnMode = returnMode || mode;
  mode = 'help';
  buildMode = false;
  pendingBuild = null;
  drag = null;
  pan = null;
  pinch = null;
  pointers.clear();
  showOverlay(helpOverlay);
  updateHud();
}

function closeHelp() {
  hideOverlay(helpOverlay);
  mode = helpReturnMode;
  accumulator = 0;
  updateHud();
}

function openWorkshop() {
  if (mode === 'playing') workshopReturnMode = 'playing';
  else if (mode === 'paused') workshopReturnMode = 'paused';
  else if (mode === 'menu') workshopReturnMode = 'menu';
  else return;
  mode = 'workshop';
  buildMode = false;
  drag = null;
  pan = null;
  pinch = null;
  pendingBuild = null;
  pointers.clear();
  workshop.open('unit');
  updateHud();
}

function showEndOverlay() {
  const red = state.castles[TEAM.RED];
  const blue = state.castles[TEAM.BLUE];
  let title = '平局';
  let kicker = '时间到';
  let sub = '';
  if (state.endReason === 'castle') {
    if (state.winner === TEAM.RED) { title = '胜利'; kicker = '红方推平了蓝方城堡'; }
    else if (state.winner === TEAM.BLUE) { title = '败北'; kicker = '蓝方推平了红方城堡'; }
    else { title = '平局'; kicker = '双方城堡同归于尽'; }
    sub = state.winner === null ? '两边的城堡在同一刻倒下。' : '城堡倒下，战线随之终结。';
  } else {
    if (state.winner === TEAM.RED) title = '胜利';
    else if (state.winner === TEAM.BLUE) title = '败北';
    else title = '平局';
    kicker = '时间到 · 城墙判定';
    const ra = Math.round((red.hp / red.maxHp) * 100);
    const rb = Math.round((blue.hp / blue.maxHp) * 100);
    sub = `时间到，按剩余城墙比例判定：红方 ${ra}% · 蓝方 ${rb}%。`;
  }
  $('end-kicker').textContent = kicker;
  $('end-title').textContent = title;
  $('end-sub').textContent = sub;
  $('end-stats').innerHTML = `
    <div>用时：${formatTime(state.time)}</div>
    <div>击杀：红方 ${state.stats.kills[TEAM.RED]} · 蓝方 ${state.stats.kills[TEAM.BLUE]}</div>
    <div>城墙：红 ${Math.ceil(red.hp)}/${red.maxHp} · 蓝 ${Math.ceil(blue.hp)}/${blue.maxHp}</div>
  `;
  showOverlay(endOverlay);
}

/* ---------- Actions ---------- */
$('btn-buy').addEventListener('click', () => {
  if (mode !== 'playing' || state.phase !== 'playing') return;
  if (purchaseUnit(state, RED)) {
    updateHud();
  } else {
    showToast(state.resources[RED] < CONFIG.purchaseCost ? '资源不足' : '兵力已满（50）');
  }
});

$('btn-upgrade').addEventListener('click', () => {
  if (mode !== 'playing' || state.phase !== 'playing') return;
  if (selectedUnitId === null) return;
  const unit = state.units.find((u) => u.id === selectedUnitId && u.team === RED);
  if (!unit) return;
  const info = nextUpgradeInfo(unit.level);
  if (!info) { showToast('该单位已满级'); return; }
  if (state.resources[RED] < info.cost) { showToast('资源不足'); return; }
  if (upgradeUnit(state, selectedUnitId, RED)) {
    updateHud();
  }
});

$('btn-wall').addEventListener('click', () => {
  if (mode !== 'playing' || state.phase !== 'playing') return;
  const quote = wallUpgradeQuote(state, RED);
  if (!quote) { showToast('城墙已到上限'); return; }
  if (state.resources[RED] < quote.cost) { showToast('资源不足'); return; }
  if (upgradeWall(state, RED)) {
    showToast(quote.kind === 'heal' ? `城墙修复 +${quote.amount}` : `城墙加固 +${quote.amount}`);
    updateHud();
  }
});

$('btn-fortress').addEventListener('click', () => {
  if (mode !== 'playing' || state.phase !== 'playing') return;
  if (buildMode) { cancelBuildMode(); return; }
  const count = state.fortresses.filter((f) => f.team === RED).length;
  if (count >= CONFIG.fortress.max) { showToast('堡垒数量已满（2）'); return; }
  if (state.resources[RED] < CONFIG.fortress.cost) { showToast('资源不足'); return; }
  buildMode = true;
  pendingBuild = null;
  drag = null;
  updateHud();
});

$('btn-fit').addEventListener('click', () => {
  renderer.fitCamera();
  if (lastScreenPointer) updateLastPointer(lastScreenPointer);
});

$('btn-pause').addEventListener('click', () => {
  if (mode === 'playing') pauseGame();
  else if (mode === 'paused') resumeGame();
});

$('btn-help').addEventListener('click', () => openHelp('playing'));
$('btn-pause-help').addEventListener('click', () => openHelp('paused'));
$('btn-help-close').addEventListener('click', closeHelp);

$('btn-workshop').addEventListener('click', openWorkshop);
$('btn-pause-workshop').addEventListener('click', openWorkshop);
$('btn-start-draw').addEventListener('click', openWorkshop);
$('btn-start').addEventListener('click', newBattle);
$('btn-resume').addEventListener('click', resumeGame);
$('btn-restart').addEventListener('click', newBattle);
$('btn-again').addEventListener('click', newBattle);
$('btn-end-menu').addEventListener('click', toMenu);

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (mode === 'playing' && buildMode) { cancelBuildMode(); e.preventDefault(); }
    else if (mode === 'playing') { pauseGame(); e.preventDefault(); }
    else if (mode === 'paused') { resumeGame(); e.preventDefault(); }
    else if (mode === 'help') { closeHelp(); e.preventDefault(); }
    else if (mode === 'workshop') { workshop.close(); e.preventDefault(); }
  } else if (e.key === 'p' || e.key === 'P') {
    if (mode === 'playing') { pauseGame(); e.preventDefault(); }
    else if (mode === 'paused') { resumeGame(); e.preventDefault(); }
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && mode === 'playing') pauseGame();
});

/* ---------- Camera / input ---------- */
function pointerScreenPos(e) {
  const rect = canvas.getBoundingClientRect();
  return { x: e.clientX - rect.left, y: e.clientY - rect.top };
}

function updateLastPointer(screen) {
  lastScreenPointer = screen;
  lastWorldPointer = renderer.screenToWorld(screen.x, screen.y);
}

function findOwnUnitAt(screen) {
  const p = renderer.screenToWorld(screen.x, screen.y);
  const reach = Math.max(CONFIG.unit.radius * 1.8, 30 / renderer.camera.zoom);
  let best = null;
  let bestD = Infinity;
  for (const u of state.units) {
    if (u.team !== RED) continue;
    const d = Math.hypot(u.x - p.x, u.y - p.y);
    if (d <= reach && d < bestD) {
      best = u;
      bestD = d;
    }
  }
  return best;
}

function startPinch() {
  const pts = [...pointers.values()].slice(0, 2);
  if (pts.length < 2) return;
  const dx = pts[1].x - pts[0].x;
  const dy = pts[1].y - pts[0].y;
  const dist = Math.max(8, Math.hypot(dx, dy));
  const midX = (pts[0].x + pts[1].x) / 2;
  const midY = (pts[0].y + pts[1].y) / 2;
  pinch = {
    ids: [pts[0].id, pts[1].id],
    startDist: dist,
    startZoom: renderer.camera.zoom,
    worldAtStart: renderer.screenToWorld(midX, midY),
  };
  drag = null;
  pan = null;
  pendingBuild = null;
}

function updatePinch() {
  if (!pinch) return;
  const a = pointers.get(pinch.ids[0]);
  const b = pointers.get(pinch.ids[1]);
  if (!a || !b) return;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dist = Math.max(8, Math.hypot(dx, dy));
  const midX = (a.x + b.x) / 2;
  const midY = (a.y + b.y) / 2;
  const zoom = clamp(pinch.startZoom * (dist / pinch.startDist), renderer.minZoom, renderer.maxZoom);
  renderer.camera.zoom = zoom;
  renderer.camera.x = pinch.worldAtStart.x - (midX - renderer.width / 2) / zoom;
  renderer.camera.y = pinch.worldAtStart.y - (midY - renderer.height / 2) / zoom;
  renderer.camera.fitMode = false;
  renderer.clampCamera();
}

function onPointerDown(e) {
  if (mode !== 'playing' || state.phase !== 'playing') return;
  if (e.pointerType === 'mouse' && e.button === 2) {
    if (buildMode) cancelBuildMode();
    return;
  }
  if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 1) return;
  if (pointers.size >= 2) return;

  const screen = pointerScreenPos(e);
  pointers.set(e.pointerId, { id: e.pointerId, x: screen.x, y: screen.y, button: e.button });
  try { canvas.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
  if (e.cancelable) e.preventDefault();
  updateLastPointer(screen);

  if (pointers.size === 2) {
    startPinch();
    return;
  }

  if (e.pointerType === 'mouse' && e.button === 1) {
    pan = {
      pointerId: e.pointerId,
      button: 1,
      startX: screen.x,
      startY: screen.y,
      lastX: screen.x,
      lastY: screen.y,
      moved: false,
      deselectOnTap: false,
    };
    return;
  }

  if (buildMode) {
    pendingBuild = {
      pointerId: e.pointerId,
      startX: screen.x,
      startY: screen.y,
      moved: false,
    };
    return;
  }

  const unit = findOwnUnitAt(screen);
  if (unit) {
    selectedUnitId = unit.id;
    const world = renderer.screenToWorld(screen.x, screen.y);
    drag = {
      unitId: unit.id,
      pointerId: e.pointerId,
      startX: screen.x,
      startY: screen.y,
      x: world.x,
      y: world.y,
      moved: false,
    };
    updateHud();
    return;
  }

  pan = {
    pointerId: e.pointerId,
    button: e.button,
    startX: screen.x,
    startY: screen.y,
    lastX: screen.x,
    lastY: screen.y,
    moved: false,
    deselectOnTap: e.button === 0,
  };
}

function onPointerMove(e) {
  if (!pointers.has(e.pointerId)) return;
  const screen = pointerScreenPos(e);
  const entry = pointers.get(e.pointerId);
  entry.x = screen.x;
  entry.y = screen.y;
  if (e.cancelable) e.preventDefault();
  updateLastPointer(screen);

  if (pinch) {
    updatePinch();
    return;
  }
  if (pendingBuild && pendingBuild.pointerId === e.pointerId) {
    if (Math.hypot(screen.x - pendingBuild.startX, screen.y - pendingBuild.startY) > 10) {
      pendingBuild.moved = true;
    }
    return;
  }
  if (drag && drag.pointerId === e.pointerId) {
    const world = renderer.screenToWorld(screen.x, screen.y);
    drag.x = clamp(world.x, 10, CONFIG.world.width - 10);
    drag.y = clamp(world.y, 10, CONFIG.world.height - 10);
    if (Math.hypot(screen.x - drag.startX, screen.y - drag.startY) > 6) drag.moved = true;
    return;
  }
  if (pan && pan.pointerId === e.pointerId) {
    const dx = screen.x - pan.lastX;
    const dy = screen.y - pan.lastY;
    pan.lastX = screen.x;
    pan.lastY = screen.y;
    if (Math.hypot(screen.x - pan.startX, screen.y - pan.startY) > 3) pan.moved = true;
    renderer.panBy(dx, dy);
  }
}

function finishPointer(e, cancelled) {
  const entry = pointers.get(e.pointerId);
  if (!entry) return;
  const screen = pointerScreenPos(e);
  updateLastPointer(screen);

  if (pinch) {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    try { canvas.releasePointerCapture(e.pointerId); } catch (_) { /* ignore */ }
    return;
  }

  if (pendingBuild && pendingBuild.pointerId === e.pointerId) {
    const wasMoved = pendingBuild.moved;
    pendingBuild = null;
    if (!cancelled && !wasMoved) {
      const world = renderer.screenToWorld(screen.x, screen.y);
      const result = placeFortress(state, RED, world.x, world.y);
      if (result.ok) {
        buildMode = false;
        showToast('堡垒已建成');
      } else {
        showToast(result.reason || '这里不能建造');
      }
      updateHud();
    }
    pointers.delete(e.pointerId);
    try { canvas.releasePointerCapture(e.pointerId); } catch (_) { /* ignore */ }
    return;
  }

  if (drag && drag.pointerId === e.pointerId) {
    const order = drag;
    drag = null;
    if (!cancelled && order.moved) {
      const ok = issueOrder(state, order.unitId, order.x, order.y, RED);
      if (!ok) showToast('改道冷却中');
    }
    pointers.delete(e.pointerId);
    try { canvas.releasePointerCapture(e.pointerId); } catch (_) { /* ignore */ }
    updateHud();
    return;
  }

  if (pan && pan.pointerId === e.pointerId) {
    const p = pan;
    pan = null;
    if (!cancelled && !p.moved && p.deselectOnTap) {
      selectedUnitId = null;
      updateHud();
    }
    pointers.delete(e.pointerId);
    try { canvas.releasePointerCapture(e.pointerId); } catch (_) { /* ignore */ }
    return;
  }

  // A remaining finger after a two-finger pinch usually lands here.
  pointers.delete(e.pointerId);
  try { canvas.releasePointerCapture(e.pointerId); } catch (_) { /* ignore */ }
}

canvas.addEventListener('pointerdown', onPointerDown, { passive: false });
canvas.addEventListener('pointermove', onPointerMove, { passive: false });
canvas.addEventListener('pointerup', (e) => finishPointer(e, false));
canvas.addEventListener('pointercancel', (e) => finishPointer(e, true));
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('wheel', (e) => {
  if (mode !== 'playing') return;
  e.preventDefault();
  const screen = pointerScreenPos(e);
  const factor = Math.exp(-e.deltaY * 0.0012);
  renderer.zoomAt(screen.x, screen.y, factor);
  updateLastPointer(screen);
}, { passive: false });

canvas.addEventListener('pointerleave', () => {
  if (pointers.size === 0) {
    lastWorldPointer = null;
    lastScreenPointer = null;
  }
});

/* ---------- Frame loop ---------- */
function tick(now) {
  const frameDt = Math.min(0.12, Math.max(0, (now - lastFrame) / 1000));
  lastFrame = now;

  if (mode === 'playing' && state.phase === 'playing') {
    accumulator += frameDt;
    let steps = 0;
    while (accumulator >= FIXED_DT && steps < 6) {
      runAI(state, FIXED_DT);
      stepGame(state, FIXED_DT);
      accumulator -= FIXED_DT;
      steps++;
      if (state.phase !== 'playing') break;
    }
    if (accumulator > 0.4) accumulator = 0;
  } else {
    accumulator = 0;
  }

  if (selectedUnitId !== null && !state.units.some((u) => u.id === selectedUnitId)) {
    selectedUnitId = null;
  }
  if (drag && !state.units.some((u) => u.id === drag.unitId)) {
    drag = null;
  }

  if (state.phase === 'ended' && mode === 'playing') {
    mode = 'ended';
    buildMode = false;
    pendingBuild = null;
    drag = null;
    pan = null;
    pinch = null;
    pointers.clear();
    showEndOverlay();
  }

  let buildGhost = null;
  if (buildMode && lastWorldPointer) {
    const w = lastWorldPointer;
    if (w.x >= -100 && w.y >= -100 && w.x <= CONFIG.world.width + 100 && w.y <= CONFIG.world.height + 100) {
      const check = canPlaceFortress(state, RED, w.x, w.y);
      buildGhost = { x: w.x, y: w.y, ok: check.ok };
    }
  }

  renderer.render(state, {
    selectedUnitId,
    drag: drag && drag.moved ? { unitId: drag.unitId, x: drag.x, y: drag.y } : null,
    buildGhost,
  });
  updateHud();
  requestAnimationFrame(tick);
}

/* ---------- Boot ---------- */
function fullResize() {
  renderer.resize();
  if (lastScreenPointer) updateLastPointer(lastScreenPointer);
}

renderer.resize();
applySavedSkins();
renderer.fitCamera();
const ro = new ResizeObserver(() => {
  renderer.resize();
  if (mode === 'menu') renderer.fitCamera();
  if (lastScreenPointer) updateLastPointer(lastScreenPointer);
});
ro.observe(gameArea);
window.addEventListener('resize', fullResize);
window.addEventListener('orientationchange', () => setTimeout(fullResize, 120));

showOverlay(startOverlay);
updateHud();
lastFrame = performance.now();
requestAnimationFrame(tick);
