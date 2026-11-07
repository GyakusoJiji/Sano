// 追加の10種類の札が、既定でオフのまま、選んだときだけ提案どおりに働くことを確かめる。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createGame, drawForTurn, isPlayable, KEG_TURNS, MAX_STAKES, nextRound, passTurn, phantomOptions, playCards, TAX_POINTS, viewFor,
} from '../server/engine.js';
import { chooseMove } from '../server/ai.js';
import { RoomManager } from '../server/room.js';
import {
  buildDeck, DEFAULT_RULESET, EXTRA_RANKS, isDefaultRuleset, NUMBERS, SIMPLE_RULESET, validateRuleset,
} from '../server/ruleset.js';

const seeded = (seed) => {
  let x = seed;
  return (n) => {
    x = (x * 1664525 + 1013904223) % 4294967296;
    return Math.floor((x / 4294967296) * n);
  };
};
const card = (id, suit, rank) => ({ id, suit, rank });
const num = (id, rank = 1, suit = 'reed') => card(id, suit, rank);
const wild = (id, rank) => card(id, null, rank);

const allExtras = () => {
  const ruleset = structuredClone(DEFAULT_RULESET);
  ruleset.scoring.method = 'points';
  ruleset.scoring.penaltyMultiplier = 0;
  for (const rank of EXTRA_RANKS) ruleset.cards[rank].enabled = true;
  return ruleset;
};

function game(playerCount, hands, deck = []) {
  const { state } = createGame({ playerCount, ruleset: allExtras(), randInt: seeded(7) });
  state.hands = hands;
  state.current = 0;
  state.direction = 1;
  state.activeSuit = 'tide';
  state.activeRank = 9;
  state.deck = deck;
  state.discard = [num(9000, 8, 'tide')];
  return state;
}

// ---- 既定の状態 ----

test('追加の札は既定でオフで、標準の山札と友だち対戦に影響しない', () => {
  assert.equal(EXTRA_RANKS.length, 10);
  for (const rank of EXTRA_RANKS) {
    assert.equal(DEFAULT_RULESET.cards[rank].enabled, false, rank);
    assert.equal(SIMPLE_RULESET.cards[rank].enabled, false, rank);
    assert.ok(DEFAULT_RULESET.cards[rank].copies > 0, rank);
  }
  const ranks = new Set(buildDeck().map((c) => c.rank));
  assert.equal(buildDeck().length, 108);
  for (const rank of EXTRA_RANKS) assert.ok(!ranks.has(rank), rank);
  const { state } = createGame({ playerCount: 2, randInt: seeded(1) });
  assert.ok(phantomOptions(state).every((o) => !EXTRA_RANKS.includes(o.rank)));
});

test('オンにした札だけが山札に入り、提案した枚数になる', () => {
  const ruleset = structuredClone(DEFAULT_RULESET);
  ruleset.cards.harpoon.enabled = true;
  const deck = buildDeck(ruleset);
  assert.equal(deck.length, 111);
  assert.equal(deck.filter((c) => c.rank === 'harpoon').length, 3);
  assert.deepEqual(deck.slice(0, 108), buildDeck());
  assert.equal(buildDeck(allExtras()).length, 108 + 2 + 2 + 2 + 3 + 2 + 2 + 3 + 3 + 2 + 2);
});

test('追加の札がない保存データは、オフとして読み込める', () => {
  const old = structuredClone(DEFAULT_RULESET);
  for (const rank of EXTRA_RANKS) {
    delete old.cards[rank];
    delete old.scoring.values[rank];
  }
  const { ruleset, errors } = validateRuleset(old);
  assert.deepEqual(errors, []);
  assert.equal(isDefaultRuleset(ruleset), true);
});

test('追加の札の設定が壊れていれば検証で止める', () => {
  const bad = allExtras();
  bad.cards.keg.copies = 99;
  const { ruleset, errors } = validateRuleset(bad);
  assert.equal(ruleset, null);
  assert.equal(errors[0].rank, 'keg');
});

