import { CONFIG, TEAM, castleRect, getDifficulty, nextUpgradeInfo, DIFFICULTIES } from './config.js';

const GOLDEN = 0.6180339887498949;

export function castleOf(state, team) {
  return state.castles[team];
}

export function unitCount(state, team) {
  let n = 0;
  for (const u of state.units) if (u.team === team) n++;
  return n;
}

export function maxFortressesFor(state, team) {
  if (team === TEAM.RED) return CONFIG.fortress.maxPlayer;
  return getDifficulty(state.difficulty).aiFortressMax;
}

export function pushReport(state, text, tone = 'info') {
  if (!state.reports) state.reports = [];
  state.reports.push({ id: state.nextReportId++, text, tone, time: state.time });
  if (state.reports.length > 16) state.reports.shift();
}

function emitSound(state, name) {
  if (!state.sounds) state.sounds = [];
  if (state.sounds.length < 160) state.sounds.push(name);
}

function createCastle(team) {
  const r = castleRect(team);
  return {
    team,
    x: r.x,
    y: r.y,
    width: r.w,
    height: r.h,
    hp: CONFIG.castle.baseHp,
    maxHp: CONFIG.castle.baseHp,
  };
}

export function createGame(difficulty = 'easy') {
  const diff = DIFFICULTIES[difficulty] || DIFFICULTIES.easy;
  const state = {
    difficulty: diff.key,
    time: 0,
    // 每次模拟步进递增；渲染层据此缓存“有序单位 / 战线点”，暂停时不重算。
    version: 0,
    phase: 'playing',
    winner: null,
    endReason: null,
    resources: [CONFIG.startingResources, diff.aiStartResources],
    castles: [createCastle(TEAM.RED), createCastle(TEAM.BLUE)],
    units: [],
    fortresses: [],
    effects: [],
    floaters: [],
    reports: [],
    sounds: [],
    lastFireSoundAt: -Infinity,
    alerts: { half: false, quarter: false, queue: [] },
    nextId: 1,
    nextReportId: 1,
    spawnTimer: [CONFIG.spawnInterval, diff.aiInterval],
    spawnCounter: [0, 0],
    stats: {
      kills: [0, 0],
      created: [0, 0],
      bought: [0, 0],
      fortsBuilt: [0, 0],
      castleDamage: [0, 0],
      wallUpgrades: [0, 0],
      repairs: [0, 0],
      fortifies: [0, 0],
    },
    castleFlash: [0, 0],
    castleHitCount: [0, 0],
    aiTimer: 0.5,
    aiFlankTimer: diff.aiFlankStart,
    aiGoal: null,
    aiFocusReported: false,
    aiRetreatCooldown: 0,
  };
  spawnUnit(state, TEAM.RED, 'initial');
  spawnUnit(state, TEAM.BLUE, 'initial');
  return state;
}

export function spawnUnit(state, team, source = 'auto') {
  if (unitCount(state, team) >= CONFIG.unitCap) return null;
  const castle = state.castles[team];
  const index = state.spawnCounter[team]++;
  const frac = ((index * GOLDEN) % 1 + 1) % 1;
  const left = castle.x - CONFIG.spawnBandPadding;
  const width = castle.width + CONFIG.spawnBandPadding * 2;
  const x = Math.max(56, Math.min(CONFIG.world.width - 56, left + frac * width));
  const front = team === TEAM.RED ? castle.y : castle.y + castle.height;
  const offset = (index % 4) * 14;
  const y = team === TEAM.RED ? front - 28 - offset : front + 28 + offset;
  const unit = {
    id: state.nextId++,
    team,
    source,
    x,
    y,
    hp: CONFIG.unit.baseHp,
    maxHp: CONFIG.unit.baseHp,
    atk: CONFIG.unit.baseAtk,
    level: 0,
    attackTimer: 0,
    orderCooldown: 0,
    order: null,
    hitFlash: 0,
    targetKind: null,
    targetId: null,
  };
  state.units.push(unit);
  state.stats.created[team] += 1;
  return unit;
}

