// Sano のルールエンジン。
// ネットワークや時間に依存しない純粋なロジックだけを置き、サーバーとテストの両方から使う。
import { randomInt as cryptoRandomInt } from './random.js';
import {
  ACTIONS, buildDeck, deckSuits, DEFAULT_RULESET, EXTRA_RANKS, isRankInDeck, NUMBERS, suitsOfRank, usesPenaltyScoring,
  SUIT_CHOOSING_RANKS, SUITS, TARGETING_RANKS, WILDS,
} from './ruleset.js';

export {
  ACTIONS, buildDeck, NUMBERS, SUITS, WILDS,
};

export const HAND_SIZE = 7;
export const CHAIN_FINISH_BONUS = DEFAULT_RULESET.scoring.chainBonus;
// 場に重ねて見せる札の枚数
export const RECENT_DISCARDS = 5;
export const STRAND_TURNS = 2;
// 全員が出さずに引き続けても対局が終わるようにするための上限
export const MAX_TURNS_PER_ROUND = 1000;

const STACKING_ATTACKS = { surge: 2, maelstrom: 4 };
const BORE_DRAW = 3;
const TEMPEST_DRAW = 5;
export const MAX_STAKES = 8;
const HARPOON_DRAW = 3;
export const KEG_TURNS = 3;
const KEG_DRAW = 5;
const KEG_EXTRA_DRAW = 3;
const OFFLOAD_COUNT = 2;
const RECKONING_DRAW = 2;
export const TAX_POINTS = 20;

const SUIT_CHOOSING = new Set(SUIT_CHOOSING_RANKS);
const TARGETING = new Set(TARGETING_RANKS);
// 追加の札は、最後の1枚として出すと先に上がりが成立し、効果は発動しない
const NO_EFFECT_ON_FINISH = new Set(EXTRA_RANKS);
const DEFENSES = new Set(['breakwater', 'mooring', 'rebound']);
const ATTACK_ONLY = new Set(['mooring', 'rebound']);
// 出しても場の色を変えない札
const KEEPS_SUIT = new Set([...ATTACK_ONLY, 'offload']);
const SUITED_RANKS = new Set(ACTIONS);
const CHAINABLE_ACTIONS = new Set(['calm', 'turnback', 'surge']);
// 付き添いにできない札(防御札と、水先そのもの)
const NOT_ESCORT = new Set([...DEFENSES, 'pilot']);
// 幻灯が化けられる札(数字札と自分自身を除くすべて)
export const PHANTOM_RANKS = [
  'calm', 'turnback', 'surge', 'pilot', 'crosscurrent', 'compass', 'maelstrom', 'mirage',
  'breakwater', 'tailwind', 'bore', 'tempest', 'strand', 'mooring', 'rebound', 'spirit', ...EXTRA_RANKS,
];

export class RuleError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export const isWild = (rank) => WILDS.includes(rank);
export const isNumber = (rank) => typeof rank === 'number';
// 連灯でまとめて出せる札か
export const isChainable = (rank) => isNumber(rank) || CHAINABLE_ACTIONS.has(rank);

export const DECK_SIZE = buildDeck().length;

export function cardValue(card, values = DEFAULT_RULESET.scoring.values) {
  return isNumber(card.rank) ? card.rank : values[card.rank];
}

// 残り札の点数。船霊を持っていれば、数字札と幻灯以外の点数は数えない。
export function handValue(hand, values = DEFAULT_RULESET.scoring.values) {
  const blessed = hand.some((c) => c.rank === 'spirit');
  return hand.reduce((sum, c) => {
    if (blessed && !isNumber(c.rank) && c.rank !== 'phantom') return sum;
    return sum + cardValue(c, values);
  }, 0);
}

function shuffle(cards, randInt) {
  for (let i = cards.length - 1; i > 0; i--) {
    const j = randInt(i + 1);
    [cards[i], cards[j]] = [cards[j], cards[i]];
  }
  return cards;
}

export function createGame({
  playerCount, ruleset = DEFAULT_RULESET, target = ruleset.scoring.target, randInt = cryptoRandomInt,
}) {
  if (!Number.isInteger(playerCount) || playerCount < 2 || playerCount > 6) {
    throw new RuleError('bad_player_count', 'A game needs 2 to 6 players.');
  }
  const state = {
    playerCount,
    target,
    ruleset,
    suits: deckSuits(ruleset),
    randInt,
    scores: new Array(playerCount).fill(0),
    round: 0,
    startSeat: randInt(playerCount),
    phase: 'playing',
    hands: [],
    deck: [],
    discard: [],
    current: 0,
    direction: 1,
    activeSuit: null,
    activeRank: null,
    result: null,
  };
  const events = startRound(state);
  return { state, events };
}