test('追加の札を最後の1枚で出すと上がりになり、効果は発動しない', () => {
  const state = game(2, [[wild(1, 'hightide')], [num(2, 5)]]);
  playCards(state, 0, [1], { suit: 'lamp' });
  assert.equal(state.phase, 'roundEnd');
  assert.equal(state.result.stakes, 1);
  assert.equal(state.result.points, 5);

  const swap = game(2, [[wild(1, 'undertow')], [num(2, 5), num(3, 6)]]);
  playCards(swap, 0, [1], { suit: 'lamp', target: 1 });
  assert.equal(swap.result.winner, 0);
  assert.equal(swap.result.hands[0].length, 0);
  assert.equal(swap.result.hands[1].length, 2);
});

// ---- Stakes x2 ----

test('Stakes x2: 加点と減点が倍になり、重ねると上限まで増え、次のラウンドで戻る', () => {
  const ruleset = allExtras();
  ruleset.scoring.penaltyMultiplier = 1;
  const { state } = createGame({ playerCount: 2, ruleset, randInt: seeded(3) });
  state.current = 0;
  state.hands = [
    [wild(1, 'hightide'), wild(2, 'hightide'), wild(3, 'hightide'), wild(4, 'hightide'), num(5, 2, 'tide')],
    [num(6, 7)],
  ];
  state.activeSuit = 'tide';
  for (const [i, id] of [1, 2, 3, 4].entries()) {
    state.current = 0;
    state.bonusPlay = false;
    playCards(state, 0, [id], { suit: 'tide' });
    assert.equal(state.stakes, Math.min(2 ** (i + 1), MAX_STAKES));
    state.current = 0;
  }
  assert.equal(viewFor(state, 1).stakes, MAX_STAKES);
  playCards(state, 0, [5], {});
  assert.equal(state.result.points, 56);
  assert.deepEqual(state.result.penalties, [0, 56]);
  assert.deepEqual(state.scores, [56, -56]);
  nextRound(state);
  assert.equal(state.stakes, 1);
});

// ---- Hand Swap ----

test('Hand Swap: 指名した相手と手札をすべて交換する', () => {
  const state = game(3, [[wild(1, 'undertow'), num(2), num(3), num(4)], [num(5)], [num(6)]]);
  const events = playCards(state, 0, [1], { suit: 'lamp', target: 1 });
  assert.deepEqual(state.hands[0].map((c) => c.id), [5]);
  assert.deepEqual(state.hands[1].map((c) => c.id), [2, 3, 4]);
  assert.equal(state.activeSuit, 'lamp');
  assert.equal(state.current, 1);
  assert.ok(events.some((e) => e.type === 'swap' && e.target === 1));
  // 誰と交換したかは公開するが、札の中身は出来事に含めない
  assert.ok(!JSON.stringify(events.filter((e) => e.type === 'swap')).includes('rank'));
});

test('Hand Swap: 相手を選ばなければ出せず、札も失わない', () => {
  const state = game(2, [[wild(1, 'undertow'), num(2)], [num(3)]]);
  assert.throws(() => playCards(state, 0, [1], { suit: 'lamp' }), /Choose an opponent/);
  assert.throws(() => playCards(state, 0, [1], { suit: 'lamp', target: 0 }), /Choose an opponent/);
  assert.equal(state.hands[0].length, 2);
});

// ---- Dump Color ----

test('Dump Color: 選んだ色の札をすべて捨て、その色が次の場の色になる', () => {
  const state = game(2, [
    [wild(1, 'jettison'), num(2, 1, 'lamp'), num(3, 4, 'lamp'), num(4, 5, 'reed'), wild(5, 'compass')],
    [num(6)],
  ]);
  playCards(state, 0, [1], { suit: 'lamp' });
  assert.deepEqual(state.hands[0].map((c) => c.id), [4, 5]);
  assert.equal(state.activeSuit, 'lamp');
  assert.equal(state.discard.at(-1).id, 1); // 場の一番上は出した札のまま
  assert.ok(state.discard.some((c) => c.id === 3));
});

test('Dump Color: 手札がなくなればそのまま上がる', () => {
  const state = game(2, [[wild(1, 'jettison'), num(2, 1, 'lamp')], [num(6, 3)]]);
  playCards(state, 0, [1], { suit: 'lamp' });
  assert.equal(state.phase, 'roundEnd');
  assert.equal(state.result.winner, 0);
  assert.equal(state.result.points, 3);
});