export function purchaseUnit(state, team) {
  if (state.phase !== 'playing') return false;
  if (state.resources[team] < CONFIG.purchaseCost) return false;
  if (unitCount(state, team) >= CONFIG.unitCap) return false;
  state.resources[team] -= CONFIG.purchaseCost;
  const unit = spawnUnit(state, team, 'bought');
  if (!unit) {
    state.resources[team] += CONFIG.purchaseCost;
    return false;
  }
  state.stats.bought[team] += 1;
  return true;
}

export function upgradeUnit(state, unitId, team = null) {
  if (state.phase !== 'playing') return false;
  const unit = state.units.find((u) => u.id === unitId);
  if (!unit) return false;
  if (team !== null && unit.team !== team) return false;
  const info = nextUpgradeInfo(unit.level);
  if (!info) return false;
  if (state.resources[unit.team] < info.cost) return false;
  state.resources[unit.team] -= info.cost;
  unit.level++;
  unit.maxHp += info.hpAdd;
  unit.hp += info.hpAdd;
  unit.atk += info.atkAdd;
  return true;
}

// 修墙：只回复已损失的血量，不改变上限。满血或城墙已倒时不可用。
export function wallRepairQuote(state, team) {
  const castle = state.castles[team];
  if (castle.hp <= 0 || castle.hp >= castle.maxHp) return null;
  const amount = Math.min(CONFIG.castle.healAmount, castle.maxHp - castle.hp);
  return { amount, cost: Math.round(amount * CONFIG.castle.healCost / CONFIG.castle.healAmount), kind: 'heal' };
}

// 加固：直接提高城墙血量上限并同步增加当前血量，不要求先回满。城墙已倒或达到上限时不可用。
export function wallFortifyQuote(state, team) {
  const castle = state.castles[team];
  if (castle.hp <= 0 || castle.maxHp >= CONFIG.castle.maxHp) return null;
  const amount = Math.min(CONFIG.castle.fortifyAmount, CONFIG.castle.maxHp - castle.maxHp);
  return { amount, cost: Math.round(amount * CONFIG.castle.fortifyCost / CONFIG.castle.fortifyAmount), kind: 'fortify' };
}

export function repairWall(state, team) {
  if (state.phase !== 'playing') return false;
  const quote = wallRepairQuote(state, team);
  if (!quote) return false;
  if (state.resources[team] < quote.cost) return false;
  const castle = state.castles[team];
  state.resources[team] -= quote.cost;
  castle.hp = Math.min(castle.maxHp, castle.hp + quote.amount);
  state.stats.repairs[team] += 1;
  state.stats.wallUpgrades[team] += 1;
  return true;
}

export function fortifyWall(state, team) {
  if (state.phase !== 'playing') return false;
  const quote = wallFortifyQuote(state, team);
  if (!quote) return false;
  if (state.resources[team] < quote.cost) return false;
  const castle = state.castles[team];
  state.resources[team] -= quote.cost;
  castle.maxHp += quote.amount;
  castle.hp += quote.amount;
  state.stats.fortifies[team] += 1;
  state.stats.wallUpgrades[team] += 1;
  return true;
}

// 兼容旧调用：有损伤先修墙，满血后才允许加固。新代码应直接调用上面两个明确动作。
export function wallUpgradeQuote(state, team) {
  return wallRepairQuote(state, team) || wallFortifyQuote(state, team);
}

export function upgradeWall(state, team) {
  return wallRepairQuote(state, team) ? repairWall(state, team) : fortifyWall(state, team);
}

function rectOfCastle(castle) {
  return { x: castle.x, y: castle.y, w: castle.width, h: castle.height };
}

function rectOfFortress(f) {
  return { x: f.x - f.width / 2, y: f.y - f.height / 2, w: f.width, h: f.height };
}

export function nearestPointOnRect(px, py, rect) {
  const nx = Math.max(rect.x, Math.min(px, rect.x + rect.w));
  const ny = Math.max(rect.y, Math.min(py, rect.y + rect.h));
  return { x: nx, y: ny };
}

export function distanceToRect(px, py, rect) {
  const p = nearestPointOnRect(px, py, rect);
  return Math.hypot(px - p.x, py - p.y);
}

