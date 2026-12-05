// 접선 — 화면. 서버가 판을 결정하고, 화면은 받은 상태(state)를 그리기만 한다.
// 한 화면 모드에서는 같은 규칙 엔진(engine.js)을 화면 안에서 돌린다.
import * as E from './engine.js';
import { WORDS, parseCustom } from './words.js';

const $ = id => document.getElementById(id);
const app = $('app'), scene = $('scene'), layer = $('layer');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = (s) => ({ get: k => { try { return s.getItem(k); } catch { return null; } }, set: (k, v) => { try { v == null ? s.removeItem(k) : s.setItem(k, v); } catch {} } });
const LS = store(window.localStorage), SS = store(window.sessionStorage);
const EMBLEM = { R: '/img/emblem-red.webp', B: '/img/emblem-blue.webp' };
const imgFor = (k, i) => k === 'A' ? '/img/kill-1.webp' : k === 'C' ? `/img/civ-${(i % 2) + 1}.webp` : `/img/agent-${k === 'R' ? 'red' : 'blue'}-${(i % 2) + 1}.webp`;
const CODE_RE = /^[A-HJ-NP-Z2-9]{4}$/;
const cleanCode = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
// 받침에 맞춰 '이/가'
const iga = s => { const c = String(s).charCodeAt(String(s).length - 1); const has = c >= 0xAC00 && c <= 0xD7A3 ? (c - 0xAC00) % 28 > 0 : /[0-9LMNR]$/i.test(s) && !/[2459]$/.test(s); return s + (has ? '이' : '가'); };

const V = {
  screen: 'title', name: LS.get('jeopseon.name') || '',
  st: null, ws: null, code: null, retries: 0, leaving: false, fatal: false, ping: null,
  rooms: [], roomsTimer: null, offset: 0,
  drawer: false, unread: 0, lastChat: 0,
  local: null, hold: false, hideOver: false, flipSeen: '', sure: {},
  // 알림 방식: on 소리 / vib 진동만 / off 무음. 처음엔 진동(소리는 꺼진 채로 시작)
  sound: ['on', 'vib', 'off'].includes(LS.get('jeopseon.sound')) ? LS.get('jeopseon.sound') : LS.get('jeopseon.mute') === '0' ? 'on' : 'vib',
};

/* ───────── 소리 (처음엔 꺼짐) ───────── */
let AC;
const ac = () => (AC ||= new (window.AudioContext || window.webkitAudioContext)());
function tone(f, d = .12, type = 'sine', vol = .12, at = 0, to) {
  const c = ac(), t = c.currentTime + at, o = c.createOscillator(), g = c.createGain();
  o.type = type; o.frequency.setValueAtTime(f, t); if (to) o.frequency.exponentialRampToValueAtTime(to, t + d);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.0001, t + d);
  o.connect(g).connect(c.destination); o.start(t); o.stop(t + d + .02);
}
function noise(d = .08, vol = .1) {
  const c = ac(), b = c.createBuffer(1, c.sampleRate * d, c.sampleRate), x = b.getChannelData(0);
  for (let i = 0; i < x.length; i++) x[i] = (Math.random() * 2 - 1) * (1 - i / x.length);
  const s = c.createBufferSource(), g = c.createGain(); g.gain.value = vol; s.buffer = b; s.connect(g).connect(c.destination); s.start();
}
const SFX = {
  flip: () => noise(.09, .12),
  good: () => { tone(660, .12, 'triangle'); tone(990, .18, 'triangle', .12, .1); },
  bad: () => tone(330, .35, 'sawtooth', .07, 0, 140),
  civ: () => tone(420, .25, 'triangle', .1, 0, 300),
  kill: () => { tone(90, .8, 'sawtooth', .16, 0, 40); tone(140, .6, 'square', .06, .05, 70); },
  turn: () => tone(520, .1, 'sine', .1),
  radio: () => { tone(1400, .05, 'square', .04); tone(1400, .05, 'square', .04, .08); },
  chat: () => tone(1250, .05, 'sine', .05),
  win: () => [523, 659, 784, 1046].forEach((f, i) => tone(f, .22, 'triangle', .12, i * .12)),
  foul: () => { tone(880, .12, 'square', .06); tone(660, .2, 'square', .06, .12); },
  mine: () => { tone(784, .14, 'triangle', .13); tone(1175, .26, 'triangle', .13, .14); },
};
const play = n => { if (V.sound !== 'on') return; try { SFX[n](); } catch {} };
const SOUND = { on: ['🔊', '소리 켜짐 — 누르면 진동만'], vib: ['📳', '진동만 — 누르면 무음'], off: ['🔇', '무음 — 누르면 소리 켜기'] };
function setSound(m) {
  V.sound = m; LS.set('jeopseon.sound', m);
  const [ic, lb] = SOUND[m]; $('muteBtn').textContent = ic; $('muteBtn').setAttribute('aria-label', lb); $('muteBtn').title = lb;
}
$('muteBtn').onclick = () => {
  const m = { on: 'vib', vib: 'off', off: 'on' }[V.sound]; setSound(m);
  if (m === 'on') play('turn'); else if (m === 'vib') buzz([60]);
  toast({ on: '소리로 알려요', vib: '진동으로만 알려요 (지원하는 폰에서만)', off: '알림을 모두 껐어요' }[m]);
};
setSound(V.sound);
function buzz(p) { if (V.sound === 'off') return; try { navigator.vibrate && navigator.vibrate(p); } catch {} }
// 내가 뭔가 해야 하는 차례가 되면: 소리 모드는 소리+진동, 진동 모드는 진동만
function nudge() { play('mine'); buzz([120, 80, 120]); }

/* ───────── 알림 ───────── */
let toastT;
function toast(msg) { if (!msg) return; const t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), 3000); }
function flash(text, cls, sub) {
  const d = document.createElement('div'); d.className = 'flash ' + cls;
  d.innerHTML = (sub ? `<small>${esc(sub)}</small>` : '') + esc(text);
  document.body.appendChild(d); setTimeout(() => d.remove(), 1500);
}
// 차례 전환: 화면을 가로지르는 띠
function band(t) {
  play('turn');
  const d = document.createElement('div'); d.className = 'band ' + t; d.setAttribute('role', 'status');
  d.innerHTML = `<small>${t === 'R' ? 'RED' : 'BLUE'} TEAM · YOUR MOVE</small><b>${esc(E.TEAM[t].name)} 차례</b>`;
  document.body.appendChild(d); setTimeout(() => d.remove(), 1700);
}
function alarm() {
  const d = document.createElement('div'); d.className = 'alarm'; document.body.appendChild(d); setTimeout(() => d.remove(), 1700);
  const b = $('board'); if (b) { b.classList.remove('shake'); void b.offsetWidth; b.classList.add('shake'); }
}
// 무전 해독: 새 암호가 오면 글자가 잠깐 뒤섞였다가 맞춰진다
const GLYPH = '가나다라마바사아자차카타파하거너더러머버서어저처커터퍼허ABCDEFGHJKLMNPQRSTUVWXYZ0123456789#%&@';
function decode() {
  const m = app.querySelector('[data-decode]'); if (!m || m.dataset.decode === V.decoded) return;
  V.decoded = m.dataset.decode;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const el = m.querySelector('span'), want = el.textContent; let f = 0; const N = 14;
  m.classList.add('decoding');
  const t = setInterval(() => {
    f++; const keep = Math.floor(want.length * f / N);
    el.textContent = [...want].map((c, i) => i < keep ? c : GLYPH[Math.random() * GLYPH.length | 0]).join('');
    if (f >= N || !el.isConnected) { clearInterval(t); el.textContent = want; m.classList.remove('decoding'); }
  }, 45);
}

/* 다시 그려도 입력 중인 글자·커서·스크롤이 남도록 */
function paint(html, sceneCls) {
  const keep = {}, act = document.activeElement && document.activeElement.id;
  document.querySelectorAll('input[id], textarea[id]').forEach(el => (keep[el.id] = [el.value, el.selectionStart, el.selectionEnd]));
  const scroll = {};
  document.querySelectorAll('[data-keep-scroll]').forEach(el => (scroll[el.id] = [el.scrollTop, el.scrollHeight - el.scrollTop - el.clientHeight < 30]));
  const sy = scrollY, same = scene.className === 'scene ' + sceneCls; // 같은 화면을 다시 그릴 때는 보던 위치를 지킨다
  app.innerHTML = html;
  scene.className = 'scene ' + sceneCls;
  if (same && scrollY !== sy) scrollTo(0, sy);
  Object.entries(keep).forEach(([id, [v, a, b]]) => {
    const el = $(id); if (!el || el.dataset.fresh) return;
    el.value = v; if (id === act) { el.focus({ preventScroll: true }); try { el.setSelectionRange(a, b); } catch {} }
  });
  document.querySelectorAll('[data-keep-scroll]').forEach(el => {
    const s = scroll[el.id]; el.scrollTop = !s || s[1] ? el.scrollHeight : s[0];
  });
  decode();
}

/* ───────── 모달 ───────── */
function modal(html, onBind) {
  layer.innerHTML = `<div class="modal" id="modal"><div class="sheet" role="dialog" aria-modal="true">${html}</div></div>`;
  const m = $('modal');
  m.onclick = e => { if (e.target === m || e.target.closest('[data-close]')) closeModal(); };
  onBind && onBind(m);
  const f = m.querySelector('button, input'); f && f.focus();
}
function closeModal() { layer.innerHTML = ''; if (V.drawer) renderDrawer(); }
document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('modal')) closeModal(); });

