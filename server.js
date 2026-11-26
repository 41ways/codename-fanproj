/**
 * 로컬 개발 서버. Cloudflare 없이 같은 방 로직(src/core.js)을 Node 로 돌린다.
 *   node server.js [port]      기본 8787
 * public/ 을 그대로 내주고, /new /ws /rooms /healthz 를 워커와 같은 모양으로 받는다.
 */
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { RoomCore } from './src/core.js';

const PORT = Number(process.argv[2]) || 8787;
const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.png': 'image/png', '.json': 'application/json', '.svg': 'image/svg+xml' };
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newCode = () => Array.from({ length: 4 }, () => ALPHA[Math.floor(Math.random() * ALPHA.length)]).join('');

const rooms = new Map();   // code → { core, socks: Set<ws> }
const online = R => new Set([...R.socks].filter(w => w.readyState === 1).map(w => w.pid));
const send = (ws, o) => { try { ws.send(JSON.stringify(o)); return true; } catch { return false; } };
function broadcast(R) { const on = online(R), now = Date.now(); for (const w of R.socks) send(w, R.core.view(w.pid, on, now)); }

setInterval(() => {
  const now = Date.now();
  for (const [code, R] of rooms) {
    if (R.core.dead(now)) { rooms.delete(code); continue; }
    try { if (R.core.tick(now)) broadcast(R); } catch (e) { console.error(e); }
  }
}, 500);

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const j = o => { res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(o)); };
  if (url.pathname === '/new') { let c; do c = newCode(); while (rooms.has(c) && !rooms.get(c).core.free); return j({ code: c }); }
  if (url.pathname === '/rooms') {
    const list = [...rooms.values()].map(R => R.core.summary(online(R))).filter(r => r.n > 0 && !r.priv)
      .map(({ code, title, n, max, phase, host }) => ({ code, title, n, max, phase, host }));
    return j({ rooms: list, people: list.reduce((s, r) => s + r.n, 0) });
  }
  if (url.pathname === '/healthz') return j({ ok: true, rooms: rooms.size });
  let p = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
  if (p.endsWith('/')) p += 'index.html';
  try {
    const body = await readFile(join(ROOT, p));
    res.writeHead(200, { 'content-type': TYPES[extname(p)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(body);
  } catch { res.writeHead(404); res.end('없어요'); }
});

const wss = new WebSocketServer({ server, path: '/ws' });
wss.on('connection', (ws, req) => {
  const q = new URL(req.url, 'http://x').searchParams;
  const code = (q.get('code') || '').toUpperCase();
  let R = rooms.get(code);
  if (!R) {
    if (q.get('create') !== '1') { send(ws, { t: 'err', msg: '그런 방이 없어요. 코드를 확인해 주세요.', fatal: true }); return ws.close(4004); }
    R = { core: RoomCore.fresh(code), socks: new Set() }; rooms.set(code, R);
  }
  const r = R.core.join(q.get('pid'), q.get('token'), q.get('name'), Date.now());
  if (r.err) { send(ws, { t: 'err', msg: r.err, fatal: true }); return ws.close(4003); }
  for (const w of R.socks) if (w.pid === r.pid) { send(w, { t: 'moved' }); w.close(4001); R.socks.delete(w); }
  ws.pid = r.pid; R.socks.add(ws);
  send(ws, { t: 'welcome', pid: r.pid, token: r.token, code });
  broadcast(R);

  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (m.t === 'ping') return send(ws, { t: 'pong' });
    try {
      if (m.t === 'leave') { R.core.leave(ws.pid); send(ws, { t: 'left' }); R.socks.delete(ws); ws.close(1000); return broadcast(R); }
      const res = R.core.msg(ws.pid, m, Date.now());
      if (res.err) return send(ws, { t: 'err', msg: res.err });
      if (res.kick) for (const w of R.socks) if (res.kick.includes(w.pid)) { send(w, { t: 'kicked' }); w.close(4002); R.socks.delete(w); }
      if (res.fx) for (const w of R.socks) send(w, { t: 'fx', fx: res.fx });
      if (res.changed) broadcast(R);
    } catch (e) { console.error(e); send(ws, { t: 'err', msg: '서버에서 문제가 생겼어요.' }); }
  });
  ws.on('close', () => {
    R.socks.delete(ws);
    if (![...R.socks].some(w => w.pid === ws.pid)) R.core.offline(ws.pid, Date.now());
    broadcast(R);
  });
});

server.listen(PORT, () => console.log(`접선 로컬 서버 http://localhost:${PORT}`));
