import { SKIN_DEFS, cloneDoc, hasInk, optimizeDoc } from './drawing-core.js';
import { paintGuideCanvas, paintInkCanvas } from './drawing-render.js';
import { getDefaultSprites, getPaperTexture } from './assets.js';
import { loadSkinDocs, saveSkinDocs } from './skin-store.js';

export class DrawingWorkshop {
  constructor({ onSave, onClose, onNotify } = {}) {
    this.onSave = onSave;
    this.onClose = onClose;
    this.onNotify = onNotify || (() => {});
    this.modal = document.getElementById('workshop-modal');
    this.stage = document.getElementById('drawing-stage');
    this.stack = document.getElementById('canvas-stack');
    this.guideCanvas = document.getElementById('draw-guide');
    this.inkCanvas = document.getElementById('draw-ink');
    this.tabs = [...this.modal.querySelectorAll('.workshop-tab')];
    this.toolButtons = [...this.modal.querySelectorAll('.tool-btn')];
    this.swatches = [...this.modal.querySelectorAll('.swatch')];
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
    this.toastTimer = null;

    this.bind();
  }

  bind() {
    for (const tab of this.tabs) {
      tab.addEventListener('click', () => this.setKind(tab.dataset.kind));
    }
    for (const btn of this.toolButtons) {
      btn.addEventListener('click', () => this.setTool(btn.dataset.tool));
    }
    for (const sw of this.swatches) {
      sw.addEventListener('click', () => this.setColor(sw.dataset.color));
    }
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
    this.confirmSaveBtn.addEventListener('click', () => this.save());
    this.confirmDiscardBtn.addEventListener('click', () => this.close(true));
    this.confirmCancelBtn.addEventListener('click', () => this.hideConfirm());

    this.inkCanvas.addEventListener('pointerdown', (e) => this.handlePointerDown(e));
    this.inkCanvas.addEventListener('pointermove', (e) => this.handlePointerMove(e));
    this.inkCanvas.addEventListener('pointerup', (e) => this.handlePointerUp(e));
    this.inkCanvas.addEventListener('pointercancel', (e) => this.handlePointerUp(e));
    this.inkCanvas.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('resize', () => {
      if (this.isOpen) this.layout();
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
    this.showGuide = true;
    this.guideToggle.checked = true;
    this.hideConfirm();
    this.tool = 'pen';
    this.color = '#2b2118';
    this.refreshToolUi();
    this.modal.classList.remove('hidden');
    this.isOpen = true;
    this.setKind(this.activeKind, true);
    requestAnimationFrame(() => {
      this.layout();
      this.paintGuide();
      this.paintInk();
    });
  }

  showConfirm() {
    this.confirmEl.classList.remove('hidden');
  }

  hideConfirm() {
    this.confirmEl.classList.add('hidden');
  }

  close(force = false) {
    if (!this.isOpen) return;
    if (!force && this.dirty) {
      this.showConfirm();
      return;
    }
    this.hideConfirm();
    this.isOpen = false;
    this.activeStroke = null;
    this.activePointerId = null;
    this.modal.classList.add('hidden');
    this.dirty = false;
    if (this.onClose) this.onClose();
  }

  save() {
    this.hideConfirm();
    try {
      const payload = saveSkinDocs(this.docs);
      this.dirty = false;
      if (this.onSave) this.onSave(payload);
      this.showToast('涂鸦已保存');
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
    this.dirty = true;
    this.paintAll();
  }

  undo() {
    if (!this.undoStack.length) return;
    this.redoStack.push(cloneDoc(this.currentDoc()));
    const prev = this.undoStack.pop();
    this.restore(prev);
  }

  redo() {
    if (!this.redoStack.length) return;
    this.undoStack.push(cloneDoc(this.currentDoc()));
    const next = this.redoStack.pop();
    this.restore(next);
  }

  clear() {
    const doc = this.currentDoc();
    if (!doc.strokes.length) return;
    this.pushHistory();
    doc.strokes = [];
    this.dirty = true;
    this.paintInk();
    this.updateHistoryButtons();
    this.showToast('已清空，空画布会使用默认美术');
  }

  optimize() {
    const doc = this.currentDoc();
    if (!hasInk(doc)) {
      this.showToast('先画几笔，再点一键优化');
      return;
    }
    this.pushHistory();
    this.docs[this.activeKind] = optimizeDoc(doc, this.activeKind);
    this.dirty = true;
    this.paintInk();
    this.updateHistoryButtons();
    this.showToast('已整理线条，不满意可以撤销');
    if (this.onNotify) this.onNotify('线条已优化');
  }

  layout() {
    if (!this.isOpen) return;
    const doc = this.currentDoc();
    const stageW = this.stage.clientWidth;
    const stageH = this.stage.clientHeight;
    if (stageW <= 0 || stageH <= 0) return;
    const availW = Math.max(80, stageW - 28);
    const availH = Math.max(80, stageH - 28);
    const scale = Math.min(availW / doc.width, availH / doc.height);
    this.stack.style.width = `${Math.max(60, doc.width * scale)}px`;
    this.stack.style.height = `${Math.max(60, doc.height * scale)}px`;
  }

  paintAll() {
    this.paintGuide();
    this.paintInk();
    this.updateHistoryButtons();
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
    });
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
    if (!this.isOpen) return;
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
      if (!last || Math.hypot(p.x - last.x, p.y - last.y) >= 1.3) {
        points.push(p);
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
    }, 1900);
  }
}
