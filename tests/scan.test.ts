// 发布前的文字扫描：假样本都拦得住、正常内容不误报、每一处都报、报告里不带命中的内容、豁免清单按规则 + 文件 + 上下文对。
// 这里的假密钥都是运行时拼出来的：整段写在文件里，这个文件自己就会被扫描拦下。
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { COMMON_RULES, checkMinitool, formatHits, isAllowed, loadAllow, loadRules, scanFiles, scanText, trackedFiles } from '../scripts/scan.mjs';

const j = (...parts: string[]) => parts.join('');
const SAMPLES: [string, string][] = [
  ['aws-key', j('AKIA', 'IOSFODNN7EXAMPLE')],
  ['github-token', j('ghp', '_', 'a1B2'.repeat(9))],
  ['github-token', j('github', '_pat_', '11ABCDEFG0', 'abcdefghijkl_mnop')],
  ['slack-token', j('xox', 'b-', '123456789012-abcdefghijkl')],
  ['slack-webhook', j('https://hooks.slack', '.com/services/', 'T00000000/B00000000/XXXXXXXXXXXXXXXX')],
  ['google-key', j('AIza', 'Sy', 'A'.repeat(33))],
  ['sk-key', j('sk', '-', 'a1b2c3'.repeat(4))],
  ['bearer', j('Authorization: Bear', 'er ', 'abcdefghijklmnopqrstuvwxyz012345')],
  ['private-key', j('-----BEGIN RSA PRIV', 'ATE KEY-----')],
  ['secret-assign', j('const pass', 'word = "', 'hunter2hunter2', '";')],
  ['secret-assign', j('{ "tok', 'en": "', 'abcdefgh12345', '" }')],
  ['secret-assign', j('api', '_key: \'', 'abcdefgh12345', '\'')],
  ['secret-param', j('https://example.test/item?source=web&xsec_tok', 'en=', 'ABCDEFGH12345%3D')],
  ['email', j('联系 someone.name', '@', 'example.com 即可')],
  ['home-path', j('/Us', 'ers/', 'someone/project/file.ts')],
  ['home-path', j('/ho', 'me/', 'runner/work/app')],
  ['home-path', j('C:', '\\Us', 'ers\\', 'someone')],
  ['source-map', j('//# source', 'MappingURL=', 'index.js.map')],
  // 新样本加在最后：下面有测试按位置取前面的样本
  ['bearer', j('authorization: bear', 'er ', 'abcdefghijklmnopqrstuvwxyz012345')],
  ['bearer', j('"AUTHORIZATION": "BEAR', 'ER ', 'abcdefghij.klmnopqrst-uvwxyz_012345')],
];

describe('通用规则', () => {
  it.each(SAMPLES.map(([id], i) => [id, i] as const))('假样本拦得住：%s（第 %i 个）', (id, i) => {
    expect(scanText(`前面\n${SAMPLES[i][1]}\n后面`, COMMON_RULES).map(h => h.id)).toContain(id);
  });

  it('每一类规则都有假样本', () => {
    expect([...new Set(SAMPLES.map(s => s[0]))].sort()).toEqual(COMMON_RULES.map(r => r.id).sort());
  });

  it('正常内容不误报', () => {
    const fine = [
      '{"id":"sdv-crop-03","colors":["A19","H6"],"rows":["..akiaabcdefghijklmnopqr..","0101"]}',
      '这个 token 是什么意思；password 要自己设；secret 不要写进代码',
      'const token = getToken(); const password = input.value; key: "bead-draft"',
      '"node_modules/@vitejs/plugin-react": { "version": "6.3.1" }, react@19.3.1, logo@2x.png, @media (min-width: 1px)',
      '/patterns/refs/cat.png  ./src/ui/App.tsx  ~/project  Users/ 这个词',
      'risk-assessment task-runner-with-a-very-long-name mask-image-something-long',
      'the bearer of this pattern; bearer token 要自己填；Authorization: Bearer <token>；headers.authorization = `bearer ${t}`',
    ].join('\n');
    expect(scanText(fine, COMMON_RULES)).toEqual([]);
  });
});

describe('命中怎么报', () => {
  const secret = SAMPLES[0][1];
  const text = `第一行\n  ${secret} 和 ${secret}\n\n第四行 ${secret}`;
  const hits = scanText(text, COMMON_RULES, 'a/b.txt');

  it('同一条规则命中几处报几处，带行和列', () => {
    expect(hits.map(h => [h.id, h.line, h.col])).toEqual([['aws-key', 2, 3], ['aws-key', 2, 26], ['aws-key', 4, 5]]);
  });

  it('报告里没有命中的内容本身', () => {
    expect(JSON.stringify(hits)).not.toContain(secret);
    expect(formatHits(hits)).not.toContain(secret);
    expect(formatHits(hits)).toContain('a/b.txt:2:3');
  });

  it('上下文指纹：前后文一样指纹就一样，不一样就不同', () => {
    expect(new Set(hits.map(h => h.context)).size).toBe(3);
    expect(scanText(text, COMMON_RULES, '别的文件')[0].context).toBe(hits[0].context);
  });
});

