// 접선 규칙 엔진. 서버(방)와 화면(한 화면 모드)이 같이 쓴다.
// 모든 동작은 판 상태 g를 직접 바꾸고, 안 되는 동작이면 { err: '이유' }를 돌려준다.
import { WORDS } from './words.js';

export const TEAM = {
  R: { name: '빨간 팀', short: '빨강' },
  B: { name: '파란 팀', short: '파랑' },
};
export const ROLE = { R: '빨간 요원', B: '파란 요원', C: '민간인', A: '암살자' };
const COLS = 'ABCDE';
export const pos = i => COLS[i % 5] + (Math.floor(i / 5) + 1);
export const other = t => (t === 'R' ? 'B' : 'R');

function hashStr(s) { let h = 2166136261 >>> 0; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
export function rng(seed) {
  let a = (typeof seed === 'number' ? seed : hashStr(String(seed))) >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export function shuffle(arr, r) { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

// 새 판. pool: 낱말 후보(25개 이상), first: 'R'|'B'|undefined(무작위)
export function create(seed, pool = WORDS, first) {
  const r = rng('jeopseon:' + seed);
  const words = shuffle(pool.length >= 25 ? pool : WORDS, r).slice(0, 25);
  const f = first || (r() < 0.5 ? 'R' : 'B');
  const key = shuffle([...Array(9).fill(f), ...Array(8).fill(other(f)), ...Array(7).fill('C'), 'A'], r);
  return {
    seed: String(seed), words, key, first: f,
    open: Array(25).fill(false), by: Array(25).fill(null),
    turn: f, phase: 'hint', hint: null, left: 0, tried: 0, turnNo: 1,
    log: [], clues: [], marks: {}, pending: null,
    winner: null, reason: '', last: -1,
  };
}

export const leftOf = (g, t) => g.key.filter((k, i) => k === t && !g.open[i]).length;
export const totalOf = (g, t) => g.key.filter(k => k === t).length;
const say = (g, t, x) => { g.log.unshift({ t, x }); if (g.log.length > 80) g.log.length = 80; };

function startTurn(g, t) {
  g.turn = t; g.phase = 'hint'; g.hint = null; g.left = 0; g.tried = 0; g.pending = null;
  g.turnNo += 1; g.marks = {};
}
function finish(g, w, reason) { g.winner = w; g.reason = reason; g.phase = 'over'; g.pending = null; g.marks = {}; }
function sweep(g, k) {
  if ((k === 'R' || k === 'B') && leftOf(g, k) === 0) {
    finish(g, k, k === g.turn
      ? `${TEAM[k].name}이 요원 ${totalOf(g, k)}명과 모두 접선했습니다`
      : `${TEAM[other(k)].name}이 ${TEAM[k].name}의 마지막 요원을 찾아 줬습니다`);
    return true;
  }
  return false;
}

// 암호 낱말 검사. ok: 보낼 수 있음 / partOf: 판 낱말의 일부라 상대 팀장 인정이 필요
export function checkHint(g, word) {
  const w = String(word || '').trim();
  if (!w) return { err: '암호 단어를 적어 주세요.' };
  if (/\s/.test(w)) return { err: '단어는 하나만 보낼 수 있어요.' };
  if (w.length > 12) return { err: '암호가 너무 길어요.' };
  const live = g.words.filter((_, i) => !g.open[i]);
  const inside = live.find(x => w.includes(x));
  if (inside) return { err: `판에 있는 낱말(${inside})이 들어 있어 쓸 수 없어요.` };
  const partOf = live.find(x => x.includes(w));
  return { ok: w, partOf };
}

export function hint(g, word, num, approved = false) {
  if (g.phase !== 'hint') return { err: '지금은 암호를 보낼 때가 아니에요.' };
  const n = Number(num);
  if (!Number.isInteger(n) || n < 1 || n > 9) return { err: '숫자는 1부터 9까지예요.' };
  const c = checkHint(g, word);
  if (c.err) return c;
  if (c.partOf && !approved) { g.pending = { w: c.ok, n, partOf: c.partOf }; return { pending: true }; }
  g.pending = null;
  g.hint = { w: c.ok, n }; g.left = n + 1; g.tried = 0; g.phase = 'guess'; g.marks = {};
  g.clues.push({ t: g.turn, w: c.ok, n, hits: [], miss: null });
  say(g, g.turn, `암호 「${c.ok} ${n}」`);
  return { ok: true };
}

// 상대 팀장이 애매한 암호를 판정
export function judge(g, yes) {
  if (g.phase !== 'hint' || !g.pending) return { err: '판정할 암호가 없어요.' };
  const p = g.pending;
  if (!yes) { g.pending = null; say(g, g.turn, `암호 「${p.w}」 거절됨`); return { ok: true, rejected: true }; }
  return hint(g, p.w, p.n, true);
}

export function contact(g, i) {
  if (g.phase !== 'guess') return { err: '지금은 카드를 고를 때가 아니에요.' };
  if (!(i >= 0 && i < 25) || g.open[i]) return { err: '이미 뒤집힌 카드예요.' };
  const k = g.key[i], me = g.turn;
  g.open[i] = true; g.by[i] = me; g.last = i; g.tried += 1; g.left -= 1;
  for (const p of Object.keys(g.marks)) if (g.marks[p] === i) delete g.marks[p];
  const clue = g.clues[g.clues.length - 1];
  if (k === me) clue && clue.hits.push(g.words[i]); else if (clue) clue.miss = { w: g.words[i], k };
  say(g, me, `${pos(i)} ${g.words[i]} → ${ROLE[k]}`);
  if (k === 'A') { finish(g, other(me), `${TEAM[me].name}이 암살자와 마주쳤습니다`); return { ok: true, k }; }
  if (sweep(g, k)) return { ok: true, k };
  if (k === me) {
    if (g.left <= 0) { say(g, me, '접선 기회를 모두 썼습니다'); startTurn(g, other(me)); }
    return { ok: true, k };
  }
  startTurn(g, other(me));
  return { ok: true, k };
}

export function stop(g) {
  if (g.phase !== 'guess') return { err: '지금은 멈출 수 없어요.' };
  if (g.tried < 1) return { err: '최소 한 번은 골라야 해요.' };
  say(g, g.turn, '접선 중단'); startTurn(g, other(g.turn));
  return { ok: true };
}

export function foul(g) {
  if (g.phase !== 'guess' && g.phase !== 'hint') return { err: '지금은 반칙을 선언할 수 없어요.' };
  say(g, g.turn, '팀장 반칙 — 차례를 넘깁니다');
  startTurn(g, other(g.turn)); g.phase = 'penalty';
  return { ok: true };
}

export function penalty(g, i) {
  if (g.phase !== 'penalty') return { err: '보너스 접선 차례가 아니에요.' };
  if (g.open[i] || g.key[i] !== g.turn) return { err: `${TEAM[g.turn].name} 요원 카드만 고를 수 있어요.` };
  g.open[i] = true; g.by[i] = g.turn; g.last = i;
  say(g, g.turn, `보너스 접선 ${pos(i)} ${g.words[i]}`);
  if (!sweep(g, g.turn)) g.phase = 'hint';
  return { ok: true, k: g.turn };
}

export function penaltyAuto(g, r = Math.random) {
  if (g.phase !== 'penalty') return { err: '보너스 접선 차례가 아니에요.' };
  const c = g.key.map((k, j) => (k === g.turn && !g.open[j] ? j : -1)).filter(j => j >= 0);
  return penalty(g, c[Math.floor(r() * c.length)]);
}

// 제한 시간이 끝났을 때
export function timeout(g) {
  if (g.phase === 'hint') { say(g, g.turn, '시간 초과 — 암호를 못 보냈습니다'); startTurn(g, other(g.turn)); return { ok: true }; }
  if (g.phase === 'guess') { say(g, g.turn, '시간 초과'); startTurn(g, other(g.turn)); return { ok: true }; }
  if (g.phase === 'penalty') return penaltyAuto(g);
  return { err: 'nothing' };
}

// 팀장이 아닌 사람에게 보낼 판: 뒤집히지 않은 카드의 정체를 지운다
export function mask(g, seeKey) {
  const v = { ...g, key: seeKey || g.winner ? g.key.slice() : g.key.map((k, i) => (g.open[i] ? k : null)) };
  delete v.seed;
  return v;
}
