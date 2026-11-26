// 방 흐름과 정보 유출 검사. node test/flow.test.js
// 사람 여섯이 들어와 팀을 나누고 끝까지 한 판 한다. 그동안 각자에게 보낸 화면을 모두 모아,
// 팀장이 아닌 사람에게 뒤집히지 않은 카드의 정체가 한 번이라도 갔는지 본다.
import assert from 'node:assert/strict';
import { RoomCore, LOBBY_GRACE, HOST_GRACE } from '../src/core.js';

let n = 0;
const t = (name, fn) => { fn(); n++; console.log('  ok', name); };

function room() {
  let now = 1_000_000;
  const core = RoomCore.fresh('TEST', now);
  const ids = {};
  for (const nm of ['방장', '가', '나', '다', '라', '마']) ids[nm] = core.join(null, null, nm, now).pid;
  const online = new Set(Object.values(ids));
  const sent = [];
  const views = () => { for (const pid of Object.values(ids)) sent.push({ pid, v: JSON.parse(JSON.stringify(core.view(pid, online, now))) }); };
  const send = (nm, m) => { const r = core.msg(ids[nm], m, now); if (r.changed) views(); return r; };
  return { core, ids, send, sent, views, online, tickTo: ms => { now += ms; return core.tick(now); }, get now() { return now; } };
}

function seat(R) {
  const { send } = R;
  send('방장', { t: 'team', team: 'R' }); send('방장', { t: 'cap' });
  send('가', { t: 'team', team: 'R' }); send('나', { t: 'team', team: 'R' });
  send('다', { t: 'team', team: 'B' }); send('다', { t: 'cap' });
  send('라', { t: 'team', team: 'B' }); send('마', { t: 'team', team: 'B' });
}

t('준비 안 되면 시작 거절, 되면 시작', () => {
  const R = room();
  assert.ok(R.send('방장', { t: 'start' }).err);
  seat(R);
  assert.ok(R.send('가', { t: 'start' }).err, '방장만 시작');
  assert.ok(R.send('방장', { t: 'start' }).changed);
  assert.equal(R.core.s.phase, 'playing');
});

t('한 판 끝까지 + 유출 없음', () => {
  const R = room(); seat(R); R.send('방장', { t: 'start' });
  const g = () => R.core.s.game;
  const nameOf = { R: { cap: '방장', guess: '가' }, B: { cap: '다', guess: '라' } };
  let guard = 0;
  while (R.core.s.phase === 'playing' && guard++ < 200) {
    const team = g().turn, who = nameOf[team];
    if (g().phase === 'hint') {
      // 안 되는 사람이 보내면 거절
      assert.ok(R.send(who.guess, { t: 'act', a: 'hint', w: '테스트', n: 2 }).err);
      R.send(who.cap, { t: 'act', a: 'hint', w: '암호' + guard, n: 2 });
    } else if (g().phase === 'guess') {
      assert.ok(R.send(who.cap, { t: 'act', a: 'contact', i: 0 }).err, '팀장은 못 고름');
      const i = g().key.findIndex((k, j) => !g().open[j] && k !== 'A');
      R.send(who.guess, { t: 'act', a: 'mark', i });
      R.send(who.guess, { t: 'act', a: 'contact', i });
    } else break;
  }
  assert.equal(R.core.s.phase, 'over');
  assert.ok(R.core.s.last.winner);
  const caps = new Set([R.ids['방장'], R.ids['다']]);
  let leaks = 0;
  for (const { pid, v } of R.sent) {
    if (!v.game) continue;
    assert.equal(v.game.seed, undefined, '시드는 아무에게도 안 감');
    if (v.phase === 'over' || caps.has(pid)) continue;
    v.game.key.forEach((k, i) => { if (k !== null && !v.game.open[i]) leaks++; });
  }
  assert.equal(leaks, 0, '팀장이 아닌 사람에게 카드 정체가 샜음');
});

t('반칙 → 상대 팀장 보너스 접선', () => {
  const R = room(); seat(R); R.send('방장', { t: 'start' });
  const g = R.core.s.game, first = g.turn, op = first === 'R' ? 'B' : 'R';
  const opCap = op === 'R' ? '방장' : '다', opGuess = op === 'R' ? '가' : '라';
  assert.ok(R.send(opGuess, { t: 'act', a: 'foul' }).err, '요원은 반칙 선언 못 함');
  R.send(opCap, { t: 'act', a: 'foul' });
  assert.equal(g.phase, 'penalty'); assert.equal(g.turn, op);
  R.send(opCap, { t: 'act', a: 'penaltyAuto' });
  assert.equal(g.phase, 'hint');
});