function overlapRects(a, b, pad = 0) {
  return !(
    a.x + a.w + pad <= b.x ||
    b.x + b.w + pad <= a.x ||
    a.y + a.h + pad <= b.y ||
    b.y + b.h + pad <= a.y
  );
}

export function canPlaceFortress(state, team, x, y) {
  if (state.phase !== 'playing') return { ok: false, reason: '对局已结束' };
  if (!Number.isFinite(x) || !Number.isFinite(y)) return { ok: false, reason: '位置无效' };
  const fortresses = state.fortresses.filter((f) => f.team === team);
  if (fortresses.length >= maxFortressesFor(state, team)) return { ok: false, reason: '堡垒数量已满' };
  const halfW = CONFIG.fortress.width / 2;
  const halfH = CONFIG.fortress.height / 2;
  const rect = { x: x - halfW, y: y - halfH, w: CONFIG.fortress.width, h: CONFIG.fortress.height };
  const margin = CONFIG.fortress.edgeMargin;
  if (rect.x < margin || rect.y < margin ||
      rect.x + rect.w > CONFIG.world.width - margin ||
      rect.y + rect.h > CONFIG.world.height - margin) {
    return { ok: false, reason: '超出战场范围' };
  }
  const midY = CONFIG.world.height / 2;
  if (team === TEAM.RED && rect.y < midY + 12) {
    return { ok: false, reason: '只能建在己方半场（下方）' };
  }
  if (team === TEAM.BLUE && rect.y + rect.h > midY - 12) {
    return { ok: false, reason: '只能建在己方半场（上方）' };
  }
  if (overlapRects(rect, rectOfCastle(state.castles[team]), 46)) {
    return { ok: false, reason: '离城墙太近' };
  }
  for (const f of state.fortresses) {
    if (overlapRects(rect, rectOfFortress(f), 26)) {
      return { ok: false, reason: '与其他堡垒重叠' };
    }
  }
  return { ok: true };
}

export function placeFortress(state, team, x, y) {
  if (state.phase !== 'playing') return { ok: false, reason: '对局已结束' };
  if (state.resources[team] < CONFIG.fortress.cost) return { ok: false, reason: '资源不足，建造堡垒需要 20' };
  const check = canPlaceFortress(state, team, x, y);
  if (!check.ok) return check;
  state.resources[team] -= CONFIG.fortress.cost;
  const f = {
    id: state.nextId++,
    team,
    x,
    y,
    width: CONFIG.fortress.width,
    height: CONFIG.fortress.height,
    hp: CONFIG.fortress.hp,
    maxHp: CONFIG.fortress.hp,
  };
  state.fortresses.push(f);
  state.stats.fortsBuilt[team] += 1;
  if (team === TEAM.BLUE) {
    const lane = x < CONFIG.world.width * 0.36 ? '左翼' : (x > CONFIG.world.width * 0.64 ? '右翼' : '中央');
    pushReport(state, `蓝方在${lane}建起了堡垒`, 'fort');
  }
  return { ok: true, fortress: f };
}

export function issueOrder(state, unitId, x, y, team = null, mode = null) {
  if (state.phase !== 'playing') return false;
  const unit = state.units.find((u) => u.id === unitId);
  if (!unit) return false;
  if (team !== null && unit.team !== team) return false;
  if (unit.orderCooldown > 0) return false;
  const margin = 24;
  unit.order = {
    x: Math.max(margin, Math.min(CONFIG.world.width - margin, x)),
    y: Math.max(margin, Math.min(CONFIG.world.height - margin, y)),
    mode: mode === 'retreat' ? 'retreat' : null,
  };
  unit.orderCooldown = CONFIG.unit.orderCooldown;
  return true;
}

export function killRewardFor(victim) {
  return victim.level >= 1 ? CONFIG.killReward.upgraded : CONFIG.killReward.normal;
}

function nearestRedFortress(state, unit) {
  let best = null;
  let bestDist = Infinity;
  for (const f of state.fortresses) {
    if (f.team !== TEAM.RED || f.hp <= 0) continue;
    const d = Math.hypot(unit.x - f.x, unit.y - f.y);
    if (d < bestDist) {
      bestDist = d;
      best = f;
    }
  }
  return best;
}

