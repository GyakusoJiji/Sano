// 変更できるルールと札構成の定義。サーバーと編集画面の両方から使うので、ほかのファイルに依存しない。
export const SUITS = ['tide', 'lamp', 'reed', 'shell'];
export const NUMBERS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
// 色のある効果札
export const ACTIONS = ['calm', 'turnback', 'surge', 'pilot'];
// 色を持たず、場の色に関係なく扱う札
const BASE_WILDS = [
  'compass', 'maelstrom', 'mirage', 'breakwater', 'tailwind',
  'bore', 'tempest', 'strand', 'mooring', 'rebound', 'phantom', 'spirit',
];
// 追加の札。既定ではオフで、テーマで選んだときだけ山札に入る
export const EXTRA_RANKS = [
  'hightide', 'undertow', 'jettison', 'harpoon', 'blockade',
  'keg', 'offload', 'reckoning', 'spyglass', 'harbortax',
];
export const WILDS = [...BASE_WILDS, ...EXTRA_RANKS];
export const SPECIAL_RANKS = [...ACTIONS, 'crosscurrent', ...WILDS];
// 色数を指定できる札(数字札を除く)
export const COLORED_RANKS = [...ACTIONS, 'crosscurrent'];
const CHAINABLE_ACTIONS = ['calm', 'turnback', 'surge'];
export const FIXED_PAIRS = [['tide', 'shell'], ['lamp', 'reed']];
// 出すときに次の色を選ぶ札
export const SUIT_CHOOSING_RANKS = [
  'compass', 'maelstrom', 'breakwater', 'tailwind', 'bore', 'tempest',
  'hightide', 'undertow', 'jettison', 'harpoon', 'blockade', 'keg', 'reckoning', 'spyglass', 'harbortax',
];
// 出すときに相手を選ぶ札
export const TARGETING_RANKS = ['tempest', 'strand', 'undertow', 'offload', 'spyglass'];

// points: 上がった人が他の人の残り札を得点にする。最初に終了点数へ届いた人の勝ち
// penalty: 上がれなかった人が自分の残り札を累計に足す。誰かが終了点数へ届くと、累計が最少の人の勝ち
export const SCORING_METHODS = ['points', 'penalty'];

export const usesPenaltyScoring = (ruleset) => ruleset.scoring.method === 'penalty';

export const LIMITS = {
  colors: { min: 1, max: SUITS.length },
  pairColors: { min: 2, max: SUITS.length },
  copies: { min: 0, max: 8 },
  value: { min: 0, max: 200 },
  winMultiplier: { min: 0.5, max: 5 },
  penaltyMultiplier: { min: 0, max: 5 },
  // 累計方式で 0 倍にすると誰の累計も増えず、対局が終わらない
  penaltyScoringMultiplier: { min: 0.5, max: 5 },
  chainBonus: { min: 0, max: 500 },
  target: { min: 10, max: 10000 },
  // 下限は6人分の手札7枚と、最初の場札1枚の合計
  deck: { min: 43, max: 400 },
};

function deepFreeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

const special = (copies, colors) => (colors === undefined
  ? { enabled: true, copies }
  : { enabled: true, colors, copies });
const off = (copies) => ({ enabled: false, copies });

export const DEFAULT_RULESET = deepFreeze({
  scoring: {
    target: 500,
    method: 'penalty',
    winMultiplier: 1,
    penaltyMultiplier: 1,
    chainBonus: 20,
    values: {
      calm: 10,
      turnback: 10,
      surge: 10,
      pilot: 10,
      crosscurrent: 20,
      compass: 20,
      maelstrom: 30,
      mirage: 30,
      breakwater: 30,
      tailwind: 30,
      bore: 30,
      tempest: 40,
      strand: 30,
      mooring: 20,
      rebound: 30,
      phantom: 50,
      spirit: 0,
      hightide: 20,
      undertow: 40,
      jettison: 40,
      harpoon: 30,
      blockade: 30,
      keg: 30,
      offload: 30,
      reckoning: 20,
      spyglass: 20,
      harbortax: 30,
    },
  },
  cards: {
    numbers: {
      colors: 4,
      // 各色16枚(0 と 7〜9 は1枚、1〜6 は2枚)。omit の2枚を除いて、全部で62枚になる
      copies: Object.fromEntries(NUMBERS.map((n) => [n, n >= 1 && n <= 6 ? 2 : 1])),
      omit: [{ suit: 'reed', rank: 0 }, { suit: 'shell', rank: 0 }],
    },
    // 色のある札は計26枚、色のない札は計20枚
    calm: special(1, 4),
    turnback: special(1, 4),
    surge: special(2, 4),
    pilot: special(1, 4),
    // 枚数は色の組ごと
    // 4色のときは決まった2組だけにする。枚数は組ごと
    crosscurrent: {
      enabled: true, colors: 4, copies: 3, fixedPairs: true,
    },
    compass: special(3),
    maelstrom: off(4),
    mirage: off(2),
    breakwater: off(2),
    tailwind: special(2),
    bore: special(3),
    tempest: special(2),
    strand: special(2),
    mooring: special(2),
    rebound: special(2),
    phantom: special(2),
    spirit: special(2),
    hightide: off(2),
    undertow: off(2),
    jettison: off(2),
    harpoon: off(3),
    blockade: off(2),
    keg: off(2),
    offload: off(3),
    reckoning: off(3),
    spyglass: off(2),
    harbortax: off(2),
  },
});

