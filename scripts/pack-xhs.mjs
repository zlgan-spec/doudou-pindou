// 打小红书小工具的 zip：类型检查 + 构建（--mode xhs）→ 检查文件类型 → 检查包里没有别的渠道的代码 →
// 安全检查（密钥、本机路径、邮箱、source map，加上自己的规则）→ 压缩 dist-xhs 里的内容（index.html 在 zip 根目录）→ 检查体积。
// 用法：DOUDOU_SCAN_RULES=/path/to/rules.json npm run pack:xhs            版本号取 package.json
//      DOUDOU_SCAN_RULES=/path/to/rules.json npm run pack:xhs -- 1.4.1    指定版本号
// 自己的规则（维护者的名字、账号这类不能写进仓库的）放仓库外面，格式见 scripts/scan.mjs。没给这份规则默认不打包：
// 漏设一次环境变量，就等于这一包没查。确实没有自己的规则（比如 fork 之后自己打包），加 --no-private-rules。
// 任何一条命中就停下，不出 zip；zip 超过平台上限也不出。
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkMinitool, formatHits, loadRules } from './scan.mjs';

const MAX_ZIP_BYTES = 10 * 1024 * 1024; // 平台上限 10 MB

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist-xhs');
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const args = process.argv.slice(2);
const flags = args.filter(a => a.startsWith('--'));
const unknown = flags.filter(f => f !== '--no-private-rules');
if (unknown.length) fail(`不认识的参数：${unknown.join(' ')}`);
const version = args.find(a => !a.startsWith('--')) ?? pkg.version;
if (!/^\d+\.\d+\.\d+$/.test(version)) fail('版本号写成 1.4.0 这样');

const extraPath = process.env.DOUDOU_SCAN_RULES;
if (!extraPath && !flags.includes('--no-private-rules')) {
  fail('没有设 DOUDOU_SCAN_RULES（自己的扫描规则），不打包。\n确实没有自己的规则：npm run pack:xhs -- --no-private-rules');
}
const extra = extraPath ? loadRules(extraPath) : { rules: [], allow: [] };
console.log(extraPath ? `自己的扫描规则：${extra.rules.length} 条，豁免 ${extra.allow.length} 条` : '没有自己的扫描规则（--no-private-rules），只跑通用规则');

execFileSync('npm', ['run', 'build:xhs'], { cwd: root, stdio: 'inherit' });

const { files, problems, hits, rules } = checkMinitool(root, 'dist-xhs', extra.rules, extra.allow);
if (problems.length || hits.length) {
  fail(`检查没通过：\n${[...problems.map(p => `  ${p}`), ...(hits.length ? [`  ${hits.length} 处命中（规则、位置、上下文指纹；不显示内容）：`, formatHits(hits)] : [])].join('\n')}`);
}

// 压缩：进入 dist-xhs 压缩里面的内容，不套一层目录
const out = path.join(root, 'release', `doudou-minitool-${version}.zip`);
mkdirSync(path.dirname(out), { recursive: true });
rmSync(out, { force: true });
execFileSync('zip', ['-rX', '-q', out, '.', '-x', '*.DS_Store'], { cwd: dist });
const size = statSync(out).size;
const mb = n => (n / 1024 / 1024).toFixed(2);
if (size > MAX_ZIP_BYTES) {
  rmSync(out, { force: true });
  fail(`zip 有 ${mb(size)} MB，超过平台上限 ${mb(MAX_ZIP_BYTES)} MB，没有保留。`);
}
console.log(`\n检查通过（${files.length} 个文件，${rules} 条扫描规则）`);
console.log(`zip：${path.relative(root, out)}  ${mb(size)} MB（上限 ${mb(MAX_ZIP_BYTES)} MB）`);

function fail(message) {
  console.error(message);
  process.exit(1);
}
