/**
 * 접선 — 방 하나의 살림살이.
 *
 * 입출력이 없는 순수한 클래스다. Durable Object(src/room.js)와 로컬 Node 서버(server.js)가
 * 같은 코드를 쓰고, 테스트(test/*.js)도 이걸 바로 부른다.
 *
 *   join / offline / leave   사람 드나들기
 *   msg(pid, m, now)          손님이 보낸 요청 하나 처리 → { changed, err, kick }
 *   tick(now)                 제한 시간, 끊긴 사람 정리
 *   view(pid, online, now)    그 사람에게 보낼 화면. 팀장이 아니면 카드 정체를 지운다
 */
import * as E from '../public/engine.js';
import { WORDS, parseCustom } from '../public/words.js';

export const LOBBY_GRACE = 30_000;     // 대기실에서 끊긴 사람의 자리를 이만큼 남겨 둔다 (새로고침 대비)
export const HOST_GRACE = 60_000;      // 방장이 이만큼 끊겨 있으면 다른 사람에게 넘긴다
export const ROOM_TTL = 30 * 60_000;   // 모두 끊긴 채 이만큼 지나면 방을 지운다
export const MAX_SEATS = 16;
export const MAX_ALL = 24;             // 관전 포함
const CHAT_KEEP = 80;
const CHAT_BURST_N = 5, CHAT_BURST_MS = 3000, CHAT_BAN_MS = 10000; // 3초 안에 5개면 10초 채팅 금지
const FOUL_EXPLAIN_MS = 30_000, FOUL_VOTE_MS = 20_000; // 반칙 신고: 팀장 해명 30초, 투표 20초
const TIMERS = [0, 60, 90, 120, 180];
const PACKS = ['basic', 'custom', 'mix'];
const ALPHA = 'abcdefghijkmnpqrstuvwxyz23456789';
const rid = (n = 10) => Array.from({ length: n }, () => ALPHA[Math.floor(Math.random() * ALPHA.length)]).join('');
const cleanName = s => String(s || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 12);

export class RoomCore {
  constructor(s) { this.s = s; }

  static fresh(code, now = Date.now()) {
    return new RoomCore({
      code, title: '', host: null, phase: 'lobby',
      cfg: { chat: true, capMute: true, timer: 0, priv: false, pack: 'basic', custom: '' },
      players: [], game: null, chat: [], deadline: 0, round: 0, seq: 0,
      last: null, created: now, emptyAt: now, lastChat: {},
    });
  }

  get(pid) { return this.s.players.find(p => p.pid === pid); }
  get free() { return !this.s.players.length; }
  sys(x, now) { this.push({ pid: null, name: '', team: '', x, sys: true }, now); }
  push(m, now) {
    this.s.chat.push({ id: ++this.s.seq, t: now, ...m });
    if (this.s.chat.length > CHAT_KEEP) this.s.chat.splice(0, this.s.chat.length - CHAT_KEEP);
  }

  /* ───────── 드나들기 ───────── */
  join(pid, token, name, now = Date.now()) {
    const s = this.s;
    let p = pid && this.get(pid);
    if (p && p.token === token) {               // 새로고침·재접속
      p.off = 0;
      const n = cleanName(name);
      if (n && s.phase !== 'playing') p.name = this.uniqueName(n, p.pid);
      return { pid: p.pid, token: p.token, resumed: true };
    }
    if (s.players.length >= MAX_ALL) return { err: '방이 꽉 찼어요.' };
    const nm = this.uniqueName(cleanName(name) || '요원' + Math.floor(Math.random() * 90 + 10));
    p = { pid: p || !pid ? 'p' + rid(8) : String(pid).slice(0, 24), token: rid(16), name: nm, team: '', cap: false, at: now, off: 0 };
    s.players.push(p);
    if (!s.host || !this.get(s.host)) s.host = p.pid;
    if (!s.title) s.title = `${nm}의 작전실`;
    this.sys(`${nm} 님이 들어왔어요`, now);
    return { pid: p.pid, token: p.token };
  }

