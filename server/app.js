// HTTP(静的ファイル配信)と WebSocket の入口。
import { createServer } from 'node:http';
import { readFileSync, readdirSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { RoomManager } from './room.js';

const PUBLIC_DIR = fileURLToPath(new URL('../public/', import.meta.url));
// ルールの定義は画面側でも使うので、これだけ server/ から配信する
const SHARED_FILE = fileURLToPath(new URL('./ruleset.js', import.meta.url));
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
};
const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};
const MAX_MESSAGE_BYTES = 4096;
const RATE_BURST = 40;
const RATE_PER_SEC = 10;
const HEARTBEAT_MS = 30_000;

// 起動時に読み込んだファイルだけを配信する(パス結合をしないのでディレクトリ外に出られない)
function loadStaticFiles() {
  const files = new Map();
  for (const name of readdirSync(PUBLIC_DIR)) {
    const type = TYPES[extname(name)];
    if (type) files.set(`/${name}`, { body: readFileSync(join(PUBLIC_DIR, name)), type });
  }
  files.set('/ruleset.js', { body: readFileSync(SHARED_FILE), type: TYPES['.js'] });
  files.set('/', files.get('/index.html'));
  return files;
}

export function createApp({ timing, maxRooms, maxConnections = 5000 } = {}) {
  const files = loadStaticFiles();
  const manager = new RoomManager({ timing, maxRooms });

  const server = createServer((req, res) => {
    const { pathname } = new URL(req.url, 'http://localhost');
    if (pathname === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, rooms: manager.rooms.size }));
      return;
    }
    const file = files.get(pathname);
    if (!file || (req.method !== 'GET' && req.method !== 'HEAD')) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    res.writeHead(200, { 'Content-Type': file.type, 'Cache-Control': 'no-cache', ...SECURITY_HEADERS });
    res.end(req.method === 'HEAD' ? undefined : file.body);
  });

  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: MAX_MESSAGE_BYTES });

  wss.on('connection', (ws) => {
    if (wss.clients.size > maxConnections) {
      ws.close(1013, 'busy');
      return;
    }
    const conn = {
      session: null,
      send(obj) {
        if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(obj));
      },
    };
    let tokens = RATE_BURST;
    let lastRefill = Date.now();
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });

    ws.on('message', (data, isBinary) => {
      const now = Date.now();
      tokens = Math.min(RATE_BURST, tokens + ((now - lastRefill) / 1000) * RATE_PER_SEC);
      lastRefill = now;
      if (tokens < 1) {
        ws.close(1008, 'rate limit');
        return;
      }
      tokens -= 1;
      if (isBinary) return;
      let msg;
      try {
        msg = JSON.parse(data.toString());
      } catch {
        conn.send({ t: 'error', code: 'bad_message', message: 'Unknown action.' });
        return;
      }
      try {
        manager.handle(conn, msg);
      } catch (err) {
        console.error('メッセージ処理中のエラー', err);
        conn.send({ t: 'error', code: 'server_error', message: 'Something went wrong on the server.' });
      }
    });

    ws.on('close', () => manager.disconnect(conn));
    ws.on('error', (err) => console.error('WebSocketエラー', err.message));
  });

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      ws.ping();
    }
  }, HEARTBEAT_MS);
  heartbeat.unref();

  const close = () => new Promise((resolve) => {
    clearInterval(heartbeat);
    clearInterval(manager.sweeper);
    for (const room of [...manager.rooms.values()]) room.destroy();
    for (const ws of wss.clients) ws.terminate();
    wss.close(() => server.close(() => resolve()));
  });

  return { server, manager, close };
}