// ---- Hit Leader ----

test('Hit Leader: 手札が最も少ない人が3枚引き、そのあと出した人の次へ進む', () => {
  const deck = Array.from({ length: 12 }, (_, i) => num(100 + i));
  const state = game(4, [
    [wild(1, 'harpoon'), num(2)],
    [num(3), num(4), num(5)],
    [num(6)],
    [num(7), num(8)],
  ], deck);
  playCards(state, 0, [1], { suit: 'lamp' });
  assert.equal(state.current, 2);
  assert.equal(state.pendingDraw, 3);
  drawForTurn(state, 2);
  assert.equal(state.hands[2].length, 4);
  assert.equal(state.current, 1);
  assert.equal(state.pendingDraw, 0);
});

test('Hit Leader: 同数なら全員が順に受け、防いだ人は引かない', () => {
  const deck = Array.from({ length: 12 }, (_, i) => num(100 + i));
  const state = game(4, [
    [wild(1, 'harpoon'), num(2)],
    [num(3), wild(4, 'mooring')],
    [num(5), num(6)],
    [num(7), num(8), num(9)],
  ], deck);
  const events = playCards(state, 0, [1], { suit: 'lamp' });
  assert.deepEqual(events.find((e) => e.type === 'harpoon').seats, [1, 2]);
  assert.equal(state.current, 1);
  playCards(state, 1, [4], {});
  assert.equal(state.hands[1].length, 1);
  assert.equal(state.current, 2);
  assert.equal(state.pendingDraw, 3);
  drawForTurn(state, 2);
  assert.equal(state.hands[2].length, 5);
  assert.equal(state.current, 1); // 出した人(席0)の次
  assert.equal(state.harpoonOrigin, null);
});

test('Hit Leader: Backwash で返されたら出した人が引き、次の相手へ進む', () => {
  const deck = Array.from({ length: 12 }, (_, i) => num(100 + i));
  const state = game(3, [
    [wild(1, 'harpoon'), num(2)],
    [num(3), wild(4, 'rebound')],
    [num(5), num(6)],
  ], deck);
  playCards(state, 0, [1], { suit: 'lamp' });
  playCards(state, 1, [4], {});
  assert.equal(state.current, 0);
  assert.equal(state.pendingDraw, 3);
  drawForTurn(state, 0);
  assert.equal(state.hands[0].length, 4);
  assert.equal(state.current, 2);
  drawForTurn(state, 2);
  assert.equal(state.hands[2].length, 5);
  assert.equal(state.current, 1);
});

// ---- Num Only ----

test('Num Only: 自分の番が戻るまで他の人は数字札だけ出せる', () => {
  const state = game(3, [
    [wild(1, 'blockade'), wild(2, 'compass'), num(3, 1, 'lamp')],
    [num(4, 2, 'lamp'), wild(5, 'compass'), wild(6, 'phantom')],
    [card(7, 'lamp', 'calm'), num(8, 3, 'lamp')],
  ], [num(100), num(101)]);
  playCards(state, 0, [1], { suit: 'lamp' });
  assert.deepEqual(viewFor(state, 1).legal, [4]);
  assert.deepEqual(viewFor(state, 1).phantomOptions, []);
  playCards(state, 1, [4], {});
  assert.deepEqual(viewFor(state, 2).legal, [8]);
  playCards(state, 2, [8], {});
  assert.equal(state.current, 0);
  assert.equal(state.blockadeSeat, null);
  assert.ok(viewFor(state, 0).legal.includes(2));
});

test('Num Only: 中でも攻撃を受けたときの応答はできる', () => {
  const state = game(3, [
    [wild(1, 'blockade'), num(2)],
    [wild(3, 'mooring'), num(4)],
    [num(5)],
  ]);
  playCards(state, 0, [1], { suit: 'lamp' });
  state.pendingDraw = 5;
  assert.ok(isPlayable(state, state.hands[1][0]));
});

// ---- Time Bomb ----

