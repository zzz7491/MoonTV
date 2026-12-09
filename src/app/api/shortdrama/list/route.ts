import { NextResponse } from 'next/server';

import { getCacheTime, getFeatureFlags } from '@/lib/config';
import {
  getShortDramaList,
  shortDramaCacheHeaders,
  withShortDramaCache,
} from '@/lib/shortdrama.server';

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
    // 空结果（0 条）只进 60 秒短缓存，响应头同步降级；非空维持原长
    // 缓存口径。坏时刻的空名单不再被缓存 2 小时起。
    const data = await withShortDramaCache(
      `shortdrama:list:${category}:${page}`,
      cacheTime * 1000,
      () => getShortDramaList(category, page),
      (d) => d.list.length === 0
    );

    return NextResponse.json(
      { ...data, category, page },
      {
        headers: shortDramaCacheHeaders(cacheTime, data.list.length === 0),
      }
    );
  } catch (error) {
    return NextResponse.json(
      { error: '获取短剧列表失败', details: (error as Error).message },
      { status: 500 }
    );
  }
}