// 空间哈希：按射程分桶，目标查找与同队分离只扫描 3×3 邻域。
// 位置在每帧开始（目标选择）和移动后（同队分离）各重建一次，避免读到旧位置。
const GRID_CELL = CONFIG.unit.range;

function cellKey(cx, cy) {
  return (cx + 1024) * 4096 + (cy + 1024);
}

export function buildSpatialGrid(units) {
  const grid = new Map();
  for (const u of units) {
    const key = cellKey(Math.floor(u.x / GRID_CELL), Math.floor(u.y / GRID_CELL));
    let bucket = grid.get(key);
    if (!bucket) {
      bucket = [];
      grid.set(key, bucket);
    }
    bucket.push(u);
  }
  return grid;
}

export function findTarget(state, unit, grid = null) {
  const enemyTeam = 1 - unit.team;

  // 战术撤退中不主动交战，到达己方堡垒后指令清除、恢复自动目标。
  if (unit.order && unit.order.mode === 'retreat') return null;

  // 困难 AI：射程内优先集火我方堡垒。
  if (unit.team === TEAM.BLUE && getDifficulty(state.difficulty).aiFocusFortress) {
    let bestFort = null;
    let bestFortDist = Infinity;
    for (const f of state.fortresses) {
      if (f.team !== TEAM.RED || f.hp <= 0) continue;
      const d = distanceToRect(unit.x, unit.y, rectOfFortress(f));
      if (d <= CONFIG.unit.range + 22 && d < bestFortDist) {
        bestFortDist = d;
        bestFort = f;
      }
    }
    if (bestFort) return { kind: 'fortress', ref: bestFort };
  }

  let best = null;
  let bestDistSq = Infinity;
  let bestId = Infinity;
  const rangeSq = CONFIG.unit.range * CONFIG.unit.range;
  // 先用平方距离过滤（避免对射程外候选开平方），等距时取更小 id 保持确定性。
  const ux = unit.x;
  const uy = unit.y;
  if (grid) {
    const cx = Math.floor(ux / GRID_CELL);
    const cy = Math.floor(uy / GRID_CELL);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const bucket = grid.get(cellKey(cx + dx, cy + dy));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const other = bucket[i];
          if (other.team !== enemyTeam || other.hp <= 0) continue;
          const ex = ux - other.x;
          const ey = uy - other.y;
          const dSq = ex * ex + ey * ey;
          if (dSq > rangeSq) continue;
          if (dSq < bestDistSq - 1e-9 || (Math.abs(dSq - bestDistSq) <= 1e-9 && other.id < bestId)) {
            bestDistSq = dSq;
            bestId = other.id;
            best = { kind: 'unit', ref: other };
          }
        }
      }
    }
  } else {
    for (const other of state.units) {
      if (other.team !== enemyTeam || other.hp <= 0) continue;
      const ex = ux - other.x;
      const ey = uy - other.y;
      const dSq = ex * ex + ey * ey;
      if (dSq > rangeSq) continue;
      if (dSq < bestDistSq - 1e-9 || (Math.abs(dSq - bestDistSq) <= 1e-9 && other.id < bestId)) {
        bestDistSq = dSq;
        bestId = other.id;
        best = { kind: 'unit', ref: other };
      }
    }
  }
  let bestDist = best ? Math.sqrt(bestDistSq) : Infinity;
  for (const f of state.fortresses) {
    if (f.team !== enemyTeam || f.hp <= 0) continue;
    const d = distanceToRect(unit.x, unit.y, rectOfFortress(f));
    if (d <= CONFIG.unit.range && d < bestDist) {
      bestDist = d;
      best = { kind: 'fortress', ref: f };
    }
  }
  const castle = state.castles[enemyTeam];
  const dCastle = distanceToRect(unit.x, unit.y, rectOfCastle(castle));
  if (dCastle <= CONFIG.unit.range && dCastle < bestDist) {
    best = { kind: 'castle', ref: castle };
  }
  return best;
}

