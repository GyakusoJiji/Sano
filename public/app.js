// 潮灯りのブラウザ側。判定はすべてサーバーが行い、ここでは表示と操作の受付だけを担当する。

const SUITS = {
  tide: { name: 'Tide' },
  lamp: { name: 'Lamp' },
  reed: { name: 'Reed' },
  shell: { name: 'Shell' },
};
const RANKS = {
  calm: { name: 'Calm', points: 10, help: 'Skips the next player.' },
  turnback: { name: 'Turnback', points: 10, help: 'Reverses the turn order. With two players, it skips your opponent.' },
  surge: { name: 'Surge', points: 10, help: 'The next player draws 2. They can pass it on by stacking another Surge.' },
  pilot: { name: 'Pilot', points: 10, help: 'Can bring one number card, Calm, Turnback, or Surge of any color. The brought card sets the color and its effect applies.' },
  crosscurrent: { name: 'Tideline', points: 20, help: 'Playable when the current color is one of its two colors. Choose which of the two comes next, and optionally skip the next player, reverse the order, or both.' },
  compass: { name: 'Compass', points: 20, help: 'Play it anytime and choose the next color.' },
  tailwind: { name: 'Tailwind', points: 30, help: 'Choose the next color, then play one more card or pass.' },
  maelstrom: { name: 'Maelstrom', points: 30, help: 'Play it anytime. Choose the next color, and the next player draws 4. It can be stacked on a Surge or Maelstrom.' },
  bore: { name: 'Tidal Bore', points: 30, help: "Choose the next color. The next player draws 3 and loses their turn. It can't be stacked." },
  tempest: { name: 'Tempest', points: 40, help: 'Choose the next color, an opponent, and any change to the turn order. That opponent draws 5 and sits out their next turn. Then you may play one more card.' },
  strand: { name: 'Aground', points: 30, help: "Place it in front of an opponent. On each of their next two turns, they draw 1 and lose the turn. The card on the table doesn't change." },
  mooring: { name: 'Mooring', points: 20, help: 'Play it only when a draw attack hits you. It cancels all the cards. The color stays the same.' },
  breakwater: { name: 'Breakwater', points: 30, help: 'Cancels a draw attack and lets you choose the next color. You can also play it anytime as a color change.' },
  rebound: { name: 'Backwash', points: 30, help: 'Play it only when a draw attack hits you. It sends the same number of cards back to whoever last attacked.' },
  mirage: { name: 'Mirage', points: 30, help: "Copies the card on the table, including its effect. It can't answer a Tidal Bore, a Tempest, or a Backwash." },
  phantom: { name: 'Phantom', points: 50, help: "Becomes any card except a number card or Spirit, following that card's rules. It costs 50 points if left in your hand." },
  spirit: { name: 'Spirit', points: 0, help: 'Play it as your last card to go out at once, even under attack. If someone else goes out while you hold it, only your number cards and Phantoms count against you.' },
};
const WILD_RANKS = ['compass', 'tailwind', 'maelstrom', 'bore', 'tempest', 'strand', 'mooring', 'breakwater', 'rebound', 'mirage', 'phantom', 'spirit'];
const CHAIN_RANKS = ['calm', 'turnback', 'surge'];
const SUIT_CHOOSING = ['compass', 'tailwind', 'maelstrom', 'bore', 'tempest', 'breakwater'];
const SUITED_RANKS = ['calm', 'turnback', 'surge', 'pilot'];
const isChainable = (rank) => typeof rank === 'number' || CHAIN_RANKS.includes(rank);
const SUIT_ORDER = ['tide', 'lamp', 'reed', 'shell'];
const STAMPS = ['Hello', 'Nice one', 'Ouch', 'Didn\'t see that', 'Thanks', 'Rematch?'];
const DIFFICULTY_LABELS = { easy: 'Easy', normal: 'Normal', hard: 'Hard' };
const TARGETS = [100, 200, 400];
const STORAGE_KEY = 'tidelight.session';
const NAME_KEY = 'tidelight.name';

// 公開用ビルドでは data-mode="local" になり、サーバーなしのCPU戦だけで動く
const LOCAL_MODE = document.documentElement.dataset.mode === 'local';
const LOAD_FAILED_MESSAGE = "The game couldn't load. Reload the page.";

const $ = (id) => document.getElementById(id);
const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};
const icon = (name) => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `#s-${name}`);
  svg.append(use);
  return svg;
};
// 名前はブラウザ全体で、入室情報はタブごとに覚える(同じブラウザの別タブで別の席に座れるように)
const storage = (area) => ({
  get(key) { try { return area().getItem(key); } catch { return null; } },
  set(key, value) { try { area().setItem(key, value); } catch { /* 保存できなくても遊べる */ } },
  remove(key) { try { area().removeItem(key); } catch { /* 同上 */ } },
});
const nameStore = storage(() => localStorage);
// CPU戦はタブを閉じても続きから遊べるように、ブラウザ全体で覚える
const sessionStore = storage(() => (LOCAL_MODE ? localStorage : sessionStorage));

const app = {
  ws: null,
  room: null,
  game: null,
  selection: [],
  options: null,
  everOpened: false,
  pendingAction: null,
  loadFailed: false,
  soloCpu: 3,
  soloDifficulty: 'normal',
  session: null,
  retry: 0,
  deadline: null,
  shownResultKey: null,
  reduceMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
};

// ---- 札の描画 ----

