import { NextResponse } from 'next/server';

import { sharedCacheHeaders } from '@/lib/cache-headers';
import { getFeatureFlags } from '@/lib/config';
import { epgCandidateKeys, getEpg, getEpgNowNext } from '@/lib/epg';
import { getLiveChannels } from '@/lib/live';
import { getWebTVGroup } from '@/lib/webtv';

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

    // 卡 15：合并 EPG「正在播/下一档」进清单响应。EPG 是纯增强——
    // 未启用、无数据或拉取失败都只是不带 epg 字段，清单照常返回；
    // 且合并最多等 8 秒：EPG 文件是 MB 级、冷拉取可能几十秒，绝不
    // 让节目单拖住频道清单（超时后后台刷新继续，下次打开即有）。
    try {
      const epg = await Promise.race([
        getEpg(force),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 8000)),
      ]);
      if (epg) {
        const map: NonNullable<typeof result.epg> = {};
        for (const group of result.groups) {
          for (const channel of group.channels) {
            const nn = getEpgNowNext(epg, epgCandidateKeys(channel));
            if (nn) {
              map[channel.tvgId || channel.name] = nn;
            }
          }
        }
        if (Object.keys(map).length > 0) {
          result.epg = map;
          result.epgStale = epg.stale;
        }
      }
    } catch (e) {
      console.error('EPG 合并失败（不影响频道清单）:', e);
    }

    // 卡 19 WebTV：电视台官网公开 HLS 直链并成一个分组（开关控制）。
    // 纯静态清单、无拉取成本；失败同样不拖垮主清单。
    try {
      const features = await getFeatureFlags();
      if (features.webtv) {
        const webtv = getWebTVGroup();
        result.groups = [...result.groups, webtv];
        result.total += webtv.channels.length;
      }
    } catch (e) {
      console.error('WebTV 分组合并失败（不影响频道清单）:', e);
    }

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
