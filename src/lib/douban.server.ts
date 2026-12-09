/**
 * 豆瓣分类（recent_hot）服务端拉取：从 /api/douban/categories 路由
 * 抽出，供路由与 cron 预热（lib/prewarm.ts）共用同一实现、同一
 * 内存缓存键（`douban:categories:<target>`），保证预热热到的正是
 * 用户请求命中的那份缓存。
 */

import { getCacheTime } from './config';
import { withMemoryCache } from './memory-cache';

export interface DoubanCategoryApiResponse {
  total: number;
  items: Array<{
    id: string;
    title: string;
    card_subtitle: string;
    pic: {
      large: string;
      normal: string;
    };
    rating: {
      value: number;
    };
  }>;
}

export interface DoubanCategoryParams {
  kind: string;
  category: string;
  type: string;
  pageLimit?: number;
  pageStart?: number;
}

export function buildDoubanCategoryTarget(
  params: DoubanCategoryParams
): string {
  const { kind, category, type, pageLimit = 20, pageStart = 0 } = params;
  return `https://m.douban.com/rexxar/api/v2/subject/recent_hot/${kind}?start=${pageStart}&limit=${pageLimit}&category=${category}&type=${type}`;
}

export async function fetchDoubanData(
  url: string
): Promise<DoubanCategoryApiResponse> {
  // 添加超时控制
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 10000); // 10秒超时

  // 设置请求选项，包括信号和头部
  const fetchOptions = {
    signal: controller.signal,
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36',
      Referer: 'https://movie.douban.com/',
      Accept: 'application/json, text/plain, */*',
      Origin: 'https://movie.douban.com',
    },
  };

  try {
    // 尝试直接访问豆瓣API
    const response = await fetch(url, fetchOptions);
    clearTimeout(timeoutId);

    if (!response.ok) {
      throw new Error(`HTTP error! Status: ${response.status}`);
    }

    return await response.json();
  } catch (error) {
    clearTimeout(timeoutId);
    throw error;
  }
}

/** 带内存缓存的豆瓣分类拉取（与路由历史口径完全一致） */
export async function getDoubanCategoryData(
  params: DoubanCategoryParams
): Promise<DoubanCategoryApiResponse> {
  const target = buildDoubanCategoryTarget(params);
  const cacheTime = await getCacheTime();
  return withMemoryCache(`douban:categories:${target}`, cacheTime * 1000, () =>
    fetchDoubanData(target)
  );
}