test('Time Bomb: 3つ番が終わると、番が回ってきた人が5枚の攻撃を受ける', () => {
  const deck = Array.from({ length: 20 }, (_, i) => num(100 + i));
  const state = game(4, [
    [wild(1, 'keg'), num(2, 1, 'lamp')],
    [num(3, 1, 'lamp'), num(4)],
    [num(5, 1, 'lamp'), num(6)],
    [num(7, 1, 'lamp'), num(8)],
  ], deck);
  const events = playCards(state, 0, [1], { suit: 'lamp' });
  assert.deepEqual(state.keg, { turns: KEG_TURNS - 1, draw: 5, owner: 0 });
  assert.ok(events.some((e) => e.type === 'keg'));
  assert.deepEqual(viewFor(state, 1).keg, { turns: 2, draw: 5 });
  playCards(state, 1, [3], {});
  assert.equal(state.keg.turns, 1);
  const boom = playCards(state, 2, [5], {});
  assert.equal(state.keg, null);
  assert.equal(state.current, 3);
  assert.equal(state.pendingDraw, 5);
  assert.ok(boom.some((e) => e.type === 'explode' && e.seat === 3));
  drawForTurn(state, 3);
  assert.equal(state.hands[3].length, 7);
  assert.equal(state.current, 0);
});

test('Time Bomb: 重ねるとカウンターはそのままで引く枚数が3枚増え、防御もできる', () => {
  const state = game(4, [
    [wild(1, 'keg'), num(2)],
    [wild(3, 'keg'), num(4)],
    [num(5, 1, 'lamp'), num(6)],
    [wild(7, 'mooring'), num(8)],
  ]);
  playCards(state, 0, [1], { suit: 'lamp' });
  playCards(state, 1, [3], { suit: 'lamp' });
  assert.equal(state.keg.turns, 1);
  assert.equal(state.keg.draw, 8);
  playCards(state, 2, [5], {});
  assert.equal(state.pendingDraw, 8);
  playCards(state, 3, [7], {});
  assert.equal(state.pendingDraw, 0);
  assert.equal(state.hands[3].length, 1);
});

test('Time Bomb: 自分に当たったときの Backwash は次の人へ送る', () => {
  const state = game(2, [
    [wild(1, 'keg'), num(2, 1, 'lamp'), wild(3, 'rebound')],
    [num(4, 1, 'lamp'), num(5)],
  ], Array.from({ length: 10 }, (_, i) => num(100 + i)));
  playCards(state, 0, [1], { suit: 'lamp' }); // 2
  playCards(state, 1, [4], {}); // 1
  playCards(state, 0, [2], {}); // 0: 席1に当たる
  assert.equal(state.current, 1);
  assert.equal(state.pendingDraw, 5);
  assert.equal(state.attacker, 0);

  const own = game(3, [
    [wild(1, 'keg'), wild(9, 'rebound'), num(2)],
    [wild(3, 'calm'), num(4, 1, 'lamp')],
    [num(5, 1, 'lamp'), num(6)],
  ], Array.from({ length: 10 }, (_, i) => num(100 + i)));
  playCards(own, 0, [1], { suit: 'lamp' });
  playCards(own, 1, [4], {});
  playCards(own, 2, [5], {});
  assert.equal(own.current, 0);
  assert.equal(own.attacker, null);
  playCards(own, 0, [9], {});
  assert.equal(own.current, 1);
  assert.equal(own.pendingDraw, 5);
});

// ---- Give 2 ----

test('Give 2: 好きな2枚を相手に渡す。場の色は変わらず、手札の中身は出来事に載らない', () => {
  const state = game(3, [
    [wild(1, 'offload'), num(2), num(3), num(4)],
    [num(5)],
    [num(6)],
  ]);
  const events = playCards(state, 0, [1], { target: 2, give: [2, 4] });
  assert.deepEqual(state.hands[0].map((c) => c.id), [3]);
  assert.deepEqual(state.hands[2].map((c) => c.id), [6, 2, 4]);
  assert.equal(state.activeSuit, 'tide');
  const give = events.find((e) => e.type === 'give');
  assert.deepEqual(give, {
    type: 'give', seat: 0, target: 2, count: 2,
  });
});

