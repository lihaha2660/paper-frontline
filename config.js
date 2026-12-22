export const TEAM = Object.freeze({ RED: 0, BLUE: 1 });

export const CONFIG = Object.freeze({
  world: { width: 3200, height: 1800 },
  unitCap: 50,
  spawnInterval: 3,
  startingResources: 3,
  purchaseCost: 3,
  unit: {
    baseHp: 10,
    baseAtk: 1,
    speed: 86,
    range: 118,
    attackInterval: 1,
    radius: 24,
    displaySize: 88,
    orderCooldown: 0.9,
  },
  upgrade: {
    costs: [3, 6, 12, 24],
    hpAdds: [3, 6, 12, 24],
    atkAdds: [1, 1, 1, 1],
    maxLevel: 4,
  },
  castle: {
    width: 260,
    height: 500,
    inset: 80,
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
    max: 2,
    edgeMargin: 30,
  },
  spawnBandPadding: 120,
  match: { timeLimit: 300 },
  ai: {
    decisionInterval: 0.55,
    flankInterval: 14,
    flankStartTime: 14,
    flankUnits: 2,
  },
});

export function castleRect(team) {
  const { width, height, inset } = CONFIG.castle;
  const y = (CONFIG.world.height - height) / 2;
  const x = team === TEAM.RED ? inset : CONFIG.world.width - inset - width;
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
