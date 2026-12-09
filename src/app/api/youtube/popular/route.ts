/* eslint-disable no-console */

import { NextRequest, NextResponse } from 'next/server';

import { NO_STORE_HEADERS, sharedCacheHeaders } from '@/lib/cache-headers';
import { getCacheTime, getFeatureFlags } from '@/lib/config';
import { getYouTubeConfig, getYouTubePopular } from '@/lib/youtube';

export const runtime = 'edge';

// YouTube 热门（卡 2，Data API v3 mostPopular）：未配置 Key →
// { enabled: false }；region 可由 ?region= 覆盖（默认
// YOUTUBE_REGION 环境变量或 HK）。
export async function GET(request: NextRequest) {
  const flags = await getFeatureFlags();
  const cfg = getYouTubeConfig();
  if (!flags.youTube || !cfg.enabled) {
    return NextResponse.json(
      { enabled: false, items: [] },
      { headers: NO_STORE_HEADERS }
    );
  }
  const { searchParams } = new URL(request.url);
  const region = (searchParams.get('region') || cfg.defaultRegion)
    .toUpperCase()
    .slice(0, 2);
  try {
    const items = await getYouTubePopular(region, 20);
    const cacheTime = await getCacheTime().catch(() => 7200);
    return NextResponse.json(
      { enabled: true, items },
      { headers: sharedCacheHeaders(Math.min(cacheTime, 1800)) }
    );
  } catch (e) {
    console.error('YouTube 热门失败:', e);
    return NextResponse.json(
      { enabled: true, items: [], error: 'upstream_unavailable' },
      { headers: NO_STORE_HEADERS }
    );
  }
}
