/* eslint-disable no-console */

import { NextRequest, NextResponse } from 'next/server';

import { NO_STORE_HEADERS, sharedCacheHeaders } from '@/lib/cache-headers';
import { getCacheTime, getFeatureFlags } from '@/lib/config';
import { getYouTubeConfig, searchYouTube } from '@/lib/youtube';

export const runtime = 'edge';

// YouTube 搜索（卡 2，Data API v3）：未配置 YOUTUBE_API_KEY →
// 200 { enabled: false }，页面提示未配置，不报错。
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
  const keyword = (searchParams.get('q') || '').trim();
  if (!keyword) {
    return NextResponse.json({ error: '缺少 q 参数' }, { status: 400 });
  }
  try {
    const items = await searchYouTube(keyword, 20);
    const cacheTime = await getCacheTime().catch(() => 7200);
    return NextResponse.json(
      { enabled: true, items },
      { headers: sharedCacheHeaders(Math.min(cacheTime, 600)) }
    );
  } catch (e) {
    console.error('YouTube 搜索失败:', e);
    return NextResponse.json(
      { enabled: true, items: [], error: 'upstream_unavailable' },
      { headers: NO_STORE_HEADERS }
    );
  }
}