// 追加の札がラウンド中に持つ状態。追加前の保存データを戻すときにも使う
export function freshExtraEffects(playerCount) {
  return {
    stakes: 1, // 得点の倍率
    keg: null, // 場の時限爆弾 { turns, draw, owner }
    blockadeSeat: null, // 数字札限定を出した人。この人の番が来るまで他の人は数字札だけ
    revealed: new Array(playerCount).fill(false), // 手札を全員に公開している席
    harpoonQueue: [], // 手札の少ない人への攻撃を、次に受ける席
    harpoonOrigin: null, // その攻撃を出した人。全員が応じたらこの人の次へ進む
  };
}

export function startRound(state) {
  state.round += 1;
  state.deck = shuffle(buildDeck(state.ruleset), state.randInt);
  state.hands = Array.from({ length: state.playerCount }, () => state.deck.splice(0, HAND_SIZE));
  // 最初の場札は必ず数字札にする(開幕から効果が発動しないように)
  let starterIndex = state.deck.findIndex((c) => isNumber(c.rank));
  if (starterIndex < 0) {
    // 数字札が少なく、すべて配られたときは手札の1枚と山札の1枚を交換する
    const holder = state.hands.find((hand) => hand.some((c) => isNumber(c.rank)));
    const index = holder.findIndex((c) => isNumber(c.rank));
    [holder[index], state.deck[0]] = [state.deck[0], holder[index]];
    starterIndex = 0;
  }
  const [starter] = state.deck.splice(starterIndex, 1);
  state.discard = [starter];
  state.activeSuit = starter.suit;
  state.activeRank = starter.rank;
  state.current = state.startSeat;
  state.direction = 1;
  state.pendingDraw = 0;
  state.pendingStackable = false; // 高波・大渦を重ねて先へ送れる攻撃か
  state.attacker = null; // 跳ね波で返す相手
  state.restOnDraw = false; // 受けると次の番も休みになる攻撃か(大時化)
  state.interruptSeat = null; // 大時化を出した人。応答が済むと番がこの人へ戻る
  state.bonusPlay = false; // 続けてもう1枚出せる状態
  state.extraStep = 0; // 大時化で決めた「飛ばす」分を、手番の終わりに足す
  state.drawnCardId = null;
  state.resting = new Array(state.playerCount).fill(0);
  state.stranded = new Array(state.playerCount).fill(0);
  state.traps = Array.from({ length: state.playerCount }, () => []);
  Object.assign(state, freshExtraEffects(state.playerCount));
  state.turnCount = 0;
  state.result = null;
  state.phase = 'playing';
  return [{ type: 'roundStart', round: state.round, seat: state.current, starter }];
}

export function nextRound(state) {
  if (state.phase !== 'roundEnd') throw new RuleError('bad_phase', "You can't start the next round yet.");
  state.startSeat = mod(state.startSeat + 1, state.playerCount);
  return startRound(state);
}

const mod = (n, m) => ((n % m) + m) % m;

export function topCard(state) {
  return state.discard[state.discard.length - 1];
}

function matches(state, card) {
  return card.suit === state.activeSuit || card.rank === state.activeRank;
}

export function isPlayable(state, card) {
  const { rank } = card;
  // 数字札限定の間は数字札だけ。ただし攻撃を受けたときの応答はできる
  if (state.blockadeSeat !== null && state.current !== state.blockadeSeat
    && state.pendingDraw === 0 && !isNumber(rank)) return false;
  if (rank === 'spirit') return state.hands[state.current].length === 1;
  if (rank === 'phantom') return phantomOptions(state).length > 0;
  if (state.pendingDraw > 0) {
    if (DEFENSES.has(rank)) return true;
    if (!state.pendingStackable) return false;
    if (rank === 'surge') return matches(state, card);
    return rank === 'maelstrom' || rank === 'mirage';
  }
  if (ATTACK_ONLY.has(rank)) return false;
  if (isWild(rank)) return true;
  // 水先は付き添いと一緒にしか出せない(引いた直後は1枚しか出せないので出せない)
  if (rank === 'pilot' && (state.drawnCardId !== null || !hasEscort(state.hands[state.current], card))) return false;
  if (rank === 'crosscurrent') {
    // 幻灯が化けた潮目は色の組を持たないので、どの場にも出せる
    return !card.suits || card.suits.includes(state.activeSuit) || state.activeRank === rank;
  }
  return matches(state, card);
}

