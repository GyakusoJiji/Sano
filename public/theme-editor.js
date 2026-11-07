// テーマの編集画面。下書きを編集し、検証結果を常に表示して、問題がなければ保存する。
import {
  COLORED_RANKS, DEFAULT_RULESET, EXTRA_RANKS, FIXED_PAIRS, LIMITS, NUMBERS, SUITS, validateRuleset,
} from './ruleset.js';
import {
  CARD_BACKS, CARD_BORDERS, CARD_CORNERS, CARD_FACES, CARD_FONTS, LOOKS, NAME_SETS, RANK_FUNCTIONS, RANK_GROUPS, SCENES,
} from './themes.js';
import {
  applyTokens, designTokens, lowContrastParts, lowContrastSuits, MAX_CARD_NAME, MAX_THEME_NAME, resolveNames, validateDesign,
} from './theme-store.js';

const SCORING_CHOICES = {
  points: { label: 'Score from other hands' },
  penalty: { label: 'Add penalties' },
};

const PART_WARNINGS = {
  dual: 'Two-color cards may be hard to read on this card color.',
  wild: 'Text on wild cards may be hard to read.',
  back: 'The card back pattern may be hard to see.',
  background: 'Text on the background may be hard to read.',
};

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

function numberInput({
  value, limit, step = 1, label, onChange, disabled = false,
}) {
  const input = el('input');
  input.type = 'number';
  input.min = limit.min;
  input.max = limit.max;
  input.step = step;
  input.value = Number.isFinite(value) ? value : '';
  input.disabled = disabled;
  input.inputMode = step === 1 ? 'numeric' : 'decimal';
  input.setAttribute('aria-label', label);
  input.addEventListener('input', () => onChange(input.value === '' ? NaN : Number(input.value)));
  return input;
}

function colorSelect({
  value, limit, label, onChange, disabled = false,
}) {
  const select = el('select');
  for (let n = limit.min; n <= limit.max; n++) {
    const option = el('option', '', String(n));
    option.value = n;
    select.append(option);
  }
  select.value = value;
  select.disabled = disabled;
  select.setAttribute('aria-label', label);
  select.addEventListener('change', () => onChange(Number(select.value)));
  return select;
}

function labeled(text, control) {
  const wrap = el('label', 'field');
  wrap.append(el('span', '', text), control);
  return wrap;
}

function choiceButtons(legend, choices, current, onPick) {
  const fieldset = el('fieldset', 'choice');
  fieldset.append(el('legend', '', legend));
  const row = el('div', 'choice-row');
  for (const [value, { label }] of Object.entries(choices)) {
    const button = el('button', '', label);
    button.type = 'button';
    button.setAttribute('aria-pressed', String(value === current));
    button.dataset.focusKey = `${legend}:${value}`;
    button.addEventListener('click', () => onPick(value));
    row.append(button);
  }
  fieldset.append(row);
  return fieldset;
}

