import { CONFIG, TEAM, getDifficulty, nextUpgradeInfo } from './config.js';
import {
  canPlaceFortress,
  issueOrder,
  placeFortress,
  purchaseUnit,
  pushReport,
  unitCount,
  upgradeUnit,
  upgradeWall,
  wallUpgradeQuote,
} from './simulation.js';

const AI_TEAM = TEAM.BLUE;

function aiUnits(state) {
  return state.units.filter((u) => u.team === AI_TEAM);
}

function findFortressSpot(state) {
  const diff = getDifficulty(state.difficulty);
  const existing = state.fortresses.filter((f) => f.team === AI_TEAM).length;
  if (existing >= diff.aiFortressMax) return null;
  for (const c of diff.aiFortressSpots) {
    // 优先选择还没有被占用的规划位。
    const occupied = state.fortresses.some((f) =>
      Math.hypot(f.x - c.x, f.y - c.y) < CONFIG.fortress.width * 0.95);
    if (occupied) continue;
    if (canPlaceFortress(state, AI_TEAM, c.x, c.y).ok) return c;
  }
  return null;
}

function upgradeTarget(units, diff) {
  const upgradable = units.filter((u) => u.level < diff.aiMaxUpgradeLevel);
  if (!upgradable.length) return null;
  // 先把更多单位升到 Lv.1（3 资源换 +1 攻 +3 血），比把全部资源堆在一辆上更划算。
  upgradable.sort((a, b) => (a.level - b.level) || (b.y - a.y));
  return upgradable[0];
}

function chooseGoal(state) {
  const diff = getDifficulty(state.difficulty);
  const units = aiUnits(state);
  const count = units.length;
  const castle = state.castles[AI_TEAM];

  const fortressCount = state.fortresses.filter((f) => f.team === AI_TEAM).length;
  const fortUnlocked = state.time >= diff.aiFortressUnlock && fortressCount < diff.aiFortressMax;
  const spot = fortUnlocked ? findFortressSpot(state) : null;
  // 堡垒窗口一到，先攒够 20 资源再建；攒钱期间不再乱花。
  if (spot && state.resources[AI_TEAM] >= 14) return { type: 'fortress', cost: CONFIG.fortress.cost, spot };

  const wallQuote = wallUpgradeQuote(state, AI_TEAM);
  if (wallQuote && castle.hp < castle.maxHp * 0.68 && state.resources[AI_TEAM] >= wallQuote.cost) {
    return { type: 'wall', cost: wallQuote.cost };
  }

  // 不同难度先保证一定规模的部队，再开始把余钱用于升级。
  const wantMoreUnits = count < diff.aiArmyTarget && unitCount(state, AI_TEAM) < CONFIG.unitCap;
  if (wantMoreUnits) {
    if (state.resources[AI_TEAM] >= CONFIG.purchaseCost) return { type: 'buy', cost: CONFIG.purchaseCost };
    // 还没到部队规模目标时，不为升级攒钱；但堡垒窗口临近时保留余钱。
    if (spot) return null;
    return null;
  }

  const target = upgradeTarget(units, diff);
  if (target) {
    const info = nextUpgradeInfo(target.level);
    return { type: 'upgrade', unitId: target.id, cost: info.cost };
  }
  if (count < CONFIG.unitCap) return { type: 'buy', cost: CONFIG.purchaseCost };
  if (spot) return { type: 'fortress', cost: CONFIG.fortress.cost, spot };
  if (wallQuote) return { type: 'wall', cost: wallQuote.cost };
  return null;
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
  const goal = chooseGoal(state);
  state.aiGoal = goal;
  if (!goal) return;
  if (state.resources[AI_TEAM] < goal.cost) return;
  executeGoal(state, goal);
}

function aiFlank(state) {
  const diff = getDifficulty(state.difficulty);
  if (state.time < diff.aiFlankStart) return;
  const units = aiUnits(state);
  if (units.length < Math.max(5, diff.aiFlankUnits + 3)) return;
  const free = units.filter((u) => !u.order && !u.targetKind && u.orderCooldown <= 0);
  if (!free.length) return;
  free.sort((a, b) => b.y - a.y);
  const pick = free.slice(0, diff.aiFlankUnits);
  if (!pick.length) return;
  const wave = Math.floor((state.time - diff.aiFlankStart) / diff.aiFlankInterval);
  const goLeft = wave % 2 === 0;
  const targetX = goLeft ? CONFIG.world.width * 0.19 : CONFIG.world.width * 0.81;
  const targetY = CONFIG.world.height * 0.67;
  let issued = 0;
  for (const u of pick) {
    if (issueOrder(state, u.id, targetX + (u.id % 4) * 22, targetY, AI_TEAM)) issued++;
  }
  if (issued > 0) {
    pushReport(state, `蓝方 ${issued} 个单位向${goLeft ? '左翼' : '右翼'}迂回！`, 'flank');
  }
}

export function runAI(state, dt) {
  if (state.phase !== 'playing') return;
  if (dt <= 0) return;
  const diff = getDifficulty(state.difficulty);
  state.aiTimer -= dt;
  state.aiFlankTimer -= dt;

  if (state.aiTimer <= 0) {
    state.aiTimer += CONFIG.ai.decisionInterval;
    if (state.aiTimer <= 0) state.aiTimer = CONFIG.ai.decisionInterval;
    aiSpend(state);
  }
  if (state.aiFlankTimer <= 0) {
    // 只有在达到难度的开局缓冲后才启动侧翼波次。
    if (state.time >= diff.aiFlankStart) {
      aiFlank(state);
      state.aiFlankTimer += diff.aiFlankInterval;
      if (state.aiFlankTimer <= 0) state.aiFlankTimer = diff.aiFlankInterval;
    } else {
      state.aiFlankTimer = diff.aiFlankStart - state.time + 0.05;
    }
  }

  if (diff.aiFocusFortress) {
    const hasRedFort = state.fortresses.some((f) => f.team === TEAM.RED && f.hp > 0);
    if (hasRedFort && !state.aiFocusReported) {
      state.aiFocusReported = true;
      pushReport(state, '困难 AI 正在集中火力拆你的堡垒！', 'focus');
    } else if (!hasRedFort) {
      state.aiFocusReported = false;
    }
  }
}
