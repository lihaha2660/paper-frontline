import { CONFIG, TEAM, DIFFICULTIES, DIFFICULTY_ORDER, nextUpgradeInfo, getDifficulty } from './config.js';
import {
  createGame,
  stepGame,
  purchaseUnit,
  upgradeUnit,
  repairWall,
  fortifyWall,
  wallRepairQuote,
  wallFortifyQuote,
  canPlaceFortress,
  placeFortress,
  issueOrder,
  unitCount,
} from './simulation.js';
import { runAI } from './ai.js';
import { Renderer } from './renderer.js';
import { DrawingWorkshop } from './workshop.js';
import { loadSkinDocs } from './skin-store.js';
import { loadSettings, saveSettings } from './settings.js';
import { SoundEngine } from './audio.js';
import { formatBattleReport, SITE_URL } from './report.js';

const $ = (id) => document.getElementById(id);
const RED = TEAM.RED;
const BLUE = TEAM.BLUE;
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

const DIFFICULTY_DESCRIPTIONS = {
  easy: '首局推荐 · AI 3.6 秒出兵，90 秒后才在后方建堡垒。',
  normal: 'AI 3.1 秒出兵，26 秒后开始建 2 座堡垒；纯买兵会被拖入时间判定。',
  hard: 'AI 2.8 秒出兵，会优先集火你的堡垒，并让受损前排撤回休整。',
};

const canvas = $('game-canvas');
const gameArea = $('game-area');
const toastEl = $('toast');
const reportEl = $('battle-report');
const buildBanner = $('build-banner');
const pauseOverlay = $('pause-overlay');
const helpOverlay = $('help-overlay');
const endOverlay = $('end-overlay');
const startOverlay = $('start-overlay');
const vignetteEl = $('damage-vignette');
const redBar = $('red-hp-bar');
const blueBar = $('blue-hp-bar');
const resourceChip = $('resource-chip');
const redResEl = $('red-res');
const diffButtons = DIFFICULTY_ORDER.map((key) => $(`diff-${key}`));
const workshopModal = $('workshop-modal');

const renderer = new Renderer(canvas);
let settings = loadSettings();
const sound = new SoundEngine(!settings.muted);
let state = createGame(settings.difficulty);
let lastPlayedDifficulty = settings.difficulty;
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
let reportTimer = null;
let hurtTimer = null;
let lastReportId = 0;
let lastRedHitCount = 0;
let lastBlueHitCount = 0;
let prevRedResource = state.resources[RED];
const pointers = new Map();
const HUD_INTERVAL = 100;
let clockNow = performance.now();
let lastHudAt = -Infinity;
let pauseAt = null;
let lastDragCooldown = 0;
// 渲染节流：状态未变化时跳过重复绘制；交互动作通过 updateHud(true) 标记强制重绘。
let forceRender = true;
let lastRenderKey = '';
let battleSerial = 0;
let lastInsight = '';
let restoreFocusTarget = null;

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

function retrigger(el, cls, duration = 380) {
  if (!el) return;
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
  const key = `_anim_${cls}`;
  if (el[key]) clearTimeout(el[key]);
  el[key] = setTimeout(() => el.classList.remove(cls), duration);
}

function showToast(message, duration = 2200) {
  if (!message) return;
  toastEl.textContent = message;
  toastEl.classList.add('show');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), duration);
}

function showReport(report) {
  if (!report) return;
  reportEl.textContent = report.text;
  reportEl.dataset.tone = report.tone || 'info';
  reportEl.classList.add('show');
  if (reportTimer) clearTimeout(reportTimer);
  reportTimer = setTimeout(() => reportEl.classList.remove('show'), 3400);
}

function flashResource() {
  retrigger(resourceChip, 'flash-red', 460);
}

function deny(message, button) {
  showToast(message);
  flashResource();
  if (button) retrigger(button, 'shake', 380);
  sound.play('deny');
}

function triggerRedHurt() {
  retrigger(redBar, 'hurt', 360);
  if (renderer.reducedMotion) return;
  vignetteEl.classList.add('active');
  if (hurtTimer) clearTimeout(hurtTimer);
  hurtTimer = setTimeout(() => vignetteEl.classList.remove('active'), 300);
}

function updateMuteUi() {
  setText('btn-mute-top', settings.muted ? '已静音' : '音效');
  setText('btn-mute-home', settings.muted ? '音效：关' : '音效：开');
  setText('btn-pause-mute', settings.muted ? '音效：关' : '音效：开');
}

function toggleMute() {
  settings.muted = !settings.muted;
  sound.setEnabled(!settings.muted);
  if (!settings.muted) {
    sound.unlock();
    sound.play('upgrade');
  }
  saveSettings(settings);
  updateMuteUi();
}

function refreshDifficultyUi() {
  for (const btn of diffButtons) {
    if (!btn) continue;
    const key = btn.dataset.difficulty;
    const locked = !settings.unlocked && key !== 'easy';
    btn.disabled = locked;
    btn.classList.toggle('active', settings.difficulty === key);
    btn.setAttribute('aria-checked', String(settings.difficulty === key));
    const tag = $(`diff-${key}-tag`);
    if (tag) {
      if (!settings.unlocked) {
        tag.textContent = key === 'easy' ? '首局推荐' : '完成首局解锁';
      } else {
        tag.textContent = key === 'easy' ? '节奏舒缓' : DIFFICULTIES[key].tag;
      }
    }
  }
  setText('difficulty-hint', settings.unlocked
    ? '难度会记住上次选择；首局已通关，可挑战普通或困难。'
    : '首局固定为简单，完成一局后解锁普通和困难。');
  const diff = getDifficulty(settings.difficulty);
  setText('side-difficulty', diff.label);
  setText('side-difficulty-desc', DIFFICULTY_DESCRIPTIONS[diff.key]);
}

