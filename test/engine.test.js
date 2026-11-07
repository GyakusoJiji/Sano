import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDeck, cardValue, createGame, drawForTurn, handValue, isPlayable, nextRound, passTurn, playCards,
  phantomOptions, RuleError, viewFor, CHAIN_FINISH_BONUS, DECK_SIZE,
} from '../server/engine.js';
import { chooseMove } from '../server/ai.js';
import { DEFAULT_RULESET } from '../server/ruleset.js';

function seededRandInt(seed) {
  let s = seed >>> 0;
  return (n) => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (((t ^ (t >>> 14)) >>> 0) % n);
  };
}

const card = (id, suit, rank) => ({ id, suit, rank });

// 得点の検証は、上がった人が残り札を得る方式で行う
const COLLECTING = structuredClone(DEFAULT_RULESET);
COLLECTING.scoring.method = 'points';
COLLECTING.scoring.penaltyMultiplier = 0;

// 手札と場を指定した状態を作る
function setup({
  players = 3, hands, suit = 'tide', rank = 5, pending = 0, stackable = true, attacker = null, current = 0, direction = 1,
}) {
  const { state } = createGame({
    playerCount: players, ruleset: COLLECTING, target: 200, randInt: seededRandInt(1),
  });
  state.hands = hands;
  state.activeSuit = suit;
  state.activeRank = rank;
  state.pendingDraw = pending;
  state.pendingStackable = pending > 0 && stackable;
  state.attacker = pending > 0 ? (attacker ?? (current + players - 1) % players) : null;
  state.current = current;
  state.direction = direction;
  state.discard = [card(900, suit, rank)];
  state.deck = Array.from({ length: 30 }, (_, i) => card(1000 + i, 'reed', 1));
  return state;
}

test('山札は108枚で、IDが重複しない', () => {
  const deck = buildDeck();
  assert.equal(deck.length, 108);
  assert.equal(DECK_SIZE, 108);
  assert.equal(new Set(deck.map((c) => c.id)).size, 108);
  const count = (rank) => deck.filter((c) => c.rank === rank).length;
  assert.equal(deck.filter((c) => typeof c.rank === 'number').length, 62);
  assert.equal(count('crosscurrent'), 6);
  // 4色を決まった2組に分ける
  const pairs = new Set(deck.filter((c) => c.rank === 'crosscurrent').map((c) => c.suits.join('/')));
  assert.deepEqual([...pairs].sort(), ['lamp/reed', 'tide/shell']);
  assert.equal(count('pilot'), 4);
  assert.equal(count('phantom'), 2);
  assert.equal(count('spirit'), 2);
});

test('札の点数', () => {
  assert.equal(cardValue(card(0, 'tide', 7)), 7);
  assert.equal(cardValue(card(0, 'tide', 'calm')), 10);
  assert.equal(cardValue(card(0, null, 'compass')), 20);
  assert.equal(cardValue(card(0, null, 'mirage')), 30);
});

test('色か数が合う札だけ出せる', () => {
  const state = setup({ hands: [[], [], []], suit: 'tide', rank: 5 });
  assert.ok(isPlayable(state, card(1, 'tide', 2)));
  assert.ok(isPlayable(state, card(2, 'lamp', 5)));
  assert.ok(isPlayable(state, card(3, null, 'compass')));
  assert.ok(!isPlayable(state, card(4, 'lamp', 2)));
});

test('連灯: 同じ数字を色違いでまとめて出せて、最後の札の色が場に残る', () => {
  const state = setup({
    hands: [[card(1, 'tide', 5), card(2, 'lamp', 5), card(3, 'reed', 1)], [card(4, 'reed', 2)], [card(5, 'reed', 3)]],
  });
  playCards(state, 0, [1, 2]);
  assert.equal(state.activeSuit, 'lamp');
  assert.equal(state.hands[0].length, 1);
  assert.equal(state.current, 1);
});

test('違う札は連灯できず、失敗しても手札は変わらない', () => {
  const state = setup({ hands: [[card(1, 'tide', 5), card(2, 'tide', 6), card(9, 'reed', 1)], [card(3, 'reed', 2)], [card(4, 'reed', 3)]] });
  assert.throws(() => playCards(state, 0, [1, 2]), RuleError);
  assert.equal(state.hands[0].length, 3);
});

test('手番以外は操作できない', () => {
  const state = setup({ hands: [[card(1, 'tide', 5)], [card(2, 'tide', 6)], [card(3, 'reed', 3)]] });
  assert.throws(() => playCards(state, 1, [2]), /not your turn/);
  assert.throws(() => drawForTurn(state, 2), /not your turn/);
});

test('手札にない札や不正な指定は拒否する', () => {
  const state = setup({ hands: [[card(1, 'tide', 5), card(9, 'reed', 1)], [card(2, 'tide', 6)], [card(3, 'reed', 3)]] });
  assert.throws(() => playCards(state, 0, [2]), RuleError);
  assert.throws(() => playCards(state, 0, []), RuleError);
  assert.throws(() => playCards(state, 0, 'x'), RuleError);
  assert.throws(() => playCards(state, 0, [1, 1]), RuleError);
});

