/// <reference types="vitest/config" />
// 一份代码出两个渠道：
// - 默认（npm run build）：网站版，部署到 GitHub Pages
// - --mode xhs（npm run build:xhs）：小红书小工具版，产物在 dist-xhs/，再由 scripts/pack-xhs.mjs 打成 zip
// 渠道差异都在 src/platform/ 里，@platform 别名按 mode 指向 web 或 xhs 那份实现，另一份不会进包。
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFile, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { compatCss } from './scripts/compat-css.mjs';
import { pickHomeRail, type RailPicks } from './scripts/home-rail.mjs';
import { chunkScript, packChunks } from './scripts/library-pack.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const LIBRARY = path.join(ROOT, 'public/patterns/index.json');
// 首页图纸轨道摆哪几张（两个渠道共用）
const RAIL_PICKS = JSON.parse(readFileSync(path.join(ROOT, 'src/ui/homeRail.json'), 'utf8')) as RailPicks;

// ---------- 网站版 ----------

// 仅本地开发，不会被打包发布：
// - 出图测试台读本机的测试图：默认 test-images/（不进仓库），可以用 DOUDOU_TEST_IMAGES 指到别的文件夹
// - 设了 DOUDOU_LIBRARY（一份图纸库 json 的路径）就用它代替 public/patterns/index.json，方便预览还没上线的图纸；
//   原图（patterns/refs/<文件名>）也从那份 json 旁边的 refs/ 文件夹读
function localDev(): Plugin {
  return {
    name: 'local-dev-files',
    apply: 'serve',
    configureServer(server) {
      const library = process.env.DOUDOU_LIBRARY;
      if (library) {
        server.middlewares.use('/patterns/index.json', (_req, res, next) => {
          readFile(path.resolve(library), (err, body) => {
            if (err) return next();
            res.setHeader('Content-Type', 'application/json');
            res.end(body);
          });
        });
        const types: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };
        server.middlewares.use('/patterns/refs/', (req, res, next) => {
          // 只认一个文件名（和网站读图纸库时的规则一样），带路径的不认
          const name = decodeURIComponent((req.url ?? '').split('?')[0]).replace(/^\//, '');
          const ext = /^[a-z0-9][a-z0-9-]{0,54}\.(png|jpe?g|webp)$/.exec(name)?.[1];
          if (!ext) return next();
          readFile(path.join(path.dirname(path.resolve(library)), 'refs', name), (err, body) => {
            if (err) return next();
            res.setHeader('Content-Type', types[ext]);
            res.end(body);
          });
        });
      }
      server.middlewares.use('/test-images/', (req, res, next) => {
        const name = path.basename(decodeURIComponent((req.url ?? '').split('?')[0]));
        readFile(path.resolve(process.env.DOUDOU_TEST_IMAGES ?? 'test-images', name), (err, body) => {
          if (err) return next();
          res.setHeader('Content-Type', 'image/png');
          res.end(body);
        });
      });
    },
  };
}

// 防闪烁：页面渲染前就按存过的主题（没存过就跟系统）给 <html> 加上 dark，首屏不会先白后黑
const THEME_BOOT = "try{var t=localStorage.getItem('bead-theme');if(t?t==='dark':matchMedia('(prefers-color-scheme: dark)').matches)document.documentElement.classList.add('dark')}catch(e){}";
// 打不开时马上说一句（index.html 里那句提示本来要等 8 秒）：浏览器不认模块脚本，或者启动脚本没下到、一跑就报错，
// 而页面还停在转圈，就给 <html> 加 boot-failed。写成 ES5，老浏览器也跑得了
const BOOT_GUARD = "(function(){var d=document;function f(){var r=d.getElementById('root');if(r&&r.querySelector('.boot'))d.documentElement.className+=' boot-failed'}if(!('noModule' in HTMLScriptElement.prototype)){d.addEventListener('DOMContentLoaded',f);return}addEventListener('error',function(e){var t=e.target;if(t===window||(t&&t.tagName==='SCRIPT'))f()},true)})()";
const sha256 = (code: string) => `'sha256-${createHash('sha256').update(code).digest('base64')}'`;
const THEME_BOOT_HASH = sha256(THEME_BOOT);
const BOOT_GUARD_HASH = sha256(BOOT_GUARD);
function themeBoot(): Plugin {
  return {
    name: 'theme-boot',
    transformIndexHtml: () => [
      { tag: 'script', children: BOOT_GUARD, injectTo: 'head-prepend' },
      { tag: 'script', children: THEME_BOOT, injectTo: 'head-prepend' },
    ],
  };
}