function selectDifficulty(key) {
  if (!DIFFICULTIES[key]) return;
  if (!settings.unlocked && key !== 'easy') return;
  settings.difficulty = key;
  saveSettings(settings);
  refreshDifficultyUi();
}

const workshop = new DrawingWorkshop({
  onSave: (docs) => { renderer.setCustomSkins(docs); forceRender = true; },
  onClose: () => {
    mode = workshopReturnMode;
    accumulator = 0;
    if (mode === 'playing') notifyPausedDuration();
    restoreFocus(mode === 'paused' ? 'btn-pause-workshop' : (mode === 'menu' ? 'btn-start-draw' : 'btn-workshop'));
  },
  onNotify: (message) => showToast(message),
  // 预览始终按正常全图视野下的战场尺寸，不随玩家临时放大/缩小而漂移。
  getBattleZoom: () => renderer.fitZoom,
});

function applySavedSkins() {
  renderer.setCustomSkins(loadSkinDocs());
  forceRender = true;
}

function cancelBuildMode() {
  buildMode = false;
  pendingBuild = null;
  updateHud(true);
}

function resetFeedbackTracking() {
  lastReportId = 0;
  lastRedHitCount = state.castleHitCount[RED];
  lastBlueHitCount = state.castleHitCount[BLUE];
  prevRedResource = state.resources[RED];
  if (toastTimer) clearTimeout(toastTimer);
  if (reportTimer) clearTimeout(reportTimer);
  if (hurtTimer) clearTimeout(hurtTimer);
  toastEl.classList.remove('show');
  reportEl.classList.remove('show');
  vignetteEl.classList.remove('active');
  gameArea.classList.remove('build-invalid');
  pauseAt = null;
}

function markPausedAt() {
  if (pauseAt === null) pauseAt = Date.now();
}

// 暂停/切后台超过 5 分钟后回来，明确告诉玩家暂停了多久，避免以为画面卡死。
function notifyPausedDuration() {
  if (pauseAt === null) return;
  const elapsed = Math.max(0, Date.now() - pauseAt);
  pauseAt = null;
  if (elapsed >= 5 * 60 * 1000) {
    showToast(`已暂停 ${Math.floor(elapsed / 60000)} 分钟，战局从刚才的位置继续`, 3400);
  }
}

