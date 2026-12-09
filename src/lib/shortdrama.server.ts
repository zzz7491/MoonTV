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
 */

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

function isShortDramaCategory(name: string): boolean {
  if (!name) return false;
  if (SHORT_DRAMA_EXCLUDE.some((kw) => name.includes(kw))) return false;
  return SHORT_DRAMA_KEYWORDS.some((kw) => name.includes(kw));
}

interface SourceCategoryRef {
  site: ApiSite;
  type_id: number;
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

/** 拉单个源的短剧分类（type_id 列表），结果按站点缓存时间缓存 */
async function fetchSourceCategories(
  site: ApiSite
): Promise<{ type_id: number; type_name: string }[]> {
  const cacheTime = await getCacheTime();
  return withMemoryCache(
    `shortdrama:cats:${site.key}`,
    cacheTime * 1000,
    async () => {
      const data = await fetchWithTimeout(`${site.api}?ac=list`, 10000);
      const classes: any[] = Array.isArray(data?.class) ? data.class : [];
      return classes
        .filter((c) => isShortDramaCategory(String(c.type_name || '')))
        .map((c) => ({
          type_id: Number(c.type_id),
          type_name: String(c.type_name),
        }))
        .filter((c) => Number.isFinite(c.type_id));
    }
  );
}

/**
 * 分类名 -> 各源对应分类的映射（聚合全部短剧源），整体缓存。
 * 单个源拉取失败不影响其他源。
 */
async function getCategoryMap(): Promise<Map<string, SourceCategoryRef[]>> {
  const cacheTime = await getCacheTime();
  return withMemoryCache(
    'shortdrama:category-map',
    cacheTime * 1000,
    async () => {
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
          refs.push({ site, type_id: cat.type_id });
          map.set(cat.type_name, refs);
        });
      });
      return map;
    }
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
      const data = await fetchWithTimeout(
        `${ref.site.api}?ac=videolist&t=${ref.type_id}&pg=${page}`,
        10000
      );
      const items: any[] = Array.isArray(data?.list) ? data.list : [];
      return {
        site: ref.site,
        items,
        hasMore: Number(data?.page || page) < Number(data?.pagecount || page),
      };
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
