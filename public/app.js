// Sano のブラウザ側。判定はすべてサーバーが行い、ここでは表示と操作の受付だけを担当する。

import {
  DEFAULT_LOOK, DEFAULT_NAMES, LOOKS, NAME_SETS,
} from './themes.js';
import {
  buildDeck, EXTRA_RANKS, isDefaultRuleset, isRankInDeck, SUIT_CHOOSING_RANKS, TARGETING_RANKS,
} from './ruleset.js';
import {
  applyTokens, createThemeStore, DEFAULT_DESIGN, designTokens, resolveNames, rulesetForGame, validateDesign,
} from './theme-store.js';
import { createThemeEditor } from './theme-editor.js';

const RANKS = {
  calm: { help: 'Skips the next player.' },
  turnback: { help: 'Reverses the turn order. With two players, it skips your opponent.' },
  surge: { help: 'The next player draws 2. They can pass it on by stacking another {surge}.' },
  pilot: { help: 'Must bring one card of any color: a number card or any special card except {mooring}, {breakwater}, or {rebound}. The brought card sets the color and its effect applies. You can stack more {pilot} cards on top.' },
  crosscurrent: { help: 'Playable when the current color is one of its two colors. Choose which of the two comes next, and optionally skip the next player, reverse the order, or both.' },
  compass: { help: 'Play it anytime and choose the next color.' },
  tailwind: { help: 'Choose the next color, then play one more card or pass.' },
  maelstrom: { help: 'Play it anytime. Choose the next color, and the next player draws 4. It can be stacked on a {surge} or {maelstrom}.' },
  bore: { help: "Choose the next color. The next player draws 3 and loses their turn. It can't be stacked." },
  tempest: { help: 'Choose the next color, an opponent, and any change to the turn order. That opponent draws 5 and sits out their next turn. Then you may play one more card.' },
  strand: { help: "Place it in front of an opponent. On each of their next two turns, they draw 1 and lose the turn. The card on the table doesn't change." },
  mooring: { help: 'Play it only when a draw attack hits you. It cancels all the cards. The color stays the same.' },
  breakwater: { help: 'Cancels a draw attack and lets you choose the next color. You can also play it anytime as a color change.' },
  rebound: { help: 'Play it only when a draw attack hits you. It sends the same number of cards back to whoever last attacked.' },
  mirage: { help: "Copies the card on the table, including its effect. It can't answer a {bore}, a {tempest}, or a {rebound}." },
  phantom: { help: "Becomes any card except a number card, following that card's rules. Its points always count if it's left in your hand." },
  spirit: { help: 'Play it as your last card to go out at once, even under attack. If someone else goes out while you hold it, only your number cards and {phantom} cards count against you.' },
  hightide: { help: 'Choose the next color. All points won and lost this round are doubled. Each one played doubles them again, up to 8 times.' },
  undertow: { help: 'Choose the next color and an opponent, then swap your whole hand with theirs.' },
  jettison: { help: 'Choose a color. Every card of that color in your hand goes to the discard pile, and that color comes next.' },
  harpoon: { help: 'Choose the next color. The opponent with the fewest cards draws 3. If several are tied, each of them draws 3. It can be answered with {mooring}, {breakwater}, or {rebound}.' },
  blockade: { help: 'Choose the next color. Until your next turn, everyone else can play only number cards, except when answering a draw attack.' },
  keg: { help: "Choose the next color and start a countdown of 3. It drops by 1 as each turn ends. At 0, whoever's turn it is faces a draw attack of 5. Playing another during the countdown adds 3 to the draw." },
  offload: { help: 'Give an opponent any 2 cards from your hand. The color stays the same. If that empties your hand, you go out.' },
  reckoning: { help: 'Name the next color and flip the top card of the deck. If it matches, everyone else draws 2. If not, you take that card and draw 1 more.' },
  spyglass: { help: "Choose the next color and an opponent. Everyone can see that opponent's hand until the end of their next turn." },
  harbortax: { help: "Choose the next color. Move 20 points in your favor, against the player in the lead. Nothing happens if you're already in the lead or tied for it." },
};
const WILD_RANKS = ['compass', 'tailwind', 'maelstrom', 'bore', 'tempest', 'strand', 'mooring', 'breakwater', 'rebound', 'mirage', 'phantom', 'spirit', ...EXTRA_RANKS];
const CHAIN_RANKS = ['calm', 'turnback', 'surge'];
const OFFLOAD_COUNT = 2;
const NOT_ESCORT = ['mooring', 'breakwater', 'rebound'];
const SUITED_RANKS = ['calm', 'turnback', 'surge', 'pilot'];
const isChainable = (rank) => typeof rank === 'number' || CHAIN_RANKS.includes(rank);
const SUIT_ORDER = ['tide', 'lamp', 'reed', 'shell'];
const STAMPS = ['Hello', 'Nice one', 'Ouch', 'Didn\'t see that', 'Thanks', 'Rematch?'];
const DIFFICULTY_LABELS = { easy: 'Easy', normal: 'Normal', hard: 'Hard' };
const TARGETS = [100, 200, 400];
const STORAGE_KEY = 'sano.session';
const NAME_KEY = 'sano.name';
const LOOK_KEY = 'sano.look';
const NAMES_KEY = 'sano.names';
const DESIGN_KEY = 'sano.design';
const TOKENS_KEY = 'sano.tokens';
const DOUBLE_PICK_MS = 350;
const DRAG_START_PX = 8;
// 札の高さの半分以上、上へ動かしたら出す
const DRAG_PLAY_RATIO = 0.5;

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
// 見た目と名称の選択は対局に関わらないので、ブラウザごとに覚える
const savedChoice = (key, choices, fallback) => {
  const saved = nameStore.get(key);
  return saved !== null && Object.hasOwn(choices, saved) ? saved : fallback;
};