function updateHud(force = false) {
  // HUD 以 10Hz 刷新（大数字、资源、按钮状态）；Canvas 在模拟推进或交互时重绘，静止时跳过。
  // 交互事件用 updateHud(true) 立即同步，并顺带强制下一帧重绘。
  if (force) forceRender = true;
  if (!force && clockNow - lastHudAt < HUD_INTERVAL) return;
  lastHudAt = clockNow;
  const red = state.castles[RED];
  const blue = state.castles[BLUE];
  const redFill = $('red-hp-fill');
  const blueFill = $('blue-hp-fill');
  redFill.style.width = `${clamp(red.hp / red.maxHp, 0, 1) * 100}%`;
  blueFill.style.width = `${clamp(blue.hp / blue.maxHp, 0, 1) * 100}%`;
  setText('red-hp-text', `${Math.ceil(red.hp)} / ${red.maxHp}`);
  setText('blue-hp-text', `${Math.ceil(blue.hp)} / ${blue.maxHp}`);
  setText('red-res', state.resources[RED]);
  setText('red-count', `${unitCount(state, RED)}/${CONFIG.unitCap}`);
  setText('blue-count', `${unitCount(state, BLUE)}/${CONFIG.unitCap}`);
  setText('red-kills', state.stats.kills[RED]);
  setText('blue-kills', state.stats.kills[BLUE]);

  // 资源变化的轻微放大动画，以及城墙受击反馈。
  if (prevRedResource !== null && state.resources[RED] !== prevRedResource) {
    retrigger(redResEl, 'bump', 280);
  }
  prevRedResource = state.resources[RED];
  if (state.castleHitCount[RED] !== lastRedHitCount) {
    lastRedHitCount = state.castleHitCount[RED];
    triggerRedHurt();
  }
  if (state.castleHitCount[BLUE] !== lastBlueHitCount) {
    lastBlueHitCount = state.castleHitCount[BLUE];
    retrigger(blueBar, 'hurt', 360);
  }

  const remaining = Math.max(0, CONFIG.match.timeLimit - state.time);
  setText('timer', formatTime(remaining, true));
  $('timer').classList.toggle('urgent', mode === 'playing' && remaining <= 30 && remaining > 0.02);
  let phaseText = '准备开战';
  if (mode === 'playing') phaseText = '剩余时间';
  else if (mode === 'paused') phaseText = '已暂停';
  else if (mode === 'workshop') phaseText = '涂鸦中';
  else if (mode === 'help') phaseText = '暂停中';
  else if (mode === 'ended' || state.phase === 'ended') phaseText = '战斗结束';
  setText('phase-label', phaseText);

  const fitBtn = $('btn-fit');
  if (fitBtn) fitBtn.classList.toggle('hidden', renderer.isAtFit());

  const canAct = mode === 'playing' && state.phase === 'playing';
  const redUnits = unitCount(state, RED);

  // 选中单位及升级按钮（资源不足仍可点击，给出抖动 + 红闪反馈）。
  let unit = selectedUnitId === null ? null : state.units.find((u) => u.id === selectedUnitId && u.team === RED);
  const infoEl = $('unit-info-text');
  if (!unit) {
    selectedUnitId = null;
    infoEl.classList.remove('has-unit');
    setText('unit-info-text', '点选己方单位；按住拖动改道');
    setText('upgrade-cost', '—');
    $('btn-upgrade').disabled = true;
    $('btn-upgrade').classList.remove('is-short');
  } else {
    infoEl.classList.add('has-unit');
    setText('unit-info-text', `Lv.${unit.level} · 血 ${Math.ceil(unit.hp)}/${unit.maxHp} · 攻 ${unit.atk}`);
    const info = nextUpgradeInfo(unit.level);
    if (!info) {
      setText('upgrade-cost', '满');
      $('btn-upgrade').disabled = true;
      $('btn-upgrade').classList.remove('is-short');
    } else {
      setText('upgrade-cost', info.cost);
      $('btn-upgrade').disabled = !canAct;
      $('btn-upgrade').classList.toggle('is-short', canAct && state.resources[RED] < info.cost);
    }
  }

  const btnBuy = $('btn-buy');
  btnBuy.disabled = !canAct;
  btnBuy.classList.toggle('is-short', canAct && (state.resources[RED] < CONFIG.purchaseCost || redUnits >= CONFIG.unitCap));

  const redForts = state.fortresses.filter((f) => f.team === RED).length;
  const btnFort = $('btn-fortress');
  btnFort.disabled = !canAct && !buildMode;
  btnFort.classList.toggle('active', buildMode);
  btnFort.classList.toggle('is-short', canAct && !buildMode && (state.resources[RED] < CONFIG.fortress.cost || redForts >= CONFIG.fortress.maxPlayer));
  buildBanner.classList.toggle('hidden', !buildMode);
  $('app').classList.toggle('building', buildMode);

  // 修墙 / 加固是两个独立动作：修墙只回血，加固只提升血量上限并同步加当前血量。
  const btnRepair = $('btn-repair');
  const btnFortify = $('btn-fortify');
  const repairQuote = mode === 'ended' ? null : wallRepairQuote(state, RED);
  const fortifyQuote = mode === 'ended' ? null : wallFortifyQuote(state, RED);
  if (red.hp <= 0) {
    setText('repair-label', '城墙已倒');
    setText('repair-cost', '—');
    setText('fortify-label', '城墙已倒');
    setText('fortify-cost', '—');
    btnRepair.disabled = true;
    btnFortify.disabled = true;
    btnRepair.classList.remove('is-short');
    btnFortify.classList.remove('is-short');
  } else if (state.phase === 'ended') {
    setText('repair-label', '修墙');
    setText('fortify-label', '加固');
    setText('repair-cost', '—');
    setText('fortify-cost', '—');
    btnRepair.disabled = true;
    btnFortify.disabled = true;
    btnRepair.classList.remove('is-short');
    btnFortify.classList.remove('is-short');
  } else {
    setText('repair-label', repairQuote ? `修墙+${repairQuote.amount}` : '修墙');
    setText('repair-cost', repairQuote ? repairQuote.cost : '—');
    btnRepair.disabled = !canAct || !repairQuote;
    btnRepair.classList.toggle('is-short', canAct && !!repairQuote && state.resources[RED] < repairQuote.cost);
    setText('fortify-label', fortifyQuote ? `加固+${fortifyQuote.amount}` : '加固');
    setText('fortify-cost', fortifyQuote ? fortifyQuote.cost : '—');
    btnFortify.disabled = !canAct || !fortifyQuote;
    btnFortify.classList.toggle('is-short', canAct && !!fortifyQuote && state.resources[RED] < fortifyQuote.cost);
  }
}

function showOverlay(el) { el.classList.remove('hidden'); }
function hideOverlay(el) { el.classList.add('hidden'); }

/* ---------- 焦点与键盘无障碍 ---------- */
const FOCUSABLE_SELECTOR = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

function isOpen(el) {
  return !!el && !el.classList.contains('hidden');
}

function isFocusable(el) {
  if (!el || el.disabled) return false;
  if (typeof el.closest === 'function') return !el.closest('.hidden');
  return !el.classList.contains('hidden');
}

function focusablesIn(root) {
  if (!root || typeof root.querySelectorAll !== 'function') return [];
  let nodes = [];
  try { nodes = [...root.querySelectorAll(FOCUSABLE_SELECTOR)]; } catch (_) { return []; }
  return nodes.filter(isFocusable);
}

function focusEl(el) {
  if (!el || typeof el.focus !== 'function') return;
  try { el.focus({ preventScroll: true }); } catch (_) {
    try { el.focus(); } catch (_) { /* ignore */ }
  }
}

function rememberFocus() {
  const active = typeof document !== 'undefined' ? document.activeElement : null;
  const body = typeof document !== 'undefined' ? document.body : null;
  restoreFocusTarget = active && active !== body && typeof active.focus === 'function' ? active : null;
}

function restoreFocus(fallbackId) {
  let target = restoreFocusTarget;
  restoreFocusTarget = null;
  const body = typeof document !== 'undefined' ? document.body : null;
  if (target && body && typeof body.contains === 'function' && !body.contains(target)) target = null;
  if (target && typeof target.closest === 'function' && target.closest('.hidden')) target = null;
  if (!target && fallbackId) target = $(fallbackId);
  focusEl(target);
}

