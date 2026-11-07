// 部屋の管理。席・タイマー・CPUの手番進行を受け持ち、ルール判定は engine.js に任せる。
import { randomHex, randomInt } from './random.js';
import {
  createGame, drawForTurn, freshExtraEffects, nextRound, passTurn, playCards, SUITS, viewFor, RuleError,
} from './engine.js';
import { chooseMove, DIFFICULTIES } from './ai.js';
import { DEFAULT_RULESET, isDefaultRuleset, validateRuleset } from './ruleset.js';

export const MAX_SEATS = 6;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 5;
const TARGETS = [100, 200, 400];
const CPU_NAMES = ['Nagi', 'Shio', 'Akari', 'Minato', 'Kai', 'Umine', 'Tomo', 'Hama'];
const STAMP_COUNT = 6;
const TIMEOUTS_BEFORE_AWAY = 2;

export const DEFAULT_TIMING = {
  cpuMinMs: 1000,
  cpuMaxMs: 1800,
  disconnectedMs: 2500,
  turnMs: 30_000,
  roundMs: 20_000,
  lobbyGraceMs: 60_000,
  emptyRoomTtlMs: 10 * 60_000,
};

export function sanitizeName(raw) {
  const text = typeof raw === 'string' ? raw : '';
  // 制御文字と書字方向の制御文字を取り除く
  const cleaned = text.normalize('NFKC')
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  return [...cleaned].slice(0, 12).join('') || 'Sailor';
}

function parseRuleset(raw) {
  const { ruleset, errors } = validateRuleset(raw);
  if (!ruleset) throw new RuleError('bad_ruleset', errors[0].message);
  return ruleset;
}

class Room {
  // ruleset を渡すと、テーマのルールで遊ぶCPU戦の部屋(solo)になる
  constructor(code, target, timing, onDestroy, ruleset = null) {
    this.code = code;
    this.solo = ruleset !== null;
    this.ruleset = ruleset ?? DEFAULT_RULESET;
    if (ruleset) this.target = ruleset.scoring.target;
    else this.target = TARGETS.includes(target) ? target : 200;
    this.timing = timing;
    this.onDestroy = onDestroy;
    this.status = 'lobby';
    this.seats = [];
    this.hostId = null;
    this.game = null;
    this.timer = null;
    this.timeLeftMs = null;
    this.emptySince = null;
    this.nextSeatId = 1;
  }

  humans() { return this.seats.filter((s) => s.kind === 'human'); }

  humansOnline() { return this.humans().filter((s) => s.connected).length; }

  addHuman(name, conn) {
    const seat = {
      id: this.nextSeatId++,
      kind: 'human',
      name: sanitizeName(name),
      token: randomHex(16),
      conn,
      connected: true,
      away: false,
      timeouts: 0,
      difficulty: null,
      graceTimer: null,
    };
    this.seats.push(seat);
    if (this.hostId === null) this.hostId = seat.id;
    this.emptySince = null;
    return seat;
  }

  addCpu(difficulty) {
    if (this.seats.length >= MAX_SEATS) throw new RuleError('room_full', 'This room is full.');
    const level = DIFFICULTIES.includes(difficulty) ? difficulty : 'normal';
    const used = new Set(this.seats.map((s) => s.name));
    const name = CPU_NAMES.find((n) => !used.has(n)) ?? `CPU${this.nextSeatId}`;
    this.seats.push({
      id: this.nextSeatId++,
      kind: 'cpu',
      name,
      token: null,
      conn: null,
      connected: true,
      away: false,
      timeouts: 0,
      difficulty: level,
      graceTimer: null,
    });
  }

  start() {
    if (this.status !== 'lobby') throw new RuleError('bad_phase', 'The game has already started.');
    if (this.seats.length < 2) throw new RuleError('need_players', 'A game needs at least 2 players. Add a CPU to start.');
    const { state, events } = createGame({
      playerCount: this.seats.length, target: this.target, ruleset: this.ruleset,
    });
    this.game = state;
    this.status = 'playing';
    this.advance(events);
  }