function cardName(card) {
  if (WILD_RANKS.includes(card.rank)) return RANKS[card.rank].name;
  if (card.rank === 'crosscurrent') return `${SUITS[card.suits[0]].name}/${SUITS[card.suits[1]].name} Tideline`;
  const rank = typeof card.rank === 'number' ? card.rank : RANKS[card.rank].name;
  return `${SUITS[card.suit].name} ${rank}`;
}

// 札の隅に置く小さな色の印
function suitMark(className, suit) {
  const mark = el('span', className);
  mark.append(icon(suit));
  return mark;
}

function cardElement(card, tag = 'div') {
  const node = el(tag, 'card');
  const wild = WILD_RANKS.includes(card.rank);
  if (wild) node.classList.add('wild');
  else if (card.rank === 'crosscurrent') node.classList.add('dual');
  else node.classList.add(`suit-${card.suit}`);
  if (tag === 'button') node.type = 'button';

  if (typeof card.rank === 'number') {
    node.append(el('span', 'pip', String(card.rank)), suitMark('pip-suit', card.suit), icon(card.suit));
  } else if (wild) {
    node.append(icon(card.rank), el('span', 'label', RANKS[card.rank].name));
  } else if (card.rank === 'crosscurrent') {
    const [a, b] = card.suits;
    node.append(
      suitMark(`pip pip-icon ink-${a}`, a),
      suitMark(`pip-suit ink-${b}`, b),
      icon(card.rank),
      el('span', 'label', RANKS[card.rank].name),
    );
  } else {
    node.classList.add('action');
    node.append(suitMark('pip-suit', card.suit), icon(card.rank), el('span', 'label', RANKS[card.rank].name));
  }
  node.setAttribute('aria-label', cardName(card));
  return node;
}

function sortedHand(hand) {
  const rankOrder = (c) => (typeof c.rank === 'number' ? c.rank : 10 + [...SUITED_RANKS, 'crosscurrent', ...WILD_RANKS].indexOf(c.rank));
  const suitOrder = (c) => {
    if (c.suit) return SUIT_ORDER.indexOf(c.suit);
    return c.rank === 'crosscurrent' ? 8 : 9;
  };
  return [...hand].sort((a, b) => suitOrder(a) - suitOrder(b) || rankOrder(a) - rankOrder(b) || a.id - b.id);
}

// ---- 通信 ----

async function openSocket() {
  if (LOCAL_MODE) {
    const { LocalSocket } = await import('./local.js');
    return new LocalSocket();
  }
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
  return new WebSocket(`${scheme}://${location.host}/ws`);
}

async function connect() {
  let ws;
  try {
    ws = await openSocket();
  } catch (err) {
    console.error(err);
    app.pendingAction = null;
    app.loadFailed = true;
    setScreen('home');
    setNotice(LOAD_FAILED_MESSAGE);
    return;
  }
  app.ws = ws;
  ws.addEventListener('open', () => {
    app.retry = 0;
    app.everOpened = true;
    if (app.session) send({ t: 'rejoin', code: app.session.code, token: app.session.token });
    else setScreen('home');
    setNotice('');
    if (app.pendingAction) {
      const action = app.pendingAction;
      app.pendingAction = null;
      send(action);
    }
  });
  ws.addEventListener('message', (e) => onMessage(JSON.parse(e.data)));
  ws.addEventListener('close', () => {
    if (app.ws !== ws) return;
    const delay = Math.min(8000, 500 * 2 ** app.retry++);
    setNotice('Lost connection to the server. Reconnecting.');
    setCaption('Lost connection to the server. Reconnecting.', true);
    setTimeout(connect, delay);
  });
}

function send(obj) {
  if (app.ws?.readyState === WebSocket.OPEN) {
    app.ws.send(JSON.stringify(obj));
  } else if (app.loadFailed) {
    setNotice(LOAD_FAILED_MESSAGE);
  } else if (!app.everOpened) {
    // 画面はゲーム本体より先に表示されるので、読み込み中に押された操作は準備ができてから実行する
    app.pendingAction = obj;
    setNotice('Loading the game…', true);
  } else {
    setNotice('Not connected to the server. Try again in a moment.');
  }
}

function saveSession(session) {
  app.session = session;
  if (session) sessionStore.set(STORAGE_KEY, JSON.stringify(session));
  else sessionStore.remove(STORAGE_KEY);
}

function onMessage(msg) {
  switch (msg.t) {
    case 'joined':
      saveSession({ code: msg.code, token: msg.token });
      history.replaceState(null, '', location.pathname);
      break;
    case 'rejoinFailed':
      saveSession(null);
      backHome('That game has ended. Start a new one.');
      break;
    case 'left':
      saveSession(null);
      backHome(msg.reason === 'removed' ? 'You were removed from the room.'
        : msg.reason === 'replaced' ? 'This seat was opened in another tab.' : '');
      break;
    case 'state':
      onState(msg);
      break;
    case 'stamp':
      showStamp(msg.seatId, msg.id);
      break;
    case 'error':
      setNotice(msg.message);
      setCaption(msg.message, true);
      break;
    default:
  }
}

function backHome(notice) {
  app.room = null;
  app.game = null;
  app.selection = [];
  closeAllDialogs();
  setScreen('home');
  setNotice(notice);
}

function closeAllDialogs() {
  for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
}

function setScreen(name) {
  for (const id of ['home', 'lobby', 'table']) $(id).hidden = id !== name;
}

function setNotice(text, isInfo = false) {
  for (const id of ['homeNotice', 'lobbyNotice']) {
    $(id).textContent = text;
    $(id).hidden = !text;
    $(id).classList.toggle('is-info', isInfo);
  }
}