test('凪: 枚数分だけ飛ばす', () => {
  const state = setup({
    players: 4,
    hands: [[card(1, 'tide', 'calm'), card(2, 'lamp', 'calm'), card(9, 'reed', 1)], [card(3, 'reed', 1)], [card(4, 'reed', 2)], [card(5, 'reed', 3)]],
  });
  playCards(state, 0, [1, 2]);
  assert.equal(state.current, 3);
});

test('返し潮: 向きが変わり、偶数枚なら戻る', () => {
  const state = setup({
    players: 3,
    hands: [[card(1, 'tide', 'turnback'), card(9, 'reed', 1)], [card(3, 'reed', 1)], [card(4, 'reed', 2)]],
  });
  playCards(state, 0, [1]);
  assert.equal(state.direction, -1);
  assert.equal(state.current, 2);

  const even = setup({
    players: 3,
    hands: [[card(1, 'tide', 'turnback'), card(2, 'lamp', 'turnback'), card(9, 'reed', 1)], [card(3, 'reed', 1)], [card(4, 'reed', 2)]],
  });
  playCards(even, 0, [1, 2]);
  assert.equal(even.direction, 1);
  assert.equal(even.current, 1);
});

test('2人戦の返し潮は相手を飛ばして自分の番になる', () => {
  const state = setup({
    players: 2,
    hands: [[card(1, 'tide', 'turnback'), card(9, 'reed', 1)], [card(3, 'reed', 1)]],
  });
  playCards(state, 0, [1]);
  assert.equal(state.current, 0);
});

test('高波は重ねられ、受けた人がまとめて引く', () => {
  const state = setup({
    hands: [[card(1, 'tide', 'surge'), card(9, 'reed', 1)], [card(2, 'reed', 'surge'), card(8, 'reed', 2)], [card(3, 'reed', 3)]],
  });
  playCards(state, 0, [1]);
  assert.equal(state.pendingDraw, 2);
  playCards(state, 1, [2]);
  assert.equal(state.pendingDraw, 4);
  drawForTurn(state, 2);
  assert.equal(state.hands[2].length, 5);
  assert.equal(state.pendingDraw, 0);
  assert.equal(state.current, 0);
});

test('攻撃中は高波・大渦・蜃気楼・防波堤しか出せない', () => {
  const state = setup({ hands: [[], [], []], suit: 'tide', rank: 'surge', pending: 2 });
  assert.ok(isPlayable(state, card(1, 'reed', 'surge')));
  assert.ok(isPlayable(state, card(2, null, 'maelstrom')));
  assert.ok(isPlayable(state, card(3, null, 'mirage')));
  assert.ok(isPlayable(state, card(4, null, 'breakwater')));
  assert.ok(!isPlayable(state, card(5, 'tide', 3)));
  assert.ok(!isPlayable(state, card(6, null, 'compass')));
});

test('防波堤は攻撃を打ち消し、色を選ぶ', () => {
  const state = setup({
    hands: [[card(1, null, 'breakwater'), card(9, 'reed', 1)], [card(2, 'reed', 2)], [card(3, 'reed', 3)]],
    rank: 'maelstrom',
    pending: 6,
  });
  assert.throws(() => playCards(state, 0, [1]), /color/);
  playCards(state, 0, [1], { suit: 'shell' });
  assert.equal(state.pendingDraw, 0);
  assert.equal(state.activeSuit, 'shell');
  assert.equal(state.current, 1);
});

test('蜃気楼: 数字札を写すと色はそのまま、数字が続く', () => {
  const state = setup({
    hands: [[card(1, null, 'mirage'), card(9, 'reed', 1)], [card(2, 'reed', 2)], [card(3, 'reed', 3)]],
    suit: 'lamp',
    rank: 4,
  });
  playCards(state, 0, [1]);
  assert.equal(state.activeSuit, 'lamp');
  assert.equal(state.activeRank, 4);
});

test('蜃気楼: 大渦を写すと4枚加算して色を選ぶ', () => {
  const state = setup({
    hands: [[card(1, null, 'mirage'), card(9, 'reed', 1)], [card(2, 'reed', 2)], [card(3, 'reed', 3)]],
    rank: 'maelstrom',
    pending: 4,
  });
  assert.throws(() => playCards(state, 0, [1]), /color/);
  playCards(state, 0, [1], { suit: 'reed' });
  assert.equal(state.pendingDraw, 8);
  assert.equal(state.activeSuit, 'reed');
});

test('引いた札が出せるときは、出すかパスを選ぶ', () => {
  const state = setup({ hands: [[card(1, 'lamp', 2)], [card(2, 'reed', 2)], [card(3, 'reed', 3)]] });
  state.deck.push(card(50, 'tide', 3));
  drawForTurn(state, 0);
  assert.equal(state.drawnCardId, 50);
  assert.equal(state.current, 0);
  assert.throws(() => drawForTurn(state, 0), RuleError);
  assert.throws(() => playCards(state, 0, [1]), /After drawing/);
  passTurn(state, 0);
  assert.equal(state.current, 1);
});

test('引いた札が出せないときは自動で次の人へ', () => {
  const state = setup({ hands: [[card(1, 'lamp', 2)], [card(2, 'reed', 2)], [card(3, 'reed', 3)]] });
  state.deck.push(card(50, 'lamp', 3));
  drawForTurn(state, 0);
  assert.equal(state.drawnCardId, null);
  assert.equal(state.current, 1);
});