function targetPoint(kind, ref, unit) {
  if (kind === 'unit') return { x: ref.x, y: ref.y };
  if (kind === 'fortress') return { x: ref.x, y: ref.y };
  return nearestPointOnRect(unit.x, unit.y, rectOfCastle(ref));
}

function automaticGoal(state, unit) {
  const diff = getDifficulty(state.difficulty);
  if (unit.team === TEAM.BLUE && diff.aiFocusFortress) {
    const fort = nearestRedFortress(state, unit);
    if (fort) return { x: fort.x, y: fort.y };
  }
  const enemyCastle = state.castles[1 - unit.team];
  return nearestPointOnRect(unit.x, unit.y, rectOfCastle(enemyCastle));
}

function clampPosition(unit) {
  const m = CONFIG.unit.radius + 3;
  unit.x = Math.max(m, Math.min(CONFIG.world.width - m, unit.x));
  unit.y = Math.max(m, Math.min(CONFIG.world.height - m, unit.y));
}

function separateSameTeam(state) {
  const units = state.units;
  const minDist = CONFIG.unit.radius * 2;
  const minDistSq = minDist * minDist;
  const grid = buildSpatialGrid(units);
  for (const a of units) {
    const cx = Math.floor(a.x / GRID_CELL);
    const cy = Math.floor(a.y / GRID_CELL);
    for (let dxCell = -1; dxCell <= 1; dxCell++) {
      for (let dyCell = -1; dyCell <= 1; dyCell++) {
        const bucket = grid.get(cellKey(cx + dxCell, cy + dyCell));
        if (!bucket) continue;
        for (const b of bucket) {
          // 每对同队单位只处理一次；空间网格保证最小间距远小于桶宽，邻域不会漏检。
          if (b.id <= a.id || a.team !== b.team) continue;
      let dx = b.x - a.x;
      let dy = b.y - a.y;
      const distSq = dx * dx + dy * dy;
      // 先用平方距离快速排除大多数不相交对，再对真正重叠的少数对开平方。
      if (distSq >= minDistSq) continue;
      let d;
      if (distSq < 1e-6) {
        dx = ((a.id + b.id) % 2 === 0 ? 1 : -1) * 0.5;
        dy = 0.5;
        d = Math.hypot(dx, dy);
      } else {
        d = Math.sqrt(distSq);
      }
      const push = (minDist - d) * 0.5;
      dx /= d;
      dy /= d;
      a.x -= dx * push;
      a.y -= dy * push;
      b.x += dx * push;
      b.y += dy * push;
        }
      }
    }
  }
  for (const u of units) clampPosition(u);
}

function decideTimeWinner(state) {
  const a = state.castles[TEAM.RED];
  const b = state.castles[TEAM.BLUE];
  const ra = a.maxHp > 0 ? a.hp / a.maxHp : 0;
  const rb = b.maxHp > 0 ? b.hp / b.maxHp : 0;
  if (Math.abs(ra - rb) > 1e-9) return ra > rb ? TEAM.RED : TEAM.BLUE;
  // 城墙剩余比例相同：先比击杀，再比对象城墙造成的实际伤害，避免“双方满血平局”显得敷衍。
  const killsRed = state.stats.kills[TEAM.RED];
  const killsBlue = state.stats.kills[TEAM.BLUE];
  if (killsRed !== killsBlue) return killsRed > killsBlue ? TEAM.RED : TEAM.BLUE;
  const dmgRed = state.stats.castleDamage[TEAM.RED];
  const dmgBlue = state.stats.castleDamage[TEAM.BLUE];
  if (Math.abs(dmgRed - dmgBlue) > 1e-9) return dmgRed > dmgBlue ? TEAM.RED : TEAM.BLUE;
  return null;
}

function updateWallAlerts(state) {
  const red = state.castles[TEAM.RED];
  const ratio = red.hp / red.maxHp;
  if (ratio <= 0.5 && !state.alerts.half) {
    state.alerts.half = true;
    state.alerts.queue.push({
      id: state.nextReportId++,
      threshold: 'half',
      level: 'warn',
      text: '城墙告急！考虑修墙或建堡垒',
    });
  }
  if (ratio <= 0.25 && !state.alerts.quarter) {
    state.alerts.quarter = true;
    state.alerts.queue.push({
      id: state.nextReportId++,
      threshold: 'quarter',
      level: 'danger',
      text: '城墙危急！只剩不到四分之一了',
    });
  }
}