// 水先の付き添いにできる札が手札にあるか。船霊は、出しきって上がれるときだけ付き添いにできる
function hasEscort(hand, card) {
  const others = hand.filter((c) => c.id !== card.id && c.rank !== 'pilot');
  if (others.length === 1 && others[0].rank === 'spirit') return true;
  return others.some((c) => !NOT_ESCORT.has(c.rank) && c.rank !== 'spirit');
}

// 付き添いの幻灯が化けられる札の一覧
export function escortPhantomOptions(state) {
  const handSize = state.hands[state.current].length;
  return PHANTOM_RANKS.flatMap((rank) => {
    if (!isRankInDeck(state.ruleset, rank) || NOT_ESCORT.has(rank)) return [];
    if (rank === 'spirit' && handSize !== 2) return [];
    return [{ rank, suits: SUITED_RANKS.has(rank) ? suitsOfRank(state.ruleset, rank) : null }];
  });
}

// 幻灯が今の場で化けられる札の一覧。色のある札は、出せる色も返す。
export function phantomOptions(state) {
  return PHANTOM_RANKS.flatMap((rank) => {
    // 採用していない札には化けられない
    if (!isRankInDeck(state.ruleset, rank)) return [];
    if (SUITED_RANKS.has(rank)) {
      const suits = suitsOfRank(state.ruleset, rank).filter((suit) => isPlayable(state, { suit, rank }));
      return suits.length ? [{ rank, suits }] : [];
    }
    return isPlayable(state, { suit: null, rank }) ? [{ rank, suits: null }] : [];
  });
}

export function legalCardIds(state, seat) {
  if (state.phase !== 'playing' || state.current !== seat) return [];
  const hand = state.hands[seat];
  if (state.drawnCardId !== null) {
    const drawn = hand.find((c) => c.id === state.drawnCardId);
    return drawn && isPlayable(state, drawn) ? [drawn.id] : [];
  }
  return hand.filter((c) => isPlayable(state, c)).map((c) => c.id);
}

// 山札の一番上を取る。山札が尽きたら捨て札を切り直し、それでもなければ null を返す
function takeTop(state, events) {
  if (state.deck.length === 0) {
    if (state.discard.length <= 1) return null;
    const top = state.discard.pop();
    state.deck = shuffle(state.discard, state.randInt);
    state.discard = [top];
    events.push({ type: 'reshuffle' });
  }
  return state.deck.pop();
}

function drawCards(state, seat, count, events) {
  const drawn = [];
  for (let i = 0; i < count; i++) {
    const card = takeTop(state, events);
    if (!card) break;
    state.hands[seat].push(card);
    drawn.push(card);
  }
  return drawn;
}

// 場の一番上を変えずに捨て札へ入れる
function buryInDiscard(state, cards) {
  state.discard.splice(state.discard.length - 1, 0, ...cards);
}

function nextSeat(state, step = 1) {
  return mod(state.current + state.direction * step, state.playerCount);
}

function clearAttack(state) {
  state.pendingDraw = 0;
  state.pendingStackable = false;
  state.attacker = null;
  state.restOnDraw = false;
}

function liftBlockade(state) {
  if (state.blockadeSeat === state.current) state.blockadeSeat = null;
}

// 番が終わるたびにカウンターを減らし、0になったら番が回ってきた人を攻撃する
function tickKeg(state, events) {
  if (!state.keg) return;
  state.keg.turns -= 1;
  if (state.keg.turns > 0) return;
  const { draw, owner } = state.keg;
  state.keg = null;
  if (state.pendingDraw === 0) {
    state.pendingStackable = false;
    // 自分が置いた札に当たったときは返す相手がいない
    state.attacker = owner === state.current ? null : owner;
  }
  state.pendingDraw += draw;
  events.push({ type: 'explode', seat: state.current, amount: draw });
}

function endTurn(state, step, events) {
  state.drawnCardId = null;
  state.bonusPlay = false;
  state.revealed[state.current] = false;
  state.current = nextSeat(state, step + state.extraStep);
  state.extraStep = 0;
  state.turnCount += 1;
  liftBlockade(state);
  settleArrival(state, events);
  tickKeg(state, events);
  if (state.phase === 'playing' && state.turnCount >= MAX_TURNS_PER_ROUND) {
    let fewest = 0;
    state.hands.forEach((hand, seat) => {
      if (hand.length < state.hands[fewest].length) fewest = seat;
    });
    finishRound(state, fewest, 0, events, true);
  }
}

