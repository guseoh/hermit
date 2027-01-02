// 렌더러 CSS + ES 모듈(3단계 진입점, 공용 청크 분할) 번들 빌드.
// - vendor/renderer/styles.css: 27개 스타일시트를 한 파일로 합친다. 큰 글꼴은 미리 푼 vendor/fonts/*.ttf를 먼저 읽고 없으면 assets/fonts/의 원본을 읽는다.
// - vendor/renderer/{boot,workspace,shell}.js + chunk-*.js: 120개 <script type="module"> 요청을 3단계 ESM 번들로 축소.
//   splitting: true 덕분에 단계 사이에 공유되는 모듈은 단일 청크로 한 번만 평가된다.
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');
const fonts = require('./build-fonts.cjs');

const root = path.join(__dirname, '..');
const outdir = path.join(root, 'vendor', 'renderer');

const cssAssetPlugin = {
  name: 'hermit-css-assets',
  setup(build) {
    // 큰 글꼴은 풀어 둔 TTF를 먼저 읽고, 없으면(빌드하지 않은 체크아웃) 원본 woff2를 읽는다.
    build.onLoad({ filter: /[\\/]styles\.css$/ }, args => ({
      loader: 'css',
      contents: fs.readFileSync(args.path, 'utf8').replace(/url\('assets\/fonts\/([\w-]+)\.woff2'\) format\('woff2'\)/g,
        (original, name) => (fonts.names.includes(name) ? `url('vendor/fonts/${name}.ttf') format('truetype'), ${original}` : original))
    }));
    build.onResolve({ filter: /\.(?:woff2?|ttf|otf|png|jpg|jpeg|svg|webp)$/i }, args => {
      const resolved = path.resolve(args.resolveDir, args.path);
      const rel = path.relative(outdir, resolved).replace(/\\/g, '/');
      return { path: rel, external: true };
    });
  }
};

async function buildRenderer() {
  fonts.buildFonts();
  fs.rmSync(outdir, { recursive: true, force: true });
  fs.mkdirSync(outdir, { recursive: true });

  await Promise.all([
    esbuild.build({
      entryPoints: [path.join(root, 'renderer', 'entries', 'styles.css')],
      outfile: path.join(outdir, 'styles.css'),
      bundle: true,
      minify: true,
      charset: 'utf8',
      target: 'chrome140',
      plugins: [cssAssetPlugin],
      logLevel: 'warning'
    }),
    esbuild.build({
      entryPoints: {
        boot: path.join(root, 'renderer', 'entries', 'boot.mjs'),
        workspace: path.join(root, 'renderer', 'entries', 'workspace.mjs'),
        shell: path.join(root, 'renderer', 'entries', 'shell.mjs')
      },
      outdir,
      bundle: true,
      splitting: true,
      minify: true,
      charset: 'utf8', // 기본값(ascii)은 한글 한 글자를 여섯 글자(\uXXXX)로 늘린다
      keepNames: true,
      format: 'esm',
      platform: 'browser',
      target: 'chrome140',
      entryNames: '[name]',
      chunkNames: 'chunk-[hash]',
      logLevel: 'warning'
    })
  ]);

  const built = fs.readdirSync(outdir).sort();
  return { outdir, files: built };
}

if (require.main === module) {
  buildRenderer().then(({ files }) => {
    console.log(`renderer bundle built (${files.length} files): ${files.join(', ')}`);
  }).catch(err => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = { buildRenderer, outdir };
