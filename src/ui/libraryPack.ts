// 图纸库的紧凑写法（小工具版用）：图纸不打进启动脚本，另放几个只有一句话的经典脚本（library-1-<哈希>.js……，各自把一段文字放进 window.__doudouLibrary），
// 启动时只是读进几段文字，用到时才解开。容器里不能联网读文件，所以用脚本带；平台建议单个文本文件 2 MiB 以内，所以分段。
// 格子原样写进去有 8 MB 多，所以换了写法：格子（rows）接成一串，同一个字符连着出现 3 次以上的写成「字符 + 次数」（字段 w = 宽、r = 这一串）；
// 卡片遮罩（cardMask，一串 0 / 1）写成每段的长度（字段 m）。读库时（library.ts）直接从这种写法读出格子，不用先换回去。
// 这里是读的那一半；打包的那一半在 scripts/library-pack.mjs（构建时用），两边的符号表要一样。
// 换回去和 public/patterns/index.json 里的写法一字不差，读出来的图纸库也一样（tests/library-pack.test.ts 对着整份图纸库核对）。

type Raw = Record<string, unknown>;

/** 次数 3–18 各用一个符号；19 以上写成 ~ 加两位 62 进制（和 scripts/library-pack.mjs 一样） */
const SHORT = '!#%()+,:;[]^{|} ';
const B62 = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
const LONG = '~';
const SHORT_MIN = 3, LONG_MIN = SHORT_MIN + SHORT.length;
/** 脚本把文字放进 window 上的这个数组 */
export const LIBRARY_GLOBAL = '__doudouLibrary';

// 按字符编码查：这个字符是不是次数符号、表示几次（0 = 不是）；62 进制的一位是几（255 = 不是）。
// 一千张图纸有两百多万个字符要过一遍，逐个到 SHORT 里找太慢
const RUN = new Uint8Array(128);
for (let i = 0; i < SHORT.length; i++) RUN[SHORT.charCodeAt(i)] = i + SHORT_MIN;
const DIGIT = new Uint8Array(128).fill(255);
for (let i = 0; i < B62.length; i++) DIGIT[B62.charCodeAt(i)] = i;
const LONG_CODE = LONG.charCodeAt(0);
/** 第 i 个字符后面跟着的次数：没有次数符号是 1，写坏了是 0。长次数（~ 加两位）占 3 个字符 */
function runAt(s: string, i: number): number {
  const mark = s.charCodeAt(i + 1);
  if (mark !== LONG_CODE) return mark < 128 && RUN[mark] ? RUN[mark] : 1;
  const hi = s.charCodeAt(i + 2), lo = s.charCodeAt(i + 3);
  return hi < 128 && lo < 128 && DIGIT[hi] < 62 && DIGIT[lo] < 62 ? DIGIT[hi] * 62 + DIGIT[lo] + LONG_MIN : 0;
}
const skip = (n: number) => (n >= LONG_MIN ? 3 : n >= SHORT_MIN ? 1 : 0);

function unpackRuns(s: string): string {
  let out = '', from = 0; // from：还没抄过去的那段（没有重复的格子，整段照抄）从哪开始
  for (let i = 0; i < s.length; i++) {
    const n = runAt(s, i);
    if (n === 1) continue;
    out += s.slice(from, i) + s[i].repeat(n);
    i += skip(n);
    from = i + 1;
  }
  return out + s.slice(from);
}

/**
 * 从紧凑写法直接读出格子：table 按字符编码给出每个格子字符对应的值（没列的字符不认）。
 * 有不认的字符、写法不对、格子数超过 max 都返回 null
 */
export function cellsFromRuns<T>(s: string, table: ReadonlyArray<T | undefined>, max: number): T[] | null {
  const len = s.length;
  // 先过一遍数出一共多少格（顺便查写法），再一次要够地方往里填：一格格往后加，四百多万格要多花几十毫秒
  let total = 0, afterCell = false;
  for (let i = 0; i < len; i++) {
    const c = s.charCodeAt(i);
    const short = c < 128 ? RUN[c] : 0;
    if (short) {
      if (!afterCell) return null;
      total += short - 1;
      afterCell = false;
    } else if (c === LONG_CODE) {
      const hi = s.charCodeAt(i + 1), lo = s.charCodeAt(i + 2);
      if (!afterCell || !(hi < 128 && lo < 128) || DIGIT[hi] > 61 || DIGIT[lo] > 61) return null;
      total += DIGIT[hi] * 62 + DIGIT[lo] + LONG_MIN - 1;
      i += 2;
      afterCell = false;
    } else {
      if (table[c] === undefined) return null;
      total++;
      afterCell = true;
    }
    if (total > max) return null;
  }
  const out = new Array<T>(total);
  let at = 0, cell = undefined as T;
  for (let i = 0; i < len; i++) {
    const c = s.charCodeAt(i);
    const short = RUN[c];
    if (short) {
      for (const end = at + short - 1; at < end; at++) out[at] = cell;
    } else if (c === LONG_CODE) {
      for (const end = at + DIGIT[s.charCodeAt(i + 1)] * 62 + DIGIT[s.charCodeAt(i + 2)] + LONG_MIN - 1; at < end; at++) out[at] = cell;
      i += 2;
    } else {
      out[at++] = cell = table[c] as T;
    }
  }
  return out;
}

/** 遮罩的紧凑写法（每段的长度，36 进制，第一段是 0）换回一行行的 0 / 1。写坏了、行数超过 maxRows 返回空的 */
export function unpackMask(m: string, w: number, maxRows = 200): string[] {
  const whole = ['0'.repeat(w), '1'.repeat(w)];
  const rows: string[] = [];
  let row = '', bit = 0;
  for (const run of m.split(',')) {
    let n = parseInt(run, 36);
    if (!(n >= 0)) return [];
    while (n > 0) {
      const take = Math.min(n, w - row.length);
      row = take === w ? whole[bit] : row + whole[bit].slice(0, take); // 整行都是同一个数的最多：直接用现成的那一行
      n -= take;
      if (row.length === w) { rows.push(row); row = ''; }
      if (rows.length > maxRows) return [];
    }
    bit ^= 1;
  }
  if (row) rows.push(row);
  return rows;
}

const cut = (s: string, w: number): string[] => {
  const rows: string[] = [];
  for (let i = 0; i < s.length; i += w) rows.push(s.slice(i, i + w));
  return rows;
};
/** 紧凑写法换回图纸库的写法；没换过的原样返回 */
export function unpackPattern(p: Raw): Raw {
  const { w, r, m, ...rest } = p;
  if (typeof w !== 'number' || typeof r !== 'string' || !Number.isInteger(w) || w < 1) return p;
  const out: Raw = { ...rest, rows: cut(unpackRuns(r), w) };
  if (typeof m === 'string') out.cardMask = unpackMask(m, w, Infinity);
  return out;
}

/** 把脚本带进来的几段读成图纸（还是紧凑写法）。段数和构建时记下的对不上（有脚本没读到）或读不出来返回 null */
export function parseChunks(chunks: unknown, expected: number): Raw[] | null {
  if (!Array.isArray(chunks) || chunks.length !== expected) return null;
  const out: Raw[] = [];
  try {
    for (const text of chunks) {
      const list: unknown = JSON.parse(String(text));
      if (!Array.isArray(list)) return null;
      for (const p of list as Raw[]) out.push(p);
    }
  } catch {
    return null;
  }
  return out;
}