function setCaption(text, isError = false) {
  const caption = $('caption');
  caption.textContent = text;
  caption.classList.toggle('is-error', isError);
}

// ---- 状態の反映 ----

function onState(msg) {
  const previous = app.game;
  app.room = msg.room;
  app.game = msg.game;
  app.deadline = msg.timeLeftMs === null ? null : Date.now() + msg.timeLeftMs;
  setNotice('');

  if (msg.room.status === 'lobby' || !msg.game) {
    closeAllDialogs();
    app.shownResultKey = null;
    app.selection = [];
    setScreen('lobby');
    renderLobby();
    return;
  }

  setScreen('table');
  // 自分の手番が終わった、または手札が変わったら選択を見直す
  const handIds = new Set(msg.game.hand.map((c) => c.id));
  app.selection = app.selection.filter((id) => handIds.has(id));
  if (msg.game.current !== msg.game.you || msg.game.drawnCardId !== null) app.selection = [];

  if (!isMyTurn() && $('optionsDialog').open) $('optionsDialog').close();
  renderTable(msg.events, previous);
  animateEvents(msg.events);
  for (const event of msg.events) addLog(event);
  renderResult();
}

function seatName(index) {
  if (!app.room) return '';
  if (index === app.game?.you) return 'You';
  return app.room.seats[index]?.name ?? '';
}

// 文の途中で使う形(you は小文字)
function seatObject(index) {
  return index === app.game?.you ? 'you' : seatName(index);
}

const cardCount = (n) => `${n} ${n === 1 ? 'card' : 'cards'}`;

// ---- 待合 ----

function renderLobby() {
  const { room } = app;
  $('lobbyCode').textContent = room.code;
  const isHost = room.hostId === room.youId;
  const list = $('seatList');
  list.replaceChildren();
  for (const seat of room.seats) {
    const li = el('li');
    li.append(el('span', 'seat-name', seat.id === room.youId ? `${seat.name} (you)` : seat.name));
    const tags = [];
    if (seat.kind === 'cpu') tags.push(`CPU ${DIFFICULTY_LABELS[seat.difficulty]}`);
    if (seat.id === room.hostId && !LOCAL_MODE) tags.push('Host');
    if (seat.kind === 'human' && !seat.connected) tags.push('Reconnecting');
    if (tags.length) li.append(el('span', 'seat-tag', tags.join(', ')));
    if (isHost && seat.id !== room.youId) {
      const remove = el('button', '', 'Remove');
      remove.type = 'button';
      remove.setAttribute('aria-label', `Remove ${seat.name}`);
      remove.addEventListener('click', () => send({ t: 'removeSeat', seatId: seat.id }));
      li.append(remove);
    }
    list.append(li);
  }
  $('hostControls').hidden = !isHost;
  $('guestNote').hidden = isHost;
  for (const button of document.querySelectorAll('[data-add-cpu]')) button.disabled = room.seats.length >= 6;
  $('startBtn').disabled = room.seats.length < 2;
  $('startBtn').textContent = room.seats.length < 2 ? 'Add one more player' : `Start with ${room.seats.length} players`;
  renderChoice($('targetChoice'), TARGETS.map((t) => ({ value: t, label: `${t} points` })), room.target, (value) => {
    send({ t: 'setTarget', target: value });
  });
}

function renderChoice(container, options, current, onPick) {
  container.replaceChildren();
  for (const option of options) {
    const button = el('button', '', option.label);
    button.type = 'button';
    button.setAttribute('aria-pressed', String(option.value === current));
    button.addEventListener('click', () => onPick(option.value));
    container.append(button);
  }
}

// ---- 卓 ----

function isMyTurn() {
  return app.game?.phase === 'playing' && app.game.current === app.game.you;
}

function mySeat() {
  return app.room?.seats[app.game?.you];
}

function nextSeatIndex() {
  const { game } = app;
  const n = game.players.length;
  return (((game.current + game.direction) % n) + n) % n;
}

function renderTable(events, previous) {
  const { game, room } = app;
  document.documentElement.style.setProperty('--active-glow', `var(--${game.activeSuit}-glow)`);
  $('roundLabel').replaceChildren(`Round ${game.round}`, el('span', 'target-note', `, first to ${game.target}`));
  const humanCount = room.seats.filter((s) => s.kind === 'human').length;
  $('stampToggle').hidden = humanCount < 2;
  if (humanCount < 2) $('stampBar').hidden = true;

  renderOpponents();
  renderCenter(previous);
  renderMe();
  renderCaption(events);
}

function renderOpponents() {
  const { game, room } = app;
  const n = game.players.length;
  const box = $('opponents');
  box.replaceChildren();
  const next = game.phase === 'playing' ? nextSeatIndex() : -1;
  for (let offset = 1; offset < n; offset++) {
    const index = (game.you + offset) % n;
    const seat = room.seats[index];
    const player = game.players[index];
    const node = el('div', 'seat');
    node.dataset.seat = index;
    if (game.phase === 'playing' && game.current === index) node.classList.add('is-turn');
    if (seat.kind === 'human' && !seat.connected) node.classList.add('is-offline');

    const head = el('div', 'seat-head');
    head.append(el('b', '', seat.name));
    if (seat.kind === 'cpu') head.append(el('span', 'tag', DIFFICULTY_LABELS[seat.difficulty]));
    else if (!seat.connected) head.append(el('span', 'tag', 'Offline'));
    else if (seat.away) head.append(el('span', 'tag', 'Away'));

    const stats = el('div', 'seat-stats');
    const count = el('span', `count${player.handCount <= 2 ? ' low' : ''}`, String(player.handCount));
    count.append(el('small', 'unit', player.handCount === 1 ? ' card' : ' cards'));
    stats.append(count, el('span', '', `${player.score} pts`));

    const conditions = seatConditions(player);
    const backs = el('div', 'backs');
    for (let i = 0; i < Math.min(player.handCount, 16); i++) backs.append(el('i'));
    node.append(head, stats, backs);
    if (conditions) node.append(el('div', 'seat-state', conditions));
    if (index === next) node.append(el('span', 'next-mark', 'Next'));
    box.append(node);
  }
}

