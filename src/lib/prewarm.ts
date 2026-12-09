/* eslint-disable no-console */

/**
 * 热点预热（perf2 诊断修法 3）：由 /api/cron/health 在测活主任务
 * 之后顺带调用，把首页豆瓣分类与短剧默认视图的服务端缓存提前热
 * 好，真实用户尽量永远命中热缓存，不再当冷缓存回源扇出的第一个
 * 撞墙者。
 *
 * 口径：
 * - 只调内部函数、走与真实请求完全相同的缓存键与 TTL（豆瓣见
 *   lib/douban.server.ts；短剧见 lib/shortdrama.server.ts 的
 *   withShortDramaCache），不另建第二套缓存。
 * - 逐项单独计时、逐项失败静默（结果只记进 health 响应供巡检看），
 *   任何一项失败/超时都不许拖慢或拖垮 health 主任务。
 * - 总时长有硬上限（PREWARM_BUDGET_MS）：单项以剩余预算为等待
 *   上限，超时只停止等待——底层拉取由缓存层持有 inflight，完成
 *   后仍会回填缓存，本轮不等它而已。
 */

import { getCacheTime, getFeatureFlags } from './config';
import { getDoubanCategoryData } from './douban.server';
import {
  getShortDramaCategories,
  getShortDramaList,
  getShortDramaSites,
  withShortDramaCache,
} from './shortdrama.server';

/** 预热总时长上限（毫秒） */
export const PREWARM_BUDGET_MS = 25000;

export interface PrewarmItem {
  name: string;
  ok: boolean;
  ms: number;
  detail?: string;
}

export interface PrewarmSummary {
  items: PrewarmItem[];
  totalMs: number;
  budgetMs: number;
}

/** 首页首屏实际请求的三个豆瓣分类组合（与 src/app/page.tsx 对齐） */
const DOUBAN_PREWARM_PARAMS = [
  { kind: 'movie', category: '热门', type: '全部' },
  { kind: 'tv', category: 'tv', type: 'tv' },
  { kind: 'tv', category: 'show', type: 'show' },
] as const;

async function runPrewarmItem(
  name: string,
  fn: () => Promise<unknown>,
  deadlineAt: number
): Promise<PrewarmItem> {
  const start = Date.now();
  const remaining = deadlineAt - start;
  if (remaining <= 0) {
    return { name, ok: false, ms: 0, detail: '预热总预算已耗尽，跳过' };
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const task = fn();
    // 超时后只停止等待：底层拉取完成仍会回填缓存；补 catch 防止
    // 无人接手的 rejection 变成未处理异常。
    task.catch(() => undefined);
    await Promise.race([
      task,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`预热等待超时（剩余预算 ${remaining}ms）`)),
          remaining
        );
      }),
    ]);
    return { name, ok: true, ms: Date.now() - start };
  } catch (e) {
    return { name, ok: false, ms: Date.now() - start, detail: (e as Error).message };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** 与 /api/shortdrama/categories 路由同键同口径的分类视图预热 */
async function prewarmShortDramaCategories(): Promise<void> {
  const cacheTime = await getCacheTime();
  await withShortDramaCache(
    'shortdrama:categories',
    cacheTime * 1000,
    async () => {
      const [categories, sites] = await Promise.all([
        getShortDramaCategories(),
        getShortDramaSites(),
      ]);
      return {
        categories,
        sources: sites.map((s) => ({ key: s.key, name: s.name })),
      };
    },
    (d) => d.categories.length === 0
  );
}

/** 与 /api/shortdrama/list?category=短剧&pg=1 路由同键同口径的默认视图预热 */
async function prewarmShortDramaDefaultList(): Promise<void> {
  const cacheTime = await getCacheTime();
  await withShortDramaCache(
    'shortdrama:list:短剧:1',
    cacheTime * 1000,
    () => getShortDramaList('短剧', 1),
    (d) => d.list.length === 0
  );
}

export async function runPrewarm(): Promise<PrewarmSummary> {
  const startedAt = Date.now();
  const deadlineAt = startedAt + PREWARM_BUDGET_MS;
  const items: PrewarmItem[] = [];

  for (const p of DOUBAN_PREWARM_PARAMS) {
    items.push(
      await runPrewarmItem(
        `douban:${p.kind}/${p.category}/${p.type}`,
        () => getDoubanCategoryData({ ...p, pageStart: 0, pageLimit: 20 }),
        deadlineAt
      )
    );
  }

  let shortDramaEnabled = false;
  try {
    shortDramaEnabled = (await getFeatureFlags()).shortDrama;
  } catch (e) {
    console.error('预热读取功能开关失败，跳过短剧预热:', e);
  }
  if (shortDramaEnabled) {
    items.push(
      await runPrewarmItem(
        'shortdrama:categories',
        prewarmShortDramaCategories,
        deadlineAt
      )
    );
    items.push(
      await runPrewarmItem(
        'shortdrama:list:短剧:1',
        prewarmShortDramaDefaultList,
        deadlineAt
      )
    );
  } else {
    items.push({
      name: 'shortdrama',
      ok: false,
      ms: 0,
      detail: '短剧专区开关关闭或开关读取失败，跳过',
    });
  }

  return { items, totalMs: Date.now() - startedAt, budgetMs: PREWARM_BUDGET_MS };
}