  uniqueName(n, self) {
    const taken = new Set(this.s.players.filter(p => p.pid !== self).map(p => p.name));
    if (!taken.has(n)) return n;
    for (let i = 2; i < 99; i++) if (!taken.has(n + i)) return n + i;
    return n + rid(2);
  }

  offline(pid, now = Date.now()) { const p = this.get(pid); if (p && !p.off) p.off = now; }

  leave(pid, now = Date.now(), why = '나갔어요') {
    const s = this.s, i = s.players.findIndex(p => p.pid === pid);
    if (i < 0) return false;
    const [p] = s.players.splice(i, 1);
    this.sys(`${p.name} 님이 ${why}`, now);
    if (s.game && s.game.marks) delete s.game.marks[pid];
    if (s.host === pid) this.pickHost();
    return true;
  }

  pickHost() {
    const s = this.s;
    const next = s.players.find(p => !p.off) || s.players[0];
    s.host = next ? next.pid : null;
  }

  /* ───────── 시간 ───────── */
  tick(now = Date.now()) {
    const s = this.s;
    let changed = false;
    if (s.phase !== 'playing') {
      for (const p of s.players.slice()) {
        if (p.off && now - p.off >= LOBBY_GRACE) { this.leave(p.pid, now, '나갔어요'); changed = true; }
      }
    }
    const h = this.get(s.host);
    if (h && h.off && now - h.off >= HOST_GRACE && s.players.some(p => !p.off)) {
      s.host = s.players.find(p => !p.off).pid;
      this.sys(`방장이 ${this.get(s.host).name} 님에게 넘어갔어요`, now);
      changed = true;
    }
    const fg = s.phase === 'playing' && s.game && s.game.foul;
    if (fg) {
      if (now >= fg.until) { if (fg.step === 'explain') this.foulVote(now, ''); else this.foulCheck(now, true); changed = true; }
      else if (fg.step === 'vote' && this.foulCheck(now)) changed = true; // 투표자가 나가서 결과가 정해졌을 수 있다
    }
    if (s.phase === 'playing' && s.deadline && now >= s.deadline && s.game) {
      E.timeout(s.game);
      this.after(now);
      changed = true;
    }
    if (s.players.some(p => !p.off)) s.emptyAt = 0; else if (!s.emptyAt) s.emptyAt = now;
    return changed;
  }

  nextAlarm(now = Date.now()) {
    const s = this.s, t = [];
    if (s.phase === 'playing' && s.deadline) t.push(s.deadline);
    if (s.phase === 'playing' && s.game && s.game.foul) t.push(s.game.foul.until);
    for (const p of s.players) if (p.off) {
      if (s.phase !== 'playing') t.push(p.off + LOBBY_GRACE);
      if (p.pid === s.host) t.push(p.off + HOST_GRACE);
    }
    if (!s.players.some(p => !p.off)) t.push((s.emptyAt || now) + ROOM_TTL);
    const next = t.filter(x => x > 0);
    return next.length ? Math.max(now + 250, Math.min(...next)) : 0;
  }

  dead(now = Date.now()) { const s = this.s; return !s.players.some(p => !p.off) && s.emptyAt && now - s.emptyAt >= ROOM_TTL; }

  // 판이 바뀐 뒤 마무리: 제한 시간 다시 걸고, 끝났으면 정리
  after(now) {
    const s = this.s, g = s.game;
    if (g.winner) {
      s.phase = 'over'; s.deadline = 0;
      s.last = { winner: g.winner, reason: g.reason };
      return;
    }
    const key = g.turnNo + ':' + g.phase;
    if (key !== s.phaseKey) { s.phaseKey = key; s.deadline = s.cfg.timer ? now + s.cfg.timer * 1000 : 0; }
  }

