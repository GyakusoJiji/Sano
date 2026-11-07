// テーマで変更できるルールと札構成が、山札・得点・CPU・部屋に正しく反映されることを確かめる。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createGame, drawForTurn, handValue, nextRound, passTurn, phantomOptions, playCards, viewFor, SUITS, NUMBERS,
} from '../server/engine.js';
import { chooseMove } from '../server/ai.js';
import { RoomManager } from '../server/room.js';
import {
  ARBITRARY_RULESET, buildDeck, COLORED_RANKS, deckSuits, DEFAULT_RULESET, EXTRA_RANKS, isDefaultRuleset, LIMITS,
  randomCardSelection, ROYALE_RULESET, SIMPLE_RULESET,
  SPECIAL_RANKS, validateRuleset, WILDS,
} from '../server/ruleset.js';

const clone = () => structuredClone(DEFAULT_RULESET);
const make = (change) => {
  const ruleset = clone();
  change(ruleset);
  return ruleset;
};
const valid = (ruleset) => {
  const result = validateRuleset(ruleset);
  assert.deepEqual(result.errors, []);
  return result.ruleset;
};
const seeded = (seed) => {
  let x = seed;
  return (n) => {
    x = (x * 1664525 + 1013904223) % 4294967296;
    return Math.floor((x / 4294967296) * n);
  };
};
const card = (id, suit, rank) => ({ id, suit, rank });

// Standard の構成。既定のルールではこれと完全に同じ順序でなければならない
function standardDeck() {
  const cards = [];
  const add = (c) => cards.push({ id: cards.length, ...c });
  for (const suit of SUITS) {
    for (let copy = 0; copy < 2; copy++) {
      for (const rank of NUMBERS) {
        const copies = rank >= 1 && rank <= 6 ? 2 : 1;
        const omitted = rank === 0 && (suit === 'reed' || suit === 'shell');
        if (copy < copies && !omitted) add({ suit, rank });
      }
      for (const rank of ['calm', 'turnback']) if (copy === 0) add({ suit, rank });
      add({ suit, rank: 'surge' });
    }
    add({ suit, rank: 'pilot' });
  }
  for (const suits of [['tide', 'shell'], ['lamp', 'reed']]) {
    for (let i = 0; i < 3; i++) add({ suit: null, suits, rank: 'crosscurrent' });
  }
  const counts = {
    compass: 3, tailwind: 2, bore: 3, tempest: 2, strand: 2, mooring: 2, rebound: 2, phantom: 2, spirit: 2,
  };
  for (const [rank, count] of Object.entries(counts)) {
    for (let i = 0; i < count; i++) add({ suit: null, rank });
  }
  return cards;
}

function setHands(state, hands) {
  state.hands = hands;
  state.current = 0;
}

// CPU だけで対局を最後まで進める。止まったり例外が出たりすれば失敗する
function playOut(ruleset, { playerCount, seed, difficulty = 'hard' }) {
  const randInt = seeded(seed);
  const { state } = createGame({ playerCount, ruleset, randInt });
  let steps = 0;
  while (state.phase !== 'gameOver') {
    steps += 1;
    assert.ok(steps < 200_000, '対局が終わらない');
    if (state.phase === 'roundEnd') {
      nextRound(state);
      continue;
    }
    assert.ok(state.suits.includes(state.activeSuit), `場の色が不正: ${state.activeSuit}`);
    const seat = state.current;
    const move = chooseMove(viewFor(state, seat), difficulty, randInt);
    if (move.type === 'draw') drawForTurn(state, seat);
    else if (move.type === 'pass') passTurn(state, seat);
    else playCards(state, seat, move.cardIds, move);
  }
  return state;
}

test('既定のルールは、Standard の順序で108枚を作る', () => {
  assert.deepEqual(buildDeck(), standardDeck());
  assert.equal(buildDeck(DEFAULT_RULESET).length, 108);
  assert.equal(isDefaultRuleset(valid(clone())), true);
});

test('札の種類ごとの枚数と色数が山札に反映される', () => {
  const deck = buildDeck(make((r) => {
    r.cards.numbers.colors = 2;
    r.cards.numbers.copies[3] = 5;
    r.cards.numbers.copies[8] = 0;
    r.cards.surge.colors = 1;
    r.cards.surge.copies = 4;
    r.cards.crosscurrent.fixedPairs = false;
    r.cards.crosscurrent.colors = 3;
    r.cards.crosscurrent.copies = 2;
    r.cards.compass.copies = 7;
  }));
  const count = (test_) => deck.filter(test_).length;
  assert.equal(count((c) => c.rank === 3), 10);
  assert.equal(count((c) => c.rank === 8), 0);
  assert.equal(count((c) => typeof c.rank === 'number' && !['tide', 'lamp'].includes(c.suit)), 0);
  assert.deepEqual([...new Set(deck.filter((c) => c.rank === 'surge').map((c) => c.suit))], ['tide']);
  assert.equal(count((c) => c.rank === 'surge'), 4);
  assert.equal(count((c) => c.rank === 'crosscurrent'), 6); // 3色の組は3通り、各2枚
  assert.equal(count((c) => c.rank === 'compass'), 7);
  assert.equal(new Set(deck.map((c) => c.id)).size, deck.length);
});