test('山札が尽きると捨て札を切り直す(一番上は残す)', () => {
  const state = setup({ hands: [[card(1, 'lamp', 2)], [card(2, 'reed', 2)], [card(3, 'reed', 3)]] });
  const top = card(900, 'tide', 5);
  state.deck = [];
  state.discard = [card(70, 'lamp', 4), card(71, 'lamp', 6), top];
  const events = drawForTurn(state, 0);
  assert.ok(events.some((e) => e.type === 'reshuffle'));
  assert.deepEqual(state.discard, [top]);
  assert.equal(state.hands[0].length, 2);
});

test('山札も捨て札も尽きていれば引かずに進む', () => {
  const state = setup({ hands: [[card(1, 'lamp', 2)], [card(2, 'reed', 2)], [card(3, 'reed', 3)]] });
  state.deck = [];
  drawForTurn(state, 0);
  assert.equal(state.hands[0].length, 1);
  assert.equal(state.current, 1);
});

test('上がると他の人の残り札の点数を得る', () => {
  const state = setup({
    hands: [[card(1, 'tide', 2)], [card(2, 'reed', 8), card(4, null, 'compass')], [card(3, 'reed', 'calm')]],
  });
  playCards(state, 0, [1]);
  assert.equal(state.phase, 'roundEnd');
  assert.equal(state.result.points, 38);
  assert.equal(state.scores[0], 38);
});

test('連灯で上がるとボーナス', () => {
  const state = setup({
    hands: [[card(1, 'tide', 5), card(2, 'lamp', 5)], [card(3, 'reed', 4)], [card(4, 'reed', 3)]],
  });
  playCards(state, 0, [1, 2]);
  assert.equal(state.result.bonus, CHAIN_FINISH_BONUS);
  assert.equal(state.scores[0], 7 + CHAIN_FINISH_BONUS);
});

test('攻撃札で上がると、次の人が引いた札も得点に入る', () => {
  const state = setup({
    hands: [[card(1, 'tide', 'surge')], [card(2, 'reed', 2)], [card(3, 'reed', 3)]],
  });
  playCards(state, 0, [1]);
  assert.equal(state.hands[1].length, 3);
  // 引く札はすべて葦の1 (1点×2枚)
  assert.equal(state.result.points, 2 + 2 + 3);
});

test('目標点に届くと対局が終わる', () => {
  const state = setup({ hands: [[card(1, 'tide', 2)], [card(2, 'reed', 8)], [card(3, 'reed', 3)]] });
  state.scores[0] = 195;
  playCards(state, 0, [1]);
  assert.equal(state.phase, 'gameOver');
  assert.equal(state.result.gameOver, true);
  assert.throws(() => nextRound(state), RuleError);
});

test('ビューには場に出た札が古い順に最大5枚入る', () => {
  const state = setup({ hands: [[card(1, 'tide', 2), card(2, 'tide', 3)], [card(3, 'reed', 8)], [card(4, 'reed', 3)]] });
  assert.deepEqual(viewFor(state, 0).recent.map((c) => c.id), [900]);

  state.discard = [10, 11, 12, 13, 14, 15, 16].map((id) => card(id, 'tide', 5));
  const { recent, top } = viewFor(state, 1);
  assert.deepEqual(recent.map((c) => c.id), [12, 13, 14, 15, 16]);
  assert.equal(recent[recent.length - 1].id, top.id);

  playCards(state, 0, [1]);
  assert.deepEqual(viewFor(state, 2).recent.map((c) => c.id), [13, 14, 15, 16, 1]);
});

test('ビューに他人の手札と山札の中身は含まれない', () => {
  const { state } = createGame({ playerCount: 3, randInt: seededRandInt(5) });
  const view = viewFor(state, 0);
  assert.equal(view.hand.length, 7);
  assert.deepEqual(Object.keys(view.players[1]).sort(), ['handCount', 'resting', 'revealedHand', 'score', 'stranded']);
  assert.equal(view.players[1].revealedHand, null);
  assert.equal('deck' in view, false);
  assert.equal('hands' in view, false);
  assert.equal(viewFor(state, (state.current + 1) % 3).legal.length, 0);
});

// ---- 追加した特殊札 ----

const filler = (id) => card(id, 'reed', 1);

test('潮目: 組の2色のどちらかが場なら出せて、組の中から色を選ぶ', () => {
  const pair = { id: 1, suit: null, suits: ['tide', 'lamp'], rank: 'crosscurrent' };
  const state = setup({ hands: [[pair, filler(9)], [filler(2)], [filler(3)]], suit: 'lamp', rank: 4 });
  assert.ok(isPlayable(state, pair));
  assert.throws(() => playCards(state, 0, [1]), /color/);
  assert.throws(() => playCards(state, 0, [1], { suit: 'reed' }), /color/);
  playCards(state, 0, [1], { suit: 'tide' });
  assert.equal(state.activeSuit, 'tide');
  assert.equal(state.current, 1);

  const off = setup({ hands: [[pair], [], []], suit: 'reed', rank: 4 });
  assert.ok(!isPlayable(off, pair));
});