describe('豁免清单', () => {
  const hit = scanText(SAMPLES[13][1], COMMON_RULES, 'dist-xhs/assets/index-abc123.js')[0];
  const base = { reason: '测试', date: '2026-12-31' };

  it('按规则 + 文件 + 上下文对，三样都对上才放行', () => {
    expect(hit.id).toBe('email');
    expect(isAllowed(hit, [{ ...base, rule: 'email', file: 'dist-xhs/assets/*.js', context: hit.context }])).toBe(true);
    expect(isAllowed(hit, [{ ...base, rule: 'email', context: hit.context }])).toBe(true);
    expect(isAllowed(hit, [{ ...base, rule: 'email', file: 'dist-xhs/**' }])).toBe(true);
    expect(isAllowed(hit, [{ ...base, rule: 'aws-key', file: 'dist-xhs/**' }])).toBe(false);
    expect(isAllowed(hit, [{ ...base, rule: 'email', file: 'dist-xhs/*.js' }])).toBe(false); // * 不跨目录
    expect(isAllowed(hit, [{ ...base, rule: 'email', file: 'dist/assets/*.js' }])).toBe(false);
    expect(isAllowed(hit, [{ ...base, rule: 'email', file: 'dist-xhs/assets/*.js', context: '000000000000' }])).toBe(false);
    expect(isAllowed(hit, [])).toBe(false);
  });
});

describe('扫文件', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'doudou-scan-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const put = (name: string, content: string | Buffer) => {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), content);
  };

  it('只扫文字文件；豁免的不报', () => {
    put('scan/a.md', `说明\n${SAMPLES[13][1]}`);
    put('scan/b.png', SAMPLES[0][1]);
    put('scan/c.bin', Buffer.concat([Buffer.from([0, 1, 2]), Buffer.from(SAMPLES[0][1])]));
    put('scan/d.js', `var a = 1;\n// ${SAMPLES[0][1]}`);
    const files = ['scan/a.md', 'scan/b.png', 'scan/c.bin', 'scan/d.js'];
    expect(scanFiles(dir, files, COMMON_RULES).map(h => [h.file, h.id, h.line])).toEqual([['scan/a.md', 'email', 2], ['scan/d.js', 'aws-key', 2]]);
    expect(scanFiles(dir, files, COMMON_RULES, [{ rule: 'email', file: 'scan/*.md', reason: '测试', date: '2026-12-31' }]).map(h => h.file)).toEqual(['scan/d.js']);
  });

  it('自己的规则：数组和带豁免的两种写法都认；豁免没写原因或日期直接报错', () => {
    const word = j('内部', '代号甲');
    put('rules-a.json', JSON.stringify([{ name: '代号', pattern: word, flags: 'i' }]));
    put('rules-b.json', JSON.stringify({ rules: [{ id: 'codename', name: '代号', pattern: word }], allow: [{ rule: 'codename', file: 'docs/*.md', reason: '公开过的', date: '2026-12-31' }] }));
    put('rules-c.json', JSON.stringify({ rules: [], allow: [{ rule: 'codename', file: 'docs/*.md' }] }));
    put('rules-d.json', JSON.stringify({ rules: [], allow: [{ rule: 'codename', reason: '没写范围', date: '2026-12-31' }] }));
    const a = loadRules(path.join(dir, 'rules-a.json')), b = loadRules(path.join(dir, 'rules-b.json'));
    expect([a.rules.map(r => r.id), a.allow]).toEqual([['代号'], []]);
    expect([b.rules.map(r => r.id), b.allow.length]).toEqual([['codename'], 1]);
    expect(scanText(`这里提到了${word}两次：${word}`, b.rules, 'src/x.ts').length).toBe(2);
    expect(() => loadRules(path.join(dir, 'rules-c.json'))).toThrow(/reason/);
    expect(() => loadRules(path.join(dir, 'rules-d.json'))).toThrow(/file/);
  });

  it('小工具包：不允许的文件、缺 index.html、别的渠道的代码、假密钥都拦；干净的包通过', () => {
    put('ok/index.html', '<!doctype html><script src="./assets/app.js"></script>');
    put('ok/assets/app.js', 'var patterns = [{"id":"cat","rows":["0101"]}];');
    put('ok/assets/font.woff2', Buffer.from([0, 1, 2, 3]));
    expect(checkMinitool(dir, 'ok')).toMatchObject({ problems: [], hits: [] });

    put('bad/assets/app.js', j('var w = new Wor', 'ker("x.js");\nvar k = "', SAMPLES[0][1], '";'));
    put('bad/assets/app.js.map', '{}');
    put('bad/assets/model.wasm', Buffer.from([0, 97, 115, 109]));
    const bad = checkMinitool(dir, 'bad');
    expect(bad.problems.length).toBe(2);
    expect(bad.problems[0]).toContain('app.js.map');
    expect(bad.problems[0]).toContain('model.wasm');
    expect(bad.problems[1]).toContain('index.html');
    expect(bad.hits.map(h => [h.id, h.line])).toEqual([['leak-worker', 1], ['aws-key', 2]]);
  });
});

it('这个仓库被 git 跟踪的文件，通用规则一处都不命中（scripts/scan-allow.json 里写明原因的除外）', () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const hits = scanFiles(root, trackedFiles(root), COMMON_RULES, loadAllow(path.join(root, 'scripts/scan-allow.json')));
  expect(hits, `\n${formatHits(hits)}`).toEqual([]);
});
