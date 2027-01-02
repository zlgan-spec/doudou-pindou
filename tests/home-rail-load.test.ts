// 首页读图纸的先后：先读那一小份；读不到才退回整份图纸库；首页画好一会儿之后才提前读整份；离开首页就都停下
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PICKS from '../src/ui/homeRail.json';
import { pickHomeRail } from '../scripts/home-rail.mjs';

const raw = JSON.parse(readFileSync('public/patterns/index.json', 'utf8'));
const home = pickHomeRail(raw, PICKS);
const json = (body: unknown, ok = true) => ({ ok, json: () => Promise.resolve(body) });

let asked: string[];
let connection: { saveData?: boolean; effectiveType?: string } | undefined;
/** 每条用例重新加载模块（图纸库读过一次会记住），并换掉 fetch */
async function setup(answer: (url: string, signal?: AbortSignal) => Promise<unknown>) {
  vi.resetModules();
  asked = [];
  vi.stubGlobal('fetch', (url: string, init?: { signal?: AbortSignal }) => { asked.push(url.split('/').pop()!); return answer(url, init?.signal); });
  vi.stubGlobal('navigator', { connection });
  return import('../src/ui/homeRail');
}
const normal = (url: string) => Promise.resolve(json(url.endsWith('home.json') ? home : raw));

beforeEach(() => { vi.useFakeTimers(); connection = undefined; });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('首页读图纸', () => {
  it('只读那一小份就能摆出轨道；整份图纸库等首页画好 1.5 秒后才读', async () => {
    const { loadRail } = await setup(normal);
    const rail = await loadRail();
    expect(rail.slice(0, PICKS.right.length).map(x => x.p.id)).toEqual(PICKS.right);
    expect(asked).toEqual(['home.json']);
    await vi.advanceTimersByTimeAsync(1400);
    expect(asked).toEqual(['home.json']);
    await vi.advanceTimersByTimeAsync(200);
    expect(asked).toEqual(['home.json', 'index.json']);
  });

  it('网速是 2G：不提前读整份图纸库；一般的慢网（3g）、开了省流量照样提前读', async () => {
    for (const [c, warm] of [[{ saveData: true, effectiveType: '4g' }, true], [{ effectiveType: '2g' }, false], [{ effectiveType: 'slow-2g' }, false], [{ effectiveType: '3g' }, true], [{ effectiveType: '4g' }, true]] as const) {
      connection = c;
      const { loadRail } = await setup(normal);
      await loadRail();
      await vi.advanceTimersByTimeAsync(5000);
      expect(asked.includes('index.json'), JSON.stringify(c)).toBe(warm);
    }
  });

  it('那一小份读不到（没有这个文件、内容不对、断了）：退回去读整份图纸库，轨道照样摆出来', async () => {
    for (const bad of [() => Promise.resolve(json(null, false)), () => Promise.resolve(json({ nope: 1 })), () => Promise.reject(new Error('断网'))]) {
      const { loadRail } = await setup(url => (url.endsWith('home.json') ? bad() : Promise.resolve(json(raw))));
      const rail = await loadRail();
      expect(rail.slice(0, PICKS.right.length).map(x => x.p.id)).toEqual(PICKS.right);
      expect(asked).toEqual(['home.json', 'index.json']);
    }
  });

  it('还没读完就离开首页：那一小份停掉，不退回去读整份，也不再提前读', async () => {
    let stopped = false;
    const { loadRail, dropRail } = await setup((url, signal) => new Promise((resolve, reject) => {
      if (!url.endsWith('home.json')) return resolve(json(raw));
      signal!.addEventListener('abort', () => { stopped = true; reject(new Error('aborted')); });
    }));
    const rail = loadRail();
    dropRail();
    await expect(rail).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(5000);
    expect(stopped).toBe(true);
    expect(asked).toEqual(['home.json']);
  });

  it('轨道摆好了、还没到提前读的时候就离开首页：不提前读', async () => {
    const { loadRail, dropRail } = await setup(normal);
    await loadRail();
    await vi.advanceTimersByTimeAsync(500);
    dropRail();
    await vi.advanceTimersByTimeAsync(5000);
    expect(asked).toEqual(['home.json']);
  });

  it('手指落到入口上：马上读整份图纸库，读过了不再读第二遍', async () => {
    const { loadRail, warmLibrary } = await setup(normal);
    await loadRail();
    warmLibrary();
    warmLibrary();
    await vi.advanceTimersByTimeAsync(5000);
    expect(asked).toEqual(['home.json', 'index.json']);
  });
});
