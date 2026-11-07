// 画面の見た目とカード名の別バージョン。ルールには関わらず、内部の札の識別子もここでは変えない。
// 新しい名称を足すときは、既存の市販ゲームの札名を持ち込まない(このゲームの札名はすべてオリジナル)。

// 配色の本体は style.css の html[data-look="..."] にある。
// ここの色はテーマ編集画面の初期値とコントラスト確認に使うので、style.css と同じ値にする。
export const LOOKS = {
  night: {
    label: 'Night Harbor',
    themeColor: '#14284b',
    paper: '#f1ead8',
    inks: { tide: '#14788c', lamp: '#bd7608', reed: '#47762a', shell: '#b83c5c' },
    sumi: '#1d2438',
    wildInk: '#f6bb3f',
    fg: '#f4eedc',
    sky: '#14284b',
    sea: ['#1b3862', '#17305a', '#11244a'],
    land: '#0c1a36',
  },
  dusk: {
    label: 'Ember Dusk',
    themeColor: '#2a1830',
    paper: '#f6e8d6',
    inks: { tide: '#0f7178', lamp: '#a0500a', reed: '#566e22', shell: '#ad3059' },
    sumi: '#2a1726',
    wildInk: '#ffb454',
    fg: '#f9ebdc',
    sky: '#2a1830',
    sea: ['#3a1f3a', '#321a35', '#27142c'],
    land: '#180c1f',
  },
  glass: {
    label: 'Sea Glass',
    themeColor: '#dcecea',
    paper: '#fdfcf7',
    inks: { tide: '#0f6c7e', lamp: '#96600a', reed: '#3f6a24', shell: '#a93253' },
    sumi: '#17303a',
    wildInk: '#f6bb3f',
    fg: '#12303b',
    sky: '#dcecea',
    sea: ['#b9d8d6', '#abd0ce', '#9fc8c6'],
    land: '#8fb0ad',
  },
};
export const DEFAULT_LOOK = 'night';

// 背景の景色。絵は index.html の .scene にあり、html の data-scene で切り替える
export const SCENES = {
  harbor: { label: 'Harbor' },
  sea: { label: 'Open Sea' },
  stars: { label: 'Starry Night' },
  plain: { label: 'Plain' },
};

// mask は style.css で定義したマスクのトークン
export const CARD_BACKS = {
  beacon: {
    label: 'Beacon', mask: '--mask-back-beacon', size: '46%', repeat: 'no-repeat',
  },
  waves: {
    label: 'Waves', mask: '--mask-back-waves', size: '34%', repeat: 'repeat',
  },
  lattice: {
    label: 'Lattice', mask: '--mask-back-lattice', size: '30%', repeat: 'repeat',
  },
  stars: {
    label: 'Stars', mask: '--mask-back-stars', size: '40%', repeat: 'repeat',
  },
};

export const CARD_FACES = {
  plain: { label: 'Plain', mask: null },
  dots: { label: 'Dots', mask: '--mask-face-dots' },
  lines: { label: 'Lines', mask: '--mask-face-lines' },
};

export const CARD_CORNERS = {
  square: { label: 'Square', css: '0px' },
  soft: { label: 'Soft', css: '5px' },
  round: { label: 'Round', css: '12px' },
};

export const CARD_BORDERS = {
  none: { label: 'None', css: '0px' },
  thin: { label: 'Thin', css: '1px' },
  bold: { label: 'Bold', css: '2.5px' },
};

export const CARD_FONTS = {
  serif: { label: 'Serif', css: 'var(--serif)' },
  sans: { label: 'Sans', css: 'var(--gothic)' },
  system: { label: 'System', css: 'system-ui, sans-serif' },
};