t('애매한 암호는 상대 팀장 판정, 판정 전에는 요원에게 낱말이 안 보임', () => {
  const R = room(); seat(R); R.send('방장', { t: 'start' });
  const g = R.core.s.game; g.words[3] = '낙동강물';
  const cap = g.turn === 'R' ? '방장' : '다', opCap = g.turn === 'R' ? '다' : '방장', guess = g.turn === 'R' ? '가' : '라';
  R.send(cap, { t: 'act', a: 'hint', w: '낙동', n: 1 });
  assert.ok(g.pending);
  const gv = R.core.view(R.ids[guess], R.online, R.now).game;
  assert.deepEqual(gv.pending, { waiting: true });
  assert.ok(R.send(guess, { t: 'act', a: 'judge', yes: true }).err);
  R.send(opCap, { t: 'act', a: 'judge', yes: true });
  assert.equal(g.phase, 'guess');
});

t('채팅: 꺼짐 · 팀장 금지 · 속도 제한', () => {
  const R = room(); seat(R);
  assert.ok(R.send('가', { t: 'chat', x: '안녕' }).chat);
  assert.ok(R.send('가', { t: 'chat', x: '또' }).err, '너무 빠름');
  R.send('방장', { t: 'cfg', cfg: { chat: false } });
  R.tickTo(1000);
  assert.ok(R.send('나', { t: 'chat', x: 'x' }).err);
  R.send('방장', { t: 'cfg', cfg: { chat: true } });
  R.send('방장', { t: 'start' });
  R.tickTo(1000);
  assert.ok(R.send('다', { t: 'chat', x: '힌트' }).err, '게임 중 팀장 채팅 금지');
  assert.ok(R.send('라', { t: 'chat', x: '이거?' }).chat);
});

t('제한 시간이 지나면 차례 넘김', () => {
  const R = room(); seat(R);
  R.send('방장', { t: 'cfg', cfg: { timer: 60 } });
  R.send('방장', { t: 'start' });
  const first = R.core.s.game.turn;
  assert.ok(R.core.s.deadline > R.now);
  R.tickTo(61_000);
  assert.notEqual(R.core.s.game.turn, first);
});

t('대기실에서 끊기면 잠시 뒤 자리 정리, 방장은 넘어감', () => {
  const R = room();
  R.core.offline(R.ids['방장'], R.now);
  R.tickTo(LOBBY_GRACE - 1000); assert.ok(R.core.get(R.ids['방장']));
  R.tickTo(2000); assert.equal(R.core.get(R.ids['방장']), undefined);
  assert.notEqual(R.core.s.host, R.ids['방장']);
});

t('게임 중 끊긴 사람은 자리를 지키고, 같은 토큰으로 돌아옴', () => {
  const R = room(); seat(R); R.send('방장', { t: 'start' });
  const p = R.core.get(R.ids['가']);
  R.core.offline(p.pid, R.now); R.tickTo(HOST_GRACE * 2);
  assert.ok(R.core.get(p.pid));
  const back = R.core.join(p.pid, p.token, '가', R.now);
  assert.ok(back.resumed); assert.equal(p.off, 0);
  const fake = R.core.join(p.pid, 'wrong', '가짜', R.now);
  assert.notEqual(fake.pid, p.pid, '토큰이 틀리면 남의 자리를 못 가져감');
});

t('한 판 더: 지난 판 정리 + 팀장 돌리기', () => {
  const R = room(); seat(R); R.send('방장', { t: 'start' });
  R.core.s.game.key.forEach(() => {});
  R.send(R.core.s.game.turn === 'R' ? '방장' : '다', { t: 'act', a: 'hint', w: '끝', n: 1 });
  const guess = R.core.s.game.turn === 'R' ? '가' : '라';
  R.send(guess, { t: 'act', a: 'contact', i: R.core.s.game.key.indexOf('A') });
  assert.equal(R.core.s.phase, 'over');
  R.send('방장', { t: 'again', rotate: true });
  assert.equal(R.core.s.phase, 'lobby'); assert.equal(R.core.s.game, null);
  assert.equal(R.core.get(R.ids['방장']).cap, false);
});

t('방장이 사람을 다른 팀으로 옮김, 게임 중 팀장은 못 옮김', () => {
  const R = room(); seat(R);
  assert.ok(R.send('가', { t: 'move', pid: R.ids['나'], team: 'B' }).err, '방장만');
  R.send('방장', { t: 'move', pid: R.ids['나'], team: 'B' });
  assert.equal(R.core.get(R.ids['나']).team, 'B');
  R.send('방장', { t: 'start' });
  assert.ok(R.send('방장', { t: 'move', pid: R.ids['다'], team: 'R' }).err);
});

console.log(`flow: ${n} ok`);
