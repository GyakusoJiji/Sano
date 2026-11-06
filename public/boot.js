// 最初の描画より前に、保存済みの見た目を適用する(既定の色が一瞬見えるのを防ぐ)。
try {
  const root = document.documentElement;
  const look = localStorage.getItem('sano.look');
  if (look) root.dataset.look = look;
  // 札の色の指定。本体は theme-store.js の cardColorProperties と同じ形にする
  const colors = JSON.parse(localStorage.getItem('sano.design'))?.colors ?? {};
  for (const suit of ['tide', 'lamp', 'reed', 'shell']) {
    const color = colors[suit];
    if (typeof color === 'string' && /^#[0-9a-f]{6}$/.test(color)) {
      root.style.setProperty(`--card-${suit}`, color);
      root.style.setProperty(`--glow-${suit}`, `color-mix(in srgb, ${color} 60%, var(--glow-mix))`);
    }
  }
} catch {
  // 保存先が使えなければ既定の見た目で表示する
}
