// サーバーなしで遊ぶための、ブラウザ内の「接続」。
// WebSocket と同じ形で振る舞い、中で room.js をそのまま動かすので、画面側は通信先の違いを意識しない。
import { RoomManager } from './room.js';

const SAVE_KEY = 'tidelight.game.v1';

function defaultStorage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null; // 保存できない環境でも、再読み込みまでは遊べる
  }
}

export class LocalSocket extends EventTarget {
  constructor({ storage = defaultStorage(), timing } = {}) {
    super();
    this.readyState = 1; // WebSocket.OPEN
    this.storage = storage;
    this.manager = new RoomManager({ timing });
    this.conn = { session: null, send: (msg) => this.deliver(msg) };
    this.restore();
    // 呼び出し側が受信の準備をしてから open を知らせる
    setTimeout(() => this.dispatchEvent(new Event('open')), 0);
  }

  send(text) {
    let msg;
    try {
      msg = JSON.parse(text);
      this.manager.handle(this.conn, msg);
    } catch (err) {
      console.error('対局の処理でエラー', err);
      this.deliver({ t: 'error', code: 'internal_error', message: 'Something went wrong. Reload the page.' });
    }
  }

  deliver(msg) {
    if (msg.t === 'state') this.save();
    else if (msg.t === 'left') this.clearSave();
    // サーバーと同じく文字列で渡し、画面側がゲームの状態を直接触れないようにする
    const data = JSON.stringify(msg);
    queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', { data })));
  }

  save() {
    const room = this.conn.session?.room;
    if (!room) return;
    try {
      this.storage?.setItem(SAVE_KEY, JSON.stringify(room.toSnapshot()));
    } catch {
      // 容量不足などで保存できなくても、対局自体は続けられる
    }
  }

  clearSave() {
    try {
      this.storage?.removeItem(SAVE_KEY);
    } catch {
      // 消せなくても次の対局で上書きされる
    }
  }

  restore() {
    try {
      const saved = this.storage?.getItem(SAVE_KEY);
      if (saved) this.manager.restoreRoom(JSON.parse(saved));
    } catch (err) {
      console.warn('保存された対局を読み込めませんでした', err);
      this.clearSave();
    }
  }

  // ページを閉じるときのように、保存を残したままタイマーだけ止める
  close() {
    for (const room of [...this.manager.rooms.values()]) room.destroy();
    clearInterval(this.manager.sweeper);
    this.readyState = 3; // WebSocket.CLOSED
  }
}