test('Give 2: 渡す札の指定が不正なら何も変わらない', () => {
  const hands = () => [[wild(1, 'offload'), num(2), num(3), num(4)], [num(5)]];
  for (const give of [undefined, [], [2], [2, 2], [1, 2], [2, 99], [2, 3, 4]]) {
    const state = game(2, hands());
    assert.throws(() => playCards(state, 0, [1], { target: 1, give }), /give|given/, JSON.stringify(give));
    assert.equal(state.hands[0].length, 4);
  }
});

test('Give 2: 持っている分だけ渡し、手札がなくなれば上がる', () => {
  const state = game(2, [[wild(1, 'offload'), num(2, 6)], [num(3, 1)]]);
  playCards(state, 0, [1], { target: 1, give: [2] });
  assert.equal(state.phase, 'roundEnd');
  assert.equal(state.result.winner, 0);
  assert.equal(state.result.points, 7);
});

// ---- Gamble ----

test('Gamble: 当たれば他の全員が2枚引く', () => {
  const deck = [num(100), num(101), num(102), num(103), num(104, 5, 'lamp')];
  const state = game(3, [[wild(1, 'reckoning'), num(2)], [num(3)], [num(4)]], deck);
  const events = playCards(state, 0, [1], { suit: 'lamp' });
  const flip = events.find((e) => e.type === 'reckoning');
  assert.equal(flip.hit, true);
  assert.equal(flip.card.id, 104);
  assert.equal(state.hands[0].length, 1);
  assert.equal(state.hands[1].length, 3);
  assert.equal(state.hands[2].length, 3);
  assert.equal(state.discard.at(-1).id, 1);
  assert.ok(state.discard.some((c) => c.id === 104));
  assert.equal(state.activeSuit, 'lamp');
});

test('Gamble: 外れたらめくった札を含めて自分が2枚引く', () => {
  const deck = [num(100), num(101, 5, 'tide')];
  const state = game(3, [[wild(1, 'reckoning'), num(2)], [num(3)], [num(4)]], deck);
  const events = playCards(state, 0, [1], { suit: 'lamp' });
  assert.equal(events.find((e) => e.type === 'reckoning').hit, false);
  assert.deepEqual(state.hands[0].map((c) => c.id), [2, 101, 100]);
  assert.equal(state.hands[1].length, 1);
  assert.equal(state.deck.length, 0);
});

test('Gamble: 2色の札は片方の色が合えば当たり、色のない札は外れ。めくる札がなくても止まらない', () => {
  const pair = { id: 100, suit: null, suits: ['lamp', 'reed'], rank: 'crosscurrent' };
  const hit = game(2, [[wild(1, 'reckoning'), num(2)], [num(3)]], [num(50), num(51), pair]);
  assert.equal(playCards(hit, 0, [1], { suit: 'reed' }).find((e) => e.type === 'reckoning').hit, true);

  const miss = game(2, [[wild(1, 'reckoning'), num(2)], [num(3)]], [num(50), wild(100, 'compass')]);
  assert.equal(playCards(miss, 0, [1], { suit: 'reed' }).find((e) => e.type === 'reckoning').hit, false);

  const empty = game(2, [[wild(1, 'reckoning'), num(2)], [num(3)]]);
  empty.discard = [];
  const events = playCards(empty, 0, [1], { suit: 'reed' });
  assert.equal(events.find((e) => e.type === 'reckoning').card, null);
  assert.equal(empty.hands[0].length, 1);
  assert.equal(empty.current, 1);
});

// ---- Reveal ----

test('Reveal: 相手の次の番が終わるまで全員に手札を見せ、引いた札も公開する', () => {
  const state = game(3, [
    [wild(1, 'spyglass'), num(2, 1, 'lamp')],
    [num(3, 1, 'lamp'), num(4)],
    [num(5, 1, 'lamp'), num(6)],
  ], [num(100, 7, 'shell')]);
  assert.equal(viewFor(state, 2).players[1].revealedHand, null);
  playCards(state, 0, [1], { suit: 'tide', target: 1 });
  // 席0も席2も、席1の手札だけが見える
  for (const seat of [0, 2]) {
    assert.deepEqual(viewFor(state, seat).players[1].revealedHand.map((c) => c.id), [3, 4]);
    assert.equal(viewFor(state, seat).players[seat === 0 ? 2 : 0].revealedHand, null);
  }
  drawForTurn(state, 1);
  assert.equal(state.current, 2); // 引いた札は出せないので番が終わり、公開も終わる
  assert.equal(viewFor(state, 2).players[1].revealedHand, null);
});