// 当前最上层的模态层：工坊内嵌的确认/对比层优先于工坊本身。
function topDialog() {
  if (isOpen(workshopModal)) {
    const confirmLayer = $('workshop-confirm');
    if (isOpen(confirmLayer)) return confirmLayer;
    const compareLayer = $('optimize-compare');
    if (isOpen(compareLayer)) return compareLayer;
    return workshopModal;
  }
  if (isOpen(endOverlay)) return endOverlay;
  if (isOpen(helpOverlay)) return helpOverlay;
  if (isOpen(pauseOverlay)) return pauseOverlay;
  if (isOpen(startOverlay)) return startOverlay;
  return null;
}

function isTypingTarget(target) {
  if (!target) return false;
  const tag = target.tagName ? String(target.tagName).toUpperCase() : '';
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return target.isContentEditable === true;
}

function trapTab(e, root) {
  const items = focusablesIn(root);
  if (!items.length) return;
  const active = typeof document !== 'undefined' ? document.activeElement : null;
  const idx = items.indexOf(active);
  if (e.shiftKey) {
    if (idx <= 0) { e.preventDefault(); focusEl(items[items.length - 1]); }
  } else if (idx === -1 || idx === items.length - 1) {
    e.preventDefault(); focusEl(items[0]);
  }
}

/* ---------- 剪贴板与战报 ---------- */
async function copyText(text) {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (_) { /* 降级到 execCommand */ }
  try {
    if (typeof document === 'undefined' || typeof document.createElement !== 'function' || !document.body) return false;
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    if (typeof ta.select === 'function') ta.select();
    const ok = typeof document.execCommand === 'function' ? document.execCommand('copy') : false;
    document.body.removeChild(ta);
    return !!ok;
  } catch (_) {
    return false;
  }
}

async function copyBattleReport() {
  const text = formatBattleReport(state, lastInsight, { url: SITE_URL });
  const ok = await copyText(text);
  if (ok) showToast('战报已复制，可直接粘贴分享', 2200);
  else {
    showToast('当前环境无法写入剪贴板，可截图分享本页', 2400);
    retrigger($('btn-copy-report'), 'shake', 380);
  }
}

function registerServiceWorker() {
  try {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    if (typeof location === 'undefined' || !/^https?:$/.test(location.protocol)) return;
    if (!navigator.serviceWorker || typeof navigator.serviceWorker.register !== 'function') return;
    navigator.serviceWorker.register('./sw.js').catch((err) => {
      console.warn('离线缓存注册失败', err);
    });
  } catch (_) { /* ignore */ }
}

function resetInteraction() {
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
}

function newBattle(requestedDifficulty = settings.difficulty) {
  let difficulty = DIFFICULTIES[requestedDifficulty] ? requestedDifficulty : 'easy';
  if (!settings.unlocked) difficulty = 'easy';
  settings.difficulty = difficulty;
  saveSettings(settings);
  state = createGame(difficulty);
  battleSerial++;
  lastPlayedDifficulty = difficulty;
  mode = 'playing';
  resetInteraction();
  resetFeedbackTracking();
  hideOverlay(startOverlay);
  hideOverlay(pauseOverlay);
  hideOverlay(helpOverlay);
  hideOverlay(endOverlay);
  sound.unlock();
  renderer.fitCamera();
  refreshDifficultyUi();
  updateHud(true);
}

function toMenu() {
  state = createGame(settings.unlocked ? settings.difficulty : 'easy');
  battleSerial++;
  mode = 'menu';
  resetInteraction();
  resetFeedbackTracking();
  hideOverlay(pauseOverlay);
  hideOverlay(helpOverlay);
  hideOverlay(endOverlay);
  showOverlay(startOverlay);
  renderer.fitCamera();
  refreshDifficultyUi();
  updateHud(true);
  focusEl($('btn-start'));
}

function pauseGame() {
  if (mode !== 'playing') return;
  rememberFocus();
  mode = 'paused';
  markPausedAt();
  buildMode = false;
  pendingBuild = null;
  drag = null;
  pan = null;
  pinch = null;
  pointers.clear();
  showOverlay(pauseOverlay);
  updateHud(true);
  focusEl($('btn-resume'));
}

function resumeGame() {
  if (mode !== 'paused' || state.phase !== 'playing') return;
  mode = 'playing';
  hideOverlay(pauseOverlay);
  accumulator = 0;
  notifyPausedDuration();
  updateHud(true);
  restoreFocus('btn-pause');
}

function openHelp(returnMode) {
  if (mode !== 'playing' && mode !== 'paused' && mode !== 'menu') return;
  rememberFocus();
  if (mode === 'playing') markPausedAt();
  helpReturnMode = returnMode || mode;
  mode = 'help';
  buildMode = false;
  pendingBuild = null;
  drag = null;
  pan = null;
  pinch = null;
  pointers.clear();
  showOverlay(helpOverlay);
  updateHud(true);
  focusEl($('btn-help-close'));
}

function closeHelp() {
  hideOverlay(helpOverlay);
  mode = helpReturnMode;
  accumulator = 0;
  if (mode === 'playing') notifyPausedDuration();
  updateHud(true);
  restoreFocus(helpReturnMode === 'paused' ? 'btn-resume' : 'btn-help');
}

