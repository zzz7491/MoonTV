import { NextResponse } from 'next/server';

import { sharedCacheHeaders } from '@/lib/cache-headers';
import { getCacheTime, getConfig } from '@/lib/config';
import { SEARCH_FANOUT_DEADLINE_MS, searchFromApi } from '@/lib/downstream';
import { withMemoryCache } from '@/lib/memory-cache';
import { yellowWords } from '@/lib/yellow';

export const runtime = 'edge';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const query = searchParams.get('q');

  if (!query) {
    const cacheTime = await getCacheTime();
    return NextResponse.json(
      { results: [] },
      {
        headers: sharedCacheHeaders(cacheTime),
      }
    );
  }

  const config = await getConfig();
  const apiSites = config.SourceConfig.filter((site) => !site.disabled);
  const cacheTime = await getCacheTime();

  try {
    // 搜索并发扇出全部源，但单源带 3 秒总截止（SEARCH_FANOUT_DEADLINE_MS）：
    // 慢源超时只丢它自己的部分结果，快源结果先回，不再被最慢源锁死
    // （perf2 诊断修法 3）。同一关键词的结果在 cacheTime 内全站共用：
    // 函数内内存缓存兜底，边缘未命中时同隔离内重复搜索不再重复扇出
    // 全部源。新鲜度口径与对外声明的公开缓存 TTL（cacheTime）一致。
    const flattenedResults = await withMemoryCache(
      `search:${query}:${apiSites.map((site) => site.key).join(',')}`,
      cacheTime * 1000,
      async () => {
        const results = await Promise.all(
          apiSites.map((site) =>
            searchFromApi(site, query, {
              deadlineMs: SEARCH_FANOUT_DEADLINE_MS,
            })
          )
        );
        let flattened = results.flat();
        if (!config.SiteConfig.DisableYellowFilter) {
          flattened = flattened.filter((result) => {
            const typeName = result.type_name || '';
            return !yellowWords.some((word: string) => typeName.includes(word));
          });
        }
        return flattened;
      }
    );

    return NextResponse.json(
      { results: flattenedResults },
      {
        headers: sharedCacheHeaders(cacheTime),
      }
    );
  } catch (error) {
    return NextResponse.json({ error: '搜索失败' }, { status: 500 });
  }
}