export const NAME_SETS = {
  harbor: {
    label: 'Harbor',
    suits: { tide: 'Tide', lamp: 'Lamp', reed: 'Reed', shell: 'Shell' },
    ranks: {
      calm: 'Calm',
      turnback: 'Turnback',
      surge: 'Surge',
      pilot: 'Pilot',
      crosscurrent: 'Tideline',
      compass: 'Compass',
      tailwind: 'Tailwind',
      maelstrom: 'Maelstrom',
      bore: 'Tidal Bore',
      tempest: 'Tempest',
      strand: 'Aground',
      mooring: 'Mooring',
      breakwater: 'Breakwater',
      rebound: 'Backwash',
      mirage: 'Mirage',
      phantom: 'Phantom',
      spirit: 'Spirit',
      hightide: 'High Tide',
      undertow: 'Undertow',
      jettison: 'Jettison',
      harpoon: 'Harpoon',
      blockade: 'Blockade',
      keg: 'Powder Keg',
      offload: 'Offload',
      reckoning: 'Reckoning',
      spyglass: 'Spyglass',
      harbortax: 'Harbor Tax',
    },
    // 文中で使う言い回し。stranded は主語(You や席の名前)に続く
    terms: { attack: 'wave', stranded: 'ran aground', freed: 'Back afloat.' },
  },
  sailor: {
    label: "Sailor's Lore",
    suits: { tide: 'Brine', lamp: 'Beacon', reed: 'Sedge', shell: 'Conch' },
    ranks: {
      calm: 'Doldrums',
      turnback: 'Come About',
      surge: 'Swell',
      pilot: 'Tugboat',
      crosscurrent: 'Confluence',
      compass: 'Sextant',
      tailwind: 'Fair Wind',
      maelstrom: 'Whirlpool',
      bore: 'Rogue Wave',
      tempest: 'Typhoon',
      strand: 'Sandbar',
      mooring: 'Anchor',
      breakwater: 'Seawall',
      rebound: 'Undertow',
      mirage: 'Reflection',
      phantom: 'Ghost Ship',
      spirit: 'Safe Haven',
      hightide: 'King Tide',
      undertow: 'Riptide',
      jettison: 'Overboard',
      harpoon: 'Gaff Hook',
      blockade: 'Embargo',
      keg: 'Gunpowder',
      offload: 'Ballast',
      reckoning: 'Sea Dice',
      spyglass: 'Lookout',
      harbortax: 'Dock Fee',
    },
    terms: { attack: 'heavy sea', stranded: 'hit the sandbar', freed: 'Back afloat.' },
  },
  plain: {
    label: 'Plain',
    suits: { tide: 'Blue', lamp: 'Gold', reed: 'Green', shell: 'Rose' },
    ranks: {
      calm: 'Skip',
      turnback: 'Reverse',
      surge: 'Draw 2',
      pilot: 'Escort',
      crosscurrent: 'Two-Color',
      compass: 'Recolor',
      tailwind: 'Extra Play',
      maelstrom: 'Draw 4',
      bore: 'Draw 3',
      tempest: 'Draw 5',
      strand: 'Stall',
      mooring: 'Block',
      breakwater: 'Shield',
      rebound: 'Return',
      mirage: 'Copy',
      phantom: 'Shift',
      spirit: 'Exit',
      hightide: 'Stakes x2',
      undertow: 'Hand Swap',
      jettison: 'Dump Color',
      harpoon: 'Hit Leader',
      blockade: 'Num Only',
      keg: 'Time Bomb',
      offload: 'Give 2',
      reckoning: 'Gamble',
      spyglass: 'Reveal',
      harbortax: 'Score Tax',
    },
    terms: { attack: 'draw attack', stranded: 'got stalled', freed: 'Free again.' },
  },
};
export const DEFAULT_NAMES = 'harbor';

// テーマ編集画面で札の働きを示す見出し。カード名をどう変えても、この表示は変わらない
export const RANK_FUNCTIONS = NAME_SETS.plain.ranks;

// テーマ編集画面に並べる順。働きの近い札をまとめる
export const RANK_GROUPS = [
  { label: 'Turn order', ranks: ['calm', 'turnback', 'tailwind', 'strand', 'blockade'] },
  { label: 'Color', ranks: ['pilot', 'crosscurrent', 'compass', 'jettison'] },
  { label: 'Draw attacks', ranks: ['surge', 'bore', 'maelstrom', 'tempest', 'harpoon', 'keg'] },
  { label: 'Defense', ranks: ['mooring', 'breakwater', 'rebound'] },
  { label: 'Copy and finish', ranks: ['mirage', 'phantom', 'spirit'] },
  { label: 'Hands', ranks: ['undertow', 'offload', 'spyglass', 'reckoning'] },
  { label: 'Score', ranks: ['hightide', 'harbortax'] },
];