function seatConditions(player) {
  const parts = [];
  if (player.stranded > 0) parts.push(`Aground: ${player.stranded} left`);
  if (player.resting > 0) parts.push('Sits out next');
  return parts.join(', ');
}

function renderCenter(previous) {
  const { game } = app;
  $('deckCount').textContent = `Deck: ${game.deckCount}`;

  const discard = $('discard');
  const top = game.top;
  if (top) {
    const changed = String(discard.dataset.top) !== String(top.id);
    if (changed) {
      const node = cardElement(top);
      if (previous && !app.reduceMotion) node.classList.add('fresh');
      discard.replaceChildren(node);
      discard.dataset.top = top.id;
    }
  }

  $('lanternIcon').setAttribute('href', `#s-${game.activeSuit}`);
  const label = $('lanternLabel');
  label.textContent = SUITS[game.activeSuit].name;
  const rankText = typeof game.activeRank === 'number' ? `Number ${game.activeRank}`
    : ['mirage', 'phantom'].includes(game.top?.rank) ? `Acting as ${RANKS[game.activeRank].name}` : '';
  const sub = el('span', 'sub', rankText);
  label.append(sub);

  const pending = $('pending');
  pending.hidden = game.pendingDraw === 0;
  pending.textContent = `Wave: draw ${game.pendingDraw}`;
}

function renderMe() {
  const { game } = app;
  const seat = mySeat();
  const me = game.players[game.you];
  const info = $('meInfo');
  info.replaceChildren();
  info.classList.toggle('is-turn', isMyTurn());
  const conditions = seatConditions(me);
  info.append(el('b', '', seat.name), document.createTextNode(`  ${cardCount(me.handCount)}, ${me.score} pts${conditions ? `, ${conditions}` : ''}`));

  $('awayBanner').hidden = !seat.away;
  renderActions();
  renderHand();
}

function renderActions() {
  const { game } = app;
  const mine = isMyTurn();
  const deck = $('deck');
  const drawBtn = $('drawBtn');
  deck.disabled = !game.canDraw;
  deck.classList.toggle('can-draw', game.canDraw);
  drawBtn.hidden = !game.canDraw;
  drawBtn.textContent = game.pendingDraw > 0 ? `Draw ${game.pendingDraw}` : 'Draw 1';
  $('passBtn').hidden = !game.canPass;

  const playBtn = $('playBtn');
  const count = app.selection.length;
  playBtn.hidden = !(mine && count > 0);
  playBtn.textContent = count > 1 ? `Play ${count} cards` : 'Play';
}

function canAddToSelection(card) {
  const { game } = app;
  if (!isMyTurn()) return false;
  const selected = app.selection;
  if (selected.length === 0) return game.legal.includes(card.id);
  if (game.drawnCardId !== null) return false;
  const first = game.hand.find((c) => c.id === selected[0]);
  return isChainable(first.rank) && card.rank === first.rank;
}

function renderHand() {
  const { game } = app;
  const box = $('hand');
  const focusedId = document.activeElement?.dataset?.cardId;
  box.replaceChildren();
  const mine = isMyTurn();
  for (const card of sortedHand(game.hand)) {
    const node = cardElement(card, 'button');
    node.dataset.cardId = card.id;
    const order = app.selection.indexOf(card.id);
    if (order >= 0) {
      node.classList.add('is-selected');
      if (app.selection.length > 1) node.append(el('span', 'order', String(order + 1)));
    }
    const selectable = canAddToSelection(card);
    if (mine && order < 0) {
      if (selectable) node.classList.add('is-playable');
      else node.classList.add('is-dim');
    }
    node.setAttribute('aria-pressed', String(order >= 0));
    if (mine && order < 0 && !selectable) node.setAttribute('aria-disabled', 'true');
    node.addEventListener('click', () => onCardClick(card));
    node.addEventListener('dblclick', () => {
      if (app.selection.includes(card.id)) commitPlay();
    });
    box.append(node);
    if (String(card.id) === focusedId) node.focus();
  }
  layoutHand();
}

function layoutHand() {
  const box = $('hand');
  const cards = box.children.length;
  if (!cards) return;
  const width = box.clientWidth;
  const cardWidth = box.firstElementChild.offsetWidth;
  const gap = cards > 1 ? (width - cards * cardWidth) / (cards - 1) : 0;
  // 指で押せるよう、重なっても札の左端を28pxは残す。入りきらない分は横スクロールにする
  const overlap = Math.min(4, Math.max(gap, -cardWidth + 28));
  box.style.setProperty('--overlap', `${overlap}px`);
  box.style.justifyContent = (cards * cardWidth + (cards - 1) * overlap > width) ? 'flex-start' : 'center';
  box.style.overflowX = (cards * cardWidth + (cards - 1) * overlap > width) ? 'auto' : 'visible';
}