  /* ───────── 요청 ───────── */
  msg(pid, m, now = Date.now()) {
    const s = this.s, p = this.get(pid);
    if (!p || !m || typeof m.t !== 'string') return { err: '방에 없는 사람이에요.' };
    const host = s.host === pid;
    const pre = s.phase === 'lobby' || s.phase === 'over';
    const no = err => ({ err });

    switch (m.t) {
      case 'name': {
        if (s.phase === 'playing') return no('게임 중에는 이름을 바꿀 수 없어요.');
        const n = cleanName(m.name); if (!n) return no('이름을 적어 주세요.');
        p.name = this.uniqueName(n, pid); return { changed: true };
      }
      case 'team': {
        const t = ['R', 'B', ''].includes(m.team) ? m.team : null;
        if (t === null) return no('없는 팀이에요.');
        if (s.phase === 'playing' && p.cap) return no('게임 중에는 팀장이 팀을 옮길 수 없어요.');
        if (t && s.players.filter(x => x.team).length >= MAX_SEATS && !p.team) return no('자리가 꽉 찼어요. 관전으로 남아 주세요.');
        p.team = t; if (pre || !t) p.cap = false;
        return { changed: true };
      }
      case 'cap': {
        if (!pre) return no('팀장은 게임 전에 정해요.');
        if (!p.team) return no('먼저 팀을 골라 주세요.');
        for (const x of s.players) if (x.team === p.team) x.cap = false;
        p.cap = m.on !== false; return { changed: true };
      }
      case 'capset': {
        if (!host) return no('방장만 할 수 있어요.');
        const x = this.get(m.pid); if (!x || !x.team) return no('팀에 있는 사람만 팀장이 될 수 있어요.');
        for (const y of s.players) if (y.team === x.team) y.cap = false;
        x.cap = true;
        if (s.phase === 'playing') this.sys(`${x.name} 님이 ${E.TEAM[x.team].name} 팀장이 됐어요`, now);
        return { changed: true };
      }
      case 'cfg': {
        if (!host) return no('방장만 바꿀 수 있어요.');
        const c = m.cfg || {}, cfg = s.cfg;
        if ('chat' in c) cfg.chat = !!c.chat;
        if ('capMute' in c) cfg.capMute = !!c.capMute;
        if ('priv' in c) cfg.priv = !!c.priv;
        if ('timer' in c && TIMERS.includes(Number(c.timer))) cfg.timer = Number(c.timer);
        if ('pack' in c && PACKS.includes(c.pack)) cfg.pack = c.pack;
        if ('custom' in c) cfg.custom = String(c.custom || '').slice(0, 3000);
        if ('title' in c) { const t = String(c.title || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 20); if (t) s.title = t; }
        if (s.phase === 'playing' && 'timer' in c) { s.phaseKey = ''; this.after(now); }
        return { changed: true };
      }
      case 'auto': {
        if (!host || !pre) return no('방장이 게임 전에만 할 수 있어요.');
        const list = E.shuffle(s.players.filter(x => !x.off).slice(0, MAX_SEATS), Math.random);
        list.forEach((x, i) => { x.team = i % 2 ? 'B' : 'R'; x.cap = i < 2; });
        return { changed: true };
      }
      case 'move': {
        if (!host) return no('방장만 옮길 수 있어요.');
        const x = this.get(m.pid), t = ['R', 'B', ''].includes(m.team) ? m.team : null;
        if (!x || t === null) return no('옮길 수 없어요.');
        if (s.phase === 'playing' && x.cap) return no('게임 중에는 팀장을 옮길 수 없어요.');
        x.team = t; x.cap = false;
        return { changed: true };
      }
      case 'kick': {
        if (!host) return no('방장만 내보낼 수 있어요.');
        if (m.pid === pid) return no('자기 자신은 내보낼 수 없어요.');
        if (!this.leave(m.pid, now, '내보내졌어요')) return no('없는 사람이에요.');
        return { changed: true, kick: [m.pid] };
      }
      case 'host': {
        if (!host) return no('방장만 넘길 수 있어요.');
        const x = this.get(m.pid); if (!x) return no('없는 사람이에요.');
        s.host = x.pid; this.sys(`방장이 ${x.name} 님에게 넘어갔어요`, now);
        return { changed: true };
      }
      case 'start': {
        if (!host || !pre) return no('방장이 게임 전에만 시작할 수 있어요.');
        const why = this.notReady(); if (why) return no(why);
        let pool = WORDS;
        const mine = parseCustom(s.cfg.custom);
        if (s.cfg.pack === 'custom') { if (mine.length < 25) return no(`직접 넣은 낱말이 ${mine.length}개예요. 25개 이상 필요해요.`); pool = mine; }
        if (s.cfg.pack === 'mix') {
          if (!mine.length) return no('섞을 낱말을 하나 이상 넣어 주세요.');
          const r = Math.random;
          const own = E.shuffle(mine, r).slice(0, 12);
          pool = own.concat(E.shuffle(WORDS.filter(w => !own.includes(w)), r).slice(0, 25 - own.length));
        }
        s.round += 1;
        s.game = E.create(`${s.code}:${s.round}:${rid(6)}`, pool);
        s.phase = 'playing'; s.phaseKey = ''; s.last = null;
        this.after(now);
        this.sys(`작전 시작! ${E.TEAM[s.game.first].name}이 먼저 갑니다`, now);
        return { changed: true, fx: 'start' };
      }
      case 'end': {
        if (!host || s.phase !== 'playing') return no('방장이 게임 중에만 끝낼 수 있어요.');
        s.phase = 'lobby'; s.game = null; s.deadline = 0;
        this.sys('방장이 게임을 끝냈어요', now);
        return { changed: true };
      }
      case 'again': {
        if (!host || s.phase !== 'over') return no('방장이 게임이 끝난 뒤에 할 수 있어요.');
        if (m.rotate) for (const t of ['R', 'B']) {
          const team = s.players.filter(x => x.team === t).sort((a, b) => a.at - b.at);
          if (team.length < 2) continue;
          const i = team.findIndex(x => x.cap);
          team.forEach(x => (x.cap = false));
          team[(i + 1) % team.length].cap = true;
        }
        s.phase = 'lobby'; s.game = null; s.deadline = 0;
        return { changed: true };
      }
      case 'chat': {
        if (!s.cfg.chat) return no('방장이 채팅을 꺼 두었어요.');
        if (s.phase === 'playing' && s.cfg.capMute && p.cap) return no('게임 중에는 팀장이 채팅할 수 없어요.');
        const x = String(m.x || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 200);
        if (!x) return no('');
        const ban = (s.chatBan ||= {});
        if (now < (ban[pid] || 0)) return no(`도배 방지로 ${Math.ceil((ban[pid] - now) / 1000)}초 동안 채팅할 수 없어요.`);
        if (now - (s.lastChat[pid] || 0) < 400) return no('조금 천천히 보내 주세요.');
        s.lastChat[pid] = now;
        this.push({ pid, name: p.name, team: p.team, x }, now);
        // 3초 안에 5개째를 보내면 그 말까지는 올리고 10초 동안 막는다
        const times = (s.chatTimes ||= {});
        times[pid] = (times[pid] || []).filter(t => now - t < CHAT_BURST_MS).concat(now);
        if (times[pid].length >= CHAT_BURST_N) { ban[pid] = now + CHAT_BAN_MS; delete times[pid]; this.sys(`${p.name} 님은 도배 방지로 10초 동안 채팅이 막혔어요`, now); }
        return { changed: true, chat: true };
      }
      case 'act': return this.act(p, m, now);
      default: return no('알 수 없는 요청이에요.');
    }
  }

