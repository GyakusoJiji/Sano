// CPUの思考。viewFor() が返す「そのプレイヤーに見える情報」だけで判断するので、他人の手札は覗けない。
import { randomInt as cryptoRandomInt } from './random.js';
import { SUITS, isChainable, isNumber, isWild } from './engine.js';

export const DIFFICULTIES = ['easy', 'normal', 'hard'];

const SUIT_CHOOSING = new Set(['compass', 'maelstrom', 'breakwater', 'tailwind', 'bore', 'tempest']);
const TARGETING = new Set(['tempest', 'strand']);
const FLOW_CHOOSING = new Set(['crosscurrent', 'tempest']);
const ATTACKS = new Set(['surge', 'maelstrom', 'bore', 'tempest']);
const NORMAL_NOISE = 50;
const BASE_SCORES = {
  compass: -5, maelstrom: -2, mirage: -3, tailwind: 4, bore: 2, tempest: 6,
  strand: 8, mooring: 0, rebound: 0, crosscurrent: 9, pilot: 8, phantom: 20,
};

function suitCounts(cards) {
  const counts = Object.fromEntries(SUITS.map((s) => [s, 0]));
  for (const c of cards) if (c.suit) counts[c.suit] += 1;
  return counts;
}

function bestSuit(cards, randInt, allowed) {
  const counts = suitCounts(cards);
  const max = Math.max(...allowed.map((s) => counts[s]));
  const best = allowed.filter((s) => counts[s] === max);
  return best[randInt(best.length)];
}

// 実際にどの札の効果が出るか。幻灯は化けた札、蜃気楼は場の札になる。
function playedRank(option) {
  return option.as ? option.as.rank : option.cards[0].rank;
}

function resultingEffect(view, option) {
  const rank = playedRank(option);
  return rank === 'mirage' ? view.activeRank : rank;
}

// 出し方の候補を列挙する。{ cards, as } の形で返す。
function enumerateOptions(view) {
  const options = [];
  const legal = view.hand.filter((c) => view.legal.includes(c.id));
  for (const first of legal) {
    if (first.rank === 'phantom') {
      for (const choice of view.phantomOptions) {
        if (choice.suits) {
          for (const suit of choice.suits) options.push({ cards: [first], as: { rank: choice.rank, suit } });
        } else {
          options.push({ cards: [first], as: { rank: choice.rank } });
        }
      }
      continue;
    }
    options.push({ cards: [first] });
    if (view.drawnCardId !== null) continue;

    if (resultingEffect(view, { cards: [first] }) === 'pilot') {
      // 水先は1枚連れて出せる
      for (const escort of view.hand) {
        if (escort.id !== first.id && isChainable(escort.rank)) options.push({ cards: [first, escort] });
      }
      continue;
    }
    if (!isChainable(first.rank)) continue;
    const others = view.hand.filter((c) => c.rank === first.rank && c.id !== first.id);
    if (others.length === 0) continue;
    // 最後に置いた札の色が次の場の色になるので、手元に多い色を最後に回す
    const counts = suitCounts(view.hand.filter((c) => c.rank !== first.rank));
    others.sort((a, b) => counts[a.suit] - counts[b.suit]);
    options.push({ cards: [first, ...others] });
  }
  return options;
}

function seatAfter(view, steps = 1) {
  const n = view.players.length;
  return (((view.you + view.direction * steps) % n) + n) % n;
}

function nextSuitAfter(view, option, rest, effect) {
  if (SUIT_CHOOSING.has(effect)) return bestSuit(rest, () => 0, view.suits);
  if (effect === 'crosscurrent' && option.cards[0].suits) return bestSuit(rest, () => 0, option.cards[0].suits);
  if (option.as?.suit) return option.as.suit;
  return option.cards[option.cards.length - 1].suit ?? view.activeSuit;
}

