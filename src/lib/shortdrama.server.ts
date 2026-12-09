/* eslint-disable @typescript-eslint/no-explicit-any, no-console */

/**
 * 短剧专区服务端聚合。
 *
 * 方法来源：LunaTV Enhanced（SzeMeng76/LunaTV，CC BY-NC-SA 4.0）的
 * shortdrama.server.ts —— 按分类名关键词在 CMS 源的分类表里找短剧分类，
 * 再按分类聚合列表。本实现按 MoonTV 现有配置/缓存结构重写，并去掉
 * 原版的硬编码默认源兜底：参与聚合的源只来自站长配置（见
 * getShortDramaSites），配置里一个源都没有时返回空，绝不偷偷请求
 * 未配置的第三方源。署名与协议见仓根 NOTICE.md。
 *
 * 2026-12-09 修复（诊断见 moontv-shortdrama-diag 报告）：
 * - 聚合下钻子分类：镜像源的「短剧」是空壳父分类（total=0），内容在
 *   子分类里，父分类为空时下钻一层合并子分类；异名分类（如 iKun
 *   「爽文短剧」）并入规范名「短剧」。
 * - 空结果不进长缓存：分类/列表/搜索的空结果在内存层与响应头都只给
 *   60 秒短 TTL，非空维持原长缓存口径。
 */

import { sharedCacheHeaders } from '@/lib/cache-headers';
import { API_CONFIG, ApiSite, getAvailableApiSites, getCacheTime } from '@/lib/config';
import { withMemoryCache } from '@/lib/memory-cache';
import { ShortDramaCategory, ShortDramaItem } from '@/lib/types';

// 短剧相关分类关键词（父分类「短剧」+ 常见子分类标签）
const SHORT_DRAMA_KEYWORDS = [
  '短剧',
  '爽剧',
  '古装仙侠',
  '现代都市',
  '穿越年代',
  '年代穿越',
  '言情总裁',
  '重生民国',
  '反转爽剧',
  '脑洞悬疑',
  '女频',
  '甜宠',
  '漫剧',
];

// 明确排除的分类（名字含关键词但不是短剧专区要的内容）
const SHORT_DRAMA_EXCLUDE = ['擦边'];

// 异名短剧分类 -> 规范分类名：某些源把短剧放在自家命名下（如 iKun 的
// 「爽文短剧」），默认视图按规范名取数时把这些源的引用一并并入，
// 别名自身的分类条目保留不丢。
const CATEGORY_ALIASES: Record<string, string> = {
  爽文短剧: '短剧',
};

function isShortDramaCategory(name: string): boolean {
  if (!name) return false;
  if (SHORT_DRAMA_EXCLUDE.some((kw) => name.includes(kw))) return false;
  return SHORT_DRAMA_KEYWORDS.some((kw) => name.includes(kw));
}

/** 空结果（分类为空 / 列表 0 条 / 上游全失败）的缓存 TTL（秒） */
export const SHORT_DRAMA_EMPTY_TTL_SECONDS = 60;

interface ShortDramaCacheEntry {
  expiresAt: number;
  value?: unknown;
  inflight?: Promise<unknown>;
}

const shortDramaCache = new Map<string, ShortDramaCacheEntry>();

/**
 * 短剧专用内存缓存：语义与 withMemoryCache 一致（inflight 去重、失败
 * 不缓存），但 TTL 按结果取值——空结果只缓存 60 秒，非空结果用调用方
 * 给的长 TTL。短剧聚合是服务端现拉多家源站拼出来的，一次冷启动/源站
 * 抖动撞出的空名单若按长 TTL 缓存，会把整个专区毒化数小时（2026-12-09
 * 诊断实证）；空结果短 TTL 后，源站恢复即自愈。
 */
export async function withShortDramaCache<T>(
  key: string,
  longTtlMs: number,
  fetcher: () => Promise<T>,
  isEmpty: (value: T) => boolean
): Promise<T> {
  const now = Date.now();
  const entry = shortDramaCache.get(key);
  if (entry) {
    if (entry.value !== undefined && now < entry.expiresAt) {
      return entry.value as T;
    }
    if (entry.inflight) {
      return entry.inflight as Promise<T>;
    }
  }

  const inflight = fetcher()
    .then((value) => {
      const ttlMs = isEmpty(value)
        ? SHORT_DRAMA_EMPTY_TTL_SECONDS * 1000
        : longTtlMs;
      shortDramaCache.set(key, {
        value,
        expiresAt: Date.now() + ttlMs,
      });
      return value;
    })
    .catch((err) => {
      // 拉取失败不缓存错误，下次请求重试
      shortDramaCache.delete(key);
      throw err;
    });

  shortDramaCache.set(key, { expiresAt: 0, inflight });
  return inflight as Promise<T>;
}

/**
 * 短剧接口的响应缓存头：非空结果沿用全站长缓存口径；空结果降级为
 * 60 秒短 TTL 且 SWR/stale-if-error 窗口同步收短，避免边缘与浏览器
 * 把空名单当正常数据缓存 2 小时起。
 */
