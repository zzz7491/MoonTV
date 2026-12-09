// 共享数据接口的缓存响应头（全站统一收口）
//
// 背景：本站部署在 Cloudflare Pages 上。共享数据（豆瓣榜单/分类、搜索
// 结果、详情、直播频道清单等全站用户相同的数据）此前只写了
// `s-maxage=<cacheTime>`，没有 stale-while-revalidate：TTL 一过期，
// 撞上的那个用户就要等函数把源站数据现拉一遍（豆瓣/源站慢时是秒级），
// 且上游故障时边缘没有旧数据可兜底、直接 500。
//
// 本助手在原有 TTL 之外统一补上：
// - stale-while-revalidate：边缘先秒回旧数据、后台再刷新，用户不再
//   为缓存过期买单；
// - stale-if-error：上游（豆瓣/源站/订阅）故障时边缘继续发旧数据，
//   榜单类数据旧一天也远胜报错页。
//
// 注意：这里只用于「全站用户共用」的数据。个人数据（收藏、播放记录、
// 搜索历史、片头片尾配置等）绝不许用这组头，见 NO_STORE_HEADERS。

export interface SharedCacheOptions {
  /** 浏览器侧 max-age（秒），默认与共享 TTL 相同 */
  browserMaxAge?: number;
  /** stale-while-revalidate 窗口（秒），默认 86400（1 天） */
  swr?: number;
  /** stale-if-error 窗口（秒），默认 86400（1 天） */
  staleIfError?: number;
}

/**
 * 生成共享缓存响应头（沿用本仓既有的三头风格：
 * Cache-Control + CDN-Cache-Control + Vercel-CDN-Cache-Control）。
 *
 * @param ttlSeconds 共享缓存（边缘）新鲜期，即原有的 s-maxage 口径
 */
export function sharedCacheHeaders(
  ttlSeconds: number,
  options: SharedCacheOptions = {}
): Record<string, string> {
  const browserMaxAge = options.browserMaxAge ?? ttlSeconds;
  const swr = options.swr ?? 86400;
  const staleIfError = options.staleIfError ?? 86400;
  const shared = `public, s-maxage=${ttlSeconds}, stale-while-revalidate=${swr}, stale-if-error=${staleIfError}`;
  return {
    'Cache-Control': `public, max-age=${browserMaxAge}, s-maxage=${ttlSeconds}, stale-while-revalidate=${swr}, stale-if-error=${staleIfError}`,
    'CDN-Cache-Control': shared,
    'Vercel-CDN-Cache-Control': shared,
  };
}

/** 个人数据接口的响应头：只许私有、禁止任何缓存（防串号红线） */
export const NO_STORE_HEADERS: Record<string, string> = {
  'Cache-Control': 'private, no-store',
};
