// 小工具包里的图纸库换成紧凑写法、分段、包成脚本（vite.config.ts 在构建时用）。解开的那一半在 src/ui/libraryPack.ts，
// 两边的符号表要一样（tests/library-pack.test.ts 拿整份图纸库打包再解开，逐张核对）。
// 写法：格子（rows）接成一串，同一个字符连着出现 3 次以上的写成「字符 + 次数」；卡片遮罩（cardMask，一串 0 / 1）写成每段的长度。

/** 次数 3–18 各用一个符号；19 以上写成 ~ 加两位 62 进制。符号都不是格子会用到的字符（. 0-9 a-z A-Z），也避开引号、反斜杠和容易被当成别的东西的 @ / ? < > $ - _ */
const SHORT = '!#%()+,:;[]^{|} ';
const B62 = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
const LONG = '~';
const SHORT_MIN = 3, LONG_MIN = SHORT_MIN + SHORT.length, LONG_MAX = LONG_MIN + 62 * 62 - 1;
const CELL = /^[.0-9a-zA-Z]*$/;
/** 脚本把文字放进 window 上的这个数组 */
const LIBRARY_GLOBAL = '__doudouLibrary';

function packRuns(s) {
  let out = '';
  for (let i = 0; i < s.length;) {
    const c = s[i];
    let n = 1;
    while (i + n < s.length && s[i + n] === c) n++;
    i += n;
    while (n >= LONG_MIN) {
      const k = Math.min(n, LONG_MAX) - LONG_MIN;
      out += c + LONG + B62[Math.floor(k / 62)] + B62[k % 62];
      n -= k + LONG_MIN;
    }
    out += n >= SHORT_MIN ? c + SHORT[n - SHORT_MIN] : c.repeat(n);
  }
  return out;
}

/** 0 / 1 串 → 每段的长度（36 进制，逗号隔开），第一段是 0 的个数（开头就是 1 时写 0） */
function packBits(s) {
  const runs = [];
  let cur = '0', n = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === cur) { n++; continue; }
    runs.push(n.toString(36));
    cur = s[i];
    n = 1;
  }
  runs.push(n.toString(36));
  return runs.join(',');
}

const rect = (rows, test) =>
  Array.isArray(rows) && rows.length > 0 && rows.every(r => typeof r === 'string' && r.length > 0 && r.length === rows[0].length && test.test(r));

/**
 * 一张图纸换成紧凑写法：rows → w（宽）+ r，cardMask → m，其余字段原样。
 * 格子不是整齐的一块（行不一样长、有别的字符）、遮罩和格子对不上，就原样留着：读库时本来就会跳过这样的条目，这里不替它改
 */
export function packPattern(p) {
  const { rows, cardMask, ...rest } = p;
  if (!rect(rows, CELL) || 'w' in p || 'r' in p || 'm' in p) return p;
  const w = rows[0].length;
  const out = { ...rest, w, r: packRuns(rows.join('')) };
  if (cardMask !== undefined) {
    if (!rect(cardMask, /^[01]*$/) || cardMask.length !== rows.length || cardMask[0].length !== w) return p;
    out.m = packBits(cardMask.join(''));
  }
  return out;
}

/** 整份图纸分成几段文字（每段是一个 JSON 数组），每段不超过 maxBytes 字节（一张图纸自己就超了的单独一段） */
export function packChunks(patterns, maxBytes) {
  const chunks = [];
  let cur = [], size = 2;
  for (const p of patterns) {
    const text = JSON.stringify(packPattern(p));
    const n = Buffer.byteLength(text) + 1;
    if (cur.length && size + n > maxBytes) { chunks.push(`[${cur.join(',')}]`); cur = []; size = 2; }
    cur.push(text);
    size += n;
  }
  if (cur.length) chunks.push(`[${cur.join(',')}]`);
  return chunks;
}

/** 一段文字包成一个经典脚本：只有一句话，把这段文字放进 window 上的那个数组，等页面来取 */
export function chunkScript(text) {
  // U+2028 / U+2029 在老内核的字符串字面量里算换行，会让整个脚本解析失败
  const literal = JSON.stringify(text).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  return `(window.${LIBRARY_GLOBAL}=window.${LIBRARY_GLOBAL}||[]).push(${literal});\n`;
}
