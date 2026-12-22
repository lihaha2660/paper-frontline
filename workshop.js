import { CONFIG } from './config.js';
import { SKIN_DEFS, ORIENTATIONS, INK_LIMITS, cloneDoc, hasInk, optimizeDoc, assessInk, inkQuota, countPoints } from './drawing-core.js';
import { bakeDoc, paintGuideCanvas, paintInkCanvas, TEAM_COLORS, TEAM_COLORS_SOFT, PAPER, PAPER_LIGHT } from './drawing-render.js';
import { getDefaultSprites, getPaperTexture } from './assets.js';
import { loadSkinDocs, saveSkinDocs, encodeSkinShare, decodeSkinShare } from './skin-store.js';

export class DrawingWorkshop {
  constructor({ onSave, onClose, onNotify, getBattleZoom } = {}) {
    this.onSave = onSave;
    this.onClose = onClose;
    this.onNotify = onNotify || (() => {});
    this.getBattleZoom = getBattleZoom || (() => 0.4);
    this.modal = document.getElementById('workshop-modal');
    this.stage = document.getElementById('drawing-stage');
    this.stack = document.getElementById('canvas-stack');
    this.guideCanvas = document.getElementById('draw-guide');
    this.inkCanvas = document.getElementById('draw-ink');
    this.tabs = [...this.modal.querySelectorAll('.workshop-tab')];
    this.toolButtons = [...this.modal.querySelectorAll('.tool-btn')];
    this.swatches = [...this.modal.querySelectorAll('.swatch')];
    this.orientButtons = [...this.modal.querySelectorAll('.orient-btn')];
    this.orientWrap = document.getElementById('orient-wrap');
    this.brushSlider = document.getElementById('brush-size');
    this.brushLabel = document.getElementById('brush-size-label');
    this.guideToggle = document.getElementById('show-guide');
    this.undoBtn = document.getElementById('undo-draw');
    this.redoBtn = document.getElementById('redo-draw');
    this.clearBtn = document.getElementById('clear-draw');
    this.optimizeBtn = document.getElementById('optimize-draw');
    this.saveBtn = document.getElementById('workshop-save');
    this.cancelBtn = document.getElementById('workshop-cancel');
    this.closeBtn = document.getElementById('workshop-close');
    this.toastEl = document.getElementById('workshop-toast');
    this.inkHint = document.getElementById('ink-hint');
    this.previewScroll = document.getElementById('preview-scroll');
    this.previewCanvas = document.getElementById('preview-canvas');
    this.previewLabel = document.getElementById('preview-size-label');
    this.optimizeCompare = document.getElementById('optimize-compare');
    this.compareBefore = document.getElementById('compare-before');
    this.compareAfter = document.getElementById('compare-after');
    this.applyOptimizeBtn = document.getElementById('optimize-apply');
    this.cancelOptimizeBtn = document.getElementById('optimize-cancel');
    this.confirmEl = document.getElementById('workshop-confirm');
    this.confirmSaveBtn = document.getElementById('workshop-confirm-save');
    this.confirmDiscardBtn = document.getElementById('workshop-confirm-discard');
    this.confirmCancelBtn = document.getElementById('workshop-confirm-cancel');
    this.quotaRow = document.getElementById('ink-quota');
    this.quotaText = document.getElementById('ink-quota-text');
    this.quotaFill = document.getElementById('ink-quota-fill');
    this.copyShareBtn = document.getElementById('share-copy');
    this.importShareBtn = document.getElementById('share-import');
    this.sharePanel = document.getElementById('share-panel');
    this.shareCode = document.getElementById('share-code');
    this.importApplyBtn = document.getElementById('share-import-apply');
    this.shareCloseBtn = document.getElementById('share-panel-close');

    this.isOpen = false;
    this.activeKind = 'unit';
    this.docs = loadSkinDocs();
    this.tool = 'pen';
    this.color = '#2b2118';
    this.brushSize = 6;
    this.showGuide = true;
    this.undoStack = [];
    this.redoStack = [];
    this.dirty = false;
    this.activeStroke = null;
    this.activePointerId = null;
    this.paintQueued = false;
    this.guideDirty = true;
    this.pendingOptimization = null;
    this.toastTimer = null;
    this._quotaWarned = false;
    this.confirmReturnFocus = null;

    this.bind();
  }

