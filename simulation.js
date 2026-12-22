import { CONFIG, TEAM, castleRect, nextUpgradeInfo } from './config.js';

const GOLDEN = 0.6180339887498949;

export function castleOf(state, team) {
  return state.castles[team];
}

export function unitCount(state, team) {
  let n = 0;
  for (const u of state.units) if (u.team === team) n++;
  return n;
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

export function createGame() {
  const state = {
    time: 0,
    phase: 'playing',
    winner: null,
    endReason: null,
    resources: [CONFIG.startingResources, CONFIG.startingResources],
    castles: [createCastle(TEAM.RED), createCastle(TEAM.BLUE)],
    units: [],
    fortresses: [],
    effects: [],
    nextId: 1,
    spawnTimer: [CONFIG.spawnInterval, CONFIG.spawnInterval],
    spawnCounter: [0, 0],
    stats: { kills: [0, 0] },
    aiTimer: 0.5,
    aiFlankTimer: CONFIG.ai.flankStartTime,
    aiGoal: null,
  };
  spawnUnit(state, TEAM.RED);
  spawnUnit(state, TEAM.BLUE);
  return state;
}

export function spawnUnit(state, team) {
  if (unitCount(state, team) >= CONFIG.unitCap) return null;
  const castle = state.castles[team];
  const index = state.spawnCounter[team]++;
  const frac = ((index * GOLDEN) % 1 + 1) % 1;
  const bandTop = castle.y - CONFIG.spawnBandPadding;
  const bandHeight = castle.height + CONFIG.spawnBandPadding * 2;
  const y = Math.max(50, Math.min(CONFIG.world.height - 50, bandTop + frac * bandHeight));
  const front = team === TEAM.RED ? castle.x + castle.width : castle.x;
  const xOffset = (index % 4) * 14;
  const x = team === TEAM.RED ? front + 26 + xOffset : front - 26 - xOffset;
  const unit = {
    id: state.nextId++,
    team,
    x,
    y,
    hp: CONFIG.unit.baseHp,
    maxHp: CONFIG.unit.baseHp,
    atk: CONFIG.unit.baseAtk,
    level: 0,
    attackTimer: 0,
    orderCooldown: 0,
    order: null,
    targetKind: null,
    targetId: null,
  };
  state.units.push(unit);
  return unit;
}

export function purchaseUnit(state, team) {
  if (state.phase !== 'playing') return false;
  if (state.resources[team] < CONFIG.purchaseCost) return false;
  if (unitCount(state, team) >= CONFIG.unitCap) return false;
  state.resources[team] -= CONFIG.purchaseCost;
  return spawnUnit(state, team) !== null;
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

export function wallUpgradeQuote(state, team) {
  const castle = state.castles[team];
  if (castle.hp < castle.maxHp) {
    const amount = Math.min(CONFIG.castle.healAmount, castle.maxHp - castle.hp);
    return { amount, cost: Math.round(amount * CONFIG.castle.healCost / CONFIG.castle.healAmount), kind: 'heal' };
  }
  if (castle.maxHp < CONFIG.castle.maxHp) {
    const amount = Math.min(CONFIG.castle.healAmount, CONFIG.castle.maxHp - castle.maxHp);
    return { amount, cost: Math.round(amount * CONFIG.castle.healCost / CONFIG.castle.healAmount), kind: 'fortify' };
  }
  return null;
}

export function upgradeWall(state, team) {
  if (state.phase !== 'playing') return false;
  const quote = wallUpgradeQuote(state, team);
  if (!quote) return false;
  if (state.resources[team] < quote.cost) return false;
  const castle = state.castles[team];
  state.resources[team] -= quote.cost;
  if (quote.kind === 'heal') {
    castle.hp = Math.min(castle.maxHp, castle.hp + quote.amount);
  } else {
    castle.maxHp += quote.amount;
    castle.hp += quote.amount;
  }
  return true;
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
  if (fortresses.length >= CONFIG.fortress.max) return { ok: false, reason: '堡垒数量已满' };
  const halfW = CONFIG.fortress.width / 2;
  const halfH = CONFIG.fortress.height / 2;
  const rect = { x: x - halfW, y: y - halfH, w: CONFIG.fortress.width, h: CONFIG.fortress.height };
  const margin = CONFIG.fortress.edgeMargin;
  if (rect.x < margin || rect.y < margin ||
      rect.x + rect.w > CONFIG.world.width - margin ||
      rect.y + rect.h > CONFIG.world.height - margin) {
    return { ok: false, reason: '超出战场范围' };
  }
  const mid = CONFIG.world.width / 2;
  if (team === TEAM.RED && rect.x + rect.w > mid - 10) {
    return { ok: false, reason: '只能建在己方半场' };
  }
  if (team === TEAM.BLUE && rect.x < mid + 10) {
    return { ok: false, reason: '只能建在己方半场' };
  }
  if (overlapRects(rect, rectOfCastle(state.castles[team]), 46)) {
    return { ok: false, reason: '离城堡太近' };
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
  if (state.resources[team] < CONFIG.fortress.cost) return { ok: false, reason: '资源不足' };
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
  return { ok: true, fortress: f };
}

export function issueOrder(state, unitId, x, y, team = null) {
  if (state.phase !== 'playing') return false;
  const unit = state.units.find((u) => u.id === unitId);
  if (!unit) return false;
  if (team !== null && unit.team !== team) return false;
  if (unit.orderCooldown > 0) return false;
  const margin = 20;
  unit.order = {
    x: Math.max(margin, Math.min(CONFIG.world.width - margin, x)),
    y: Math.max(margin, Math.min(CONFIG.world.height - margin, y)),
  };
  unit.orderCooldown = CONFIG.unit.orderCooldown;
  return true;
}

function findTarget(state, unit) {
  const enemyTeam = 1 - unit.team;
  let best = null;
  let bestDist = Infinity;

  for (const other of state.units) {
    if (other.team !== enemyTeam || other.hp <= 0) continue;
    const d = Math.hypot(unit.x - other.x, unit.y - other.y);
    if (d <= CONFIG.unit.range && d < bestDist) {
      bestDist = d;
      best = { kind: 'unit', ref: other };
    }
  }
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

function clampPosition(unit) {
  const m = CONFIG.unit.radius + 4;
  unit.x = Math.max(m, Math.min(CONFIG.world.width - m, unit.x));
  unit.y = Math.max(m, Math.min(CONFIG.world.height - m, unit.y));
}

function separateSameTeam(state) {
  const units = state.units;
  const minDist = CONFIG.unit.radius * 2;
  for (let i = 0; i < units.length; i++) {
    const a = units[i];
    for (let j = i + 1; j < units.length; j++) {
      const b = units[j];
      if (a.team !== b.team) continue;
      let dx = b.x - a.x;
      let dy = b.y - a.y;
      let d = Math.hypot(dx, dy);
      if (d >= minDist) continue;
      if (d < 0.001) {
        dx = ((a.id + b.id) % 2 === 0 ? 1 : -1) * 0.5;
        dy = 0.5;
        d = Math.hypot(dx, dy);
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
  for (const u of units) clampPosition(u);
}

function decideTimeWinner(state) {
  const a = state.castles[TEAM.RED];
  const b = state.castles[TEAM.BLUE];
  const ra = a.maxHp > 0 ? a.hp / a.maxHp : 0;
  const rb = b.maxHp > 0 ? b.hp / b.maxHp : 0;
  if (Math.abs(ra - rb) < 1e-9) return null;
  return ra > rb ? TEAM.RED : TEAM.BLUE;
}

export function stepGame(state, dt) {
  if (state.phase !== 'playing' || dt <= 0) return state;
  state.time += dt;

  for (const team of [TEAM.RED, TEAM.BLUE]) {
    state.spawnTimer[team] -= dt;
    while (state.spawnTimer[team] <= 0) {
      if (unitCount(state, team) < CONFIG.unitCap) spawnUnit(state, team);
      state.spawnTimer[team] += CONFIG.spawnInterval;
    }
  }

  const attacks = [];
  for (const unit of state.units) {
    unit.attackTimer = Math.max(0, unit.attackTimer - dt);
    unit.orderCooldown = Math.max(0, unit.orderCooldown - dt);
    const target = findTarget(state, unit);
    unit.targetKind = target ? target.kind : null;
    unit.targetId = target ? target.ref.id : null;

    if (target) {
      if (unit.attackTimer <= 0) {
        const p = targetPoint(target.kind, target.ref, unit);
        attacks.push({
          attackerId: unit.id,
          attackerTeam: unit.team,
          kind: target.kind,
          targetRef: target.ref,
          targetId: target.ref.id,
          damage: unit.atk,
          x1: unit.x,
          y1: unit.y - 8,
          x2: p.x,
          y2: p.y - 8,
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
      const enemyCastle = state.castles[1 - unit.team];
      const p = nearestPointOnRect(unit.x, unit.y, rectOfCastle(enemyCastle));
      const dx = p.x - unit.x;
      const dy = p.y - unit.y;
      const d = Math.hypot(dx, dy);
      if (d > 1) {
        const step = Math.min(CONFIG.unit.speed * dt, d);
        unit.x += (dx / d) * step;
        unit.y += (dy / d) * step;
      }
    }
  }

  separateSameTeam(state);

  const deadUnitIds = new Set();
  const deadFortressIds = new Set();

  for (const attack of attacks) {
    const attacker = state.units.find((u) => u.id === attack.attackerId);
    if (!attacker) continue;
    state.effects.push({
      x1: attack.x1,
      y1: attack.y1,
      x2: attack.x2,
      y2: attack.y2,
      team: attack.attackerTeam,
      life: 0.22,
      maxLife: 0.22,
    });
    if (attack.kind === 'unit') {
      const target = attack.targetRef;
      if (target.hp > 0) {
        target.hp -= attack.damage;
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
      castle.hp = Math.max(0, castle.hp - attack.damage);
    }
  }

  if (deadUnitIds.size) {
    for (const id of deadUnitIds) {
      const victim = state.units.find((u) => u.id === id);
      if (!victim) continue;
      const killerTeam = 1 - victim.team;
      const reward = Math.floor(victim.maxHp / 2);
      state.resources[killerTeam] += reward;
      state.stats.kills[killerTeam] += 1;
    }
    state.units = state.units.filter((u) => !deadUnitIds.has(u.id));
  }
  if (deadFortressIds.size) {
    state.fortresses = state.fortresses.filter((f) => !deadFortressIds.has(f.id));
  }

  for (const e of state.effects) e.life -= dt;
  state.effects = state.effects.filter((e) => e.life > 0);
  if (state.effects.length > 240) state.effects.splice(0, state.effects.length - 240);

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

export function computeFrontline(state, bands = 14) {
  const points = [];
  if (!bands || bands <= 0) return points;
  const h = CONFIG.world.height / bands;
  for (let i = 0; i < bands; i++) {
    const y0 = i * h;
    const y1 = y0 + h;
    let redMax = -Infinity;
    let blueMin = Infinity;
    for (const u of state.units) {
      if (u.y < y0 || u.y >= y1) continue;
      if (u.team === TEAM.RED) redMax = Math.max(redMax, u.x);
      else blueMin = Math.min(blueMin, u.x);
    }
    if (!Number.isFinite(redMax)) redMax = state.castles[TEAM.RED].x + state.castles[TEAM.RED].width;
    if (!Number.isFinite(blueMin)) blueMin = state.castles[TEAM.BLUE].x;
    points.push({ x: (redMax + blueMin) / 2, y: y0 + h / 2 });
  }
  return points;
}

export function teamOfUnit(state, unitId) {
  const u = state.units.find((x) => x.id === unitId);
  return u ? u.team : null;
}
