// 发版前的一条命令：npm run check:publish
// 依次：测试 → 类型检查（两个渠道）→ 两个渠道的构建 → 依赖漏洞 → 图纸库指纹 → 文字扫描（被 git 跟踪的文件、dist/、dist-xhs/）
// → 小工具包检查 → 老内核兼容检查（有 scripts/check-compat.mjs 才跑）。
// 一步不过接着跑后面的，最后一起列出来；有任何一步不过，退出码是 1。
// 文字扫描的通用规则每次都跑；设了 DOUDOU_SCAN_RULES（自己的规则，格式见 scripts/scan.mjs）就一并用上。
//   npm run check:publish -- --skip-build    不重新构建，直接查已有的 dist/ 和 dist-xhs/
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LIBRARY_FILE, LOCK_FILE, compare, explain } from './library-lock.mjs';
import { COMMON_RULES, checkMinitool, filesUnder, formatHits, loadAllow, loadRules, scanFiles, trackedFiles } from './scan.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const flags = process.argv.slice(2);
const unknown = flags.filter(f => f !== '--skip-build');
if (unknown.length) {
  console.error(`不认识的参数：${unknown.join(' ')}`);
  process.exit(1);
}
const skipBuild = flags.includes('--skip-build');

const results = [];
/** 跑一步；check 返回空串算过，返回文字就是没过的原因 */
function step(name, check) {
  process.stdout.write(`· ${name} … `);
  let problem;
  try { problem = check(); } catch (e) { problem = String(e && e.message || e); }
  console.log(problem ? '没过' : '通过');
  results.push({ name, problem });
}
/** 跑一条命令；没过的时候带上输出的最后 40 行 */
function run(cmd, args) {
  const r = spawnSync(cmd, args, { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (r.status === 0) return '';
  const tail = `${r.stdout ?? ''}${r.stderr ?? ''}`.trimEnd().split('\n').slice(-40).join('\n');
  return `${cmd} ${args.join(' ')} 退出码 ${r.status ?? r.signal}\n${tail}`;
}

step('测试', () => run('npm', ['test']));
step('类型检查（网站版、小工具版）', () => run('npm', ['run', 'typecheck']));
if (skipBuild) {
  console.log('· 构建 … 跳过（--skip-build），查的是已有的 dist/ 和 dist-xhs/');
} else {
  step('构建网站版', () => run('npm', ['run', 'build']));
  step('构建小工具版', () => run('npm', ['run', 'build:xhs']));
}
step('依赖漏洞（npm audit，high 及以上）', () => run('npm', ['audit', '--audit-level=high']));

step('图纸库指纹', () => {
  const diff = compare(JSON.parse(readFileSync(LOCK_FILE, 'utf8')), JSON.parse(readFileSync(LIBRARY_FILE, 'utf8')));
  return explain(diff) || (diff.added.length ? `有 ${diff.added.length} 张新图纸还没记指纹：跑 npm run library:lock，和图纸库一起提交` : '');
});

const extraPath = process.env.DOUDOU_SCAN_RULES;
const extra = extraPath ? loadRules(extraPath) : { rules: [], allow: [] };
const allowFile = path.join(root, 'scripts/scan-allow.json');
const allow = [...(existsSync(allowFile) ? loadAllow(allowFile) : []), ...extra.allow];
const rules = [...COMMON_RULES, ...extra.rules];
const report = hits => (hits.length ? `${hits.length} 处命中（规则、位置、上下文指纹；不显示内容）：\n${formatHits(hits)}` : '');
const built = dir => (existsSync(path.join(root, dir, 'index.html')) ? '' : `没有 ${dir}/：先构建，或者去掉 --skip-build`);

step(`文字扫描：被 git 跟踪的文件（${rules.length} 条规则）`, () => report(scanFiles(root, trackedFiles(root), rules, allow)));
step('文字扫描：dist/', () => built('dist') || report(scanFiles(root, filesUnder(root, 'dist'), rules, allow)));
step('小工具包检查：dist-xhs/（文件类型、别的渠道的代码、文字扫描）', () => {
  if (built('dist-xhs')) return built('dist-xhs');
  const r = checkMinitool(root, 'dist-xhs', extra.rules, allow);
  return [...r.problems, report(r.hits)].filter(Boolean).join('\n');
});
if (existsSync(path.join(root, 'scripts/check-compat.mjs'))) step('老内核兼容检查', () => run('node', ['scripts/check-compat.mjs']));

const failed = results.filter(r => r.problem);
console.log(`\n${failed.length ? `没过 ${failed.length} 项` : '全部通过'}（共 ${results.length} 项）${extraPath ? `，用了自己的扫描规则 ${extra.rules.length} 条` : '。没有设 DOUDOU_SCAN_RULES，只跑了通用规则'}`);
for (const r of failed) console.log(`\n✗ ${r.name}\n${r.problem}`);
process.exit(failed.length ? 1 : 0);