// 首页图纸轨道用的那一小份图纸（patterns/home.json）：从图纸库里挑出几十张，首页不用为它读整份图纸库（挑法见 scripts/home-rail.mjs）。
// 正式构建时写进产物；开发服务器上现挑（用了 DOUDOU_LIBRARY 就从那份里挑）
function homeRailFile(): Plugin {
  const build = (file: string) => JSON.stringify(pickHomeRail(JSON.parse(readFileSync(file, 'utf8')), RAIL_PICKS));
  return {
    name: 'home-rail-file',
    configureServer(server) {
      server.middlewares.use('/patterns/home.json', (_req, res, next) => {
        try {
          const body = build(process.env.DOUDOU_LIBRARY ? path.resolve(process.env.DOUDOU_LIBRARY) : LIBRARY);
          res.setHeader('Content-Type', 'application/json');
          res.end(body);
        } catch {
          next(); // 读不出来就当没有这个文件，页面会退回去读整份图纸库
        }
      });
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'patterns/home.json', source: build(LIBRARY) });
    },
  };
}

// 给搜索引擎和分享卡片看的标签（只加在网站版的正式构建里）：canonical、Open Graph、Twitter 卡片、结构化数据，另出 robots.txt 和 sitemap.xml。
// 这些都要写完整网址。网址从哪来：SITE_URL（自己的域名时设它）；没设而在 GitHub Actions 里构建，就按「<账号>.github.io + BASE_PATH」拼（fork 之后不用改）；
// 两样都没有（本地构建）就不写带网址的那几项。文字只写事实，用的就是 index.html 的 title 和 description
const SITE_NAME = 'DouDou';
// 标题和描述只写在 index.html 里，这里读出来用，两处不会写岔
const INDEX_HTML = readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const SITE_TITLE = /<title>([^<]+)<\/title>/.exec(INDEX_HTML)?.[1] ?? SITE_NAME;
const SITE_DESC = /<meta name="description" content="([^"]+)"/.exec(INDEX_HTML)?.[1] ?? '';
const REPO_URL = 'https://github.com/zlgan-spec/doudou-pindou';
function siteUrl(): string | null {
  const set = process.env.SITE_URL;
  if (set) return /^https:\/\/[^\s"<>]+$/.test(set) ? set.replace(/\/*$/, '/') : null;
  const owner = (process.env.GITHUB_REPOSITORY ?? '').split('/')[0];
  const base = process.env.BASE_PATH ?? '/';
  return process.env.GITHUB_ACTIONS && /^[A-Za-z0-9-]+$/.test(owner) && /^\/[\w./-]*$/.test(base) ? `https://${owner.toLowerCase()}.github.io${base.replace(/\/*$/, '/')}` : null;
}
/** 结构化数据（schema.org）。是数据不是脚本，但 CSP 检查按内联脚本算，哈希一并放行 */
const jsonLd = (url: string | null) => JSON.stringify({
  '@context': 'https://schema.org',
  '@type': 'WebApplication',
  name: SITE_TITLE,
  ...(url ? { url, image: `${url}og.png` } : {}),
  description: SITE_DESC,
  applicationCategory: 'DesignApplication',
  operatingSystem: 'Web',
  inLanguage: 'zh-CN',
  isAccessibleForFree: true,
  offers: { '@type': 'Offer', price: '0', priceCurrency: 'CNY' },
  license: 'https://opensource.org/license/mit',
  sameAs: [REPO_URL],
});
function seoTags(): Plugin {
  const url = siteUrl();
  const meta = (key: 'name' | 'property', id: string, content: string) => ({ tag: 'meta', attrs: { [key]: id, content }, injectTo: 'head' as const });
  return {
    name: 'seo-tags',
    apply: 'build',
    transformIndexHtml: () => [
      ...(url ? [{ tag: 'link', attrs: { rel: 'canonical', href: url }, injectTo: 'head' as const }] : []),
      meta('property', 'og:type', 'website'),
      meta('property', 'og:site_name', SITE_NAME),
      meta('property', 'og:locale', 'zh_CN'),
      meta('property', 'og:title', SITE_TITLE),
      meta('property', 'og:description', SITE_DESC),
      ...(url ? [
        meta('property', 'og:url', url),
        meta('property', 'og:image', `${url}og.png`),
        meta('property', 'og:image:width', '1200'),
        meta('property', 'og:image:height', '630'),
        meta('property', 'og:image:alt', SITE_TITLE),
        meta('name', 'twitter:image', `${url}og.png`),
      ] : []),
      meta('name', 'twitter:card', url ? 'summary_large_image' : 'summary'),
      meta('name', 'twitter:title', SITE_TITLE),
      meta('name', 'twitter:description', SITE_DESC),
      { tag: 'script', attrs: { type: 'application/ld+json' }, children: jsonLd(url), injectTo: 'head' as const },
    ],
    generateBundle() {
      // 全站只有一个入口页（别的页面是 # 后面的路由，搜索引擎不单独收）
      this.emitFile({ type: 'asset', fileName: 'robots.txt', source: `User-agent: *\nAllow: /\n${url ? `\nSitemap: ${url}sitemap.xml\n` : ''}` });
      if (url) this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>${url}</loc></url>\n</urlset>\n` });
    },
  };
}

// 只加在正式构建里（开发服务器有内联脚本，加了会被拦）：内容安全策略 + 引用来源策略。
// 所有资源都从本站加载；抠图模型的 wasm 要 'wasm-unsafe-eval'，HEIC 解码库用了 new Function 和 blob worker，
// 所以还要 'unsafe-eval' 和 worker-src blob:（不支持 HEIC 原生解码的浏览器才会用到它）
const CSP = [
  "default-src 'self'",
  `script-src 'self' ${THEME_BOOT_HASH} ${BOOT_GUARD_HASH} ${sha256(jsonLd(siteUrl()))} 'wasm-unsafe-eval' 'unsafe-eval'`, // 哈希放行的只有两段内联脚本（防闪烁、启动守卫）和结构化数据那一段
  "worker-src 'self' blob:",
  "connect-src 'self' data: blob:",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
].join('; ');
function securityHeaders(): Plugin {
  return {
    name: 'security-meta',
    apply: 'build',
    transformIndexHtml: () => [
      { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP }, injectTo: 'head-prepend' },
      { tag: 'meta', attrs: { name: 'referrer', content: 'strict-origin-when-cross-origin' }, injectTo: 'head-prepend' },
    ],
  };
}

// ---------- 小红书小工具版 ----------
// 容器要求（见官方 Skill minitool-zip-builder）：资源全用相对路径；不能联网；不能有内联 <script>、type="module"、import/export，
// 只能是经典脚本；JS 转译到 ES2017 / Chrome 61，CSS 也按 Chrome 61 降级；不能带 source map 和构建配置

// Only these reviewed Stardew IDs are included in addition to original work.
const stardewIds = new Set<string>(JSON.parse(readFileSync(path.join(ROOT, 'scripts/xhs-stardew-ids.json'), 'utf8')));
const ownWork = (source: string) => source.startsWith('AI 原创') || source === '原创';
const includeInXhs = (p: Record<string, unknown>) =>
  (p.author === 'DouDou' && ownWork(String(p.source)))
  || (stardewIds.has(String(p.id)) && p.author === '' && p.source === '星露谷物语');


// 图纸库带进包里（容器禁 fetch）：从 public/patterns/index.json 只取作者 DouDou、出处以「AI 原创」开头（可以带「· 参考某某」）或就是「原创」的图纸，另收明确 ID 清单内的星露谷物语图纸（保留作者与出处），不带外链字段；
// 原图字段保留，文件名换成 .jpg（包有大小上限，原图压成小 JPG 放进包里，见 xhsPublic）；系列只留还有图纸的。规则改了要同步 CONTRIBUTING.md。
// 图纸本身不打进启动脚本（原样打进去启动脚本有 8 MB 多，平台建议单个文本文件 2 MiB 以内）：换成紧凑写法、分成几段，各放一个只有一句话的经典脚本
// （library-1-<哈希>.js……，排在启动脚本前面，打包见 scripts/library-pack.mjs、解开见 src/ui/libraryPack.ts），用到时才解开。启动脚本里只留系列清单、段数和首页要摆的那几张的 id
const LIBRARY_ID = 'virtual:library-data';
const XHS_CHUNK_BYTES = 1.5 * 1024 * 1024; // 每段的文字不超过这么多：加上引号转义，脚本文件仍在 2 MiB 以内
let xhsLibraryMemo: { head: string; files: Array<{ fileName: string; source: string }> } | null = null;
function xhsLibrary() {
  if (xhsLibraryMemo) return xhsLibraryMemo;
  const src = JSON.parse(readFileSync(LIBRARY, 'utf8')) as {
    v: unknown; series: Array<{ id: string }>; patterns: Array<Record<string, unknown>>;
  };
  const patterns = src.patterns
    .filter(includeInXhs)
    .map(({ link: _link, ...p }) => { void _link; return typeof p.ref === 'string' ? { ...p, ref: p.ref.replace(/\.(png|jpe?g|webp)$/, '.jpg') } : p; });
  const used = new Set(patterns.map(p => p.series));
  const series = src.series.filter(s => used.has(s.id));
  const files = packChunks(patterns, XHS_CHUNK_BYTES).map((text, i) => {
    const source = chunkScript(text);
    return { fileName: `library-${i + 1}-${createHash('sha256').update(source).digest('hex').slice(0, 8)}.js`, source };
  });
  const rail = pickHomeRail({ series, patterns }, RAIL_PICKS);
  const home = rail && { series: rail.series, head: rail.head, tail: rail.tail, ids: rail.patterns.map(p => p.id) };
  return (xhsLibraryMemo = { head: JSON.stringify({ v: src.v, series, chunks: files.length, home }), files });
}
function libraryData(): Plugin {
  return {
    name: 'xhs-library-data',
    resolveId: id => (id === LIBRARY_ID ? `\0${LIBRARY_ID}` : null),
    load(id) {
      if (id !== `\0${LIBRARY_ID}`) return null;
      return `export default ${xhsLibrary().head};`;
    },
    generateBundle() {
      for (const f of xhsLibrary().files) this.emitFile({ type: 'asset', fileName: f.fileName, source: f.source });
    },
  };
}

// Vite 总会输出 <script type="module" crossorigin>：改成放在 body 末尾的经典脚本（IIFE 立即执行，要等 #root 已经在页面里）。
// 带图纸库的那几个脚本排在它前面（启动脚本跑起来时图纸已经在了）。顺手把网站版的 viewport / 图标 / 描述换成小工具要的
function xhsHtml(): Plugin {
  return {
    name: 'xhs-html',
    apply: 'build',
    enforce: 'post',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        const tags: string[] = xhsLibrary().files.map(f => `    <script src="./${f.fileName}"></script>`);
        let out = html.replace(/\s*<script\b[^>]*\bsrc="([^"]+)"[^>]*><\/script>/g, (_m, src: string) => {
          tags.push(`    <script src="${src}"></script>`);
          return '';
        });
        out = out.replace(/\s+crossorigin(?=[\s>])/g, '');
        out = out.replace(/<meta name="viewport"[^>]*>/, '<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover" />');
        out = out.replace(/\s*<meta name="description"[^>]*>/, '').replace(/\s*<link rel="icon"[^>]*>/, '').replace(/\s*<!--[^>]*-->\s*<noscript>[\s\S]*?<\/noscript>/, '');
        // 打不开时的那句提示：小工具里刷新不了、也换不了浏览器
        if (!/<p class="boot-late">[^<]*<a href="">[^<]*<\/a>[^<]*<\/p>/.test(out)) throw new Error('index.html 里没找到 boot-late 提示');
        out = out.replace(/<p class="boot-late">[^<]*<a href="">[^<]*<\/a>[^<]*<\/p>/, '<p class="boot-late">打不开？关掉重开试试，或把小红书更新到最新版。</p>');
        return out.replace('</body>', `${tags.join('\n')}\n  </body>`);
      },
    },
  };
}

// public/ 里网站版才用的东西（抠图模型、图纸库 json、图标）不进小工具包：关掉 publicDir，只把字体和原图拷过去
// 原图：小工具里用到的图纸的原图，用 macOS 自带的 sips 压成长边 360 的 JPG（质量 80），放在 patterns/refs/，拿去改时编辑器里能开原图对照
function xhsPublic(): Plugin {
  let outDir = path.join(ROOT, 'dist-xhs');
  return {
    name: 'xhs-public',
    apply: 'build',
    configResolved(config) { outDir = path.resolve(config.root, config.build.outDir); }, // 跟着 --outDir 走，不写死 dist-xhs
    closeBundle() {
      // 只拷字体文件本身；许可全文 OFL.txt 不在容器允许的文件类型里，协议页里已经带了全文
      cpSync(path.join(ROOT, 'public/fonts'), path.join(outDir, 'fonts'), { recursive: true, filter: src => !src.endsWith('.txt') });
      const src = JSON.parse(readFileSync(LIBRARY, 'utf8')) as { patterns: Array<Record<string, unknown>> };
      const refs = new Set(src.patterns
        .filter(p => includeInXhs(p) && typeof p.ref === 'string')
        .map(p => p.ref as string));
      const out = path.join(outDir, 'patterns/refs');
      mkdirSync(out, { recursive: true });
      for (const name of refs) {
        if (!/^[a-z0-9][a-z0-9-]{0,54}\.(png|jpe?g|webp)$/.test(name)) throw new Error(`原图文件名不对：${name}`);
        const to = path.join(out, name.replace(/\.(png|jpe?g|webp)$/, '.jpg'));
        execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '80', '-Z', '360', path.join(ROOT, 'public/patterns/refs', name), '--out', to], { stdio: 'ignore' });
      }
    },
  };
}

// 构建后的 CSS 补 Chrome 61 回退写法（见 scripts/compat-css.mjs）
function cssCompat(): Plugin {
  return {
    name: 'xhs-css-compat',
    apply: 'build',
    writeBundle(opts, bundle) {
      for (const name of Object.keys(bundle)) {
        if (!name.endsWith('.css')) continue;
        const file = path.join(opts.dir ?? 'dist-xhs', name);
        writeFileSync(file, compatCss(readFileSync(file, 'utf8')));
      }
    },
  };
}

export default defineConfig(({ mode }) => {
  const xhs = mode === 'xhs';
  return {
    // GitHub Pages 项目页部署在 /doudou-pindou/ 下，本地开发用根路径；小工具 zip 里全是相对路径
    base: xhs ? './' : process.env.BASE_PATH ?? '/',
    resolve: {
      alias: { '@platform': path.join(ROOT, xhs ? 'src/platform/xhs/index.ts' : 'src/platform/web/index.ts') },
    },
    publicDir: xhs ? false : 'public',
    plugins: xhs ? [react(), libraryData(), xhsHtml(), xhsPublic(), cssCompat()] : [react(), localDev(), homeRailFile(), themeBoot(), seoTags(), securityHeaders()],
    worker: { format: 'es' },
    optimizeDeps: { exclude: ['onnxruntime-web'] },
    build: xhs
      ? {
          outDir: 'dist-xhs',
          // 启动脚本和样式表放包的根目录，不放 assets/：平台（客户端 9.53.3+）会把 assets/ 里的文件改成按需取回、不保证离线可用，
          // 官方要求入口 JS / CSS 放在 assets/ 之外
          assetsDir: '',
          target: ['es2017', 'chrome61'],
          // 安卓按 Chrome 61 降级；带上 safari16 是为了留住 iOS 还要的 -webkit- 前缀（user-select 等），只按 chrome61 会被去掉
          cssTarget: ['chrome61', 'safari16'],
          sourcemap: false,
          modulePreload: false,
          cssCodeSplit: false,
          assetsInlineLimit: 0,
          rolldownOptions: { output: { format: 'iife', codeSplitting: false } },
        }
      : {},
    // 测试只跑本仓库自己的，不进本地工具目录
    // 有几条测试要读整份图纸库，机器忙的时候 5 秒不够
    test: { testTimeout: 20000, exclude: ['**/node_modules/**', '**/dist/**', '**/dist-xhs/**', '.claude/**'] },
  };
});
