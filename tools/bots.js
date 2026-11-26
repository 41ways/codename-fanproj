// 시험용 봇. 방에 들어가 비어 있는 자리(팀장·요원)를 채우고 제 차례가 오면 알아서 둔다.
//   node tools/bots.js CODE [주소=ws://localhost:8787] [몇 명=3]
// 팀장 봇은 아무 낱말로 암호 1을 보내고, 요원 봇은 아직 안 뒤집힌 카드 하나를 제안했다가 접선한다.
const [code, base = 'ws://localhost:8787', count = '3'] = process.argv.slice(2);
if (!code) { console.log('사용법: node tools/bots.js CODE [ws://localhost:8787] [3]'); process.exit(1); }
const NAMES = ['봇하나', '봇둘', '봇셋', '봇넷', '봇다섯'];
const HINTS = ['동물', '여행', '음식', '바다', '학교', '도시', '겨울', '놀이', '무기', '하늘'];

function bot(name, i) {
  const ws = new WebSocket(`${base}/ws?code=${code}&name=${encodeURIComponent(name)}`);
  let me = null, st = null, timer = null;
  const send = m => ws.readyState === 1 && ws.send(JSON.stringify(m));

  // 언제나 가장 최근 상태를 보고 한 수만 둔다
  function think() {
    timer = null;
    if (!st) return;
    const p = st.players.find(x => x.pid === me); if (!p) return;
    if (st.phase === 'lobby') {
      const n = t => st.players.filter(x => x.team === t).length;
      if (!p.team) return send({ t: 'team', team: n('R') <= n('B') ? 'R' : 'B' });
      if (!p.cap && !st.players.some(x => x.team === p.team && x.cap) && n(p.team) >= 2) return send({ t: 'cap' });
      return;
    }
    const g = st.game; if (st.phase !== 'playing' || !g || g.turn !== p.team) return;
    if (p.cap && g.phase === 'hint' && !g.pending) return send({ t: 'act', a: 'hint', w: HINTS[Math.floor(Math.random() * HINTS.length)] + Math.floor(Math.random() * 99), n: 1 });
    if (p.cap && g.phase === 'penalty') return send({ t: 'act', a: 'penaltyAuto' });
    if (!p.cap && g.phase === 'guess') {
      const free = g.words.map((_, j) => j).filter(j => !g.open[j]);
      const mine = g.marks[me];
      if (mine !== undefined && !g.open[mine]) return send({ t: 'act', a: 'contact', i: mine });
      if (g.tried >= 1 && Math.random() < .4) return send({ t: 'act', a: 'stop' });
      return send({ t: 'act', a: 'mark', i: free[Math.floor(Math.random() * free.length)] });
    }
  }
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.t === 'welcome') me = m.pid;
    if (m.t === 'err') console.log(name, '→', m.msg);
    if (m.t !== 'state') return;
    st = m;
    if (!timer) timer = setTimeout(think, 700 + Math.random() * 600 + i * 120);
  };
  ws.onclose = () => console.log(name, '나감');
}
for (let i = 0; i < Number(count); i++) bot(NAMES[i], i);
