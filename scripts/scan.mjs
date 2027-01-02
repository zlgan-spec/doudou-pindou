// 发布前的文字扫描：密钥、邮箱、本机路径、source map。打小工具包（pack-xhs.mjs）和发版检查（check-publish.mjs）共用这一份。
// 报告只写「哪条规则、哪个文件、第几行第几列、上下文指纹」，不打印命中的内容：命中的可能正是不该出现在屏幕和日志里的东西。
//
// 自己的规则（维护者的名字、账号这类不能写进仓库的）放仓库外面的一个 json，用 DOUDOU_SCAN_RULES 指过去：
//   [{ "id": "可省，默认用 name", "name": "…", "pattern": "正则", "flags": "i" }, …]
// 或者带豁免清单：
//   { "rules": [ …同上… ], "allow": [{ "rule": "规则 id", "file": "dist-xhs/assets/*.js", "context": "报告里的上下文指纹", "reason": "为什么不算", "date": "2026-12-31" }] }
// 豁免按「规则 + 文件 + 上下文指纹」对：file 和 context 至少写一个，file 里 * 不跨目录、** 跨目录；reason 和 date 必填。
// 通用规则的豁免在 scripts/scan-allow.json，格式一样。
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { openSync, readSync, closeSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const rule = (id, name, re) => ({ id, name, re });

// 规则本身也在被扫的文件里：正则的写法不会命中自己，实在避不开的（source map）拆开拼
export const COMMON_RULES = [
  rule('aws-key', 'AWS 密钥', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/), // 只有大写；不加 i，否则图纸行里的小写 akia… 会误报
  rule('github-token', 'GitHub 令牌', /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{22,})\b/),
  rule('slack-token', 'Slack 令牌', /\bxox[abposr]-[A-Za-z0-9-]{10,}/),
  rule('slack-webhook', 'Slack 回调地址', /hooks\.slack\.com\/services\/[A-Za-z0-9/]{20,}/),
  rule('google-key', 'Google API 密钥', /\bAIza[0-9A-Za-z_-]{35}\b/),
  rule('sk-key', '模型服务密钥', /\bsk-[A-Za-z0-9_-]{20,}\b/),
  rule('bearer', 'Bearer 令牌', /\bBearer\s+[A-Za-z0-9._~+/-]{20,}/i), // 不分大小写：请求头常写成小写的 authorization: bearer …
  rule('private-key', '私钥', /-----BEGIN [A-Z ]*PRIVATE KEY/),
  rule('secret-assign', '写死的密码 / 令牌', /\b(?:pass(?:word|wd)?|pwd|secret|token|api[_-]?key|access[_-]?key)["']?\s*[:=]\s*["'`][^"'`\s]{8,}["'`]/i),
  rule('secret-param', '网址里的令牌', /[?&][\w-]*(?:token|secret|password|api[_-]?key)=[\w%+/=-]{8,}/i),
  rule('email', '邮箱', /(?<![\w.+-])[\w.+-]{1,64}@[\w-]+(?:\.[\w-]+)*\.(?:com|cn|net|org|io|dev|me|co|ai|app|edu|gov|info|xyz|top|cc)\b/i),
  rule('home-path', '本机路径', /\/Users\/[^/\s"'`<>)]+|\/home\/[\w.-]+\/|\/private\/tmp\/|\b[A-Za-z]:\\\\?Users\\/),
  rule('source-map', 'source map', new RegExp(`source${'MappingURL'}=`)),
];

const BINARY = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.woff', '.woff2', '.ttf', '.otf', '.wasm', '.onnx', '.zip', '.pdf', '.mp4']);

/** 读外面那份规则；格式不对直接报错，不能悄悄少扫 */
export function loadRules(file) {
  const raw = JSON.parse(readFileSync(file, 'utf8'));
  const list = Array.isArray(raw) ? raw : raw.rules;
  if (!Array.isArray(list)) throw new Error(`${file}：要么是规则数组，要么是 { rules, allow }`);
  const rules = list.map((r, i) => {
    if (!r || typeof r.name !== 'string' || typeof r.pattern !== 'string') throw new Error(`${file}：第 ${i + 1} 条规则缺 name 或 pattern`);
    return rule(typeof r.id === 'string' ? r.id : r.name, r.name, new RegExp(r.pattern, r.flags ?? ''));
  });
  return { rules, allow: checkAllow(Array.isArray(raw) ? [] : raw.allow ?? [], file) };
}

export function loadAllow(file) {
  return checkAllow(JSON.parse(readFileSync(file, 'utf8')), file);
}

function checkAllow(list, file) {
  if (!Array.isArray(list)) throw new Error(`${file}：豁免清单要是数组`);
  list.forEach((a, i) => {
    const where = `${file}：第 ${i + 1} 条豁免`;
    if (!a || typeof a.rule !== 'string') throw new Error(`${where}缺 rule`);
    if (typeof a.file !== 'string' && typeof a.context !== 'string') throw new Error(`${where}的 file 和 context 至少写一个`);
    if (typeof a.reason !== 'string' || !a.reason.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(a.date ?? '')) throw new Error(`${where}要写 reason 和 date（YYYY-MM-DD）`);
  });
  return list;
}

const globs = new Map();
function matchFile(glob, file) {
  let re = globs.get(glob);
  if (!re) {
    const body = glob.split('**').map(part => part.split('*').map(s => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')).join('.*');
    globs.set(glob, (re = new RegExp(`^${body}$`)));
  }
  return re.test(file);
}

/** 这一处是不是在豁免清单里 */
export function isAllowed(hit, allow) {
  return allow.some(a => (a.rule === hit.id || a.rule === hit.name)
    && (a.file === undefined || matchFile(a.file, hit.file))
    && (a.context === undefined || a.context === hit.context));
}

/** 一段文字里所有命中：每条规则每一处都报，带行、列和上下文指纹（命中的字加前后各 24 个字符，空白压成一个空格后取哈希） */
export function scanText(text, rules, file = '') {
  const hits = [];
  let starts = null;
  for (const r of rules) {
    const re = new RegExp(r.re.source, r.re.flags.includes('g') ? r.re.flags : `${r.re.flags}g`);
    for (let m = re.exec(text); m; m = re.exec(text)) {
      if (!m[0]) { re.lastIndex++; continue; }
      if (!starts) {
        starts = [0];
        for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
      }
      let lo = 0, hi = starts.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (starts[mid] <= m.index) lo = mid; else hi = mid - 1;
      }
      const around = text.slice(Math.max(0, m.index - 24), m.index + m[0].length + 24).replace(/\s+/g, ' ');
      hits.push({ id: r.id, name: r.name, file, line: lo + 1, col: m.index - starts[lo] + 1, context: createHash('sha256').update(`${r.id}\n${around}`).digest('hex').slice(0, 12) });
    }
  }
  return hits;
}

/** 是不是文字文件：按后缀排除图片、字体这些，其余的看开头有没有 0 字节 */
export function isText(file) {
  if (BINARY.has(path.extname(file).toLowerCase())) return false;
  const fd = openSync(file, 'r');
  try {
    const buf = Buffer.alloc(8000);
    const n = readSync(fd, buf, 0, buf.length, 0);
    return !buf.subarray(0, n).includes(0);
  } finally {
    closeSync(fd);
  }
}

/** 扫一批文件（相对 root 的路径），返回没被豁免的命中 */
export function scanFiles(root, files, rules, allow = []) {
  const hits = [];
  for (const f of files) {
    const full = path.join(root, f);
    if (!isText(full)) continue;
    for (const h of scanText(readFileSync(full, 'utf8'), rules, f.split(path.sep).join('/'))) if (!isAllowed(h, allow)) hits.push(h);
  }
  return hits;
}

/** 被 git 跟踪的文件 */
export function trackedFiles(root) {
  return execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\0').filter(Boolean);
}

/** dir 下的所有文件，路径相对 root */
export function filesUnder(root, dir) {
  const out = [];
  (function walk(d) {
    for (const e of readdirSync(path.join(root, d), { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p); else out.push(p);
    }
  })(dir);
  return out;
}

export function formatHits(hits) {
  return hits.map(h => `  ${h.file}:${h.line}:${h.col}  ${h.name}（${h.id}）  上下文 ${h.context}`).join('\n');
}

// ---------- 小工具包专有的检查 ----------

// 只允许官方清单里的文件类型
const MINITOOL_TYPES = new Set(['.html', '.css', '.js', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.woff', '.woff2', '.json']);
// 没把网站版的东西打进来：抠图模型、HEIC 解码、后台线程、全屏、剪贴板、外链、模块脚本
const MINITOOL_LEAKS = [
  rule('leak-cutout', '抠图模型', /onnxruntime|u2netp|\.wasm\b/i),
  rule('leak-heic', 'HEIC 解码库', /heic2any/i),
  rule('leak-worker', '后台线程', /new Worker\(/),
  rule('leak-fullscreen', '全屏接口', /requestFullscreen/),
  rule('leak-clipboard', '剪贴板', /navigator\.clipboard/),
  rule('leak-link', '外链', /href:`https?:\/\//), // 写死的 <a href="http…">（字体许可全文里的网址不算）
  rule('leak-module', '模块脚本', /<script[^>]*type="module"|\bimport\.meta\b/),
  rule('leak-secret-word', '密钥字样', /api[_-]?key|secret[_-]?key|access[_-]?token|bearer\s+[a-z0-9]|sk-[a-z0-9]{16,}/i), // 小工具里不该有任何跟密钥沾边的代码，连字样都不放
];

/**
 * 检查小工具的构建产物（root 下的 dir，一般是 dist-xhs）：文件类型、别的渠道的代码、通用规则和自己的规则。
 * 返回 { files, problems: [一句话…], hits: [命中…], rules: 规则条数 }
 */
export function checkMinitool(root, dir, extraRules = [], allow = []) {
  const files = filesUnder(root, dir);
  const problems = [];
  const bad = files.filter(f => !MINITOOL_TYPES.has(path.extname(f).toLowerCase()) || /\.map$|\.DS_Store$/.test(f));
  if (bad.length) problems.push(`不允许的文件：${bad.join(', ')}`);
  if (!files.includes(path.join(dir, 'index.html'))) problems.push(`${dir} 根目录没有 index.html`);
  const rules = [...MINITOOL_LEAKS, ...COMMON_RULES, ...extraRules];
  return { files, problems, hits: scanFiles(root, files, rules, allow), rules: rules.length };
}