  bind() {
    for (const tab of this.tabs) tab.addEventListener('click', () => this.setKind(tab.dataset.kind));
    for (const btn of this.toolButtons) btn.addEventListener('click', () => this.setTool(btn.dataset.tool));
    for (const sw of this.swatches) sw.addEventListener('click', () => this.setColor(sw.dataset.color));
    for (const btn of this.orientButtons || []) btn.addEventListener('click', () => this.setOrientation(btn.dataset.orientation));
    this.brushSlider.addEventListener('input', () => {
      this.brushSize = Number(this.brushSlider.value) || 6;
      this.brushLabel.textContent = String(this.brushSize);
    });
    this.guideToggle.addEventListener('change', () => {
      this.showGuide = this.guideToggle.checked;
      this.guideDirty = true;
      this.queuePaint();
    });
    this.undoBtn.addEventListener('click', () => this.undo());
    this.redoBtn.addEventListener('click', () => this.redo());
    this.clearBtn.addEventListener('click', () => this.clear());
    this.optimizeBtn.addEventListener('click', () => this.optimize());
    this.saveBtn.addEventListener('click', () => this.save());
    this.cancelBtn.addEventListener('click', () => this.close());
    this.closeBtn.addEventListener('click', () => this.close());
    this.applyOptimizeBtn.addEventListener('click', () => this.applyOptimization());
    this.cancelOptimizeBtn.addEventListener('click', () => this.cancelOptimization());
    this.confirmSaveBtn.addEventListener('click', () => this.save());
    this.confirmDiscardBtn.addEventListener('click', () => this.close(true));
    this.confirmCancelBtn.addEventListener('click', () => this.hideConfirm());
    this.copyShareBtn.addEventListener('click', () => this.copyShareCode());
    this.importShareBtn.addEventListener('click', () => this.pasteShareCode());
    this.importApplyBtn.addEventListener('click', () => this.importShareText(this.shareCode.value));
    this.shareCloseBtn.addEventListener('click', () => this.hideSharePanel());

    this.inkCanvas.addEventListener('pointerdown', (e) => this.handlePointerDown(e));
    this.inkCanvas.addEventListener('pointermove', (e) => this.handlePointerMove(e));
    this.inkCanvas.addEventListener('pointerup', (e) => this.handlePointerUp(e));
    this.inkCanvas.addEventListener('pointercancel', (e) => this.handlePointerUp(e));
    this.inkCanvas.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('resize', () => {
      if (this.isOpen) {
        this.layout();
        this.queuePaint();
      }
    });
  }

  currentDoc() {
    return this.docs[this.activeKind];
  }

  open(kind = 'unit') {
    this.docs = loadSkinDocs();
    this.activeKind = SKIN_DEFS[kind] ? kind : 'unit';
    this.undoStack = [];
    this.redoStack = [];
    this.dirty = false;
    this.activeStroke = null;
    this.activePointerId = null;
    this.pendingOptimization = null;
    this._quotaWarned = false;
    this.hideSharePanel();
    this.showGuide = true;
    this.guideToggle.checked = true;
    this.hideConfirm();
    this.hideCompare();
    this.tool = 'pen';
    this.color = '#2b2118';
    this.refreshToolUi();
    this.modal.classList.remove('hidden');
    this.isOpen = true;
    this.setKind(this.activeKind, true);
    requestAnimationFrame(() => {
      this.layout();
      this.paintAll();
    });
  }

  showConfirm() {
    if (!this.confirmEl.classList.contains('hidden')) return;
    const active = typeof document !== 'undefined' ? document.activeElement : null;
    this.confirmReturnFocus = active && active !== document.body && typeof active.focus === 'function'
      ? active
      : null;
    this.confirmEl.classList.remove('hidden');
    // 最安全的选择是继续编辑；焦点必须进入当前最上层对话框，不能留在遮罩后的关闭/保存上。
    this.focusControl(this.confirmCancelBtn || this.confirmSaveBtn);
  }

  hideConfirm() {
    const wasOpen = !this.confirmEl.classList.contains('hidden');
    this.confirmEl.classList.add('hidden');
    const target = this.confirmReturnFocus;
    this.confirmReturnFocus = null;
    if (wasOpen && target && this.isOpen) {
      const stillInWorkshop = typeof target.closest !== 'function' || !!target.closest('#workshop-modal');
      if (stillInWorkshop) this.focusControl(target);
    }
  }

