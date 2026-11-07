// テーマの保存と検証を確かめる。
// public/ のファイルは配信時や公開用ビルドと同じ平坦な配置で動くので、ビルド結果を読み込んで試す。
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync, readFileSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from '../scripts/build-fvtools.mjs';
import { DEFAULT_RULESET } from '../server/ruleset.js';

let store;
let out;

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => { data.set(key, value); },
    removeItem: (key) => { data.delete(key); },
  };
}

const newTheme = (overrides = {}) => ({
  name: 'Mine',
  ruleset: structuredClone(DEFAULT_RULESET),
  design: structuredClone(store.DEFAULT_DESIGN),
  ...overrides,
});
const design = (change) => {
  const value = structuredClone(store.DEFAULT_DESIGN);
  change(value);
  return value;
};

before(async () => {
  out = mkdtempSync(join(tmpdir(), 'sano-store-'));
  const { outDir, version } = build(join(out, 'site'));
  writeFileSync(join(outDir, version, 'package.json'), '{"type":"module"}');
  store = await import(pathToFileURL(join(outDir, version, 'theme-store.js')).href);
});

after(() => {
  rmSync(out, { recursive: true, force: true });
});

test('組み込みテーマがあり、未保存なら Standard が選ばれる', () => {
  const themes = store.createThemeStore(memoryStorage());
  assert.deepEqual(themes.list().map((t) => t.name), ['Simple', 'Standard', 'Royale', 'Arbitrary']);
  assert.equal(themes.active().id, 'standard');
  assert.deepEqual(themes.active().ruleset, DEFAULT_RULESET);
});

test('テーマを保存すると、開き直しても残っている', () => {
  const storage = memoryStorage();
  const themes = store.createThemeStore(storage);
  const ruleset = structuredClone(DEFAULT_RULESET);
  ruleset.scoring.target = 321;
  const { theme, errors, persisted } = themes.save(newTheme({
    name: '  潮  の 色 ',
    ruleset,
    design: design((d) => {
      d.look = 'dusk';
      d.names = 'plain';
      d.colors.tide = '#ABCDEF';
      d.nameOverrides.ranks.calm = ' 凪 ';
    }),
  }));
  assert.deepEqual(errors, []);
  assert.equal(persisted, true);
  assert.equal(theme.name, '潮 の 色');
  themes.setActive(theme.id);

  const reopened = store.createThemeStore(storage);
  assert.equal(reopened.active().id, theme.id);
  assert.equal(reopened.active().ruleset.scoring.target, 321);
  assert.equal(reopened.active().design.look, 'dusk');
  assert.equal(reopened.active().design.colors.tide, '#abcdef');
  assert.equal(reopened.active().design.nameOverrides.ranks.calm, '凪');
});

test('上書き・削除ができ、組み込みテーマは変更できない', () => {
  const storage = memoryStorage();
  const themes = store.createThemeStore(storage);
  const { theme } = themes.save(newTheme());
  themes.setActive(theme.id);

  const updated = themes.save({ ...theme, name: 'Renamed' });
  assert.equal(updated.theme.id, theme.id);
  assert.equal(themes.list().length, 5);
  assert.equal(themes.get(theme.id).name, 'Renamed');

  assert.equal(themes.save(newTheme({ id: 'standard' })).theme, null);
  assert.equal(themes.save(newTheme({ id: 'missing' })).theme, null);
  assert.equal(themes.remove('standard'), false);
  assert.ok(themes.get('standard'));

  assert.equal(themes.remove(theme.id), true);
  assert.equal(themes.active().id, 'standard');
  assert.equal(store.createThemeStore(storage).list().length, 4);
});

test('名前の重複や不正な内容は保存しない', () => {
  const themes = store.createThemeStore(memoryStorage());
  themes.save(newTheme());
  assert.match(themes.save(newTheme()).errors[0].message, /already exists/);
  assert.match(themes.save(newTheme({ name: 'Standard' })).errors[0].message, /already exists/);
  assert.equal(themes.save(newTheme({ name: '   ' })).theme, null);
  assert.equal(themes.save(newTheme({ name: 'x'.repeat(25) })).theme, null);
  const badRules = structuredClone(DEFAULT_RULESET);
  badRules.scoring.target = 1;
  assert.equal(themes.save(newTheme({ name: 'A', ruleset: badRules })).theme, null);
  assert.equal(themes.save(newTheme({ name: 'B', design: design((d) => { d.look = 'nope'; }) })).theme, null);
  assert.equal(themes.list().length, 5);
});

test('保存できるテーマの数に上限がある', () => {
  const themes = store.createThemeStore(memoryStorage());
  for (let i = 0; i < store.MAX_THEMES; i++) assert.ok(themes.save(newTheme({ name: `T${i}` })).theme);
  assert.match(themes.save(newTheme({ name: 'Over' })).errors[0].message, /up to/);
});

