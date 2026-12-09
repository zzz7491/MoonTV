import { NextResponse } from 'next/server';

import { sharedCacheHeaders } from '@/lib/cache-headers';
import { getCacheTime, getFeatureFlags } from '@/lib/config';
import { withMemoryCache } from '@/lib/memory-cache';
import { getShortDramaList } from '@/lib/shortdrama.server';

export const runtime = 'edge';

/** 按分类跨源聚合短剧列表：?category=短剧&pg=1 */
export async function GET(request: Request) {
  const features = await getFeatureFlags();
  if (!features.shortDrama) {
    return NextResponse.json({ error: '短剧专区已关闭' }, { status: 403 });
  }

  const { searchParams } = new URL(request.url);
  const category = searchParams.get('category') || '短剧';
  const page = Math.max(1, parseInt(searchParams.get('pg') || '1') || 1);

  try {
    const cacheTime = await getCacheTime();
    const data = await withMemoryCache(
      `shortdrama:list:${category}:${page}`,
      cacheTime * 1000,
      () => getShortDramaList(category, page)
    );

    return NextResponse.json(
      { ...data, category, page },
      { headers: sharedCacheHeaders(cacheTime) }
    );
  } catch (error) {
    return NextResponse.json(
      { error: '获取短剧列表失败', details: (error as Error).message },
      { status: 500 }
    );
  }
}
