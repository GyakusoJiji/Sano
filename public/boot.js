// 最初の描画より前に、保存済みの見た目を適用する(既定の色が一瞬見えるのを防ぐ)。
try {
  const root = document.documentElement;
  const look = localStorage.getItem('sano.look');
  if (look) root.dataset.look = look;
  // app.js が designTokens の結果を保存している。ここでは計算し直さず、そのまま適用する
  const saved = JSON.parse(localStorage.getItem('sano.tokens'));
  if (typeof saved?.scene === 'string') root.dataset.scene = saved.scene;
  for (const [name, value] of Object.entries(saved?.tokens ?? {})) {
    if (typeof value === 'string' && /^--[a-z0-9-]+$/.test(name)) root.style.setProperty(name, value);
  }
} catch {
  // 保存先が使えなければ既定の見た目で表示する
}
