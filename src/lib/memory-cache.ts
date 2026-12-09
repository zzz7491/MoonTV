/* eslint-disable @typescript-eslint/no-explicit-any */

// 函数内内存缓存（与 live.ts 的清单缓存同一思路，抽成通用助手）
//
// 定位：这是 Cloudflare 边缘缓存之下的第二层。边缘缓存未命中、或请求
// 落到一个新冷隔离时，同一隔离内的重复请求不再重复现拉上游（豆瓣、
// 资源站），而是直接吃内存结果。语义与接口对外声明的公开缓存 TTL
// （cacheTime）完全一致，不改变数据新鲜度口径。
//
// 注意：缓存只存在于单个函数隔离的内存里，隔离回收即失效，不落盘、
// 不写 D1；并发请求共享同一个 inflight Promise，避免缓存击穿时一窝蜂
// 打上游。

interface MemoryCacheEntry {
  expiresAt: number;
  value?: any;
  inflight?: Promise<any>;
}

const memoryCache = new Map<string, MemoryCacheEntry>();

/**
 * 带内存缓存执行 fetcher。
 *
 * @param key  缓存键（调用方负责带上命名空间前缀，如 `douban:`、`search:`）
 * @param ttlMs 新鲜期（毫秒）
 * @param fetcher 真正拉数据的函数（只在未命中/已过期时执行）
 */
export async function withMemoryCache<T>(
  key: string,
  ttlMs: number,
  fetcher: () => Promise<T>
): Promise<T> {
  const now = Date.now();
  const entry = memoryCache.get(key);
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
      memoryCache.set(key, {
        value,
        expiresAt: Date.now() + ttlMs,
      });
      return value;
    })
    .catch((err) => {
      // 拉取失败不缓存错误，下次请求重试
      memoryCache.delete(key);
      throw err;
    });

  memoryCache.set(key, { expiresAt: 0, inflight });
  return inflight as Promise<T>;
}