// テーマで指定した札の色や柄と札名。Style で look や names を変えても残る
const overridesOf = ({ look, names, ...overrides }) => overrides;

function savedOverrides(look, names) {
  try {
    const { design } = validateDesign({ look, names, ...JSON.parse(nameStore.get(DESIGN_KEY)) });
    if (design) return overridesOf(design);
  } catch {
    // 壊れていれば指定なしとして扱う
  }
  return overridesOf(DEFAULT_DESIGN);
}

const themeStore = createThemeStore();
const initialLook = savedChoice(LOOK_KEY, LOOKS, DEFAULT_LOOK);
const initialNames = savedChoice(NAMES_KEY, NAME_SETS, DEFAULT_NAMES);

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
  look: initialLook,
  names: initialNames,
  overrides: savedOverrides(initialLook, initialNames),
  previewNames: null,
  drag: null,
  dragMoved: false,
  lastPick: null,
  logEntries: [],
  reduceMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
};

// ---- 名称 ----

const nameSet = () => app.previewNames ?? resolveNames({ names: app.names, nameOverrides: app.overrides.nameOverrides });
const suitName = (suit) => nameSet().suits[suit];
const rankName = (rank) => nameSet().ranks[rank];
const term = (key) => nameSet().terms[key];
const capitalize = (text) => text[0].toUpperCase() + text.slice(1);
const fillNames = (text) => text.replace(/\{([a-z]+)\}/g, (_, rank) => rankName(rank));
// 札の説明。追加の札は、最後の1枚では効果が出ないことも伝える
const rankHelp = (rank) => {
  const help = fillNames(RANKS[rank].help);
  return EXTRA_RANKS.includes(rank) ? `${help} As your last card, you simply go out.` : help;
};

// ---- 札の描画 ----

function cardName(card) {
  if (WILD_RANKS.includes(card.rank)) return rankName(card.rank);
  if (card.rank === 'crosscurrent') return `${suitName(card.suits[0])}/${suitName(card.suits[1])} ${rankName(card.rank)}`;
  const rank = typeof card.rank === 'number' ? card.rank : rankName(card.rank);
  return `${suitName(card.suit)} ${rank}`;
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
    node.append(icon(card.rank), el('span', 'label', rankName(card.rank)));
  } else if (card.rank === 'crosscurrent') {
    const [a, b] = card.suits;
    node.append(
      suitMark(`pip pip-icon ink-${a}`, a),
      suitMark(`pip-suit ink-${b}`, b),
      icon(card.rank),
      el('span', 'label', rankName(card.rank)),
    );
  } else {
    node.classList.add('action');
    node.append(suitMark('pip-suit', card.suit), icon(card.rank), el('span', 'label', rankName(card.rank)));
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
  clearLog();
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
    // 待合では席の並びが変わるので、古い記録を名前の入れ替えに使わないよう消す
    clearLog();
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
  const humans = room.seats.filter((s) => s.kind === 'human').length;
  $('lobbyShare').hidden = !isDefaultRuleset(room.ruleset);
  $('targetField').hidden = room.solo;
  $('lobbyTheme').hidden = !(room.solo && humans === 1);
  const goal = room.ruleset.scoring.method === 'penalty'
    ? `Ends at ${room.target} points, lowest score wins`
    : `First to ${room.target} points`;
  $('lobbyThemeNote').textContent = themeStore.active().randomCards
    ? `${goal}, with a random half of the special cards each game.`
    : `${goal}, with a deck of ${cardCount(buildDeck(room.ruleset).length)}.`;
  renderThemeSelects();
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
  document.documentElement.style.setProperty('--active-glow', `var(--glow-${game.activeSuit})`);
  $('roundLabel').replaceChildren(`Round ${game.round}`, el('span', 'target-note', game.penaltyScoring ? `, ends at ${game.target}` : `, first to ${game.target}`));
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
    if (player.revealedHand) {
      const shown = el('div', 'revealed-hand');
      shown.setAttribute('aria-label', `${seat.name}'s revealed hand`);
      for (const card of sortedHand(player.revealedHand)) shown.append(cardElement(card));
      node.append(shown);
    }
    if (index === next) node.append(el('span', 'next-mark', 'Next'));
    box.append(node);
  }
}

