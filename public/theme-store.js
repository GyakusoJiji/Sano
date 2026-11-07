// テーマ(ルール・札構成・デザインの組み合わせ)の検証と、ブラウザへの保存を受け持つ。
import {
  ARBITRARY_RULESET, DEFAULT_RULESET, randomCardSelection, ROYALE_RULESET, SIMPLE_RULESET, SPECIAL_RANKS, SUITS, validateRuleset,
} from './ruleset.js';
import {
  DEFAULT_LOOK, DEFAULT_NAMES, LOOKS, NAME_SETS,
} from './themes.js';

const THEMES_KEY = 'sano.themes.v1';
const ACTIVE_KEY = 'sano.activeTheme';
export const MAX_THEMES = 50;
export const MAX_THEME_NAME = 24;
export const MAX_CARD_NAME = 10;
export const MIN_CONTRAST = 3;
const COLOR_PATTERN = /^#[0-9a-f]{6}$/;
const ID_PATTERN = /^[a-z0-9-]{1,40}$/;

const deepFreeze = (value) => {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
};

export const DEFAULT_DESIGN = deepFreeze({
  look: DEFAULT_LOOK,
  names: DEFAULT_NAMES,
  colors: {},
  nameOverrides: { suits: {}, ranks: {} },
});

const builtin = (id, name, ruleset, extra = {}) => ({
  id, name, builtin: true, ruleset: structuredClone(ruleset), design: structuredClone(DEFAULT_DESIGN), ...extra,
});

export const BUILTIN_THEMES = deepFreeze([
  builtin('simple', 'Simple', SIMPLE_RULESET),
  builtin('standard', 'Standard', DEFAULT_RULESET),
  builtin('royale', 'Royale', ROYALE_RULESET),
  // randomCards のテーマは、対局を始めるたびに使う札を選び直す
  builtin('arbitrary', 'Arbitrary', ARBITRARY_RULESET, { randomCards: true }),
]);
export const DEFAULT_THEME_ID = 'standard';

// 対局の開始時に使うルールを決める
export function rulesetForGame(theme, randInt) {
  return theme.randomCards ? randomCardSelection(theme.ruleset, randInt) : theme.ruleset;
}

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