function openWorkshop() {
  if (mode === 'playing') {
    workshopReturnMode = 'playing';
    markPausedAt();
  }
  else if (mode === 'paused') workshopReturnMode = 'paused';
  else if (mode === 'menu') workshopReturnMode = 'menu';
  else return;
  rememberFocus();
  mode = 'workshop';
  buildMode = false;
  drag = null;
  pan = null;
  pinch = null;
  pendingBuild = null;
  pointers.clear();
  workshop.open('unit');
  updateHud(true);
  focusEl($('workshop-save'));
}

function deriveInsight() {
  const s = state.stats;
  const red = state.castles[RED];
  const blue = state.castles[BLUE];
  const won = state.winner === RED;
  const lost = state.winner === BLUE;

  if (won) {
    if (state.difficulty === 'easy' && red.hp > 300) return '大胜！你的攻势很猛，城墙还剩很多——试试普通难度？';
    if (blue.maxHp - blue.hp >= 450 && red.hp > 250) return '攻势漂亮！你把战线推到了蓝方城下，自己也没怎么掉血。';
    if (s.kills[RED] > s.kills[BLUE] + 6) return '你的部队换血更赚，击杀奖励让雪球越滚越大。';
    if (s.fortsBuilt[RED] > 0) return '堡垒替你挡住了不少火力，前线推进得很稳。';
    return '你抓住了战机，先一步拆掉了蓝方城墙！';
  }
  if (lost || state.endReason === 'time') {
    if (s.fortsBuilt[BLUE] >= 2 && s.fortsBuilt[RED] === 0) {
      return '蓝方建起了多座堡垒形成压制，下次记得早点在己方半场建堡垒，或者集中火力拆掉它。';
    }
    if (s.bought[RED] < 5) {
      return `你主动购买坦克的次数太少了（本局 ${s.bought[RED]} 次），击杀得的资源记得及时花出去。`;
    }
    if (s.wallUpgrades[RED] === 0 && red.hp <= 0) {
      return '城墙被一路拆掉时，花 8 资源修墙（+10 血）能拖出翻盘时间；资源有余还可加固上限。';
    }
    if (s.castleDamage[RED] < 100) {
      return `你对蓝方城墙只造成了 ${Math.round(s.castleDamage[RED])} 点伤害，试试拖拽改道绕开正面，集中火力攻城。`;
    }
    if (lost) return '双方实力接近，下次可以更早升级核心单位，并用堡垒保护城墙。';
    return '时间到，双方城墙剩余比例接近，再试一次会更快！';
  }
  return '双方城墙同时倒下，势均力敌！';
}

function showEndOverlay(newlyUnlocked) {
  const red = state.castles[RED];
  const blue = state.castles[BLUE];
  const s = state.stats;
  let title = '平局';
  let kicker = '时间到';
  let sub = '';
  if (state.endReason === 'castle') {
    if (state.winner === RED) { title = '胜利'; kicker = '我方胜利 · 拆毁蓝方城墙'; }
    else if (state.winner === BLUE) { title = '惜败'; kicker = '蓝方获胜 · 我方城墙倒下'; }
    else { title = '平局'; kicker = '双方城墙同归于尽'; }
    sub = state.winner === null
      ? `双方城墙在同一刻倒下，用时 ${formatTime(state.time)}。`
      : `${state.winner === RED ? '你率先拆掉了蓝方城墙' : '蓝方先一步拆掉了你的城墙'}，用时 ${formatTime(state.time)}。`;
  } else {
    if (state.winner === RED) title = '胜利';
    else if (state.winner === BLUE) title = '惜败';
    else title = '平局';
    kicker = '时间到 · 城墙判定';
    const ra = Math.round((red.hp / red.maxHp) * 100);
    const rb = Math.round((blue.hp / blue.maxHp) * 100);
    sub = `时间到，按剩余城墙比例判定：我方 ${ra}% · 蓝方 ${rb}%。`;
  }
  $('end-kicker').textContent = kicker;
  $('end-title').textContent = title;
  $('end-sub').textContent = sub;
  const cards = [
    ['击杀', `${s.kills[RED]}`, `蓝方 ${s.kills[BLUE]}`],
    ['造坦克', `${s.created[RED]}`, `主动购买 ${s.bought[RED]}`],
    ['建堡垒', `${s.fortsBuilt[RED]}`, `蓝方 ${s.fortsBuilt[BLUE]}`],
    ['对敌城墙伤害', `${Math.round(s.castleDamage[RED])}`, `蓝方 ${Math.round(s.castleDamage[BLUE])}`],
    ['修墙 / 加固', `${s.repairs[RED]} / ${s.fortifies[RED]}`, '次数'],
    ['我方城墙剩余', `${Math.ceil(red.hp)}`, `上限 ${red.maxHp}`],
  ];
  $('end-stats').innerHTML = cards.map(([label, value, hint]) =>
    `<div class="end-stat"><span>${label}</span><b>${value}</b><small>${hint}</small></div>`).join('');
  lastInsight = deriveInsight();
  $('end-reason').innerHTML = `<b>${state.winner === RED ? '胜因' : (state.winner === BLUE ? '败因' : '复盘')}：</b>${lastInsight}`;
  const unlockEl = $('end-unlock');
  if (newlyUnlocked) {
    unlockEl.textContent = '已解锁普通与困难难度！可以点“换难度”或返回首页选择更强的对手。';
    unlockEl.classList.remove('hidden');
  } else {
    unlockEl.classList.add('hidden');
  }
  showOverlay(endOverlay);
  focusEl($('btn-again'));
}