test('採用しない札は山札に入らず、オンに戻すと枚数が戻る', () => {
  const off = make((r) => {
    for (const rank of SPECIAL_RANKS) r.cards[rank].enabled = false;
  });
  const deck = buildDeck(off);
  assert.equal(deck.length, 62);
  assert.ok(deck.every((c) => typeof c.rank === 'number'));
  for (const rank of SPECIAL_RANKS) off.cards[rank].enabled = DEFAULT_RULESET.cards[rank].enabled;
  assert.deepEqual(buildDeck(off), standardDeck());
});

test('Simple: 基本の5種類だけを使い、200点で終わる', () => {
  assert.deepEqual(valid(structuredClone(SIMPLE_RULESET)), SIMPLE_RULESET);
  const deck = buildDeck(SIMPLE_RULESET);
  const specials = new Set(deck.filter((c) => typeof c.rank !== 'number').map((c) => c.rank));
  assert.deepEqual([...specials].sort(), ['calm', 'compass', 'maelstrom', 'surge', 'turnback']);
  assert.equal(deck.length, 108);
  const copies = (n) => deck.filter((c) => c.rank === n).length;
  assert.equal(copies(0), 4);
  for (const n of [1, 5, 9]) assert.equal(copies(n), 8);
  const { scoring } = SIMPLE_RULESET;
  assert.equal(scoring.target, 200);
  assert.equal(scoring.chainBonus, 0);
  assert.equal(scoring.values.surge, 20);
  assert.equal(scoring.values.maelstrom, 50);
});

test('Standard: 指定された14種類の特殊札で500点。数字62枚、色のある札26枚、色のない札20枚', () => {
  assert.equal(DEFAULT_RULESET.scoring.target, 500);
  const deck = buildDeck(DEFAULT_RULESET);
  assert.deepEqual(deck, standardDeck());
  const specials = deck.filter((c) => typeof c.rank !== 'number');
  assert.deepEqual([...new Set(specials.map((c) => c.rank))].sort(), [
    'bore', 'calm', 'compass', 'crosscurrent', 'mooring', 'phantom', 'pilot',
    'rebound', 'spirit', 'strand', 'surge', 'tailwind', 'tempest', 'turnback',
  ]);
  assert.equal(deck.length - specials.length, 62);
  assert.equal(specials.filter((c) => c.suit || c.suits).length, 26);
  assert.equal(specials.filter((c) => !c.suit && !c.suits).length, 20);
  for (const rank of [...EXTRA_RANKS, 'maelstrom', 'mirage', 'breakwater']) {
    assert.equal(DEFAULT_RULESET.cards[rank].enabled, false, rank);
  }
});

test('2色の札: 決まった2組だけにできて、指定しなければすべての組み合わせになる', () => {
  const pairsOf = (ruleset) => [...new Set(buildDeck(ruleset)
    .filter((c) => c.rank === 'crosscurrent').map((c) => c.suits.join('/')))].sort();
  assert.deepEqual(pairsOf(DEFAULT_RULESET), ['lamp/reed', 'tide/shell']);
  // 古い保存データは指定がないので、すべての組み合わせのまま
  const old = clone();
  delete old.cards.crosscurrent.fixedPairs;
  const loaded = valid(old);
  assert.equal(loaded.cards.crosscurrent.fixedPairs, false);
  assert.equal(pairsOf(loaded).length, 6);
  // 3色以下では2組に分けられないので、使う色のすべての組み合わせになる
  const threeColors = make((r) => { r.cards.crosscurrent.colors = 3; });
  assert.equal(pairsOf(valid(threeColors)).length, 3);
  // 組以外の色が場なら出せず、組の色の中からしか選べない
  const { state } = createGame({ playerCount: 2, randInt: seeded(2) });
  const pair = {
    id: 1, suit: null, suits: ['tide', 'shell'], rank: 'crosscurrent',
  };
  state.current = 0;
  state.hands = [[pair, card(2, 'reed', 3)], [card(3, 'reed', 4)]];
  state.activeRank = 5;
  state.activeSuit = 'lamp';
  assert.deepEqual(viewFor(state, 0).legal, []);
  state.activeSuit = 'tide';
  assert.deepEqual(viewFor(state, 0).legal, [1]);
  assert.throws(() => playCards(state, 0, [1], { suit: 'lamp' }), /next color/);
  // 色を維持して、飛ばすも逆回しも付けずに出せる
  playCards(state, 0, [1], { suit: 'tide' });
  assert.equal(state.activeSuit, 'tide');
  assert.equal(state.current, 1);
});

