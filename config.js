export const TEAM = Object.freeze({ RED: 0, BLUE: 1 });

export const DIFFICULTY_ORDER = ['easy', 'normal', 'hard'];

export const DIFFICULTIES = Object.freeze({
  easy: Object.freeze({
    key: 'easy', label: '简单', tag: '首局推荐',
    aiInterval: 4.5, aiStartResources: 0, aiFortressUnlock: 90, aiFortressMax: 1,
    aiFocusFortress: false, aiFlankStart: 38, aiFlankInterval: 20, aiFlankUnits: 1,
    aiArmyTarget: 5, aiMaxUpgradeLevel: 2,
    aiFortressSpots: Object.freeze([Object.freeze({ x: 450, y: 548 })]),
  }),
  normal: Object.freeze({
    key: 'normal', label: '普通', tag: '势均力敌',
    aiInterval: 3.5, aiStartResources: 6, aiFortressUnlock: 45, aiFortressMax: 2,
    aiFocusFortress: false, aiFlankStart: 16, aiFlankInterval: 15, aiFlankUnits: 2,
    aiArmyTarget: 22, aiMaxUpgradeLevel: 3,
    aiFortressSpots: Object.freeze([
      Object.freeze({ x: 450, y: 620 }),
      Object.freeze({ x: 236, y: 540 }),
      Object.freeze({ x: 664, y: 540 }),
    ]),
  }),
  hard: Object.freeze({
    key: 'hard', label: '困难', tag: '堡垒集火',
    aiInterval: 3, aiStartResources: 12, aiFortressUnlock: 20, aiFortressMax: 3,
    aiFocusFortress: true, aiFlankStart: 10, aiFlankInterval: 11, aiFlankUnits: 3,
    aiArmyTarget: 38, aiMaxUpgradeLevel: 4,
    aiFortressSpots: Object.freeze([
      Object.freeze({ x: 450, y: 690 }),
      Object.freeze({ x: 252, y: 590 }),
      Object.freeze({ x: 648, y: 560 }),
    ]),
  }),
});

export function getDifficulty(key) {
  return DIFFICULTIES[key] || DIFFICULTIES.easy;
}

export const CONFIG = Object.freeze({
  version: '1.1.0',
  // 竖屏优先：世界坐标 900×1600，蓝方在上、红方在下。
  world: { width: 900, height: 1600 },
  unitCap: 50,
  spawnInterval: 3,
  startingResources: 12,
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
  killReward: { normal: 2, upgraded: 5 },
  upgrade: {
    costs: [3, 6, 12, 24],
    hpAdds: [3, 6, 12, 24],
    atkAdds: [1, 1, 1, 1],
    maxLevel: 4,
  },
  castle: {
    width: 420,
    height: 236,
    inset: 54,
    baseHp: 500,
    maxHp: 1000,
    healCost: 10,
    healAmount: 10,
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
    decisionInterval: 0.55,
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