function onCardClick(card) {
  if (!isMyTurn()) return;
  const index = app.selection.indexOf(card.id);
  if (index === 0) app.selection = [];
  else if (index > 0) app.selection.splice(index, 1);
  else if (canAddToSelection(card)) app.selection.push(card.id);
  else if (app.game.legal.includes(card.id)) app.selection = [card.id];
  else return;
  renderHand();
  renderActions();
  if (app.selection.length > 1) {
    const last = app.game.hand.find((c) => c.id === app.selection[app.selection.length - 1]);
    setCaption(`${cardName(last)} was picked last, so it goes on top.`);
  }
}

function commitPlay() {
  if (!isMyTurn() || app.selection.length === 0) return;
  const first = app.game.hand.find((c) => c.id === app.selection[0]);
  app.options = {
    first,
    cardIds: [...app.selection],
    as: null,
    suit: null,
    target: null,
    skip: false,
    reverse: false,
    escortId: null,
  };
  if (optionNeeds().none) sendOptions();
  else {
    renderOptions();
    $('optionsDialog').showModal();
  }
}

// ---- 札を出す前の選択 ----

// 今の選択内容で、札の効果と追加で決めることを求める
function optionNeeds() {
  const { first, as } = app.options;
  const { game } = app;
  const phantom = first.rank === 'phantom';
  const rank = phantom ? as?.rank ?? null : first.rank;
  const effect = rank === 'mirage' ? game.activeRank : rank;
  const asSuits = phantom && as ? game.phantomOptions.find((o) => o.rank === as.rank)?.suits ?? null : null;

  let suits = null;
  if (SUIT_CHOOSING.includes(effect)) suits = SUIT_ORDER;
  else if (effect === 'crosscurrent' && rank !== 'mirage') suits = first.suits ?? SUIT_ORDER;

  const target = effect === 'tempest' || effect === 'strand';
  const flow = effect === 'tempest' || effect === 'crosscurrent';
  const escort = effect === 'pilot' && game.hand.some((c) => c.id !== first.id && isChainable(c.rank));
  const none = !phantom && !suits && !target && !flow && !escort;
  return { phantom, rank, effect, asSuits, suits, target, flow, escort, none };
}

function optionsComplete(needs) {
  const { as, suit, target } = app.options;
  if (needs.phantom && !as) return false;
  if (needs.asSuits && !as.suit) return false;
  if (needs.suits && !suit) return false;
  if (needs.target && target === null) return false;
  return true;
}

function sendOptions() {
  const o = app.options;
  const cardIds = o.escortId === null ? o.cardIds : [o.first.id, o.escortId];
  send({
    t: 'play', cardIds, suit: o.suit, as: o.as, target: o.target, skip: o.skip, reverse: o.reverse,
  });
  app.options = null;
  app.selection = [];
  if ($('optionsDialog').open) $('optionsDialog').close();
}

function optionSection(title, ...children) {
  const section = el('section');
  section.append(el('h3', '', title), ...children);
  return section;
}

function optionButton(label, pressed, onClick) {
  const button = el('button', '', label);
  button.type = 'button';
  button.setAttribute('aria-pressed', String(pressed));
  button.addEventListener('click', onClick);
  return button;
}

function suitButtons(suits, onPick) {
  const box = el('div', 'suit-choices');
  for (const suit of suits) {
    const button = el('button', `suit-${suit}`);
    button.type = 'button';
    const label = el('span', '', SUITS[suit].name);
    const held = app.game.hand.filter((c) => c.suit === suit && c.id !== app.options.first.id).length;
    label.append(el('small', '', `${held} in hand`));
    button.append(icon(suit), label);
    button.addEventListener('click', () => onPick(suit));
    box.append(button);
  }
  return box;
}

function renderOptions() {
  const o = app.options;
  const needs = optionNeeds();
  const { game, room } = app;
  const body = $('optionsBody');
  body.replaceChildren();
  $('optionsTitle').textContent = `Play ${RANKS[o.first.rank].name}`;

  const refresh = (change) => {
    change();
    renderOptions();
  };

  if (needs.phantom) {
    const row = el('div', 'opt-row');
    for (const option of game.phantomOptions) {
      row.append(optionButton(RANKS[option.rank].name, o.as?.rank === option.rank, () => refresh(() => {
        o.as = { rank: option.rank };
        o.suit = null;
        o.target = null;
        o.skip = false;
        o.reverse = false;
        o.escortId = null;
      })));
    }
    body.append(optionSection('Which card should it become?', row));
    if (o.as) body.append(el('p', '', RANKS[o.as.rank].help));
  }
  if (needs.asSuits) {
    const row = el('div', 'opt-row');
    for (const suit of needs.asSuits) {
      row.append(optionButton(SUITS[suit].name, o.as.suit === suit, () => refresh(() => { o.as.suit = suit; })));
    }
    body.append(optionSection('Its color', row));
  }
  if (needs.suits) {
    // 色だけ選べば済む札は、押した時点で出す
    const onlySuit = !needs.phantom && !needs.target && !needs.flow && !needs.escort;
    if (onlySuit) {
      body.append(suitButtons(needs.suits, (suit) => {
        o.suit = suit;
        sendOptions();
      }));
    } else {
      const row = el('div', 'opt-row');
      for (const suit of needs.suits) {
        row.append(optionButton(SUITS[suit].name, o.suit === suit, () => refresh(() => { o.suit = suit; })));
      }
      body.append(optionSection('Next color', row));
    }
  }
  if (needs.target) {
    const row = el('div', 'opt-row');
    game.players.forEach((player, seat) => {
      if (seat === game.you) return;
      const label = `${room.seats[seat].name} (${player.handCount})`;
      row.append(optionButton(label, o.target === seat, () => refresh(() => { o.target = seat; })));
    });
    body.append(optionSection('Target (cards in hand)', row));
  }
  if (needs.flow) {
    const check = (label, key) => {
      const wrap = el('label', 'check');
      const input = el('input');
      input.type = 'checkbox';
      input.checked = o[key];
      input.addEventListener('change', () => { o[key] = input.checked; });
      wrap.append(input, document.createTextNode(label));
      return wrap;
    };
    const reverseLabel = game.players.length === 2 ? 'Reverse turn order (skips your opponent with two players)' : 'Reverse turn order';
    body.append(optionSection('Turn order', check('Skip the next player', 'skip'), check(reverseLabel, 'reverse')));
  }
  if (needs.escort) {
    const box = el('div', 'escorts');
    const none = optionButton('None', o.escortId === null, () => refresh(() => { o.escortId = null; }));
    none.classList.add('none');
    box.append(none);
    for (const card of sortedHand(game.hand)) {
      if (card.id === o.first.id || !isChainable(card.rank)) continue;
      const node = cardElement(card, 'button');
      node.setAttribute('aria-pressed', String(o.escortId === card.id));
      node.addEventListener('click', () => refresh(() => { o.escortId = card.id; }));
      box.append(node);
    }
    body.append(optionSection('Bring a card', box));
  }

  const onlySuit = needs.suits && !needs.phantom && !needs.target && !needs.flow && !needs.escort;
  const confirm = $('optionsConfirm');
  confirm.hidden = Boolean(onlySuit);
  confirm.disabled = !optionsComplete(needs);
}

