/* eslint-disable no-console */

import { NextRequest, NextResponse } from 'next/server';

import { searchBilibili } from '@/lib/bilibili';
import { NO_STORE_HEADERS, sharedCacheHeaders } from '@/lib/cache-headers';
import { getCacheTime, getFeatureFlags } from '@/lib/config';

export const runtime = 'edge';

// Bilibili 搜索（卡 2，公开接口 + WBI 签名）。上游风控/失败 →
// 200 空清单 + error 标记，页面提示稍后再试。
export async function GET(request: NextRequest) {
  const flags = await getFeatureFlags();
  if (!flags.bilibili) {
    return NextResponse.json(
      { enabled: false, items: [] },
      { headers: NO_STORE_HEADERS }
    );
  }
  const { searchParams } = new URL(request.url);
  const keyword = (searchParams.get('q') || '').trim();
  const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1);
  if (!keyword) {
    return NextResponse.json({ error: '缺少 q 参数' }, { status: 400 });
  }
  try {
    const items = await searchBilibili(keyword, page);
    const cacheTime = await getCacheTime().catch(() => 7200);
    return NextResponse.json(
      { enabled: true, items },
      { headers: sharedCacheHeaders(Math.min(cacheTime, 600)) }
    );
  } catch (e) {
    console.error('Bilibili 搜索失败:', e);
    return NextResponse.json(
      { enabled: true, items: [], error: 'upstream_unavailable' },
      { headers: NO_STORE_HEADERS }
    );
  }
}
