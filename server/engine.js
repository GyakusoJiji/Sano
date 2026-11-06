// Sano のルールエンジン。
// ネットワークや時間に依存しない純粋なロジックだけを置き、サーバーとテストの両方から使う。
import { randomInt as cryptoRandomInt } from './random.js';
import {
  ACTIONS, buildDeck, deckSuits, DEFAULT_RULESET, isRankInDeck, NUMBERS, suitsOfRank, SUITS, WILDS,
} from './ruleset.js';

export {
  ACTIONS, buildDeck, NUMBERS, SUITS, WILDS,
};

export const HAND_SIZE = 7;
export const CHAIN_FINISH_BONUS = DEFAULT_RULESET.scoring.chainBonus;
export const STRAND_TURNS = 2;
// 全員が出さずに引き続けても対局が終わるようにするための上限
export const MAX_TURNS_PER_ROUND = 1000;

const STACKING_ATTACKS = { surge: 2, maelstrom: 4 };
const BORE_DRAW = 3;
const TEMPEST_DRAW = 5;

const SUIT_CHOOSING = new Set(['compass', 'maelstrom', 'breakwater', 'tailwind', 'bore', 'tempest']);
const TARGETING = new Set(['tempest', 'strand']);
const DEFENSES = new Set(['breakwater', 'mooring', 'rebound']);
const ATTACK_ONLY = new Set(['mooring', 'rebound']);
const SUITED_RANKS = new Set(ACTIONS);
const CHAINABLE_ACTIONS = new Set(['calm', 'turnback', 'surge']);
// 幻灯が化けられる札(数字札と、自分自身・船霊を除くすべて)
export const PHANTOM_RANKS = [
  'calm', 'turnback', 'surge', 'pilot', 'crosscurrent', 'compass', 'maelstrom', 'mirage',
  'breakwater', 'tailwind', 'bore', 'tempest', 'strand', 'mooring', 'rebound',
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
  if (rank === 'crosscurrent') {
    // 幻灯が化けた潮目は色の組を持たないので、どの場にも出せる
    return !card.suits || card.suits.includes(state.activeSuit) || state.activeRank === rank;
  }
  return matches(state, card);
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

function drawCards(state, seat, count, events) {
  const drawn = [];
  for (let i = 0; i < count; i++) {
    if (state.deck.length === 0) {
      if (state.discard.length <= 1) break;
      const top = state.discard.pop();
      state.deck = shuffle(state.discard, state.randInt);
      state.discard = [top];
      events.push({ type: 'reshuffle' });
    }
    const card = state.deck.pop();
    state.hands[seat].push(card);
    drawn.push(card);
  }
  return drawn;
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

function endTurn(state, step, events) {
  state.drawnCardId = null;
  state.bonusPlay = false;
  state.current = nextSeat(state, step + state.extraStep);
  state.extraStep = 0;
  state.turnCount += 1;
  settleArrival(state, events);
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
    state.current = nextSeat(state);
    state.turnCount += 1;
  }
}

function finishRound(state, winner, bonus, events, stalled = false) {
  const { scoring } = state.ruleset;
  const values = state.hands.map((hand, seat) => (seat === winner ? 0 : handValue(hand, scoring.values)));
  const points = Math.round(values.reduce((a, b) => a + b, 0) * scoring.winMultiplier) + bonus;
  // 上がれなかった人は自分の残り札に応じて減点する(得点はマイナスにもなる)
  const penalties = values.map((value) => Math.round(value * scoring.penaltyMultiplier));
  penalties.forEach((penalty, seat) => { state.scores[seat] -= penalty; });
  state.scores[winner] += points;
  // 減点が加点より大きいと誰も終了点数に届かないので、同じ点数だけ下回った人が出ても終わる
  const gameOver = state.scores[winner] >= state.target
    || state.scores.some((score) => score <= -state.target);
  // 対局の勝者は最高得点の人。同点なら、このラウンドで上がった人を優先する
  const top = Math.max(...state.scores);
  const gameWinner = state.scores[winner] === top ? winner : state.scores.indexOf(top);
  state.phase = gameOver ? 'gameOver' : 'roundEnd';
  state.drawnCardId = null;
  state.bonusPlay = false;
  state.interruptSeat = null;
  state.extraStep = 0;
  clearAttack(state);
  state.result = {
    winner,
    points,
    bonus,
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
function suitChoicesFor(state, first, played, effect) {
  if (effect === 'crosscurrent') {
    if (played.rank === 'mirage') return null; // 蜃気楼で写した潮目は色を変えない
    return first.suits ?? state.suits;
  }
  return SUIT_CHOOSING.has(effect) ? state.suits : null;
}

function validateCompanions(cards, effect) {
  const [first, ...others] = cards;
  if (others.length === 0) return;
  if (effect === 'pilot') {
    if (others.length > 1) throw new RuleError('bad_escort', 'This card can bring only one card.');
    if (!isChainable(others[0].rank)) {
      throw new RuleError('bad_escort', "This card can't bring that card.");
    }
    return;
  }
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
  const effect = played.rank === 'mirage' ? state.activeRank : played.rank;
  validateCompanions(cards, effect);
  const escort = effect === 'pilot' ? (cards[1] ?? null) : null;

  const suitChoices = suitChoicesFor(state, first, played, effect);
  if (suitChoices && !suitChoices.includes(options.suit)) {
    throw new RuleError('need_suit', 'Choose the next color.');
  }
  const targetSeat = options.target;
  if (TARGETING.has(effect)) {
    if (!Number.isInteger(targetSeat) || targetSeat < 0 || targetSeat >= state.playerCount || targetSeat === seat) {
      throw new RuleError('need_target', 'Choose an opponent.');
    }
  }

  // ここから状態を変更する(検証はすべて済んでいる)
  for (const card of cards) hand.splice(hand.indexOf(card), 1);
  const events = [{
    type: 'play',
    seat,
    cards: cards.map((c) => ({ ...c })),
    effect,
    as: first.rank === 'phantom' ? played.rank : null,
    suit: suitChoices ? options.suit : null,
    target: TARGETING.has(effect) ? targetSeat : null,
  }];

  if (effect === 'strand') {
    // 座礁は相手の前に置くので、場の札にはならない
    state.traps[targetSeat].push(first);
  } else {
    state.discard.push(...cards);
  }

  if (first.rank === 'spirit') {
    // 船霊は最後の1枚として出せば、攻撃中でもその場で上がれる
    finishRound(state, seat, 0, events);
    return events;
  }

  const last = cards[cards.length - 1];
  const finalEffect = escort ? escort.rank : effect;
  if (effect !== 'strand') {
    if (suitChoices) state.activeSuit = options.suit;
    else if (escort) state.activeSuit = escort.suit;
    else if (played.rank !== 'mirage' && !ATTACK_ONLY.has(effect)) {
      state.activeSuit = first.rank === 'phantom' ? played.suit : last.suit;
    }
    state.activeRank = finalEffect;
  }

  const count = escort ? 1 : cards.length;
  let step = 1;
  let attackTarget = null;
  const addStep = (list) => {
    list.push({ type: 'skip', seat: nextSeat(state, step) });
    step += 1;
  };

  switch (finalEffect) {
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
      state.pendingDraw += STACKING_ATTACKS[finalEffect] * count;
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
        if (state.interruptSeat !== null && hand.length > 0) {
          resumeInterrupt(state, events);
          return events;
        }
      }
      break;
    case 'rebound':
      if (state.pendingDraw > 0) {
        attackTarget = state.attacker;
        state.attacker = seat;
        state.pendingStackable = false;
        events.push({ type: 'rebound', seat: attackTarget, amount: state.pendingDraw });
      }
      break;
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
  if (finalEffect === 'tailwind') {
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
    if (state.interruptSeat !== null) resumeInterrupt(state, events);
    else endTurn(state, 1, events);
    return events;
  }
  const [card] = drawCards(state, seat, 1, events);
  events.push({ type: 'draw', seat, count: card ? 1 : 0, forced: false });
  if (card && isPlayable(state, card)) state.drawnCardId = card.id;
  else endTurn(state, 1, events);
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
    suits: state.suits,
    you: seat,
    current: state.current,
    direction: state.direction,
    activeSuit: state.activeSuit,
    activeRank: state.activeRank,
    pendingDraw: state.pendingDraw,
    pendingStackable: state.pendingStackable,
    top: topCard(state) ?? null,
    deckCount: state.deck.length,
    players: state.hands.map((hand, i) => ({
      handCount: hand.length,
      score: state.scores[i],
      resting: state.resting[i],
      stranded: state.stranded[i],
    })),
    hand: state.hands[seat].map((c) => ({ ...c })),
    legal: legalCardIds(state, seat),
    phantomOptions: hasPhantom ? phantomOptions(state) : [],
    drawnCardId: myTurn ? state.drawnCardId : null,
    bonusPlay: bonus,
    canDraw: myTurn && !drawing && !bonus,
    canPass: drawing || bonus,
    result: state.result,
  };
}