  // ページを開き直しても続けられるよう、接続以外の内容を保存用に書き出す
  toSnapshot() {
    let game = null;
    if (this.game) {
      const { randInt, ...rest } = this.game;
      game = rest;
    }
    return {
      code: this.code,
      target: this.target,
      solo: this.solo,
      ruleset: this.ruleset,
      status: this.status,
      hostId: this.hostId,
      nextSeatId: this.nextSeatId,
      seats: this.seats.map(({
        id, kind, name, token, difficulty,
      }) => ({
        id, kind, name, token, difficulty,
      })),
      game,
    };
  }

  // ---- 通信 ----

  roomView(seat) {
    return {
      code: this.code,
      status: this.status,
      target: this.target,
      solo: this.solo,
      ruleset: this.ruleset,
      hostId: this.hostId,
      youId: seat.id,
      seats: this.seats.map((s) => ({
        id: s.id,
        name: s.name,
        kind: s.kind,
        difficulty: s.difficulty,
        connected: s.connected,
        away: s.away,
      })),
    };
  }

  broadcast(events = []) {
    this.seats.forEach((seat, index) => {
      if (seat.kind === 'human' && seat.connected) this.sendState(seat, index, events);
    });
  }

  sendState(seat, index, events = []) {
    seat.conn?.send({
      t: 'state',
      room: this.roomView(seat),
      game: this.game ? viewFor(this.game, index) : null,
      timeLeftMs: this.timeLeftMs,
      events,
    });
  }

  // ---- 手番の進行 ----

  advance(events) {
    this.schedule();
    this.broadcast(events);
  }

  clearTimer() {
    clearTimeout(this.timer);
    this.timer = null;
    this.timeLeftMs = null;
  }

  // タイマー内の例外でサーバー全体が落ちないようにする
  later(fn, ms) {
    this.timer = setTimeout(() => {
      try {
        fn();
      } catch (err) {
        console.error(`部屋 ${this.code} のタイマー処理でエラー`, err);
      }
    }, ms);
  }

  schedule() {
    this.clearTimer();
    if (!this.game) return;
    const online = this.humansOnline();
    // 誰も接続していなければ対局を止めておき、再接続を待つ
    if (online === 0) return;

    if (this.game.phase === 'playing') {
      const seat = this.seats[this.game.current];
      if (seat.kind === 'cpu') {
        const { cpuMinMs, cpuMaxMs } = this.timing;
        this.later(() => this.autoStep(seat), cpuMinMs + Math.random() * (cpuMaxMs - cpuMinMs));
      } else if (!seat.connected || seat.away) {
        this.later(() => this.autoStep(seat), this.timing.disconnectedMs);
      } else if (online >= 2) {
        // 相手を待たせないよう、人が複数いるときだけ持ち時間を設ける
        this.timeLeftMs = this.timing.turnMs;
        this.later(() => this.onTurnTimeout(seat), this.timing.turnMs);
      }
    } else if (this.game.phase === 'roundEnd' && online >= 2) {
      this.timeLeftMs = this.timing.roundMs;
      this.later(() => this.goNextRound(), this.timing.roundMs);
    }
  }

  autoStep(seat) {
    const index = this.seats.indexOf(seat);
    if (!this.game || this.game.phase !== 'playing' || index !== this.game.current) return;
    const level = seat.kind === 'cpu' ? seat.difficulty : 'normal';
    const events = this.applyMove(index, chooseMove(viewFor(this.game, index), level));
    this.advance(events);
  }