// 番が回ってきた席が休みや座礁中なら、動ける席が見つかるまで順に処理する。
// 攻撃を受けている席は、まずその攻撃に応じる。
function settleArrival(state, events) {
  while (state.pendingDraw === 0) {
    const seat = state.current;
    if (state.resting[seat] > 0) {
      state.resting[seat] -= 1;
      events.push({ type: 'rest', seat });
    } else if (state.stranded[seat] > 0) {
      const drawn = drawCards(state, seat, 1, events);
      state.stranded[seat] -= 1;
      events.push({ type: 'stranded', seat, count: drawn.length, left: state.stranded[seat] });
      if (state.stranded[seat] === 0) {
        // 座礁の札は捨て札の底へ戻す(場の一番上は変わらない)
        state.discard.unshift(...state.traps[seat]);
        state.traps[seat] = [];
      }
    } else {
      return;
    }
    state.revealed[seat] = false;
    state.current = nextSeat(state);
    state.turnCount += 1;
    liftBlockade(state);
  }
}

function finishRound(state, winner, bonus, events, stalled = false) {
  const { scoring } = state.ruleset;
  const values = state.hands.map((hand, seat) => (seat === winner ? 0 : handValue(hand, scoring.values)));
  const { stakes } = state;
  const penaltyScoring = usesPenaltyScoring(state.ruleset);
  const penalties = values.map((value) => Math.round(value * scoring.penaltyMultiplier) * stakes);
  let points = 0;
  let gameOver;
  if (penaltyScoring) {
    // 上がれなかった人の累計に残り札を足す。上がった人に加点はない
    bonus = 0;
    penalties.forEach((penalty, seat) => { state.scores[seat] += penalty; });
    gameOver = state.scores.some((score) => score >= state.target);
  } else {
    points = (Math.round(values.reduce((a, b) => a + b, 0) * scoring.winMultiplier) + bonus) * stakes;
    // 上がれなかった人は自分の残り札に応じて減点する(得点はマイナスにもなる)
    penalties.forEach((penalty, seat) => { state.scores[seat] -= penalty; });
    state.scores[winner] += points;
    // 減点が加点より大きいと誰も終了点数に届かないので、同じ点数だけ下回った人が出ても終わる
    gameOver = state.scores.some((score) => score >= state.target || score <= -state.target);
  }
  // 対局の勝者は最も有利な得点の人。同点なら、このラウンドで上がった人を優先する
  const best = penaltyScoring ? Math.min(...state.scores) : Math.max(...state.scores);
  const gameWinner = state.scores[winner] === best ? winner : state.scores.indexOf(best);
  state.phase = gameOver ? 'gameOver' : 'roundEnd';
  state.drawnCardId = null;
  state.bonusPlay = false;
  state.interruptSeat = null;
  state.extraStep = 0;
  clearAttack(state);
  Object.assign(state, freshExtraEffects(state.playerCount));
  state.result = {
    winner,
    points,
    bonus,
    stakes,
    values,
    penalties,
    stalled,
    blessed: state.hands.map((hand, seat) => seat !== winner && hand.some((c) => c.rank === 'spirit')),
    hands: state.hands.map((hand) => hand.map((c) => ({ ...c }))),
    scores: [...state.scores],
    gameOver,
    gameWinner: gameOver ? gameWinner : null,
  };
  events.push({ type: 'roundEnd', seat: winner, points, bonus, stalled });
  if (gameOver) events.push({ type: 'gameOver', seat: gameWinner });
}

function assertTurn(state, seat) {
  if (state.phase !== 'playing') throw new RuleError('bad_phase', "Cards can't be played right now.");
  if (state.current !== seat) throw new RuleError('not_your_turn', "It's not your turn yet.");
}

// 付き添いとして働く札を決める。幻灯は options.escortAs で指定された札になる
function resolveEscort(state, escort, options) {
  if (escort.rank !== 'phantom') return escort;
  const as = options.escortAs;
  if (as === null || typeof as !== 'object' || !PHANTOM_RANKS.includes(as.rank)
    || NOT_ESCORT.has(as.rank) || !isRankInDeck(state.ruleset, as.rank)) {
    throw new RuleError('need_phantom_rank', 'Choose which card it becomes.');
  }
  const virtual = { id: escort.id, rank: as.rank, suit: null };
  if (SUITED_RANKS.has(as.rank)) {
    if (!suitsOfRank(state.ruleset, as.rank).includes(as.suit)) {
      throw new RuleError('need_suit', 'Choose a color for the card it becomes.');
    }
    virtual.suit = as.suit;
  }
  return virtual;
}

// 渡す札を手札から取り出す。出す札は渡せず、手札が足りなければ持っている分だけ渡す
function resolveGifts(hand, cards, give) {
  const count = Math.min(OFFLOAD_COUNT, hand.length - cards.length);
  if (!Array.isArray(give) || give.length !== count || new Set(give).size !== count) {
    throw new RuleError('need_give', `Choose ${count} ${count === 1 ? 'card' : 'cards'} to give.`);
  }
  return give.map((id) => {
    const gift = hand.find((c) => c.id === id);
    if (!gift || cards.includes(gift)) throw new RuleError('need_give', "That card can't be given.");
    return gift;
  });
}

