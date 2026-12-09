import { NextResponse } from 'next/server';

import { NO_STORE_HEADERS, sharedCacheHeaders } from '@/lib/cache-headers';
import { getCacheTime } from '@/lib/config';
import { getTmdbBundle, getTmdbConfig } from '@/lib/tmdb';

export const runtime = 'edge';

// TMDB 详情增强（卡 8）：按标题+年份匹配 TMDB，返回演职员/剧照/相似
// 影片。数据全站共用，缓存口径与豆瓣接口一致（边缘 s-maxage +
// 函数内内存缓存，TTL = cache_time）。
//
// 静默口径（定死）：
// - 未配置 Key（功能未启用）→ 200 { enabled: false }，页面不显示；
// - 启用但匹配不到/上游失败 → 200 { enabled: true, matched: false }；
// 页面在任何情况下照常显示原有信息，绝不因 TMDB 报错。
export async function GET(request: Request) {
  const cfg = getTmdbConfig();
  if (!cfg.enabled) {
    return NextResponse.json(
      { enabled: false },
      { headers: NO_STORE_HEADERS }
    );
  }

  const { searchParams } = new URL(request.url);
  const title = (searchParams.get('title') || '').trim();
  const year = (searchParams.get('year') || '').trim();
  const typeParam = (searchParams.get('type') || '').trim();
  const doubanId = (searchParams.get('douban_id') || '').trim() || undefined;

  if (!title) {
    return NextResponse.json(
      { error: '缺少必要参数: title' },
      { status: 400 }
    );
  }

  const typeHint =
    typeParam === 'movie' || typeParam === 'tv' ? typeParam : undefined;
  const cacheTime = await getCacheTime().catch(() => 7200);

  try {
    const bundle = await getTmdbBundle(title, year, typeHint, doubanId);
    if (!bundle) {
      return NextResponse.json(
        { enabled: true, matched: false },
        { headers: sharedCacheHeaders(cacheTime) }
      );
    }
    return NextResponse.json(
      { enabled: true, matched: true, data: bundle },
      { headers: sharedCacheHeaders(cacheTime) }
    );
  } catch (e) {
    console.error('TMDB 接口失败:', e);
    return NextResponse.json(
      { enabled: true, matched: false },
      { headers: sharedCacheHeaders(cacheTime) }
    );
  }
}
