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

test('札の表や背景の色を指定すると、読みにくい組み合わせを警告する', () => {
  const parts = (change) => store.lowContrastParts(store.validateDesign(design(change)).design);
  assert.deepEqual(parts(() => {}), []);
  assert.deepEqual(parts((d) => { d.face.paper = '#101010'; }), ['dual']);
  assert.deepEqual(parts((d) => { d.face.wildBase = '#f6bb3f'; }), ['wild']);
  assert.deepEqual(parts((d) => { d.face.wildInk = '#1d2438'; }), ['wild']);
  assert.deepEqual(parts((d) => { d.back.base = '#f6bb3f'; }), ['back']);
  assert.deepEqual(parts((d) => { d.back.accent = '#1d2438'; }), ['back']);
  assert.deepEqual(parts((d) => { d.background.color = '#f4eedc'; }), ['background']);
  assert.deepEqual(parts((d) => { d.background.color = '#203040'; }), []);
  // 札の地の色を変えると、指定していない札の色も確かめる
  const dark = store.validateDesign(design((d) => { d.face.paper = '#14788c'; })).design;
  assert.ok(store.lowContrastSuits(dark).includes('tide'));
});

test('デザインの候補と色を検証する', () => {
  const bad = (change) => store.validateDesign(design(change)).design;
  assert.equal(bad((d) => { d.background.scene = 'other'; }), null);
  assert.equal(bad((d) => { d.background.scene = '__proto__'; }), null);
  assert.equal(bad((d) => { d.back.pattern = 'other'; }), null);
  assert.equal(bad((d) => { d.face.pattern = 'other'; }), null);
  assert.equal(bad((d) => { d.shape.corners = 'other'; }), null);
  assert.equal(bad((d) => { d.shape.border = 3; }), null);
  assert.equal(bad((d) => { d.shape.font = 'url(x)'; }), null);
  for (const change of [
    (d) => { d.background.color = 'red'; },
    (d) => { d.back.base = 'url(x)'; },
    (d) => { d.back.accent = '#12345'; },
    (d) => { d.face.paper = 'var(--x)'; },
    (d) => { d.face.wildBase = 1; },
    (d) => { d.face.wildInk = '#xyzxyz'; },
  ]) assert.equal(bad(change), null);
  // 大文字は小文字にそろえ、未知の項目は残さない
  const clean = store.validateDesign(design((d) => {
    d.background.color = '#ABCDEF';
    d.back.hack = 'x';
  })).design;
  assert.equal(clean.background.color, '#abcdef');
  assert.ok(!Object.hasOwn(clean.back, 'hack'));
});

test('新しいデザインの項目がない保存済みテーマは、今の見た目のまま読み込む', () => {
  const storage = memoryStorage({
    'sano.themes.v1': JSON.stringify([{
      id: 't-old',
      name: 'Old',
      ruleset: DEFAULT_RULESET,
      design: {
        look: 'dusk', names: 'harbor', colors: { tide: '#123456' }, nameOverrides: { suits: {}, ranks: {} },
      },
    }]),
  });
  const { design: loaded } = store.createThemeStore(storage).get('t-old');
  assert.equal(loaded.look, 'dusk');
  assert.equal(loaded.colors.tide, '#123456');
  for (const key of ['background', 'back', 'face', 'shape']) assert.deepEqual(loaded[key], store.DEFAULT_DESIGN[key]);
});

