/* eslint-disable no-console */

import { NextResponse } from 'next/server';

import { NO_STORE_HEADERS, sharedCacheHeaders } from '@/lib/cache-headers';
import { fetchBangumiCalendar } from '@/lib/bangumi';
import { getCacheTime, getFeatureFlags } from '@/lib/config';

export const runtime = 'edge';

// 新番日历（卡 3）：代理 Bangumi 公开 calendar 接口并归一化。
// 数据全站共用，缓存口径与 TMDB 接口一致（边缘共享缓存 +
// 函数内 1 小时内存缓存）。上游失败 → 200 空清单，页面显示
// 「暂不可用」不阻塞；开关关闭 → { enabled: false }。
export async function GET() {
  const flags = await getFeatureFlags();
  if (!flags.bangumiFollow) {
    return NextResponse.json(
      { enabled: false, days: [] },
      { headers: NO_STORE_HEADERS }
    );
  }
  const cacheTime = await getCacheTime().catch(() => 7200);
  try {
    const days = await fetchBangumiCalendar();
    return NextResponse.json(
      { enabled: true, days },
      { headers: sharedCacheHeaders(cacheTime) }
    );
  } catch (e) {
    console.error('Bangumi 日历拉取失败:', e);
    return NextResponse.json(
      { enabled: true, days: [], error: 'calendar_unavailable' },
      { headers: NO_STORE_HEADERS }
    );
  }
}
