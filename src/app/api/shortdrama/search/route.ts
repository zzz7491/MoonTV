import { NextResponse } from 'next/server';

import { getCacheTime, getFeatureFlags } from '@/lib/config';
import {
  searchShortDramas,
  shortDramaCacheHeaders,
  withShortDramaCache,
} from '@/lib/shortdrama.server';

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
    // 与分类/列表接口同口径：空结果只进 60 秒短缓存，避免上游全失败
    // 时的空搜索结果被长缓存；非空维持原长缓存口径。
    const list = await withShortDramaCache(
      `shortdrama:search:${query}`,
      cacheTime * 1000,
      () => searchShortDramas(query),
      (l) => l.length === 0
    );

    return NextResponse.json(
      { list },
      { headers: shortDramaCacheHeaders(cacheTime, list.length === 0) }
    );
  } catch (error) {
    return NextResponse.json(
      { error: '短剧搜索失败', details: (error as Error).message },
      { status: 500 }
    );
  }
}