  onTurnTimeout(seat) {
    const index = this.seats.indexOf(seat);
    if (!this.game || this.game.phase !== 'playing' || index !== this.game.current) return;
    seat.timeouts += 1;
    if (seat.timeouts >= TIMEOUTS_BEFORE_AWAY) seat.away = true;
    // 追加で出せる状態ならパス、そうでなければ引く。引いた札が出せてもそのままパスする。
    const canPassNow = () => this.game.phase === 'playing' && this.game.current === index
      && (this.game.drawnCardId !== null || this.game.bonusPlay);
    const events = canPassNow() ? [] : drawForTurn(this.game, index);
    if (canPassNow()) events.push(...passTurn(this.game, index));
    this.advance(events);
  }

  applyMove(index, move) {
    switch (move.type) {
      case 'play': return playCards(this.game, index, move.cardIds, move);
      case 'draw': return drawForTurn(this.game, index);
      case 'pass': return passTurn(this.game, index);
      default: throw new RuleError('bad_message', 'Unknown action.');
    }
  }

  goNextRound() {
    if (this.game?.phase !== 'roundEnd') throw new RuleError('bad_phase', "You can't start the next round yet.");
    this.advance(nextRound(this.game));
  }

  // ---- プレイヤーからの操作 ----

  handle(seat, msg) {
    const isHost = seat.id === this.hostId;
    const requireHost = () => {
      if (!isHost) throw new RuleError('host_only', 'Only the host can do that.');
    };
    const requireLobby = () => {
      if (this.status !== 'lobby') throw new RuleError('bad_phase', "You can't change that during a game.");
    };
    switch (msg.t) {
      case 'start':
        requireHost();
        this.start();
        return;
      case 'addCpu':
        requireHost();
        requireLobby();
        this.addCpu(msg.difficulty);
        this.broadcast();
        return;
      case 'removeSeat': {
        requireHost();
        requireLobby();
        const target = this.seats.find((s) => s.id === msg.seatId);
        if (!target || target.id === seat.id) throw new RuleError('bad_seat', "That seat can't be removed.");
        if (target.kind === 'human') {
          target.conn?.send({ t: 'left', reason: 'removed' });
          if (target.conn) target.conn.session = null;
          clearTimeout(target.graceTimer);
        }
        this.seats.splice(this.seats.indexOf(target), 1);
        this.broadcast();
        return;
      }
      case 'setTarget':
        requireHost();
        requireLobby();
        // CPU戦の終了点数はテーマのルールで決まる
        if (this.solo) throw new RuleError('bad_phase', 'Points to win are set by the theme.');
        if (!TARGETS.includes(msg.target)) throw new RuleError('bad_target', 'Points to win must be 100, 200, or 400.');
        this.target = msg.target;
        this.broadcast();
        return;
      case 'setRuleset':
        requireHost();
        requireLobby();
        if (!this.solo || this.humans().length > 1) {
          throw new RuleError('bad_phase', 'Themes can be used only in games against the CPU.');
        }
        this.ruleset = parseRuleset(msg.ruleset);
        this.target = this.ruleset.scoring.target;
        this.broadcast();
        return;
      case 'play':
      case 'draw':
      case 'pass': {
        if (!this.game) throw new RuleError('bad_phase', "The game hasn't started yet.");
        const index = this.seats.indexOf(seat);
        const move = { ...msg, type: msg.t };
        const events = this.applyMove(index, move);
        seat.timeouts = 0;
        seat.away = false;
        this.advance(events);
        return;
      }
      case 'resume':
        seat.timeouts = 0;
        seat.away = false;
        this.advance([]);
        return;
      case 'nextRound':
        this.goNextRound();
        return;
      case 'toLobby':
        if (this.game?.phase !== 'gameOver') throw new RuleError('bad_phase', 'The game is still in progress.');
        this.clearTimer();
        this.game = null;
        this.status = 'lobby';
        this.broadcast();
        return;
      case 'stamp':
        if (!Number.isInteger(msg.id) || msg.id < 0 || msg.id >= STAMP_COUNT) return;
        for (const other of this.humans()) other.conn?.send({ t: 'stamp', seatId: seat.id, id: msg.id });
        return;
      case 'leave':
        this.leave(seat);
        return;
      default:
        throw new RuleError('bad_message', 'Unknown action.');
    }
  }