test('すべての候補を保存して開き直しても変わらない', async () => {
  const {
    CARD_BACKS, CARD_BORDERS, CARD_CORNERS, CARD_FACES, CARD_FONTS, SCENES,
  } = await import('../public/themes.js');
  const storage = memoryStorage();
  const themes = store.createThemeStore(storage);
  const lists = [SCENES, CARD_BACKS, CARD_FACES, CARD_CORNERS, CARD_BORDERS, CARD_FONTS].map(Object.keys);
  const longest = Math.max(...lists.map((list) => list.length));
  const saved = [];
  for (let i = 0; i < longest; i++) {
    const [scene, pattern, facePattern, corners, border, font] = lists.map((list) => list[i % list.length]);
    const value = design((d) => {
      d.background = { scene, color: '#203040' };
      d.back = { pattern, base: '#112233', accent: '#ddeeff' };
      d.face = {
        pattern: facePattern, paper: '#ffffff', wildBase: '#000000', wildInk: '#ffee00',
      };
      d.shape = { corners, border, font };
    });
    const { theme } = themes.save(newTheme({ name: `Design ${i}`, design: value }));
    assert.ok(theme);
    saved.push(theme);
  }
  const reopened = store.createThemeStore(storage);
  for (const theme of saved) assert.deepEqual(reopened.get(theme.id).design, theme.design);
});

test('既定のデザインのトークンは style.css の既定値と同じで、色は上書きしない', () => {
  const css = readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
  const root = css.slice(css.indexOf(':root'), css.indexOf('}', css.indexOf(':root')));
  const tokens = store.designTokens(store.DEFAULT_DESIGN);
  for (const [name, value] of Object.entries(tokens)) {
    if (value === null) continue;
    assert.ok(root.includes(`${name}: ${value};`), `${name}: ${value}`);
  }
  for (const name of ['--card-tide', '--card-paper', '--card-wild', '--card-wild-ink', '--back-base', '--back-accent', '--night', '--sea-0', '--sea-1', '--sea-2', '--land']) {
    assert.equal(tokens[name], null, name);
  }
});

test('見本用のトークンには Table design の実際の色が入り、色の指定を優先する', async () => {
  const { LOOKS } = await import('../public/themes.js');
  const explicit = store.designTokens(design((d) => { d.look = 'glass'; }), { explicit: true });
  assert.equal(explicit['--card-paper'], LOOKS.glass.paper);
  assert.equal(explicit['--sea-0'], LOOKS.glass.sea[0]);
  assert.equal(explicit['--card-tide'], LOOKS.glass.inks.tide);
  const custom = store.designTokens(design((d) => {
    d.face.paper = '#eeeeee';
    d.background.color = '#203040';
    d.back.pattern = 'waves';
    d.face.pattern = 'dots';
    d.shape.font = 'sans';
  }));
  assert.equal(custom['--card-paper'], '#eeeeee');
  assert.equal(custom['--sea-0'], '#203040');
  assert.ok(custom['--sea-1'].includes('#203040'));
  assert.equal(custom['--back-mask'], 'var(--mask-back-waves)');
  assert.equal(custom['--face-mask'], 'var(--mask-face-dots)');
  assert.equal(custom['--card-font'], 'var(--gothic)');
});

test('札の柄が参照するマスクは style.css にある', async () => {
  const { CARD_BACKS, CARD_FACES } = await import('../public/themes.js');
  const css = readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
  for (const { mask } of [...Object.values(CARD_BACKS), ...Object.values(CARD_FACES)]) {
    if (mask) assert.ok(css.includes(`${mask}: url(`), mask);
  }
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
    assert.ok(block.includes(`--sumi: ${look.sumi};`), `${id} sumi`);
    assert.ok(block.includes(`--moon: ${look.fg};`), `${id} fg`);
    assert.ok(block.includes(`--night: ${look.sky};`), `${id} sky`);
    assert.ok(block.includes(`--land: ${look.land};`), `${id} land`);
    look.sea.forEach((color, i) => assert.ok(block.includes(`--sea-${i}: ${color};`), `${id} sea`));
    // 指定のない見た目は既定の値を受け継ぐ
    const rootBlock = css.slice(css.indexOf(':root'), css.indexOf('}', css.indexOf(':root')));
    assert.ok((block.includes('--wild-ink:') ? block : rootBlock).includes(`--wild-ink: ${look.wildInk};`), `${id} wildInk`);
  }
});