test('Reveal: 休みで番が過ぎても公開は終わる。手札が見えるのは公開中の席だけ', () => {
  const state = game(3, [
    [wild(1, 'spyglass'), num(2)],
    [num(3)],
    [num(4)],
  ]);
  state.resting[1] = 1;
  playCards(state, 0, [1], { suit: 'lamp', target: 1 });
  assert.equal(state.current, 2);
  assert.equal(state.revealed[1], false);
});

// ---- Score Tax ----

test('Score Tax: 最高得点の人から20点奪う。同点の最高点なら席順で近い人から', () => {
  const state = game(4, [[wild(1, 'harbortax'), num(2)], [num(3)], [num(4)], [num(5)]]);
  state.scores = [10, 30, 50, 50];
  const events = playCards(state, 0, [1], { suit: 'lamp' });
  assert.deepEqual(state.scores, [10 + TAX_POINTS, 30, 50 - TAX_POINTS, 50]);
  assert.equal(events.find((e) => e.type === 'tax').from, 2);
});

test('Score Tax: 自分が最高得点か同点なら何も起きない', () => {
  for (const scores of [[50, 30], [30, 30], [0, 0]]) {
    const state = game(2, [[wild(1, 'harbortax'), num(2)], [num(3)]]);
    state.scores = [...scores];
    const events = playCards(state, 0, [1], { suit: 'lamp' });
    assert.deepEqual(state.scores, scores);
    assert.equal(events.find((e) => e.type === 'tax').from, null);
  }
});

test('Score Tax: 奪って終了点数に届いたら、そのラウンドの終わりに最高得点の人が勝つ', () => {
  const state = game(3, [[wild(1, 'harbortax'), num(2)], [num(3, 1, 'lamp'), num(9)], [num(4, 1, 'lamp')]]);
  state.target = 200;
  state.scores = [190, 195, 0];
  playCards(state, 0, [1], { suit: 'lamp' });
  assert.equal(state.scores[0], 210);
  assert.equal(state.phase, 'playing');
  playCards(state, 1, [3], {});
  playCards(state, 2, [4], {});
  assert.equal(state.phase, 'gameOver');
  assert.equal(state.result.gameWinner, 0);
});

test('Score Tax: 累計方式では、累計が最少の人に自分の累計から20点渡す', () => {
  const state = game(4, [[wild(1, 'harbortax'), num(2)], [num(3)], [num(4)], [num(5)]]);
  state.ruleset = structuredClone(DEFAULT_RULESET);
  state.scores = [50, 30, 10, 10];
  const events = playCards(state, 0, [1], { suit: 'lamp' });
  assert.deepEqual(state.scores, [50 - TAX_POINTS, 30, 10 + TAX_POINTS, 10]);
  assert.equal(events.find((e) => e.type === 'tax').from, 2);
});

test('Score Tax: 累計方式で自分の累計が最少か同点なら何も起きない', () => {
  for (const scores of [[10, 30], [30, 30], [0, 0]]) {
    const state = game(2, [[wild(1, 'harbortax'), num(2)], [num(3)]]);
    state.ruleset = structuredClone(DEFAULT_RULESET);
    state.scores = [...scores];
    const events = playCards(state, 0, [1], { suit: 'lamp' });
    assert.deepEqual(state.scores, scores);
    assert.equal(events.find((e) => e.type === 'tax').from, null);
  }
});

test('Stakes x2: 累計方式でも足す点が倍になる', () => {
  const state = game(2, [[num(1, 2, 'tide')], [num(2, 7)]]);
  state.ruleset = structuredClone(DEFAULT_RULESET);
  state.stakes = 4;
  playCards(state, 0, [1], {});
  assert.deepEqual(state.scores, [0, 28]);
  assert.equal(state.result.points, 0);
});

// ---- 他の札との組み合わせ ----

