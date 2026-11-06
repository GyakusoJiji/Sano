// fvtools.com/sano/ に置く静的ファイル一式を作る(サーバー不要のCPU戦専用)。
// FTP 同期は「サイズが同じファイルを飛ばす」ので、中身のハッシュを付けたフォルダへ入れて更新漏れを防ぐ。
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SOURCES = [
  'public/app.js', 'public/themes.js', 'public/theme-store.js', 'public/theme-editor.js',
  'public/boot.js', 'public/style.css', 'public/icon.svg',
  'server/local.js', 'server/room.js', 'server/engine.js', 'server/ruleset.js', 'server/ai.js', 'server/random.js',
];
const CSP = "default-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; base-uri 'none'; form-action 'none'";

function replaceOnce(text, from, to) {
  if (text.split(from).length !== 2) throw new Error(`index.html に "${from}" が1つだけある前提です`);
  return text.replace(from, () => to);
}

export function build(outDir = join(root, 'dist-fvtools')) {
  const hash = createHash('sha256');
  for (const file of [...SOURCES, 'public/index.html']) hash.update(readFileSync(join(root, file)));
  const version = `v${hash.digest('hex').slice(0, 10)}`;

  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(join(outDir, version), { recursive: true });
  for (const file of SOURCES) copyFileSync(join(root, file), join(outDir, version, file.split('/').pop()));

  let html = readFileSync(join(root, 'public/index.html'), 'utf8');
  html = replaceOnce(html, '<html lang="en">', '<html lang="en" data-mode="local">');
  html = replaceOnce(html, '<meta charset="utf-8">', `<meta charset="utf-8">\n<meta http-equiv="Content-Security-Policy" content="${CSP}">`);
  for (const name of ['boot.js', 'style.css', 'icon.svg', 'app.js']) {
    html = replaceOnce(html, `"./${name}"`, `"./${version}/${name}"`);
  }
  writeFileSync(join(outDir, 'index.html'), html);
  return { outDir, version };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { outDir, version } = build();
  console.log(`生成しました: ${outDir} (${version})`);
}
