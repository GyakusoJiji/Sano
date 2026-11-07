// 見た目とカード名の別バージョンに、抜けや画面に収まらない名前がないことを確かめる。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  DEFAULT_LOOK, DEFAULT_NAMES, LOOKS, NAME_SETS, RANK_FUNCTIONS, RANK_GROUPS,
} from '../public/themes.js';

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const SUITS = ['tide', 'lamp', 'reed', 'shell'];
const RANKS = [
  'calm', 'turnback', 'surge', 'pilot', 'crosscurrent', 'compass', 'tailwind', 'maelstrom', 'bore',
  'tempest', 'strand', 'mooring', 'breakwater', 'rebound', 'mirage', 'phantom', 'spirit',
  'hightide', 'undertow', 'jettison', 'harpoon', 'blockade',
  'keg', 'offload', 'reckoning', 'spyglass', 'harbortax',
];
const TERMS = ['attack', 'stranded', 'freed'];
const sorted = (list) => [...list].sort();

test('どの名称セットも全ての色・札・言い回しを過不足なく持つ', () => {
  assert.ok(NAME_SETS[DEFAULT_NAMES]);
  for (const [id, set] of Object.entries(NAME_SETS)) {
    assert.ok(set.label, id);
    assert.deepEqual(sorted(Object.keys(set.suits)), sorted(SUITS), id);
    assert.deepEqual(sorted(Object.keys(set.ranks)), sorted(RANKS), id);
    assert.deepEqual(sorted(Object.keys(set.terms)), sorted(TERMS), id);
  }
});

test('同じセットの中で名前が重ならず、札の幅に収まる長さである', () => {
  for (const [id, set] of Object.entries(NAME_SETS)) {
    const names = [...Object.values(set.suits), ...Object.values(set.ranks)];
    assert.equal(new Set(names).size, names.length, id);
    for (const name of names) assert.ok(name.length <= 10, `${id}: ${name}`);
  }
});

test('編集画面の機能名は全ての特殊札にあり、重ならない', () => {
  assert.deepEqual(sorted(Object.keys(RANK_FUNCTIONS)), sorted(RANKS));
  const labels = Object.values(RANK_FUNCTIONS);
  assert.equal(new Set(labels).size, labels.length);
  for (const [rank, label] of [['calm', 'Skip'], ['maelstrom', 'Draw 4'], ['surge', 'Draw 2']]) {
    assert.equal(RANK_FUNCTIONS[rank], label);
  }
});

test('編集画面の並び順は、すべての特殊札を働きごとに1回ずつ含む', () => {
  assert.deepEqual(sorted(RANK_GROUPS.flatMap((group) => group.ranks)), sorted(RANKS));
  // 追加の札を別枠にせず、近い働きの札と同じ区分に入れる
  const attacks = RANK_GROUPS.find((group) => group.ranks.includes('maelstrom')).ranks;
  assert.ok(attacks.includes('harpoon') && attacks.includes('keg'));
});

test('札の説明と画面が参照する名前は、どのセットにも存在する', () => {
  const app = read('public/app.js');
  const html = read('public/index.html');
  const used = [
    ...[...app.matchAll(/(?<!\$)\{([a-z]+)\}/g)].map((m) => m[1]),
    ...[...html.matchAll(/data-rank="([a-z]+)"/g)].map((m) => m[1]),
  ];
  assert.ok(used.length > 0);
  for (const rank of used) assert.ok(RANKS.includes(rank), rank);
});

test('画面の文言に既定のカード名が直接書かれていない', () => {
  const names = Object.values(NAME_SETS[DEFAULT_NAMES].ranks);
  const pattern = new RegExp(`\\b(${names.join('|')})\\b`);
  const stripComments = (code) => code
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/(^|\s)\/\/.*$/gm, '$1');
  for (const line of stripComments(read('server/engine.js')).split('\n')) {
    if (line.includes('RuleError(')) assert.doesNotMatch(line, pattern);
  }
  // HTML では data-rank の中身(読み込み前の初期値)だけが許される
  const html = stripComments(read('public/index.html'))
    .replace(/<span data-rank="[a-z]+">[^<]*<\/span>/g, '')
    .replace(/<svg[\s\S]*?<\/svg>/g, '');
  const body = html.slice(html.indexOf('<body>'));
  assert.doesNotMatch(body, pattern);
  // app.js の文字列はテンプレートの {rank} か rankName() を通す
  assert.doesNotMatch(stripComments(read('public/app.js')), pattern);
  // 編集画面とルールの検証メッセージも、札名を直接書かない
  assert.doesNotMatch(stripComments(read('public/theme-editor.js')), pattern);
  assert.doesNotMatch(stripComments(read('server/ruleset.js')), pattern);
});

test('既定以外の見た目はすべて CSS に定義がある', () => {
  const css = read('public/style.css');
  assert.ok(LOOKS[DEFAULT_LOOK]);
  for (const [id, look] of Object.entries(LOOKS)) {
    assert.match(look.themeColor, /^#[0-9a-f]{6}$/);
    if (id !== DEFAULT_LOOK) assert.ok(css.includes(`html[data-look="${id}"]`), id);
  }
});