function renderCaption(events) {
  const { game } = app;
  const texts = events.map(eventText).filter(Boolean);
  let status = '';
  if (game.phase === 'playing') {
    if (isMyTurn()) {
      if (game.bonusPlay) status = game.legal.length ? 'You can play one more card, or pass.' : 'You have no card to play. Pass to continue.';
      else if (game.canPass) status = 'Play the card you drew, or pass.';
      else if (game.pendingDraw > 0) status = game.legal.length ? `Answer the wave, or draw ${game.pendingDraw}.` : `You can't answer the wave. Draw ${game.pendingDraw}.`;
      else status = game.legal.length ? 'Your turn. Choose a card.' : 'You have no card to play. Draw from the deck.';
    } else {
      status = `${seatName(game.current)}'s turn.`;
    }
  }
  const lead = texts.slice(-2).join(' ');
  setCaption([lead, status].filter(Boolean).join(' '));
}

function eventText(event) {
  const who = event.seat !== undefined ? seatName(event.seat) : '';
  switch (event.type) {
    case 'play': {
      const names = event.cards.map(cardName).join(' and ');
      const effectName = typeof event.effect === 'number' ? event.effect : RANKS[event.effect]?.name;
      const copied = event.cards[0].rank === 'mirage' ? ` (copied ${effectName})` : '';
      const shown = event.as ? ` (as ${RANKS[event.as].name})` : '';
      const target = event.target !== null && event.target !== undefined ? ` Target: ${seatObject(event.target)}.` : '';
      const suit = event.suit ? ` The color is now ${SUITS[event.suit].name}.` : '';
      return `${who} played ${names}${copied}${shown}.${target}${suit}`;
    }
    case 'draw':
      if (event.count === 0) return `${who} had nothing to draw.`;
      return `${who} drew ${cardCount(event.count)}.`;
    case 'pass': return `${who} passed.`;
    case 'skip': return `Skipped ${seatObject(event.seat)}.`;
    case 'rest': return `${who} sat out.`;
    case 'stranded': return `${who} ran aground: drew ${event.count} and lost the turn.${event.left > 0 ? ` ${event.left} more to go.` : ' Back afloat.'}`;
    case 'rebound': return `Backwash sent ${cardCount(event.amount)} to ${seatObject(event.seat)}.`;
    case 'bonus': return `One more play for ${seatObject(event.seat)}.`;
    case 'reverse': return 'The turn order reversed.';
    case 'cancel': return `The wave of ${cardCount(event.amount)} was stopped.`;
    case 'reshuffle': return 'The discard pile was reshuffled into the deck.';
    case 'roundEnd':
      if (event.stalled) return `The turn limit was reached. ${who} had the fewest cards and took the round.`;
      return `${who} went out and scored ${event.points} points.`;
    case 'gameOver': return `${who} won the game.`;
    default: return '';
  }
}

function addLog(event) {
  const log = $('log');
  if (event.type === 'roundStart') {
    log.append(el('li', 'round-mark', `Round ${event.round}. First turn: ${seatObject(event.seat)}.`));
  } else {
    const text = eventText(event);
    if (text) log.append(el('li', '', text));
  }
  while (log.children.length > 120) log.firstElementChild.remove();
  const panel = $('logPanel');
  panel.scrollTop = panel.scrollHeight;
}

// ---- 札の移動アニメーション ----

function seatAnchor(seat) {
  if (seat === app.game.you) return $('hand');
  return document.querySelector(`.seat[data-seat="${seat}"]`);
}