export function shortDramaCacheHeaders(
  cacheTime: number,
  isEmpty: boolean
): Record<string, string> {
  if (!isEmpty) return sharedCacheHeaders(cacheTime);
  return sharedCacheHeaders(SHORT_DRAMA_EMPTY_TTL_SECONDS, {
    swr: SHORT_DRAMA_EMPTY_TTL_SECONDS,
    staleIfError: SHORT_DRAMA_EMPTY_TTL_SECONDS,
  });
}

interface SourceCategoryRef {
  site: ApiSite;
  type_id: number;
  /** 同源内挂在本分类下的短剧子分类（type_pid 指向本分类且子名命中关键词） */
  child_type_ids: number[];
}

/**
 * 参与短剧聚合的源：优先取被站长标记 type='shortdrama' 的启用源；
 * 一个都没标记时，回退为「全部启用源运行时探测」（仍只用已配置的源）。
 */
export async function getShortDramaSites(): Promise<ApiSite[]> {
  const sites = await getAvailableApiSites();
  const marked = sites.filter((s) => s.type === 'shortdrama');
  return marked.length > 0 ? marked : sites;
}

async function fetchWithTimeout(
  url: string,
  timeoutMs: number
): Promise<any> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      headers: API_CONFIG.search.headers,
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    return await response.json();
  } finally {
    clearTimeout(timeoutId);
  }
}

interface SourceCategory {
  type_id: number;
  type_name: string;
  /** 同源内挂在本分类下的短剧子分类 type_id（已过关键词/排除过滤） */
  child_type_ids: number[];
}

/** 拉单个源的短剧分类（type_id 列表），结果按站点缓存时间缓存 */
async function fetchSourceCategories(
  site: ApiSite
): Promise<SourceCategory[]> {
  const cacheTime = await getCacheTime();
  return withMemoryCache(
    `shortdrama:cats:${site.key}`,
    cacheTime * 1000,
    async () => {
      const data = await fetchWithTimeout(`${site.api}?ac=list`, 10000);
      const classes: any[] = Array.isArray(data?.class) ? data.class : [];
      const matched = classes
        .filter((c) => isShortDramaCategory(String(c.type_name || '')))
        .map((c) => ({
          type_id: Number(c.type_id),
          type_name: String(c.type_name),
        }))
        .filter((c) => Number.isFinite(c.type_id));
      // 记录每个分类的子分类：一批镜像源的「短剧」是空壳父分类
      // （videolist total=0），真内容全在 type_pid 指向它的子分类里，
      // 列表聚合时要靠这层关系下钻（见 getShortDramaList）。
      return matched.map((cat) => ({
        ...cat,
        child_type_ids: classes
          .filter(
            (c) =>
              Number(c.type_pid) === cat.type_id &&
              Number(c.type_id) !== cat.type_id &&
              isShortDramaCategory(String(c.type_name || ''))
          )
          .map((c) => Number(c.type_id))
          .filter((id) => Number.isFinite(id)),
      }));
    }
  );
}

/**
 * 分类名 -> 各源对应分类的映射（聚合全部短剧源）。
 * 单个源拉取失败不影响其他源；全部源都失败时映射为空，空映射只进
 * 60 秒短缓存（见 withShortDramaCache），源站恢复后自动重建。
 */
async function buildCategoryMap(): Promise<Map<string, SourceCategoryRef[]>> {
  const sites = await getShortDramaSites();
  const map = new Map<string, SourceCategoryRef[]>();
  const results = await Promise.allSettled(
    sites.map(async (site) => {
      const cats = await fetchSourceCategories(site);
      return { site, cats };
    })
  );
  results.forEach((result) => {
    if (result.status !== 'fulfilled') return;
    const { site, cats } = result.value;
    cats.forEach((cat) => {
      const refs = map.get(cat.type_name) || [];
      refs.push({
        site,
        type_id: cat.type_id,
        child_type_ids: cat.child_type_ids,
      });
      map.set(cat.type_name, refs);
    });
  });

  // 异名分类并入规范名（如 iKun「爽文短剧」->「短剧」）：同一源同一
  // 分类不重复计入；别名条目本身保留，专区里仍可单独点开。
  Object.entries(CATEGORY_ALIASES).forEach(([alias, canonical]) => {
    if (alias === canonical) return;
    const aliasRefs = map.get(alias);
    if (!aliasRefs) return;
    const target = map.get(canonical) || [];
    const seen = new Set(
      target.map((r) => `${r.site.key}:${r.type_id}`)
    );
    aliasRefs.forEach((ref) => {
      const key = `${ref.site.key}:${ref.type_id}`;
      if (seen.has(key)) return;
      seen.add(key);
      target.push(ref);
    });
    map.set(canonical, target);
  });

  return map;
}

async function getCategoryMap(): Promise<Map<string, SourceCategoryRef[]>> {
  const cacheTime = await getCacheTime();
  return withShortDramaCache(
    'shortdrama:category-map',
    cacheTime * 1000,
    buildCategoryMap,
    (map) => map.size === 0
  );
}