const SIMPLE_VALUES = {
  calm: 20, turnback: 20, surge: 20, compass: 50, maelstrom: 50,
};

// 数字札と、飛ばす・逆回し・2枚引かせる・色替え・4枚引かせるだけの基本的な構成
export const SIMPLE_RULESET = deepFreeze((() => {
  const ruleset = structuredClone(DEFAULT_RULESET);
  ruleset.scoring.target = 200;
  ruleset.scoring.method = 'points';
  ruleset.scoring.penaltyMultiplier = 0;
  ruleset.scoring.chainBonus = 0;
  Object.assign(ruleset.scoring.values, SIMPLE_VALUES);
  // 各色とも 0 は1枚、1〜9 は2枚。特殊札と合わせて108枚になる
  ruleset.cards.numbers.copies = Object.fromEntries(NUMBERS.map((n) => [n, n === 0 ? 1 : 2]));
  ruleset.cards.numbers.omit = [];
  for (const rank of ['calm', 'turnback', 'surge']) ruleset.cards[rank].copies = 2;
  ruleset.cards.compass.copies = 4;
  for (const rank of SPECIAL_RANKS) ruleset.cards[rank].enabled = Object.hasOwn(SIMPLE_VALUES, rank);
  return ruleset;
})());

function allCardsOn(target) {
  const ruleset = structuredClone(DEFAULT_RULESET);
  ruleset.scoring.target = target;
  for (const rank of SPECIAL_RANKS) ruleset.cards[rank].enabled = true;
  return ruleset;
}

// すべての札を使う構成
export const ROYALE_RULESET = deepFreeze(allCardsOn(1000));
// 対局ごとに randomCardSelection で半分に絞る元の構成
export const ARBITRARY_RULESET = deepFreeze(allCardsOn(500));

// 特殊札の半分(奇数なら多いほう)を無作為に選び、残りをオフにする
export function randomCardSelection(ruleset, randInt = (n) => Math.floor(Math.random() * n)) {
  const ranks = [...SPECIAL_RANKS];
  for (let i = ranks.length - 1; i > 0; i--) {
    const j = randInt(i + 1);
    [ranks[i], ranks[j]] = [ranks[j], ranks[i]];
  }
  const chosen = new Set(ranks.slice(0, Math.ceil(ranks.length / 2)));
  const result = structuredClone(ruleset);
  for (const rank of SPECIAL_RANKS) result.cards[rank].enabled = chosen.has(rank);
  return result;
}

// 札が山札に1枚以上入るか
export function isRankInDeck(ruleset, rank) {
  const spec = ruleset.cards[rank];
  return Boolean(spec?.enabled) && spec.copies > 0;
}

// 札の種類ごとの色数ぶん、先頭の色から使う
export function suitsOfRank(ruleset, rank) {
  return SUITS.slice(0, ruleset.cards[rank].colors);
}

// 2色の札の組み合わせ。fixedPairs なら4色を2組に分け、それ以外は使う色のすべての組み合わせ
export function pairsOfCrosscurrent(ruleset) {
  const { fixedPairs } = ruleset.cards.crosscurrent;
  const suits = suitsOfRank(ruleset, 'crosscurrent');
  if (fixedPairs && suits.length === SUITS.length) return FIXED_PAIRS;
  return suits.flatMap((a, i) => suits.slice(i + 1).map((b) => [a, b]));
}

