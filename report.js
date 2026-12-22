import { TEAM, getDifficulty } from './config.js';

export const SITE_URL = 'https://lihaha2660.github.io/paper-frontline/';

function formatClock(seconds) {
  const s = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function num(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function pct(castle) {
  const max = Math.max(1, num(castle && castle.maxHp, 1));
  return Math.round((num(castle && castle.hp) / max) * 100);
}

// 把一局结果整理成可粘贴到群聊的纯文本战报。只读 state，不修改任何字段。
export function formatBattleReport(state = {}, insight = '', opts = {}) {
  const s = state || {};
  const red = (s.castles && s.castles[TEAM.RED]) || { hp: 0, maxHp: 1 };
  const blue = (s.castles && s.castles[TEAM.BLUE]) || { hp: 0, maxHp: 1 };
  const stats = s.stats || {};
  const kills = stats.kills || [];
  const created = stats.created || [];
  const bought = stats.bought || [];
  const forts = stats.fortsBuilt || [];
  const damage = stats.castleDamage || [];
  const repairs = stats.repairs || [];
  const fortifies = stats.fortifies || [];
  const diff = getDifficulty(s.difficulty);
  const isCastle = s.endReason === 'castle';
  const result = s.winner === TEAM.RED ? '胜利' : (s.winner === TEAM.BLUE ? '惜败' : '平局');

  const lines = [];
  lines.push(`【纸上前线 · 涂鸦对战】${result}`);
  lines.push(`难度：${diff.label} · 用时 ${formatClock(num(s.time))} · ${isCastle ? '拆毁城墙' : '时间判定'}`);
  if (!isCastle) {
    lines.push(`城墙判定：我方 ${pct(red)}% · 蓝方 ${pct(blue)}%`);
  }
  lines.push(`击杀 ${num(kills[TEAM.RED])}（蓝方 ${num(kills[TEAM.BLUE])}）｜造坦克 ${num(created[TEAM.RED])}（主动购买 ${num(bought[TEAM.RED])}）｜建堡垒 ${num(forts[TEAM.RED])}（蓝方 ${num(forts[TEAM.BLUE])}）`);
  lines.push(`对敌城墙伤害 ${Math.round(num(damage[TEAM.RED]))}（蓝方 ${Math.round(num(damage[TEAM.BLUE]))}）｜修墙/加固 ${num(repairs[TEAM.RED])}/${num(fortifies[TEAM.RED])} 次｜我方城墙剩余 ${Math.ceil(num(red.hp))}/${Math.round(num(red.maxHp, 1))}`);
  const tip = typeof insight === 'string' ? insight.trim() : '';
  if (tip) lines.push(`复盘：${tip}`);
  if (opts.url !== false) {
    lines.push(typeof opts.url === 'string' && opts.url ? opts.url : SITE_URL);
  }
  return lines.join('\n');
}