  notReady() {
    const s = this.s, need = [];
    for (const t of ['R', 'B']) {
      const team = s.players.filter(x => x.team === t);
      if (!team.some(x => x.cap)) need.push(`${E.TEAM[t].name} 팀장`);
      if (!team.some(x => !x.cap)) need.push(`${E.TEAM[t].name} 요원`);
    }
    return need.length ? `아직 필요해요: ${need.join(', ')}` : '';
  }

  // 요원이 둘 이상이면 최종 선택(접선·접선 중단)을 팀 차례마다 돌아가며 맡는다. 맡은 사람이 끊겨 있으면 누구나
  picker() {
    const s = this.s, g = s.game;
    if (!g || s.phase !== 'playing') return null;
    const ag = s.players.filter(x => x.team === g.turn && !x.cap).sort((a, b) => a.at - b.at);
    if (ag.length < 2) return null;
    const n = g.clues.filter(c => c.t === g.turn).length - (g.phase === 'hint' ? 0 : 1);
    const p = ag[Math.max(0, n) % ag.length];
    return p.off ? null : p.pid;
  }

  /* 반칙 신고 → 팀장 해명(빈칸이면 인정) → 투표. 신고당한 팀장과 관전자는 투표하지 않는다 */
  voters() {
    const g = this.s.game, f = g && g.foul;
    return f ? this.s.players.filter(x => x.team && !x.off && x.pid !== f.cap) : [];
  }
  foulVote(now, text) {
    const f = this.s.game.foul;
    f.step = 'vote'; f.text = text; f.until = now + FOUL_VOTE_MS;
    this.foulCheck(now);
  }
  // 과반이 나오거나 모두 냈거나 시간이 끝나면 결정. 동점이면 반칙 아님
  foulCheck(now, timeUp = false) {
    const f = this.s.game && this.s.game.foul;
    if (!f || f.step !== 'vote') return false;
    const vs = this.voters(), n = vs.length;
    let y = 0, no = 0;
    for (const v of vs) { if (f.votes[v.pid] === true) y++; else if (f.votes[v.pid] === false) no++; }
    if (!(y * 2 > n || no * 2 >= n || y + no >= n || timeUp)) return false;
    this.foulEnd(y > no, now, `투표 ${y}:${no} — ${y > no ? '반칙으로 인정됐어요' : '반칙이 아니에요'}`);
    return true;
  }
  foulEnd(yes, now, why) {
    const s = this.s, g = s.game, f = g.foul;
    g.foul = null;
    this.sys(why, now);
    if (yes) E.foul(g);
    else if (f.left) s.deadline = now + f.left; // 반칙이 아니면 멈췄던 시간을 이어서
    this.after(now);
  }