  migrateHost() {
    if (this.seats.some((s) => s.id === this.hostId && s.kind === 'human')) return;
    this.hostId = this.humans()[0]?.id ?? null;
  }

  leave(seat) {
    clearTimeout(seat.graceTimer);
    if (seat.conn) seat.conn.session = null;
    seat.conn?.send({ t: 'left', reason: 'left' });
    seat.conn = null;
    seat.token = null;
    seat.connected = false;

    if (this.status === 'lobby') {
      this.seats.splice(this.seats.indexOf(seat), 1);
    } else {
      // 対局中に抜けた席はCPUが引き継ぐ
      seat.kind = 'cpu';
      seat.connected = true;
      seat.away = false;
      seat.difficulty = 'normal';
    }
    this.migrateHost();
    if (this.humans().length === 0) {
      this.destroy();
      return;
    }
    this.advance([]);
  }

  onDisconnect(seat) {
    seat.conn = null;
    seat.connected = false;
    if (this.humansOnline() === 0) this.emptySince = Date.now();
    if (this.status === 'lobby') {
      seat.graceTimer = setTimeout(() => {
        if (!seat.connected && this.status === 'lobby') this.leave(seat);
      }, this.timing.lobbyGraceMs);
    }
    this.advance([]);
  }

  onReconnect(seat, conn) {
    clearTimeout(seat.graceTimer);
    if (seat.conn && seat.conn !== conn) {
      seat.conn.session = null;
      seat.conn.send({ t: 'left', reason: 'replaced' });
    }
    seat.conn = conn;
    seat.connected = true;
    this.emptySince = null;
    this.advance([]);
  }

  destroy() {
    this.clearTimer();
    for (const seat of this.seats) clearTimeout(seat.graceTimer);
    this.onDestroy(this);
  }
}

export class RoomManager {
  constructor({ timing = {}, maxRooms = 1000 } = {}) {
    this.timing = { ...DEFAULT_TIMING, ...timing };
    this.maxRooms = maxRooms;
    this.rooms = new Map();
    this.sweeper = setInterval(() => this.sweep(), 60_000);
    this.sweeper.unref?.(); // ブラウザのタイマーには unref がない
  }