test('Phantom は採用した追加の札に化けられ、Mirage は場の効果を写せる', () => {
  const ghost = game(2, [[wild(1, 'phantom'), num(2)], [num(3, 5)]]);
  assert.ok(phantomOptions(ghost).some((o) => o.rank === 'hightide'));
  playCards(ghost, 0, [1], { as: { rank: 'hightide' }, suit: 'lamp' });
  assert.equal(ghost.stakes, 2);

  const copy = game(2, [[wild(1, 'mirage'), num(2), num(3), num(5)], [num(4)]]);
  copy.activeRank = 'offload';
  assert.throws(() => playCards(copy, 0, [1], { target: 1 }), /give/);
  playCards(copy, 0, [1], { target: 1, give: [2, 3] });
  assert.equal(copy.hands[1].length, 3);
  assert.equal(copy.hands[0].length, 1);
});

test('追加の札は連続出しに混ぜられない', () => {
  const state = game(2, [[wild(1, 'hightide'), wild(2, 'hightide'), num(3)], [num(4)]]);
  assert.throws(() => playCards(state, 0, [1, 2], { suit: 'lamp' }), /chained/);
});

// ---- CPU ----

test('CPU は追加の札を、選択が必要なものも含めて正しい形で出せる', () => {
  const cases = {
    undertow: { target: 'number' },
    offload: { target: 'number', give: 2 },
    spyglass: { target: 'number' },
    jettison: { suit: true },
    harpoon: { suit: true },
    blockade: { suit: true },
    keg: { suit: true },
    reckoning: { suit: true },
    harbortax: { suit: true },
    hightide: { suit: true },
  };
  for (const [rank, expect] of Object.entries(cases)) {
    for (const level of ['easy', 'normal', 'hard']) {
      const state = game(3, [
        [wild(1, rank), num(2, 7, 'lamp'), num(3, 8, 'lamp'), wild(4, 'spirit')],
        [num(5), num(6), num(7)],
        [num(8)],
      ], Array.from({ length: 30 }, (_, i) => num(100 + i)));
      const view = viewFor(state, 0);
      view.legal = [1]; // この札だけを出せる状況で確かめる
      const move = chooseMove(view, level, seeded(9));
      assert.deepEqual(move.cardIds, [1], `${rank} ${level}`);
      if (expect.suit) assert.ok(state.suits.includes(move.suit), rank);
      if (expect.target) assert.equal(typeof move.target, expect.target, rank);
      if (expect.give) assert.equal(move.give.length, expect.give, rank);
      playCards(state, 0, move.cardIds, move);
    }
  }
});

test('CPU は札を渡すとき大きい数字から手放し、手札の少ない相手と交換する', () => {
  const state = game(3, [
    [wild(1, 'offload'), num(2, 8), num(3, 2), wild(4, 'spirit'), num(5, 6)],
    [num(6)],
    [num(7), num(8)],
  ]);
  const view = viewFor(state, 0);
  view.legal = [1];
  assert.deepEqual(chooseMove(view, 'hard', seeded(1)).give, [2, 5]);

  const swap = game(3, [
    [wild(1, 'undertow'), num(2), num(3), num(4), num(5)],
    [num(6), num(7), num(8)],
    [num(9)],
  ]);
  const swapView = viewFor(swap, 0);
  swapView.legal = [1];
  assert.equal(chooseMove(swapView, 'hard', seeded(1)).target, 2);
});

test('強い CPU は、公開された次の人の手札に少ない色を選ぶ', () => {
  const state = game(2, [
    [wild(1, 'compass'), num(2, 1, 'lamp'), num(3, 1, 'reed')],
    [num(4, 2, 'lamp'), num(5, 3, 'lamp')],
  ]);
  state.revealed[1] = true;
  const view = viewFor(state, 0);
  view.legal = [1];
  assert.equal(chooseMove(view, 'hard', seeded(1)).suit, 'reed');
});