export function stepGame(state, dt) {
  if (state.phase !== 'playing' || dt <= 0) return state;
  state.time += dt;
  state.version++;
  const diff = getDifficulty(state.difficulty);

  for (const team of [TEAM.RED, TEAM.BLUE]) {
    const interval = team === TEAM.RED ? CONFIG.spawnInterval : diff.aiInterval;
    state.spawnTimer[team] -= dt;
    let guard = 0;
    while (state.spawnTimer[team] <= 0 && guard < 8) {
      guard++;
      if (unitCount(state, team) < CONFIG.unitCap) spawnUnit(state, team, 'auto');
      state.spawnTimer[team] += interval;
    }
  }

  state.castleFlash[TEAM.RED] = Math.max(0, state.castleFlash[TEAM.RED] - dt);
  state.castleFlash[TEAM.BLUE] = Math.max(0, state.castleFlash[TEAM.BLUE] - dt);

  // 目标选择使用本帧开始时的位置快照；移动后的位置在分离前重新建网格。
  const targetGrid = buildSpatialGrid(state.units);
  const unitById = new Map();
  for (const u of state.units) unitById.set(u.id, u);
  const attacks = [];
  for (const unit of state.units) {
    unit.attackTimer = Math.max(0, unit.attackTimer - dt);
    unit.orderCooldown = Math.max(0, unit.orderCooldown - dt);
    unit.hitFlash = Math.max(0, unit.hitFlash - dt);
    const target = findTarget(state, unit, targetGrid);
    unit.targetKind = target ? target.kind : null;
    unit.targetId = target ? target.ref.id : null;

    if (target) {
      if (unit.attackTimer <= 0) {
        const p = targetPoint(target.kind, target.ref, unit);
        attacks.push({
          attacker: unit,
          attackerTeam: unit.team,
          kind: target.kind,
          targetRef: target.ref,
          targetId: target.ref.id,
          damage: unit.atk,
          x1: unit.x,
          y1: unit.y - 9,
          x2: p.x,
          y2: p.y - 9,
        });
        unit.attackTimer = CONFIG.unit.attackInterval;
      }
      continue;
    }

    unit.attackTimer = 0;
    if (unit.order) {
      const dx = unit.order.x - unit.x;
      const dy = unit.order.y - unit.y;
      const d = Math.hypot(dx, dy);
      if (d <= 4) {
        unit.order = null;
      } else {
        const step = Math.min(CONFIG.unit.speed * dt, d);
        unit.x += (dx / d) * step;
        unit.y += (dy / d) * step;
      }
    } else {
      const goal = automaticGoal(state, unit);
      const dx = goal.x - unit.x;
      const dy = goal.y - unit.y;
      const d = Math.hypot(dx, dy);
      if (d > 1) {
        const step = Math.min(CONFIG.unit.speed * dt, d);
        unit.x += (dx / d) * step;
        unit.y += (dy / d) * step;
      }
    }
  }

  separateSameTeam(state);

  // 开火音效在模拟层合并：最多每 50ms 记录一次，避免满编交火时每帧压入几十个事件。
  if (attacks.length > 0 && state.time - state.lastFireSoundAt >= 0.05) {
    state.lastFireSoundAt = state.time;
    emitSound(state, 'fire');
  }

  const deadUnitIds = new Set();
  const deadFortressIds = new Set();

  for (const attack of attacks) {
    const attacker = attack.attacker;
    state.effects.push({
      x1: attack.x1,
      y1: attack.y1,
      x2: attack.x2,
      y2: attack.y2,
      team: attack.attackerTeam,
      life: CONFIG.unit.bulletLife,
      maxLife: CONFIG.unit.bulletLife,
    });
    if (attack.kind === 'unit') {
      const target = attack.targetRef;
      if (target.hp > 0) {
        target.hp -= attack.damage;
        target.hitFlash = 0.12;
        if (target.hp <= 0) deadUnitIds.add(target.id);
      }
    } else if (attack.kind === 'fortress') {
      const target = attack.targetRef;
      if (target.hp > 0) {
        target.hp -= attack.damage;
        if (target.hp <= 0) deadFortressIds.add(target.id);
      }
    } else {
      const castle = attack.targetRef;
      if (castle.hp > 0) {
        const before = castle.hp;
        castle.hp = Math.max(0, castle.hp - attack.damage);
        state.stats.castleDamage[attacker.team] += before - castle.hp;
        state.castleFlash[castle.team] = 0.32;
        state.castleHitCount[castle.team] += 1;
        emitSound(state, 'wallHit');
      }
    }
  }

  if (deadUnitIds.size) {
    for (const id of deadUnitIds) {
      const victim = unitById.get(id);
      if (!victim) continue;
      const killerTeam = 1 - victim.team;
      const reward = killRewardFor(victim);
      state.resources[killerTeam] += reward;
      state.stats.kills[killerTeam] += 1;
      emitSound(state, 'kill');
      state.floaters.push({
        x: victim.x,
        y: victim.y - 16,
        text: `+${reward}`,
        team: killerTeam,
        life: 1.05,
        maxLife: 1.05,
      });
    }
    state.units = state.units.filter((u) => !deadUnitIds.has(u.id));
  }
  if (deadFortressIds.size) {
    state.fortresses = state.fortresses.filter((f) => !deadFortressIds.has(f.id));
  }

  for (const e of state.effects) e.life -= dt;
  state.effects = state.effects.filter((e) => e.life > 0);
  if (state.effects.length > 240) state.effects.splice(0, state.effects.length - 240);
  for (const f of state.floaters) f.life -= dt;
  state.floaters = state.floaters.filter((f) => f.life > 0);
  if (state.floaters.length > 80) state.floaters.splice(0, state.floaters.length - 80);

  updateWallAlerts(state);

  if (state.castles[TEAM.RED].hp <= 0 || state.castles[TEAM.BLUE].hp <= 0) {
    const redDead = state.castles[TEAM.RED].hp <= 0;
    const blueDead = state.castles[TEAM.BLUE].hp <= 0;
    state.phase = 'ended';
    state.endReason = 'castle';
    state.winner = redDead && blueDead ? null : (redDead ? TEAM.BLUE : TEAM.RED);
    return state;
  }

  if (state.time >= CONFIG.match.timeLimit) {
    state.phase = 'ended';
    state.endReason = 'time';
    state.winner = decideTimeWinner(state);
  }
  return state;
}