test('Phantom は最後の1枚なら Spirit に化けて上がれるが、途中では化けられない', () => {
  const { state } = createGame({ playerCount: 2, randInt: seeded(5) });
  state.current = 0;
  state.hands = [[card(1, null, 'phantom')], [card(2, 'reed', 7)]];
  state.activeSuit = 'tide';
  state.activeRank = 5;
  state.pendingDraw = 4;
  state.pendingStackable = true;
  assert.ok(phantomOptions(state).some((o) => o.rank === 'spirit'));
  playCards(state, 0, [1], { as: { rank: 'spirit' } });
  assert.equal(state.result.winner, 0);

  const early = createGame({ playerCount: 2, randInt: seeded(6) }).state;
  early.current = 0;
  early.hands = [[card(1, null, 'phantom'), card(3, 'reed', 2)], [card(2, 'reed', 7)]];
  assert.ok(!phantomOptions(early).some((o) => o.rank === 'spirit'));
  assert.throws(() => playCards(early, 0, [1], { as: { rank: 'spirit' } }), /can't become/);
});

test('数字札の除外: 指定の札だけを除き、不正な指定は保存しない', () => {
  assert.equal(DEFAULT_RULESET.cards.numbers.omit.length, 2);
  const none = make((r) => { r.cards.numbers.omit = []; });
  assert.equal(buildDeck(valid(none)).filter((c) => typeof c.rank === 'number').length, 64);
  // 古い保存データには除外の指定がない
  const old = clone();
  delete old.cards.numbers.omit;
  assert.deepEqual(valid(old).cards.numbers.omit, []);
  for (const omit of ['x', [{ suit: 'gold', rank: 1 }], [{ suit: 'tide', rank: 10 }], [null]]) {
    assert.equal(validateRuleset(make((r) => { r.cards.numbers.omit = omit; })).ruleset, null, JSON.stringify(omit));
  }
  // 除外で数字札がなくなる構成は作れない
  const empty = make((r) => {
    r.cards.numbers.colors = 1;
    for (const n of NUMBERS) r.cards.numbers.copies[n] = 0;
    r.cards.numbers.copies[3] = 1;
    r.cards.numbers.omit = [{ suit: 'tide', rank: 3 }];
  });
  assert.match(validateRuleset(empty).errors[0].message, /number card/);
});

test('数字札は0から9まであり、0も場に合わせて出せて、点数は0点になる', () => {
  assert.deepEqual(NUMBERS, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  const ranks = new Set(buildDeck().filter((c) => typeof c.rank === 'number').map((c) => c.rank));
  assert.deepEqual([...ranks].sort((a, b) => a - b), NUMBERS);

  const { state } = createGame({ playerCount: 2, randInt: seeded(4) });
  state.current = 0;
  state.activeSuit = 'lamp';
  state.activeRank = 0;
  state.hands = [[card(1, 'tide', 0), card(2, 'tide', 9), card(3, 'tide', 5)], [card(4, 'reed', 0), card(5, 'reed', 9)]];
  assert.deepEqual(viewFor(state, 0).legal, [1]);
  playCards(state, 0, [1], {});
  assert.equal(state.activeRank, 0);
  assert.equal(state.activeSuit, 'tide');
  assert.equal(handValue([card(6, 'reed', 0), card(7, 'reed', 9)]), 9);
  // 0 も連続出しできる
  state.current = 1;
  assert.deepEqual(viewFor(state, 1).legal, [4]);
  playCards(state, 1, [4], {});
  assert.equal(state.activeRank, 0);
});

test('数字が1から8だったころの保存データは、0と9を0枚として読む', () => {
  const old = clone();
  delete old.cards.numbers.copies[0];
  delete old.cards.numbers.copies[9];
  for (const n of [1, 2, 3, 4, 5, 6, 7, 8]) old.cards.numbers.copies[n] = 2;
  const ruleset = valid(old);
  assert.equal(ruleset.cards.numbers.copies[0], 0);
  assert.equal(ruleset.cards.numbers.copies[9], 0);
  const ranks = new Set(buildDeck(ruleset).map((c) => c.rank));
  assert.ok(!ranks.has(0) && !ranks.has(9) && ranks.has(8));
});

test('Royale: すべての札を使い、1000点で終わる', () => {
  assert.deepEqual(valid(structuredClone(ROYALE_RULESET)), ROYALE_RULESET);
  assert.equal(ROYALE_RULESET.scoring.target, 1000);
  for (const rank of SPECIAL_RANKS) assert.equal(ROYALE_RULESET.cards[rank].enabled, true, rank);
  assert.equal(buildDeck(ROYALE_RULESET).length, 139);
});

test('Arbitrary: 500点で、対局ごとに特殊札の半分を無作為に選ぶ', () => {
  assert.equal(ARBITRARY_RULESET.scoring.target, 500);
  const half = Math.ceil(SPECIAL_RANKS.length / 2);
  const picks = new Set();
  for (let seed = 1; seed <= 40; seed++) {
    const ruleset = valid(randomCardSelection(ARBITRARY_RULESET, seeded(seed)));
    const on = SPECIAL_RANKS.filter((rank) => ruleset.cards[rank].enabled);
    assert.equal(on.length, half);
    assert.equal(ruleset.scoring.target, 500);
    picks.add(on.join());
  }
  assert.ok(picks.size > 30, '毎回違う組み合わせになる');
  // 元の構成は変更しない
  for (const rank of SPECIAL_RANKS) assert.equal(ARBITRARY_RULESET.cards[rank].enabled, true);
});

test('組み込みの4テーマは、CPU 同士で最後まで対局できる', () => {
  const shorter = (ruleset) => {
    const copy = structuredClone(ruleset);
    copy.scoring.target = Math.min(copy.scoring.target, 200);
    return copy;
  };
  for (const ruleset of [SIMPLE_RULESET, DEFAULT_RULESET, ROYALE_RULESET]) {
    for (const playerCount of [2, 4, 6]) playOut(shorter(ruleset), { playerCount, seed: playerCount });
  }
  for (let seed = 1; seed <= 12; seed++) {
    const ruleset = randomCardSelection(ARBITRARY_RULESET, seeded(seed));
    playOut(shorter(ruleset), { playerCount: 2 + (seed % 5), seed });
  }
});

test('validateRuleset は範囲の境界を正しく判定する', () => {
  const ok = [
    (r) => { r.scoring.target = LIMITS.target.min; },
    (r) => { r.scoring.target = LIMITS.target.max; },
    (r) => { r.scoring.winMultiplier = 0.5; },
    (r) => { r.scoring.penaltyMultiplier = 5; },
    (r) => { r.scoring.chainBonus = 0; },
    (r) => { r.scoring.values.calm = 200; },
    (r) => { r.cards.calm.colors = 1; },
    (r) => { r.cards.crosscurrent.colors = 2; },
    (r) => { r.cards.compass.copies = 0; },
  ];
  for (const change of ok) assert.deepEqual(validateRuleset(make(change)).errors, []);

  const bad = [
    (r) => { r.scoring.target = 9; },
    (r) => { r.scoring.target = 10001; },
    (r) => { r.scoring.target = '200'; },
    (r) => { r.scoring.winMultiplier = 0; }, // 0倍は対局が終わらなくなる
    (r) => { r.scoring.winMultiplier = 1.25; },
    (r) => { r.scoring.penaltyMultiplier = -0.5; },
    (r) => { r.scoring.penaltyMultiplier = NaN; },
    (r) => { r.scoring.chainBonus = 501; },
    (r) => { r.scoring.values.calm = 201; },
    (r) => { r.scoring.values.calm = -1; },
    (r) => { r.cards.calm.colors = 0; },
    (r) => { r.cards.calm.colors = 5; },
    (r) => { r.cards.crosscurrent.colors = 1; },
    (r) => { r.cards.compass.copies = 9; },
    (r) => { r.cards.compass.copies = 1.5; },
    (r) => { r.cards.compass.enabled = 'yes'; },
    (r) => { r.cards.numbers.copies[1] = NaN; },
    (r) => { delete r.cards.compass; },
    (r) => { delete r.scoring; },
  ];
  for (const change of bad) {
    const result = validateRuleset(make(change));
    assert.equal(result.ruleset, null, String(change));
    assert.ok(result.errors.length > 0, String(change));
  }
  for (const raw of [null, undefined, 1, 'x', []]) assert.equal(validateRuleset(raw).ruleset, null);
});

test('山札の枚数と数字札の条件を検証し、余分な項目は取り除く', () => {
  const noNumbers = make((r) => {
    for (const n of NUMBERS) r.cards.numbers.copies[n] = 0;
  });
  assert.match(validateRuleset(noNumbers).errors[0].message, /number card/);

  const tooFew = make((r) => {
    for (const rank of SPECIAL_RANKS) r.cards[rank].enabled = false;
    r.cards.numbers.colors = 1;
    for (const n of NUMBERS) r.cards.numbers.copies[n] = 4; // 40枚で6人分に足りない
  });
  const result = validateRuleset(tooFew);
  assert.equal(result.deckSize, 40);
  assert.equal(result.ruleset, null);

  const tooMany = make((r) => {
    for (const n of NUMBERS) r.cards.numbers.copies[n] = 8;
    for (const rank of COLORED_RANKS) r.cards[rank].copies = 8;
    for (const rank of WILDS) r.cards[rank].copies = 8;
  });
  assert.ok(validateRuleset(tooMany).deckSize > LIMITS.deck.max);
  assert.equal(validateRuleset(tooMany).ruleset, null);

  const extra = make((r) => {
    r.hack = true;
    r.scoring.hack = true;
    r.cards.calm.hack = true;
  });
  assert.deepEqual(valid(extra), DEFAULT_RULESET);
});

test('上がりの加点倍率・減点倍率・連続出しボーナスが得点に反映される', () => {
  const ruleset = make((r) => {
    r.scoring.method = 'points';
    r.scoring.winMultiplier = 1.5;
    r.scoring.penaltyMultiplier = 0.5;
    r.scoring.chainBonus = 7;
    r.scoring.target = 1000;
    r.scoring.values.compass = 25;
  });
  const { state } = createGame({ playerCount: 3, ruleset, randInt: seeded(1) });
  setHands(state, [
    [card(1000, 'tide', 3), card(1001, 'lamp', 3)],
    [card(1002, null, 'compass')], // 25点
    [card(1003, 'tide', 6)], // 6点
  ]);
  state.activeSuit = 'tide';
  state.activeRank = 1;
  playCards(state, 0, [1000, 1001]);
  assert.equal(state.phase, 'roundEnd');
  assert.deepEqual(state.result.values, [0, 25, 6]);
  assert.deepEqual(state.result.penalties, [0, 13, 3]);
  assert.equal(state.result.points, Math.round(31 * 1.5) + 7);
  assert.deepEqual(state.scores, [54, -13, -3]); // 得点はマイナスにもなる
});

test('Simple のルールでは減点はなく、上がった人が残り札の点数を得る', () => {
  const { state } = createGame({ playerCount: 2, ruleset: SIMPLE_RULESET, randInt: seeded(2) });
  setHands(state, [[card(1000, 'tide', 3)], [card(1001, null, 'maelstrom')]]);
  state.activeSuit = 'tide';
  state.activeRank = 1;
  playCards(state, 0, [1000]);
  assert.deepEqual(state.scores, [50, 0]);
  assert.deepEqual(state.result.penalties, [0, 0]);
});

test('札別の点数は船霊の計算でも守られ、終了点数で対局が終わる', () => {
  const values = { ...DEFAULT_RULESET.scoring.values, phantom: 111 };
  assert.equal(handValue([card(1, null, 'spirit'), card(2, null, 'phantom'), card(3, null, 'compass')], values), 111);

  const ruleset = make((r) => { r.scoring.target = 10; });
  const { state } = createGame({ playerCount: 2, ruleset, randInt: seeded(3) });
  assert.equal(state.target, 10);
  setHands(state, [[card(1000, 'tide', 3)], [card(1001, 'tide', 8), card(1002, 'tide', 2)]]);
  state.activeSuit = 'tide';
  state.activeRank = 1;
  playCards(state, 0, [1000]);
  assert.equal(state.phase, 'gameOver');
});

test('減点で終了点数と同じだけマイナスになると対局が終わり、最高得点の人が勝つ', () => {
  const ruleset = make((r) => {
    r.scoring.method = 'points';
    r.scoring.target = 100;
    r.scoring.penaltyMultiplier = 5;
    r.scoring.winMultiplier = 0.5;
  });
  const { state } = createGame({ playerCount: 3, ruleset, randInt: seeded(7) });
  state.scores = [0, 40, -80];
  setHands(state, [
    [card(1000, 'tide', 3)],
    [card(1001, 'tide', 1)], // -5
    [card(1002, 'tide', 4)], // -20 で -100 に届く
  ]);
  state.activeSuit = 'tide';
  state.activeRank = 1;
  const events = playCards(state, 0, [1000]);
  assert.equal(state.phase, 'gameOver');
  assert.deepEqual(state.scores, [3, 35, -100]);
  assert.equal(state.result.winner, 0); // 上がったのは席0
  assert.equal(state.result.gameWinner, 1); // 勝者は最高得点の席1
  assert.equal(events.find((e) => e.type === 'gameOver').seat, 1);
});

test('通常の終了では、上がって終了点数に届いた人が勝者になる', () => {
  const ruleset = make((r) => {
    r.scoring.method = 'points';
    r.scoring.target = 10;
  });
  const { state } = createGame({ playerCount: 2, ruleset, randInt: seeded(8) });
  setHands(state, [[card(1000, 'tide', 3)], [card(1001, 'tide', 8), card(1002, 'tide', 2)]]);
  state.activeSuit = 'tide';
  state.activeRank = 1;
  playCards(state, 0, [1000]);
  assert.equal(state.result.gameWinner, 0);
});

// ---- 得点法 ----

test('組み込みの得点法は Simple が加点で、ほかは累計に足す方式', () => {
  assert.equal(SIMPLE_RULESET.scoring.method, 'points');
  assert.equal(SIMPLE_RULESET.scoring.penaltyMultiplier, 0);
  for (const ruleset of [DEFAULT_RULESET, ROYALE_RULESET, ARBITRARY_RULESET]) {
    assert.equal(ruleset.scoring.method, 'penalty');
    assert.equal(ruleset.scoring.penaltyMultiplier, 1);
    assert.deepEqual(valid(ruleset), ruleset);
  }
  assert.equal(randomCardSelection(ARBITRARY_RULESET, seeded(3)).scoring.method, 'penalty');
});

test('累計方式では上がれなかった人に残り札を足し、上がった人の点は変わらない', () => {
  const ruleset = make((r) => {
    r.scoring.penaltyMultiplier = 1.5;
    r.scoring.winMultiplier = 3;
    r.scoring.chainBonus = 100;
    r.scoring.target = 1000;
  });
  const { state } = createGame({ playerCount: 3, ruleset, randInt: seeded(1) });
  assert.equal(viewFor(state, 0).penaltyScoring, true);
  state.scores = [5, 7, 9];
  setHands(state, [
    [card(1000, 'tide', 3), card(1001, 'lamp', 3)], // 連続出しで上がってもボーナスはない
    [card(1002, null, 'compass')], // 20点の1.5倍
    [card(1003, 'tide', 6)], // 6点の1.5倍
  ]);
  state.activeSuit = 'tide';
  state.activeRank = 1;
  playCards(state, 0, [1000, 1001]);
  assert.equal(state.phase, 'roundEnd');
  assert.deepEqual(state.result.penalties, [0, 30, 9]);
  assert.equal(state.result.points, 0);
  assert.equal(state.result.bonus, 0);
  assert.deepEqual(state.scores, [5, 37, 18]);
});

test('累計方式では誰かが終了点数に届くと終わり、累計が最少の人が勝つ', () => {
  const ruleset = make((r) => { r.scoring.target = 100; });
  const { state } = createGame({ playerCount: 3, ruleset, randInt: seeded(2) });
  state.scores = [60, 95, 40];
  setHands(state, [
    [card(1000, 'tide', 3)],
    [card(1001, 'tide', 5)], // 100 に届く
    [card(1002, 'tide', 1)],
  ]);
  state.activeSuit = 'tide';
  state.activeRank = 1;
  const events = playCards(state, 0, [1000]);
  assert.equal(state.phase, 'gameOver');
  assert.deepEqual(state.scores, [60, 100, 41]);
  assert.equal(state.result.winner, 0); // 上がったのは席0
  assert.equal(state.result.gameWinner, 2); // 勝者は累計が最少の席2
  assert.equal(events.find((e) => e.type === 'gameOver').seat, 2);
});

test('累計方式で累計が同点なら、そのラウンドで上がった人が勝つ', () => {
  const ruleset = make((r) => { r.scoring.target = 100; });
  const { state } = createGame({ playerCount: 3, ruleset, randInt: seeded(2) });
  state.scores = [30, 99, 30];
  setHands(state, [[card(1000, 'tide', 0)], [card(1001, 'tide', 1)], [card(1002, 'tide', 3)]]);
  state.current = 2;
  state.activeSuit = 'tide';
  state.activeRank = 1;
  playCards(state, 2, [1002]);
  assert.equal(state.phase, 'gameOver');
  assert.deepEqual(state.scores, [30, 100, 30]);
  assert.equal(state.result.gameWinner, 2);
});

test('累計方式ではマイナスになっても対局は終わらない', () => {
  const ruleset = make((r) => { r.scoring.target = 100; });
  const { state } = createGame({ playerCount: 2, ruleset, randInt: seeded(2) });
  state.scores = [-150, 0];
  setHands(state, [[card(1000, 'tide', 3)], [card(1001, 'tide', 5)]]);
  state.activeSuit = 'tide';
  state.activeRank = 1;
  playCards(state, 0, [1000]);
  assert.equal(state.phase, 'roundEnd');
});

test('得点法の検証: 無いものは加点として読み、不正な値と対局が終わらない倍率は拒否する', () => {
  const old = make((r) => {
    delete r.scoring.method;
    r.scoring.penaltyMultiplier = 0;
  });
  assert.equal(valid(old).scoring.method, 'points');

  assert.ok(validateRuleset(make((r) => { r.scoring.method = 'other'; })).errors.length > 0);
  assert.ok(validateRuleset(make((r) => { r.scoring.penaltyMultiplier = 0; })).errors.length > 0);
  assert.equal(valid(make((r) => {
    r.scoring.method = 'points';
    r.scoring.penaltyMultiplier = 0;
  })).scoring.penaltyMultiplier, 0);
});

test('CPU は累計方式では累計の少ない人を先頭として扱う', () => {
  const ruleset = make((r) => { r.cards.tempest.enabled = true; });
  const { state } = createGame({ playerCount: 3, ruleset, randInt: seeded(2) });
  setHands(state, [
    [card(1000, null, 'tempest'), card(1003, 'reed', 1)],
    [card(1001, 'reed', 2), card(1004, 'reed', 2)],
    [card(1002, 'reed', 3), card(1005, 'reed', 3)],
  ]);
  state.current = 0;
  state.activeSuit = 'lamp';
  state.activeRank = 9;
  state.scores = [50, 90, 10];
  assert.equal(chooseMove(viewFor(state, 0), 'hard', seeded(1)).target, 2);

  state.ruleset = SIMPLE_RULESET;
  assert.equal(chooseMove(viewFor(state, 0), 'hard', seeded(1)).target, 1);
});

test('山札にない色は人の操作でも CPU でも選べない', () => {
  const ruleset = valid(make((r) => {
    r.cards.numbers.colors = 2;
    for (const rank of COLORED_RANKS) r.cards[rank].colors = 2;
  }));
  assert.deepEqual(deckSuits(ruleset), ['tide', 'lamp']);
  const { state } = createGame({ playerCount: 2, ruleset, randInt: seeded(4) });
  assert.deepEqual(viewFor(state, 0).suits, ['tide', 'lamp']);

  setHands(state, [[card(1000, null, 'compass'), card(1001, 'tide', 1)], [card(1002, 'tide', 2)]]);
  state.activeSuit = 'tide';
  state.activeRank = 2;
  assert.throws(() => playCards(state, 0, [1000], { suit: 'reed' }), { code: 'need_suit' });
  // 手札に色がなくても、CPU は山札にある色から選ぶ
  state.hands[0] = [card(1000, null, 'compass'), card(1001, null, 'tailwind')];
  for (let seed = 0; seed < 50; seed++) {
    for (const level of ['easy', 'normal', 'hard']) {
      const move = chooseMove(viewFor(state, 0), level, seeded(seed));
      assert.ok(['tide', 'lamp'].includes(move.suit), move.suit);
    }
  }
});

test('幻灯は採用していない札や、その札にない色に化けられない', () => {
  const ruleset = valid(make((r) => {
    r.cards.mirage.enabled = false;
    r.cards.compass.copies = 0;
    r.cards.surge.colors = 1;
  }));
  const { state } = createGame({ playerCount: 2, ruleset, randInt: seeded(5) });
  setHands(state, [[card(1000, null, 'phantom'), card(1001, 'tide', 1)], [card(1002, 'tide', 2)]]);
  state.activeSuit = 'tide';
  state.activeRank = 2;
  const options = phantomOptions(state);
  const ranks = options.map((o) => o.rank);
  assert.ok(!ranks.includes('mirage'));
  assert.ok(!ranks.includes('compass'));
  assert.deepEqual(options.find((o) => o.rank === 'surge').suits, ['tide']);
  assert.throws(() => playCards(state, 0, [1000], { as: { rank: 'mirage' } }), { code: 'need_phantom_rank' });
  assert.throws(() => playCards(state, 0, [1000], { as: { rank: 'surge', suit: 'lamp' } }), { code: 'need_suit' });
});

test('配札で数字札がなくなっても、最初の場札は必ず数字札になる', () => {
  const ruleset = valid(make((r) => {
    r.cards.numbers.colors = 1;
    for (const n of NUMBERS) r.cards.numbers.copies[n] = 0;
    r.cards.numbers.copies[5] = 1;
    for (const rank of SPECIAL_RANKS) r.cards[rank].enabled = false;
    r.cards.compass.enabled = true;
    r.cards.compass.copies = 8;
    r.cards.tailwind.enabled = true;
    r.cards.tailwind.copies = 8;
    r.cards.maelstrom.enabled = true;
    r.cards.maelstrom.copies = 8;
    r.cards.bore.enabled = true;
    r.cards.bore.copies = 8;
    r.cards.mooring.enabled = true;
    r.cards.mooring.copies = 8;
    r.cards.breakwater.enabled = true;
    r.cards.breakwater.copies = 8;
  }));
  let swapped = 0;
  for (let seed = 0; seed < 300; seed++) {
    const { state, events } = createGame({ playerCount: 6, ruleset, randInt: seeded(seed) });
    assert.equal(events[0].starter.rank, 5);
    assert.equal(state.activeSuit, 'tide');
    assert.equal(state.hands.flat().filter((c) => c.rank === 5).length, 0);
    assert.equal(state.hands.flat().length + state.deck.length + 1, buildDeck(ruleset).length);
    if (state.hands.some((hand) => hand.length !== 7)) swapped += 1;
  }
  assert.equal(swapped, 0);
});

test('13枚以上の連続出しでも対局が止まらない', () => {
  const ruleset = valid(make((r) => {
    r.cards.numbers.copies[7] = 8;
    r.scoring.target = 10000;
  }));
  const { state } = createGame({ playerCount: 2, ruleset, randInt: seeded(6) });
  const sevens = SUITS.flatMap((suit, s) => Array.from({ length: 8 }, (_, i) => card(1000 + s * 10 + i, suit, 7)));
  setHands(state, [[...sevens, card(1100, 'tide', 1)], [card(1101, 'tide', 2)]]);
  state.activeSuit = 'tide';
  state.activeRank = 1;
  const move = chooseMove(viewFor(state, 0), 'hard', seeded(1));
  assert.equal(move.cardIds.length, 32);
  playCards(state, 0, move.cardIds, move);
  assert.equal(state.hands[0].length, 1);
});

test('極端な構成でも CPU 同士で対局を最後まで終えられる', () => {
  const allOff = (r) => {
    for (const rank of SPECIAL_RANKS) r.cards[rank].enabled = false;
  };
  const cases = {
    数字札だけの1色: (r) => {
      allOff(r);
      r.cards.numbers.colors = 1;
      for (const n of NUMBERS) r.cards.numbers.copies[n] = 8;
    },
    攻撃札だらけ: (r) => {
      for (const rank of ['surge', 'maelstrom', 'bore', 'tempest', 'rebound']) r.cards[rank].copies = 8;
      for (const n of NUMBERS) r.cards.numbers.copies[n] = 1;
    },
    変化札だらけ: (r) => {
      for (const rank of ['phantom', 'mirage', 'spirit', 'strand']) r.cards[rank].copies = 8;
    },
    数字札が1枚だけ: (r) => {
      for (const n of NUMBERS) r.cards.numbers.copies[n] = 0;
      r.cards.numbers.copies[1] = 1;
      r.cards.numbers.colors = 1;
    },
    色がばらばら: (r) => {
      r.cards.numbers.colors = 1;
      r.cards.calm.colors = 2;
      r.cards.turnback.colors = 3;
      r.cards.pilot.colors = 4;
      r.cards.crosscurrent.colors = 2;
    },
    重い減点: (r) => {
      r.scoring.method = 'points';
      r.scoring.penaltyMultiplier = 5;
      r.scoring.winMultiplier = 0.5;
      r.scoring.chainBonus = 0;
      for (const rank of SPECIAL_RANKS) r.scoring.values[rank] = 0;
    },
    上がった人の加点: (r) => {
      r.scoring.method = 'points';
      r.scoring.penaltyMultiplier = 0;
    },
    累計への重い加算: (r) => {
      r.scoring.penaltyMultiplier = 5;
    },
    累計への軽い加算: (r) => {
      r.scoring.penaltyMultiplier = 0.5;
      for (const rank of SPECIAL_RANKS) r.scoring.values[rank] = 0;
    },
    Phantomの化け先なし: (r) => {
      for (const rank of SPECIAL_RANKS) r.cards[rank].enabled = rank === 'phantom' || rank === 'spirit';
    },
  };
  for (const [name, change] of Object.entries(cases)) {
    const ruleset = valid(make((r) => {
      r.scoring.target = 60;
      change(r);
    }));
    for (const playerCount of [2, 3, 6]) {
      for (const seed of [1, 2]) {
        const state = playOut(ruleset, { playerCount, seed });
        assert.equal(state.phase, 'gameOver', `${name} ${playerCount}人`);
        assert.ok(state.scores.some((score) => Math.abs(score) >= 60), name);
      }
    }
    playOut(ruleset, { playerCount: 4, seed: 3, difficulty: 'easy' });
  }
});

// ---- 部屋 ----

function setup() {
  const manager = new RoomManager({
    timing: {
      cpuMinMs: 100000, cpuMaxMs: 100000, disconnectedMs: 100000, turnMs: 100000, roundMs: 100000,
    },
  });
  const client = () => {
    const conn = { session: null, inbox: [], send(msg) { this.inbox.push(msg); } };
    conn.last = (t) => conn.inbox.filter((m) => m.t === t).at(-1);
    return conn;
  };
  const cleanup = () => {
    for (const room of [...manager.rooms.values()]) room.destroy();
    clearInterval(manager.sweeper);
  };
  return { manager, client, cleanup };
}

test('最大構成のテーマでも create メッセージが WebSocket の上限に収まる', () => {
  const ruleset = make((r) => {
    r.scoring.target = 10000;
    r.scoring.winMultiplier = 4.5;
    r.scoring.penaltyMultiplier = 4.5;
    for (const rank of SPECIAL_RANKS) r.scoring.values[rank] = 200;
  });
  const size = Buffer.byteLength(JSON.stringify({
    t: 'create', name: 'x'.repeat(12), cpu: 5, difficulty: 'normal', autoStart: true, ruleset,
  }));
  assert.ok(size < 4096, `${size} bytes`);
});

test('CPU戦はテーマのルールで始まり、部屋の表示とスナップショットに残る', () => {
  const { manager, client, cleanup } = setup();
  try {
    const ruleset = make((r) => {
      r.scoring.target = 777;
      r.scoring.penaltyMultiplier = 1;
      r.cards.spirit.enabled = false;
    });
    const conn = client();
    manager.handle(conn, {
      t: 'create', name: 'Me', cpu: 2, difficulty: 'easy', autoStart: true, ruleset,
    });
    const state = conn.last('state');
    assert.equal(state.room.solo, true);
    assert.equal(state.room.target, 777);
    assert.equal(state.game.target, 777);
    assert.deepEqual(state.room.ruleset, ruleset);

    const { room } = conn.session;
    assert.ok(room.game.deck.concat(room.game.hands.flat()).every((c) => c.rank !== 'spirit'));

    const snapshot = JSON.parse(JSON.stringify(room.toSnapshot()));
    room.destroy();
    const restored = manager.restoreRoom(snapshot);
    assert.equal(restored.target, 777);
    assert.equal(restored.solo, true);
    assert.deepEqual(restored.ruleset, ruleset);
    assert.equal(restored.game.ruleset.scoring.penaltyMultiplier, 1);
  } finally {
    cleanup();
  }
});

test('不正なテーマは部屋を作らずに拒否する', () => {
  const { manager, client, cleanup } = setup();
  try {
    const conn = client();
    manager.handle(conn, {
      t: 'create', name: 'Me', cpu: 1, autoStart: true, ruleset: make((r) => { r.scoring.target = 1; }),
    });
    assert.equal(conn.last('error').code, 'bad_ruleset');
    assert.equal(manager.rooms.size, 0);
    assert.equal(conn.session, null);

    // 友だち対戦の部屋ではテーマのルールを使えない
    const friend = client();
    manager.handle(friend, { t: 'create', name: 'Me', ruleset: clone() });
    assert.equal(friend.last('error').code, 'bad_ruleset');
    assert.equal(manager.rooms.size, 0);
  } finally {
    cleanup();
  }
});

test('友だち対戦の部屋は標準ルールのままで、テーマに切り替えられない', () => {
  const { manager, client, cleanup } = setup();
  try {
    const host = client();
    manager.handle(host, { t: 'create', name: 'Host', target: 400 });
    const { room } = host.session;
    assert.equal(room.solo, false);
    assert.equal(host.last('state').room.target, 400);
    assert.equal(isDefaultRuleset(host.last('state').room.ruleset), true);

    manager.handle(host, { t: 'setRuleset', ruleset: make((r) => { r.scoring.target = 50; }) });
    assert.equal(host.last('error').code, 'bad_phase');
    assert.equal(room.target, 400);

    manager.handle(host, { t: 'setTarget', target: 100 });
    assert.equal(room.target, 100);

    const guest = client();
    manager.handle(guest, { t: 'join', code: room.code, name: 'Guest' });
    assert.equal(guest.last('joined').code, room.code);
  } finally {
    cleanup();
  }
});

test('カスタムルールのCPU戦の部屋には参加できず、待合でテーマを切り替えられる', () => {
  const { manager, client, cleanup } = setup();
  try {
    const host = client();
    manager.handle(host, {
      t: 'create', name: 'Me', cpu: 1, autoStart: true, ruleset: make((r) => { r.scoring.target = 10; }),
    });
    const { room } = host.session;
    room.game.phase = 'gameOver';
    manager.handle(host, { t: 'toLobby' });
    assert.equal(host.last('state').room.status, 'lobby');

    const guest = client();
    manager.handle(guest, { t: 'join', code: room.code, name: 'Guest' });
    assert.equal(guest.last('error').code, 'room_private');

    manager.handle(host, { t: 'setTarget', target: 100 });
    assert.equal(host.last('error').code, 'bad_phase');

    manager.handle(host, { t: 'setRuleset', ruleset: make((r) => { r.scoring.target = 321; }) });
    assert.equal(host.last('state').room.target, 321);

    host.inbox.length = 0;
    manager.handle(host, { t: 'setRuleset', ruleset: { nope: true } });
    assert.equal(host.last('error').code, 'bad_ruleset');
    assert.equal(room.target, 321);

    manager.handle(host, { t: 'start' });
    assert.equal(host.last('state').game.target, 321);
    manager.handle(host, { t: 'setRuleset', ruleset: clone() });
    assert.equal(host.last('error').code, 'bad_phase'); // 対局中は変更できない
  } finally {
    cleanup();
  }
});

test('ルールを持たない古い保存データは標準ルールで戻す', () => {
  const { manager, client, cleanup } = setup();
  try {
    const conn = client();
    manager.handle(conn, {
      t: 'create', name: 'Me', cpu: 1, autoStart: true,
    });
    const { room } = conn.session;
    const snapshot = JSON.parse(JSON.stringify(room.toSnapshot()));
    delete snapshot.solo;
    delete snapshot.ruleset;
    delete snapshot.game.ruleset;
    delete snapshot.game.suits;
    room.destroy();
    const restored = manager.restoreRoom(snapshot);
    assert.equal(isDefaultRuleset(restored.ruleset), true);
    assert.equal(isDefaultRuleset(restored.game.ruleset), true);
    assert.deepEqual(restored.game.suits, SUITS);
    assert.deepEqual(viewFor(restored.game, 0).suits, SUITS);
  } finally {
    cleanup();
  }
});