test('潮目: 飛ばす・逆にするを組み合わせられる', () => {
  const pair = { id: 1, suit: null, suits: ['tide', 'lamp'], rank: 'crosscurrent' };
  const hands = () => [[{ ...pair }, filler(9)], [filler(2)], [filler(3)], [filler(4)]];
  const skip = setup({ players: 4, hands: hands() });
  playCards(skip, 0, [1], { suit: 'tide', skip: true });
  assert.equal(skip.current, 2);

  const both = setup({ players: 4, hands: hands() });
  playCards(both, 0, [1], { suit: 'lamp', skip: true, reverse: true });
  assert.equal(both.direction, -1);
  assert.equal(both.current, 2);

  const reverse = setup({ players: 4, hands: hands() });
  playCards(reverse, 0, [1], { suit: 'lamp', reverse: true });
  assert.equal(reverse.current, 3);
});

test('水先: 色違いの札を1枚連れて出すと、その札の色と効果になる', () => {
  const state = setup({
    players: 4,
    hands: [[card(1, 'tide', 'pilot'), card(2, 'shell', 'calm'), filler(9)], [filler(3)], [filler(4)], [filler(5)]],
  });
  playCards(state, 0, [1, 2]);
  assert.equal(state.activeSuit, 'shell');
  assert.equal(state.activeRank, 'calm');
  assert.equal(state.current, 2);
});