// 複数の相手への攻撃を次の席へ進める。全員が応じたら出した人の次の席へ進む。途中でなければ false
function continueHarpoon(state, events) {
  if (state.harpoonOrigin === null) return false;
  const next = state.harpoonQueue.shift();
  state.drawnCardId = null;
  state.bonusPlay = false;
  if (next === undefined) {
    state.current = state.harpoonOrigin;
    state.harpoonOrigin = null;
    endTurn(state, 1, events);
    return true;
  }
  state.pendingDraw = HARPOON_DRAW;
  state.pendingStackable = false;
  state.attacker = state.harpoonOrigin;
  state.current = next;
  state.turnCount += 1;
  events.push({ type: 'attack', amount: HARPOON_DRAW, seat: next });
  return true;
}

// 実際に出す札として扱う内容を決める。幻灯は options.as で指定された札になる。
function resolvePlayed(state, first, options) {
  if (first.rank !== 'phantom') return first;
  const as = options.as;
  if (as === null || typeof as !== 'object' || !PHANTOM_RANKS.includes(as.rank)
    || !isRankInDeck(state.ruleset, as.rank)) {
    throw new RuleError('need_phantom_rank', 'Choose which card it becomes.');
  }
  const virtual = { id: first.id, rank: as.rank, suit: null };
  if (SUITED_RANKS.has(as.rank)) {
    if (!suitsOfRank(state.ruleset, as.rank).includes(as.suit)) {
      throw new RuleError('need_suit', 'Choose a color for the card it becomes.');
    }
    virtual.suit = as.suit;
  }
  if (!isPlayable(state, virtual)) throw new RuleError('not_playable', "It can't become that card right now.");
  return virtual;
}

// 色を選ぶ必要があれば、選べる色の一覧を返す
function suitChoicesFor(state, card, acting, effect) {
  if (effect === 'crosscurrent') {
    if (acting.rank === 'mirage') return null; // 蜃気楼で写した潮目は色を変えない
    return card.suits ?? state.suits;
  }
  return SUIT_CHOOSING.has(effect) ? state.suits : null;
}

function validateCompanions(cards, effect) {
  const [first, ...others] = cards;
  if (effect === 'pilot') {
    if (others.length === 0) throw new RuleError('bad_escort', 'This card must bring another card.');
    const escort = others[others.length - 1];
    if (NOT_ESCORT.has(escort.rank)) throw new RuleError('bad_escort', "This card can't bring that card.");
    if (others.slice(0, -1).some((c) => c.rank !== 'pilot')) {
      throw new RuleError('bad_escort', 'Only one card can come along.');
    }
    return;
  }
  if (others.length === 0) return;
  if (!isChainable(first.rank)) throw new RuleError('bad_chain', "This card can't be chained.");
  if (others.some((c) => c.rank !== first.rank)) {
    throw new RuleError('bad_chain', 'Only matching numbers or matching cards can be chained.');
  }
}

function applyFlowOptions(state, options, addStep, events) {
  if (options.reverse === true) {
    if (state.playerCount === 2) addStep(events);
    else {
      state.direction *= -1;
      events.push({ type: 'reverse', direction: state.direction });
    }
  }
  if (options.skip === true) addStep(events);
}

