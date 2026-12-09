import { NextResponse } from 'next/server';

import { sharedCacheHeaders } from '@/lib/cache-headers';
import { getLiveChannels } from '@/lib/live';

export const runtime = 'edge';

// 直播频道清单：全站用户共用的同一份数据（不含任何个人信息），来自
// 订阅源的运行时拉取（函数内内存缓存 1 小时，多源容错 + 全部失败时
// 返回旧缓存）。登录门禁由 middleware 统一处理。
//
// 边缘缓存口径（与函数内 1 小时清单缓存对齐）：
// - s-maxage=1800（30 分钟）：不长于函数内 TTL，边缘至少每半小时向
//   函数确认一次新鲜度；叠加函数内缓存，最坏陈旧度 ≈1.5 小时，而源站
//   订阅本身是每几小时才更新一次，跟得上节奏；
// - stale-while-revalidate=3600：过期后用户先秒开旧清单、后台刷新，
//   不再有人为缓存过期等拉取买单；
// - stale-if-error=86400：源站全挂时边缘继续发旧清单（与函数内的
//   stale-if-error 同一哲学：旧清单远胜空台）。
// 手动强制刷新（?refresh=1）必须直达函数，响应不进共享缓存。
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const force = searchParams.get('refresh') === '1';

  try {
    const result = await getLiveChannels(force);
    return NextResponse.json(result, {
      headers: force
        ? { 'Cache-Control': 'private, no-cache' }
        : sharedCacheHeaders(1800, {
            browserMaxAge: 300,
            swr: 3600,
            staleIfError: 86400,
          }),
    });
  } catch (error) {
    return NextResponse.json(
      { error: '获取直播频道失败', details: (error as Error).message },
      { status: 502 }
    );
  }
}