test('水先: 付き添いは必須で、防御札は連れて出せない', () => {
  const hands = () => [[card(1, 'tide', 'pilot'), card(2, null, 'mooring'), card(8, 'lamp', 3), card(7, 'lamp', 4)], [filler(3)], [filler(4)]];
  const bad = setup({ hands: hands() });
  assert.throws(() => playCards(bad, 0, [1]), /must bring/);
  assert.throws(() => playCards(bad, 0, [1, 2]), /can't bring/);
  assert.throws(() => playCards(bad, 0, [1, 8, 7]), /one card can come/);
  assert.equal(bad.hands[0].length, 4);
});

test('水先: 付き添いにできる札がなければ出せない。引いた直後も出せない', () => {
  const none = setup({ hands: [[card(1, 'tide', 'pilot'), card(2, null, 'mooring'), card(3, null, 'rebound')], [filler(4)], [filler(5)]] });
  assert.deepEqual(viewFor(none, 0).legal, []);
  const onlyPilots = setup({ hands: [[card(1, 'tide', 'pilot'), card(2, 'tide', 'pilot')], [filler(4)], [filler(5)]] });
  assert.deepEqual(viewFor(onlyPilots, 0).legal, []);

  const drawn = setup({ hands: [[card(1, 'reed', 2), card(3, 'reed', 6)], [filler(4)], [filler(5)]] });
  drawn.deck = [card(9, 'tide', 'pilot')];
  drawForTurn(drawn, 0);
  assert.equal(drawn.current, 1);
  assert.equal(drawn.drawnCardId, null);
  assert.equal(drawn.hands[0].length, 3);
});

test('水先: 色のない特殊札も連れて出せて、その札の選択と効果が働く', () => {
  const pilot = card(1, 'tide', 'pilot');
  const wild = setup({ hands: [[pilot, card(2, null, 'compass'), filler(9)], [filler(3)], [filler(4)]] });
  assert.throws(() => playCards(wild, 0, [1, 2]), /next color/);
  playCards(wild, 0, [1, 2], { suit: 'shell' });
  assert.equal(wild.activeSuit, 'shell');
  assert.equal(wild.activeRank, 'compass');
  assert.equal(wild.hands[0].length, 1);

  const wizard = setup({ hands: [[pilot, card(2, null, 'tempest'), filler(9)], [filler(3)], [filler(4)]] });
  assert.throws(() => playCards(wizard, 0, [1, 2], { suit: 'lamp' }), /opponent/);
  playCards(wizard, 0, [1, 2], { suit: 'lamp', target: 2 });
  assert.equal(wizard.current, 2);
  assert.equal(wizard.pendingDraw, 5);

  // 相手の前に置く札は場に残らず、場の札と色も変わらない
  const trap = setup({ hands: [[pilot, card(2, null, 'strand'), filler(9)], [filler(3)], [filler(4)]] });
  const topBefore = trap.discard.at(-1).id;
  const suitBefore = trap.activeSuit;
  playCards(trap, 0, [1, 2], { target: 2 });
  assert.equal(trap.discard.at(-1).id, topBefore);
  assert.equal(trap.activeSuit, suitBefore);
  assert.deepEqual(trap.traps[2].map((c) => c.id), [2]);
  assert.ok(trap.discard.some((c) => c.id === 1));
  assert.equal(trap.stranded[2], 2);
});

test('水先: 重ねて出せて、効果は付き添いの1回分だけ働く', () => {
  const state = setup({
    players: 4,
    hands: [[card(1, 'tide', 'pilot'), card(2, 'lamp', 'pilot'), card(3, 'shell', 'calm'), filler(9)], [filler(4)], [filler(5)], [filler(6)]],
  });
  playCards(state, 0, [1, 2, 3]);
  assert.equal(state.hands[0].length, 1);
  assert.equal(state.activeSuit, 'shell');
  assert.equal(state.activeRank, 'calm');
  assert.equal(state.current, 2);
  // 付き添いの前には水先しか置けない
  const bad = setup({ hands: [[card(1, 'tide', 'pilot'), card(2, 'lamp', 3), card(3, 'shell', 'calm'), filler(9)], [filler(4)], [filler(5)]] });
  assert.throws(() => playCards(bad, 0, [1, 2, 3]), /one card can come/);
});

test('水先: 船霊は出しきれるときだけ連れて出せて、そのまま上がれる', () => {
  const hands = (...rest) => [[card(1, 'tide', 'pilot'), card(2, null, 'spirit'), ...rest], [card(3, 'reed', 4)], [filler(5)]];
  const blocked = setup({ hands: hands(filler(9)) });
  assert.throws(() => playCards(blocked, 0, [1, 2]), /empties your hand/);
  const out = setup({ hands: hands() });
  playCards(out, 0, [1, 2]);
  assert.equal(out.result.winner, 0);
});

test('水先: 幻灯は水先に化けられ、付き添いの幻灯は別の札に化けられる', () => {
  const lead = setup({ hands: [[card(1, null, 'phantom'), card(2, 'shell', 3), filler(9)], [filler(4)], [filler(5)]] });
  assert.ok(phantomOptions(lead).some((o) => o.rank === 'pilot'));
  assert.throws(() => playCards(lead, 0, [1], { as: { rank: 'pilot', suit: 'tide' } }), /must bring/);
  playCards(lead, 0, [1, 2], { as: { rank: 'pilot', suit: 'tide' } });
  assert.equal(lead.activeSuit, 'shell');
  assert.equal(lead.activeRank, 3);

  const escort = setup({ hands: [[card(1, 'tide', 'pilot'), card(2, null, 'phantom'), filler(9)], [filler(4)], [filler(5)]] });
  const choices = viewFor(escort, 0).escortPhantomOptions.map((o) => o.rank);
  assert.ok(choices.includes('compass') && !choices.includes('mooring') && !choices.includes('pilot'));
  assert.throws(() => playCards(escort, 0, [1, 2]), /which card/);
  assert.throws(() => playCards(escort, 0, [1, 2], { escortAs: { rank: 'mooring' } }), /which card/);
  playCards(escort, 0, [1, 2], { escortAs: { rank: 'surge', suit: 'lamp' } });
  assert.equal(escort.activeSuit, 'lamp');
  assert.equal(escort.pendingDraw, 2);
});

test('追い風: 色を変えて、もう1枚出すかパスを選べる。引くことはできない', () => {
  const state = setup({
    hands: [[card(1, null, 'tailwind'), card(2, 'lamp', 3), card(3, 'reed', 3)], [filler(4)], [filler(5)]],
  });
  playCards(state, 0, [1], { suit: 'lamp' });
  assert.equal(state.current, 0);
  assert.equal(state.bonusPlay, true);
  assert.deepEqual(viewFor(state, 0).legal, [2]);
  assert.equal(viewFor(state, 0).canPass, true);
  assert.equal(viewFor(state, 0).canDraw, false);
  assert.throws(() => drawForTurn(state, 0), /another card/);
  playCards(state, 0, [2]);
  assert.equal(state.current, 1);
  assert.equal(state.bonusPlay, false);

  const passing = setup({
    hands: [[card(1, null, 'tailwind'), card(2, 'lamp', 3)], [filler(4)], [filler(5)]],
  });
  playCards(passing, 0, [1], { suit: 'shell' });
  passTurn(passing, 0);
  assert.equal(passing.current, 1);
});

test('追い風は最後の1枚なら、そのまま上がれる', () => {
  const state = setup({ hands: [[card(1, null, 'tailwind')], [filler(4)], [filler(5)]] });
  playCards(state, 0, [1], { suit: 'lamp' });
  assert.equal(state.phase, 'roundEnd');
});

test('海嘯: 次の人が3枚引いて番を失う。高波は重ねられないが防御札は使える', () => {
  const state = setup({
    hands: [[card(1, null, 'bore'), filler(9)], [card(2, 'tide', 'surge'), card(6, null, 'maelstrom'), card(7, null, 'mirage'), card(4, null, 'mooring')], [filler(5)]],
  });
  playCards(state, 0, [1], { suit: 'tide' });
  assert.equal(state.pendingDraw, 3);
  assert.equal(state.current, 1);
  assert.deepEqual(viewFor(state, 1).legal, [4]);
  drawForTurn(state, 1);
  assert.equal(state.hands[1].length, 7);
  assert.equal(state.current, 2);
});

test('大時化: 狙った相手が5枚引いて休み、番は出した人に戻り追加の1枚を出せる', () => {
  const state = setup({
    players: 4,
    hands: [[card(1, null, 'tempest'), card(2, 'lamp', 3), card(8, 'lamp', 4)], [filler(4)], [filler(5)], [filler(6)]],
  });
  assert.throws(() => playCards(state, 0, [1], { suit: 'lamp' }), /opponent/);
  assert.throws(() => playCards(state, 0, [1], { suit: 'lamp', target: 0 }), /opponent/);
  playCards(state, 0, [1], { suit: 'lamp', target: 2 });
  assert.equal(state.current, 2);
  assert.equal(state.pendingDraw, 5);

  drawForTurn(state, 2);
  assert.equal(state.hands[2].length, 6);
  assert.equal(state.resting[2], 1);
  assert.equal(state.current, 0);
  assert.equal(state.bonusPlay, true);

  playCards(state, 0, [2]);
  assert.equal(state.current, 1);
  drawForTurn(state, 1);
  if (state.current === 1) passTurn(state, 1);
  // 2番の席は休みなので3番へ飛ぶ
  assert.equal(state.current, 3);
  assert.equal(state.resting[2], 0);
});

test('大時化: 向きの変更と飛ばす指定は、追加の1枚の後に反映される', () => {
  const state = setup({
    players: 4,
    hands: [[card(1, null, 'tempest'), card(2, 'lamp', 3)], [filler(4)], [filler(5)], [filler(6)]],
  });
  playCards(state, 0, [1], { suit: 'lamp', target: 1, reverse: true, skip: true });
  assert.equal(state.direction, -1);
  drawForTurn(state, 1);
  assert.equal(state.current, 0);
  passTurn(state, 0);
  // 逆回りで3番を飛ばして2番へ
  assert.equal(state.current, 2);
});

test('大時化を防御すると、狙われた人は引かず休みにもならない', () => {
  const state = setup({
    players: 3,
    hands: [[card(1, null, 'tempest'), filler(9)], [card(2, null, 'mooring'), filler(8)], [filler(5)]],
  });
  playCards(state, 0, [1], { suit: 'shell', target: 1 });
  playCards(state, 1, [2]);
  assert.equal(state.pendingDraw, 0);
  assert.equal(state.resting[1], 0);
  assert.equal(state.hands[1].length, 1);
  assert.equal(state.current, 0);
  assert.equal(state.bonusPlay, true);
  assert.equal(state.activeSuit, 'shell');
});

test('大時化を跳ね返すと、出した人が5枚引いて休み、そのあと追加の1枚を出せる', () => {
  const state = setup({
    players: 3,
    hands: [[card(1, null, 'tempest'), filler(9)], [card(2, null, 'rebound'), filler(8)], [filler(5)]],
  });
  playCards(state, 0, [1], { suit: 'shell', target: 1 });
  playCards(state, 1, [2]);
  assert.equal(state.current, 0);
  assert.equal(state.pendingDraw, 5);
  drawForTurn(state, 0);
  assert.equal(state.hands[0].length, 6);
  assert.equal(state.resting[0], 1);
  assert.equal(state.bonusPlay, true);
});

test('大時化を最後の1枚で出すと、相手が引いてから点数を数える', () => {
  const state = setup({ hands: [[card(1, null, 'tempest')], [filler(4)], [filler(5)]] });
  playCards(state, 0, [1], { suit: 'lamp', target: 2 });
  assert.equal(state.phase, 'roundEnd');
  assert.equal(state.hands[2].length, 6);
});

test('座礁: 相手は2回続けて「1枚引いて休み」になり、札は捨て札へ戻る', () => {
  const state = setup({
    hands: [[card(1, null, 'strand'), card(2, 'tide', 3), card(3, 'tide', 4)], [card(5, 'tide', 6), card(6, 'tide', 7)], [card(7, 'tide', 2), card(8, 'tide', 1)]],
  });
  const top = state.discard[0];
  playCards(state, 0, [1], { target: 1 });
  // 場の札と色は変わらない
  assert.equal(state.discard[state.discard.length - 1], top);
  assert.equal(state.activeRank, 5);
  assert.equal(state.traps[1].length, 1);
  // 1番は即座に1枚引いて飛ばされる
  assert.equal(state.stranded[1], 1);
  assert.equal(state.hands[1].length, 3);
  assert.equal(state.current, 2);

  playCards(state, 2, [7]);
  assert.equal(state.current, 0);
  playCards(state, 0, [2]);
  assert.equal(state.stranded[1], 0);
  assert.equal(state.hands[1].length, 4);
  assert.equal(state.traps[1].length, 0);
  assert.equal(state.discard[0].rank, 'strand');
  assert.equal(state.current, 2);
});

test('座礁中の人が攻撃を受けたら、先に攻撃へ応じる', () => {
  const state = setup({
    hands: [[card(1, 'tide', 'surge'), filler(9)], [filler(4)], [filler(5)]],
  });
  state.stranded[1] = 1;
  state.traps[1] = [card(50, null, 'strand')];
  playCards(state, 0, [1]);
  assert.equal(state.current, 1);
  assert.equal(state.pendingDraw, 2);
  assert.equal(state.stranded[1], 1);
});

test('舫い: 攻撃を受けたときだけ出せて、色は変わらない', () => {
  const mooring = card(1, null, 'mooring');
  const calm = setup({ hands: [[mooring, filler(9)], [filler(2)], [filler(3)]] });
  assert.ok(!isPlayable(calm, mooring));
  assert.throws(() => playCards(calm, 0, [1]), /can't be played/);

  const state = setup({
    hands: [[{ ...mooring }, filler(9)], [filler(2)], [filler(3)]], suit: 'lamp', rank: 'surge', pending: 6,
  });
  playCards(state, 0, [1]);
  assert.equal(state.pendingDraw, 0);
  assert.equal(state.activeSuit, 'lamp');
  assert.equal(state.current, 1);
});

test('跳ね波: 攻撃を最後に仕掛けた人へ返し、その人が引くと次の席へ進む', () => {
  const state = setup({
    players: 4,
    hands: [[card(1, 'tide', 'surge'), filler(9)], [card(2, null, 'rebound'), filler(8)], [filler(3)], [filler(4)]],
  });
  playCards(state, 0, [1]);
  assert.equal(state.current, 1);
  assert.throws(() => playCards(state, 1, [8]), /can't be played/);
  playCards(state, 1, [2]);
  assert.equal(state.current, 0);
  assert.equal(state.pendingDraw, 2);
  // 跳ね返された攻撃には高波を重ねられない
  assert.equal(state.pendingStackable, false);
  drawForTurn(state, 0);
  assert.equal(state.hands[0].length, 3);
  assert.equal(state.current, 1);
});

test('跳ね波は跳ね返し合える', () => {
  const state = setup({
    hands: [[card(1, null, 'rebound'), filler(9)], [card(2, null, 'rebound'), filler(8)], [filler(3)]],
    rank: 'surge',
    pending: 4,
    current: 1,
    attacker: 0,
  });
  playCards(state, 1, [2]);
  assert.equal(state.current, 0);
  playCards(state, 0, [1]);
  assert.equal(state.current, 1);
  assert.equal(state.pendingDraw, 4);
});

test('跳ね波は攻撃がないときは出せない', () => {
  const state = setup({ hands: [[card(1, null, 'rebound'), filler(9)], [filler(2)], [filler(3)]] });
  assert.deepEqual(viewFor(state, 0).legal, []);
});

test('幻灯: 化ける札を選べて、その効果が発動する。数字札には化けられない', () => {
  const state = setup({
    players: 4,
    hands: [[card(1, null, 'phantom'), filler(9)], [filler(2)], [filler(3)], [filler(4)]],
    suit: 'lamp',
    rank: 2,
  });
  assert.throws(() => playCards(state, 0, [1]), /which card/);
  assert.throws(() => playCards(state, 0, [1], { as: { rank: 5 } }), /which card/);
  // 最後の1枚でなければ Spirit としては出せない
  assert.throws(() => playCards(state, 0, [1], { as: { rank: 'spirit' } }), /can't become/);
  assert.throws(() => playCards(state, 0, [1], { as: { rank: 'calm' } }), /color/);
  // 場が灯なので、潮の凪には化けられない
  assert.throws(() => playCards(state, 0, [1], { as: { rank: 'calm', suit: 'tide' } }), /can't become/);
  assert.equal(state.hands[0].length, 2);
  playCards(state, 0, [1], { as: { rank: 'calm', suit: 'lamp' } });
  assert.equal(state.current, 2);
  assert.equal(state.activeRank, 'calm');
  assert.equal(state.discard[state.discard.length - 1].rank, 'phantom');
});

test('幻灯: 攻撃を受けているときは防御札などに化けられる', () => {
  const state = setup({
    hands: [[card(1, null, 'phantom'), filler(9)], [filler(2)], [filler(3)]], rank: 'surge', pending: 2,
  });
  const ranks = phantomOptions(state).map((o) => o.rank);
  // Standard で採用している札にだけ化けられる
  assert.deepEqual(ranks.sort(), ['mooring', 'rebound', 'surge']);
  playCards(state, 0, [1], { as: { rank: 'rebound' } });
  assert.equal(state.current, 2);
  assert.equal(state.pendingDraw, 2);
});

test('幻灯は残すと50点になる', () => {
  assert.equal(cardValue(card(1, null, 'phantom')), 50);
});

test('船霊: 最後の1枚のときだけ出せて、攻撃中でもその場で上がれる', () => {
  const spirit = card(1, null, 'spirit');
  const early = setup({ hands: [[spirit, filler(9)], [filler(2)], [filler(3)]] });
  assert.ok(!isPlayable(early, spirit));
  assert.deepEqual(viewFor(early, 0).legal, []);

  const state = setup({
    hands: [[{ ...spirit }], [card(2, 'reed', 8)], [card(3, 'reed', 3)]], rank: 'maelstrom', pending: 8,
  });
  assert.ok(isPlayable(state, state.hands[0][0]));
  playCards(state, 0, [1]);
  assert.equal(state.phase, 'roundEnd');
  assert.equal(state.result.winner, 0);
  assert.equal(state.hands[0].length, 0);
  assert.equal(state.result.points, 11);
});

test('船霊を持っていると、数字札と幻灯以外の失点が消える', () => {
  const spirit = card(1, null, 'spirit');
  assert.equal(handValue([spirit, card(2, null, 'maelstrom'), card(3, 'tide', 'calm'), card(4, 'tide', 6)]), 6);
  assert.equal(handValue([spirit, card(5, null, 'phantom')]), 50);
  assert.equal(handValue([card(2, null, 'maelstrom'), card(4, 'tide', 6)]), 36);

  const state = setup({
    hands: [[card(1, 'tide', 2)], [{ ...spirit }, card(2, null, 'tempest'), card(3, 'tide', 4)], [card(5, null, 'tempest')]],
  });
  playCards(state, 0, [1]);
  assert.deepEqual(state.result.values, [0, 4, 40]);
  assert.deepEqual(state.result.blessed, [false, true, false]);
});

test('追加の札に壊れた指定を渡しても拒否され、手札は変わらない', () => {
  const broken = [
    undefined, null, 1, 'x', {}, { as: 'calm' }, { as: { rank: { x: 1 } } }, { as: { rank: 7 } },
    { as: { rank: 'phantom' } }, { as: { rank: 'spirit' } }, { as: { rank: 'calm', suit: 42 } },
  ];
  for (const options of broken) {
    const state = setup({ hands: [[card(1, null, 'phantom'), filler(9)], [filler(2)], [filler(3)]] });
    assert.throws(() => playCards(state, 0, [1], options ?? {}), RuleError);
    assert.equal(state.hands[0].length, 2);
  }
  const badTargets = ['x', -1, 99, 0, 1.5, null, [1]];
  for (const target of badTargets) {
    for (const rank of ['tempest', 'strand']) {
      const state = setup({ hands: [[card(1, null, rank), filler(9)], [filler(2)], [filler(3)]] });
      assert.throws(() => playCards(state, 0, [1], { suit: 'lamp', target }), /opponent/);
      assert.equal(state.hands[0].length, 2);
      assert.equal(state.pendingDraw, 0);
    }
  }
  // 真偽値でない飛ばす・逆にする指定は無視する
  const pair = { id: 1, suit: null, suits: ['tide', 'lamp'], rank: 'crosscurrent' };
  const state = setup({ hands: [[pair, filler(9)], [filler(2)], [filler(3)]] });
  playCards(state, 0, [1], { suit: 'tide', skip: 'yes', reverse: 1 });
  assert.equal(state.direction, 1);
  assert.equal(state.current, 1);
});

test('蜃気楼: 大時化を写すと同じように相手を選んで攻撃できる', () => {
  const state = setup({
    players: 4,
    hands: [[card(1, null, 'mirage'), filler(9)], [filler(2)], [filler(3)], [filler(4)]],
    rank: 'tempest',
  });
  assert.throws(() => playCards(state, 0, [1], { suit: 'lamp' }), /opponent/);
  playCards(state, 0, [1], { suit: 'lamp', target: 3 });
  assert.equal(state.current, 3);
  assert.equal(state.pendingDraw, 5);
});

test('海嘯や大時化を受けている間は、蜃気楼では応じられない', () => {
  const state = setup({
    hands: [[card(1, null, 'mirage'), filler(9)], [filler(2)], [filler(3)]], rank: 'bore', pending: 3, stackable: false,
  });
  assert.deepEqual(viewFor(state, 0).legal, []);
});

// CPU同士で実際に打ち切り、札の枚数が常に保たれることを確認する
function playOut(levels, seed, target = 200) {
  const randInt = seededRandInt(seed);
  const { state } = createGame({ playerCount: levels.length, target, randInt });
  let guard = 0;
  while (state.phase !== 'gameOver') {
    assert.ok(++guard < 500_000, '対局が終わらない');
    if (state.phase === 'roundEnd') {
      nextRound(state);
      continue;
    }
    const seat = state.current;
    const move = chooseMove(viewFor(state, seat), levels[seat], randInt);
    if (move.type === 'play') playCards(state, seat, move.cardIds, move);
    else if (move.type === 'draw') drawForTurn(state, seat);
    else passTurn(state, seat);

    const all = [...state.deck, ...state.discard, ...state.hands.flat(), ...state.traps.flat()];
    assert.equal(all.length, DECK_SIZE);
    assert.equal(new Set(all.map((c) => c.id)).size, DECK_SIZE);
    assert.ok(state.resting.every((n) => n >= 0) && state.stranded.every((n) => n >= 0));
  }
  return state;
}

test('CPU同士の対局が2〜6人で必ず正常に終わる', () => {
  for (let players = 2; players <= 6; players++) {
    for (let seed = 0; seed < 25; seed++) {
      const levels = Array.from({ length: players }, (_, i) => ['easy', 'normal', 'hard'][i % 3]);
      const state = playOut(levels, seed * 31 + players);
      assert.ok(Math.max(...state.scores) >= 200);
    }
  }
});

test('強さの差が結果に表れる(強い > 普通)', () => {
  const games = 600;
  let wins = 0;
  for (let seed = 0; seed < games; seed++) {
    const hardSeat = seed % 2;
    const levels = hardSeat === 0 ? ['hard', 'normal'] : ['normal', 'hard'];
    if (playOut(levels, seed + 9000, 100).result.winner === hardSeat) wins += 1;
  }
  assert.ok(wins > games * 0.55, `強いの勝率 ${wins}/${games}`);
});

test('強さの差が結果に表れる(普通と強い > 弱い)', () => {
  const games = 400;
  let hardWins = 0;
  let normalWins = 0;
  for (let seed = 0; seed < games; seed++) {
    // 席順の偏りをなくすため先後を入れ替える
    const hardSeat = seed % 2;
    const levels = hardSeat === 0 ? ['hard', 'easy'] : ['easy', 'hard'];
    const state = playOut(levels, seed + 1000, 100);
    if (state.result.winner === hardSeat) hardWins += 1;
    const normalLevels = hardSeat === 0 ? ['normal', 'easy'] : ['easy', 'normal'];
    const normalState = playOut(normalLevels, seed + 5000, 100);
    if (normalState.result.winner === hardSeat) normalWins += 1;
  }
  assert.ok(hardWins > games * 0.6, `強いの勝率 ${hardWins}/${games}`);
  assert.ok(normalWins > games * 0.55, `普通の勝率 ${normalWins}/${games}`);
});