export function playCards(state, seat, cardIds, options = {}) {
  assertTurn(state, seat);
  const hand = state.hands[seat];
  // 札構成によっては同じ数字が何十枚もあるので、上限は手札の枚数にする
  if (!Array.isArray(cardIds) || cardIds.length === 0 || cardIds.length > hand.length
    || new Set(cardIds).size !== cardIds.length) {
    throw new RuleError('bad_cards', 'That card selection is not valid.');
  }
  const cards = cardIds.map((id) => hand.find((c) => c.id === id));
  if (cards.some((c) => !c)) throw new RuleError('bad_cards', "That card isn't in your hand.");

  const [first] = cards;
  if (state.drawnCardId !== null && (cards.length !== 1 || first.id !== state.drawnCardId)) {
    throw new RuleError('drawn_only', 'After drawing, you can play only the card you drew.');
  }
  if (!isPlayable(state, first)) throw new RuleError('not_playable', "That card can't be played right now.");

  const played = resolvePlayed(state, first, options);
  const lead = played.rank === 'mirage' ? state.activeRank : played.rank;
  validateCompanions(cards, lead);
  // 水先で出すときは、最後の札(付き添い)が実際に働く札になる
  const escort = lead === 'pilot' ? cards[cards.length - 1] : null;
  const acting = escort ? resolveEscort(state, escort, options) : played;
  if (escort && acting.rank === 'spirit' && cards.length !== hand.length) {
    throw new RuleError('bad_escort', 'This card can come along only if it empties your hand.');
  }
  const effect = acting.rank === 'mirage' ? state.activeRank : acting.rank;

  const suitChoices = suitChoicesFor(state, escort ?? first, acting, effect);
  if (suitChoices && !suitChoices.includes(options.suit)) {
    throw new RuleError('need_suit', 'Choose the next color.');
  }
  const targetSeat = options.target;
  if (TARGETING.has(effect)) {
    if (!Number.isInteger(targetSeat) || targetSeat < 0 || targetSeat >= state.playerCount || targetSeat === seat) {
      throw new RuleError('need_target', 'Choose an opponent.');
    }
  }

  const gifts = effect === 'offload' ? resolveGifts(hand, cards, options.give) : [];

  // ここから状態を変更する(検証はすべて済んでいる)
  for (const card of cards) hand.splice(hand.indexOf(card), 1);
  const events = [{
    type: 'play',
    seat,
    cards: cards.map((c) => ({ ...c })),
    effect,
    as: first.rank === 'phantom' ? played.rank : null,
    escortAs: escort?.rank === 'phantom' ? acting.rank : null,
    suit: suitChoices ? options.suit : null,
    target: TARGETING.has(effect) ? targetSeat : null,
  }];

  if (effect === 'strand') {
    // 座礁は相手の前に置くので、場の札にはならない(一緒に出した水先も場を変えない)
    state.traps[targetSeat].push(cards[cards.length - 1]);
    buryInDiscard(state, cards.slice(0, -1));
  } else {
    state.discard.push(...cards);
  }

  if (acting.rank === 'spirit') {
    // 船霊(化けた幻灯を含む)は最後の1枚として出せば、攻撃中でもその場で上がれる
    finishRound(state, seat, 0, events);
    return events;
  }

  const last = cards[cards.length - 1];
  if (effect !== 'strand') {
    if (suitChoices) state.activeSuit = options.suit;
    else if (acting.rank !== 'mirage' && !KEEPS_SUIT.has(effect)) {
      state.activeSuit = last.rank === 'phantom' ? acting.suit : last.suit;
    }
    state.activeRank = effect;
  }

  const count = escort ? 1 : cards.length;
  let step = 1;
  let attackTarget = null;
  const addStep = (list) => {
    list.push({ type: 'skip', seat: nextSeat(state, step) });
    step += 1;
  };

  if (hand.length === 0 && NO_EFFECT_ON_FINISH.has(effect)) {
    finishRound(state, seat, 0, events);
    return events;
  }

  switch (effect) {
    case 'calm':
      for (let i = 0; i < count; i++) addStep(events);
      break;
    case 'turnback':
      if (state.playerCount === 2) {
        // 2人戦では逆回しは相手を飛ばす効果になる
        for (let i = 0; i < count; i++) addStep(events);
      } else if (count % 2 === 1) {
        state.direction *= -1;
        events.push({ type: 'reverse', direction: state.direction });
      }
      break;
    case 'crosscurrent':
      applyFlowOptions(state, options, addStep, events);
      break;
    case 'surge':
    case 'maelstrom':
      state.pendingDraw += STACKING_ATTACKS[effect] * count;
      state.pendingStackable = true;
      state.attacker = seat;
      events.push({ type: 'attack', amount: state.pendingDraw });
      break;
    case 'bore':
      state.pendingDraw = BORE_DRAW;
      state.pendingStackable = false;
      state.attacker = seat;
      events.push({ type: 'attack', amount: state.pendingDraw });
      break;
    case 'tempest': {
      // 流れの変更は今決めて、飛ばす分は手番の終わりに反映する
      let extra = 0;
      applyFlowOptions(state, options, (list) => {
        list.push({ type: 'skip', seat: nextSeat(state, step + extra) });
        extra += 1;
      }, events);
      state.extraStep = extra;
      state.pendingDraw = TEMPEST_DRAW;
      state.pendingStackable = false;
      state.attacker = seat;
      state.restOnDraw = true;
      state.interruptSeat = seat;
      attackTarget = targetSeat;
      events.push({ type: 'attack', amount: state.pendingDraw, seat: targetSeat });
      break;
    }
    case 'strand':
      state.stranded[targetSeat] += STRAND_TURNS;
      break;
    case 'breakwater':
    case 'mooring':
      if (state.pendingDraw > 0) {
        events.push({ type: 'cancel', amount: state.pendingDraw });
        clearAttack(state);
        if (hand.length > 0 && continueHarpoon(state, events)) return events;
        if (state.interruptSeat !== null && hand.length > 0) {
          resumeInterrupt(state, events);
          return events;
        }
      }
      break;
    case 'rebound':
      if (state.pendingDraw > 0) {
        attackTarget = state.attacker ?? nextSeat(state, step);
        state.attacker = seat;
        state.pendingStackable = false;
        events.push({ type: 'rebound', seat: attackTarget, amount: state.pendingDraw });
      }
      break;
    case 'hightide':
      state.stakes = Math.min(state.stakes * 2, MAX_STAKES);
      events.push({ type: 'stakes', stakes: state.stakes });
      break;
    case 'undertow':
      [state.hands[seat], state.hands[targetSeat]] = [state.hands[targetSeat], state.hands[seat]];
      events.push({ type: 'swap', seat, target: targetSeat });
      break;
    case 'jettison': {
      const dumped = hand.filter((c) => c.suit === options.suit);
      for (const card of dumped) hand.splice(hand.indexOf(card), 1);
      buryInDiscard(state, dumped);
      events.push({ type: 'jettison', seat, suit: options.suit, count: dumped.length });
      break;
    }
    case 'harpoon': {
      const others = Array.from({ length: state.playerCount - 1 }, (_, i) => nextSeat(state, i + 1));
      const fewest = Math.min(...others.map((s) => state.hands[s].length));
      const victims = others.filter((s) => state.hands[s].length === fewest);
      state.pendingDraw = HARPOON_DRAW;
      state.pendingStackable = false;
      state.attacker = seat;
      state.harpoonOrigin = seat;
      state.harpoonQueue = victims.slice(1);
      [attackTarget] = victims;
      events.push({ type: 'harpoon', seats: victims, amount: HARPOON_DRAW });
      break;
    }
    case 'blockade':
      state.blockadeSeat = seat;
      events.push({ type: 'blockade', seat });
      break;
    case 'keg':
      if (state.keg) {
        state.keg.draw += KEG_EXTRA_DRAW;
        state.keg.owner = seat;
      } else {
        state.keg = { turns: KEG_TURNS, draw: KEG_DRAW, owner: seat };
      }
      events.push({
        type: 'keg', seat, turns: state.keg.turns, draw: state.keg.draw,
      });
      break;
    case 'offload':
      for (const gift of gifts) hand.splice(hand.indexOf(gift), 1);
      state.hands[targetSeat].push(...gifts);
      events.push({
        type: 'give', seat, target: targetSeat, count: gifts.length,
      });
      break;
    case 'reckoning': {
      const flipped = takeTop(state, events);
      const hit = Boolean(flipped)
        && (flipped.suit === options.suit || (flipped.suits ?? []).includes(options.suit));
      events.push({
        type: 'reckoning', seat, suit: options.suit, card: flipped ? { ...flipped } : null, hit,
      });
      if (hit) {
        buryInDiscard(state, [flipped]);
        for (let i = 1; i < state.playerCount; i++) {
          const other = nextSeat(state, i);
          const drawn = drawCards(state, other, RECKONING_DRAW, events);
          events.push({
            type: 'draw', seat: other, count: drawn.length, forced: true,
          });
        }
      } else if (flipped) {
        hand.push(flipped);
        const drawn = drawCards(state, seat, RECKONING_DRAW - 1, events);
        events.push({
          type: 'draw', seat, count: drawn.length + 1, forced: true,
        });
      }
      break;
    }
    case 'spyglass':
      state.revealed[targetSeat] = true;
      events.push({ type: 'reveal', seat: targetSeat });
      break;
    case 'harbortax': {
      // 先頭の人(累計方式では累計が最少の人)との間で点を動かし、自分を有利にする
      const penaltyScoring = usesPenaltyScoring(state.ruleset);
      const leader = penaltyScoring ? Math.min(...state.scores) : Math.max(...state.scores);
      let from = null;
      if (state.scores[seat] !== leader) {
        for (let i = 1; i < state.playerCount && from === null; i++) {
          if (state.scores[nextSeat(state, i)] === leader) from = nextSeat(state, i);
        }
        const shift = penaltyScoring ? -TAX_POINTS : TAX_POINTS;
        state.scores[from] -= shift;
        state.scores[seat] += shift;
      }
      events.push({
        type: 'tax', seat, from, amount: from === null ? 0 : TAX_POINTS,
      });
      break;
    }
    default:
  }

  if (hand.length === 0) {
    // 攻撃札で上がった場合は、受ける人が引いてから得点を計算する
    if (state.pendingDraw > 0) {
      const victim = attackTarget ?? nextSeat(state, step);
      const drawn = drawCards(state, victim, state.pendingDraw, events);
      events.push({ type: 'draw', seat: victim, count: drawn.length, forced: true });
    }
    finishRound(state, seat, count >= 2 ? state.ruleset.scoring.chainBonus : 0, events);
    return events;
  }

  if (attackTarget !== null) {
    // 大時化と跳ね波は順番を飛び越えて、狙われた席に応答を求める
    state.drawnCardId = null;
    state.bonusPlay = false;
    state.current = attackTarget;
    state.turnCount += 1;
    return events;
  }
  if (effect === 'tailwind') {
    state.drawnCardId = null;
    state.bonusPlay = true;
    state.turnCount += 1;
    events.push({ type: 'bonus', seat });
    return events;
  }
  endTurn(state, step, events);
  return events;
}

