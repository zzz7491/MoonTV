import { NextResponse } from 'next/server';

import { sharedCacheHeaders } from '@/lib/cache-headers';
import { getCacheTime, getFeatureFlags } from '@/lib/config';
import { fetchDoubanComments } from '@/lib/douban-comments';
import { withMemoryCache } from '@/lib/memory-cache';

export const runtime = 'edge';

/**
 * 豆瓣短评：GET /api/douban/comments?id=<豆瓣subject id>&start=0&limit=20&sort=hot|latest
 * （兼容 Enhanced 的 sort 取值：new_score -> hot，time -> latest）
 * 拉不到短评时返回 200 + 空列表（available:false），前端静默隐藏，不阻塞详情/播放页。
 */
export async function GET(request: Request) {
  const features = await getFeatureFlags();
  if (!features.doubanComments) {
    return NextResponse.json({ error: '豆瓣短评已关闭' }, { status: 403 });
  }

  const { searchParams } = new URL(request.url);
  const id = searchParams.get('id');
  const start = Math.max(0, parseInt(searchParams.get('start') || '0') || 0);
  const limitRaw = parseInt(searchParams.get('limit') || '20') || 20;
  const limit = Math.min(50, Math.max(1, limitRaw));
  const sortParam = searchParams.get('sort') || 'hot';
  const sort: 'hot' | 'latest' =
    sortParam === 'latest' || sortParam === 'time' ? 'latest' : 'hot';

  if (!id || !/^\d+$/.test(id)) {
    return NextResponse.json(
      { error: '缺少或无效的必要参数: id' },
      { status: 400 }
    );
  }

  const cacheTime = await getCacheTime();
  const data = await withMemoryCache(
    `douban:comments:${id}:${start}:${limit}:${sort}`,
    cacheTime * 1000,
    () => fetchDoubanComments(id, start, limit, sort)
  );

  return NextResponse.json(
    {
      code: 200,
      message: data.available ? '获取成功' : '短评暂不可用',
      data: {
        comments: data.comments,
        start,
        limit,
        count: data.comments.length,
        total: data.total,
        available: data.available,
      },
    },
    { headers: sharedCacheHeaders(cacheTime) }
  );
}
