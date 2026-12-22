export const TEAM = Object.freeze({ RED: 0, BLUE: 1 });

export const DIFFICULTY_ORDER = ['easy', 'normal', 'hard'];

export const DIFFICULTIES = Object.freeze({
  easy: Object.freeze({
    key: 'easy', label: '简单', tag: '首局推荐',
    aiInterval: 3.6, aiStartResources: 3, aiFortressUnlock: 90, aiFortressMax: 1,
    aiFocusFortress: false, aiFlankStart: 38, aiFlankInterval: 20, aiFlankUnits: 1,
    aiSoftArmyTarget: 6, aiMinArmy: 4, aiMaxUpgradeLevel: 1,
    aiFortressSpots: Object.freeze([Object.freeze({ x: 450, y: 548 })]),
  }),
  normal: Object.freeze({
    key: 'normal', label: '普通', tag: '势均力敌',
    aiInterval: 3.1, aiStartResources: 12, aiFortressUnlock: 26, aiFortressMax: 2,
    aiFocusFortress: false, aiFlankStart: 16, aiFlankInterval: 15, aiFlankUnits: 2,
    aiSoftArmyTarget: 17, aiMinArmy: 7, aiMaxUpgradeLevel: 3,
    aiFortressSpots: Object.freeze([
      Object.freeze({ x: 450, y: 548 }),
      Object.freeze({ x: 236, y: 548 }),
      Object.freeze({ x: 664, y: 548 }),
    ]),
  }),
  hard: Object.freeze({
    key: 'hard', label: '困难', tag: '堡垒集火',
    aiInterval: 2.8, aiStartResources: 15, aiFortressUnlock: 20, aiFortressMax: 3,
    aiFocusFortress: true, aiFlankStart: 10, aiFlankInterval: 11, aiFlankUnits: 3,
    aiSoftArmyTarget: 20, aiMinArmy: 8, aiMaxUpgradeLevel: 4,
    aiRetreat: true, aiRetreatHpRatio: 0.4, aiRetreatVanguard: 5, aiRetreatCooldown: 9,
    aiFortressSpots: Object.freeze([
      Object.freeze({ x: 450, y: 548 }),
      Object.freeze({ x: 236, y: 548 }),
      Object.freeze({ x: 664, y: 548 }),
    ]),
  }),
});

export function getDifficulty(key) {
  return DIFFICULTIES[key] || DIFFICULTIES.easy;
}

export const CONFIG = Object.freeze({
  version: '1.2.0',
  // 竖屏优先：世界坐标 900×1600，蓝方在上、红方在下。
  world: { width: 900, height: 1600 },
  unitCap: 50,
  spawnInterval: 3,
  startingResources: 14,
  purchaseCost: 3,
  unit: {
    baseHp: 10,
    baseAtk: 1,
    speed: 86,
    range: 122,
    attackInterval: 1,
    radius: 27,
    displaySize: 80,
    orderCooldown: 0.9,
    bulletLife: 0.2,
  },
  // 迭代 1：削弱滚雪球。资源显示为整数：普通击杀 +1，已进阶坦克 +3。
  killReward: { normal: 1, upgraded: 3 },
  upgrade: {
    costs: [3, 6, 12, 24],
    hpAdds: [3, 6, 12, 24],
    // 累计攻击：Lv.0 1 / Lv.1 2 / Lv.2 3 / Lv.3 5 / Lv.4 7。后两级质变，满级成为可被集火的收益点。
    atkAdds: [1, 1, 2, 2],
    maxLevel: 4,
  },
  castle: {
    width: 420,
    height: 236,
    inset: 54,
    baseHp: 500,
    maxHp: 1000,
    // 修墙：8 资源回 10 血；加固：20 资源提高上限 10。两种动作不再共用状态分支。
    healCost: 8,
    healAmount: 10,
    fortifyCost: 20,
    fortifyAmount: 10,
  },
  fortress: {
    width: 160,
    height: 160,
    cost: 20,
    hp: 100,
    maxPlayer: 2,
    edgeMargin: 30,
  },
  spawnBandPadding: 104,
  match: { timeLimit: 180 },
  ai: {
    decisionInterval: 0.25,
    maxFortressSearch: 6,
  },
});

export function castleRect(team) {
  const { width, height, inset } = CONFIG.castle;
  const x = (CONFIG.world.width - width) / 2;
  const y = team === TEAM.RED ? CONFIG.world.height - inset - height : inset;
  return { x, y, w: width, h: height };
}

export function nextUpgradeInfo(level) {
  if (level >= CONFIG.upgrade.maxLevel) return null;
  return {
    cost: CONFIG.upgrade.costs[level],
    hpAdd: CONFIG.upgrade.hpAdds[level],
    atkAdd: CONFIG.upgrade.atkAdds[level],
  };
}
