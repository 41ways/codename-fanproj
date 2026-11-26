// 규칙 엔진 검사. node test/engine.test.js
import assert from 'node:assert/strict';
import * as E from '../public/engine.js';

let n = 0;
const t = (name, fn) => { fn(); n++; console.log('  ok', name); };
const idx = (g, k) => g.key.map((x, i) => (x === k && !g.open[i] ? i : -1)).filter(i => i >= 0);

t('판 구성: 25장, 선공 9 · 후공 8 · 민간인 7 · 암살자 1', () => {
  for (let s = 0; s < 50; s++) {
    const g = E.create('seed' + s);
    const c = k => g.key.filter(x => x === k).length;
    assert.equal(g.words.length, 25); assert.equal(new Set(g.words).size, 25);
    assert.equal(c(g.first), 9); assert.equal(c(E.other(g.first)), 8); assert.equal(c('C'), 7); assert.equal(c('A'), 1);
    assert.equal(g.turn, g.first);
  }
});

t('같은 시드는 같은 판', () => { assert.deepEqual(E.create('x').key, E.create('x').key); });

t('암호 검사: 판 낱말 포함은 거절, 판 낱말의 일부는 인정 대기', () => {
  const g = E.create('h');
  g.words[0] = '강'; g.words[1] = '낙동강물';
  assert.ok(E.checkHint(g, '낙동강').err);
  assert.ok(E.checkHint(g, '두 단어').err);
  const r = E.hint(g, '낙동', 2);
  assert.ok(r.pending); assert.equal(g.phase, 'hint'); assert.equal(g.pending.w, '낙동');
  E.judge(g, false); assert.equal(g.pending, null); assert.equal(g.phase, 'hint');
  E.hint(g, '낙동', 2); E.judge(g, true); assert.equal(g.phase, 'guess'); assert.equal(g.left, 3);
});

t('숫자 + 1번까지, 다 쓰면 차례 넘김', () => {
  const g = E.create('n'); const me = g.turn;
  E.hint(g, '암호', 1);
  const mine = idx(g, me);
  E.contact(g, mine[0]); assert.equal(g.turn, me); assert.equal(g.tried, 1);
  E.contact(g, mine[1]); assert.equal(g.turn, E.other(me)); assert.equal(g.phase, 'hint');
});

t('최소 한 번은 골라야 멈출 수 있음', () => {
  const g = E.create('m'); E.hint(g, '암호', 2);
  assert.ok(E.stop(g).err);
  E.contact(g, idx(g, g.turn)[0]); assert.ok(E.stop(g).ok);
});

t('민간인·상대 요원이면 차례 넘김, 상대 요원은 상대 점수', () => {
  const g = E.create('c'); const me = g.turn, op = E.other(me);
  E.hint(g, '암호', 3);
  const before = E.leftOf(g, op);
  E.contact(g, idx(g, op)[0]);
  assert.equal(g.turn, op); assert.equal(E.leftOf(g, op), before - 1);
  E.hint(g, '다른', 2); E.contact(g, idx(g, 'C')[0]); assert.equal(g.turn, me);
});

t('암살자는 즉시 패배', () => {
  const g = E.create('a'); const me = g.turn;
  E.hint(g, '암호', 2); E.contact(g, g.key.indexOf('A'));
  assert.equal(g.winner, E.other(me)); assert.equal(g.phase, 'over');
});

t('자기 요원 모두 찾으면 승리, 상대가 마지막을 찾아 줘도 승리', () => {
  const g = E.create('w'); const me = g.turn, op = E.other(me);
  E.hint(g, '암호', 9);
  for (const i of idx(g, me)) { if (g.winner) break; E.contact(g, i); }
  assert.equal(g.winner, me);
  const h = E.create('w2'); const a = h.turn, b = E.other(a);
  for (const i of idx(h, b).slice(0, -1)) { h.open[i] = true; }
  E.hint(h, '암호', 1); E.contact(h, idx(h, b)[0]);
  assert.equal(h.winner, b);
});

t('반칙: 차례 넘김 → 상대 팀장 보너스 접선 → 암호 차례', () => {
  const g = E.create('f'); const me = g.turn, op = E.other(me);
  E.foul(g); assert.equal(g.turn, op); assert.equal(g.phase, 'penalty');
  assert.ok(E.penalty(g, idx(g, me)[0]).err);
  E.penalty(g, idx(g, op)[0]); assert.equal(g.phase, 'hint'); assert.equal(g.turn, op);
});

t('시간 초과: 암호·고르기 모두 차례 넘김, 보너스는 자동', () => {
  const g = E.create('t'); const me = g.turn;
  E.timeout(g); assert.equal(g.turn, E.other(me));
  E.hint(g, '암호', 2); E.timeout(g); assert.equal(g.turn, me);
  E.foul(g); const op = g.turn; E.timeout(g); assert.equal(g.phase, 'hint'); assert.equal(E.leftOf(g, op), E.totalOf(g, op) - 1);
});

t('가리기: 팀장이 아니면 안 뒤집힌 카드 정체와 시드가 없음', () => {
  const g = E.create('k'); E.hint(g, '암호', 1); E.contact(g, idx(g, g.turn)[0]);
  const v = E.mask(g, false);
  assert.equal(v.seed, undefined);
  v.key.forEach((k, i) => assert.equal(k === null, !g.open[i]));
  assert.deepEqual(E.mask(g, true).key, g.key);
});

console.log(`engine: ${n} ok`);