  focusControl(el) {
    if (!el || typeof el.focus !== 'function') return;
    try {
      el.focus({ preventScroll: true });
    } catch (_) {
      try { el.focus(); } catch (_) { /* ignore */ }
    }
  }

  // Esc 只关闭当前最上层：先未保存确认，再优化对比，最后才是整个工坊。
  handleEscape() {
    if (!this.isOpen) return;
    if (!this.confirmEl.classList.contains('hidden')) {
      this.hideConfirm();
      return;
    }
    if (!this.optimizeCompare.classList.contains('hidden')) {
      this.cancelOptimization();
      return;
    }
    this.close();
  }

  hideCompare() {
    this.optimizeCompare.classList.add('hidden');
  }

  hideSharePanel() {
    if (this.sharePanel) this.sharePanel.classList.add('hidden');
  }

  // 剪贴板不可用时退回到可见的文本框，供手机长按粘贴 / 手动复制。
  revealSharePanel(text = '', focus = true) {
    if (!this.sharePanel || !this.shareCode) return;
    this.shareCode.value = text;
    this.sharePanel.classList.remove('hidden');
    if (focus && typeof this.shareCode.focus === 'function') {
      try { this.shareCode.focus(); } catch (_) { /* ignore */ }
    }
  }

  async copyShareCode() {
    if (!this.isOpen) return;
    const result = encodeSkinShare(this.docs);
    if (!result.ok) {
      this.showToast(result.error);
      return;
    }
    const code = result.code;
    let copied = false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(code);
        copied = true;
      }
    } catch (_) { copied = false; }
    if (copied) {
      this.showToast(`分享码已复制（约 ${Math.max(1, Math.round(code.length / 1024))} KB），可发给朋友或换设备粘贴导入`);
      return;
    }
    // 回退方案：展示完整分享码并尝试选中，便于系统复制菜单或 Ctrl+C。
    this.revealSharePanel(code, true);
    let fallback = false;
    try {
      if (typeof document.execCommand === 'function' && typeof this.shareCode.select === 'function') {
        this.shareCode.focus();
        this.shareCode.select();
        fallback = document.execCommand('copy');
      }
    } catch (_) { fallback = false; }
    this.showToast(fallback ? '分享码已复制到剪贴板' : '无法直接访问剪贴板：已生成分享码，请在下方文本框全选复制');
  }

  async pasteShareCode() {
    if (!this.isOpen) return;
    let text = '';
    let readOk = false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.readText === 'function') {
        text = await navigator.clipboard.readText();
        readOk = true;
      }
    } catch (_) { readOk = false; }
    if (readOk && typeof text === 'string' && text.trim()) {
      if (!this.importShareText(text)) this.revealSharePanel(text, false);
      return;
    }
    this.revealSharePanel('', true);
    this.showToast(readOk ? '剪贴板是空的：请把分享码粘贴到下方文本框，再点“导入到工坊”' : '请把分享码粘贴到下方文本框，再点“导入到工坊”');
  }

  importShareText(text) {
    const result = decodeSkinShare(text);
    if (!result.ok) {
      this.showToast(result.error);
      return false;
    }
    for (const kind of result.kinds) this.docs[kind] = result.docs[kind];
    if (!result.kinds.includes(this.activeKind)) this.activeKind = result.kinds[0];
    this.undoStack = [];
    this.redoStack = [];
    this.pendingOptimization = null;
    this._quotaWarned = false;
    this.dirty = true;
    this.hideCompare();
    this.hideSharePanel();
    this.setKind(this.activeKind, true);
    const labels = result.kinds.map((kind) => SKIN_DEFS[kind].label).join('、');
    this.showToast(`已导入：${labels}。确认后点“保存并应用”，取消则不会改动存档`);
    return true;
  }

  close(force = false) {
    if (!this.isOpen) return;
    if (!force && this.dirty) {
      this.showConfirm();
      return;
    }
    this.hideConfirm();
    this.hideCompare();
    this.pendingOptimization = null;
    this.isOpen = false;
    this.activeStroke = null;
    this.activePointerId = null;
    this.modal.classList.add('hidden');
    this.dirty = false;
    if (this.onClose) this.onClose();
  }

  save() {
    this.hideConfirm();
    this.hideCompare();
    this.pendingOptimization = null;
    try {
      const payload = saveSkinDocs(this.docs);
      this.dirty = false;
      if (this.onSave) this.onSave(payload);
      this.showToast('已保存并应用到战场');
      this.onNotify('涂鸦已应用');
      this.close(true);
    } catch (err) {
      console.error(err);
      this.showToast('保存失败：本地存储空间不足');
    }
  }

  setKind(kind, silent = false) {
    if (!SKIN_DEFS[kind]) return;
    if (!silent && kind === this.activeKind) return;
    this.activeKind = kind;
    this.undoStack = [];
    this.redoStack = [];
    this.pendingOptimization = null;
    this.hideCompare();
    for (const tab of this.tabs) tab.classList.toggle('active', tab.dataset.kind === kind);
    const def = SKIN_DEFS[kind];
    this.inkCanvas.width = Math.round(def.width * 2);
    this.inkCanvas.height = Math.round(def.height * 2);
    this.guideCanvas.width = this.inkCanvas.width;
    this.guideCanvas.height = this.inkCanvas.height;
    this.layout();
    this.guideDirty = true;
    this.paintAll();
  }

  setTool(tool) {
    this.tool = tool === 'eraser' ? 'eraser' : 'pen';
    this.refreshToolUi();
  }

  setColor(color) {
    this.color = color;
    this.refreshToolUi();
  }

  setOrientation(value) {
    if (!ORIENTATIONS.includes(value) || this.activeKind !== 'unit') return;
    const doc = this.currentDoc();
    if (doc.orientation === value) return;
    doc.orientation = value;
    this.dirty = true;
    this.refreshOrientation();
    this.queuePaint();
  }

  refreshOrientation() {
    const doc = this.currentDoc();
    const isUnit = this.activeKind === 'unit';
    if (this.orientWrap) this.orientWrap.classList.toggle('orient-disabled', !isUnit);
    for (const btn of this.orientButtons || []) {
      btn.disabled = !isUnit;
      btn.classList.toggle('active', isUnit && btn.dataset.orientation === (doc.orientation || 'up'));
    }
  }

  refreshToolUi() {
    for (const btn of this.toolButtons) btn.classList.toggle('active', btn.dataset.tool === this.tool);
    for (const sw of this.swatches) sw.classList.toggle('active', sw.dataset.color === this.color);
    this.brushSlider.value = String(this.brushSize);
    this.brushLabel.textContent = String(this.brushSize);
  }

  pushHistory() {
    this.undoStack.push(cloneDoc(this.currentDoc()));
    if (this.undoStack.length > 40) this.undoStack.shift();
    this.redoStack = [];
    this.updateHistoryButtons();
  }

  restore(doc) {
    this.docs[this.activeKind] = { ...doc, kind: this.activeKind };
    this.pendingOptimization = null;
    this.hideCompare();
    this.dirty = true;
    this.paintAll();
  }

  undo() {
    if (!this.undoStack.length) return;
    this.redoStack.push(cloneDoc(this.currentDoc()));
    this.restore(this.undoStack.pop());
  }

  redo() {
    if (!this.redoStack.length) return;
    this.undoStack.push(cloneDoc(this.currentDoc()));
    this.restore(this.redoStack.pop());
  }

  clear() {
    const doc = this.currentDoc();
    if (!doc.strokes.length) return;
    this.pushHistory();
    doc.strokes = [];
    this.pendingOptimization = null;
    this.hideCompare();
    this.dirty = true;
    this.paintAll();
    this.showToast('已清空，空画布会使用默认美术');
  }

  optimize() {
    const doc = this.currentDoc();
    if (!hasInk(doc)) {
      this.showToast('先画几笔，再点一键优化');
      return;
    }
    this.pendingOptimization = optimizeDoc(doc, this.activeKind);
    this.showCompare(doc, this.pendingOptimization);
  }

  showCompare(beforeDoc, afterDoc) {
    this.optimizeCompare.classList.remove('hidden');
    const aspect = beforeDoc.height / beforeDoc.width;
    const cssW = window.innerWidth < 640 ? 228 : 340;
    const cssH = Math.round(cssW * aspect);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    for (const [canvas, doc] of [[this.compareBefore, beforeDoc], [this.compareAfter, afterDoc]]) {
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
      canvas.style.width = `${cssW}px`;
      canvas.style.height = `${cssH}px`;
      // 文档坐标固定为 480×480（或城墙 640×360）；paintInkCanvas 会按位图像素尺寸自动缩放。
      paintInkCanvas(canvas, doc);
    }
  }

  cancelOptimization() {
    this.pendingOptimization = null;
    this.hideCompare();
    this.showToast('已取消优化，原画没有变化');
  }

  applyOptimization() {
    if (!this.pendingOptimization) return;
    this.pushHistory();
    this.docs[this.activeKind] = this.pendingOptimization;
    this.pendingOptimization = null;
    this.hideCompare();
    this.dirty = true;
    this.paintAll();
    this.showToast('已应用优化：平滑抖动 · 清理杂点 · 加粗线条 · 自动描边');
  }

  layout() {
    if (!this.isOpen) return;
    const doc = this.currentDoc();
    const stageW = this.stage.clientWidth;
    const stageH = this.stage.clientHeight;
    if (stageW <= 0 || stageH <= 0) return;
    const availW = Math.max(80, stageW - 24);
    const availH = Math.max(80, stageH - 24);
    const scale = Math.min(availW / doc.width, availH / doc.height);
    this.stack.style.width = `${Math.max(60, doc.width * scale)}px`;
    this.stack.style.height = `${Math.max(60, doc.height * scale)}px`;
  }

  paintAll() {
    this.paintGuide();
    this.paintInk();
    this.paintPreview();
    this.updateInkHint();
    this.updateHistoryButtons();
    this.refreshOrientation();
  }

  paintGuide() {
    const doc = this.currentDoc();
    const guide = getDefaultSprites()[this.activeKind].red;
    paintGuideCanvas(this.guideCanvas, doc, guide, getPaperTexture(), this.showGuide);
    this.guideDirty = false;
  }

  paintInk() {
    paintInkCanvas(this.inkCanvas, this.currentDoc());
    this.paintQueued = false;
  }

  queuePaint() {
    if (this.paintQueued) return;
    this.paintQueued = true;
    requestAnimationFrame(() => {
      if (!this.isOpen) {
        this.paintQueued = false;
        return;
      }
      if (this.guideDirty) this.paintGuide();
      this.paintInk();
      this.paintPreview();
      this.updateInkHint();
    });
  }

  updateInkHint() {
    if (!this.inkHint) return;
    const doc = this.currentDoc();
    const assessment = assessInk(doc);
    this.inkHint.textContent = assessment.message;
    this.inkHint.dataset.level = assessment.level;
    this.saveBtn.classList.toggle('ink-low', assessment.level === 'low');
    // 笔画/点数配额：实时进度，80% 变黄并提醒一次，满额变红。
    const quota = inkQuota(doc);
    if (this.quotaRow) this.quotaRow.dataset.level = quota.level;
    if (this.quotaText) this.quotaText.textContent = `${quota.points.toLocaleString('en-US')} / ${quota.maxPoints.toLocaleString('en-US')}`;
    if (this.quotaFill) this.quotaFill.style.width = `${Math.min(100, Math.max(0, quota.ratio * 100))}%`;
    if (quota.level === 'ok') {
      this._quotaWarned = false;
    } else if (!this._quotaWarned) {
      this._quotaWarned = true;
      this.showToast(quota.level === 'full'
        ? '点数或笔数已达上限：可先点“一键优化”清理杂点，或清空部分笔画'
        : '点数已用到约 80%，可先点“一键优化”清理杂点再保存', 3000);
    }
  }

  // “战场上长这样”：直接使用与游戏相同的烘焙贴图，按当前战场缩放绘制 3 个一排。
  paintPreview() {
    if (!this.isOpen || !this.previewCanvas) return;
    const kind = this.activeKind;
    const doc = this.currentDoc();
    const zoom = this.getBattleZoom();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let itemW;
    let itemH;
    let gap;
    let cssH;
    if (kind === 'unit') {
      itemW = CONFIG.unit.displaySize * zoom;
      itemH = itemW;
      gap = 22;
      cssH = Math.max(84, Math.ceil(itemH + 36));
    } else if (kind === 'fortress') {
      itemW = CONFIG.fortress.width * zoom;
      itemH = itemW;
      gap = 22;
      cssH = Math.max(92, Math.ceil(itemH + 32));
    } else {
      itemW = CONFIG.castle.width * zoom;
      itemH = CONFIG.castle.height * zoom;
      gap = 16;
      cssH = Math.max(100, Math.ceil(itemH + 24));
    }
    const containerW = this.previewScroll ? this.previewScroll.clientWidth : 240;
    const totalW = itemW * 3 + gap * 2;
    const cssW = Math.max(containerW, Math.ceil(totalW + 36));
    const canvas = this.previewCanvas;
    canvas.style.width = `${cssW}px`;
    canvas.style.height = `${cssH}px`;
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);
    // 战场纸面底纹
    ctx.fillStyle = '#eeDFC4';
    ctx.fillRect(0, 0, cssW, cssH);
    const g = ctx.createLinearGradient(0, 0, cssW, cssH);
    g.addColorStop(0, 'rgba(47,95,140,0.06)');
    g.addColorStop(1, 'rgba(163,48,40,0.08)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, cssW, cssH);
    ctx.strokeStyle = 'rgba(136,103,63,0.12)';
    ctx.lineWidth = 14;
    ctx.beginPath();
    ctx.moveTo(0, cssH * 0.64);
    ctx.quadraticCurveTo(cssW * 0.4, cssH * 0.48, cssW, cssH * 0.56);
    ctx.stroke();

    let sprite = null;
    try {
      sprite = bakeDoc(doc, kind);
    } catch (err) {
      console.warn('生成预览失败', err);
    }
    if (!sprite) sprite = getDefaultSprites()[kind].red;
    const startX = (cssW - totalW) / 2;
    const cy = cssH / 2 + 2;
    for (let i = 0; i < 3; i++) {
      const cx = startX + itemW / 2 + i * (itemW + gap);
      if (kind === 'unit') {
        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, itemW * 0.435, 0, Math.PI * 2);
        ctx.fillStyle = TEAM_COLORS_SOFT[0];
        ctx.fill();
        ctx.strokeStyle = TEAM_COLORS[0];
        ctx.globalAlpha = 0.72;
        ctx.lineWidth = Math.max(1.4, zoom * 5);
        ctx.stroke();
        ctx.globalAlpha = 1;
        ctx.drawImage(sprite, cx - itemW / 2, cy - itemH / 2, itemW, itemH);
        const barW = itemW;
        const barH = Math.max(4, 12 * zoom);
        const bx = cx - barW / 2;
        const by = cy - itemH / 2 - barH - 6;
        ctx.fillStyle = 'rgba(43,33,24,0.76)';
        ctx.fillRect(bx - 1, by - 1, barW + 2, barH + 2);
        ctx.fillStyle = TEAM_COLORS[0];
        ctx.fillRect(bx, by, barW, barH);
        ctx.restore();
      } else if (kind === 'fortress') {
        ctx.save();
        ctx.fillStyle = TEAM_COLORS_SOFT[0];
        ctx.strokeStyle = TEAM_COLORS[0];
        ctx.globalAlpha = 0.55;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.roundRect ? ctx.roundRect(cx - itemW / 2, cy - itemH / 2, itemW, itemH, 6) : ctx.rect(cx - itemW / 2, cy - itemH / 2, itemW, itemH);
        ctx.fill();
        ctx.stroke();
        ctx.globalAlpha = 1;
        ctx.drawImage(sprite, cx - itemW / 2, cy - itemH / 2, itemW, itemH);
        const barW = itemW * 0.76;
        const barH = Math.max(3, 10 * zoom);
        ctx.fillStyle = 'rgba(43,33,24,0.76)';
        ctx.fillRect(cx - barW / 2 - 1, cy - itemH / 2 - barH - 9, barW + 2, barH + 2);
        ctx.fillStyle = TEAM_COLORS[0];
        ctx.fillRect(cx - barW / 2, cy - itemH / 2 - barH - 8, barW, barH);
        ctx.restore();
      } else {
        ctx.drawImage(sprite, cx - itemW / 2, cy - itemH / 2, itemW, itemH);
      }
    }
    if (this.previewLabel) {
      this.previewLabel.textContent = kind === 'unit'
        ? `实际约 ${Math.round(itemW)}px · 3 个一排`
        : (kind === 'fortress' ? `实际约 ${Math.round(itemW)}px · 3 座一排` : `实际约 ${Math.round(itemW)}×${Math.round(itemH)}px`);
    }
  }

  updateHistoryButtons() {
    this.undoBtn.disabled = this.undoStack.length === 0;
    this.redoBtn.disabled = this.redoStack.length === 0;
  }

  eventToDoc(e) {
    const doc = this.currentDoc();
    const rect = this.inkCanvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0 };
    const x = ((e.clientX - rect.left) / rect.width) * doc.width;
    const y = ((e.clientY - rect.top) / rect.height) * doc.height;
    return {
      x: Math.max(0, Math.min(doc.width, x)),
      y: Math.max(0, Math.min(doc.height, y)),
    };
  }

  handlePointerDown(e) {
    if (!this.isOpen || this.pendingOptimization) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (this.activeStroke) return;
    const doc = this.currentDoc();
    if (doc.strokes.length >= INK_LIMITS.maxStrokes) {
      this.showToast(`笔画数量已达上限（${INK_LIMITS.maxStrokes} 笔）：请清空或删减后再画`, 2600);
      return;
    }
    if (countPoints(doc) >= INK_LIMITS.maxTotalPoints) {
      this.showToast(`点数已达上限（${INK_LIMITS.maxTotalPoints} 点）：请先点“一键优化”清理杂点或清空`, 2800);
      return;
    }
    if (e.cancelable) e.preventDefault();
    const p = this.eventToDoc(e);
    this.pushHistory();
    const width = this.tool === 'eraser' ? this.brushSize * 2.6 : this.brushSize;
    this.activeStroke = {
      tool: this.tool,
      color: this.color,
      width,
      points: [{ x: p.x, y: p.y }],
    };
    this.currentDoc().strokes.push(this.activeStroke);
    this.activePointerId = e.pointerId;
    try { this.inkCanvas.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
    this.dirty = true;
    this.queuePaint();
  }

  handlePointerMove(e) {
    if (!this.isOpen || !this.activeStroke || e.pointerId !== this.activePointerId) return;
    if (e.cancelable) e.preventDefault();
    const events = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [e];
    const points = this.activeStroke.points;
    let totalPoints = countPoints(this.currentDoc());
    const list = events.length ? events : [e];
    for (const ev of list) {
      if (points.length >= INK_LIMITS.maxPointsPerStroke) {
        if (!this._strokeLimitNoticed) {
          this._strokeLimitNoticed = true;
          this.showToast(`单笔最多 ${INK_LIMITS.maxPointsPerStroke} 点：松手后可另起一笔继续画`, 2600);
        }
        break;
      }
      if (totalPoints >= INK_LIMITS.maxTotalPoints) {
        if (!this._quotaWarned) {
          this._quotaWarned = true;
          this.showToast(`点数已达上限（${INK_LIMITS.maxTotalPoints} 点）：请先点“一键优化”清理杂点或清空`, 2800);
        }
        break;
      }
      const p = this.eventToDoc(ev);
      const last = points[points.length - 1];
      if (!last || Math.hypot(p.x - last.x, p.y - last.y) >= 1.3) {
        points.push(p);
        totalPoints++;
      }
    }
    this.dirty = true;
    this.queuePaint();
  }

  handlePointerUp(e) {
    if (e.pointerId !== this.activePointerId) return;
    if (this.activeStroke && this.activeStroke.points.length === 0) {
      const doc = this.currentDoc();
      doc.strokes = doc.strokes.filter((s) => s !== this.activeStroke);
    }
    this.activeStroke = null;
    this.activePointerId = null;
    this._strokeLimitNoticed = false;
    try { this.inkCanvas.releasePointerCapture(e.pointerId); } catch (_) { /* ignore */ }
    this.queuePaint();
    this.updateHistoryButtons();
  }

  showToast(message) {
    if (!this.toastEl) return;
    this.toastEl.textContent = message;
    this.toastEl.classList.add('show');
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      this.toastEl.classList.remove('show');
    }, 2200);
  }
}
