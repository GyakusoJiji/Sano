// CPUの思考。viewFor() が返す「そのプレイヤーに見える情報」だけで判断するので、他人の手札は覗けない。
import { randomInt as cryptoRandomInt } from './random.js';
import { SUITS, isChainable, isNumber, isWild } from './engine.js';
import { SUIT_CHOOSING_RANKS, TARGETING_RANKS } from './ruleset.js';

export const DIFFICULTIES = ['easy', 'normal', 'hard'];

const SUIT_CHOOSING = new Set(SUIT_CHOOSING_RANKS);
const TARGETING = new Set(TARGETING_RANKS);
const FLOW_CHOOSING = new Set(['crosscurrent', 'tempest']);
const ATTACKS = new Set(['surge', 'maelstrom', 'bore', 'tempest']);
const NORMAL_NOISE = 50;
const NEAR_OUT = 2;
const NEAR_OUT_BONUS = 25;
const HINDERING = new Set([...ATTACKS, 'calm', 'turnback', 'crosscurrent', 'strand']);
const BASE_SCORES = {
  compass: -5, maelstrom: -2, mirage: -3, tailwind: 4, bore: 2, tempest: 6,
  strand: 8, mooring: 0, rebound: 0, crosscurrent: 9, pilot: 8, phantom: 20,
};

function suitCounts(cards) {
  const counts = Object.fromEntries(SUITS.map((s) => [s, 0]));
  for (const c of cards) if (c.suit) counts[c.suit] += 1;
  return counts;
}

// 手札に多い色を選ぶ。同数なら、見えている相手の手札に少ない色を優先する
function bestSuit(cards, randInt, allowed, avoid = []) {
  const counts = suitCounts(cards);
  const max = Math.max(...allowed.map((s) => counts[s]));
  const best = allowed.filter((s) => counts[s] === max);
  const theirs = suitCounts(avoid);
  const fewest = Math.min(...best.map((s) => theirs[s]));
  const picks = best.filter((s) => theirs[s] === fewest);
  return picks[randInt(picks.length)];
}

const NOT_ESCORT = new Set(['pilot', 'mooring', 'breakwater', 'rebound']);

const leadRank = (option) => (option.as ? option.as.rank : option.cards[0].rank);

// 実際にどの札の効果が出るか。水先は付き添いの札、幻灯は化けた札、蜃気楼は場の札になる。
function playedRank(option) {
  const lead = leadRank(option);
  if (lead !== 'pilot') return lead;
  return option.escortAs?.rank ?? option.cards[option.cards.length - 1].rank;
}

function resultingEffect(view, option) {
  const rank = playedRank(option);
  return rank === 'mirage' ? view.activeRank : rank;
}