export function createThemeEditor({
  dialog, store, previewCards, describeRank, onSaved, onDeleted,
}) {
  const body = dialog.querySelector('[data-editor-body]');
  const summary = dialog.querySelector('[data-editor-summary]');
  const problems = dialog.querySelector('[data-editor-problems]');
  const saveBtn = dialog.querySelector('[data-editor-save]');
  const saveNewBtn = dialog.querySelector('[data-editor-save-new]');
  const deleteBtn = dialog.querySelector('[data-editor-delete]');
  const cancelBtn = dialog.querySelector('[data-editor-cancel]');

  let draft = null;
  let sourceId = null;
  let preview = null;
  let saveErrors = [];
  let confirmingDelete = false;

  const names = () => resolveNames(draft.design);

  function checks() {
    const rules = validateRuleset(draft.ruleset);
    const design = validateDesign(draft.design);
    const errors = [
      ...rules.errors.map((e) => (e.rank ? `${RANK_FUNCTIONS[e.rank]}: ${e.message}` : e.message)),
      ...design.errors.map((e) => e.message),
    ];
    if (!draft.name.trim()) errors.push('Give the theme a name.');
    return { errors, deckSize: rules.deckSize };
  }

  // 入力中はフォーカスを失わないよう、結果の表示だけを更新する
  function refresh() {
    const { errors, deckSize } = checks();
    const blocked = errors.length > 0;
    summary.textContent = deckSize === null ? 'Deck: check the values below' : `Deck: ${deckSize} cards (${LIMITS.deck.min} to ${LIMITS.deck.max})`;

    const current = names();
    const warnings = blocked ? [] : [
      ...lowContrastSuits(draft.design).map((suit) => `${current.suits[suit]} may be hard to read on the cards.`),
      ...lowContrastParts(draft.design).map((part) => PART_WARNINGS[part]),
    ];
    problems.replaceChildren();
    for (const text of [...errors, ...saveErrors]) problems.append(el('li', 'is-error', text));
    for (const text of warnings) problems.append(el('li', 'is-warning', text));
    problems.hidden = problems.children.length === 0;

    saveBtn.hidden = store.get(sourceId)?.builtin === true;
    saveBtn.disabled = blocked;
    saveNewBtn.disabled = blocked;
    saveNewBtn.classList.toggle('primary', saveBtn.hidden);
    deleteBtn.hidden = saveBtn.hidden;
    deleteBtn.textContent = confirmingDelete ? 'Delete this theme for good' : 'Delete theme';
    renderPreview();
  }

  function renderPreview() {
    if (!preview) return;
    applyTokens(preview, designTokens(draft.design, { explicit: true }));
    preview.replaceChildren(previewScene(), ...previewCards(draft.design));
  }

  // 背景の絵を複製し、選んでいる景色だけを残す
  function previewScene() {
    const { scene } = draft.design.background;
    const mini = document.querySelector('.scene').cloneNode(true);
    mini.setAttribute('class', 'scene-mini');
    if (scene === 'plain') {
      mini.replaceChildren();
      mini.classList.add('is-plain');
    }
    for (const part of mini.querySelectorAll('.scene-part')) {
      if (!part.classList.contains(`scene-${scene}`)) part.remove();
    }
    return mini;
  }

  function section(title, ...children) {
    const node = el('section', 'editor-section');
    node.append(el('h3', '', title), ...children);
    return node;
  }

  // 倍率の意味が方式で変わるので、減点倍率はその方式の標準に戻す。
  // 隠れる欄に不正な値が残ると直せないので、そのときも標準に戻す
  function setScoringMethod(method) {
    const { scoring } = draft.ruleset;
    const base = DEFAULT_RULESET.scoring;
    scoring.method = method;
    scoring.penaltyMultiplier = method === 'penalty' ? 1 : 0;
    const { winMultiplier: win, chainBonus: chain } = LIMITS;
    if (!(Number.isInteger(scoring.winMultiplier * 2) && scoring.winMultiplier >= win.min && scoring.winMultiplier <= win.max)) {
      scoring.winMultiplier = base.winMultiplier;
    }
    if (!(Number.isInteger(scoring.chainBonus) && scoring.chainBonus >= chain.min && scoring.chainBonus <= chain.max)) {
      scoring.chainBonus = base.chainBonus;
    }
    render();
  }

  function scoringSection() {
    const { scoring } = draft.ruleset;
    const penalty = scoring.method === 'penalty';
    const field = (label, key, limit, step) => labeled(label, numberInput({
      value: scoring[key],
      limit,
      step,
      label,
      onChange: (value) => {
        scoring[key] = value;
        refresh();
      },
    }));
    const grid = el('div', 'editor-grid');
    if (penalty) {
      grid.append(
        field('Game ends at', 'target', LIMITS.target),
        field('Penalty multiplier for cards left', 'penaltyMultiplier', LIMITS.penaltyScoringMultiplier, 0.5),
      );
    } else {
      grid.append(
        field('Points to win', 'target', LIMITS.target),
        field("Winner's points multiplier", 'winMultiplier', LIMITS.winMultiplier, 0.5),
        field('Chain finish bonus', 'chainBonus', LIMITS.chainBonus),
        field('Penalty multiplier for cards left', 'penaltyMultiplier', LIMITS.penaltyMultiplier, 0.5),
      );
    }
    const note = penalty
      ? 'When someone goes out, everyone else adds the points left in their own hand to their score. The game ends when anyone reaches the end score, and the lowest score wins.'
      : 'The winner scores the points left in other hands. A penalty of 0 means nobody loses points. With a penalty, the game also ends when anyone falls to the same number of points below zero, and the highest score wins.';
    const method = choiceButtons('Scoring method', SCORING_CHOICES, scoring.method, (value) => {
      if (value !== scoring.method) setScoringMethod(value);
    });
    return section('Scoring', method, grid, el('p', 'editor-note', note));
  }

  function numbersBlock() {
    const spec = draft.ruleset.cards.numbers;
    const block = el('div', 'number-block');
    const head = el('div', 'number-head');
    head.append(
      el('b', '', 'Number cards'),
      labeled('Colors', colorSelect({
        value: spec.colors,
        limit: LIMITS.colors,
        label: 'Number card colors',
        onChange: (value) => {
          spec.colors = value;
          refresh();
        },
      })),
    );
    const grid = el('div', 'number-grid');
    for (const n of NUMBERS) {
      grid.append(labeled(String(n), numberInput({
        value: spec.copies[n],
        limit: LIMITS.copies,
        label: `Copies of number ${n}`,
        onChange: (value) => {
          spec.copies[n] = value;
          refresh();
        },
      })));
    }
    block.append(head, grid);
    return block;
  }

  // 今の名前を入れた入力欄。名称セットと同じ名前や空欄なら、自由編集の指定を持たない
  function cardNameInput(group, key, label) {
    const { design } = draft;
    const base = NAME_SETS[design.names][group][key];
    const input = el('input');
    input.type = 'text';
    input.maxLength = MAX_CARD_NAME * 2; // 超過は検証で伝える(黙って切らない)
    input.placeholder = base;
    input.value = design.nameOverrides[group][key] ?? base;
    input.setAttribute('aria-label', `Card name for ${label}`);
    input.addEventListener('input', () => {
      const text = input.value.trim();
      if (text && text !== base) design.nameOverrides[group][key] = input.value;
      else delete design.nameOverrides[group][key];
      refresh();
    });
    return input;
  }

  function rankRow(rank) {
    const spec = draft.ruleset.cards[rank];
    const { values } = draft.ruleset.scoring;
    const name = RANK_FUNCTIONS[rank];
    const row = el('div', 'rank-row');
    row.classList.toggle('is-off', !spec.enabled);

    const toggle = el('label', 'rank-toggle');
    const check = el('input');
    check.type = 'checkbox';
    check.checked = spec.enabled;
    toggle.append(check, el('span', '', name));
    const cardName = cardNameInput('ranks', rank, name);
    cardName.disabled = !spec.enabled;

    const copies = numberInput({
      value: spec.copies,
      limit: LIMITS.copies,
      label: `${name} copies`,
      disabled: !spec.enabled,
      onChange: (value) => {
        spec.copies = value;
        refresh();
      },
    });
    const colors = COLORED_RANKS.includes(rank)
      ? colorSelect({
        value: spec.colors,
        limit: rank === 'crosscurrent' ? LIMITS.pairColors : LIMITS.colors,
        label: `${name} colors`,
        disabled: !spec.enabled,
        onChange: (value) => {
          spec.colors = value;
          refresh();
        },
      })
      : el('span', 'rank-na', '-');
    const points = numberInput({
      value: values[rank],
      limit: LIMITS.value,
      label: `${name} points`,
      disabled: !spec.enabled,
      onChange: (value) => {
        values[rank] = value;
        refresh();
      },
    });
    // 作り直すとフォーカスを失うので、この行の状態だけを変える
    check.addEventListener('change', () => {
      spec.enabled = check.checked;
      row.classList.toggle('is-off', !spec.enabled);
      for (const control of [cardName, copies, colors, points]) {
        if (control.tagName !== 'SPAN') control.disabled = !spec.enabled;
      }
      refresh();
    });
    row.append(toggle, cardName, copies, colors, points);
    return row;
  }

  // 4色のとき、2色の札を決まった2組だけにする
  function fixedPairsOption() {
    const spec = draft.ruleset.cards.crosscurrent;
    const { suits } = names();
    const pairs = FIXED_PAIRS.map(([a, b]) => `${suits[a]}/${suits[b]}`).join(' and ');
    const wrap = el('label', 'rank-toggle rank-option');
    const check = el('input');
    check.type = 'checkbox';
    check.checked = spec.fixedPairs === true;
    check.addEventListener('change', () => {
      spec.fixedPairs = check.checked;
      refresh();
    });
    wrap.append(check, el('span', '', `With 4 colors, use only ${pairs}`));
    return wrap;
  }

  function cardsSection(current) {
    const head = el('div', 'rank-row rank-head');
    head.append(el('span', '', 'Function'), el('span', '', 'Card name'), el('span', '', 'Copies'), el('span', '', 'Colors'), el('span', '', 'Points'));
    const rows = el('div', 'rank-rows');
    rows.append(head);
    for (const group of RANK_GROUPS) {
      rows.append(el('h4', 'rank-group', group.label));
      for (const rank of group.ranks) {
        rows.append(rankRow(rank));
        if (rank === 'crosscurrent') rows.append(fixedPairsOption());
        // 追加の札は標準のルール説明に載らないので、ここで働きを説明する
        if (EXTRA_RANKS.includes(rank)) rows.append(el('p', 'rank-help', describeRank(rank, draft.design)));
      }
    }
    const order = SUITS.map((suit) => current.suits[suit]).join(', ');
    const random = store.get(sourceId)?.randomCards
      ? 'This theme turns on a random half of the special cards each game. A copy saved as new uses exactly the cards checked here. '
      : '';
    const note = `${random}Card names can have up to ${MAX_CARD_NAME} characters. Clear a box to go back to the chosen set of card names. Copies are per color (${RANK_FUNCTIONS.crosscurrent}: per pair of colors). Colors are used in this order: ${order}.`;
    return section('Cards', numbersBlock(), rows, el('p', 'editor-note', note));
  }

  // 指定がなければ Table design の色を初期値として見せる
  function colorField(label, value, fallback, onChange) {
    const input = el('input');
    input.type = 'color';
    input.value = value ?? fallback;
    input.setAttribute('aria-label', label);
    input.addEventListener('input', () => {
      onChange(input.value);
      refresh();
    });
    return labeled(label, input);
  }

  function colorGrid(...fields) {
    const grid = el('div', 'color-grid');
    grid.append(...fields);
    return grid;
  }

  function designSection(current) {
    const { design } = draft;
    const {
      background, back, face, shape,
    } = design;
    const look = LOOKS[design.look];
    const pick = (legend, choices, part, key) => choiceButtons(legend, choices, part[key], (value) => {
      part[key] = value;
      render();
    });
    const palette = el('div', 'color-grid');
    for (const suit of SUITS) {
      const input = el('input');
      input.type = 'color';
      input.value = design.colors[suit] ?? LOOKS[design.look].inks[suit];
      input.setAttribute('aria-label', `${current.suits[suit]} color`);
      input.addEventListener('input', () => {
        design.colors[suit] = input.value;
        refresh();
      });
      palette.append(labeled(current.suits[suit], input));
    }
    const resetColors = el('button', 'text-btn', 'Reset colors');
    resetColors.type = 'button';
    resetColors.dataset.focusKey = 'reset-colors';
    resetColors.addEventListener('click', () => {
      design.colors = {};
      background.color = null;
      back.base = null;
      back.accent = null;
      face.paper = null;
      face.wildBase = null;
      face.wildInk = null;
      render();
    });

    const namesGrid = el('div', 'name-grid');
    for (const suit of SUITS) namesGrid.append(cardNameInput('suits', suit, NAME_SETS[design.names].suits[suit]));

    preview = el('div', 'style-preview');
    preview.setAttribute('aria-label', 'Sample cards');
    return section(
      'Design',
      preview,
      choiceButtons('Table design', LOOKS, design.look, (value) => {
        design.look = value;
        render();
      }),
      choiceButtons('Card names', NAME_SETS, design.names, (value) => {
        design.names = value;
        render();
      }),
      el('h4', '', 'Background'),
      pick('Background scene', SCENES, background, 'scene'),
      colorGrid(colorField('Background color', background.color, look.sea[0], (value) => { background.color = value; })),
      el('h4', '', 'Card back'),
      pick('Card back pattern', CARD_BACKS, back, 'pattern'),
      colorGrid(
        colorField('Back color', back.base, look.sumi, (value) => { back.base = value; }),
        colorField('Pattern color', back.accent, look.wildInk, (value) => { back.accent = value; }),
      ),
      el('h4', '', 'Card face'),
      pick('Card face pattern', CARD_FACES, face, 'pattern'),
      colorGrid(
        colorField('Card color', face.paper, look.paper, (value) => { face.paper = value; }),
        colorField('Wild card color', face.wildBase, look.sumi, (value) => { face.wildBase = value; }),
        colorField('Wild card text', face.wildInk, look.wildInk, (value) => { face.wildInk = value; }),
      ),
      el('h4', '', 'Card colors'),
      palette,
      resetColors,
      el('h4', '', 'Card shape'),
      pick('Corners', CARD_CORNERS, shape, 'corners'),
      pick('Border', CARD_BORDERS, shape, 'border'),
      pick('Font', CARD_FONTS, shape, 'font'),
      el('h4', '', 'Color names'),
      namesGrid,
    );
  }

  function nameField() {
    const input = el('input');
    input.type = 'text';
    input.maxLength = MAX_THEME_NAME;
    input.value = draft.name;
    input.autocomplete = 'off';
    input.addEventListener('input', () => {
      draft.name = input.value;
      saveErrors = [];
      refresh();
    });
    return labeled('Theme name', input);
  }

  function render() {
    // 作り直しても、押したボタンと読んでいた位置を保つ
    const focusKey = document.activeElement?.dataset?.focusKey;
    const { scrollTop } = dialog;
    const current = names();
    body.replaceChildren(nameField(), scoringSection(), cardsSection(current), designSection(current));
    refresh();
    dialog.scrollTop = scrollTop;
    if (focusKey) body.querySelector(`[data-focus-key="${focusKey}"]`)?.focus({ preventScroll: true });
  }

  function save(id) {
    const { theme, errors, persisted } = store.save({ ...draft, id });
    if (!theme) {
      saveErrors = errors.map((e) => e.message);
      refresh();
      return;
    }
    dialog.close();
    onSaved(theme, persisted);
  }

  saveBtn.addEventListener('click', () => save(sourceId));
  saveNewBtn.addEventListener('click', () => save(undefined));
  deleteBtn.addEventListener('click', () => {
    if (!confirmingDelete) {
      confirmingDelete = true;
      refresh();
      return;
    }
    const id = sourceId;
    dialog.close();
    store.remove(id);
    onDeleted();
  });
  cancelBtn.addEventListener('click', () => dialog.close());

  return {
    open(themeId) {
      const source = store.get(themeId);
      sourceId = source.id;
      draft = {
        name: source.builtin ? store.copyName(source.name) : source.name,
        ruleset: structuredClone(source.ruleset),
        design: structuredClone(source.design),
      };
      saveErrors = [];
      confirmingDelete = false;
      render();
      dialog.showModal();
      body.scrollTop = 0;
    },
  };
}
