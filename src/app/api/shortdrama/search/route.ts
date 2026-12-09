import { NextResponse } from 'next/server';

import { sharedCacheHeaders } from '@/lib/cache-headers';
import { getCacheTime, getFeatureFlags } from '@/lib/config';
import { withMemoryCache } from '@/lib/memory-cache';
import { searchShortDramas } from '@/lib/shortdrama.server';

export const runtime = 'edge';

/** 短剧专区内搜索：?q=关键词（只返回命中短剧分类的结果） */
export async function GET(request: Request) {
  const features = await getFeatureFlags();
  if (!features.shortDrama) {
    return NextResponse.json({ error: '短剧专区已关闭' }, { status: 403 });
  }

  const { searchParams } = new URL(request.url);
  const query = (searchParams.get('q') || '').trim();
  if (!query) {
    return NextResponse.json({ error: '缺少必要参数: q' }, { status: 400 });
  }

  try {
    const cacheTime = await getCacheTime();
    const list = await withMemoryCache(
      `shortdrama:search:${query}`,
      cacheTime * 1000,
      () => searchShortDramas(query)
    );

    return NextResponse.json(
      { list },
      { headers: sharedCacheHeaders(cacheTime) }
    );
  } catch (error) {
    return NextResponse.json(
      { error: '短剧搜索失败', details: (error as Error).message },
      { status: 500 }
    );
  }
}
