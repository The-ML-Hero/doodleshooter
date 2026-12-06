// LAN multiplayer transport. When the game is served by serve.py, it relays every player's messages
// over a WebSocket (/lan) instead of going through the public PeerJS service and WebRTC, so a local
// network with no internet can play. LanPeer and LanConn copy the small part of the PeerJS API that
// net.js uses (open/error/connection events, connect, send, close, destroy), so the lobby code above
// them does not change at all.

// is the page being served by our relay? (a plain static host answers 404 or with the page itself)
export async function detectLan() {
  try {
    const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 1500);
    const r = await fetch('./lan/info', { cache: 'no-store', signal: ctl.signal }); clearTimeout(timer);
    if (!r.ok) return null; const j = await r.json(); return j && j.lan ? j : null;
  } catch (e) { return null; }
}

class Emitter {
  constructor() { this._h = {}; }
  on(e, f) { (this._h[e] || (this._h[e] = [])).push(f); return this; }
  off(e, f) { const l = this._h[e]; if (l) { const i = l.indexOf(f); if (i >= 0) l.splice(i, 1); } return this; }
  _emit(e, ...a) { const l = this._h[e]; if (l) for (const f of [...l]) { try { f(...a); } catch (err) { console.error(err); } } }
}

class LanConn extends Emitter {
  constructor(owner, remote, cid, metadata) { super(); this._o = owner; this.peer = remote; this.cid = cid; this.metadata = metadata || {}; this.open = false; this._closed = false; }
  send(d) { if (this.open) this._o._send({ op: 'data', to: this.peer, cid: this.cid, d }); }
  close() { if (this._closed) return; this._o._send({ op: 'close', to: this.peer, cid: this.cid }); this._end(); }
  _opened() { if (this._closed || this.open) return; this.open = true; this._emit('open'); }
  _end() { if (this._closed) return; this._closed = true; this.open = false; this._o.conns.delete(this.cid); this._emit('close'); }
}

export class LanPeer extends Emitter {
  constructor(id) {
    super(); this.id = null; this.destroyed = false; this.disconnected = false; this.conns = new Map(); this._want = id || null;
    const url = (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + location.pathname.replace(/[^/]*$/, '') + 'lan';
    const ws = this.ws = new WebSocket(url); let opened = false;
    ws.onopen = () => this._send({ op: 'hello', id: this._want });
    ws.onmessage = (ev) => { let m; try { m = JSON.parse(ev.data); } catch (e) { return; } if (m.op === 'ok') opened = true; this._msg(m); };
    ws.onerror = () => { if (!opened) { const e = new Error('lan relay unreachable'); e.type = 'network'; this._emit('error', e); } };
    ws.onclose = () => { if (this.destroyed) return; this.disconnected = true; for (const c of [...this.conns.values()]) c._end(); if (opened) this._emit('disconnected'); };
  }
  _send(o) { if (this.ws.readyState === 1) this.ws.send(JSON.stringify(o)); }
  _msg(m) {
    const c = m.cid != null ? this.conns.get(m.cid) : null;
    switch (m.op) {
      case 'ok': this.id = m.id; this._emit('open', m.id); break;
      case 'taken': { const e = new Error(`ID "${m.id}" is taken`); e.type = 'unavailable-id'; this._emit('error', e); break; }
      case 'connection': { const conn = new LanConn(this, m.from, m.cid, m.meta); this.conns.set(m.cid, conn); this._emit('connection', conn); setTimeout(() => conn._opened(), 0); break; }
      case 'opened': if (c) c._opened(); break;
      case 'unavailable': { const e = new Error(`Could not connect to peer ${m.to}`); e.type = 'peer-unavailable'; this._emit('error', e); if (c) c._end(); break; }
      case 'data': if (c) c._emit('data', m.d); break;
      case 'close': if (c) c._end(); break;
      case 'gone': for (const k of [...this.conns.values()]) if (k.peer === m.id) k._end(); break;
    }
  }
  connect(to, opts = {}) {
    const cid = Math.random().toString(36).slice(2) + Date.now().toString(36);
    const conn = new LanConn(this, to, cid, opts.metadata); this.conns.set(cid, conn);
    this._send({ op: 'connect', to, cid, meta: opts.metadata || null }); return conn;
  }
  reconnect() { /* the relay connection does not come back; the game treats it as a dropped lobby */ }
  destroy() { if (this.destroyed) return; for (const c of [...this.conns.values()]) c.close(); this.destroyed = true; try { this.ws.close(); } catch (e) { /* ignore */ } }
}
