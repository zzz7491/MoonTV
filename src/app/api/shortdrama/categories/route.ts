import { NextResponse } from 'next/server';

import { getCacheTime, getFeatureFlags } from '@/lib/config';
import {
  getShortDramaCategories,
  getShortDramaSites,
  shortDramaCacheHeaders,
  withShortDramaCache,
} from '@/lib/shortdrama.server';

export const runtime = 'edge';

/** 短剧专区分类列表（跨源聚合，含每个分类覆盖的源数） */
export async function GET() {
  const features = await getFeatureFlags();
  if (!features.shortDrama) {
    return NextResponse.json({ error: '短剧专区已关闭' }, { status: 403 });
  }

  try {
    const cacheTime = await getCacheTime();
    // 空结果（上游全失败/无短剧分类）只进 60 秒短缓存，避免坏时刻的
    // 空名单被长缓存毒化整个专区；非空维持原长缓存口径。
    const data = await withShortDramaCache(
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
      },
      (d) => d.categories.length === 0
    );

    return NextResponse.json(data, {
      headers: shortDramaCacheHeaders(
        cacheTime,
        data.categories.length === 0
      ),
    });
  } catch (error) {
    return NextResponse.json(
      { error: '获取短剧分类失败', details: (error as Error).message },
      { status: 500 }
    );
  }
}