function handleGameEnded() {
  if (mode !== 'playing') return;
  mode = 'ended';
  buildMode = false;
  pendingBuild = null;
  drag = null;
  pan = null;
  pinch = null;
  pointers.clear();
  const newlyUnlocked = !settings.unlocked;
  if (newlyUnlocked) {
    settings.unlocked = true;
    saveSettings(settings);
  }
  sound.play(state.winner === RED ? 'win' : (state.winner === BLUE ? 'lose' : 'draw'));
  showEndOverlay(newlyUnlocked);
  refreshDifficultyUi();
  updateHud(true);
}

function drainFeedback() {
  while (state.sounds && state.sounds.length) sound.play(state.sounds.shift());
  for (const rep of state.reports) {
    if (rep.id > lastReportId) {
      lastReportId = rep.id;
      showReport(rep);
    }
  }
  while (state.alerts.queue.length) {
    const a = state.alerts.queue.shift();
    showToast(a.text, 3200);
    sound.play('alarm');
  }
}

/* ---------- 操作按钮 ---------- */
function tryBuy() {
  if (mode !== 'playing' || state.phase !== 'playing') return;
  const btn = $('btn-buy');
  if (unitCount(state, RED) >= CONFIG.unitCap) { deny(`兵力已满（${CONFIG.unitCap}）`, btn); return; }
  if (state.resources[RED] < CONFIG.purchaseCost) {
    deny('资源不足，买坦克需要 3 资源', btn);
    return;
  }
  if (purchaseUnit(state, RED)) sound.play('buy');
  updateHud(true);
}

function tryUpgrade() {
  if (mode !== 'playing' || state.phase !== 'playing') return;
  if (selectedUnitId === null) return;
  const unit = state.units.find((u) => u.id === selectedUnitId && u.team === RED);
  if (!unit) return;
  const info = nextUpgradeInfo(unit.level);
  if (!info) { showToast('该单位已满级'); return; }
  if (state.resources[RED] < info.cost) {
    deny(`资源不足，本次升级需要 ${info.cost}`, $('btn-upgrade'));
    return;
  }
  if (upgradeUnit(state, selectedUnitId, RED)) {
    sound.play('upgrade');
    showToast(`升级成功！Lv.${unit.level} · 攻 ${unit.atk}`, 1700);
  }
  updateHud(true);
}

function tryRepair() {
  if (mode !== 'playing' || state.phase !== 'playing') return;
  const btn = $('btn-repair');
  if (state.castles[RED].hp <= 0) return;
  const quote = wallRepairQuote(state, RED);
  if (!quote) { showToast('城墙满血，不需要修墙'); return; }
  if (state.resources[RED] < quote.cost) {
    deny(`资源不足，修墙需要 ${quote.cost} 资源（回复 ${quote.amount} 点）`, btn);
    return;
  }
  if (repairWall(state, RED)) {
    sound.play('repair');
    showToast(`城墙修复 +${quote.amount}`, 1700);
  }
  updateHud(true);
}

function tryFortify() {
  if (mode !== 'playing' || state.phase !== 'playing') return;
  const btn = $('btn-fortify');
  const castle = state.castles[RED];
  if (castle.hp <= 0) return;
  const quote = wallFortifyQuote(state, RED);
  if (!quote) { showToast('城墙血量上限已达最高'); return; }
  if (state.resources[RED] < quote.cost) {
    deny(`资源不足，加固需要 ${quote.cost} 资源（上限 +${quote.amount}、当前血量 +${quote.amount}）`, btn);
    return;
  }
  if (fortifyWall(state, RED)) {
    sound.play('build');
    showToast(`城墙加固：上限 +${quote.amount}，当前血量 +${quote.amount}（${castle.maxHp}）`, 1900);
  }
  updateHud(true);
}

function toggleFortressBuild() {
  if (mode !== 'playing' || state.phase !== 'playing') return;
  const btn = $('btn-fortress');
  if (buildMode) { cancelBuildMode(); return; }
  const count = state.fortresses.filter((f) => f.team === RED).length;
  if (count >= CONFIG.fortress.maxPlayer) { deny(`堡垒数量已满（${CONFIG.fortress.maxPlayer}）`, btn); return; }
  if (state.resources[RED] < CONFIG.fortress.cost) {
    deny('资源不足，建堡垒需要 20 资源', btn);
    return;
  }
  buildMode = true;
  pendingBuild = null;
  drag = null;
  updateHud(true);
}

function togglePause() {
  if (mode === 'playing') pauseGame();
  else if (mode === 'paused') resumeGame();
}

$('btn-buy').addEventListener('click', tryBuy);
$('btn-upgrade').addEventListener('click', tryUpgrade);
$('btn-repair').addEventListener('click', tryRepair);
$('btn-fortify').addEventListener('click', tryFortify);
$('btn-fortress').addEventListener('click', toggleFortressBuild);

$('btn-fit').addEventListener('click', () => {
  renderer.fitCamera();
  if (lastScreenPointer) updateLastPointer(lastScreenPointer);
  updateHud(true);
});

$('btn-pause').addEventListener('click', togglePause);

$('btn-copy-report').addEventListener('click', copyBattleReport);