const VIDEO = 'https://www.youtube.com/watch?v=pPYGAV8MtSM';
const videoLink = () => `<a class="vlink" href="${VIDEO}" target="_blank" rel="noopener noreferrer"><span class="vplay" aria-hidden="true"></span><span class="vtx"><b>설명 영상 보기</b><small>유튜브 · 새 탭에서 열려요</small></span></a>`;

function rulesHTML() {
  return `<h2>작전 규칙</h2>
    ${videoLink()}
    <div class="roles">
      <div class="role"><img src="/img/agent-red-1.webp" alt=""><b>빨간 요원</b>빨간 팀이 찾을 카드</div>
      <div class="role"><img src="/img/agent-blue-2.webp" alt=""><b>파란 요원</b>파란 팀이 찾을 카드</div>
      <div class="role"><img src="/img/civ-1.webp" alt=""><b>민간인</b>고르면 차례 끝</div>
      <div class="role"><img src="/img/kill-1.webp" alt=""><b>암살자</b>고르면 즉시 패배</div>
    </div>
    <h3>준비</h3>
    <ul>
      <li>빨간 팀과 파란 팀으로 나누고 팀마다 팀장을 한 명 정합니다. 팀장 화면에만 카드 정체가 보입니다.</li>
      <li>낱말 카드 25장이 깔립니다. 선공 팀은 요원 9명, 후공 팀은 8명. 민간인 7명과 암살자 1명이 섞여 있습니다.</li>
    </ul>
    <h3>암호 보내기 (팀장)</h3>
    <ul>
      <li>자기 차례에 <b>단어 하나와 숫자 하나</b>만 보냅니다. 「도시 2」는 우리 요원 둘이 도시와 관련 있다는 뜻입니다.</li>
      <li>판에 있는 낱말은 그대로든 일부로든 쓸 수 없습니다. 판에 '강'이 있으면 '낙동강'도 안 됩니다.</li>
      <li>뜻으로만 이어야 합니다. 카드 위치, 글자 수, 자음·모음으로 힌트를 주면 안 됩니다.</li>
      <li>판 낱말의 일부인 말처럼 애매한 암호는 상대 팀장이 인정해야 보낼 수 있습니다.</li>
    </ul>
    <h3>접선 (요원)</h3>
    <ul>
      <li>팀원끼리 상의해 카드를 고릅니다. 카드를 한 번 누르면 팀원에게 제안이 보이고, 한 번 더 누르면 뒤집힙니다. 요원이 여럿이면 최종 선택은 차례마다 돌아가며 한 사람이 맡습니다.</li>
      <li>우리 요원이면 계속 고르거나 멈출 수 있습니다. 한 차례에 <b>숫자 + 1번</b>까지, 최소 한 번은 골라야 합니다.</li>
      <li>민간인이나 상대 요원을 고르면 차례가 넘어갑니다. 상대 요원은 상대 팀 점수가 됩니다.</li>
      <li>암살자를 고른 팀은 즉시 집니다. 자기 요원과 먼저 모두 접선한 팀이 이깁니다.</li>
      <li>팀장은 회의에 끼어들 수 없습니다. 표정·말·몸짓으로 단서를 흘리면 <b>반칙</b>: 차례가 넘어가고 상대 팀장이 자기 요원 하나와 곧바로 접선합니다. 신고가 들어오면 팀장이 해명하고(빈칸이면 인정) 나머지가 찬반 투표로 정합니다.</li>
    </ul>
    <div class="row"><button class="btn go grow" data-close>알겠어요</button></div>`;
}
// 맨 아래 '알겠어요'에 초점이 가도 창은 맨 위(설명 영상 링크)부터 보이게
function openRules() { modal(rulesHTML()); const sh = document.querySelector('#modal .sheet'); if (sh) sh.scrollTop = 0; }
$('helpBtn').onclick = openRules;

/* ───────── 타이틀 ───────── */
function renderTitle() {
  V.screen = 'title'; stopRooms();
  const first = !V.introDone; V.introDone = true;
  const KICK = 'TWO TEAMS · ONE WORD · NO MISTAKES';
  paint(`<div class="fx-rain" aria-hidden="true"></div><div class="fx-beam" aria-hidden="true"></div>
  <section class="title ${first ? '' : 'again'}">
    <span class="kicker" id="kicker" aria-label="${KICK}">${first ? '' : KICK}</span>
    <h1 class="logo ${first ? 'in' : ''}" aria-label="접선"><span class="a">CODE:</span><span class="b">NAME</span></h1>
    <div class="facts"><span>4~16인 온라인</span><span>방 코드로 초대</span><span>한 화면으로도 가능</span></div>
    <div class="cta">
      <button class="btn go big" id="startBtn">시작하기</button>
      <button class="btn big" id="rulesBtn">규칙 보기</button>
      <button class="btn big" id="localBtn">한 화면으로 하기</button>
    </div>
    ${videoLink()}
    <p class="legal">CODE:NAME은 비영리로 만든 팀 단어 연상 게임입니다. 게임 안의 그림은 모두 AI로 생성했습니다. 문의: gyolno2@naver.com</p>
  </section>`, 'title');
  if (first && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const iris = document.createElement('div'); iris.className = 'intro'; document.body.appendChild(iris); setTimeout(() => iris.remove(), 1800);
    const k = $('kicker'); let i = 0;
    setTimeout(() => { const t = setInterval(() => { if (!k.isConnected || i >= KICK.length) { clearInterval(t); if (k.isConnected) k.textContent = KICK; return; } k.innerHTML = esc(KICK.slice(0, ++i)) + '<span class="caret"></span>'; }, 38); }, 500);
  } else if (first) $('kicker').textContent = KICK;
  $('startBtn').onclick = () => renderPick();
  $('rulesBtn').onclick = openRules;
  $('localBtn').onclick = () => openLocal();
}

/* ───────── 방 고르기 ───────── */
function renderPick(prefill = '') {
  V.screen = 'pick';
  const rows = V.rooms.length ? V.rooms.map(r => `<div class="room-row"><div style="min-width:0"><b>${esc(r.title || '작전실')}${r.phase !== 'lobby' ? '<span class="pill play">작전 중</span>' : ''}</b><small class="type">${esc(r.code)} · ${r.n}명 · 방장 ${esc(r.host)}</small></div><button class="btn sm" data-join="${esc(r.code)}">${r.phase === 'lobby' ? '입장' : '관전'}</button></div>`).join('')
    : '<p class="note">지금 열린 공개 방이 없어요. 방을 만들고 코드를 친구에게 알려 주세요.</p>';
  paint(`<div class="pick">
    <section class="panel file" data-file="FORM 27-B">
      <span class="eyebrow">Agent check-in</span>
      <h1>작전 참가</h1>
      <label class="note" for="nameIn">이름</label>
      <input id="nameIn" class="field" maxlength="12" placeholder="예) 김요원" value="${esc(V.name)}" autocomplete="off">
      <button class="btn go" id="mkBtn">방 만들기</button>
      <label class="check"><input type="checkbox" id="privIn"> 비공개 방 (코드로만 입장)</label>
      <div class="row"><input id="codeIn" class="field code-in grow" maxlength="4" placeholder="CODE" autocomplete="off" autocapitalize="characters" spellcheck="false" value="${esc(prefill)}"><button class="btn" id="joinBtn">코드로 입장</button></div>
      <button class="btn" id="backBtn">처음으로</button>
    </section>
    <section class="panel file" data-file="LIVE">
      <span class="eyebrow">Open channels</span>
      <h3>열린 방 <span class="type">${V.rooms.length}</span></h3>
      <div class="rooms">${rows}</div>
    </section>
  </div>`, 'pick');
  const nameIn = $('nameIn');
  nameIn.oninput = () => { V.name = nameIn.value.trim(); LS.set('jeopseon.name', V.name); };
  const needName = () => { if (V.name) return true; toast('이름을 먼저 적어 주세요.'); nameIn.focus(); return false; };
  $('mkBtn').onclick = async () => {
    if (!needName()) return;
    try {
      const { code } = await fetch('/new').then(r => r.json());
      V.wantPriv = $('privIn').checked;
      connect(code, true);
    } catch { toast('서버에 닿지 않아요. 잠시 후 다시 해 주세요.'); }
  };
  const codeIn = $('codeIn');
  const go = () => { const c = cleanCode(codeIn.value); if (!CODE_RE.test(c)) return toast('4자리 방 코드를 넣어 주세요.'); if (needName()) connect(c, false); };
  $('joinBtn').onclick = go;
  codeIn.oninput = () => (codeIn.value = cleanCode(codeIn.value));
  codeIn.onkeydown = e => { if (e.key === 'Enter') go(); };
  app.querySelectorAll('[data-join]').forEach(b => (b.onclick = () => { if (needName()) connect(b.dataset.join, false); }));
  $('backBtn').onclick = () => renderTitle();
  startRooms();
  if (!V.name) nameIn.focus();
}
async function loadRooms() {
  try {
    const r = await fetch('/rooms').then(x => x.json());
    const before = JSON.stringify(V.rooms);
    V.rooms = r.rooms || [];
    if (V.screen === 'pick' && before !== JSON.stringify(V.rooms)) renderPick(cleanCode($('codeIn')?.value));
  } catch {}
}
function startRooms() { if (V.roomsTimer) return; loadRooms(); V.roomsTimer = setInterval(loadRooms, 4000); }
function stopRooms() { clearInterval(V.roomsTimer); V.roomsTimer = null; }

