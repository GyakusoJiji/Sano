// サーバーなしの遊び方(ブラウザ内の接続と、公開用ビルド)を確かめる。
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalSocket } from '../server/local.js';
import { chooseMove } from '../server/ai.js';
import { randomHex, randomInt } from '../server/random.js';
import { build } from '../scripts/build-fvtools.mjs';

const FAST = { cpuMinMs: 1, cpuMaxMs: 2 };
const SAVE_KEY = 'sano.game.v1';

function memoryStorage() {
  const map = new Map();
  return {
    map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, v),
    removeItem: (k) => map.delete(k),
  };
}

// 受信したメッセージを順に取り出せるようにする
function connect(storage) {
  const socket = new LocalSocket({ storage, timing: FAST });
  const inbox = [];
  const waiters = [];
  const notify = () => { for (const w of [...waiters]) w(); };
  socket.addEventListener('message', (e) => {
    inbox.push(JSON.parse(e.data));
    notify();
  });
  const opened = new Promise((resolve) => socket.addEventListener('open', resolve));
  const waitFor = (pred, ms = 8000) => new Promise((resolve, reject) => {
    const check = () => {
      const index = inbox.findIndex(pred);
      if (index < 0) return;
      waiters.splice(waiters.indexOf(check), 1);
      clearTimeout(timer);
      resolve(inbox.splice(0, index + 1)[index]);
    };
    const timer = setTimeout(() => {
      waiters.splice(waiters.indexOf(check), 1);
      reject(new Error(`タイムアウト: ${JSON.stringify(inbox.slice(-2)).slice(0, 300)}`));
    }, ms);
    waiters.push(check);
    check();
  });
  return { socket, opened, waitFor, send: (obj) => socket.send(JSON.stringify(obj)) };
}

test('乱数は範囲内で、偏りなく全ての値が出る', () => {
  const seen = new Set();
  for (let i = 0; i < 2000; i++) {
    const n = randomInt(7);
    assert.ok(Number.isInteger(n) && n >= 0 && n < 7);
    seen.add(n);
  }
  assert.equal(seen.size, 7);
  assert.throws(() => randomInt(0), RangeError);
  assert.match(randomHex(16), /^[0-9a-f]{32}$/);
});

test('サーバーなしでCPU戦を最後まで打ち、部屋に戻って再戦できる', async () => {
  const storage = memoryStorage();
  const me = connect(storage);
  await me.opened;
  me.send({ t: 'create', name: 'テスト', cpu: 3, difficulty: 'hard', autoStart: true, target: 100 });
  await me.waitFor((m) => m.t === 'joined');
  const deadline = Date.now() + 30_000;
  for (;;) {
    assert.ok(Date.now() < deadline, '時間内に終わらない');
    const msg = await me.waitFor((m) => m.t === 'state' || m.t === 'error');
    assert.equal(msg.t, 'state', msg.message);
    const { game } = msg;
    if (game.phase === 'gameOver') break;
    if (game.phase === 'roundEnd') me.send({ t: 'nextRound' });
    else if (game.current === game.you) {
      const move = chooseMove(game, 'normal');
      me.send({ ...move, t: move.type });
    }
  }
  me.send({ t: 'toLobby' });
  await me.waitFor((m) => m.t === 'state' && m.room.status === 'lobby');
  me.send({ t: 'start' });
  const again = await me.waitFor((m) => m.t === 'state' && m.game?.round === 1);
  assert.equal(again.game.players.every((p) => p.score === 0), true);
  me.socket.close();
});

test('再読み込みしても同じ手札で続きから遊べる', async () => {
  const storage = memoryStorage();
  const first = connect(storage);
  await first.opened;
  first.send({ t: 'create', name: 'A', cpu: 2, difficulty: 'easy', autoStart: true, target: 400 });
  const { code, token } = await first.waitFor((m) => m.t === 'joined');
  const before = await first.waitFor((m) => m.t === 'state' && m.game);
  first.socket.close();
  assert.ok(storage.map.has(SAVE_KEY));

  const second = connect(storage);
  await second.opened;
  second.send({ t: 'rejoin', code, token });
  await second.waitFor((m) => m.t === 'joined');
  const after = await second.waitFor((m) => m.t === 'state' && m.game);
  assert.equal(after.room.code, code);
  const handIds = (view) => view.game.hand.map((c) => c.id).sort((a, b) => a - b);
  // 再接続までにCPUが動く可能性はあるが、自分の手札は自分が動かない限り変わらない
  if (before.game.current !== before.game.you) assert.ok(handIds(before).every((id) => handIds(after).includes(id)));
  else assert.deepEqual(handIds(after), handIds(before));
  assert.equal(after.game.round, before.game.round);

  // 復元後も対局が進む
  const seat = after.game.you;
  if (after.game.current === seat) {
    const move = chooseMove(after.game, 'normal');
    second.send({ ...move, t: move.type });
  }
  await second.waitFor((m) => m.t === 'state' && m.events.length > 0);
  second.socket.close();
});