// 表示を崩す制御文字や書字方向の制御文字を取り除く
export function cleanText(raw) {
  const text = typeof raw === 'string' ? raw : '';
  return text.normalize('NFKC')
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// 選んだ名称セットに、自由に編集した札名を重ねる
export function resolveNames(design) {
  const base = NAME_SETS[design.names] ?? NAME_SETS[DEFAULT_NAMES];
  return {
    ...base,
    suits: { ...base.suits, ...design.nameOverrides?.suits },
    ranks: { ...base.ranks, ...design.nameOverrides?.ranks },
  };
}

function cleanOverrides(raw, keys, errors) {
  const result = {};
  if (!isObject(raw)) return result;
  for (const key of keys) {
    const name = cleanText(raw[key]);
    if (!name) continue; // 空欄は選んだ名称セットの名前を使う
    if ([...name].length > MAX_CARD_NAME) {
      errors.push({ message: `Card names can have up to ${MAX_CARD_NAME} characters: "${name}".` });
    }
    result[key] = name;
  }
  return result;
}

export function validateDesign(raw) {
  if (!isObject(raw)) return { design: null, errors: [{ message: 'The design is incomplete.' }] };
  const errors = [];
  if (!Object.hasOwn(LOOKS, raw.look ?? '')) errors.push({ message: 'Choose a table design.' });
  if (!Object.hasOwn(NAME_SETS, raw.names ?? '')) errors.push({ message: 'Choose a set of card names.' });

  const colors = {};
  if (isObject(raw.colors)) {
    for (const suit of SUITS) {
      const color = raw.colors[suit];
      if (color === undefined) continue;
      if (typeof color === 'string' && COLOR_PATTERN.test(color.toLowerCase())) colors[suit] = color.toLowerCase();
      else errors.push({ message: 'Colors must be in the form #rrggbb.' });
    }
  }
  const nameOverrides = {
    suits: cleanOverrides(raw.nameOverrides?.suits, SUITS, errors),
    ranks: cleanOverrides(raw.nameOverrides?.ranks, SPECIAL_RANKS, errors),
  };
  const design = {
    look: raw.look, names: raw.names, colors, nameOverrides,
  };
  if (errors.length === 0) {
    const resolved = resolveNames(design);
    const seen = new Set();
    for (const name of [...Object.values(resolved.suits), ...Object.values(resolved.ranks)]) {
      if (seen.has(name)) errors.push({ message: `Card and color names must all be different: "${name}".` });
      seen.add(name);
    }
  }
  return { design: errors.length > 0 ? null : design, errors };
}

// 文字色と札の紙の色のコントラスト比
function luminance(hex) {
  const channel = (start) => {
    const value = parseInt(hex.slice(start, start + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

export function contrastRatio(a, b) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

// 札の上で読みにくくなる色を返す(警告だけで、保存は止めない)
export function lowContrastSuits(design) {
  const paper = LOOKS[design.look].paper;
  return SUITS.filter((suit) => design.colors[suit] && contrastRatio(design.colors[suit], paper) < MIN_CONTRAST);
}

// 札の色だけを変える CSS 変数。ボタンなどの配色には影響しない。
export function cardColorProperties(colors) {
  return SUITS.map((suit) => {
    const color = colors[suit] ?? null;
    return {
      card: `--card-${suit}`,
      glow: `--glow-${suit}`,
      cardValue: color,
      glowValue: color && `color-mix(in srgb, ${color} 60%, var(--glow-mix))`,
    };
  });
}

export function applyCardColors(node, colors) {
  for (const prop of cardColorProperties(colors)) {
    if (prop.cardValue) {
      node.style.setProperty(prop.card, prop.cardValue);
      node.style.setProperty(prop.glow, prop.glowValue);
    } else {
      node.style.removeProperty(prop.card);
      node.style.removeProperty(prop.glow);
    }
  }
}

function validateTheme(raw) {
  const errors = [];
  const name = cleanText(raw?.name);
  if (!name || [...name].length > MAX_THEME_NAME) {
    errors.push({ message: `Theme names need 1 to ${MAX_THEME_NAME} characters.` });
  }
  const rules = validateRuleset(raw?.ruleset);
  const looks = validateDesign(raw?.design);
  errors.push(...rules.errors, ...looks.errors);
  return {
    theme: errors.length > 0 ? null : { name, ruleset: rules.ruleset, design: looks.design },
    errors,
  };
}

function defaultStorage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

const newId = () => `t-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export function createThemeStore(storage = defaultStorage()) {
  const read = (key) => {
    try {
      return storage?.getItem(key) ?? null;
    } catch {
      return null;
    }
  };
  const write = (key, value) => {
    try {
      if (!storage) return false;
      storage.setItem(key, value);
      return true;
    } catch {
      return false; // 保存できなくても、ページを閉じるまでは使える
    }
  };

  const isBuiltin = (id) => BUILTIN_THEMES.some((theme) => theme.id === id);

  function load() {
    let saved;
    try {
      saved = JSON.parse(read(THEMES_KEY));
    } catch {
      return [];
    }
    if (!Array.isArray(saved)) return [];
    const themes = [];
    const ids = new Set();
    const names = new Set(BUILTIN_THEMES.map((theme) => theme.name));
    for (const raw of saved.slice(0, MAX_THEMES)) {
      // 壊れたテーマだけを捨て、残りは読み込む
      const { theme } = validateTheme(raw);
      const validId = typeof raw?.id === 'string' && ID_PATTERN.test(raw.id) && !isBuiltin(raw.id) && !ids.has(raw.id);
      if (!theme || !validId || names.has(theme.name)) continue;
      ids.add(raw.id);
      names.add(theme.name);
      themes.push({ id: raw.id, ...theme });
    }
    return themes;
  }

  let custom = load();
  const persist = () => write(THEMES_KEY, JSON.stringify(custom));

  const list = () => [...BUILTIN_THEMES, ...custom];
  const get = (id) => list().find((theme) => theme.id === id) ?? null;
  let activeId = get(read(ACTIVE_KEY))?.id ?? DEFAULT_THEME_ID;

  return {
    list,
    get,
    active: () => get(activeId),
    setActive(id) {
      activeId = get(id)?.id ?? DEFAULT_THEME_ID;
      write(ACTIVE_KEY, activeId);
      return get(activeId);
    },
    // id があれば上書き、なければ新しいテーマとして保存する
    save(raw) {
      const { id } = raw;
      if (id !== undefined && (isBuiltin(id) || !custom.some((theme) => theme.id === id))) {
        return { theme: null, errors: [{ message: 'This theme cannot be overwritten. Save it as a new theme.' }] };
      }
      const { theme, errors } = validateTheme(raw);
      if (!theme) return { theme: null, errors };
      if (list().some((other) => other.id !== id && other.name === theme.name)) {
        return { theme: null, errors: [{ message: `A theme named "${theme.name}" already exists.` }] };
      }
      if (id === undefined && custom.length >= MAX_THEMES) {
        return { theme: null, errors: [{ message: `You can save up to ${MAX_THEMES} themes.` }] };
      }
      const saved = { id: id ?? newId(), ...theme };
      custom = id === undefined ? [...custom, saved] : custom.map((other) => (other.id === id ? saved : other));
      return { theme: saved, errors: [], persisted: persist() };
    },
    remove(id) {
      if (isBuiltin(id)) return false;
      custom = custom.filter((theme) => theme.id !== id);
      persist();
      if (activeId === id) this.setActive(DEFAULT_THEME_ID);
      return true;
    },
    // 新しいテーマの初期名(既存の名前と重ならないようにする)
    copyName(name) {
      const suffix = ' copy';
      const stem = [...name].slice(0, MAX_THEME_NAME - suffix.length - 2).join('');
      const taken = new Set(list().map((theme) => theme.name));
      if (!taken.has(`${stem}${suffix}`)) return `${stem}${suffix}`;
      for (let n = 2; n < 100; n++) {
        if (!taken.has(`${stem}${suffix}${n}`)) return `${stem}${suffix}${n}`;
      }
      return stem;
    },
  };
}