$('btn-mute-top').addEventListener('click', toggleMute);
$('btn-mute-home').addEventListener('click', toggleMute);
$('btn-pause-mute').addEventListener('click', toggleMute);
$('btn-help').addEventListener('click', () => openHelp('playing'));
$('btn-pause-help').addEventListener('click', () => openHelp('paused'));
$('btn-help-close').addEventListener('click', closeHelp);
$('btn-workshop').addEventListener('click', openWorkshop);
$('btn-pause-workshop').addEventListener('click', openWorkshop);
$('btn-start-draw').addEventListener('click', openWorkshop);
$('btn-start').addEventListener('click', () => newBattle(settings.difficulty));
$('btn-resume').addEventListener('click', resumeGame);
$('btn-restart').addEventListener('click', () => newBattle(lastPlayedDifficulty));
$('btn-again').addEventListener('click', () => newBattle(lastPlayedDifficulty));
$('btn-change-difficulty').addEventListener('click', toMenu);
$('btn-end-menu').addEventListener('click', toMenu);
for (const btn of diffButtons) {
  if (btn) btn.addEventListener('click', () => selectDifficulty(btn.dataset.difficulty));
}

window.addEventListener('keydown', (e) => {
  if (!e || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === 'Tab') {
    const dialog = topDialog();
    if (dialog) trapTab(e, dialog);
    return;
  }
  if (isTypingTarget(e.target)) return;
  const key = e.key;
  const lower = typeof key === 'string' ? key.toLowerCase() : '';
  if (key === 'Escape') {
    if (mode === 'playing' && buildMode) { cancelBuildMode(); e.preventDefault(); }
    else if (mode === 'playing') { pauseGame(); e.preventDefault(); }
    else if (mode === 'paused') { resumeGame(); e.preventDefault(); }
    else if (mode === 'help') { closeHelp(); e.preventDefault(); }
    else if (mode === 'workshop') { workshop.handleEscape(); e.preventDefault(); }
    return;
  }
  if (lower === ' ' || key === 'Spacebar' || lower === 'p') {
    if (e.repeat) return;
    // 焦点在按钮上时，空格应触发按钮本身，不要抢去暂停。
    const tag = e.target && e.target.tagName ? String(e.target.tagName).toUpperCase() : '';
    if ((lower === ' ' || key === 'Spacebar') && (tag === 'BUTTON' || tag === 'A')) return;
    if (mode === 'playing' || mode === 'paused') { togglePause(); e.preventDefault(); }
    return;
  }
  if (lower === 'm') {
    if (e.repeat) return;
    toggleMute();
    return;
  }
  if (mode !== 'playing') return;
  if (lower === '1' || lower === 'b') { e.preventDefault(); tryBuy(); }
  else if (lower === '2' || lower === 'f') { e.preventDefault(); toggleFortressBuild(); }
  else if (lower === '3' || lower === 'r') { e.preventDefault(); tryRepair(); }
  else if (lower === '4' || lower === 'g') { e.preventDefault(); tryFortify(); }
  else if (lower === 'u') { e.preventDefault(); tryUpgrade(); }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && mode === 'playing') pauseGame();
});

/* ---------- 镜头 / 触控输入 ---------- */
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
  // 放宽触控热区：世界半径 2.4 倍单位半径（约 65 世界单位），并保证全图时至少 30 CSS px。
  // 视觉大小不变，只提高手指点选命中率；多个候选时严格取离触点最近者。
  const reach = Math.max(CONFIG.unit.radius * 2.4, 30 / renderer.camera.zoom);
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
      pointerId: e.pointerId, button: 1,
      startX: screen.x, startY: screen.y, lastX: screen.x, lastY: screen.y,
      active: true, startedAt: performance.now(),
      moved: false, deselectOnTap: false,
    };
    return;
  }

  if (buildMode) {
    pendingBuild = { pointerId: e.pointerId, startX: screen.x, startY: screen.y, moved: false };
    return;
  }

  const unit = findOwnUnitAt(screen);
  if (unit) {
    selectedUnitId = unit.id;
    const world = renderer.screenToWorld(screen.x, screen.y);
    drag = {
      unitId: unit.id, pointerId: e.pointerId,
      startX: screen.x, startY: screen.y,
      x: world.x, y: world.y, moved: false,
    };
    updateHud(true);
    return;
  }

  pan = {
    pointerId: e.pointerId, button: e.button,
    startX: screen.x, startY: screen.y, lastX: screen.x, lastY: screen.y,
    // 未点中单位时不立即平移：先等待 110ms，期间只允许点击/取消选中；
    // 若手指明确横移超过 18px 则视为有意平移，立即生效，不拖泥带水。
    active: false, startedAt: performance.now(),
    moved: false, deselectOnTap: e.button === 0,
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
    if (Math.hypot(screen.x - pendingBuild.startX, screen.y - pendingBuild.startY) > 10) pendingBuild.moved = true;
    return;
  }
  if (drag && drag.pointerId === e.pointerId) {
    const world = renderer.screenToWorld(screen.x, screen.y);
    drag.x = clamp(world.x, 12, CONFIG.world.width - 12);
    drag.y = clamp(world.y, 12, CONFIG.world.height - 12);
    // 改道阈值用世界坐标：无论放大到多少倍，都必须真实拖出 12 个世界单位，避免手抖误触改道。
    const zoom = renderer.camera.zoom;
    const worldDx = (screen.x - drag.startX) / zoom;
    const worldDy = (screen.y - drag.startY) / zoom;
    if (Math.hypot(worldDx, worldDy) > 12) drag.moved = true;
    return;
  }
  if (pan && pan.pointerId === e.pointerId) {
    if (!pan.active) {
      const dist = Math.hypot(screen.x - pan.startX, screen.y - pan.startY);
      const elapsed = performance.now() - pan.startedAt;
      if (dist >= 18 || (elapsed >= 110 && dist > 4)) {
        pan.active = true;
        // 从激活这一刻开始计位移，避免把手势起始段一次性跳过去。
        pan.lastX = screen.x;
        pan.lastY = screen.y;
      } else {
        return;
      }
    }
    const dx = screen.x - pan.lastX;
    const dy = screen.y - pan.lastY;
    pan.lastX = screen.x;
    pan.lastY = screen.y;
    if (dx !== 0 || dy !== 0) pan.moved = true;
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
        sound.play('build');
        showToast('堡垒已建成');
        updateHud(true);
      } else {
        showToast(result.reason || '这里不能建造');
        retrigger(gameArea, 'build-invalid', 360);
        sound.play('deny');
        if (result.reason && result.reason.includes('资源')) flashResource();
      }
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
      if (!ok) {
        const unit = state.units.find((u) => u.id === order.unitId);
        const remain = unit && unit.orderCooldown > 0 ? `${unit.orderCooldown.toFixed(1)}s 后可再次改道` : '稍等片刻';
        showToast(`改道冷却中，${remain}`, 1800);
      }
    }
    pointers.delete(e.pointerId);
    try { canvas.releasePointerCapture(e.pointerId); } catch (_) { /* ignore */ }
    updateHud(true);
    return;
  }

  if (pan && pan.pointerId === e.pointerId) {
    const p = pan;
    pan = null;
    if (!cancelled && !p.moved && p.deselectOnTap) {
      selectedUnitId = null;
      updateHud(true);
    }
    pointers.delete(e.pointerId);
    try { canvas.releasePointerCapture(e.pointerId); } catch (_) { /* ignore */ }
    return;
  }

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