function seatConditions(player) {
  const parts = [];
  if (player.stranded > 0) parts.push(`${rankName('strand')}: ${player.stranded} left`);
  if (player.resting > 0) parts.push('Sits out next');
  if (player.revealedHand) parts.push('Hand revealed');
  return parts.join(', ');
}

function renderCenter(previous) {
  const { game } = app;
  $('deckCount').textContent = `Deck: ${game.deckCount}`;

  // 古い札から順に重ね、一番上に最新の札を置く
  const discard = $('discard');
  const history = game.recent.map((card) => card.id).join();
  if (discard.dataset.history !== history) {
    const nodes = game.recent.map((card) => cardElement(card));
    const newest = nodes[nodes.length - 1];
    if (newest && previous && !app.reduceMotion && String(discard.dataset.top) !== String(game.top?.id)) {
      newest.classList.add('fresh');
    }
    discard.replaceChildren(...nodes);
    discard.dataset.history = history;
    discard.dataset.top = game.top?.id ?? '';
  }

  $('lanternIcon').setAttribute('href', `#s-${game.activeSuit}`);
  const label = $('lanternLabel');
  label.textContent = suitName(game.activeSuit);
  const rankText = typeof game.activeRank === 'number' ? `Number ${game.activeRank}`
    : ['mirage', 'phantom'].includes(game.top?.rank) ? `Acting as ${rankName(game.activeRank)}` : '';
  const sub = el('span', 'sub', rankText);
  label.append(sub);

  const pending = $('pending');
  pending.hidden = game.pendingDraw === 0;
  pending.textContent = `${capitalize(term('attack'))}: draw ${game.pendingDraw}`;

  const effects = [];
  if (game.stakes > 1) effects.push(`${rankName('hightide')}: points x${game.stakes}`);
  if (game.keg) effects.push(`${rankName('keg')}: ${game.keg.turns} left, draw ${game.keg.draw}`);
  if (game.blockadeSeat !== null) effects.push(`${rankName('blockade')}: numbers only`);
  const effectBox = $('tableEffects');
  effectBox.replaceChildren(...effects.map((text) => el('span', '', text)));
  effectBox.hidden = effects.length === 0;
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
  // 札を作り直すと元の要素がなくなるので、途中のドラッグは取りやめる
  endCardDrag();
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
    node.addEventListener('click', () => {
      // ドラッグの終わりに届くクリックは、札の選択として扱わない
      if (app.dragMoved) {
        app.dragMoved = false;
        return;
      }
      onCardClick(card);
    });
    node.addEventListener('pointerdown', (event) => startCardDrag(event, card, node));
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

// 札を出す候補に入れる。今は出せない札なら false を返す
function pickForPlay(card) {
  if (app.selection.includes(card.id)) return true;
  if (canAddToSelection(card)) app.selection.push(card.id);
  else if (app.game.legal.includes(card.id)) app.selection = [card.id];
  else return false;
  return true;
}

// ダブルクリックと上方向へのドラッグの共通の入口。Play ボタンと同じ流れで出す
function playCardNow(card) {
  if (!isMyTurn() || !pickForPlay(card)) return;
  renderHand();
  renderActions();
  commitPlay();
}

function canDragCard(card) {
  return isMyTurn() && (app.selection.includes(card.id) || canAddToSelection(card) || app.game.legal.includes(card.id));
}

function startCardDrag(event, card, node) {
  app.dragMoved = false;
  if (event.button !== 0 || !canDragCard(card)) return;
  endCardDrag();
  const drag = {
    id: event.pointerId, startX: event.clientX, startY: event.clientY, node, ghost: null, ready: false,
  };
  app.drag = drag;
  node.setPointerCapture(event.pointerId);

  const onMove = (e) => {
    if (app.drag !== drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (!drag.ghost) {
      if (Math.hypot(dx, dy) < DRAG_START_PX) return;
      const rect = node.getBoundingClientRect();
      drag.ghost = cardElement(card);
      drag.ghost.classList.add('drag-ghost');
      drag.ghost.setAttribute('aria-hidden', 'true');
      drag.ghost.style.left = `${rect.left}px`;
      drag.ghost.style.top = `${rect.top}px`;
      document.body.append(drag.ghost);
      node.classList.add('is-drag-source');
      app.dragMoved = true;
    }
    drag.ghost.style.transform = `translate(${dx}px, ${dy}px)`;
    drag.ready = -dy >= node.offsetHeight * DRAG_PLAY_RATIO && -dy > Math.abs(dx);
    drag.ghost.classList.toggle('will-play', drag.ready);
  };
  const onUp = (e) => {
    if (app.drag !== drag || e.pointerId !== drag.id) return;
    const { ready } = drag;
    endCardDrag();
    // クリックが届かなかったときに、次の操作まで無視し続けないようにする
    setTimeout(() => { app.dragMoved = false; }, 0);
    if (ready) playCardNow(card);
  };
  const onCancel = (e) => {
    if (app.drag === drag && e.pointerId === drag.id) endCardDrag();
  };
  node.addEventListener('pointermove', onMove);
  node.addEventListener('pointerup', onUp);
  node.addEventListener('pointercancel', onCancel);
}

function endCardDrag() {
  const { drag } = app;
  if (!drag) return;
  app.drag = null;
  drag.ghost?.remove();
  drag.node.classList.remove('is-drag-source');
}

function onCardClick(card) {
  if (!isMyTurn()) return;
  // 同じ札を続けて2回押したら、そのまま出す
  const now = performance.now();
  const isDouble = app.lastPick?.id === card.id && now - app.lastPick.time <= DOUBLE_PICK_MS;
  app.lastPick = isDouble ? null : { id: card.id, time: now };
  if (isDouble) {
    playCardNow(card);
    return;
  }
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
    escortAs: null,
    extraPilots: [],
    give: [],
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
  const {
    first, as, escortId, escortAs, extraPilots,
  } = app.options;
  const { game } = app;
  const phantom = first.rank === 'phantom';
  const lead = phantom ? as?.rank ?? null : first.rank;
  const escort = lead === 'pilot';
  const escortCard = escort ? game.hand.find((c) => c.id === escortId) ?? null : null;
  const escortPhantom = escortCard?.rank === 'phantom';
  // 水先で出すときは、付き添いの札が実際に働く
  let rank = lead;
  if (escort) rank = escortPhantom ? escortAs?.rank ?? null : escortCard?.rank ?? null;
  const effect = rank === 'mirage' ? game.activeRank : rank;
  const asSuits = phantom && as ? game.phantomOptions.find((o) => o.rank === as.rank)?.suits ?? null : null;
  const escortAsSuits = escortPhantom && escortAs
    ? game.escortPhantomOptions.find((o) => o.rank === escortAs.rank)?.suits ?? null : null;

  let suits = null;
  if (SUIT_CHOOSING_RANKS.includes(effect)) suits = game.suits;
  else if (effect === 'crosscurrent' && rank !== 'mirage') suits = (escortCard ?? first).suits ?? game.suits;

  const target = TARGETING_RANKS.includes(effect);
  const played = 1 + (escort ? 1 + extraPilots.length : 0);
  const give = effect === 'offload' ? Math.min(OFFLOAD_COUNT, game.hand.length - played) : 0;
  const flow = effect === 'tempest' || effect === 'crosscurrent';
  const none = !phantom && !suits && !target && !flow && !escort;
  return {
    phantom, rank, effect, asSuits, suits, target, flow, escort, escortPhantom, escortAsSuits, give, none,
  };
}

function optionsComplete(needs) {
  const {
    as, suit, target, give, escortId, escortAs,
  } = app.options;
  if (needs.phantom && !as) return false;
  if (needs.asSuits && !as.suit) return false;
  if (needs.escort && escortId === null) return false;
  if (needs.escortPhantom && !escortAs) return false;
  if (needs.escortAsSuits && !escortAs.suit) return false;
  if (needs.suits && !suit) return false;
  if (needs.target && target === null) return false;
  if (give.length !== needs.give) return false;
  return true;
}

function sendOptions() {
  const o = app.options;
  const cardIds = o.escortId === null ? o.cardIds : [o.first.id, ...o.extraPilots, o.escortId];
  send({
    t: 'play', cardIds, suit: o.suit, as: o.as, escortAs: o.escortAs, target: o.target, skip: o.skip, reverse: o.reverse, give: o.give,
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
    const label = el('span', '', suitName(suit));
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
  $('optionsTitle').textContent = `Play ${rankName(o.first.rank)}`;

  const refresh = (change) => {
    change();
    renderOptions();
  };

  if (needs.phantom) {
    const row = el('div', 'opt-row');
    for (const option of game.phantomOptions) {
      row.append(optionButton(rankName(option.rank), o.as?.rank === option.rank, () => refresh(() => {
        o.as = { rank: option.rank };
        o.suit = null;
        o.target = null;
        o.skip = false;
        o.reverse = false;
        o.escortId = null;
        o.escortAs = null;
        o.extraPilots = [];
        o.give = [];
      })));
    }
    body.append(optionSection('Which card should it become?', row));
    if (o.as) body.append(el('p', '', rankHelp(o.as.rank)));
  }
  if (needs.asSuits) {
    const row = el('div', 'opt-row');
    for (const suit of needs.asSuits) {
      row.append(optionButton(suitName(suit), o.as.suit === suit, () => refresh(() => { o.as.suit = suit; })));
    }
    body.append(optionSection('Its color', row));
  }
  if (needs.escort) {
    const resetChoices = () => {
      o.suit = null;
      o.target = null;
      o.skip = false;
      o.reverse = false;
      o.give = [];
    };
    const box = el('div', 'escorts');
    for (const card of sortedHand(game.hand)) {
      if (card.id === o.first.id || NOT_ESCORT.includes(card.rank)) continue;
      const isPilot = card.rank === 'pilot';
      // 船霊は、出しきって上がれるときだけ連れて出せる
      if (card.rank === 'spirit' && game.hand.length !== o.extraPilots.length + 2) continue;
      const node = cardElement(card, 'button');
      node.setAttribute('aria-pressed', String(isPilot ? o.extraPilots.includes(card.id) : o.escortId === card.id));
      node.addEventListener('click', () => refresh(() => {
        resetChoices();
        if (isPilot) {
          o.extraPilots = o.extraPilots.includes(card.id)
            ? o.extraPilots.filter((id) => id !== card.id) : [...o.extraPilots, card.id];
          // 重ねた結果、船霊では出しきれなくなったら選び直す
          const chosen = game.hand.find((c) => c.id === o.escortId);
          if (chosen?.rank === 'spirit' && game.hand.length !== o.extraPilots.length + 2) o.escortId = null;
        } else {
          o.escortId = card.id;
          o.escortAs = null;
        }
      }));
      box.append(node);
    }
    body.append(optionSection('Bring a card', box));
    if (game.hand.some((c) => c.id !== o.first.id && c.rank === 'pilot')) {
      body.append(el('p', '', `You can also pick more ${rankName('pilot')} cards to stack.`));
    }
  }
  if (needs.escortPhantom) {
    const row = el('div', 'opt-row');
    for (const option of game.escortPhantomOptions) {
      row.append(optionButton(rankName(option.rank), o.escortAs?.rank === option.rank, () => refresh(() => {
        o.escortAs = { rank: option.rank };
        o.suit = null;
        o.target = null;
        o.skip = false;
        o.reverse = false;
        o.give = [];
      })));
    }
    body.append(optionSection('Which card should the brought card become?', row));
  }
  if (needs.escortAsSuits) {
    const row = el('div', 'opt-row');
    for (const suit of needs.escortAsSuits) {
      row.append(optionButton(suitName(suit), o.escortAs.suit === suit, () => refresh(() => { o.escortAs.suit = suit; })));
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
        row.append(optionButton(suitName(suit), o.suit === suit, () => refresh(() => { o.suit = suit; })));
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
  if (needs.give > 0) {
    const box = el('div', 'escorts');
    for (const card of sortedHand(game.hand)) {
      if (card.id === o.first.id || card.id === o.escortId || o.extraPilots.includes(card.id)) continue;
      const node = cardElement(card, 'button');
      node.setAttribute('aria-pressed', String(o.give.includes(card.id)));
      node.addEventListener('click', () => refresh(() => {
        if (o.give.includes(card.id)) o.give = o.give.filter((id) => id !== card.id);
        else o.give = [...o.give, card.id].slice(-needs.give);
      }));
      box.append(node);
    }
    body.append(optionSection(`Cards to give (${o.give.length} of ${needs.give})`, box));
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
      else if (game.pendingDraw > 0) status = game.legal.length ? `Answer the ${term('attack')}, or draw ${game.pendingDraw}.` : `You can't answer the ${term('attack')}. Draw ${game.pendingDraw}.`;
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
      const effectName = typeof event.effect === 'number' ? event.effect : rankName(event.effect);
      const copied = event.cards[event.cards.length - 1].rank === 'mirage' ? ` (copied ${effectName})` : '';
      const shown = [event.as, event.escortAs].filter(Boolean).map((rank) => ` (as ${rankName(rank)})`).join('');
      const target = event.target !== null && event.target !== undefined ? ` Target: ${seatObject(event.target)}.` : '';
      const suit = event.suit ? ` The color is now ${suitName(event.suit)}.` : '';
      return `${who} played ${names}${copied}${shown}.${target}${suit}`;
    }
    case 'draw':
      if (event.count === 0) return `${who} had nothing to draw.`;
      return `${who} drew ${cardCount(event.count)}.`;
    case 'pass': return `${who} passed.`;
    case 'skip': return `Skipped ${seatObject(event.seat)}.`;
    case 'rest': return `${who} sat out.`;
    case 'stranded': return `${who} ${term('stranded')}: drew ${event.count} and lost the turn.${event.left > 0 ? ` ${event.left} more to go.` : ` ${term('freed')}`}`;
    case 'rebound': return `${rankName('rebound')} sent ${cardCount(event.amount)} to ${seatObject(event.seat)}.`;
    case 'bonus': return `One more play for ${seatObject(event.seat)}.`;
    case 'reverse': return 'The turn order reversed.';
    case 'cancel': return `The ${term('attack')} of ${cardCount(event.amount)} was stopped.`;
    case 'reshuffle': return 'The discard pile was reshuffled into the deck.';
    case 'stakes': return `Points this round are now x${event.stakes}.`;
    case 'swap': return `${who} swapped hands with ${seatObject(event.target)}.`;
    case 'jettison': return `${who} dumped ${cardCount(event.count)} of ${suitName(event.suit)}.`;
    case 'harpoon': return `${rankName('harpoon')} aimed at ${event.seats.map(seatObject).join(' and ')}: draw ${event.amount}.`;
    case 'blockade': return `Only number cards until ${event.seat === app.game?.you ? 'your' : `${who}'s`} next turn.`;
    case 'keg': return `${rankName('keg')}: countdown ${event.turns}, draw ${event.draw}.`;
    case 'explode': return `${rankName('keg')} went off on ${seatObject(event.seat)}: draw ${event.amount}.`;
    case 'give': return `${who} gave ${seatObject(event.target)} ${cardCount(event.count)}.`;
    case 'reckoning':
      if (!event.card) return 'There was no card to flip.';
      return `${who} named ${suitName(event.suit)} and flipped ${cardName(event.card)}: ${event.hit ? 'a hit!' : 'a miss.'}`;
    case 'reveal': return `${event.seat === app.game?.you ? 'Your' : `${who}'s`} hand is revealed.`;
    case 'tax':
      if (event.from === null) return `${who} moved no points: nobody was ahead.`;
      if (app.game?.penaltyScoring) return `${who} passed ${event.amount} points to ${seatObject(event.from)}.`;
      return `${who} took ${event.amount} points from ${seatObject(event.from)}.`;
    case 'roundEnd':
      if (event.stalled) return `The turn limit was reached. ${who} had the fewest cards and took the round.`;
      if (app.game?.penaltyScoring) return `${who} went out.`;
      return `${who} went out and scored ${event.points} points.`;
    case 'gameOver': return `${who} won the game.`;
    default: return '';
  }
}

// 名称を切り替えたときに作り直せるよう、記録は元の出来事のまま持っておく
function logItem(entry) {
  if (entry.text) return el('li', '', entry.text);
  const { event } = entry;
  if (event.type === 'roundStart') return el('li', 'round-mark', `Round ${event.round}. First turn: ${seatObject(event.seat)}.`);
  const text = eventText(event);
  return text ? el('li', '', text) : null;
}

function appendLog(entry) {
  const item = logItem(entry);
  if (!item) return;
  const log = $('log');
  app.logEntries.push(entry);
  log.append(item);
  while (log.children.length > 120) {
    log.firstElementChild.remove();
    app.logEntries.shift();
  }
  const panel = $('logPanel');
  panel.scrollTop = panel.scrollHeight;
}

function addLog(event) {
  appendLog({ event });
}

function clearLog() {
  app.logEntries = [];
  $('log').replaceChildren();
}

function rebuildLog() {
  $('log').replaceChildren(...app.logEntries.map(logItem).filter(Boolean));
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
  node.classList.add('flyer');
  document.body.append(node);
  const size = node.getBoundingClientRect();
  node.style.left = `${b.left + b.width / 2 - size.width / 2}px`;
  node.style.top = `${b.top + b.height / 2 - size.height / 2}px`;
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
      const pile = $('discard');
      const destination = event.effect === 'strand' ? seatAnchor(event.target) : (pile.lastElementChild ?? pile);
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
  // 減点で終わった対局では、上がった人と対局の勝者が違うことがある
  const champion = result.gameWinner ?? result.winner;
  const title = result.gameOver
    ? (champion === game.you ? 'You win!' : `${seatName(champion)} wins`)
    : (win ? 'You went out' : `${seatName(result.winner)} went out`);
  $('resultTitle').textContent = title;
  const stalled = result.stalled ? 'The turn limit was reached, so the fewest cards took the round. ' : '';
  const bonus = result.bonus ? ` Chain finish bonus: +${result.bonus}.` : '';
  const stakes = result.stakes > 1 ? ` Points were x${result.stakes}.` : '';
  const fell = result.gameOver && result.scores.some((score) => score <= -game.target)
    ? ` A score fell to -${game.target}, so the highest score wins.` : '';
  const reached = result.gameOver ? ` A score reached ${game.target}, so the lowest score wins.` : '';
  $('resultDetail').textContent = game.penaltyScoring
    ? `${stalled}Everyone else adds the points left in their hand.${stakes}${reached}`
    : `${stalled}+${result.points} points for ${seatObject(result.winner)}.${bonus}${stakes}${fell}`;

  const rows = $('resultRows');
  rows.replaceChildren();
  const order = room.seats.map((_, i) => i).sort((a, b) => (game.penaltyScoring ? result.scores[a] - result.scores[b] : result.scores[b] - result.scores[a]));
  for (const index of order) {
    const tr = el('tr', index === result.winner ? 'winner' : '');
    tr.append(el('td', '', index === game.you ? 'You' : room.seats[index].name));
    const cardsCell = el('td');
    const mini = el('div', 'mini-cards');
    for (const card of sortedHand(result.hands[index])) mini.append(cardElement(card));
    cardsCell.append(mini);
    if (result.hands[index].length) {
      const blessed = result.blessed?.[index] ? `${rankName('spirit')} canceled special-card points` : '';
      const change = game.penaltyScoring ? 'added' : 'lost';
      const penalty = result.penalties?.[index] ? `${change} ${result.penalties[index]} pts` : '';
      cardsCell.append(el('div', 'value', [`${result.values[index]} pts`, penalty, blessed].filter(Boolean).join(', ')));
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
  appendLog({ text });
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

// 対局中や待合では部屋のルールを、それ以外では選んでいるテーマのルールを見せる
const currentRuleset = () => app.room?.ruleset ?? themeStore.active().ruleset;

function goalText({ scoring }) {
  const target = app.room?.target ?? scoring.target;
  return scoring.method === 'penalty'
    ? `The game ends when anyone reaches ${target} points, and the lowest score wins.`
    : `The first player to reach ${target} points wins the game.`;
}

function scoringText({ scoring }) {
  if (scoring.method === 'penalty') {
    const times = scoring.penaltyMultiplier === 1 ? '' : `, multiplied by ${scoring.penaltyMultiplier}`;
    return `When a player empties their hand, everyone else adds the points left in their own hand to their score${times}. Number cards are worth their number, and special cards are worth the points listed above. If you go out on a draw attack, the other player draws before the points are counted.`;
  }
  const multiplied = scoring.winMultiplier === 1 ? '' : `, multiplied by ${scoring.winMultiplier}`;
  const chain = scoring.chainBonus > 0 ? ` Going out with a chain adds ${scoring.chainBonus} points.` : '';
  const penalty = scoring.penaltyMultiplier > 0
    ? ` Everyone else also loses the points left in their own hand, multiplied by ${scoring.penaltyMultiplier}. Scores can go below zero. The game also ends when anyone falls to -${scoring.target}, and the highest score wins.`
    : '';
  return `The first player to empty their hand scores the points left in everyone else's hand${multiplied}. Number cards are worth their number, and special cards are worth the points listed above.${chain}${penalty} If you go out on a draw attack, the other player draws before the points are counted.`;
}

// 山札にある札だけを挙げる
function chainsText(ruleset) {
  const names = CHAIN_RANKS.filter((rank) => isRankInDeck(ruleset, rank)).map(rankName);
  const last = names.pop();
  const list = names.length > 1 ? `${names.join(', ')}, or ${last}` : [...names, last].filter(Boolean).join(' or ');
  const what = list ? `matching numbers, or matching ${list} cards,` : 'matching numbers';
  return `You can play ${what} together even when their colors differ. Only the first card has to fit the table. The last card you pick sets the next color, and effects add up for each card.`;
}

function renderRules() {
  const ruleset = currentRuleset();
  $('rulesChains').textContent = chainsText(ruleset);
  $('rulesGoal').textContent = goalText(ruleset);
  // 対局前は札が決まっていないので、対局ごとに半分になることを伝える
  const randomNote = !app.room && themeStore.active().randomCards
    ? ' This theme uses a random half of the cards listed above each game.' : '';
  $('rulesScoring').textContent = `${scoringText(ruleset)}${randomNote}`;
  const rules = $('rulesCards');
  rules.replaceChildren();
  for (const rank of Object.keys(RANKS)) {
    if (!isRankInDeck(ruleset, rank)) continue;
    const li = el('li');
    const wild = WILD_RANKS.includes(rank);
    const sample = rank === 'crosscurrent'
      ? { suit: null, suits: ['tide', 'lamp'], rank }
      : { suit: wild ? null : 'tide', rank };
    li.append(cardElement(sample));
    const text = el('div');
    text.append(el('b', '', rankName(rank)), el('span', 'rule-points', `${ruleset.scoring.values[rank]} pts`), el('div', '', rankHelp(rank)));
    li.append(text);
    rules.append(li);
  }
}

// ---- 見た目と名称の切り替え ----

function applyLook() {
  const root = document.documentElement;
  const { background } = app.overrides;
  const tokens = designTokens({ look: app.look, ...app.overrides });
  root.dataset.look = app.look;
  root.dataset.scene = background.scene;
  document.querySelector('meta[name="theme-color"]').content = background.color ?? LOOKS[app.look].themeColor;
  applyTokens(root, tokens);
  // 次に開いたとき、boot.js が最初の描画より前に適用する
  nameStore.set(TOKENS_KEY, JSON.stringify({ scene: background.scene, tokens }));
}

// ---- テーマ ----

// テーマのデザインで、今の見た目と名称を置き換える
function applyDesign(design) {
  app.look = design.look;
  app.names = design.names;
  app.overrides = overridesOf(design);
  nameStore.set(LOOK_KEY, app.look);
  nameStore.set(NAMES_KEY, app.names);
  nameStore.set(DESIGN_KEY, JSON.stringify(app.overrides));
  applyLook();
  renderNames();
}

function renderThemeSelects() {
  const activeId = themeStore.active().id;
  for (const id of ['themeSelect', 'lobbyThemeSelect']) {
    const select = $(id);
    select.replaceChildren(...themeStore.list().map((theme) => {
      const option = el('option', '', theme.name);
      option.value = theme.id;
      return option;
    }));
    select.value = activeId;
  }
}

// CPU戦の待合にいるときは、次の対局のルールも合わせる
function syncRoomRuleset() {
  const { room } = app;
  if (!room?.solo || room.status !== 'lobby') return;
  if (room.seats.filter((s) => s.kind === 'human').length > 1) return;
  send({ t: 'setRuleset', ruleset: rulesetForGame(themeStore.active()) });
}

function selectTheme(id) {
  const theme = themeStore.setActive(id);
  applyDesign(theme.design);
  renderThemeSelects();
  syncRoomRuleset();
}

// 札の見本を、編集中のデザインの名前で作る
function previewCards(design) {
  app.previewNames = resolveNames(design);
  try {
    return [
      cardElement({ suit: 'tide', rank: 7 }),
      cardElement({ suit: 'lamp', rank: 'surge' }),
      cardElement({ suit: null, suits: ['reed', 'shell'], rank: 'crosscurrent' }),
      cardElement({ suit: null, rank: 'maelstrom' }),
      el('div', 'card card-back'),
    ];
  } finally {
    app.previewNames = null;
  }
}

const themeEditor = createThemeEditor({
  dialog: $('themeDialog'),
  store: themeStore,
  previewCards,
  // 編集中のカード名で説明する
  describeRank(rank, design) {
    app.previewNames = resolveNames(design);
    try {
      return rankHelp(rank);
    } finally {
      app.previewNames = null;
    }
  },
  onSaved(theme, persisted) {
    selectTheme(theme.id);
    if (!persisted) setNotice("This browser couldn't save the theme. It lasts until you close the page.");
  },
  onDeleted() {
    selectTheme(themeStore.active().id);
  },
});

function renderStyleDialog() {
  const toOptions = (choices) => Object.entries(choices).map(([value, { label }]) => ({ value, label }));
  renderChoice($('lookChoice'), toOptions(LOOKS), app.look, (value) => {
    app.look = value;
    nameStore.set(LOOK_KEY, value);
    applyLook();
    renderStyleDialog();
  });
  renderChoice($('namesChoice'), toOptions(NAME_SETS), app.names, (value) => {
    app.names = value;
    nameStore.set(NAMES_KEY, value);
    renderNames();
    renderStyleDialog();
  });
  $('stylePreview').replaceChildren(
    cardElement({ suit: 'tide', rank: 7 }),
    cardElement({ suit: 'lamp', rank: 'surge' }),
    cardElement({ suit: null, suits: ['reed', 'shell'], rank: 'crosscurrent' }),
    cardElement({ suit: null, rank: 'maelstrom' }),
  );
}

// 対局の途中でも、表示中の名前をすべて新しいものに置き換える
function renderNames() {
  renderRules();
  rebuildLog();
  if (!app.game || $('table').hidden) return;
  // 札名を変えたときは同じ札でも描き直す
  $('discard').dataset.history = '';
  renderTable([], null);
  renderResult();
}

function buildStatic() {
  renderRules();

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
    send({
      t: 'create',
      name: playerName(),
      cpu: app.soloCpu,
      difficulty: app.soloDifficulty,
      autoStart: true,
      ruleset: rulesetForGame(themeStore.active()),
    });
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
  $('startBtn').addEventListener('click', () => {
    syncRoomRuleset();
    send({ t: 'start' });
  });
  for (const id of ['themeSelect', 'lobbyThemeSelect']) {
    $(id).addEventListener('change', (e) => selectTheme(e.target.value));
  }
  for (const button of document.querySelectorAll('[data-edit-theme]')) {
    button.addEventListener('click', () => themeEditor.open(themeStore.active().id));
  }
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
    button.addEventListener('click', () => {
      renderRules();
      $('rulesDialog').showModal();
    });
  }
  $('rulesClose').addEventListener('click', () => $('rulesDialog').close());
  for (const button of document.querySelectorAll('[data-open-style]')) {
    button.addEventListener('click', () => {
      renderStyleDialog();
      $('styleDialog').showModal();
    });
  }
  $('styleClose').addEventListener('click', () => $('styleDialog').close());

  // Escで閉じられると結果を見失うので、結果ダイアログだけは閉じさせない
  $('resultDialog').addEventListener('cancel', (e) => e.preventDefault());
  $('optionsDialog').addEventListener('close', () => { app.options = null; });

  addEventListener('resize', () => {
    if (!$('table').hidden && app.game) layoutHand();
  });
}

function init() {
  applyLook();
  buildStatic();
  bindEvents();
  renderHomeChoices();
  renderThemeSelects();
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
