// 実際にサーバーを立て、WebSocket クライアントで通しの動作を確かめる。
import test from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createApp } from '../server/app.js';
import { chooseMove } from '../server/ai.js';
import { sanitizeName } from '../server/room.js';
import { DEFAULT_RULESET, NUMBERS, SPECIAL_RANKS } from '../server/ruleset.js';

const FAST = {
  cpuMinMs: 1,
  cpuMaxMs: 2,
  disconnectedMs: 2,
  turnMs: 60,
  roundMs: 20,
  lobbyGraceMs: 30,
  emptyRoomTtlMs: 50,
};

async function withServer(fn, options = {}) {
  const app = createApp({ timing: FAST, ...options });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  try {
    await fn({ port, app });
  } finally {
    await app.close();
  }
}

class Client {
  constructor(port) {
    this.ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    this.inbox = [];
    this.waiters = [];
    this.lastState = null;
    this.ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.t === 'state') this.lastState = msg;
      this.inbox.push(msg);
      for (const waiter of [...this.waiters]) waiter();
    });
    this.ws.on('close', (code) => { this.closeCode = code; });
    this.opened = new Promise((resolve) => this.ws.on('open', resolve));
  }

  send(obj) { this.ws.send(JSON.stringify(obj)); }

  // 条件に合うメッセージが届くまで待つ
  waitFor(pred, ms = 5000) {
    return new Promise((resolve, reject) => {
      const check = () => {
        const index = this.inbox.findIndex(pred);
        if (index >= 0) {
          this.waiters = this.waiters.filter((w) => w !== check);
          clearTimeout(timer);
          resolve(this.inbox.splice(0, index + 1)[index]);
        }
      };
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w !== check);
        reject(new Error(`タイムアウト(切断コード ${this.closeCode ?? 'なし'}): ${JSON.stringify(this.inbox.slice(-3))}`));
      }, ms);
      this.waiters.push(check);
      check();
    });
  }

  close() { this.ws.close(); }
}

test('静的ファイルとヘルスチェック、パス外へのアクセス拒否', async () => {
  await withServer(async ({ port }) => {
    const base = `http://127.0.0.1:${port}`;
    const health = await fetch(`${base}/healthz`);
    assert.equal(health.status, 200);
    const page = await fetch(`${base}/`);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-security-policy'), /default-src 'self'/);
    for (const path of ['/../package.json', '/..%2fpackage.json', '/server/engine.js', '/nope.js']) {
      const res = await fetch(`${base}${path}`);
      assert.equal(res.status, 404, path);
    }
  });
});

test('画面が使うルールの定義を配信し、テーマのルールでCPU戦を始められる', async () => {
  await withServer(async ({ port }) => {
    const shared = await fetch(`http://127.0.0.1:${port}/ruleset.js`);
    assert.equal(shared.status, 200);
    assert.match(shared.headers.get('content-type'), /text\/javascript/);
    assert.match(await shared.text(), /export function validateRuleset/);

    // 実際の WebSocket の上限を通ることも確かめる
    const ruleset = structuredClone(DEFAULT_RULESET);
    ruleset.scoring.target = 10000;
    ruleset.scoring.penaltyMultiplier = 4.5;
    for (const rank of SPECIAL_RANKS) {
      ruleset.scoring.values[rank] = 200;
      ruleset.cards[rank].enabled = false;
    }
    for (const n of NUMBERS) ruleset.cards.numbers.copies[n] = 2; // 山札の下限を満たす
    const me = new Client(port);
    await me.opened;
    me.send({
      t: 'create', name: 'x'.repeat(12), cpu: 5, difficulty: 'hard', autoStart: true, ruleset,
    });
    const started = await me.waitFor((m) => m.t === 'state' || m.t === 'error');
    assert.equal(started.t, 'state', started.message);
    assert.equal(started.game.target, 10000);
    assert.equal(started.room.solo, true);
    assert.ok(started.game.hand.every((c) => typeof c.rank === 'number'));

    const bad = new Client(port);
    await bad.opened;
    bad.send({
      t: 'create', name: 'B', cpu: 1, autoStart: true, ruleset: { ...ruleset, cards: {} },
    });
    const rejected = await bad.waitFor((m) => m.t === 'error');
    assert.equal(rejected.code, 'bad_ruleset');
    me.close();
    bad.close();
  });
});

