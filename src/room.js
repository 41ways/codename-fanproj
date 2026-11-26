/**
 * 방 하나 = Durable Object 하나.
 *
 * 연결은 WebSocket Hibernation 으로 받는다. 아무도 손대지 않는 동안 방이 잠들어도
 * 판 상태는 storage('s')에 남아 있어 깨어나면 그대로 이어진다. 배포해도 방이 사라지지 않는다.
 * 소켓마다 attachment 에 { pid } 를 적어 두고, 보낼 때마다 그 사람 몫의 화면(view)을 만든다.
 */
import { DurableObject } from 'cloudflare:workers';
import { RoomCore } from './core.js';

const MAX_SOCKETS = 30;

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.core = null;
    ctx.blockConcurrencyWhile(async () => {
      const s = await ctx.storage.get('s');
      this.core = s ? new RoomCore(s) : null;
      // 배포·재시작으로 소켓이 끊겼는데 close 소식을 못 받은 사람은 끊긴 것으로 적는다 (유령 자리 방지)
      if (this.core && this.reconcile()) { await this.save(); await this.schedule(); }
    });
    // 핑은 방을 깨우지 않고 답한다
    try { ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"t":"ping"}', '{"t":"pong"}')); } catch {}
  }

  reconcile() {
    const live = this.online(), now = Date.now();
    let changed = false;
    for (const p of this.core.s.players) if (!p.off && !live.has(p.pid)) { p.off = now; changed = true; }
    return changed;
  }

  who(ws) { try { return ws.deserializeAttachment() || {}; } catch { return {}; } }
  online(except) {
    return new Set(this.ctx.getWebSockets().filter(w => w !== except && w.readyState === 1).map(w => this.who(w).pid).filter(Boolean));
  }
  send(ws, o) { try { ws.send(JSON.stringify(o)); return true; } catch { return false; } }

  async save() { if (this.core) await this.ctx.storage.put('s', this.core.s); }

  broadcast(except) {
    if (!this.core) return;
    const online = this.online(except), now = Date.now();
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === except) continue;
      const { pid } = this.who(ws);
      if (pid) this.send(ws, this.core.view(pid, online, now));
    }
  }

  async schedule() {
    if (!this.core) return;
    const at = this.core.nextAlarm(Date.now());
    if (at) await this.ctx.storage.setAlarm(at); else await this.ctx.storage.deleteAlarm();
  }

  async report(except) {
    if (!this.core || !this.env.LOBBY) return;
    const lobby = this.env.LOBBY.get(this.env.LOBBY.idFromName('main'));
    try { await lobby.fetch('https://l/put', { method: 'POST', body: JSON.stringify(this.core.summary(this.online(except))) }); } catch {}
  }

  async commit(except) {
    this.broadcast(except);
    await this.save();
    await this.schedule();
    await this.report(except);
  }

  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === '/probe') return Response.json({ free: !this.core || this.core.free });
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('웹소켓으로 붙어 주세요', { status: 426 });
    if (this.ctx.getWebSockets().length >= MAX_SOCKETS) return new Response('붐벼요', { status: 429 });

    const code = (url.searchParams.get('code') || '').toUpperCase();
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);

    if (!this.core) {
      if (url.searchParams.get('create') !== '1') {
        this.send(server, { t: 'err', msg: '그런 방이 없어요. 코드를 확인해 주세요.', fatal: true });
        server.close(4004, 'no room');
        return new Response(null, { status: 101, webSocket: client });
      }
      this.core = RoomCore.fresh(code);
    }

    const r = this.core.join(url.searchParams.get('pid'), url.searchParams.get('token'), url.searchParams.get('name'), Date.now());
    if (r.err) {
      this.send(server, { t: 'err', msg: r.err, fatal: true });
      server.close(4003, 'full');
      return new Response(null, { status: 101, webSocket: client });
    }
    // 같은 사람이 다른 탭에서 들어오면 예전 탭은 쉬게 한다
    for (const w of this.ctx.getWebSockets()) {
      if (w !== server && this.who(w).pid === r.pid) { this.send(w, { t: 'moved' }); try { w.close(4001, 'moved'); } catch {} }
    }
    server.serializeAttachment({ pid: r.pid });
    this.send(server, { t: 'welcome', pid: r.pid, token: r.token, code: this.core.s.code });
    await this.commit();
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, raw) {
    if (!this.core) return;
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (!m || m.t === 'ping') return this.send(ws, { t: 'pong' });
    const { pid } = this.who(ws);
    if (!pid) return;
    try {
      if (m.t === 'leave') {
        this.core.leave(pid, Date.now());
        this.send(ws, { t: 'left' });
        try { ws.close(1000, 'left'); } catch {}
        await this.commit(ws);
        return;
      }
      const r = this.core.msg(pid, m, Date.now());
      if (r.err) { if (r.err) this.send(ws, { t: 'err', msg: r.err }); return; }
      if (r.kick) for (const w of this.ctx.getWebSockets()) {
        if (r.kick.includes(this.who(w).pid)) { this.send(w, { t: 'kicked' }); try { w.close(4002, 'kicked'); } catch {} }
      }
      if (r.fx) for (const w of this.ctx.getWebSockets()) this.send(w, { t: 'fx', fx: r.fx });
      if (r.changed) await this.commit();
    } catch (e) {
      // 예외 하나로 방이 멈추지 않게: 알리고 지금 상태를 다시 보낸다
      this.send(ws, { t: 'err', msg: '서버에서 문제가 생겼어요. 다시 해 주세요.' });
      this.broadcast();
    }
  }

  async webSocketClose(ws, code) {
    try { ws.close(1000, 'bye'); } catch {}
    await this.gone(ws);
  }
  async webSocketError(ws) { await this.gone(ws); }

  async gone(ws) {
    if (!this.core) return;
    const { pid } = this.who(ws);
    if (pid && !this.online(ws).has(pid)) this.core.offline(pid, Date.now());
    try { this.core.tick(Date.now()); } catch {}
    await this.commit(ws);
  }

  async alarm() {
    if (!this.core) return;
    const now = Date.now();
    try {
      if (this.core.dead(now)) {
        const lobby = this.env.LOBBY && this.env.LOBBY.get(this.env.LOBBY.idFromName('main'));
        try { if (lobby) await lobby.fetch('https://l/gone', { method: 'POST', body: JSON.stringify({ code: this.core.s.code }) }); } catch {}
        this.core = null;
        await this.ctx.storage.deleteAll();
        return;
      }
      const fixed = this.reconcile();
      if (this.core.tick(now) || fixed) { this.broadcast(); await this.save(); await this.report(); }
    } catch {}
    await this.schedule();
  }
}
