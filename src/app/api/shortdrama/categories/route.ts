import { NextResponse } from 'next/server';

import { sharedCacheHeaders } from '@/lib/cache-headers';
import { getCacheTime, getFeatureFlags } from '@/lib/config';
import { withMemoryCache } from '@/lib/memory-cache';
import { getShortDramaCategories, getShortDramaSites } from '@/lib/shortdrama.server';

export const runtime = 'edge';

/** 短剧专区分类列表（跨源聚合，含每个分类覆盖的源数） */
export async function GET() {
  const features = await getFeatureFlags();
  if (!features.shortDrama) {
    return NextResponse.json({ error: '短剧专区已关闭' }, { status: 403 });
  }

  try {
    const cacheTime = await getCacheTime();
    const data = await withMemoryCache(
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
      }
    );

    return NextResponse.json(data, {
      headers: sharedCacheHeaders(cacheTime),
    });
  } catch (error) {
    return NextResponse.json(
      { error: '获取短剧分类失败', details: (error as Error).message },
      { status: 500 }
    );
  }
}