test('CPU相手の1人対局を最後まで打てる', async () => {
  await withServer(async ({ port, app }) => {
    const me = new Client(port);
    await me.opened;
    me.send({ t: 'create', name: 'テスト', cpu: 3, difficulty: 'hard', autoStart: true, target: 100 });
    const joined = await me.waitFor((m) => m.t === 'joined');
    assert.equal(joined.code.length, 5);

    // サーバーの送信制限(連続40通、以後は毎秒10通)に触れないよう、人より速く打ち続けない
    let sent = 0;
    const pace = async () => {
      sent += 1;
      if (sent > 30) await new Promise((resolve) => { setTimeout(resolve, 110); });
    };

    let finished = false;
    const deadline = Date.now() + 60_000;
    while (!finished) {
      assert.ok(Date.now() < deadline, '対局が時間内に終わらない');
      const msg = await me.waitFor((m) => m.t === 'state' || m.t === 'error');
      assert.notEqual(msg.t, 'error', msg.message);
      if (msg !== me.lastState) continue; // 古い状態には反応しない
      const { game } = msg;
      if (game.phase === 'gameOver') finished = true;
      else if (game.phase === 'roundEnd') {
        await pace();
        me.send({ t: 'nextRound' });
      } else if (game.current === game.you) {
        await pace();
        me.send(toMessage(chooseMove(game, 'normal')));
      }
    }
    assert.ok(me.lastState.game.result.gameOver);
    me.send({ t: 'toLobby' });
    await me.waitFor((m) => m.t === 'state' && m.room.status === 'lobby');
    me.send({ t: 'leave' });
    await me.waitFor((m) => m.t === 'left');
    assert.equal(app.manager.rooms.size, 0);
    me.close();
  });
});

function toMessage(move) {
  return { ...move, t: move.type };
}

test('2人でオンライン対局でき、相手の手札は送られない', async () => {
  await withServer(async ({ port }) => {
    const a = new Client(port);
    const b = new Client(port);
    await Promise.all([a.opened, b.opened]);
    a.send({ t: 'create', name: 'A', target: 100 });
    const { code } = await a.waitFor((m) => m.t === 'joined');
    b.send({ t: 'join', code: code.toLowerCase(), name: 'B' });
    await b.waitFor((m) => m.t === 'joined');
    await a.waitFor((m) => m.t === 'state' && m.room.seats.length === 2);

    b.send({ t: 'start' });
    const denied = await b.waitFor((m) => m.t === 'error');
    assert.equal(denied.code, 'host_only');

    a.send({ t: 'start' });
    const sa = await a.waitFor((m) => m.t === 'state' && m.game);
    const sb = await b.waitFor((m) => m.t === 'state' && m.game);
    assert.equal(sa.game.you, 0);
    assert.equal(sb.game.you, 1);
    const handIds = new Set(sa.game.hand.map((c) => c.id));
    assert.ok(sb.game.hand.every((c) => !handIds.has(c.id)));

    // 相手の視点の通信内容に、自分の手札のIDが手札として現れない
    assert.equal(JSON.stringify(sb).includes('"token"'), false);
    assert.equal(sb.game.players[0].hand, undefined);

    // 手番でない人の操作は拒否される
    const waiting = sa.game.current === 0 ? b : a;
    waiting.send({ t: 'draw' });
    const err = await waiting.waitFor((m) => m.t === 'error');
    assert.equal(err.code, 'not_your_turn');
    a.close();
    b.close();
  });
});

test('札の指定が壊れていてもサーバーは落ちず、対局を続けられる', async () => {
  await withServer(async ({ port }) => {
    const c = new Client(port);
    await c.opened;
    c.send({ t: 'create', name: 'A', cpu: 1, autoStart: true });
    await c.waitFor((m) => m.t === 'joined');
    await c.waitFor((m) => m.t === 'state' && m.game);
    const broken = [
      { as: 'phantom' }, { as: { rank: { x: 1 } } }, { target: 'x' }, { target: -1 }, { target: 99 },
      { suit: 42 }, { skip: 'yes', reverse: 1 },
    ];
    for (const options of broken) c.send({ t: 'play', cardIds: [9999], ...options });
    for (let i = 0; i < broken.length; i++) {
      // 手番によって理由は変わるが、どれも拒否される
      const err = await c.waitFor((m) => m.t === 'error');
      assert.ok(['bad_cards', 'not_your_turn'].includes(err.code), err.code);
    }
    const health = await fetch(`http://127.0.0.1:${port}/healthz`);
    assert.equal(health.status, 200);
    c.close();
  });
});

test('持ち時間を過ぎると自動で進み、2回続くと自動操作に切り替わる', async () => {
  await withServer(async ({ port }) => {
    const a = new Client(port);
    const b = new Client(port);
    await Promise.all([a.opened, b.opened]);
    a.send({ t: 'create', name: 'A' });
    const { code } = await a.waitFor((m) => m.t === 'joined');
    b.send({ t: 'join', code, name: 'B' });
    await b.waitFor((m) => m.t === 'joined');
    a.send({ t: 'start' });
    const state = await a.waitFor((m) => m.t === 'state' && m.room.seats.some((s) => s.away));
    assert.ok(state.room.seats.some((s) => s.away));
    a.close();
    b.close();
  });
});