  newCode() {
    for (let attempt = 0; attempt < 50; attempt++) {
      let code = '';
      for (let i = 0; i < CODE_LENGTH; i++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
      if (!this.rooms.has(code)) return code;
    }
    throw new RuleError('server_busy', "Couldn't create a room. Try again.");
  }

  createRoom(target, ruleset = null) {
    if (this.rooms.size >= this.maxRooms) {
      throw new RuleError('server_busy', 'The server is busy. Try again in a moment.');
    }
    const room = new Room(this.newCode(), target, this.timing, (r) => this.rooms.delete(r.code), ruleset);
    this.rooms.set(room.code, room);
    return room;
  }

  // toSnapshot() で書き出した部屋を戻す。席には rejoin で座り直す。
  restoreRoom(snapshot) {
    const { code, seats, game } = snapshot;
    if (typeof code !== 'string' || !Array.isArray(seats) || seats.length === 0) {
      throw new Error('保存データの形式が正しくありません');
    }
    if (game && !(Array.isArray(game.hands) && game.hands.length === seats.length)) {
      throw new Error('保存データの対局が席と一致しません');
    }
    // ルールを持たない古い保存データは標準ルールの部屋として戻す
    const ruleset = snapshot.solo ? parseRuleset(snapshot.ruleset) : null;
    const room = new Room(code, snapshot.target, this.timing, (r) => this.rooms.delete(r.code), ruleset);
    room.status = snapshot.status;
    room.hostId = snapshot.hostId;
    room.nextSeatId = snapshot.nextSeatId;
    room.seats = seats.map((seat) => ({
      ...seat,
      conn: null,
      connected: seat.kind === 'cpu',
      away: false,
      timeouts: 0,
      graceTimer: null,
    }));
    room.game = game ? {
      ...freshExtraEffects(seats.length),
      ...game,
      ruleset: game.ruleset ?? DEFAULT_RULESET,
      suits: game.suits ?? SUITS,
      randInt: randomInt,
    } : null;
    room.emptySince = Date.now();
    this.rooms.set(code, room);
    return room;
  }

  sweep(now = Date.now()) {
    for (const room of [...this.rooms.values()]) {
      if (room.emptySince !== null && now - room.emptySince > this.timing.emptyRoomTtlMs) room.destroy();
    }
  }

  // conn: { send(obj), session } を満たす接続オブジェクト
  handle(conn, msg) {
    try {
      this.dispatch(conn, msg);
    } catch (err) {
      if (!(err instanceof RuleError)) throw err;
      conn.send({ t: 'error', code: err.code, message: err.message });
    }
  }

  dispatch(conn, msg) {
    if (msg === null || typeof msg !== 'object' || typeof msg.t !== 'string') {
      throw new RuleError('bad_message', 'Unknown action.');
    }
    if (msg.t === 'create' || msg.t === 'join' || msg.t === 'rejoin') {
      if (conn.session) throw new RuleError('already_in_room', "You're already in a room.");
    }
    switch (msg.t) {
      case 'create': {
        // テーマのルールはCPU戦だけで使える
        if (msg.ruleset !== undefined && !msg.autoStart) {
          throw new RuleError('bad_ruleset', 'Themes can be used only in games against the CPU.');
        }
        const ruleset = msg.ruleset === undefined ? null : parseRuleset(msg.ruleset);
        const room = this.createRoom(msg.target, ruleset);
        const seat = room.addHuman(msg.name, conn);
        conn.session = { room, seat };
        conn.send({ t: 'joined', code: room.code, token: seat.token });
        const cpus = Number.isInteger(msg.cpu) ? Math.min(Math.max(msg.cpu, 0), MAX_SEATS - 1) : 0;
        for (let i = 0; i < cpus; i++) room.addCpu(msg.difficulty);
        if (msg.autoStart) room.start();
        else room.broadcast();
        return;
      }
      case 'join': {
        const code = typeof msg.code === 'string' ? msg.code.trim().toUpperCase() : '';
        const room = this.rooms.get(code);
        if (!room) throw new RuleError('room_not_found', `Room ${code || '(blank)'} wasn't found. Check the code.`);
        if (room.status !== 'lobby') throw new RuleError('room_started', 'This room has already started its game.');
        if (!isDefaultRuleset(room.ruleset)) throw new RuleError('room_private', 'This room uses custom rules for a game against the CPU.');
        if (room.seats.length >= MAX_SEATS) throw new RuleError('room_full', 'This room is full.');
        const seat = room.addHuman(msg.name, conn);
        conn.session = { room, seat };
        conn.send({ t: 'joined', code: room.code, token: seat.token });
        room.broadcast();
        return;
      }
      case 'rejoin': {
        const room = this.rooms.get(msg.code);
        const seat = room?.seats.find((s) => s.kind === 'human' && s.token && s.token === msg.token);
        if (!seat) {
          conn.send({ t: 'rejoinFailed' });
          return;
        }
        conn.session = { room, seat };
        conn.send({ t: 'joined', code: room.code, token: seat.token });
        room.onReconnect(seat, conn);
        return;
      }
      default: {
        if (!conn.session) throw new RuleError('not_in_room', "You're not in a room.");
        const { room, seat } = conn.session;
        room.handle(seat, msg);
      }
    }
  }

  disconnect(conn) {
    if (!conn.session) return;
    const { room, seat } = conn.session;
    conn.session = null;
    if (seat.conn === conn) room.onDisconnect(seat);
  }
}