export function buildDeck(ruleset = DEFAULT_RULESET) {
  const { cards: specs } = ruleset;
  // 色ごとに同じ枚数では作れない構成のために、指定の数字札を除く
  const omit = (specs.numbers.omit ?? []).map(({ suit, rank }) => `${suit}:${rank}`);
  const isOmitted = (suit, rank) => {
    const index = omit.indexOf(`${suit}:${rank}`);
    if (index < 0) return false;
    omit.splice(index, 1);
    return true;
  };
  const cards = [];
  const add = (card) => cards.push({ id: cards.length, ...card });
  const repeats = [
    ...NUMBERS.map((n) => specs.numbers.copies[n]),
    ...CHAINABLE_ACTIONS.map((rank) => (isRankInDeck(ruleset, rank) ? specs[rank].copies : 0)),
  ];
  const maxRepeats = Math.max(...repeats);
  SUITS.forEach((suit, index) => {
    for (let copy = 0; copy < maxRepeats; copy++) {
      if (index < specs.numbers.colors) {
        for (const rank of NUMBERS) {
          if (copy < specs.numbers.copies[rank] && !isOmitted(suit, rank)) add({ suit, rank });
        }
      }
      for (const rank of CHAINABLE_ACTIONS) {
        if (isRankInDeck(ruleset, rank) && index < specs[rank].colors && copy < specs[rank].copies) {
          add({ suit, rank });
        }
      }
    }
    if (isRankInDeck(ruleset, 'pilot') && index < specs.pilot.colors) {
      for (let copy = 0; copy < specs.pilot.copies; copy++) add({ suit, rank: 'pilot' });
    }
  });
  // 潮目は2色の組み合わせごとに置く
  if (isRankInDeck(ruleset, 'crosscurrent')) {
    for (const suits of pairsOfCrosscurrent(ruleset)) {
      for (let copy = 0; copy < specs.crosscurrent.copies; copy++) {
        add({ suit: null, suits, rank: 'crosscurrent' });
      }
    }
  }
  for (const rank of WILDS) {
    if (isRankInDeck(ruleset, rank)) {
      for (let copy = 0; copy < specs[rank].copies; copy++) add({ suit: null, rank });
    }
  }
  return cards;
}

// 山札に実際に入っている色(色を選ぶ札の選択肢になる)
export function deckSuits(ruleset) {
  const used = new Set();
  for (const card of buildDeck(ruleset)) {
    if (card.suit) used.add(card.suit);
    for (const suit of card.suits ?? []) used.add(suit);
  }
  return SUITS.filter((suit) => used.has(suit));
}

const EXTRA_CARD_DEFAULTS = Object.fromEntries(EXTRA_RANKS.map((rank) => [rank, DEFAULT_RULESET.cards[rank]]));
const EXTRA_VALUE_DEFAULTS = Object.fromEntries(EXTRA_RANKS.map((rank) => [rank, DEFAULT_RULESET.scoring.values[rank]]));
const MAX_OMITTED = 40;
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const inRange = (value, { min, max }) => Number.isInteger(value) && value >= min && value <= max;
const isMultiplier = (value, { min, max }) => typeof value === 'number'
  && value >= min && value <= max && Number.isInteger(value * 2);