test('切断しても同じトークンで席に戻れる。別トークンは拒否する', async () => {
  await withServer(async ({ port }) => {
    const a = new Client(port);
    await a.opened;
    a.send({ t: 'create', name: 'A', cpu: 1, autoStart: true });
    const { code, token } = await a.waitFor((m) => m.t === 'joined');
    const firstHand = (await a.waitFor((m) => m.t === 'state' && m.game)).game.hand.length;
    assert.equal(firstHand, 7);
    a.close();

    const bad = new Client(port);
    await bad.opened;
    bad.send({ t: 'rejoin', code, token: 'wrong' });
    await bad.waitFor((m) => m.t === 'rejoinFailed');
    bad.close();

    const back = new Client(port);
    await back.opened;
    back.send({ t: 'rejoin', code, token });
    const state = await back.waitFor((m) => m.t === 'state' && m.game);
    assert.equal(state.room.code, code);
    back.close();
  });
});

test('対局中に抜けた席はCPUが引き継ぎ、残った人は続けられる', async () => {
  await withServer(async ({ port }) => {
    const a = new Client(port);
    const b = new Client(port);
    await Promise.all([a.opened, b.opened]);
    a.send({ t: 'create', name: 'A' });
    const { code } = await a.waitFor((m) => m.t === 'joined');
    b.send({ t: 'join', code, name: 'B' });
    await b.waitFor((m) => m.t === 'joined');
    a.send({ t: 'start' });
    await b.waitFor((m) => m.t === 'state' && m.game);
    a.send({ t: 'leave' });
    const state = await b.waitFor((m) => m.t === 'state' && m.room.seats[0].kind === 'cpu');
    assert.equal(state.room.hostId, state.room.youId);
    a.close();
    b.close();
  });
});

test('存在しない部屋・開始済みの部屋・満席には入れない', async () => {
  await withServer(async ({ port }) => {
    const host = new Client(port);
    const other = new Client(port);
    await Promise.all([host.opened, other.opened]);
    other.send({ t: 'join', code: 'ZZZZZ', name: 'X' });
    assert.equal((await other.waitFor((m) => m.t === 'error')).code, 'room_not_found');

    host.send({ t: 'create', name: 'H', cpu: 5 });
    const { code } = await host.waitFor((m) => m.t === 'joined');
    other.send({ t: 'join', code, name: 'X' });
    assert.equal((await other.waitFor((m) => m.t === 'error')).code, 'room_full');

    host.send({ t: 'start' });
    await host.waitFor((m) => m.t === 'state' && m.game);
    other.send({ t: 'join', code, name: 'X' });
    assert.equal((await other.waitFor((m) => m.t === 'error')).code, 'room_started');
    host.close();
    other.close();
  });
});

test('壊れた入力でサーバーが落ちない', async () => {
  await withServer(async ({ port }) => {
    const c = new Client(port);
    await c.opened;
    c.ws.send('{not json');
    await c.waitFor((m) => m.t === 'error');
    for (const bad of [null, 1, [], { t: 1 }, { t: 'play' }, { t: 'nope' }]) {
      c.send(bad);
      await c.waitFor((m) => m.t === 'error');
    }
    c.send({ t: 'create', name: { x: 1 }, cpu: 'many', target: 'x', autoStart: true });
    const msg = await c.waitFor((m) => m.t === 'error' || m.t === 'state');
    assert.equal(msg.t, 'error'); // CPUなしでは開始できない
    c.send({ t: 'addCpu', difficulty: 99 });
    c.send({ t: 'start' });
    await c.waitFor((m) => m.t === 'state' && m.game);
    for (const cardIds of ['a', [999], [null], { length: 1 }, new Array(50).fill(1)]) {
      c.send({ t: 'play', cardIds, suit: 'x' });
    }
    await c.waitFor((m) => m.t === 'error');
    c.close();
  });
});

test('連続送信しすぎる接続は切断される', async () => {
  await withServer(async ({ port }) => {
    const c = new Client(port);
    await c.opened;
    const closed = new Promise((resolve) => c.ws.on('close', resolve));
    for (let i = 0; i < 200; i++) c.send({ t: 'nope' });
    assert.equal(await closed, 1008);
  });
});

test('名前から制御文字を取り除き、長さを制限する', () => {
  assert.equal(sanitizeName('  灯\u0000台\u202e守  '), '灯台守');
  assert.equal(sanitizeName(''), 'Sailor');
  assert.equal(sanitizeName(42), 'Sailor');
  assert.equal([...sanitizeName('あ'.repeat(40))].length, 12);
});