test('退出すると保存が消え、間違った合言葉では戻れない', async () => {
  const storage = memoryStorage();
  const first = connect(storage);
  await first.opened;
  first.send({ t: 'create', name: 'A', cpu: 1, autoStart: true });
  const { code } = await first.waitFor((m) => m.t === 'joined');
  await first.waitFor((m) => m.t === 'state' && m.game);
  first.socket.close();

  const second = connect(storage);
  await second.opened;
  second.send({ t: 'rejoin', code, token: 'wrong' });
  await second.waitFor((m) => m.t === 'rejoinFailed');
  second.socket.close();

  const third = connect(storage);
  await third.opened;
  third.send({ t: 'create', name: 'B', cpu: 1, autoStart: true });
  await third.waitFor((m) => m.t === 'state' && m.game);
  third.send({ t: 'leave' });
  await third.waitFor((m) => m.t === 'left');
  assert.equal(storage.map.has(SAVE_KEY), false);
  third.socket.close();
});

test('壊れた保存データでも起動でき、保存は消される', async () => {
  for (const broken of ['{not json', 'null', '{"seats":1}', '[]', '{"code":"A","seats":[{}],"game":{"hands":1}}']) {
    const storage = memoryStorage();
    storage.setItem(SAVE_KEY, broken);
    const me = connect(storage);
    await me.opened;
    me.send({ t: 'create', name: 'A', cpu: 1, autoStart: true });
    const state = await me.waitFor((m) => m.t === 'state' && m.game);
    assert.equal(state.game.hand.length, 7);
    me.socket.close();
  }
});

test('保存先が使えない環境でも遊べる', async () => {
  const throwing = {
    getItem() { throw new Error('blocked'); },
    setItem() { throw new Error('blocked'); },
    removeItem() { throw new Error('blocked'); },
  };
  const me = connect(throwing);
  await me.opened;
  me.send({ t: 'create', name: 'A', cpu: 1, autoStart: true });
  const state = await me.waitFor((m) => m.t === 'state' && m.game);
  assert.equal(state.game.hand.length, 7);
  me.socket.close();
});

test('画面に出る文字列に日本語が混ざっていない', () => {
  const JAPANESE = /[\u3040-\u30ff\u4e00-\u9fff]/;
  const stripComments = (code) => code
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|\s)\/\/.*$/gm, '$1');
  const root = new URL('../', import.meta.url);
  const consoleOutput = /console\.(error|warn|log)\(.*$/gm;
  for (const file of ['public/index.html', 'public/app.js', 'public/themes.js', 'public/theme-store.js', 'public/theme-editor.js', 'public/boot.js', 'public/style.css', 'server/engine.js', 'server/ruleset.js', 'server/room.js', 'server/local.js', 'server/ai.js', 'server/app.js']) {
    const code = stripComments(readFileSync(new URL(file, root), 'utf8')).replace(consoleOutput, '');
    // 保存データの検証エラーは利用者に見せない開発者向けの内部メッセージ
    const lines = code.split('\n').filter((line) => JAPANESE.test(line) && !line.includes('new Error('));
    assert.deepEqual(lines, [], file);
  }
});

test('公開用ビルドは静的ファイルだけで完結し、サーバーや Node.js に依存しない', () => {
  const out = mkdtempSync(join(tmpdir(), 'sano-build-'));
  try {
    const { outDir, version } = build(join(out, 'site'));
    const html = readFileSync(join(outDir, 'index.html'), 'utf8');
    assert.match(html, /<html lang="en" data-mode="local">/);
    assert.match(html, /Content-Security-Policy/);
    for (const name of ['boot.js', 'style.css', 'icon.svg', 'app.js']) {
      assert.ok(html.includes(`"./${version}/${name}"`), name);
      assert.ok(existsSync(join(outDir, version, name)), name);
    }
    for (const name of ['ruleset.js', 'theme-store.js', 'theme-editor.js']) {
      assert.ok(existsSync(join(outDir, version, name)), name);
    }
    assert.equal(/(src|href)="\/[^/]/.test(html), false, 'ルート相対のパスが残っている');

    const files = readdirSync(join(outDir, version)).filter((f) => f.endsWith('.js'));
    for (const file of files) {
      const code = readFileSync(join(outDir, version, file), 'utf8');
      assert.equal(/from 'node:|from 'ws'|require\(|process\./.test(code), false, `${file} が Node.js に依存している`);
      // 相対 import の先がすべて同じフォルダに揃っている
      for (const [, target] of code.matchAll(/(?:from |import\()'\.\/([^']+)'/g)) {
        assert.ok(existsSync(join(outDir, version, target)), `${file} -> ${target}`);
      }
    }
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