function fly(node, from, to) {
  if (app.reduceMotion || !from || !to || !node.animate) return;
  const a = from.getBoundingClientRect();
  const b = to.getBoundingClientRect();
  const size = $('discard').getBoundingClientRect();
  node.classList.add('flyer');
  node.style.left = `${b.left + b.width / 2 - size.width / 2}px`;
  node.style.top = `${b.top + b.height / 2 - size.height / 2}px`;
  document.body.append(node);
  const dx = (a.left + a.width / 2) - (b.left + b.width / 2);
  const dy = (a.top + a.height / 2) - (b.top + b.height / 2);
  const animation = node.animate(
    [
      { transform: `translate(${dx}px, ${dy}px) scale(.8)`, opacity: 0.4 },
      { transform: 'none', opacity: 1 },
    ],
    { duration: 280, easing: 'cubic-bezier(.2,.7,.3,1)' },
  );
  animation.onfinish = () => node.remove();
  animation.oncancel = () => node.remove();
}

function animateEvents(events) {
  if (document.hidden) return;
  for (const event of events) {
    if (event.type === 'play') {
      // 座礁は場ではなく、狙った相手の前へ置く
      const destination = event.effect === 'strand' ? seatAnchor(event.target) : $('discard');
      fly(cardElement(event.cards[event.cards.length - 1]), seatAnchor(event.seat), destination);
    } else if (event.type === 'draw' && event.count > 0) {
      const back = el('div', 'card card-back');
      fly(back, $('deck'), seatAnchor(event.seat));
    }
  }
}

// ---- 結果 ----

function renderResult() {
  const { game, room } = app;
  const { result } = game;
  const dialog = $('resultDialog');
  if (game.phase === 'playing' || !result) {
    if (dialog.open) dialog.close();
    return;
  }
  const key = `${room.code}:${game.round}:${game.phase}`;
  const win = result.winner === game.you;
  const title = result.gameOver
    ? (win ? 'You win!' : `${seatName(result.winner)} wins`)
    : (win ? 'You went out' : `${seatName(result.winner)} went out`);
  $('resultTitle').textContent = title;
  const stalled = result.stalled ? 'The turn limit was reached, so the fewest cards took the round. ' : '';
  const bonus = result.bonus ? ` Chain finish bonus: +${result.bonus}.` : '';
  $('resultDetail').textContent = `${stalled}+${result.points} points for ${seatObject(result.winner)}.${bonus}`;

  const rows = $('resultRows');
  rows.replaceChildren();
  const order = room.seats.map((_, i) => i).sort((a, b) => result.scores[b] - result.scores[a]);
  for (const index of order) {
    const tr = el('tr', index === result.winner ? 'winner' : '');
    tr.append(el('td', '', index === game.you ? 'You' : room.seats[index].name));
    const cardsCell = el('td');
    const mini = el('div', 'mini-cards');
    for (const card of sortedHand(result.hands[index])) mini.append(cardElement(card));
    cardsCell.append(mini);
    if (result.hands[index].length) {
      const blessed = result.blessed?.[index] ? 'Spirit canceled special-card points' : '';
      cardsCell.append(el('div', 'value', [`${result.values[index]} pts`, blessed].filter(Boolean).join(', ')));
    }
    tr.append(cardsCell, el('td', '', `${result.scores[index]} pts`));
    rows.append(tr);
  }
  const button = $('resultBtn');
  const finishLabel = LOCAL_MODE ? 'Next game' : 'Back to room';
  button.textContent = result.gameOver ? finishLabel : 'Next round';
  button.onclick = () => send(result.gameOver ? { t: 'toLobby' } : { t: 'nextRound' });
  if (!dialog.open && app.shownResultKey !== key) {
    app.shownResultKey = key;
    // 最後の札が場に落ちるのを見せてから開く
    setTimeout(() => {
      if (app.game?.phase !== 'playing' && !dialog.open) dialog.showModal();
    }, app.reduceMotion ? 0 : 700);
  }
}

// ---- 持ち時間 ----

setInterval(() => {
  const roundTimer = $('resultTimer');
  const turnTimer = $('turnTimer');
  const left = app.deadline === null ? null : Math.max(0, Math.ceil((app.deadline - Date.now()) / 1000));
  const playing = app.game?.phase === 'playing';
  roundTimer.textContent = left !== null && !playing ? `The next round starts in ${left}s.` : '';
  turnTimer.textContent = left !== null && playing ? `${left}s left` : '';
  turnTimer.classList.toggle('is-low', left !== null && left <= 10);
}, 250);

// ---- ひとこと ----

function showStamp(seatId, stampId) {
  if (!app.room || !app.game) return;
  const index = app.room.seats.findIndex((s) => s.id === seatId);
  if (index < 0 || !STAMPS[stampId]) return;
  addLogText(`${seatName(index)}「${STAMPS[stampId]}」`);
  const anchor = document.querySelector(`.seat[data-seat="${index}"]`);
  if (!anchor) return;
  const bubble = el('div', 'bubble', STAMPS[stampId]);
  anchor.append(bubble);
  setTimeout(() => bubble.remove(), 2600);
}

function addLogText(text) {
  $('log').append(el('li', '', text));
  $('logPanel').scrollTop = $('logPanel').scrollHeight;
}

// ---- 画面の組み立てと操作 ----

function playerName() {
  const name = $('nameInput').value.trim();
  nameStore.set(NAME_KEY, name);
  return name;
}

function renderHomeChoices() {
  renderChoice($('cpuCount'), [1, 2, 3, 4, 5].map((n) => ({ value: n, label: String(n) })), app.soloCpu, (value) => {
    app.soloCpu = value;
    renderHomeChoices();
  });
  renderChoice($('difficulty'), Object.entries(DIFFICULTY_LABELS).map(([value, label]) => ({ value, label })), app.soloDifficulty, (value) => {
    app.soloDifficulty = value;
    renderHomeChoices();
  });
}