  act(p, m, now) {
    const s = this.s, g = s.game;
    if (s.phase !== 'playing' || !g) return { err: '게임 중이 아니에요.' };
    const mine = p.team === g.turn;
    const isCapTurn = p.cap && mine;
    const isGuesser = !p.cap && mine;
    const host = s.host === p.pid;
    const pick = this.picker();
    if (g.foul && m.a !== 'explain' && m.a !== 'vote') return { err: '반칙 판정이 끝날 때까지 기다려 주세요.' };
    let r;
    switch (m.a) {
      case 'hint':
        if (!isCapTurn) return { err: '지금 차례 팀장만 암호를 보낼 수 있어요.' };
        r = E.hint(g, m.w, m.n); break;
      case 'cancel':
        if (!isCapTurn || !g.pending) return { err: '취소할 암호가 없어요.' };
        g.pending = null; return { changed: true };
      case 'judge':
        if (!((p.cap && p.team && !mine) || host)) return { err: '상대 팀장이 판정해요.' };
        r = E.judge(g, !!m.yes); break;
      case 'mark': {
        if (!isGuesser || g.phase !== 'guess') return { err: '지금 차례 요원만 고를 수 있어요.' };
        const i = Number(m.i); if (!(i >= 0 && i < 25) || g.open[i]) return { err: '고를 수 없는 카드예요.' };
        if (g.marks[p.pid] === i) delete g.marks[p.pid]; else g.marks[p.pid] = i;
        return { changed: true };
      }
      case 'contact':
        if (!isGuesser) return { err: '지금 차례 요원만 고를 수 있어요.' };
        if (pick && pick !== p.pid) return { err: `이번 최종 선택은 ${this.get(pick).name} 님이 해요. 카드를 눌러 제안해 주세요.` };
        r = E.contact(g, Number(m.i)); break;
      case 'stop':
        if (!isGuesser) return { err: '지금 차례 요원만 멈출 수 있어요.' };
        if (pick && pick !== p.pid) return { err: `접선 중단은 ${this.get(pick).name} 님이 정해요.` };
        r = E.stop(g); break;
      case 'foul': {
        if (!((p.cap && p.team && !mine) || host)) return { err: '상대 팀장이나 방장만 반칙을 선언할 수 있어요.' };
        if (g.phase !== 'hint' && g.phase !== 'guess') return { err: '지금은 반칙을 선언할 수 없어요.' };
        const cap = s.players.find(x => x.team === g.turn && x.cap);
        g.foul = { by: p.pid, byName: p.name, team: g.turn, cap: cap ? cap.pid : null, capName: cap ? cap.name : '', step: 'explain', text: '', votes: {}, until: now + FOUL_EXPLAIN_MS, left: s.deadline ? Math.max(0, s.deadline - now) : 0 };
        s.deadline = 0; // 판정하는 동안 제한 시간은 멈춘다
        this.sys(`${p.name} 님이 ${E.TEAM[g.turn].name} 팀장 반칙을 신고했어요. 해명을 듣고 투표해요`, now);
        if (!cap || cap.off) this.foulVote(now, '');
        return { changed: true, fx: 'foul' };
      }
      case 'explain': {
        const f = g.foul;
        if (!f || f.step !== 'explain' || f.cap !== p.pid) return { err: '해명할 차례가 아니에요.' };
        const x = String(m.x || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 120);
        if (!x) { this.foulEnd(true, now, `${p.name} 팀장이 반칙을 인정했어요`); return { changed: true, fx: 'foul' }; }
        this.sys(`${p.name} 팀장 해명: ${x}`, now);
        this.foulVote(now, x);
        return { changed: true };
      }
      case 'vote': {
        const f = g.foul;
        if (!f || f.step !== 'vote') return { err: '투표 중이 아니에요.' };
        if (!this.voters().some(x => x.pid === p.pid)) return { err: '이번 투표에는 참여할 수 없어요.' };
        f.votes[p.pid] = !!m.yes;
        this.foulCheck(now);
        return { changed: true };
      }
      case 'penalty':
        if (!isCapTurn) return { err: '보너스 접선은 팀장이 골라요.' };
        r = E.penalty(g, Number(m.i)); break;
      case 'penaltyAuto':
        if (!isCapTurn) return { err: '보너스 접선은 팀장이 골라요.' };
        r = E.penaltyAuto(g); break;
      default: return { err: '알 수 없는 동작이에요.' };
    }
    if (r.err) return { err: r.err };
    this.after(now);
    return { changed: true, fx: r.k ? 'flip:' + r.k : m.a };
  }