// 大時化への応答が済んだので、出した人へ番を戻して追加の1枚を出させる
function resumeInterrupt(state, events) {
  state.current = state.interruptSeat;
  state.interruptSeat = null;
  state.drawnCardId = null;
  state.bonusPlay = true;
  state.turnCount += 1;
  events.push({ type: 'bonus', seat: state.current });
}

export function drawForTurn(state, seat) {
  assertTurn(state, seat);
  if (state.drawnCardId !== null) throw new RuleError('already_drew', 'Play the card you drew or pass.');
  if (state.bonusPlay) throw new RuleError('bonus_play', 'Play another card or pass.');
  const events = [];
  if (state.pendingDraw > 0) {
    const drawn = drawCards(state, seat, state.pendingDraw, events);
    events.push({ type: 'draw', seat, count: drawn.length, forced: true });
    if (state.restOnDraw) state.resting[seat] += 1;
    clearAttack(state);
    if (continueHarpoon(state, events)) return events;
    if (state.interruptSeat !== null) resumeInterrupt(state, events);
    else endTurn(state, 1, events);
    return events;
  }
  const [card] = drawCards(state, seat, 1, events);
  events.push({ type: 'draw', seat, count: card ? 1 : 0, forced: false });
  state.drawnCardId = card ? card.id : null;
  if (!card || !isPlayable(state, card)) endTurn(state, 1, events);
  return events;
}

