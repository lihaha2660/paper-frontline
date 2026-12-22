import { CONFIG, TEAM, nextUpgradeInfo } from './config.js';
import {
  canPlaceFortress,
  issueOrder,
  placeFortress,
  purchaseUnit,
  unitCount,
  upgradeUnit,
  upgradeWall,
} from './simulation.js';

const AI_TEAM = TEAM.BLUE;

function aiUnits(state) {
  return state.units.filter((u) => u.team === AI_TEAM);
}

function findFortressSpot(state) {
  const candidates = [
    { x: 2300, y: 700 },
    { x: 2300, y: 1100 },
    { x: 2040, y: 900 },
    { x: 2500, y: 900 },
  ];
  for (const c of candidates) {
    if (state.fortresses.some((f) => f.team === AI_TEAM &&
      Math.abs(f.x - c.x) < CONFIG.fortress.width * 0.9 &&
      Math.abs(f.y - c.y) < CONFIG.fortress.height * 0.9)) continue;
    if (canPlaceFortress(state, AI_TEAM, c.x, c.y).ok) return c;
  }
  return null;
}

function upgradeTarget(units) {
  const upgradable = units.filter((u) => u.level < CONFIG.upgrade.maxLevel);
  if (!upgradable.length) return null;
  upgradable.sort((a, b) => (b.level - a.level) || (a.x - b.x));
  return upgradable[0];
}

function chooseGoal(state) {
  const units = aiUnits(state);
  const count = units.length;
  const fortressCount = state.fortresses.filter((f) => f.team === AI_TEAM).length;
  const castle = state.castles[AI_TEAM];

  if (count < 3) return { type: 'buy', cost: CONFIG.purchaseCost };
  if (state.time >= 10 && fortressCount < CONFIG.fortress.max) {
    const spot = findFortressSpot(state);
    if (spot) return { type: 'fortress', cost: CONFIG.fortress.cost, spot };
  }
  if (castle.hp < castle.maxHp * 0.68) return { type: 'wall', cost: CONFIG.castle.healCost };
  const target = upgradeTarget(units);
  if (target) {
    const info = nextUpgradeInfo(target.level);
    return { type: 'upgrade', unitId: target.id, cost: info.cost };
  }
  if (count < CONFIG.unitCap) return { type: 'buy', cost: CONFIG.purchaseCost };
  if (castle.hp < castle.maxHp * 0.9) return { type: 'wall', cost: CONFIG.castle.healCost };
  return null;
}

function goalStillValid(state, goal) {
  if (!goal) return false;
  if (goal.type === 'buy') return unitCount(state, AI_TEAM) < CONFIG.unitCap;
  if (goal.type === 'fortress') {
    const count = state.fortresses.filter((f) => f.team === AI_TEAM).length;
    return count < CONFIG.fortress.max;
  }
  if (goal.type === 'upgrade') {
    const unit = state.units.find((u) => u.id === goal.unitId);
    return !!unit && unit.team === AI_TEAM && unit.level < CONFIG.upgrade.maxLevel;
  }
  if (goal.type === 'wall') {
    const castle = state.castles[AI_TEAM];
    return castle.hp < castle.maxHp || castle.maxHp < CONFIG.castle.maxHp;
  }
  return false;
}

function executeGoal(state, goal) {
  if (goal.type === 'buy') return purchaseUnit(state, AI_TEAM);
  if (goal.type === 'fortress') {
    const spot = goal.spot || findFortressSpot(state);
    if (!spot) return false;
    return placeFortress(state, AI_TEAM, spot.x, spot.y).ok;
  }
  if (goal.type === 'upgrade') return upgradeUnit(state, goal.unitId, AI_TEAM);
  if (goal.type === 'wall') return upgradeWall(state, AI_TEAM);
  return false;
}

function aiSpend(state) {
  if (!state.aiGoal || !goalStillValid(state, state.aiGoal)) {
    state.aiGoal = chooseGoal(state);
  }
  const goal = state.aiGoal;
  if (!goal) return;
  if (state.resources[AI_TEAM] < goal.cost) return;
  const ok = executeGoal(state, goal);
  state.aiGoal = null;
  if (!ok) {
    // Let the next tick choose a different goal instead of saving forever.
    state.aiGoal = null;
  }
}

function aiFlank(state) {
  if (state.time < CONFIG.ai.flankStartTime) return;
  const units = aiUnits(state);
  if (units.length < 6) return;
  const free = units.filter((u) => !u.order && !u.targetKind && u.orderCooldown <= 0);
  if (!free.length) return;
  free.sort((a, b) => b.x - a.x);
  const pick = free.slice(0, CONFIG.ai.flankUnits);
  const top = Math.floor(state.time / CONFIG.ai.flankInterval) % 2 === 0;
  const targetY = top ? 190 : CONFIG.world.height - 190;
  const targetX = CONFIG.world.width * 0.35;
  for (const u of pick) {
    issueOrder(state, u.id, targetX + (u.id % 5) * 24, targetY, AI_TEAM);
  }
}

export function runAI(state, dt) {
  if (state.phase !== 'playing') return;
  if (dt <= 0) return;
  state.aiTimer -= dt;
  state.aiFlankTimer -= dt;

  if (state.aiTimer <= 0) {
    state.aiTimer += CONFIG.ai.decisionInterval;
    if (state.aiTimer <= 0) state.aiTimer = CONFIG.ai.decisionInterval;
    aiSpend(state);
  }
  if (state.aiFlankTimer <= 0) {
    state.aiFlankTimer += CONFIG.ai.flankInterval;
    if (state.aiFlankTimer <= 0) state.aiFlankTimer = CONFIG.ai.flankInterval;
    aiFlank(state);
  }
}
