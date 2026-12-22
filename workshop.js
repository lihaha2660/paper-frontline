import { CONFIG } from './config.js';
import { SKIN_DEFS, ORIENTATIONS, cloneDoc, hasInk, optimizeDoc, assessInk } from './drawing-core.js';
import { bakeDoc, paintGuideCanvas, paintInkCanvas, TEAM_COLORS, TEAM_COLORS_SOFT, PAPER, PAPER_LIGHT } from './drawing-render.js';
import { getDefaultSprites, getPaperTexture } from './assets.js';
import { loadSkinDocs, saveSkinDocs } from './skin-store.js';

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
    this.confirmEl.classList.remove('hidden');
  }

  hideConfirm() {
    this.confirmEl.classList.add('hidden');
  }

  hideCompare() {
    this.optimizeCompare.classList.add('hidden');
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
    const assessment = assessInk(this.currentDoc());
    this.inkHint.textContent = assessment.message;
    this.inkHint.dataset.level = assessment.level;
    this.saveBtn.classList.toggle('ink-low', assessment.level === 'low');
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
    const list = events.length ? events : [e];
    for (const ev of list) {
      const p = this.eventToDoc(ev);
      const last = points[points.length - 1];
      if (!last || Math.hypot(p.x - last.x, p.y - last.y) >= 1.3) points.push(p);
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
