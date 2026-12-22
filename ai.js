import { CONFIG, TEAM, getDifficulty, nextUpgradeInfo } from './config.js';
import {
  canPlaceFortress,
  fortifyWall,
  issueOrder,
  placeFortress,
  purchaseUnit,
  pushReport,
  repairWall,
  unitCount,
  upgradeUnit,
  wallFortifyQuote,
  wallRepairQuote,
} from './simulation.js';

const AI_TEAM = TEAM.BLUE;

function aiUnits(state) {
  return state.units.filter((u) => u.team === AI_TEAM);
}

function findFortressSpot(state, diff) {
  const existing = state.fortresses.filter((f) => f.team === AI_TEAM).length;
  if (existing >= diff.aiFortressMax) return null;
  for (const c of diff.aiFortressSpots) {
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
  // 富余资源优先投给最靠近前线的单位；同级时把低等级先拉到 Lv.1 更划算。
  upgradable.sort((a, b) => (b.y - a.y) || (a.level - b.level) || (a.id - b.id));
  return upgradable[0];
}

// 预算制 AI：软兵力阈值只决定资源优先级，不与“为堡垒攒钱”互斥。
// 返回 null 表示本决策刻有明确储蓄目标（等 20 资源建堡垒）或资源不足，不乱花。
function aiBudget(state, diff) {
  const res = state.resources[AI_TEAM];
  const units = unitCount(state, AI_TEAM);
  const forts = state.fortresses.filter((f) => f.team === AI_TEAM).length;
  const fortReady = state.time >= diff.aiFortressUnlock && forts < diff.aiFortressMax;
  const spot = fortReady ? findFortressSpot(state, diff) : null;

  // 1) 城墙告急时优先回血（修墙归修墙，不再和加固混在一起）。
  const castle = state.castles[AI_TEAM];
  const repairQuote = wallRepairQuote(state, AI_TEAM);
  if (repairQuote && castle.hp < castle.maxHp * 0.5 && res >= repairQuote.cost) {
    return { type: 'repair', cost: repairQuote.cost };
  }

  // 2) 堡垒预算：一到解锁时间就为下一座堡垒留钱，但兵力低于保底规模时仍优先补兵。
  //    这样“补兵”和“建堡垒”按资源预算串行推进，不会因持续买兵而永远攒不够 20。
  if (spot) {
    if (res >= CONFIG.fortress.cost) return { type: 'fortress', cost: CONFIG.fortress.cost, spot };
    if (units < diff.aiMinArmy) return res >= CONFIG.purchaseCost ? { type: 'buy', cost: CONFIG.purchaseCost } : null;
    // 兵力已达保底：为堡垒储蓄，停止零散消费。若城墙半血以下且差一点钱，可先修墙。
    if (repairQuote && castle.hp < castle.maxHp * 0.72 && res >= repairQuote.cost && res < CONFIG.fortress.cost - 2) {
      return { type: 'repair', cost: repairQuote.cost };
    }
    return null;
  }

  // 3) 先保证能打：兵力低于软阈值时，资源只用于补兵。
  if (units < diff.aiSoftArmyTarget) {
    return res >= CONFIG.purchaseCost ? { type: 'buy', cost: CONFIG.purchaseCost } : null;
  }

  // 4) 有余钱且墙不安稳时考虑加固上限（不是必须，资源多余才做）。
  const fortifyQuote = wallFortifyQuote(state, AI_TEAM);
  if (fortifyQuote && res >= fortifyQuote.cost + 6 && units >= diff.aiSoftArmyTarget + 2) {
    return { type: 'fortify', cost: fortifyQuote.cost };
  }

  // 5) 富余资源升级前沿单位（各难度有等级上限，避免无底洞式囤积）。
  const target = upgradeTarget(aiUnits(state), diff);
  if (target) {
    const info = nextUpgradeInfo(target.level);
    // 升级款不够时先把钱存着，不因 3 费买兵而永远升不起。
    if (res >= info.cost) return { type: 'upgrade', unitId: target.id, cost: info.cost };
    if (res >= info.cost + CONFIG.purchaseCost) return { type: 'buy', cost: CONFIG.purchaseCost };
    return null;
  }
  return res >= CONFIG.purchaseCost ? { type: 'buy', cost: CONFIG.purchaseCost } : null;
}

function executeGoal(state, goal) {
  if (goal.type === 'buy') return purchaseUnit(state, AI_TEAM);
  if (goal.type === 'fortress') {
    if (!goal.spot) return false;
    return placeFortress(state, AI_TEAM, goal.spot.x, goal.spot.y).ok;
  }
  if (goal.type === 'upgrade') return upgradeUnit(state, goal.unitId, AI_TEAM);
  if (goal.type === 'repair') return repairWall(state, AI_TEAM);
  if (goal.type === 'fortify') return fortifyWall(state, AI_TEAM);
  return false;
}

function aiSpend(state, diff) {
  const goal = aiBudget(state, diff);
  state.aiGoal = goal;
  if (!goal) return;
  executeGoal(state, goal);
}

// 困难档会看战线：己方最前 5 个中有超过半数血量低于 40% 时，受损前排撤向己方堡垒休整。
// 使用与玩家相同的 issueOrder；撤退指令期间不主动攻击，到达后自动恢复前压。
function aiTactics(state, diff, dt) {
  state.aiRetreatCooldown = Math.max(0, state.aiRetreatCooldown - dt);
  if (!diff.aiRetreat || state.aiRetreatCooldown > 0) return;
  const ownForts = state.fortresses.filter((f) => f.team === AI_TEAM && f.hp > 0);
  if (!ownForts.length) return;
  const front = aiUnits(state).sort((a, b) => (b.y - a.y) || (a.id - b.id)).slice(0, diff.aiRetreatVanguard);
  if (front.length < 3) return;
  const hurt = front.filter((u) => u.hp < u.maxHp * diff.aiRetreatHpRatio);
  if (hurt.length <= front.length / 2) return;
  const avgY = front.reduce((sum, u) => sum + u.y, 0) / front.length;
  ownForts.sort((a, b) => (Math.abs(a.y - avgY) - Math.abs(b.y - avgY)) || (a.id - b.id));
  const shelter = ownForts[0];
  let issued = 0;
  for (const u of hurt) {
    if (u.order || u.orderCooldown > 0) continue;
    if (issueOrder(state, u.id, shelter.x, shelter.y, AI_TEAM, 'retreat')) issued++;
  }
  if (issued > 0) {
    state.aiRetreatCooldown = diff.aiRetreatCooldown;
    pushReport(state, `困难 AI 前排受损，${issued} 个单位撤回堡垒休整！`, 'flank');
  }
}

function aiFlank(state, diff) {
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

  aiTactics(state, diff, dt);

  if (state.aiTimer <= 0) {
    state.aiTimer += CONFIG.ai.decisionInterval;
    if (state.aiTimer <= 0) state.aiTimer = CONFIG.ai.decisionInterval;
    aiSpend(state, diff);
  }
  if (state.aiFlankTimer <= 0) {
    if (state.time >= diff.aiFlankStart) {
      aiFlank(state, diff);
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
