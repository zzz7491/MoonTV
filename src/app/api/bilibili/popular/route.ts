/* eslint-disable no-console */

import { NextRequest, NextResponse } from 'next/server';

import { getBilibiliPopular } from '@/lib/bilibili';
import { NO_STORE_HEADERS, sharedCacheHeaders } from '@/lib/cache-headers';
import { getCacheTime, getFeatureFlags } from '@/lib/config';

export const runtime = 'edge';

// Bilibili 热门（卡 2，公开接口）：全站共用数据，走共享缓存口径。
// 上游失败 → 200 空清单 + error 标记，页面显示暂不可用不阻塞。
export async function GET(request: NextRequest) {
  const flags = await getFeatureFlags();
  if (!flags.bilibili) {
    return NextResponse.json(
      { enabled: false, items: [] },
      { headers: NO_STORE_HEADERS }
    );
  }
  const { searchParams } = new URL(request.url);
  const pn = Math.max(1, parseInt(searchParams.get('pn') || '1', 10) || 1);
  try {
    const items = await getBilibiliPopular(pn, 20);
    const cacheTime = await getCacheTime().catch(() => 7200);
    return NextResponse.json(
      { enabled: true, items },
      { headers: sharedCacheHeaders(Math.min(cacheTime, 1800)) }
    );
  } catch (e) {
    console.error('Bilibili 热门失败:', e);
    return NextResponse.json(
      { enabled: true, items: [], error: 'upstream_unavailable' },
      { headers: NO_STORE_HEADERS }
    );
  }
}
