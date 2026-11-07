// 画面の見た目とカード名の別バージョン。ルールには関わらず、内部の札の識別子もここでは変えない。
// 新しい名称を足すときは、既存の市販ゲームの札名を持ち込まない(このゲームの札名はすべてオリジナル)。

// 配色の本体は style.css の html[data-look="..."] にある。
// paper と inks はテーマ編集画面の初期値とコントラスト確認に使うので、style.css と同じ値にする。
export const LOOKS = {
  night: {
    label: 'Night Harbor',
    themeColor: '#14284b',
    paper: '#f1ead8',
    inks: { tide: '#14788c', lamp: '#bd7608', reed: '#47762a', shell: '#b83c5c' },
  },
  dusk: {
    label: 'Ember Dusk',
    themeColor: '#2a1830',
    paper: '#f6e8d6',
    inks: { tide: '#0f7178', lamp: '#a0500a', reed: '#566e22', shell: '#ad3059' },
  },
  glass: {
    label: 'Sea Glass',
    themeColor: '#dcecea',
    paper: '#fdfcf7',
    inks: { tide: '#0f6c7e', lamp: '#96600a', reed: '#3f6a24', shell: '#a93253' },
  },
};
export const DEFAULT_LOOK = 'night';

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
