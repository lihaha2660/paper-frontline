import { CONFIG, TEAM } from './config.js';
import { computeFrontline } from './simulation.js';
import { getDefaultSprites, getPaperTexture } from './assets.js';
import { bakeDoc, TEAM_COLORS, TEAM_COLORS_SOFT, INK, PAPER, PAPER_LIGHT, makeCanvas } from './drawing-render.js';

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function roundedRect(ctx, x, y, w, h, r) {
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

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.defaultSprites = getDefaultSprites();
    this.paperTexture = getPaperTexture();
    this.paperPattern = this.ctx.createPattern(this.paperTexture, 'repeat');
    this.customSkins = { unit: null, wall: null, fortress: null };
    this.width = 0;
    this.height = 0;
    this.dpr = 1;
    this.camera = { x: CONFIG.world.width / 2, y: CONFIG.world.height / 2, zoom: 0.4, fitMode: true, ready: false };
    this.fitZoom = 0.4;
    this.minZoom = 0.3;
    this.maxZoom = 1.6;
    this.vignette = null;
    this.worldBase = this.buildWorldBase();
    // 按模拟版本缓存：暂停或未推进时不重复排序单位、不重复计算战线。
    this._orderKey = '';
    this._orderedUnits = [];
    this._frontlineVersion = -1;
    this._frontlinePoints = [];
    // 系统开启“减少动态效果”时，关闭城墙受击抖动与己方标记呼吸闪烁。
    this.reducedMotion = false;
    try {
      if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
        const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
        this.reducedMotion = !!mq.matches;
        const onChange = (ev) => { this.reducedMotion = !!(ev && ev.matches); };
        if (typeof mq.addEventListener === 'function') mq.addEventListener('change', onChange);
        else if (typeof mq.addListener === 'function') mq.addListener(onChange);
      }
    } catch (_) { /* ignore */ }
  }

  setCustomSkins(docs) {
    this.customSkins.unit = docs.unit ? bakeDoc(docs.unit, 'unit') : null;
    this.customSkins.wall = docs.wall ? bakeDoc(docs.wall, 'wall') : null;
    this.customSkins.fortress = docs.fortress ? bakeDoc(docs.fortress, 'fortress') : null;
  }

  // 纸面地图底图：纸纹、土路、浅河、树丛与淡淡的墨线。缓存为世界大小贴图，每帧只绘制一次。
  buildWorldBase() {
    const W = CONFIG.world.width;
    const H = CONFIG.world.height;
    const c = makeCanvas(W, H);
    const ctx = c.getContext('2d');
    const pat = ctx.createPattern(this.paperTexture, 'repeat');
    ctx.fillStyle = pat || PAPER;
    ctx.fillRect(0, 0, W, H);

    const warm = ctx.createLinearGradient(0, 0, 0, H);
    warm.addColorStop(0, 'rgba(47,95,140,0.055)');
    warm.addColorStop(0.47, 'rgba(255,248,225,0.05)');
    warm.addColorStop(0.53, 'rgba(255,248,225,0.05)');
    warm.addColorStop(1, 'rgba(163,48,40,0.06)');
    ctx.fillStyle = warm;
    ctx.fillRect(0, 0, W, H);

    // 淡墨同心圆与罗盘刻度，像旧地图上的折痕装饰。
    ctx.save();
    ctx.strokeStyle = 'rgba(43,33,24,0.05)';
    ctx.lineWidth = 6;
    const cx = W / 2;
    const cy = H * 0.5;
    ctx.beginPath();
    ctx.arc(cx, cy, 330, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, 210, 0, Math.PI * 2);
    ctx.stroke();
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const r2 = i % 3 === 0 ? 325 : 290;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * 212, cy + Math.sin(a) * 212);
      ctx.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2);
      ctx.stroke();
    }
    ctx.restore();

    // 浅河横贯中部，低饱和、弱对比，只做纸面地形氛围，不影响走位或碰撞。
    ctx.save();
    ctx.lineCap = 'round';
    const river = () => {
      ctx.beginPath();
      ctx.moveTo(-40, 790);
      ctx.bezierCurveTo(180, 720, 310, 850, 470, 790);
      ctx.bezierCurveTo(620, 735, 740, 775, 940, 725);
    };
    river();
    ctx.strokeStyle = 'rgba(116,157,166,0.17)';
    ctx.lineWidth = 126;
    ctx.stroke();
    river();
    ctx.strokeStyle = 'rgba(78,120,134,0.20)';
    ctx.lineWidth = 4;
    ctx.setLineDash([70, 34]);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineWidth = 3;
    for (let i = 0; i < 9; i++) {
      const x = 60 + i * 103 + (i % 2) * 18;
      const y = 754 + Math.sin(i * 1.7) * 16;
      ctx.strokeStyle = 'rgba(67,111,126,0.18)';
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x + 16, y - 9, x + 34, y);
      ctx.stroke();
    }
    ctx.restore();

    // 土路：连接上下两座城的蜿蜒浅色道路。
    ctx.save();
    ctx.lineCap = 'round';
    const road = () => {
      ctx.beginPath();
      ctx.moveTo(450, 1340);
      ctx.bezierCurveTo(462, 1190, 404, 1090, 438, 940);
      ctx.bezierCurveTo(468, 820, 484, 670, 448, 540);
      ctx.bezierCurveTo(432, 460, 446, 360, 450, 280);
    };
    road();
    ctx.strokeStyle = 'rgba(146,112,66,0.15)';
    ctx.lineWidth = 132;
    ctx.stroke();
    road();
    ctx.strokeStyle = 'rgba(247,237,216,0.24)';
    ctx.lineWidth = 84;
    ctx.stroke();
    road();
    ctx.strokeStyle = 'rgba(120,90,54,0.20)';
    ctx.lineWidth = 3;
    ctx.setLineDash([20, 26]);
    ctx.stroke();
    ctx.setLineDash([]);
    // 过河的小木桥
    ctx.strokeStyle = 'rgba(85,61,37,0.26)';
    ctx.lineWidth = 8;
    for (let i = -2; i <= 2; i++) {
      const y = 810 + i * 24;
      ctx.beginPath();
      ctx.moveTo(384, y);
      ctx.lineTo(492, y - 4);
      ctx.stroke();
    }
    ctx.restore();

    // 两侧树丛
    const trees = [
      [84, 410, 1.1], [130, 462, 0.78], [814, 500, 0.95], [774, 450, 0.72],
      [92, 620, 0.9], [818, 652, 1.08], [70, 1128, 0.95], [118, 1180, 0.74],
      [828, 1134, 0.88], [790, 1200, 1.05],
    ];
    for (const [x, y, s] of trees) this.drawTree(ctx, x, y, s);

    ctx.strokeStyle = 'rgba(43,33,24,0.46)';
    ctx.lineWidth = 12;
    ctx.strokeRect(10, 10, W - 20, H - 20);
    ctx.strokeStyle = 'rgba(43,33,24,0.16)';
    ctx.lineWidth = 3;
    ctx.strokeRect(30, 30, W - 60, H - 60);
    return c;
  }

  drawTree(ctx, x, y, s) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(s, s);
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(74,53,31,0.36)';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.moveTo(0, 6);
    ctx.lineTo(0, 48);
    ctx.stroke();
    ctx.fillStyle = 'rgba(91,113,70,0.20)';
    ctx.strokeStyle = 'rgba(54,64,38,0.31)';
    ctx.lineWidth = 4;
    for (const [dx, dy, r] of [[0, -8, 38], [-24, 8, 29], [24, 8, 30]]) {
      ctx.beginPath();
      ctx.arc(dx, dy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  updateZoomLimits() {
    const fit = Math.min(this.width / CONFIG.world.width, this.height / CONFIG.world.height) * 0.97;
    this.fitZoom = Math.max(0.01, fit);
    this.minZoom = this.fitZoom * 0.92;
    this.maxZoom = this.fitZoom * 4.1;
    if (this.camera.zoom < this.minZoom) this.camera.zoom = this.minZoom;
    if (this.camera.zoom > this.maxZoom) this.camera.zoom = this.maxZoom;
  }

  fitCamera() {
    if (!this.width || !this.height) return;
    this.updateZoomLimits();
    this.camera.zoom = this.fitZoom;
    this.camera.x = CONFIG.world.width / 2;
    this.camera.y = CONFIG.world.height / 2;
    this.camera.fitMode = true;
    this.clampCamera();
  }

  isAtFit() {
    if (!this.camera.ready) return true;
    const eps = 0.002;
    return Math.abs(this.camera.zoom - this.fitZoom) < eps
      && Math.abs(this.camera.x - CONFIG.world.width / 2) < 2
      && Math.abs(this.camera.y - CONFIG.world.height / 2) < 2;
  }

  clampCamera() {
    const halfW = this.width / (2 * this.camera.zoom);
    const halfH = this.height / (2 * this.camera.zoom);
    const W = CONFIG.world.width;
    const H = CONFIG.world.height;
    if (halfW * 2 >= W) this.camera.x = W / 2;
    else this.camera.x = clamp(this.camera.x, halfW, W - halfW);
    if (halfH * 2 >= H) this.camera.y = H / 2;
    else this.camera.y = clamp(this.camera.y, halfH, H - halfH);
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const cssW = Math.max(1, rect.width);
    const cssH = Math.max(1, rect.height);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pixelW = Math.round(cssW * dpr);
    const pixelH = Math.round(cssH * dpr);
    const sizeChanged = this.canvas.width !== pixelW || this.canvas.height !== pixelH;
    this.width = cssW;
    this.height = cssH;
    this.dpr = dpr;
    if (sizeChanged) {
      this.canvas.width = pixelW;
      this.canvas.height = pixelH;
    }
    this.updateZoomLimits();
    if (this.camera.fitMode || !this.camera.ready) this.fitCamera();
    else this.clampCamera();
    this.camera.ready = true;
    const g = this.ctx.createRadialGradient(cssW / 2, cssH / 2, Math.min(cssW, cssH) * 0.34, cssW / 2, cssH / 2, Math.max(cssW, cssH) * 0.75);
    g.addColorStop(0, 'rgba(75,48,18,0)');
    g.addColorStop(0.78, 'rgba(75,48,18,0.04)');
    g.addColorStop(1, 'rgba(66,40,14,0.17)');
    this.vignette = g;
  }

  screenToWorld(sx, sy) {
    return {
      x: (sx - this.width / 2) / this.camera.zoom + this.camera.x,
      y: (sy - this.height / 2) / this.camera.zoom + this.camera.y,
    };
  }

  worldToScreen(wx, wy) {
    return {
      x: (wx - this.camera.x) * this.camera.zoom + this.width / 2,
      y: (wy - this.camera.y) * this.camera.zoom + this.height / 2,
    };
  }

  zoomAt(sx, sy, factor) {
    const before = this.screenToWorld(sx, sy);
    this.camera.zoom = clamp(this.camera.zoom * factor, this.minZoom, this.maxZoom);
    this.camera.x = before.x - (sx - this.width / 2) / this.camera.zoom;
    this.camera.y = before.y - (sy - this.height / 2) / this.camera.zoom;
    this.camera.fitMode = false;
    this.clampCamera();
  }

  panBy(dxScreen, dyScreen) {
    this.camera.x -= dxScreen / this.camera.zoom;
    this.camera.y -= dyScreen / this.camera.zoom;
    this.camera.fitMode = false;
    this.clampCamera();
  }

  render(state, ui = {}) {
    if (!this.camera.ready) this.resize();
    const { ctx, width, height, dpr, camera } = this;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = this.paperPattern || PAPER;
    ctx.fillRect(0, 0, width, height);

    ctx.save();
    ctx.translate(width / 2, height / 2);
    ctx.scale(camera.zoom, camera.zoom);
    ctx.translate(-camera.x, -camera.y);

    ctx.drawImage(this.worldBase, 0, 0);
    this.drawFrontline(ctx, state);
    this.drawBuildZone(ctx, state, ui);
    this.drawCastles(ctx, state);
    this.drawOwnMarker(ctx, state, ui);
    this.drawFortresses(ctx, state);
    this.drawUnits(ctx, state, ui);
    this.drawEffects(ctx, state);
    this.drawFloaters(ctx, state);
    this.drawSelectedOrder(ctx, state, ui);
    this.drawGhost(ctx, state, ui);
    this.drawDragArrow(ctx, state, ui);
    ctx.restore();

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (this.vignette) {
      ctx.fillStyle = this.vignette;
      ctx.fillRect(0, 0, width, height);
    }
  }

  drawFrontline(ctx, state) {
    if (this._frontlineVersion !== state.version) {
      this._frontlinePoints = computeFrontline(state, 18);
      this._frontlineVersion = state.version;
    }
    const pts = this._frontlinePoints;
    if (pts.length < 2) return;
    ctx.save();
    ctx.strokeStyle = 'rgba(82,56,30,0.30)';
    ctx.lineWidth = 5;
    ctx.setLineDash([20, 18]);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length - 1; i++) {
      const midX = (pts[i].x + pts[i + 1].x) / 2;
      const midY = (pts[i].y + pts[i + 1].y) / 2;
      ctx.quadraticCurveTo(pts[i].x, pts[i].y, midX, midY);
    }
    ctx.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  drawBuildZone(ctx, state, ui) {
    if (!ui.buildMode || state.phase !== 'playing') return;
    const W = CONFIG.world.width;
    const H = CONFIG.world.height;
    const midY = H / 2;
    ctx.save();
    const grad = ctx.createLinearGradient(0, midY, 0, H);
    grad.addColorStop(0, 'rgba(78,125,75,0.12)');
    grad.addColorStop(1, 'rgba(78,125,75,0.05)');
    ctx.fillStyle = grad;
    ctx.fillRect(34, midY + 12, W - 68, H - midY - 46);
    ctx.strokeStyle = 'rgba(64,112,64,0.58)';
    ctx.lineWidth = 4;
    ctx.setLineDash([20, 14]);
    roundedRect(ctx, 36, midY + 14, W - 72, H - midY - 50, 26);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(54,96,55,0.82)';
    roundedRect(ctx, 48, midY + 28, 232, 48, 20);
    ctx.fill();
    ctx.fillStyle = '#f8eedb';
    ctx.font = '700 27px "Microsoft YaHei", "PingFang SC", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('下方绿色区域可建堡垒', 64, midY + 53);
    ctx.restore();
  }

  castleSprite(team) {
    if (team === TEAM.RED && this.customSkins.wall) return this.customSkins.wall;
    return this.defaultSprites.wall[team === TEAM.RED ? 'red' : 'blue'];
  }

  drawCastles(ctx, state) {
    for (const team of [TEAM.RED, TEAM.BLUE]) {
      const castle = state.castles[team];
      const sprite = this.castleSprite(team);
      const flash = state.castleFlash[team] || 0;
      const w = castle.width;
      const h = castle.height;
      const x = castle.x;
      const y = castle.y;
      const jiggle = flash > 0 && !this.reducedMotion ? Math.sin(flash * 120) * 3 : 0;

      ctx.save();
      ctx.translate(jiggle, 0);
      roundedRect(ctx, x - 10, y - 8, w + 20, h + 16, 24);
      ctx.fillStyle = 'rgba(247,237,216,0.50)';
      ctx.fill();
      ctx.strokeStyle = TEAM_COLORS[team];
      ctx.globalAlpha = 0.38;
      ctx.lineWidth = 5;
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.drawImage(sprite, x, y, w, h);

      // 减少动态效果：受击仍由血条/数值反馈，不再叠加随时间衰减的整墙红闪。
      if (flash > 0 && !this.reducedMotion) {
        const a = clamp(flash / 0.32, 0, 1);
        ctx.globalCompositeOperation = 'source-over';
        roundedRect(ctx, x - 2, y - 2, w + 4, h + 4, 16);
        ctx.fillStyle = team === TEAM.RED ? `rgba(214,58,42,${0.34 * a})` : `rgba(255,239,196,${0.30 * a})`;
        ctx.fill();
        ctx.strokeStyle = team === TEAM.RED ? `rgba(194,47,34,${0.88 * a})` : `rgba(255,222,148,${0.92 * a})`;
        ctx.lineWidth = 9;
        ctx.stroke();
      }
      ctx.restore();

      this.drawBar(ctx, x + w / 2, y - 38, w * 0.76, 18, castle.hp / castle.maxHp, TEAM_COLORS[team]);
    }
  }

  drawOwnMarker(ctx, state, ui) {
    const c = state.castles[TEAM.RED];
    const highlight = state.time < 3 && !this.reducedMotion ? 0.72 + 0.28 * Math.sin(state.time * 10) : 1;
    const x = c.x + c.width - 146;
    const y = c.y - 86;
    ctx.save();
    ctx.globalAlpha = highlight;
    roundedRect(ctx, x - 6, y, 152, 50, 24);
    ctx.fillStyle = 'rgba(248,238,219,0.96)';
    ctx.fill();
    ctx.strokeStyle = TEAM_COLORS[TEAM.RED];
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.fillStyle = TEAM_COLORS[TEAM.RED];
    ctx.beginPath();
    ctx.arc(x + 27, y + 25, 14, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#f8eedb';
    ctx.font = '700 22px "Microsoft YaHei", "PingFang SC", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('你', x + 27, y + 26);
    ctx.fillStyle = '#6b2a22';
    ctx.font = '700 26px "Microsoft YaHei", "PingFang SC", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('我方城墙', x + 48, y + 26);
    ctx.restore();
  }

  drawFortresses(ctx, state) {
    for (const f of state.fortresses) {
      const custom = f.team === TEAM.RED ? this.customSkins.fortress : null;
      const sprite = custom || this.defaultSprites.fortress[f.team === TEAM.RED ? 'red' : 'blue'];
      ctx.save();
      roundedRect(ctx, f.x - f.width / 2, f.y - f.height / 2, f.width, f.height, 18);
      ctx.fillStyle = TEAM_COLORS_SOFT[f.team];
      ctx.fill();
      ctx.strokeStyle = TEAM_COLORS[f.team];
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = 4;
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.drawImage(sprite, f.x - f.width / 2, f.y - f.height / 2, f.width, f.height);
      ctx.restore();
      this.drawBar(ctx, f.x, f.y - f.height / 2 - 24, f.width * 0.76, 13, f.hp / f.maxHp, TEAM_COLORS[f.team]);
    }
  }

  spriteForUnit(unit) {
    if (unit.team === TEAM.RED && this.customSkins.unit) return this.customSkins.unit;
    return this.defaultSprites.unit[unit.team === TEAM.RED ? 'red' : 'blue'];
  }

  drawUnits(ctx, state, ui) {
    const size = CONFIG.unit.displaySize;
    const selectedId = ui.selectedUnitId;
    const orderKey = `${state.version}:${state.units.length}`;
    if (this._orderKey !== orderKey) {
      this._orderedUnits = state.units.slice().sort((a, b) => (a.y - b.y) || (a.id - b.id));
      this._orderKey = orderKey;
    }
    // 先画其余单位，选中的单位留到最后（置顶），不再每帧复制并重排整个数组。
    for (const u of this._orderedUnits) {
      if (u.id !== selectedId) this.drawOneUnit(ctx, u, false, size);
    }
    if (selectedId !== null) {
      const selectedUnit = this._orderedUnits.find((u) => u.id === selectedId);
      if (selectedUnit) this.drawOneUnit(ctx, selectedUnit, true, size);
    }
  }

  drawOneUnit(ctx, u, selected, size) {
      const sprite = this.spriteForUnit(u);
      const ringR = size * 0.435;
      ctx.save();
      ctx.translate(u.x, u.y);

      ctx.fillStyle = 'rgba(43,33,24,0.13)';
      ctx.beginPath();
      ctx.ellipse(0, size * 0.37, size * 0.32, size * 0.11, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.beginPath();
      ctx.arc(0, 0, ringR, 0, Math.PI * 2);
      ctx.fillStyle = u.team === TEAM.RED ? 'rgba(163,48,40,0.20)' : 'rgba(47,95,140,0.19)';
      ctx.fill();
      ctx.strokeStyle = TEAM_COLORS[u.team];
      ctx.globalAlpha = selected ? 0.98 : 0.72;
      ctx.lineWidth = selected ? 7 : 4;
      ctx.stroke();
      ctx.globalAlpha = 1;

      // 我方红色底座小圆点，即使涂鸦颜色自由也能一眼区分敌我。
      if (u.team === TEAM.RED) {
        ctx.beginPath();
        ctx.arc(-ringR * 0.72, ringR * 0.62, 10, 0, Math.PI * 2);
        ctx.fillStyle = TEAM_COLORS[TEAM.RED];
        ctx.fill();
        ctx.lineWidth = 3;
        ctx.strokeStyle = PAPER_LIGHT;
        ctx.stroke();
      }

      if (selected) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(0, 0, ringR + 10, 0, Math.PI * 2);
        ctx.strokeStyle = '#8c6426';
        ctx.lineWidth = 5;
        ctx.setLineDash([12, 8]);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
        ctx.save();
        ctx.beginPath();
        ctx.arc(0, 0, CONFIG.unit.range, 0, Math.PI * 2);
        ctx.strokeStyle = TEAM_COLORS[u.team];
        ctx.globalAlpha = 0.22;
        ctx.lineWidth = 4;
        ctx.setLineDash([14, 14]);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      }

      ctx.save();
      if (u.hitFlash > 0 && !this.reducedMotion) ctx.filter = 'brightness(1.85) saturate(0.55)';
      ctx.drawImage(sprite, -size / 2, -size / 2, size, size);
      ctx.restore();

      // 竖屏下每个单位常驻血条：宽度与单位同宽，世界高度 12 → 360 宽手机约 4.25px、390 宽约 4.6px。
      this.drawBar(ctx, 0, -size * 0.5 - 23, size, 12, u.hp / u.maxHp, TEAM_COLORS[u.team]);
      if (u.level > 0) {
        const bx = size * 0.33;
        const by = -size * 0.34;
        ctx.beginPath();
        ctx.arc(bx, by, 16, 0, Math.PI * 2);
        ctx.fillStyle = TEAM_COLORS[u.team];
        ctx.fill();
        ctx.strokeStyle = 'rgba(43,33,24,0.82)';
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.fillStyle = '#f7edd8';
        ctx.font = '700 23px "Microsoft YaHei", serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(u.level), bx, by + 1);
      }
      ctx.restore();
  }

  drawBar(ctx, cx, top, w, h, ratio, color) {
    const x = cx - w / 2;
    const r = clamp(ratio, 0, 1);
    ctx.save();
    roundedRect(ctx, x - 3, top - 3, w + 6, h + 6, 6);
    ctx.fillStyle = 'rgba(43,33,24,0.74)';
    ctx.fill();
    if (r > 0) {
      roundedRect(ctx, x, top, Math.max(2, w * r), h, 4);
      ctx.fillStyle = color;
      ctx.fill();
    }
    ctx.strokeStyle = 'rgba(247,237,216,0.54)';
    ctx.lineWidth = 1.5;
    roundedRect(ctx, x, top, w, h, 4);
    ctx.stroke();
    ctx.restore();
  }

  drawEffects(ctx, state) {
    if (!state.effects.length) return;
    const zoom = this.camera.zoom;
    const radius = Math.max(2.6, 4.4 / zoom);
    ctx.save();
    for (const e of state.effects) {
      const t = clamp(1 - e.life / e.maxLife, 0, 1);
      const x = e.x1 + (e.x2 - e.x1) * t;
      const y = e.y1 + (e.y2 - e.y1) * t;
      const fade = clamp(1 - t * 0.2, 0.65, 1);
      ctx.globalAlpha = fade;
      ctx.fillStyle = 'rgba(43,33,24,0.28)';
      ctx.beginPath();
      ctx.arc(x + radius * 0.28, y + radius * 0.36, radius * 1.18, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = TEAM_COLORS[e.team];
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(248,238,219,0.74)';
      ctx.lineWidth = Math.max(1, 1.5 / zoom);
      ctx.stroke();
    }
    ctx.restore();
  }

  drawFloaters(ctx, state) {
    if (!state.floaters || !state.floaters.length) return;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    for (const f of state.floaters) {
      const t = clamp(1 - f.life / f.maxLife, 0, 1);
      const y = f.y - t * 56;
      const alpha = clamp(1.25 - t * 1.25, 0, 1);
      const scale = t < 0.16 ? 0.82 + (t / 0.16) * 0.28 : 1.1 - Math.min(0.1, (t - 0.16) * 0.3);
      ctx.save();
      ctx.translate(f.x, y);
      ctx.scale(scale, scale);
      ctx.globalAlpha = alpha;
      ctx.font = '800 36px "Microsoft YaHei", "PingFang SC", sans-serif';
      ctx.strokeStyle = 'rgba(248,238,219,0.96)';
      ctx.lineWidth = 8;
      ctx.strokeText(f.text, 0, 0);
      ctx.fillStyle = f.team === TEAM.RED ? '#9b3a22' : '#2f5f8c';
      ctx.fillText(f.text, 0, 0);
      ctx.restore();
    }
    ctx.restore();
  }

  drawSelectedOrder(ctx, state, ui) {
    if (!ui.selectedUnitId) return;
    const u = state.units.find((unit) => unit.id === ui.selectedUnitId);
    if (!u || !u.order) return;
    if (ui.drag && ui.drag.unitId === u.id) return;
    const color = TEAM_COLORS[u.team];
    ctx.save();
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.7;
    ctx.lineWidth = 3 / this.camera.zoom;
    ctx.setLineDash([10 / this.camera.zoom, 8 / this.camera.zoom]);
    ctx.beginPath();
    ctx.moveTo(u.x, u.y);
    ctx.lineTo(u.order.x, u.order.y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.arc(u.order.x, u.order.y, 8 / this.camera.zoom, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  drawGhost(ctx, state, ui) {
    if (!ui.buildGhost) return;
    const { x, y, ok } = ui.buildGhost;
    const w = CONFIG.fortress.width;
    const h = CONFIG.fortress.height;
    const sprite = this.customSkins.fortress || this.defaultSprites.fortress.red;
    ctx.save();
    ctx.globalAlpha = 0.56;
    ctx.drawImage(sprite, x - w / 2, y - h / 2, w, h);
    ctx.globalAlpha = 1;
    roundedRect(ctx, x - w / 2, y - h / 2, w, h, 18);
    ctx.fillStyle = ok ? 'rgba(87,128,72,0.17)' : 'rgba(163,48,40,0.21)';
    ctx.fill();
    ctx.strokeStyle = ok ? '#4f7b42' : '#a33028';
    ctx.lineWidth = 6;
    ctx.setLineDash([16, 10]);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = ok ? '#4f7b42' : '#a33028';
    ctx.beginPath();
    ctx.arc(x, y, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  drawDragArrow(ctx, state, ui) {
    if (!ui.drag) return;
    const u = state.units.find((unit) => unit.id === ui.drag.unitId);
    if (!u) return;
    const cooldown = Math.max(0, ui.drag.cooldown || 0);
    const cooling = cooldown > 0.01;
    // 冷却中：灰色虚线箭头 + 剩余秒数；就绪：队色实线箭头，明确区分“松手会不会生效”。
    const color = cooling ? '#766c60' : TEAM_COLORS[u.team];
    const x1 = u.x;
    const y1 = u.y;
    const x2 = ui.drag.x;
    const y2 = ui.drag.y;
    const angle = Math.atan2(y2 - y1, x2 - x1);
    const head = 22 / this.camera.zoom;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 4 / this.camera.zoom;
    ctx.setLineDash([14 / this.camera.zoom, 10 / this.camera.zoom]);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.setLineDash([]);
    const hx1 = x2 - Math.cos(angle - 0.5) * head;
    const hy1 = y2 - Math.sin(angle - 0.5) * head;
    const hx2 = x2 - Math.cos(angle + 0.5) * head;
    const hy2 = y2 - Math.sin(angle + 0.5) * head;
    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(hx1, hy1);
    ctx.lineTo(hx2, hy2);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x2, y2, 13 / this.camera.zoom, 0, Math.PI * 2);
    ctx.globalAlpha = 0.58;
    ctx.fill();
    if (cooling) {
      const label = `冷却 ${cooldown.toFixed(1)}s`;
      const fs = 21 / this.camera.zoom;
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
      ctx.font = `700 ${fs}px "Microsoft YaHei", "PingFang SC", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const tw = ctx.measureText ? ctx.measureText(label).width : fs * label.length * 0.6;
      const lx = x2;
      const ly = y2 - 34 / this.camera.zoom;
      roundedRect(ctx, lx - tw / 2 - 12 / this.camera.zoom, ly - fs * 0.75, tw + 24 / this.camera.zoom, fs * 1.5, 12 / this.camera.zoom);
      ctx.fillStyle = 'rgba(248,238,219,0.94)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(118,108,96,0.7)';
      ctx.lineWidth = 2 / this.camera.zoom;
      ctx.stroke();
      ctx.fillStyle = '#5f584f';
      ctx.fillText(label, lx, ly + 1 / this.camera.zoom);
    }
    ctx.restore();
  }
}
