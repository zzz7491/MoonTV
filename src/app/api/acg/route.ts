import { NextResponse } from 'next/server';

import { ACG_SITES, AcgSite, searchAcg } from '@/lib/acg';
import { sharedCacheHeaders } from '@/lib/cache-headers';
import { getCacheTime, getFeatureFlags } from '@/lib/config';

export const runtime = 'edge';

/**
 * ACG 种子搜索（第 3 批 卡 17）：?q=关键词&site=mikan|dmhy|nyaa|acgrip|all
 * 结果是全站共用的公开数据（不含个人信息），按 cache_time 走共享缓存；
 * 单站失败在 outcomes 里带 error、结果为空，不拖垮聚合。
 */
export async function GET(request: Request) {
  const features = await getFeatureFlags();
  if (!features.acgSearch) {
    return NextResponse.json({ error: 'ACG 搜索未开启' }, { status: 403 });
  }
  const { searchParams } = new URL(request.url);
  const q = (searchParams.get('q') || '').trim();
  if (!q) {
    return NextResponse.json({ error: '缺少必要参数: q' }, { status: 400 });
  }
  const siteParam = (searchParams.get('site') || 'all').trim();
  const valid = ACG_SITES.map((s) => s.key) as string[];
  const sites: AcgSite[] =
    siteParam === 'all'
      ? (valid as AcgSite[])
      : valid.includes(siteParam)
        ? [siteParam as AcgSite]
        : (valid as AcgSite[]);

  const cacheTime = await getCacheTime().catch(() => 7200);
  const outcomes = await searchAcg(sites, q);
  return NextResponse.json(
    { query: q, outcomes },
    { headers: sharedCacheHeaders(Math.min(cacheTime, 600)) }
  );
}
