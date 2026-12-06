#!/usr/bin/env python3
"""Game server: serves the game, and relays LAN multiplayer.

    python3 serve.py [port] [--lan]

Without --lan it listens on this machine only (127.0.0.1), like before. With --lan it listens on
every network interface, prints the addresses other players on your network should open, and they
can play together with no internet at all.

LAN multiplayer: online play normally finds lobbies through the public PeerJS service and connects
browsers directly over WebRTC. When the page is served from here, the game sees /lan/info and
instead connects every player to this server over a WebSocket (/lan), which relays their messages:
a tiny stand-in for PeerJS that needs nothing but Python's standard library.
"""
import base64, hashlib, http.server, json, os, secrets, socket, struct, sys, threading

os.chdir(os.path.dirname(os.path.abspath(__file__)))
args = [a for a in sys.argv[1:] if not a.startswith('--')]
LAN = '--lan' in sys.argv
PORT = int(args[0]) if args else 8765
HOST = '0.0.0.0' if LAN else '127.0.0.1'
WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'


def lan_addresses():
    """This machine's addresses on the local network (best effort, works offline)."""
    found = set()
    try:  # the address the OS would route outward from (no packet is sent)
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.connect(('10.255.255.255', 1)); found.add(s.getsockname()[0]); s.close()
    except OSError:
        pass
    try:
        for a in socket.gethostbyname_ex(socket.gethostname())[2]: found.add(a)
    except OSError:
        pass
    return sorted(a for a in found if not a.startswith('127.'))


# ---------------- the relay ----------------
peers = {}             # peer id -> Client
peers_lock = threading.Lock()


class Client:
    def __init__(self, handler):
        self.h = handler; self.id = None; self.lock = threading.Lock(); self.alive = True

    def send(self, obj):
        data = json.dumps(obj, separators=(',', ':')).encode()
        n = len(data)
        head = bytes([0x81]) + (bytes([n]) if n < 126 else bytes([126]) + struct.pack('>H', n) if n < 65536 else bytes([127]) + struct.pack('>Q', n))
        with self.lock:
            if not self.alive:
                return
            try:
                self.h.wfile.write(head + data); self.h.wfile.flush()
            except OSError:
                self.alive = False


def deliver(to, obj):
    with peers_lock:
        c = peers.get(to)
    if c:
        c.send(obj)
    return c is not None


def handle(c, msg):
    op = msg.get('op')
    if op == 'hello':
        want = msg.get('id') or 'lan-' + secrets.token_hex(5)
        with peers_lock:
            if want in peers:
                taken = True
            else:
                taken = False; peers[want] = c; c.id = want
        c.send({'op': 'taken', 'id': want} if taken else {'op': 'ok', 'id': want})
        return
    if c.id is None:
        return
    to, cid = msg.get('to'), msg.get('cid')
    if op == 'connect':
        if deliver(to, {'op': 'connection', 'from': c.id, 'cid': cid, 'meta': msg.get('meta')}):
            c.send({'op': 'opened', 'cid': cid})
        else:
            c.send({'op': 'unavailable', 'to': to, 'cid': cid})
    elif op == 'data':
        deliver(to, {'op': 'data', 'from': c.id, 'cid': cid, 'd': msg.get('d')})
    elif op == 'close':
        deliver(to, {'op': 'close', 'from': c.id, 'cid': cid})


def read_frames(rfile):
    """Yield (opcode, payload) for each complete WebSocket message from the client."""
    buf, first_op = b'', None
    while True:
        h = rfile.read(2)
        if len(h) < 2:
            return
        fin, op, masked, n = h[0] & 0x80, h[0] & 0x0F, h[1] & 0x80, h[1] & 0x7F
        if n == 126:
            n = struct.unpack('>H', rfile.read(2))[0]
        elif n == 127:
            n = struct.unpack('>Q', rfile.read(8))[0]
        mask = rfile.read(4) if masked else b'\0\0\0\0'
        data = bytearray(rfile.read(n))
        for i in range(len(data)):
            data[i] ^= mask[i & 3]
        if op >= 8:                       # control frames come whole, between fragments
            yield op, bytes(data); continue
        if op != 0:
            first_op, buf = op, b''
        buf += data
        if fin:
            yield first_op, buf; buf = b''


class H(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store'); super().end_headers()

    def log_message(self, *a):
        pass

    def do_GET(self):
        if self.path.startswith('/lan/info'):
            body = json.dumps({'lan': True, 'shared': LAN, 'port': PORT, 'urls': [f'http://{a}:{PORT}/' for a in lan_addresses()] if LAN else []}).encode()
            self.send_response(200); self.send_header('Content-Type', 'application/json'); self.send_header('Content-Length', str(len(body))); self.end_headers(); self.wfile.write(body)
            return
        if self.path.split('?')[0] == '/lan' and self.headers.get('Upgrade', '').lower() == 'websocket':
            return self.websocket()
        return super().do_GET()

    def websocket(self):
        key = self.headers.get('Sec-WebSocket-Key', '')
        accept = base64.b64encode(hashlib.sha1((key + WS_GUID).encode()).digest()).decode()
        self.send_response_only(101); self.send_header('Upgrade', 'websocket'); self.send_header('Connection', 'Upgrade'); self.send_header('Sec-WebSocket-Accept', accept)
        http.server.BaseHTTPRequestHandler.end_headers(self); self.wfile.flush()
        try:
            self.connection.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        except OSError:
            pass
        c = Client(self)
        try:
            for op, payload in read_frames(self.rfile):
                if op == 8:
                    break
                if op == 9:                   # ping -> pong
                    with c.lock:
                        self.wfile.write(bytes([0x8A, len(payload)]) + payload); self.wfile.flush()
                    continue
                if op == 1:
                    try:
                        handle(c, json.loads(payload))
                    except (ValueError, AttributeError):
                        pass
        except OSError:
            pass
        finally:
            c.alive = False
            if c.id:
                with peers_lock:
                    if peers.get(c.id) is c:
                        del peers[c.id]
                    others = list(peers.values())
                for o in others:
                    o.send({'op': 'gone', 'id': c.id})
        self.close_connection = True


class Server(http.server.ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


if __name__ == '__main__':
    srv = Server((HOST, PORT), H)
    if LAN:
        print(f'Serving on port {PORT} for your local network. Other players open:', flush=True)
        for u in [f'http://{a}:{PORT}/' for a in lan_addresses()] or [f'http://<this machine\'s IP>:{PORT}/']:
            print('   ', u, flush=True)
        print('Then: Play Online -> Create lobby on one machine, Quick Play or the code on the others.', flush=True)
    else:
        print(f'Serving on http://127.0.0.1:{PORT}/ (this machine only; add --lan to play over your network)', flush=True)
    srv.serve_forever()