// 形式と範囲を確かめ、余分な項目を除いた形にして返す。問題があれば ruleset は null になる。
// rank 付きのエラーは、画面側がその札の名前を添えて表示する。
export function validateRuleset(raw) {
  const incomplete = { ruleset: null, errors: [{ message: 'The rules are incomplete.' }], deckSize: null };
  if (!isObject(raw) || !isObject(raw.scoring) || !isObject(raw.cards)
    || !isObject(raw.scoring.values) || !isObject(raw.cards.numbers)
    || !isObject(raw.cards.numbers.copies)) {
    return incomplete;
  }
  // 追加の札がない保存データは、それらをオフにしたものとして読む
  // 数字が1〜8だったころの保存データは、0 と 9 を0枚として読む
  const cards = {
    ...EXTRA_CARD_DEFAULTS,
    ...raw.cards,
    numbers: { ...raw.cards.numbers, copies: { 0: 0, 9: 0, ...raw.cards.numbers.copies } },
  };
  // 得点方式がない保存データは、当時の唯一の方式だった points として読む
  const scoring = { method: 'points', ...raw.scoring, values: { ...EXTRA_VALUE_DEFAULTS, ...raw.scoring.values } };
  if (SPECIAL_RANKS.some((rank) => !isObject(cards[rank]))) return incomplete;

  const errors = [];
  if (!inRange(scoring.target, LIMITS.target)) {
    errors.push({ message: `The end score must be a whole number from ${LIMITS.target.min} to ${LIMITS.target.max}.` });
  }
  if (!SCORING_METHODS.includes(scoring.method)) errors.push({ message: 'Choose a scoring method.' });
  if (!isMultiplier(scoring.winMultiplier, LIMITS.winMultiplier)) {
    errors.push({ message: `The winner's multiplier must be from ${LIMITS.winMultiplier.min} to ${LIMITS.winMultiplier.max}, in steps of 0.5.` });
  }
  const penaltyLimit = scoring.method === 'penalty' ? LIMITS.penaltyScoringMultiplier : LIMITS.penaltyMultiplier;
  if (!isMultiplier(scoring.penaltyMultiplier, penaltyLimit)) {
    errors.push({ message: `The penalty multiplier must be from ${penaltyLimit.min} to ${penaltyLimit.max}, in steps of 0.5.` });
  }
  if (!inRange(scoring.chainBonus, LIMITS.chainBonus)) {
    errors.push({ message: `The chain bonus must be a whole number from ${LIMITS.chainBonus.min} to ${LIMITS.chainBonus.max}.` });
  }
  const copiesMessage = `copies must be a whole number from ${LIMITS.copies.min} to ${LIMITS.copies.max}.`;
  if (!inRange(cards.numbers.colors, LIMITS.colors)) {
    errors.push({ message: `Number cards must use ${LIMITS.colors.min} to ${LIMITS.colors.max} colors.` });
  }
  for (const n of NUMBERS) {
    if (!inRange(cards.numbers.copies[n], LIMITS.copies)) errors.push({ message: `Number ${n}: ${copiesMessage}` });
  }
  const { omit } = cards.numbers;
  if (omit !== undefined && !(Array.isArray(omit) && omit.length <= MAX_OMITTED
    && omit.every((item) => isObject(item) && SUITS.includes(item.suit) && NUMBERS.includes(item.rank)))) {
    errors.push({ message: 'The list of left-out number cards is not valid.' });
  }
  for (const rank of SPECIAL_RANKS) {
    const spec = cards[rank];
    if (typeof spec.enabled !== 'boolean') errors.push({ rank, message: 'must be turned on or off.' });
    if (!inRange(spec.copies, LIMITS.copies)) errors.push({ rank, message: copiesMessage });
    if (COLORED_RANKS.includes(rank)) {
      const limit = rank === 'crosscurrent' ? LIMITS.pairColors : LIMITS.colors;
      if (!inRange(spec.colors, limit)) errors.push({ rank, message: `must use ${limit.min} to ${limit.max} colors.` });
    }
    if (!inRange(scoring.values[rank], LIMITS.value)) {
      errors.push({ rank, message: `points must be a whole number from ${LIMITS.value.min} to ${LIMITS.value.max}.` });
    }
  }
  if (errors.length > 0) return { ruleset: null, errors, deckSize: null };

  const ruleset = {
    scoring: {
      target: scoring.target,
      method: scoring.method,
      winMultiplier: scoring.winMultiplier,
      penaltyMultiplier: scoring.penaltyMultiplier,
      chainBonus: scoring.chainBonus,
      values: Object.fromEntries(Object.keys(DEFAULT_RULESET.scoring.values)
        .map((rank) => [rank, scoring.values[rank]])),
    },
    cards: {
      numbers: {
        colors: cards.numbers.colors,
        copies: Object.fromEntries(NUMBERS.map((n) => [n, cards.numbers.copies[n]])),
        omit: (cards.numbers.omit ?? []).map(({ suit, rank }) => ({ suit, rank })),
      },
      ...Object.fromEntries(SPECIAL_RANKS.map((rank) => {
        const { enabled, colors, copies } = cards[rank];
        if (rank === 'crosscurrent') {
          return [rank, {
            enabled, colors, copies, fixedPairs: cards[rank].fixedPairs === true,
          }];
        }
        return [rank, COLORED_RANKS.includes(rank) ? { enabled, colors, copies } : { enabled, copies }];
      })),
    },
  };

  if (!buildDeck(ruleset).some((card) => typeof card.rank === 'number')) {
    errors.push({ message: 'The deck needs at least one number card.' });
  }
  const deckSize = buildDeck(ruleset).length;
  if (deckSize < LIMITS.deck.min || deckSize > LIMITS.deck.max) {
    errors.push({ message: `The deck must have ${LIMITS.deck.min} to ${LIMITS.deck.max} cards.` });
  }
  return { ruleset: errors.length > 0 ? null : ruleset, errors, deckSize };
}

export function isDefaultRuleset(ruleset) {
  return JSON.stringify(ruleset) === JSON.stringify(DEFAULT_RULESET);
}