test('壊れたテーマだけを捨てて、残りを読み込む', () => {
  const good = { id: 'good', ...newTheme({ name: 'Good' }) };
  const cases = [
    'not json',
    '{"a":1}',
    'null',
  ];
  for (const text of cases) {
    const themes = store.createThemeStore(memoryStorage({ 'sano.themes.v1': text }));
    assert.equal(themes.list().length, 4, text);
  }
  const mixed = JSON.stringify([
    null,
    { id: 'no-rules', name: 'X' },
    { id: 'BAD ID', ...newTheme({ name: 'Bad id' }) },
    { id: 'standard', ...newTheme({ name: 'Fake' }) },
    { id: 'clash', ...newTheme({ name: 'Standard' }) },
    { id: 'bad-design', ...newTheme({ name: 'Design', design: { look: 'x' } }) },
    good,
    { id: 'good', ...newTheme({ name: 'Same id' }) },
  ]);
  const themes = store.createThemeStore(memoryStorage({
    'sano.themes.v1': mixed,
    'sano.activeTheme': 'no-rules',
  }));
  assert.deepEqual(themes.list().map((t) => t.name), ['Simple', 'Standard', 'Royale', 'Arbitrary', 'Good']);
  assert.equal(themes.active().id, 'standard');
});

test('保存先が使えなくても、開いている間はテーマを使える', () => {
  const failing = {
    getItem() { throw new Error('blocked'); },
    setItem() { throw new Error('blocked'); },
    removeItem() { throw new Error('blocked'); },
  };
  for (const storage of [failing, null]) {
    const themes = store.createThemeStore(storage);
    const { theme, persisted } = themes.save(newTheme());
    assert.equal(persisted, false);
    assert.equal(themes.setActive(theme.id).id, theme.id);
  }
});

test('札名の検証: 長さ・重複・制御文字', () => {
  const check = (change) => store.validateDesign(design(change));
  assert.deepEqual(check((d) => { d.nameOverrides.ranks.calm = '一二三四五六七八九十'; }).errors, []);
  assert.equal(check((d) => { d.nameOverrides.ranks.calm = '一二三四五六七八九十一'; }).design, null);
  // 既定の名前との重複も、自由入力どうしの重複も認めない
  assert.equal(check((d) => { d.nameOverrides.ranks.calm = 'Turnback'; }).design, null);
  assert.equal(check((d) => {
    d.nameOverrides.ranks.calm = 'Same';
    d.nameOverrides.suits.tide = 'Same';
  }).design, null);
  // 空欄は名称セットの名前を使い、制御文字は取り除く
  const blank = check((d) => { d.nameOverrides.ranks.calm = '   '; }).design;
  assert.deepEqual(blank.nameOverrides.ranks, {});
  const cleaned = check((d) => { d.nameOverrides.ranks.calm = 'A‮B\u0000C'; }).design;
  assert.equal(cleaned.nameOverrides.ranks.calm, 'ABC');
  // 知らない札の名前は持ち込まない
  const unknown = check((d) => { d.nameOverrides.ranks.__proto__ = 'x'; d.nameOverrides.ranks.other = 'y'; }).design;
  assert.deepEqual(unknown.nameOverrides.ranks, {});
});

test('色の検証とコントラストの警告', () => {
  assert.equal(store.validateDesign(design((d) => { d.colors.tide = 'red'; })).design, null);
  assert.equal(store.validateDesign(design((d) => { d.colors.tide = '#12345'; })).design, null);
  assert.equal(store.validateDesign(design((d) => { d.colors.tide = 'url(x)'; })).design, null);

  assert.ok(Math.abs(store.contrastRatio('#000000', '#ffffff') - 21) < 0.01);
  const pale = store.validateDesign(design((d) => {
    d.colors.tide = '#f0f0f0';
    d.colors.lamp = '#102030';
  })).design;
  assert.deepEqual(store.lowContrastSuits(pale), ['tide']);
});

test('札名の重ね合わせは、選んだ名称セットを壊さない', () => {
  const resolved = store.resolveNames(design((d) => {
    d.names = 'plain';
    d.nameOverrides.ranks.calm = '凪';
  }));
  assert.equal(resolved.ranks.calm, '凪');
  assert.equal(resolved.ranks.surge, 'Draw 2');
  assert.equal(resolved.terms.attack, 'draw attack');
  assert.equal(store.resolveNames(design((d) => { d.names = 'plain'; })).ranks.calm, 'Skip');
});

test('編集画面の初期値は style.css の色と一致する', async () => {
  const { LOOKS, DEFAULT_LOOK } = await import('../public/themes.js');
  const css = readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
  for (const [id, look] of Object.entries(LOOKS)) {
    const start = id === DEFAULT_LOOK ? css.indexOf(':root') : css.indexOf(`html[data-look="${id}"]`);
    const block = css.slice(start, css.indexOf('}', start));
    assert.ok(block.includes(`--washi: ${look.paper};`), `${id} paper`);
    for (const [suit, ink] of Object.entries(look.inks)) {
      assert.ok(block.includes(`--${suit}: ${ink};`), `${id} ${suit}`);
    }
  }
});