// 出し方の候補を列挙する。{ cards, as } の形で返す。
function enumerateOptions(view) {
  const options = [];
  const legal = view.hand.filter((c) => view.legal.includes(c.id));
  // 水先には付き添いが必要。ほかの水先を重ねる出し方も候補に入れる
  const addEscorted = (first, as) => {
    const pilots = view.hand.filter((c) => c.rank === 'pilot' && c.id !== first.id);
    for (const escort of view.hand) {
      if (escort.id === first.id || NOT_ESCORT.has(escort.rank)) continue;
      for (const cards of pilots.length ? [[first, escort], [first, ...pilots, escort]] : [[first, escort]]) {
        const empties = cards.length === view.hand.length;
        if (escort.rank === 'spirit' && !empties) continue;
        if (escort.rank !== 'phantom') {
          options.push({ cards, as });
          continue;
        }
        for (const choice of view.escortPhantomOptions) {
          if (choice.rank !== 'spirit' || empties) {
            options.push({
              cards, as, escortAs: choice.suits ? { rank: choice.rank, suit: choice.suits[0] } : { rank: choice.rank },
            });
          }
        }
      }
    }
  };
  for (const first of legal) {
    if (first.rank === 'phantom') {
      for (const choice of view.phantomOptions) {
        if (choice.rank === 'pilot') {
          for (const suit of choice.suits) addEscorted(first, { rank: 'pilot', suit });
        } else if (choice.suits) {
          for (const suit of choice.suits) options.push({ cards: [first], as: { rank: choice.rank, suit } });
        } else {
          options.push({ cards: [first], as: { rank: choice.rank } });
        }
      }
      continue;
    }
    if (first.rank === 'pilot') {
      addEscorted(first);
      continue;
    }
    options.push({ cards: [first] });
    if (view.drawnCardId !== null) continue;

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
  const lastCard = option.cards[option.cards.length - 1];
  if (effect === 'crosscurrent' && lastCard.suits) return bestSuit(rest, () => 0, lastCard.suits);
  if (option.escortAs?.suit) return option.escortAs.suit;
  if (option.as?.suit && leadRank(option) !== 'pilot') return option.as.suit;
  return option.cards[option.cards.length - 1].suit ?? view.activeSuit;
}

// 追加の札は、効果が今の状況で活きるかどうかで評価を変える
function extraCardScore(view, effect, rest) {
  const others = view.players.filter((_, seat) => seat !== view.you);
  const fewest = Math.min(...others.map((p) => p.handCount));
  switch (effect) {
    case 'hightide':
      if (rest.length <= 2) return 16;
      return rest.length >= 6 ? -14 : -4;
    case 'undertow': return (rest.length - fewest) * 7 - 2;
    case 'jettison': {
      const counts = suitCounts(rest);
      return Math.max(...view.suits.map((s) => counts[s])) * 9 - 8;
    }
    case 'harpoon': return fewest <= 2 ? 24 : 6;
    case 'blockade': return fewest <= 2 ? 16 : 4;
    case 'keg': return 6;
    case 'offload': return rest.length <= 2 ? 200 : 16; // 全部渡せばそのまま上がれる
    case 'reckoning': return 2;
    case 'spyglass': return fewest <= 2 ? 6 : 1;
    case 'harbortax': {
      const mine = view.players[view.you].score;
      const scores = others.map((p) => p.score);
      const behind = view.penaltyScoring ? mine > Math.min(...scores) : mine < Math.max(...scores);
      return behind ? 14 : -20;
    }
    default: return 0;
  }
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
  score += extraCardScore(view, effect, rest);
  // 次の人が上がりそうなら、引かせる札と飛ばす札を優先する
  if (view.players[seatAfter(view)].handCount <= NEAR_OUT && HINDERING.has(effect)) score += NEAR_OUT_BONUS;
  // 水先と一緒に出す札も手放せる
  const lastPlayed = cards[cards.length - 1];
  if (cards.length >= 2 && isNumber(lastPlayed.rank) && !isNumber(first.rank)) score += lastPlayed.rank;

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
  // 上がりに近い相手を狙う。手札が同数なら、得点で先頭に近い相手を選ぶ。
  const lead = view.penaltyScoring ? 1 : -1;
  others.sort((a, b) => a.handCount - b.handCount || (a.score - b.score) * lead);
  return others[0].seat;
}

// 札を渡すときは大きい数字から手放し、特殊札は手元に残す
function chooseGifts(rest) {
  const weight = (c) => {
    if (isNumber(c.rank)) return c.rank + 1;
    return c.rank === 'spirit' ? -1 : 0;
  };
  return [...rest].sort((a, b) => weight(b) - weight(a)).slice(0, 2).map((c) => c.id);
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
  if (option.escortAs) move.escortAs = option.escortAs;
  const effect = resultingEffect(view, option);
  const playedIds = new Set(move.cardIds);
  const rest = view.hand.filter((c) => !playedIds.has(c.id));

  const pair = option.cards[option.cards.length - 1].suits;
  const choosesSuit = SUIT_CHOOSING.has(effect) || (effect === 'crosscurrent' && playedRank(option) !== 'mirage');
  if (choosesSuit) {
    const allowed = effect === 'crosscurrent' && pair ? pair : view.suits;
    // 「強い」は、次の人の手札が公開されていれば、その人に合わない色を選ぶ
    const seen = difficulty === 'hard' ? view.players[seatAfter(view)].revealedHand ?? [] : [];
    move.suit = difficulty === 'easy' ? allowed[randInt(allowed.length)] : bestSuit(rest, randInt, allowed, seen);
  }
  if (TARGETING.has(effect)) move.target = chooseTarget(view, difficulty, randInt);
  if (FLOW_CHOOSING.has(effect)) Object.assign(move, chooseFlow(view, difficulty, randInt));
  if (effect === 'offload') move.give = chooseGifts(rest);
  return move;
}

export function chooseMove(view, difficulty = 'normal', randInt = cryptoRandomInt) {
  if (view.legal.length === 0) return view.canPass ? { type: 'pass' } : { type: 'draw' };
  const options = enumerateOptions(view);
  // 出せる札が水先だけで、付き添いの形を作れないときは引く
  if (options.length === 0) return view.canPass ? { type: 'pass' } : { type: 'draw' };

  let chosen;
  if (difficulty === 'easy') {
    // 手の中から無作為に1枚だけ出す(水先は付き添いと2枚で出す)
    const singles = options.filter((o) => o.cards.length === 1 || (leadRank(o) === 'pilot' && o.cards.length === 2));
    // 水先を重ねないと上がれない場面では、その出し方も選ぶ
    const pool = singles.length > 0 ? singles : options;
    chosen = pool[randInt(pool.length)];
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