/** 聚合后的短剧分类列表：「短剧」置顶，其余按覆盖源数降序 */
export async function getShortDramaCategories(): Promise<ShortDramaCategory[]> {
  const map = await getCategoryMap();
  const categories: ShortDramaCategory[] = Array.from(map.entries()).map(
    ([name, refs]) => ({ name, source_count: refs.length })
  );
  categories.sort((a, b) => {
    if (a.name === '短剧') return -1;
    if (b.name === '短剧') return 1;
    if (b.source_count !== a.source_count)
      return b.source_count - a.source_count;
    return a.name.localeCompare(b.name, 'zh-CN');
  });
  return categories;
}

function normalizeItem(raw: any, site: ApiSite, category: string): ShortDramaItem {
  return {
    id: String(raw.vod_id),
    title: String(raw.vod_name || '').trim().replace(/\s+/g, ' '),
    poster: raw.vod_pic || '',
    remarks: raw.vod_remarks || undefined,
    year: raw.vod_year
      ? String(raw.vod_year).match(/\d{4}/)?.[0] || ''
      : '',
    source: site.key,
    source_name: site.name,
    category: String(raw.type_name || category),
  };
}

/** 拉某个源某个分类的一页 videolist */
async function fetchVideolistPage(
  site: ApiSite,
  typeId: number,
  page: number
): Promise<{ items: any[]; hasMore: boolean }> {
  const data = await fetchWithTimeout(
    `${site.api}?ac=videolist&t=${typeId}&pg=${page}`,
    10000
  );
  const items: any[] = Array.isArray(data?.list) ? data.list : [];
  return {
    items,
    hasMore: Number(data?.page || page) < Number(data?.pagecount || page),
  };
}

/**
 * 拉某个源在某个聚合分类下的一页：先拉分类本身；若该分类是空壳父
 * 分类（本页 0 条）且名下有短剧子分类，下钻一层把各子分类同页内容
 * 合并进来。一批镜像源（极速/红牛/金鹰/光速/豪华）的「短剧」父分类
 * total=0、内容全在子分类，不下钻则这 5 家对默认视图零供货。
 * 父分类有货的源（电影天堂等）行为与原来完全一致，不下钻。
 */
async function fetchRefPage(
  ref: SourceCategoryRef,
  page: number
): Promise<{ items: any[]; hasMore: boolean }> {
  const primary = await fetchVideolistPage(ref.site, ref.type_id, page);
  if (primary.items.length > 0 || ref.child_type_ids.length === 0) {
    return primary;
  }
  const childResults = await Promise.allSettled(
    ref.child_type_ids.map((id) => fetchVideolistPage(ref.site, id, page))
  );
  const items: any[] = [];
  let hasMore = false;
  childResults.forEach((result) => {
    if (result.status !== 'fulfilled') return;
    items.push(...result.value.items);
    hasMore = hasMore || result.value.hasMore;
  });
  return { items, hasMore };
}

/** 按分类名跨源聚合一页列表，同名短剧只保留先配置源的一条 */
export async function getShortDramaList(
  category: string,
  page: number
): Promise<{ list: ShortDramaItem[]; hasMore: boolean }> {
  const map = await getCategoryMap();
  const refs = map.get(category) || [];
  if (refs.length === 0) {
    return { list: [], hasMore: false };
  }

  const results = await Promise.allSettled(
    refs.map(async (ref) => {
      const { items, hasMore } = await fetchRefPage(ref, page);
      return { site: ref.site, items, hasMore };
    })
  );

  const merged: ShortDramaItem[] = [];
  let hasMore = false;
  results.forEach((result) => {
    if (result.status !== 'fulfilled') return;
    hasMore = hasMore || result.value.hasMore;
    result.value.items.forEach((raw) => {
      merged.push(normalizeItem(raw, result.value.site, category));
    });
  });

  // 按标题去重（保留先出现的一条，即配置顺序靠前的源）
  const seen = new Set<string>();
  const list = merged.filter((item) => {
    if (!item.title || seen.has(item.title)) return false;
    seen.add(item.title);
    return true;
  });

  return { list, hasMore };
}

/** 在各短剧源内按关键词搜索，只保留命中短剧分类的结果 */
export async function searchShortDramas(
  keyword: string
): Promise<ShortDramaItem[]> {
  const sites = await getShortDramaSites();
  const results = await Promise.allSettled(
    sites.map(async (site) => {
      const cats = await fetchSourceCategories(site);
      if (cats.length === 0) return [];
      const typeIds = new Set(cats.map((c) => c.type_id));
      const data = await fetchWithTimeout(
        `${site.api}?ac=videolist&wd=${encodeURIComponent(keyword)}&pg=1`,
        10000
      );
      const items: any[] = Array.isArray(data?.list) ? data.list : [];
      return items
        .filter((raw) => typeIds.has(Number(raw.type_id)))
        .map((raw) => normalizeItem(raw, site, String(raw.type_name || '')));
    })
  );

  const merged: ShortDramaItem[] = [];
  results.forEach((result) => {
    if (result.status === 'fulfilled') merged.push(...result.value);
  });

  const seen = new Set<string>();
  return merged.filter((item) => {
    if (!item.title || seen.has(item.title)) return false;
    seen.add(item.title);
    return true;
  });
}