/* ───────── 연결 ───────── */
function connect(code, create) {
  stopRooms();
  V.code = code; V.fatal = false; V.leaving = false; V.hideOver = false;
  const same = SS.get('jeopseon.code') === code;
  const q = new URLSearchParams({ code, name: V.name });
  if (same && SS.get('jeopseon.pid')) { q.set('pid', SS.get('jeopseon.pid')); q.set('token', SS.get('jeopseon.token') || ''); }
  if (create) q.set('create', '1');
  try { V.ws && V.ws.close(); } catch {}
  const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?${q}`);
  V.ws = ws;
  ws.onopen = () => { V.retries = 0; $('conn').hidden = true; };
  ws.onmessage = e => { let m; try { m = JSON.parse(e.data); } catch { return; } onMsg(m, create); };
  ws.onclose = () => {
    if (V.ws !== ws) return;
    clearInterval(V.ping);
    if (V.fatal || V.leaving || V.screen !== 'room') return;
    if (++V.retries > 12) { $('conn').hidden = true; toast('연결이 끊겼어요. 방 코드로 다시 들어와 주세요.'); return goPick(); }
    $('conn').hidden = false;
    setTimeout(() => { if (V.screen === 'room' && V.ws === ws) connect(V.code, false); }, Math.min(8000, 800 * V.retries));
  };
  clearInterval(V.ping);
  V.ping = setInterval(() => { if (ws.readyState === 1) ws.send('{"t":"ping"}'); }, 25000);
}
function send(m) {
  if (V.ws && V.ws.readyState === 1) { V.ws.send(JSON.stringify(m)); return true; }
  toast('연결하는 중이에요. 잠시만요.'); return false;
}
function goPick() {
  V.screen = 'pick'; V.st = null; V.drawer = false; layer.innerHTML = '';
  history.replaceState(null, '', location.pathname);
  try { window.norara && window.norara.live(false); } catch {}
  renderPick();
}

function onMsg(m, create) {
  switch (m.t) {
    case 'welcome':
      SS.set('jeopseon.code', m.code); SS.set('jeopseon.pid', m.pid); SS.set('jeopseon.token', m.token);
      history.replaceState(null, '', '?r=' + m.code);
      V.screen = 'room';
      if (create && V.wantPriv) { send({ t: 'cfg', cfg: { priv: true } }); V.wantPriv = false; }
      break;
    case 'state': onState(m); break;
    case 'fx': onFx(m.fx); break;
    case 'err':
      toast(m.msg);
      if (m.fatal) { V.fatal = true; SS.set('jeopseon.code', null); goPick(); }
      break;
    case 'moved': V.fatal = true; toast('다른 탭에서 이 방을 열었어요. 이 탭은 쉬어요.'); break;
    case 'kicked': V.fatal = true; SS.set('jeopseon.code', null); toast('방장이 내보냈어요.'); goPick(); break;
    case 'left': V.leaving = true; break;
  }
}

function onState(st) {
  const ban = st.chatBan ? Date.now() + (st.chatBan - st.now) : 0; // 서버 시계와 차이를 빼고 내 시계로 바꾼다
  if (ban && ban !== V.banEnd) { clearTimeout(V.banT); V.banT = setTimeout(() => { V.banEnd = 0; if (V.st) { renderRoom(); if (V.drawer) renderDrawer(); } }, ban - Date.now() + 50); }
  V.banEnd = ban;
  const prev = V.st;
  V.st = st; V.offset = st.now - Date.now(); V.screen = 'room';
  // 새 채팅
  const newest = st.chat.length ? st.chat[st.chat.length - 1].id : 0;
  if (prev && newest > V.lastChat) {
    const fresh = st.chat.filter(c => c.id > V.lastChat && !c.sys && c.pid !== st.me);
    if (fresh.length) { play('chat'); if (!V.drawer && fabShown()) V.unread += fresh.length; }
  }
  V.lastChat = newest;
  // 판 흐름 소리·통계
  const g = st.game, pg = prev && prev.game;
  if (prev && prev.phase !== 'playing' && st.phase === 'playing') { V.hideOver = false; try { window.norara && st.host === st.me && window.norara.ev('start'); window.norara && window.norara.live(true); } catch {} }
  if (prev && prev.phase === 'playing' && st.phase === 'over') { V.hideOver = false; holdOver(); try { window.norara && st.host === st.me && window.norara.ev('end'); window.norara && window.norara.live(false); } catch {} }
  if (g && pg && g.turnNo !== pg.turnNo && st.phase === 'playing') { const flipped = g.last !== pg.last; setTimeout(() => band(g.turn), flipped ? 1500 : 0); }
  if (g && pg && g.hint && (!pg.hint || pg.turnNo !== g.turnNo)) play('radio');
  const nk = needKey(st); if (prev && nk && nk !== V.needKey) nudge(); V.needKey = nk;
  renderRoom();
}
function onFx(fx, good) {
  if (fx.startsWith('flip:')) {
    const k = fx.slice(5);
    if (good === undefined) good = !!(V.st && V.st.game && k === V.st.game.turn);
    play('flip');
    setTimeout(() => { play(k === 'A' ? 'kill' : k === 'C' ? 'civ' : good ? 'good' : 'bad'); flash(E.ROLE[k], k, k === 'A' ? 'ASSASSIN' : k === 'C' ? 'CIVILIAN' : good ? 'CONTACT CONFIRMED' : 'WRONG CONTACT'); if (k === 'A') alarm(); }, 380);
  } else if (fx === 'foul') { play('foul'); const b = $('board'); if (b) { b.classList.remove('shake'); void b.offsetWidth; b.classList.add('shake'); } }
}

/* ───────── 대기실 ───────── */
function renderRoom() {
  const st = V.st; if (!st) return;
  if (st.phase === 'lobby' || !st.game) return renderLobby(st);
  return renderGame(onlineCtx(st));
}

function chatHTML(st, canSend, why, id = 'chatList') {
  const items = st.chat.map(c => c.sys
    ? `<li class="sys">${esc(c.x)}</li>`
    : `<li><span class="who ${esc(c.team)}">${esc(c.name)}${c.pid === st.me ? ' (나)' : ''}</span><span class="msg">${esc(c.x)}</span></li>`).join('');
  return `<section class="panel chat">
    <h3>작전 채팅</h3>
    <ul class="chat-list" id="${id}" data-keep-scroll>${items || '<li class="sys">아직 대화가 없어요.</li>'}</ul>
    <form data-chat autocomplete="off">
      <input id="${id}In" class="field" maxlength="200" placeholder="${canSend ? '메시지' : esc(why)}" ${canSend ? '' : 'disabled'} aria-label="채팅 메시지">
      <button class="btn" type="submit" ${canSend ? '' : 'disabled'}>보내기</button>
    </form>
  </section>`;
}
function bindChat(root = document) {
  root.querySelectorAll('form[data-chat]').forEach(f => (f.onsubmit = e => {
    e.preventDefault();
    const inp = f.querySelector('input'); const x = inp.value.trim();
    if (x && send({ t: 'chat', x })) inp.value = '';
  }));
}
function chatRule(st) {
  if (!st.cfg.chat) return [false, '방장이 채팅을 꺼 두었어요'];
  const me = st.players.find(p => p.pid === st.me);
  if (st.phase === 'playing' && st.cfg.capMute && me && me.cap) return [false, '게임 중 팀장은 채팅할 수 없어요'];
  if (V.banEnd > Date.now()) return [false, `도배 방지로 ${Math.ceil((V.banEnd - Date.now()) / 1000)}초 동안 채팅할 수 없어요`];
  return [true, ''];
}
function fabHTML(st) {
  if (!st.cfg.chat) return '';
  return `<button class="chat-fab" id="fab" aria-label="채팅 열기">💬${V.unread ? `<b>${V.unread}</b>` : ''}</button>`;
}
function renderDrawer() {
  const st = V.st;
  if (!V.drawer || !st || !st.cfg.chat) { V.drawer = false; if (!$('modal')) layer.innerHTML = ''; return; }
  const [ok, why] = chatRule(st);
  const keep = $('drawerListIn') ? $('drawerListIn').value : '';
  const wasFocus = document.activeElement && document.activeElement.id === 'drawerListIn';
  layer.innerHTML = `<div class="drawer" id="drawer"><div class="row" style="justify-content:space-between;margin-bottom:6px"><b>작전 채팅</b><button class="btn sm" id="drawerClose">닫기</button></div>${chatHTML(st, ok, why, 'drawerList')}</div>`;
  const l = $('drawerList'); l.scrollTop = l.scrollHeight;
  const inp = $('drawerListIn'); if (inp) { inp.value = keep; if (wasFocus) inp.focus(); }
  $('drawerClose').onclick = () => { V.drawer = false; layer.innerHTML = ''; renderRoom(); };
  bindChat(layer);
}
function bindFab() {
  const f = $('fab'); if (!f) return;
  f.onclick = () => { V.drawer = true; V.unread = 0; renderDrawer(); f.querySelector('b')?.remove(); };
  if (V.drawer) renderDrawer();
}

function renderLobby(st) {
  const me = st.players.find(p => p.pid === st.me) || {};
  const isHost = st.host === st.me;
  const by = t => st.players.filter(p => (p.team || '') === t).sort((a, b) => (b.cap - a.cap));
  const li = (p, i) => `<li class="${p.on ? '' : 'off'} ${isHost && p.pid !== st.me ? 'click' : ''}" data-p="${esc(p.pid)}"><span class="dot" title="${p.on ? '접속 중' : '연결 끊김'}"></span><span class="no">${p.team ? p.team + '-' + String(i + 1).padStart(2, '0') : '--'}</span><span class="nm">${esc(p.name)}</span>${p.cap ? '<span class="badge">팀장</span>' : ''}${p.pid === st.host ? '<span class="badge host">방장</span>' : ''}${p.pid === st.me ? '<span class="badge me">나</span>' : ''}</li>`;
  const col = t => {
    const list = by(t), mine = me.team === t;
    return `<section class="panel team-col ${t}">
      <div class="team-top"><img src="${EMBLEM[t]}" alt=""><div><span class="eyebrow ${t}">Squad ${t === 'R' ? 'red' : 'blue'}</span><h2 class="t-${t}">${E.TEAM[t].name}</h2><span class="note">${list.length}명 · ${list.some(p => p.cap) ? '팀장 있음' : '팀장 없음'}</span></div></div>
      <ul class="plist">${list.map(li).join('') || '<li><span class="nm note">아직 아무도 없어요</span></li>'}</ul>
      <div class="row">
        <button class="btn ${t} grow" data-team="${t}" ${mine ? 'disabled' : ''}>${mine ? '이 팀에 있어요' : '이 팀으로'}</button>
        <button class="btn grow" data-cap="${t}" ${mine ? '' : 'disabled'}>${mine && me.cap ? '팀장 내려놓기' : '팀장 맡기'}</button>
      </div>
    </section>`;
  };
  const idle = by('');
  const c = st.cfg;
  const tog = (k, label, sub) => `<div class="switch"><span><b>${label}</b><small>${sub}</small></span><button class="tog" role="switch" aria-checked="${!!c[k]}" data-tog="${k}" ${isHost ? '' : 'disabled'} aria-label="${label}"></button></div>`;
  const seg = (k, opts) => `<div class="seg" role="group">${opts.map(([v, l]) => `<button data-seg="${k}" data-v="${v}" aria-pressed="${String(c[k]) === String(v)}" ${isHost ? '' : 'disabled'}>${l}</button>`).join('')}</div>`;
  const invite = `${location.origin}/?r=${st.code}`;
  const [chatOk, chatWhy] = chatRule(st);
  paint(`
    <div class="lobby-head">
      <div><span class="eyebrow">Briefing room${c.priv ? ' · private' : ''}</span><h1>${esc(st.title)}</h1></div>
      <div class="codebox"><span class="note">방 코드</span><b>${esc(st.code)}</b><button class="btn sm" id="copyBtn">초대 링크 복사</button></div>
      <button class="btn" id="leaveBtn">나가기</button>
    </div>
    <div class="lobby-grid">
      ${col('R')}${col('B')}
      <div class="side-col">
        <section class="panel file" data-file="OPS">
          <h3>작전 준비 ${isHost ? '' : '<span class="note">방장이 정해요</span>'}</h3>
          <div><p class="note" style="margin-bottom:6px">아직 팀을 안 고른 사람</p>${idle.length ? `<ul class="plist">${idle.map(li).join('')}</ul>` : '<ul class="plist"><li><span class="nm note">모두 팀을 골랐어요</span></li></ul>'}</div>
          ${isHost ? `<div class="row"><button class="btn grow" id="autoBtn">자동으로 팀 나누기</button></div>` : ''}
          ${tog('chat', '채팅 허용', '대기실과 게임 중 채팅을 켭니다')}
          ${tog('capMute', '게임 중 팀장 채팅 막기', '팀장은 회의에 끼어들 수 없다는 규칙')}
          ${tog('priv', '비공개 방', '열린 방 목록에 안 보이고 코드로만 들어와요')}
          <div class="switch"><span><b>제한 시간</b><small>차례마다. 지나면 넘어가요</small></span>${seg('timer', [[0, '끔'], [60, '60초'], [90, '90초'], [120, '2분'], [180, '3분']])}</div>
          <div class="switch" style="flex-wrap:wrap"><span><b>낱말</b><small>${c.pack === 'basic' ? '기본 낱말 중에서 25개' : c.pack === 'custom' ? `직접 넣은 낱말만 (지금 ${c.customCount}개, 25개 이상)` : `직접 넣은 낱말 최대 12개 + 기본 (지금 ${c.customCount}개)`}</small></span>${seg('pack', [['basic', '기본'], ['custom', '직접'], ['mix', '섞기']])}</div>
          ${isHost && c.pack !== 'basic' ? `<textarea id="customIn" class="field" placeholder="낱말을 쉼표나 줄바꿈으로 나눠 넣어 주세요. 예) 우리집, 고양이, 회사 …">${esc(c.custom || '')}</textarea><button class="btn sm" id="customSave">낱말 저장</button>` : ''}
          ${isHost ? `<button class="btn go big" id="goBtn" ${st.ready ? 'disabled' : ''}>작전 시작</button><p class="note">${st.ready ? esc(st.ready) : '준비 완료! 시작하면 낱말 카드 25장이 깔려요.'}</p>`
            : `<p class="note">${st.ready ? esc(st.ready) : '준비 완료. 방장이 시작하면 바로 넘어가요.'}</p>`}
          ${st.last ? `<p class="note">지난 판: <b class="t-${st.last.winner}">${E.TEAM[st.last.winner].name} 승리</b> — ${esc(st.last.reason)}</p>` : ''}
        </section>
      </div>
      <aside class="lobby-chat">${st.cfg.chat ? chatHTML(st, chatOk, chatWhy) : '<section class="panel chat"><h3>작전 채팅</h3><p class="note">방장이 채팅을 꺼 두었어요.</p></section>'}</aside>
    </div>
    ${fabHTML(st)}`, 'lobby');
  fitLobbyChat();
  $('leaveBtn').onclick = () => leaveRoom();
  $('copyBtn').onclick = () => copy(invite, '초대 링크를 복사했어요.');
  app.querySelectorAll('[data-team]').forEach(b => (b.onclick = () => send({ t: 'team', team: b.dataset.team })));
  app.querySelectorAll('[data-cap]').forEach(b => (b.onclick = () => send({ t: 'cap', on: !me.cap })));
  app.querySelectorAll('[data-tog]').forEach(b => (b.onclick = () => send({ t: 'cfg', cfg: { [b.dataset.tog]: !c[b.dataset.tog] } })));
  app.querySelectorAll('[data-seg]').forEach(b => (b.onclick = () => send({ t: 'cfg', cfg: { [b.dataset.seg]: b.dataset.seg === 'timer' ? Number(b.dataset.v) : b.dataset.v } })));
  const cs = $('customSave'); if (cs) cs.onclick = () => { const v = $('customIn').value; send({ t: 'cfg', cfg: { custom: v } }); toast(`낱말 ${parseCustom(v).length}개를 저장했어요.`); };
  const ab = $('autoBtn'); if (ab) ab.onclick = () => send({ t: 'auto' });
  const gb = $('goBtn'); if (gb) gb.onclick = () => send({ t: 'start' });
  bindPlayers(st);
  bindChat();
  bindFab();
}
// 대기실 채팅은 처음 보이는 자리에서 화면 아래까지만 차지해서, 스크롤 없이 입력칸까지 보이게 한다
function fitLobbyChat() {
  for (const [c, box] of [['.lobby-chat', '.lobby-grid'], ['.game-chat', '.game']]) {
    const a = app.querySelector(c); if (!a) continue;
    // 붙어 다니는 채팅 칸은 판 위치로, 옆 칸 아래에 놓인 채팅은 제 위치로 잰다
    const stick = getComputedStyle(a).position === 'sticky';
    const top = (stick ? app.querySelector(box) : a).getBoundingClientRect().top + scrollY;
    a.style.setProperty('--chat-h', Math.max(stick ? 320 : 240, innerHeight - top - 16) + 'px');
  }
}
addEventListener('resize', () => fitLobbyChat());
function bindPlayers(st) {
  if (st.host !== st.me) return;
  app.querySelectorAll('li[data-p]').forEach(li => (li.onclick = () => {
    const p = st.players.find(x => x.pid === li.dataset.p); if (!p || p.pid === st.me) return;
    playerMenu(p, st);
  }));
}
function playerMenu(p, st) {
  const live = st.phase === 'playing';
  const moves = ['R', 'B', ''].filter(t => t !== (p.team || '') && !(live && p.cap))
    .map(t => `<button class="btn grow" data-move="${t}">${t ? E.TEAM[t].name + '으로' : '관전으로'}</button>`).join('');
  modal(`<h2>${esc(p.name)}</h2><p class="note">${p.team ? E.TEAM[p.team].name + (p.cap ? ' 팀장' : ' 요원') : '팀 없음'} · ${p.on ? '접속 중' : '연결 끊김'}</p>
    <div class="row">${p.team && !p.cap ? '<button class="btn grow" data-a="capset">팀장으로 정하기</button>' : ''}${moves}</div>
    <div class="row">${p.pid === st.me ? '' : '<button class="btn grow" data-a="host">방장 넘기기</button><button class="btn warn grow" data-a="kick">내보내기</button>'}<button class="btn grow" data-close>닫기</button></div>`, m => {
    m.querySelectorAll('[data-a]').forEach(b => (b.onclick = () => { send({ t: b.dataset.a, pid: p.pid }); closeModal(); }));
    m.querySelectorAll('[data-move]').forEach(b => (b.onclick = () => { send({ t: 'move', pid: p.pid, team: b.dataset.move }); closeModal(); }));
  });
}
async function copy(text, ok) {
  try { await navigator.clipboard.writeText(text); toast(ok); } catch { toast(text); }
}
function leaveRoom() {
  V.leaving = true; send({ t: 'leave' }); SS.set('jeopseon.code', null);
  try { V.ws && V.ws.close(); } catch {}
  goPick();
}

/* ───────── 작전판 (온라인·한 화면 공용) ───────── */
// 지금 내가 해야 할 일이 생겼는지. 바뀌는 순간에만 알림(소리·진동)을 낸다
function needKey(st) {
  const g = st.game; if (st.phase !== 'playing' || !g) return '';
  const P = onlineCtx(st).P;
  const what = P.explain ? 'explain' : P.vote && g.foul.votes[st.me] === undefined ? 'vote' : g.foul ? '' : P.hint ? 'hint' : P.pick ? 'pick' : P.penalty ? 'penalty' : P.judge ? 'judge' : '';
  return what ? `${g.turnNo}:${g.phase}:${what}` : '';
}
function onlineCtx(st) {
  const g = st.game, me = st.players.find(p => p.pid === st.me) || null;
  const host = st.host === st.me, mine = !!(me && me.team === g.turn), live = st.phase === 'playing';
  const capOf = t => st.players.find(p => p.team === t && p.cap);
  return {
    local: false, g, me, host, players: st.players, st,
    P: {
      hint: live && g.phase === 'hint' && !!(me && me.cap && mine) && !g.pending,
      waitJudge: live && !!(me && me.cap && mine && g.pending),
      judge: live && !!(g.pending && g.pending.w && ((me && me.cap && me.team && !mine) || host)) && !(me && me.cap && mine),
      guess: live && g.phase === 'guess' && !!(me && !me.cap && mine),
      pick: live && g.phase === 'guess' && !!(me && !me.cap && mine) && (!st.picker || st.picker === st.me),
      penalty: live && g.phase === 'penalty' && !!(me && me.cap && mine),
      foul: live && !g.foul && (g.phase === 'hint' || g.phase === 'guess') && !!((me && me.cap && me.team && !mine) || host),
      explain: live && !!(g.foul && g.foul.step === 'explain' && g.foul.cap === st.me),
      vote: live && !!(g.foul && g.foul.step === 'vote' && me && me.team && g.foul.cap !== st.me),
      seeKey: !!(me && me.cap && me.team),
      end: live && host,
    },
    pickerName: () => { const p = st.picker && st.players.find(x => x.pid === st.picker); return p ? p.name : ''; },
    capName: t => { const c = capOf(t); return c ? `${E.TEAM[t].name} 팀장 ${c.name}` : `${E.TEAM[t].name} 팀장(없음)`; },
    capMissing: t => { const c = capOf(t); return !c ? 'none' : !c.on ? 'off' : ''; },
    deadline: st.deadline,
    act: (a, extra = {}) => send({ t: 'act', a, ...extra }),
  };
}

function renderGame(ctx) {
  const { g, P, local } = ctx;
  const ended = !!g.winner;
  const T = E.TEAM[g.turn];
  // 팀원 제안
  const marksOn = {};
  if (!local) for (const [pid, i] of Object.entries(g.marks || {})) {
    const p = ctx.players.find(x => x.pid === pid); if (!p) continue;
    (marksOn[i] = marksOn[i] || []).push(pid === ctx.st.me ? '나' : p.name);
  }
  const myMark = local ? V.local.sel : (g.marks || {})[ctx.st?.me];
  const flipKey = g.last + ':' + g.open.filter(Boolean).length; // 뒤집힌 장 수로만 잰다. 기록 줄 수로 재면 암호를 보낼 때 지난 카드가 다시 뒤집힌다
  const dealId = local ? g.seed : ctx.st.code + ':' + ctx.st.round;
  const deal = V.dealt !== dealId && !g.open.some(Boolean);
  V.dealt = dealId;
  const justFlip = g.last >= 0 && V.flipSeen && V.flipSeen !== flipKey;

  // 지금 내가 할 일
  let banner = '';
  if (ended) banner = `${E.TEAM[g.winner].name} 승리 — ${esc(g.reason)}`;
  else if (g.phase === 'hint') {
    if (P.hint) banner = local ? `${T.name} 팀장: 암호를 정해 보내세요` : '당신 차례예요. 암호를 보내세요';
    else if (P.waitJudge) banner = '상대 팀장의 판정을 기다리는 중';
    else if (P.judge) banner = '애매한 암호 판정을 부탁받았어요';
    else banner = `${esc(iga(ctx.capName(g.turn)))} 암호를 고르는 중`;
  } else if (g.phase === 'guess') {
    const h = `「${esc(g.hint.w)} ${g.hint.n}」`;
    const pk = ctx.pickerName();
    if (P.guess && local) banner = `${h} — 상의해서 고르세요 (한 번: 제안, 두 번: 접선)`;
    else if (P.pick) banner = pk ? `${h} — 이번 최종 선택은 당신이에요 (한 번: 제안, 두 번: 접선)` : `${h} — 상의해서 고르세요 (한 번: 제안, 두 번: 접선)`;
    else if (P.guess) banner = `${h} — 카드를 눌러 제안하세요. 최종 선택은 ${esc(pk)} 님`;
    else if (ctx.me && ctx.me.cap && ctx.me.team === g.turn) banner = `${h} — 팀원들이 고르는 중. 표정 관리!`;
    else banner = `${h} — ${T.name}이 고르는 중`;
  } else if (g.phase === 'penalty') banner = P.penalty ? '상대 반칙! 우리 요원 카드를 골라 바로 접선하세요' : `${T.name} 팀장이 보너스 접선을 고르는 중`;
  const miss = !ended && !local && ctx.capMissing(g.turn);
  if (!ended && g.foul) banner = P.explain ? '반칙 신고가 들어왔어요. 해명을 적어 주세요'
    : g.foul.step === 'explain' ? `반칙 신고 — ${esc(g.foul.capName || T.name)} 팀장 해명을 기다리는 중` : P.vote ? '반칙 투표 — 맞는지 골라 주세요' : '반칙 투표 중';
  else if (miss) banner += ` · ${T.name} 팀장${miss === 'off' ? ' 연결이 끊겼어요' : '이 없어요'}. 방장이 '사람들'에서 다른 팀장을 정해 주세요`;

  let action = '';
  const F = g.foul;
  if (!ended && F) {
    if (F.step === 'explain') {
      action = P.explain
        ? `<section class="panel act"><h3>반칙 신고가 들어왔어요</h3>
          <p class="note">${esc(F.byName)} 님이 반칙을 신고했어요. 해명할 말을 적어 주세요. <b>확실한 반칙이면 빈칸으로 제출해 주세요.</b> 30초 안에 안 내면 해명 없이 투표로 넘어가요.</p>
          <form class="row" id="explainForm" autocomplete="off"><input id="explainIn" class="field grow" maxlength="120" placeholder="해명 (빈칸이면 반칙 인정)" aria-label="해명"><button class="btn go" type="submit">제출</button></form></section>`
        : `<section class="panel act"><h3>반칙 신고</h3><p class="note">${esc(F.byName)} 님이 ${T.name} 팀장 반칙을 신고했어요. ${esc(F.capName || '팀장')} 팀장의 해명을 기다리는 중이에요.</p></section>`;
    } else {
      const vs = (ctx.players || []).filter(x => x.team && x.on && x.pid !== F.cap);
      const y = vs.filter(x => F.votes[x.pid] === true).length, n = vs.filter(x => F.votes[x.pid] === false).length, myV = F.votes[ctx.st.me];
      action = `<section class="panel act"><h3>반칙 투표 <span class="type">찬성 ${y} · 반대 ${n} / ${vs.length}명</span></h3>
        <p class="note">${esc(F.byName)} 님 신고 · ${esc(F.capName || T.name)} 팀장 해명: ${F.text ? `<b>「${esc(F.text)}」</b>` : '없음'}</p>
        ${P.vote ? `<div class="row"><button class="btn warn grow" data-vote="1" aria-pressed="${myV === true}">반칙 맞아요</button><button class="btn grow" data-vote="0" aria-pressed="${myV === false}">반칙 아니에요</button></div>
        <p class="note">${myV === undefined ? '20초 안에 골라 주세요. 동점이면 반칙이 아니에요.' : '골랐어요. 끝나기 전까지 바꿀 수 있어요.'}</p>` : '<p class="note">투표 결과를 기다리는 중이에요.</p>'}</section>`;
    }
  } else if (!ended && P.hint) {
    action = `<section class="panel act"><h3>암호 송신 <span class="type t-${g.turn}">${T.short}</span></h3>
      <form class="hint-form" id="hintForm" autocomplete="off">
        <input id="hintWord" class="field" placeholder="단어 하나" maxlength="12" aria-label="암호 단어">
        <input id="hintNum" class="field num" placeholder="수" maxlength="1" inputmode="numeric" pattern="[1-9]" aria-label="숫자 1~9">
        <button class="btn go" type="submit" id="hintGo" disabled>암호 보내기</button>
      </form>
      <p class="note" id="hintMsg">판에 있는 낱말이 들어간 말은 쓸 수 없어요.</p></section>`;
  } else if (!ended && (P.waitJudge || (local && g.pending))) {
    const p = g.pending;
    action = `<section class="panel act"><div class="warnbox"><span>암호 「${esc(p.w)} ${p.n}」: 판 낱말 「${esc(p.partOf)}」 안에 들어 있는 말이에요. 상대 팀장이 인정해야 보낼 수 있어요.</span>
      ${local ? '<div class="row"><button class="btn grow" id="judgeYes">상대 팀장 인정</button><button class="btn grow" id="judgeNo">다시 쓰기</button></div>' : '<div class="row"><button class="btn grow" id="cancelHint">다시 쓰기</button></div>'}</div></section>`;
  } else if (!ended && P.judge) {
    const p = g.pending;
    action = `<section class="panel act"><div class="warnbox"><b>애매한 암호 판정</b><span>${esc(ctx.capName(g.turn))}의 암호 「${esc(p.w)} ${p.n}」. 판 낱말 「${esc(p.partOf)}」 안에 들어 있는 말이에요. 인정할까요?</span>
      <div class="row"><button class="btn go grow" id="judgeYes">인정</button><button class="btn warn grow" id="judgeNo">거절</button></div></div></section>`;
  } else if (!ended && g.phase !== 'hint') {
    const max = g.hint ? g.hint.n + 1 : 0;
    const dots = Array.from({ length: max }, (_, j) => `<i class="${j < g.tried ? 'used' : ''}"></i>`).join('');
    action = `<section class="panel act ${g.phase === 'penalty' ? 'penalty' : ''}">
      ${g.hint ? `<div class="radio"><div class="rx"><span><span class="sig"><i></i><i></i><i></i></span>수신 · ${esc(ctx.capName(g.turn))}</span><span>CH-${g.turn === 'R' ? '07' : '12'}</span></div><div class="msg" data-decode="${g.turnNo}:${esc(g.hint.w)}"><span>${esc(g.hint.w)}</span><span>${g.hint.n}</span></div></div>
      <div class="tries">${dots}<span>최대 ${max}번 중 ${g.tried}번 접선</span></div>` : ''}
      ${P.guess && !P.pick ? `<p class="note">이번 차례 최종 선택은 <b>${esc(ctx.pickerName())}</b> 님이 해요. 카드를 눌러 제안하면 모두에게 보여요.</p>` : ''}
      ${P.pick ? `<div class="row"><button class="btn grow" id="stopBtn" ${g.tried < 1 ? 'disabled' : ''}>접선 중단</button></div><p class="note">${g.tried < 1 ? '최소 한 번은 골라야 차례를 넘길 수 있어요.' : '더 고르거나 접선 중단으로 차례를 넘겨요.'}</p>` : ''}
      ${P.penalty ? '<div class="row"><button class="btn grow" id="autoBonus">아무 요원이나 하나</button></div>' : ''}
    </section>`;
  } else if (!ended) {
    action = `<section class="panel act"><div class="radio"><div class="rx"><span>대기 중</span><span>CH-${g.turn === 'R' ? '07' : '12'}</span></div><div class="msg idle">암호 수신 대기</div></div></section>`;
  }

  let capPanel = '';
  if (P.seeKey && !ended && !local) {
    const t = ctx.me.team;
    const left = g.words.filter((w, i) => !g.open[i] && g.key[i] === t);
    const kill = g.words.find((w, i) => g.key[i] === 'A' && !g.open[i]);
    const foe = g.words.filter((w, i) => !g.open[i] && g.key[i] === E.other(t)).length;
    capPanel = `<section class="panel"><h3>팀장 메모 <span class="type t-${t}">${E.TEAM[t].short} ${left.length}명 남음</span></h3>
      <div class="chips">${left.map(w => `<span class="chip ${t}">${esc(w)}</span>`).join('')}</div>
      <p class="note">피할 낱말: <b class="kill">${esc(kill || '')}</b> · 상대 요원 ${foe}명 · 이 메모는 팀장에게만 보여요</p></section>`;
  }
  const clueList = g.clues.slice().reverse().map(c => `<li><b class="${c.t}">${esc(c.w)} ${c.n}</b><span>${c.hits.length ? esc(c.hits.join(', ')) : '—'}${c.miss ? ` <em>✕ ${esc(c.miss.w)}</em>` : ''}</span></li>`).join('');
  const log = g.log.slice(0, 40).map(l => `<li><span class="who ${l.t}">${E.TEAM[l.t].short}</span><span class="txt">${esc(l.x)}</span></li>`).join('');
  const score = t => `<div class="score ${t} ${!ended && g.turn === t ? 'on' : ''}"><img src="${EMBLEM[t]}" alt=""><div><span class="n">${E.totalOf(g, t) - E.leftOf(g, t)}/${E.totalOf(g, t)}</span><small>${E.TEAM[t].name}${g.first === t ? ' · 선공' : ''}</small></div></div>`;
  const roleTxt = local ? '' : !ctx.me || !ctx.me.team ? '관전 중' : `${E.TEAM[ctx.me.team].name} ${ctx.me.cap ? '팀장' : '요원'}`;
  const st = ctx.st;
  const [chatOk, chatWhy] = local ? [false, ''] : chatRule(st);
  const W = ended ? E.TEAM[g.winner] : null;
  const locked = !(P.guess || P.penalty) || !!g.foul;
  const cards = g.words.map((w, i) => {
    const k = g.key[i] || 'X', cls = ['card', 'k-' + k];
    if (g.open[i]) cls.push('open');
    if (!locked && !g.open[i]) cls.push('can');
    if (myMark === i && !g.open[i]) cls.push('mine');
    if (justFlip && g.last === i) cls.push('just');
    const tags = (marksOn[i] || []).map(n => `<span>${esc(n)}</span>`).join('');
    return `<button class="${cls.join(' ')}" style="--i:${i}" data-i="${i}" aria-label="${esc(E.pos(i) + ' ' + w + (g.open[i] ? ', ' + E.ROLE[k] : ''))}">
      <span class="inner"><span class="face front"><span class="w">${esc(w)}</span></span><span class="face back k-${k}">${g.open[i] ? `<img src="${imgFor(k, i)}" alt="">` : ''}<span class="lbl">${esc(w)}</span></span></span>
      ${tags ? `<span class="marks">${tags}</span>` : ''}<span class="tip">${P.penalty ? '한 번 더: 보너스 접선' : P.guess && !P.pick ? '눌러서 제안' : '한 번 더 누르면 접선'}</span></button>`;
  }).join('');

  paint(`
    <div class="hud">
      <span class="logo" aria-label="접선"><span class="a">CODE:</span><span class="b">NAME</span></span>
      ${local ? '' : `<span class="code" title="방 코드">${esc(st.code)}</span>`}
      ${score('R')}${score('B')}
      ${local ? '<span class="me-role">한 화면 모드</span>' : `<span class="me-role ${ctx.me && ctx.me.cap ? 'cap' : ''}">${esc(roleTxt)}</span>`}
    </div>
    <div class="game ${local ? 'solo' : ''}">
      <div class="board-wrap ${P.seeKey || ended ? 'key' : ''}">
        <div class="banner ${ended ? g.winner : g.turn}"><span>${banner}</span><span class="t" id="tleft"></span></div>
        ${!local && st.deadline ? '<div class="tbar"><i id="tbar"></i></div>' : ''}
        <div class="board ${locked ? 'locked' : ''} ${deal ? 'deal' : ''}" id="board">${cards}</div>
      </div>
      ${local && !ended ? holdHTML() : ''}
      <aside class="side">
        <div class="turn ${ended ? g.winner : g.turn}"><img src="${EMBLEM[ended ? g.winner : g.turn]}" alt=""><small>${ended ? '작전 종료' : '현재 작전'}</small><strong>${ended ? W.name + ' 승리' : T.name}</strong><span class="step">${ended ? esc(g.reason) : g.phase === 'hint' ? '암호 정하는 중' : g.phase === 'guess' ? '접선 중' : '보너스 접선'}</span></div>
        ${action}
        ${capPanel}
        ${!local && !ended && ctx.me && !ctx.me.team ? `<section class="panel"><h3>관전 중이에요</h3><p class="note">요원으로 끼어들 수 있어요. 팀장 화면은 볼 수 없어요.</p><div class="row"><button class="btn R grow" data-join-team="R">빨간 팀 요원으로</button><button class="btn B grow" data-join-team="B">파란 팀 요원으로</button></div></section>` : ''}
      </aside>
      ${!local && st.cfg.chat ? `<aside class="game-chat">${chatHTML(st, chatOk, chatWhy)}</aside>` : ''}
      <aside class="side side2">
        <section class="panel"><h3>암호 기록 <span class="type">${g.clues.length}</span></h3>${clueList ? `<ul class="clues">${clueList}</ul>` : '<p class="note">아직 보낸 암호가 없어요.</p>'}</section>
        <section class="panel">
          <div class="row">
            ${P.foul ? `<button class="btn warn grow" id="foulBtn">${T.name} 팀장 반칙</button>` : ''}
          </div>
          <div class="row">
            ${ended && V.hideOver ? '<button class="btn grow" id="showOver">결과 보기</button>' : ''}
            ${local ? '<button class="btn grow" id="newLocal">새 판</button>' : ''}
            ${P.end ? '<button class="btn grow" id="endBtn">게임 끝내기</button>' : ''}
            <button class="btn grow" id="exitBtn">${local ? '대기 화면으로' : '방 나가기'}</button>
          </div>
          <details class="fold" ${V.logOpen ? 'open' : ''}><summary>작전 일지 (${g.log.length})</summary>${log ? `<ul class="log">${log}</ul>` : '<p class="note">아직 기록이 없어요.</p>'}</details>
        </section>
      </aside>
    </div>
    ${!local ? fabHTML(st) : ''}
    ${ended && !V.hideOver && !(V.overWait > Date.now()) ? overHTML(ctx) : ''}`, 'table');
  V.flipSeen = flipKey;
  bindGame(ctx);
  const fd = app.querySelector('details.fold'); if (fd) fd.ontoggle = () => { V.logOpen = fd.open; };
  if (!local) { bindChat(); bindFab(); bindPlayersInGame(ctx); fitLobbyChat(); }
  tickTimer();
}

// 판이 끝나면 마지막 카드 연출을 먼저 보여 주고 결과는 잠깐 뒤에
function holdOver() {
  V.overWait = Date.now() + 1900;
  setTimeout(() => { if (!V.overWait) return; play('win'); if (V.screen === 'room') renderRoom(); else if (V.screen === 'local') renderLocal(); }, 1950);
}
function overHTML(ctx) {
  const g = ctx.g, W = E.TEAM[g.winner];
  const recap = t => {
    const cs = g.clues.filter(c => c.t === t);
    const hits = cs.reduce((s, c) => s + c.hits.length, 0);
    return `<div><b class="t-${t}">${E.TEAM[t].name} · 찾은 요원 ${E.totalOf(g, t) - E.leftOf(g, t)}/${E.totalOf(g, t)}</b>${cs.length ? cs.map(c => `${esc(c.w)} ${c.n} → ${c.hits.length}명`).join('<br>') : '보낸 암호 없음'}${cs.length ? `<br><span class="note">암호 ${cs.length}번, 한 번에 평균 ${(hits / cs.length).toFixed(1)}명</span>` : ''}</div>`;
  };
  const host = !ctx.local && ctx.host;
  return `<div class="over" id="over"><div class="over-card ${g.winner}">
    <span class="eyebrow">Mission report · case closed</span>
    <img src="${EMBLEM[g.winner]}" alt="">
    <span class="seal t-${g.winner}">${/암살자/.test(g.reason) ? '암살 성공' : '임무 완료'}</span>
    <div class="big t-${g.winner}">${W.name} 승리</div>
    <p>${esc(g.reason)}</p>
    <div class="redact" aria-hidden="true"><i style="width:74px"></i><i style="width:38px"></i><i style="width:120px"></i><i style="width:56px"></i></div>
    <div class="recap">${recap('R')}${recap('B')}</div>
    <div class="row" style="justify-content:center">
      ${ctx.local ? '<button class="btn go" id="againLocal">한 판 더</button><button class="btn" id="lobbyLocal">대기 화면으로</button>' : host ? '<button class="btn go" id="again">한 판 더</button><button class="btn" id="againRot">팀장 돌려서 한 판 더</button>' : '<span class="note">방장이 다음 판을 준비해요.</span>'}
      <button class="btn" id="closeOver">판 살펴보기</button>
    </div>
  </div></div>`;
}

function bindPlayersInGame(ctx) {
  // 게임 중에도 방장은 팀장을 바꿀 수 있다 (팀장이 나갔을 때)
  if (!ctx.host) return;
  const role = document.querySelector('.me-role');
  if (!role) return;
  const b = document.createElement('button');
  b.className = 'btn sm'; b.textContent = '사람들'; b.id = 'peopleBtn';
  role.after(b);
  b.onclick = () => {
    const st = ctx.st;
    const rows = st.players.map(p => `<li class="${p.on ? '' : 'off'} click" data-p="${esc(p.pid)}"><span class="dot"></span><span class="nm">${esc(p.name)}</span>${p.team ? `<span class="badge ${p.cap ? '' : 'me'}">${E.TEAM[p.team].short}${p.cap ? ' 팀장' : ''}</span>` : '<span class="badge me">관전</span>'}</li>`).join('');
    modal(`<h2>사람들</h2><p class="note">이름을 눌러 팀장으로 정하거나 내보낼 수 있어요.</p><ul class="plist">${rows}</ul><div class="row"><button class="btn grow" data-close>닫기</button></div>`, m => {
      m.querySelectorAll('li[data-p]').forEach(li => (li.onclick = () => {
        const p = st.players.find(x => x.pid === li.dataset.p); if (!p) return;
        playerMenu(p, st);
      }));
    });
  };
}

function sure(id, label, fn) {
  const b = $(id); if (!b) return;
  b.onclick = () => {
    if (V.sure[id]) { V.sure[id] = 0; return fn(); }
    V.sure[id] = 1; const old = b.textContent; b.textContent = label;
    setTimeout(() => { V.sure[id] = 0; if (b.isConnected) b.textContent = old; }, 3000);
  };
}

function bindGame(ctx) {
  const { g, P, local } = ctx;
  $('board').onclick = e => {
    const b = e.target.closest('.card'); if (!b || g.winner || V.hold) return; // 정답을 보는 동안에는 카드를 못 누른다
    const i = Number(b.dataset.i);
    if (g.open[i]) return;
    if (g.phase === 'hint' && P.hint) { if (!local) $('hintWord')?.focus(); return; }
    if (!(P.guess || P.penalty) || g.foul) return;
    const marked = local ? V.local.sel === i : (g.marks || {})[ctx.st.me] === i;
    if (!marked || (P.guess && !P.pick)) { // 최종 선택을 맡지 않은 요원은 제안만 켜고 끈다
      if (local) { V.local.sel = i; renderLocal(); } else ctx.act('mark', { i });
      return;
    }
    if (P.penalty) ctx.act('penalty', { i }); else ctx.act('contact', { i });
  };
  const form = $('hintForm');
  if (form) form.onsubmit = e => {
    e.preventDefault();
    const w = $('hintWord').value.trim(), nx = $('hintNum').value.trim(), n = Number(nx);
    if (!/^[1-9]$/.test(nx)) { $('hintMsg').textContent = '숫자를 1부터 9 사이로 적어 주세요.'; $('hintNum').focus(); return; }
    const c = E.checkHint(g, w);
    if (c.err) { $('hintMsg').textContent = c.err; $('hintWord').focus(); return; }
    $('hintWord').dataset.fresh = '1'; $('hintNum').dataset.fresh = '1';
    ctx.act('hint', { w, n });
  };
  // 단어와 1~9 숫자가 다 있어야 보내기 버튼이 켜진다
  const hn = $('hintNum'), hw = $('hintWord');
  if (hn && hw) {
    const ready = () => { $('hintGo').disabled = !(hw.value.trim() && /^[1-9]$/.test(hn.value.trim())); };
    hn.oninput = () => { hn.value = hn.value.replace(/[^1-9]/g, '').slice(-1); ready(); };
    hw.oninput = ready; ready();
  }
  app.querySelectorAll('[data-join-team]').forEach(b => (b.onclick = () => send({ t: 'team', team: b.dataset.joinTeam })));
  const ef = $('explainForm');
  if (ef) ef.onsubmit = e => { e.preventDefault(); $('explainIn').dataset.fresh = '1'; ctx.act('explain', { x: $('explainIn').value.trim() }); };
  app.querySelectorAll('[data-vote]').forEach(b => (b.onclick = () => ctx.act('vote', { yes: b.dataset.vote === '1' })));
  const jy = $('judgeYes'); if (jy) jy.onclick = () => ctx.act('judge', { yes: true });
  const jn = $('judgeNo'); if (jn) jn.onclick = () => ctx.act('judge', { yes: false });
  const ch = $('cancelHint'); if (ch) ch.onclick = () => ctx.act('cancel');
  const sb = $('stopBtn'); if (sb) sb.onclick = () => ctx.act('stop');
  const ab = $('autoBonus'); if (ab) ab.onclick = () => ctx.act('penaltyAuto');
  sure('foulBtn', '정말 반칙으로 처리할까요?', () => ctx.act('foul'));
  sure('endBtn', '정말 끝낼까요?', () => send({ t: 'end' }));
  bindHold();
  sure('newLocal', '정말 새 판?', () => newLocal());
  const al = $('againLocal'); if (al) al.onclick = () => newLocal();
  const ll = $('lobbyLocal'); if (ll) ll.onclick = () => openLocal();
  const ag = $('again'); if (ag) ag.onclick = () => send({ t: 'again' });
  const ar = $('againRot'); if (ar) ar.onclick = () => send({ t: 'again', rotate: true });
  const co = $('closeOver'); if (co) co.onclick = () => { V.hideOver = true; local ? renderLocal() : renderRoom(); };
  const so = $('showOver'); if (so) so.onclick = () => { V.hideOver = false; local ? renderLocal() : renderRoom(); };
  $('exitBtn').onclick = () => { if (local) openLocal(); else leaveRoom(); };
}

/* 제한 시간 표시: 다시 그리지 않고 글자와 막대만 바꾼다 */
function tickTimer() {
  const el = $('tleft'), bar = $('tbar'), st = V.st;
  if (!el || V.screen !== 'room' || !st || !st.deadline || st.phase !== 'playing') { if (el) el.textContent = ''; return; }
  const left = Math.max(0, st.deadline - (Date.now() + V.offset));
  const s = Math.ceil(left / 1000);
  el.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  el.classList.toggle('low', s <= 10);
  if (bar) { bar.style.width = (100 * left / (st.cfg.timer * 1000)) + '%'; bar.classList.toggle('low', s <= 10); }
}
setInterval(tickTimer, 250);

/* ───────── 한 화면 모드 ───────── */
// 타이틀 → 대기 화면(설정) → 시작 → 판. 하던 판이 있으면 대기 화면에서 이어 할 수 있다
const localCfg = () => { if (!V.localCfg) { V.localCfg = { first: '', pack: 'basic', custom: '' }; try { Object.assign(V.localCfg, JSON.parse(LS.get('jeopseon.localCfg') || '{}')); } catch {} } return V.localCfg; };
const saveLocalCfg = () => LS.set('jeopseon.localCfg', JSON.stringify(V.localCfg));
function openLocal() {
  if (!V.local) try { const l = JSON.parse(LS.get('jeopseon.local') || 'null'); if (l && l.g) V.local = { g: l.g, sel: -1 }; } catch {}
  clearFx(); holdOff(); renderLocalLobby();
}
function localNotReady() {
  const c = localCfg(), n = parseCustom(c.custom).length;
  if (c.pack === 'custom' && n < 25) return `직접 넣은 낱말이 ${n}개예요. 25개 이상 필요해요.`;
  if (c.pack === 'mix' && !n) return '섞을 낱말을 하나 이상 넣어 주세요.';
  return '';
}
function renderLocalLobby() {
  V.screen = 'localLobby'; stopRooms();
  const c = localCfg();
  const seg = (k, opts) => `<div class="seg" role="group">${opts.map(([v, l]) => `<button data-lseg="${k}" data-v="${v}" aria-pressed="${c[k] === v}">${l}</button>`).join('')}</div>`;
  const g = V.local && V.local.g && !V.local.g.winner ? V.local.g : null;
  const col = t => `<section class="panel team-col ${t}">
      <div class="team-top"><img src="${EMBLEM[t]}" alt=""><div><span class="eyebrow ${t}">Squad ${t === 'R' ? 'red' : 'blue'}</span><h2 class="t-${t}">${E.TEAM[t].name}</h2><span class="note">팀장 1명 · 요원 1명 이상</span></div></div>
      <ul class="plist"><li><span class="badge">팀장</span><span class="nm">정답을 보고 암호를 보내요</span></li><li><span class="badge me">요원</span><span class="nm">암호를 듣고 카드를 골라요</span></li></ul>
    </section>`;
  paint(`
    <div class="lobby-head">
      <div><span class="eyebrow">Briefing room · one screen</span><h1>한 화면으로 하기</h1></div>
      <button class="btn" id="localBack">처음으로</button>
    </div>
    <div class="lobby-grid solo">
      ${col('R')}${col('B')}
      <section class="panel how">
        <h3>이렇게 해요</h3>
        <ol>
          <li>두 팀으로 나눠 앉고 팀마다 <b>팀장</b> 한 명을 정해요.</li>
          <li>팀장은 <b>팀장 전용</b> 버튼을 누르고 있는 동안만 정답을 볼 수 있어요. 손을 떼면 바로 가려져요. 볼 때는 요원들이 고개를 돌려 주세요.</li>
          <li>차례인 팀장이 암호(단어 하나와 숫자 하나)를 보내면 요원들이 상의해 카드를 두 번 눌러 접선해요.</li>
        </ol>
      </section>
      <div class="side-col">
        <section class="panel file" data-file="OPS">
          <h3>작전 준비</h3>
          <div class="switch"><span><b>선공</b><small>먼저 하면 9명</small></span>${seg('first', [['', '무작위'], ['R', '빨강'], ['B', '파랑']])}</div>
          <div class="switch" style="flex-wrap:wrap"><span><b>낱말</b><small id="localPackNote"></small></span>${seg('pack', [['basic', '기본'], ['custom', '직접'], ['mix', '섞기']])}</div>
          ${c.pack !== 'basic' ? `<textarea id="localCustom" class="field" maxlength="3000" aria-label="직접 넣을 낱말" placeholder="낱말을 쉼표나 줄바꿈으로 나눠 넣어 주세요. 예) 우리집, 고양이, 회사 …">${esc(c.custom)}</textarea>` : ''}
          <button class="btn go big" id="localGo">작전 시작</button>
          <p class="note" id="localWhy"></p>
          ${g ? `<button class="btn" id="localCont">하던 판 이어 하기 (${E.TEAM[g.turn].name} 차례)</button>` : ''}
        </section>
      </div>
    </div>`, 'lobby');
  const status = () => {
    const k = parseCustom(c.custom).length, w = localNotReady();
    $('localPackNote').textContent = c.pack === 'basic' ? '기본 낱말 중에서 25개' : c.pack === 'custom' ? `직접 넣은 낱말만 (지금 ${k}개, 25개 이상)` : `직접 넣은 낱말 최대 12개 + 기본 (지금 ${k}개)`;
    $('localGo').disabled = !!w;
    $('localWhy').textContent = w || (g ? '시작하면 하던 판은 지워지고 새 카드 25장이 깔려요.' : '시작하면 낱말 카드 25장이 깔려요.');
  };
  status();
  app.querySelectorAll('[data-lseg]').forEach(b => (b.onclick = () => { c[b.dataset.lseg] = b.dataset.v; saveLocalCfg(); renderLocalLobby(); }));
  const cu = $('localCustom'); if (cu) cu.oninput = () => { c.custom = cu.value.slice(0, 3000); saveLocalCfg(); status(); };
  $('localBack').onclick = () => renderTitle();
  $('localGo').onclick = () => newLocal();
  const ct = $('localCont'); if (ct) ct.onclick = () => enterLocal();
}
function enterLocal() { V.hideOver = false; V.overWait = 0; V.flipSeen = ''; scrollTo(0, 0); renderLocal(); }
function newLocal() {
  const why = localNotReady(); if (why) { toast(why); return openLocal(); }
  const c = localCfg(), mine = parseCustom(c.custom);
  let pool = WORDS;
  if (c.pack === 'custom') pool = mine;
  if (c.pack === 'mix') { const own = E.shuffle(mine, Math.random).slice(0, 12); pool = own.concat(E.shuffle(WORDS.filter(w => !own.includes(w)), Math.random).slice(0, 25 - own.length)); }
  clearFx();
  V.local = { g: E.create(Math.random().toString(36).slice(2), pool, c.first || undefined), sel: -1 };
  saveLocal(); enterLocal();
}
// 판을 떠나거나 새로 깔 때, 예약해 둔 차례 띠와 결과 창이 뒤늦게 뜨지 않게
function clearFx() { clearTimeout(V.bandT); V.overWait = 0; }

/* 팀장 전용: 누르고 있는 동안만 정답이 보인다. 판을 다시 그리지 않고 테두리만 켜고 끈다 */
function holdHTML() {
  return `<button class="keyhold ${V.hold ? 'on' : ''}" id="holdBtn" type="button" aria-pressed="${V.hold}"><small>팀장 전용</small><b class="off">누르고 있으면 정답 보기</b><b class="onn">손을 떼면 가려져요</b></button>`;
}
function setHold(on) {
  V.hold = on;
  const w = app.querySelector('.game.solo .board-wrap'); if (w && V.local && !V.local.g.winner) w.classList.toggle('key', on);
  const b = $('holdBtn'); if (b) { b.classList.toggle('on', on); b.classList.remove('arm'); b.setAttribute('aria-pressed', on); }
}
let holdT, holdId = null;
function holdOn(id) {
  if (holdId !== null) return;
  holdId = id; $('holdBtn')?.classList.add('arm');
  holdT = setTimeout(() => setHold(true), 200); // 스치듯 잘못 누른 것으로는 안 보인다
}
function holdOff() { clearTimeout(holdT); holdId = null; setHold(false); }
function bindHold() {
  const b = $('holdBtn'); if (!b) return;
  b.onpointerdown = e => { if (e.button) return; e.preventDefault(); holdOn(e.pointerId); };
  b.oncontextmenu = e => e.preventDefault();
  b.onkeydown = e => { if (e.key !== ' ' && e.key !== 'Enter') return; e.preventDefault(); if (!e.repeat) holdOn('key'); };
  b.onkeyup = e => { if (e.key === ' ' || e.key === 'Enter') holdOff(); };
  b.onblur = () => { if (holdId === 'key') holdOff(); };
}
for (const ev of ['pointerup', 'pointercancel']) addEventListener(ev, e => { if (holdId === e.pointerId) holdOff(); }, true);
addEventListener('blur', () => holdOff());
document.addEventListener('visibilitychange', () => { if (document.hidden) holdOff(); });

const saveLocal = () => LS.set('jeopseon.local', JSON.stringify(V.local));
function localCtx() {
  const g = V.local.g, live = !g.winner;
  return {
    local: true, g, me: null, host: true, players: [], st: null,
    P: {
      hint: live && g.phase === 'hint' && !g.pending, waitJudge: false, judge: false,
      guess: live && g.phase === 'guess', pick: live && g.phase === 'guess', penalty: live && g.phase === 'penalty',
      foul: live && (g.phase === 'hint' || g.phase === 'guess'), seeKey: V.hold, end: false, explain: false, vote: false,
    },
    capName: t => `${E.TEAM[t].name} 팀장`, capMissing: () => false, pickerName: () => '',
    act: (a, x = {}) => {
      const before = g.turnNo, turn = g.turn;
      let r;
      if (a === 'hint') r = E.hint(g, x.w, x.n);
      else if (a === 'judge') r = E.judge(g, x.yes);
      else if (a === 'contact') r = E.contact(g, x.i);
      else if (a === 'stop') r = E.stop(g);
      else if (a === 'foul') { r = E.foul(g); if (r.ok) onFx('foul'); }
      else if (a === 'penalty') r = E.penalty(g, x.i);
      else if (a === 'penaltyAuto') r = E.penaltyAuto(g);
      if (r && r.err) return toast(r.err);
      if (r && r.k) onFx('flip:' + r.k, r.k === turn);
      if ((a === 'hint' || a === 'judge') && g.phase === 'guess') play('radio');
      if (g.turnNo !== before && !g.winner) { clearTimeout(V.bandT); V.bandT = setTimeout(() => { if (V.screen === 'local') band(g.turn); }, r && r.k ? 1500 : 0); }
      if (g.winner) { holdOff(); holdOver(); }
      V.local.sel = -1; saveLocal(); renderLocal();
    },
  };
}
function renderLocal() { V.screen = 'local'; renderGame(localCtx()); }

/* ───────── 시작 ───────── */
const r = cleanCode(new URLSearchParams(location.search).get('r'));
if (CODE_RE.test(r)) {
  if (V.name && SS.get('jeopseon.code') === r) connect(r, false);   // 새로고침: 같은 자리로
  else { renderPick(r); if (V.name) toast(`${r} 방에 들어가려면 '코드로 입장'을 눌러 주세요.`); }
} else renderTitle();
function fabShown() { const f = $('fab'); return !!f && getComputedStyle(f).display !== 'none'; } // 채팅 버튼이 보이는 화면에서만 안 읽은 수를 센다
addEventListener('resize', () => { if (V.screen === 'room' && !fabShown() && V.drawer) { V.drawer = false; layer.innerHTML = ''; } });