export function passTurn(state, seat) {
  assertTurn(state, seat);
  if (state.drawnCardId === null && !state.bonusPlay) {
    throw new RuleError('cannot_pass', 'You can pass only after drawing or during an extra play.');
  }
  const events = [{ type: 'pass', seat }];
  endTurn(state, 1, events);
  return events;
}

// プレイヤーごとに見てよい情報だけを返す。CPUの思考もこのビューだけを使う。
export function viewFor(state, seat) {
  const myTurn = state.phase === 'playing' && state.current === seat;
  const drawing = myTurn && state.drawnCardId !== null;
  const bonus = myTurn && state.bonusPlay;
  const hasPhantom = myTurn && state.hands[seat].some((c) => c.rank === 'phantom');
  return {
    phase: state.phase,
    round: state.round,
    target: state.target,
    penaltyScoring: usesPenaltyScoring(state.ruleset),
    suits: state.suits,
    you: seat,
    current: state.current,
    direction: state.direction,
    activeSuit: state.activeSuit,
    activeRank: state.activeRank,
    pendingDraw: state.pendingDraw,
    pendingStackable: state.pendingStackable,
    stakes: state.stakes,
    keg: state.keg ? { turns: state.keg.turns, draw: state.keg.draw } : null,
    blockadeSeat: state.blockadeSeat,
    top: topCard(state) ?? null,
    recent: state.discard.slice(-RECENT_DISCARDS),
    deckCount: state.deck.length,
    players: state.hands.map((hand, i) => ({
      handCount: hand.length,
      score: state.scores[i],
      resting: state.resting[i],
      stranded: state.stranded[i],
      // 公開されている手札だけを送る
      revealedHand: state.revealed[i] ? hand.map((c) => ({ ...c })) : null,
    })),
    hand: state.hands[seat].map((c) => ({ ...c })),
    legal: legalCardIds(state, seat),
    phantomOptions: hasPhantom ? phantomOptions(state) : [],
    escortPhantomOptions: hasPhantom ? escortPhantomOptions(state) : [],
    drawnCardId: myTurn ? state.drawnCardId : null,
    bonusPlay: bonus,
    canDraw: myTurn && !drawing && !bonus,
    canPass: drawing || bonus,
    result: state.result,
  };
}