/* ---------- 主循环 ---------- */
function tick(now) {
  clockNow = now;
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
      drainFeedback();
      if (state.phase !== 'playing') break;
    }
    if (accumulator > 0.4) accumulator = 0;
    if (state.phase === 'ended') handleGameEnded();
  } else {
    accumulator = 0;
  }

  if (selectedUnitId !== null && !state.units.some((u) => u.id === selectedUnitId)) {
    selectedUnitId = null;
  }
  if (drag && !state.units.some((u) => u.id === drag.unitId)) drag = null;

  let buildGhost = null;
  if (buildMode && lastWorldPointer) {
    const w = lastWorldPointer;
    if (w.x >= -120 && w.y >= -120 && w.x <= CONFIG.world.width + 120 && w.y <= CONFIG.world.height + 120) {
      const check = canPlaceFortress(state, RED, w.x, w.y);
      buildGhost = { x: w.x, y: w.y, ok: check.ok };
    }
  }

  // 拖动中显示“能否立即改道”：冷却中箭头变灰虚线并标出剩余秒数。
  let dragCooldown = 0;
  if (drag) {
    const draggedUnit = state.units.find((u) => u.id === drag.unitId);
    if (draggedUnit) dragCooldown = Math.max(0, draggedUnit.orderCooldown || 0);
  }
  const dragKey = drag && drag.moved
    ? `${drag.unitId}:${Math.round(drag.x)}:${Math.round(drag.y)}:${Math.ceil(dragCooldown * 10)}`
    : '';
  const ghostKey = buildGhost
    ? `${Math.round(buildGhost.x)}:${Math.round(buildGhost.y)}:${buildGhost.ok ? 1 : 0}`
    : '';
  const cam = renderer.camera;
  // 只要战场、交互或视图任何一项变化就重绘；全部静止时跳过，省电省 GPU。
  const renderKey = [
    battleSerial, state.version, mode, state.phase,
    selectedUnitId === null ? '' : selectedUnitId,
    buildMode ? 1 : 0, dragKey, ghostKey,
    Math.round(cam.x * 100), Math.round(cam.y * 100), Math.round(cam.zoom * 1000), cam.fitMode ? 1 : 0,
    Math.round(renderer.width), Math.round(renderer.height), renderer.dpr,
    renderer.reducedMotion ? 1 : 0,
  ].join('|');
  if (forceRender || renderKey !== lastRenderKey) {
    forceRender = false;
    lastRenderKey = renderKey;
    renderer.render(state, {
      selectedUnitId,
      drag: drag && drag.moved ? { unitId: drag.unitId, x: drag.x, y: drag.y, cooldown: dragCooldown } : null,
      buildGhost,
      buildMode,
    });
  }
  updateHud(false);
  requestAnimationFrame(tick);
}

/* ---------- 启动 ---------- */
function fullResize() {
  renderer.resize();
  forceRender = true;
  if (lastScreenPointer) updateLastPointer(lastScreenPointer);
}

renderer.resize();
applySavedSkins();
renderer.fitCamera();
const ro = new ResizeObserver(() => {
  renderer.resize();
  forceRender = true;
  if (mode === 'menu') renderer.fitCamera();
  if (lastScreenPointer) updateLastPointer(lastScreenPointer);
});
ro.observe(gameArea);
window.addEventListener('resize', fullResize);
window.addEventListener('orientationchange', () => setTimeout(fullResize, 120));

refreshDifficultyUi();
updateMuteUi();
showOverlay(startOverlay);
updateHud(true);
focusEl($('btn-start'));
registerServiceWorker();
lastFrame = performance.now();
requestAnimationFrame(tick);