function buildStatic() {
  const rules = $('rulesCards');
  for (const [rank, info] of Object.entries(RANKS)) {
    const li = el('li');
    const wild = WILD_RANKS.includes(rank);
    const sample = rank === 'crosscurrent'
      ? { suit: null, suits: ['tide', 'lamp'], rank }
      : { suit: wild ? null : 'tide', rank };
    li.append(cardElement(sample));
    const text = el('div');
    text.append(el('b', '', info.name), el('span', 'rule-points', `${info.points} pts`), el('div', '', info.help));
    li.append(text);
    rules.append(li);
  }

  const bar = $('stampBar');
  STAMPS.forEach((text, id) => {
    const button = el('button', '', text);
    button.type = 'button';
    button.addEventListener('click', () => {
      send({ t: 'stamp', id });
      bar.hidden = true;
      $('stampToggle').setAttribute('aria-expanded', 'false');
    });
    bar.append(button);
  });
}

function bindEvents() {
  $('soloBtn').addEventListener('click', () => {
    send({ t: 'create', name: playerName(), cpu: app.soloCpu, difficulty: app.soloDifficulty, autoStart: true });
  });
  $('createBtn').addEventListener('click', () => send({ t: 'create', name: playerName() }));
  const join = () => {
    const code = $('codeInput').value.trim();
    if (!code) {
      setNotice('Enter a room code.');
      $('codeInput').focus();
      return;
    }
    send({ t: 'join', code, name: playerName() });
  };
  $('joinBtn').addEventListener('click', join);
  $('codeInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') join(); });

  $('copyLinkBtn').addEventListener('click', async () => {
    const url = `${location.origin}${location.pathname}?room=${app.room.code}`;
    try {
      await navigator.clipboard.writeText(url);
      $('copyLinkBtn').textContent = 'Copied';
    } catch {
      $('copyLinkBtn').textContent = url;
    }
    setTimeout(() => { $('copyLinkBtn').textContent = 'Copy invite link'; }, 2500);
  });
  for (const button of document.querySelectorAll('[data-add-cpu]')) {
    button.addEventListener('click', () => send({ t: 'addCpu', difficulty: button.dataset.addCpu }));
  }
  $('startBtn').addEventListener('click', () => send({ t: 'start' }));
  $('lobbyLeaveBtn').addEventListener('click', () => send({ t: 'leave' }));

  const draw = () => {
    app.selection = [];
    send({ t: 'draw' });
  };
  $('deck').addEventListener('click', draw);
  $('drawBtn').addEventListener('click', draw);
  $('passBtn').addEventListener('click', () => send({ t: 'pass' }));
  $('playBtn').addEventListener('click', commitPlay);
  $('resumeBtn').addEventListener('click', () => send({ t: 'resume' }));
  $('optionsConfirm').addEventListener('click', () => {
    if (app.options && isMyTurn() && optionsComplete(optionNeeds())) sendOptions();
  });
  $('optionsCancel').addEventListener('click', () => $('optionsDialog').close());

  $('leaveBtn').addEventListener('click', () => {
    if (app.game?.phase === 'gameOver' || app.room?.seats.filter((s) => s.kind === 'human').length === 1) {
      // 1人対局は引き継ぐ相手がいないので、部屋ごと閉じることを伝える
      $('leaveDialog').querySelector('p').textContent = 'Leaving ends this game.';
    } else {
      $('leaveDialog').querySelector('p').textContent = "A CPU takes over your seat when you leave. You can't come back to this game.";
    }
    $('leaveDialog').showModal();
  });
  $('leaveCancel').addEventListener('click', () => $('leaveDialog').close());
  $('leaveConfirm').addEventListener('click', () => {
    $('leaveDialog').close();
    send({ t: 'leave' });
  });

  $('logToggle').addEventListener('click', () => {
    const open = $('logPanel').classList.toggle('open');
    $('logToggle').setAttribute('aria-expanded', String(open));
    if (open) $('logPanel').scrollTop = $('logPanel').scrollHeight;
  });
  $('stampToggle').addEventListener('click', () => {
    const bar = $('stampBar');
    bar.hidden = !bar.hidden;
    $('stampToggle').setAttribute('aria-expanded', String(!bar.hidden));
  });

  for (const button of document.querySelectorAll('[data-open-rules]')) {
    button.addEventListener('click', () => $('rulesDialog').showModal());
  }
  $('rulesClose').addEventListener('click', () => $('rulesDialog').close());

  // Escで閉じられると結果を見失うので、結果ダイアログだけは閉じさせない
  $('resultDialog').addEventListener('cancel', (e) => e.preventDefault());
  $('optionsDialog').addEventListener('close', () => { app.options = null; });

  addEventListener('resize', () => {
    if (!$('table').hidden && app.game) layoutHand();
  });
}

function init() {
  buildStatic();
  bindEvents();
  renderHomeChoices();
  $('nameInput').value = nameStore.get(NAME_KEY) ?? '';
  const invited = LOCAL_MODE ? null : new URLSearchParams(location.search).get('room');
  if (invited) $('codeInput').value = invited.toUpperCase().slice(0, 5);
  try {
    app.session = JSON.parse(sessionStore.get(STORAGE_KEY));
  } catch {
    app.session = null;
  }
  // 招待リンクで来たときは、前の部屋に戻らず新しい部屋に入れるようにする
  if (invited && app.session?.code !== invited.toUpperCase()) saveSession(null);
  if (!app.session) setScreen('home');
  connect();
}

init();
