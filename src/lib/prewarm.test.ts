/**
 * @jest-environment node
 */
/* eslint-disable @typescript-eslint/no-explicit-any */

// 收尾三修单测（修 3）：cron 预热——逐项计时、失败静默、总时长有上限。

import { getDoubanCategoryData } from './douban.server';
import { PREWARM_BUDGET_MS, runPrewarm } from './prewarm';
import { getShortDramaList } from './shortdrama.server';

jest.mock('./config', () => ({
  getCacheTime: async () => 3600,
  getFeatureFlags: async () => ({ shortDrama: true }),
}));

jest.mock('./douban.server', () => ({
  getDoubanCategoryData: jest.fn(async () => ({ total: 1, items: [] })),
}));

jest.mock('./shortdrama.server', () => ({
  // withShortDramaCache 以直通方式模拟：预热测的是编排而非缓存本身
  withShortDramaCache: async (_key: string, _ttl: number, fetcher: any) =>
    fetcher(),
  getShortDramaCategories: jest.fn(async () => [{ name: '短剧', count: 1 }]),
  getShortDramaSites: jest.fn(async () => [{ key: 's1', name: '源一' }]),
  getShortDramaList: jest.fn(async () => ({ list: [{ id: '1' }], total: 1 })),
}));

const doubanMock = getDoubanCategoryData as jest.Mock;
const shortDramaListMock = getShortDramaList as jest.Mock;

describe('runPrewarm', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    doubanMock.mockImplementation(async () => ({ total: 1, items: [] }));
    shortDramaListMock.mockImplementation(async () => ({
      list: [{ id: '1' }],
      total: 1,
    }));
  });

  it('全部成功：5 项逐项 ok，总时长在预算内', async () => {
    const summary = await runPrewarm();
    expect(summary.items).toHaveLength(5);
    expect(summary.items.every((i) => i.ok)).toBe(true);
    expect(summary.items.map((i) => i.name)).toEqual([
      'douban:movie/热门/全部',
      'douban:tv/tv/tv',
      'douban:tv/show/show',
      'shortdrama:categories',
      'shortdrama:list:短剧:1',
    ]);
    expect(summary.budgetMs).toBe(PREWARM_BUDGET_MS);
    expect(summary.totalMs).toBeLessThanOrEqual(PREWARM_BUDGET_MS);
  });

  it('单项失败静默：豆瓣全挂不影响短剧项，runPrewarm 不抛', async () => {
    doubanMock.mockImplementation(async () => {
      throw new Error('豆瓣不可达');
    });
    const summary = await runPrewarm();
    const doubanItems = summary.items.filter((i) =>
      i.name.startsWith('douban:')
    );
    expect(doubanItems).toHaveLength(3);
    expect(doubanItems.every((i) => !i.ok)).toBe(true);
    expect(doubanItems[0].detail).toContain('豆瓣不可达');
    const sdItems = summary.items.filter((i) =>
      i.name.startsWith('shortdrama:')
    );
    expect(sdItems.every((i) => i.ok)).toBe(true);
  });

  it('单项挂起：等待被剩余预算截断，后续项标记跳过而非无限等待', async () => {
    doubanMock.mockImplementation(
      () => new Promise(() => undefined) // 永不 settle
    );
    const start = Date.now();
    const summary = await runPrewarm();
    const elapsed = Date.now() - start;
    // 总时长被预算硬顶（留足调度余量断言），不会被挂起项拖死
    expect(elapsed).toBeLessThan(PREWARM_BUDGET_MS + 5000);
    expect(summary.items[0].ok).toBe(false);
    expect(summary.items[0].detail).toContain('超时');
    const skipped = summary.items.filter((i) =>
      (i.detail || '').includes('跳过')
    );
    expect(skipped.length).toBeGreaterThan(0);
  }, 40000);
});