// 手放す枚数と得点、次に出せそうな札の数で手を評価する
function scoreOption(view, option) {
  const { cards } = option;
  const [first] = cards;
  const effect = resultingEffect(view, option);
  const playedIds = new Set(cards.map((c) => c.id));
  const rest = view.hand.filter((c) => !playedIds.has(c.id));
  if (rest.length === 0) return 1000;

  let score = cards.length * 6;
  if (isNumber(first.rank)) score += first.rank * cards.length;
  else if (first.rank === 'breakwater') score += -6;
  else if (first.rank in BASE_SCORES) score += BASE_SCORES[first.rank];
  else score += 10;
  // 水先と一緒に出す札も手放せる
  if (cards.length === 2 && isNumber(cards[1].rank) && !isNumber(first.rank)) score += cards[1].rank;

  const nextSuit = nextSuitAfter(view, option, rest, effect);
  const followUps = rest.filter((c) => c.suit === nextSuit || c.rank === effect || isWild(c.rank)).length;
  score += followUps === 0 ? -6 : Math.min(followUps, 5) * 2;

  if (view.pendingDraw > 0) {
    if (effect === 'surge') score += 30;
    else if (first.rank === 'mirage') score += 22;
    else if (effect === 'maelstrom') score += 15;
    else if (effect === 'rebound') score += view.pendingDraw * 5;
    else if (effect === 'breakwater' || effect === 'mooring') score += view.pendingDraw * 4;
  }
  return score;
}

function chooseTarget(view, difficulty, randInt) {
  const others = view.players.map((p, seat) => ({ ...p, seat })).filter((p) => p.seat !== view.you);
  if (difficulty === 'easy') return others[randInt(others.length)].seat;
  // 上がりに近い相手を狙う。手札が同数なら点数の高い相手を選ぶ。
  others.sort((a, b) => a.handCount - b.handCount || b.score - a.score);
  return others[0].seat;
}

function chooseFlow(view, difficulty, randInt) {
  if (difficulty === 'easy') return { skip: randInt(2) === 1, reverse: randInt(2) === 1 };
  const next = view.players[seatAfter(view)];
  const prev = view.players[seatAfter(view, -1)];
  const reverse = difficulty === 'hard' && view.players.length > 2 && next.handCount < prev.handCount;
  return { skip: true, reverse };
}

function buildMove(view, option, difficulty, randInt) {
  const move = { type: 'play', cardIds: option.cards.map((c) => c.id) };
  if (option.as) move.as = option.as;
  const effect = resultingEffect(view, option);
  const playedIds = new Set(move.cardIds);
  const rest = view.hand.filter((c) => !playedIds.has(c.id));

  const pair = option.cards[0].suits;
  const choosesSuit = SUIT_CHOOSING.has(effect) || (effect === 'crosscurrent' && playedRank(option) !== 'mirage');
  if (choosesSuit) {
    const allowed = effect === 'crosscurrent' && pair ? pair : view.suits;
    move.suit = difficulty === 'easy' ? allowed[randInt(allowed.length)] : bestSuit(rest, randInt, allowed);
  }
  if (TARGETING.has(effect)) move.target = chooseTarget(view, difficulty, randInt);
  if (FLOW_CHOOSING.has(effect)) Object.assign(move, chooseFlow(view, difficulty, randInt));
  return move;
}

export function chooseMove(view, difficulty = 'normal', randInt = cryptoRandomInt) {
  if (view.legal.length === 0) return view.canPass ? { type: 'pass' } : { type: 'draw' };
  const options = enumerateOptions(view);

  let chosen;
  if (difficulty === 'easy') {
    // 手の中から無作為に1枚だけ出す
    const singles = options.filter((o) => o.cards.length === 1);
    chosen = singles[randInt(singles.length)];
  } else {
    let bestScore = -Infinity;
    for (const option of options) {
      // 「強い」は常に最善手を選び、「普通」はときどき最善手を外す
      const score = scoreOption(view, option) + (difficulty === 'hard' ? 0 : randInt(NORMAL_NOISE));
      if (score > bestScore) {
        bestScore = score;
        chosen = option;
      }
    }
  }
  return buildMove(view, chosen, difficulty, randInt);
}
