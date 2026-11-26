/**
 * 접선 — 들머리.
 *   GET /new                  아직 아무도 없는 방 코드 하나
 *   GET /ws?code=&pid=&token=&name=[&create=1]   그 방에 웹소켓으로 붙기
 *   GET /rooms                열린 방 목록
 *   GET /healthz              지금 열린 방과 사람 수 (배포 전에 확인)
 * 그 밖의 주소는 public/ 의 정적 파일.
 */
import { Room } from './room.js';
import { Lobby } from './lobby.js';
export { Room, Lobby };

const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_RE = /^[A-HJ-NP-Z2-9]{4}$/;
const newCode = () => Array.from({ length: 4 }, () => ALPHA[Math.floor(Math.random() * ALPHA.length)]).join('');
const lobby = env => env.LOBBY.get(env.LOBBY.idFromName('main'));
const json = (o, s = 200) => Response.json(o, { status: s, headers: { 'cache-control': 'no-store' } });

// 이 페이지와 로컬 개발에서만 받는다
const okOrigin = (origin, self) => !origin || origin === self
  || /^https:\/\/41ways\.github\.io$/.test(origin)
  || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const origin = req.headers.get('Origin');
    const api = ['/new', '/ws', '/rooms', '/healthz'].includes(url.pathname);
    if (api && !okOrigin(origin, url.origin)) return new Response('다른 곳에서는 붙을 수 없어요', { status: 403 });

    if (url.pathname === '/new') {
      for (let i = 0; i < 5; i++) {
        const code = newCode();
        const free = await env.ROOM.get(env.ROOM.idFromName(code)).fetch('https://r/probe').then(r => r.json()).catch(() => ({ free: true }));
        if (free.free) return json({ code });
      }
      return json({ code: newCode() });
    }
    if (url.pathname === '/ws') {
      if (req.headers.get('Upgrade') !== 'websocket') return new Response('웹소켓으로 붙어 주세요', { status: 426 });
      const code = (url.searchParams.get('code') || '').toUpperCase();
      if (!CODE_RE.test(code)) return new Response('방 코드가 이상해요', { status: 400 });
      return env.ROOM.get(env.ROOM.idFromName(code)).fetch(req);
    }
    if (url.pathname === '/rooms') {
      const r = await lobby(env).fetch('https://l/list').catch(() => null);
      return r ? json(await r.json()) : json({ rooms: [], people: 0 });
    }
    if (url.pathname === '/healthz') {
      const r = await lobby(env).fetch('https://l/count').catch(() => null);
      const c = r ? await r.json() : { rooms: null, sockets: null };
      return json({ ok: true, ...c });
    }
    return env.ASSETS.fetch(req);
  },
};