// 竖屏上下对攻：按 x 方向分带，返回从（上方蓝军前锋 + 下方红军前锋）/2 形成的动态战线。
export function computeFrontline(state, bands = 14) {
  const points = [];
  if (!bands || bands <= 0) return points;
  const W = CONFIG.world.width;
  const bandW = W / bands;
  const redCastle = state.castles[TEAM.RED];
  const blueCastle = state.castles[TEAM.BLUE];
  // 单次遍历所有单位，按 x 落桶求红方最前（最小 y）与蓝方最前（最大 y），复杂度 O(n + bands)。
  const redMin = new Float64Array(bands).fill(Infinity);
  const blueMax = new Float64Array(bands).fill(-Infinity);
  for (const u of state.units) {
    let i = Math.floor(u.x / bandW);
    if (i < 0) i = 0;
    else if (i >= bands) i = bands - 1;
    if (u.team === TEAM.RED) {
      if (u.y < redMin[i]) redMin[i] = u.y;
    } else if (u.y > blueMax[i]) {
      blueMax[i] = u.y;
    }
  }
  for (let i = 0; i < bands; i++) {
    const redY = Number.isFinite(redMin[i]) ? redMin[i] : redCastle.y;
    const blueY = Number.isFinite(blueMax[i]) ? blueMax[i] : blueCastle.y + blueCastle.height;
    points.push({ x: i * bandW + bandW / 2, y: (redY + blueY) / 2 });
  }
  return points;
}

export function teamOfUnit(state, unitId) {
  const u = state.units.find((x) => x.id === unitId);
  return u ? u.team : null;
}