test('追加の札をすべて入れても、CPU 同士で対局を最後まで終えられる', () => {
  const heavy = allExtras();
  for (const rank of EXTRA_RANKS) heavy.cards[rank].copies = 8;
  const fewNumbers = allExtras();
  for (const rank of EXTRA_RANKS) fewNumbers.cards[rank].copies = 8;
  for (const n of NUMBERS) fewNumbers.cards.numbers.copies[n] = 1;
  const seen = new Set();
  for (const ruleset of [allExtras(), heavy, fewNumbers]) {
    ruleset.scoring.target = 100;
    ruleset.scoring.penaltyMultiplier = 0.5;
    const { ruleset: checked, errors } = validateRuleset(ruleset);
    assert.deepEqual(errors, []);
    for (const playerCount of [2, 3, 4, 6]) {
      for (const seed of [1, 2, 3]) {
        for (const level of ['easy', 'normal', 'hard']) {
          const randInt = seeded(seed * 31 + playerCount);
          const { state } = createGame({ playerCount, ruleset: checked, randInt });
          let steps = 0;
          while (state.phase !== 'gameOver') {
            steps += 1;
            assert.ok(steps < 200_000, '対局が終わらない');
            if (state.phase === 'roundEnd') {
              nextRound(state);
              continue;
            }
            assert.ok(state.suits.includes(state.activeSuit));
            const seat = state.current;
            const move = chooseMove(viewFor(state, seat), level, randInt);
            let events;
            if (move.type === 'draw') events = drawForTurn(state, seat);
            else if (move.type === 'pass') events = passTurn(state, seat);
            else events = playCards(state, seat, move.cardIds, move);
            for (const event of events) seen.add(event.type);
          }
          // 札が増えたり減ったりしない
          const hands = state.hands.flat().length + state.deck.length + state.discard.length + state.traps.flat().length;
          assert.equal(hands, buildDeck(checked).length);
        }
      }
    }
  }
  for (const type of ['stakes', 'swap', 'jettison', 'harpoon', 'blockade', 'keg', 'explode', 'give', 'reckoning', 'reveal', 'tax']) {
    assert.ok(seen.has(type), `一度も起きなかった: ${type}`);
  }
});

// ---- 部屋 ----

test('追加の札を入れたテーマはCPU戦で使え、保存と復元で状態が残る。古い保存データも戻せる', () => {
  const manager = new RoomManager({
    timing: {
      cpuMinMs: 100000, cpuMaxMs: 100000, disconnectedMs: 100000, turnMs: 100000, roundMs: 100000,
    },
  });
  const conn = { session: null, inbox: [], send(msg) { this.inbox.push(msg); } };
  try {
    manager.handle(conn, {
      t: 'create', name: 'A', cpu: 1, autoStart: true, ruleset: allExtras(),
    });
    const { room } = conn.session;
    assert.equal(conn.inbox.filter((m) => m.t === 'error').length, 0);
    assert.equal(isDefaultRuleset(room.ruleset), false);
    room.game.stakes = 4;
    room.game.keg = { turns: 2, draw: 5, owner: 1 };

    const snapshot = JSON.parse(JSON.stringify(room.toSnapshot()));
    room.destroy();
    const restored = manager.restoreRoom(snapshot);
    assert.equal(restored.game.stakes, 4);
    assert.deepEqual(restored.game.keg, { turns: 2, draw: 5, owner: 1 });
    restored.destroy();

    // 追加前の保存データは効果なしの状態で戻る
    for (const key of ['stakes', 'keg', 'blockadeSeat', 'revealed', 'harpoonQueue', 'harpoonOrigin']) delete snapshot.game[key];
    for (const rank of EXTRA_RANKS) {
      delete snapshot.ruleset.cards[rank];
      delete snapshot.ruleset.scoring.values[rank];
    }
    const old = manager.restoreRoom(snapshot);
    assert.equal(old.game.stakes, 1);
    assert.equal(old.game.blockadeSeat, null);
    assert.equal(old.game.harpoonOrigin, null);
    assert.equal(viewFor(old.game, 0).players.length, 2);
    old.destroy();
  } finally {
    for (const room of [...manager.rooms.values()]) room.destroy();
    clearInterval(manager.sweeper);
  }
});

test('友だち対戦の部屋では追加の札を入れたルールを使えない', () => {
  const manager = new RoomManager();
  const conn = { session: null, inbox: [], send(msg) { this.inbox.push(msg); } };
  try {
    manager.handle(conn, { t: 'create', name: 'A', ruleset: allExtras() });
    assert.equal(conn.inbox.at(-1).code, 'bad_ruleset');
    assert.equal(conn.session, null);
  } finally {
    clearInterval(manager.sweeper);
  }
});