  /* ───────── 보여 주기 ───────── */
  view(pid, online = new Set(), now = Date.now()) {
    const s = this.s, me = this.get(pid);
    const seeKey = !!(me && me.cap && me.team);
    let game = null;
    if (s.game) {
      game = E.mask(s.game, seeKey && s.phase === 'playing');
      if (game.pending && !(me && (me.cap || s.host === pid))) game.pending = { waiting: true };
    }
    return {
      t: 'state', code: s.code, title: s.title, host: s.host, me: pid, phase: s.phase,
      cfg: { ...s.cfg, custom: s.host === pid ? s.cfg.custom : undefined, customCount: parseCustom(s.cfg.custom).length },
      players: s.players.map(x => ({ pid: x.pid, name: x.name, team: x.team, cap: x.cap, on: online.has(x.pid) && !x.off })),
      game, chat: s.chat.slice(-60), deadline: s.deadline, now, picker: this.picker(),
      chatBan: (s.chatBan && s.chatBan[pid] > now) ? s.chatBan[pid] : 0, round: s.round, last: s.last,
      ready: this.notReady(),
    };
  }

  summary(online = new Set()) {
    const s = this.s, h = this.get(s.host);
    return { code: s.code, title: s.title, n: s.players.filter(p => online.has(p.pid) && !p.off).length, max: MAX_SEATS, phase: s.phase, priv: s.cfg.priv, host: h ? h.name : '' };
  }
}
