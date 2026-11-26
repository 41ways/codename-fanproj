/**
 * 열린 방 목록.
 * 방마다 DO가 따로라 밖에서는 어떤 방이 있는지 모른다. 그래서 방이 사람이 드나들거나
 * 판이 바뀔 때 스스로 여기에 형편을 적는다. 오래 소식이 없는 방은 목록에서 내린다.
 */
import { DurableObject } from 'cloudflare:workers';

const STALE_MS = 20 * 60 * 1000;
const MAX_ROOMS = 300;

export class Lobby extends DurableObject {
  async rooms() { return (await this.ctx.storage.get('rooms')) || {}; }

  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === '/put') {
      const r = await req.json();
      const rooms = await this.rooms();
      if (!r.n) delete rooms[r.code]; else rooms[r.code] = { ...r, at: Date.now() };
      await this.ctx.storage.put('rooms', prune(rooms));
      return Response.json({ ok: true });
    }
    if (url.pathname === '/gone') {
      const { code } = await req.json();
      const rooms = await this.rooms(); delete rooms[code];
      await this.ctx.storage.put('rooms', rooms);
      return Response.json({ ok: true });
    }
    const all = Object.values(prune(await this.rooms())).filter(r => r.n > 0);
    if (url.pathname === '/count') return Response.json({ rooms: all.length, sockets: all.reduce((s, r) => s + r.n, 0) });
    const list = all.filter(r => !r.priv)
      .sort((a, b) => (a.phase === 'lobby' ? 0 : 1) - (b.phase === 'lobby' ? 0 : 1) || b.at - a.at)
      .slice(0, 40)
      .map(({ code, title, n, max, phase, host }) => ({ code, title, n, max, phase, host }));
    return Response.json({ rooms: list, people: all.reduce((s, r) => s + r.n, 0) });
  }
}

function prune(rooms) {
  const cut = Date.now() - STALE_MS;
  const live = Object.values(rooms).filter(r => r.at > cut).sort((a, b) => b.at - a.at).slice(0, MAX_ROOMS);
  return Object.fromEntries(live.map(r => [r.code, r]));
}
