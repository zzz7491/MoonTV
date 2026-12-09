import { NextResponse } from 'next/server';

import { sharedCacheHeaders } from '@/lib/cache-headers';
import { getAvailableApiSites, getCacheTime } from '@/lib/config';
import { getDetailFromApi } from '@/lib/downstream';
import { withMemoryCache } from '@/lib/memory-cache';

export const runtime = 'edge';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const id = searchParams.get('id');
  const sourceCode = searchParams.get('source');

  if (!id || !sourceCode) {
    return NextResponse.json({ error: '缺少必要参数' }, { status: 400 });
  }

  if (!/^[\w-]+$/.test(id)) {
    return NextResponse.json({ error: '无效的视频ID格式' }, { status: 400 });
  }

  try {
    const apiSites = await getAvailableApiSites();
    const apiSite = apiSites.find((site) => site.key === sourceCode);

    if (!apiSite) {
      return NextResponse.json({ error: '无效的API来源' }, { status: 400 });
    }

    const cacheTime = await getCacheTime();
    // 详情（集数列表等）全站共用同一份数据；函数内内存缓存兜底，
    // 边缘未命中时同隔离内不重复现拉源站详情
    const result = await withMemoryCache(
      `detail:${sourceCode}:${id}`,
      cacheTime * 1000,
      () => getDetailFromApi(apiSite, id)
    );

    return NextResponse.json(result, {
      headers: sharedCacheHeaders(cacheTime),
    });
  } catch (error) {
    return NextResponse.json(
      { error: (error as Error).message },
      { status: 500 }
    );
  }
}
