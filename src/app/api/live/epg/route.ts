import { NextResponse } from 'next/server';

import { NO_STORE_HEADERS } from '@/lib/cache-headers';
import {
  epgCandidateKeys,
  getEpg,
  getEpgProgrammes,
  isEpgEnabled,
} from '@/lib/epg';

export const runtime = 'edge';

// 单频道节目单（卡 15）：按 tvgId/台名查该频道从当前时刻往后的节目，
// 供直播页点进频道后按时间往下翻。数据与 channels 接口共用同一份
// EPG 内存缓存（1 小时 TTL + stale 容错），登录门禁由 middleware 处理。
// 响应是「当前时刻」敏感的短数据，不进共享边缘缓存（private 短缓存）。
export async function GET(request: Request) {
  if (!isEpgEnabled()) {
    return NextResponse.json(
      { enabled: false, programmes: [] },
      { headers: NO_STORE_HEADERS }
    );
  }

  const { searchParams } = new URL(request.url);
  const name = searchParams.get('name') || '';
  const tvgId = searchParams.get('tvgId') || undefined;
  if (!name && !tvgId) {
    return NextResponse.json(
      { error: '缺少必要参数: name 或 tvgId' },
      { status: 400 }
    );
  }

  const epg = await getEpg();
  if (!epg) {
    return NextResponse.json(
      { enabled: true, programmes: [], stale: false },
      { headers: { 'Cache-Control': 'private, max-age=60' } }
    );
  }

  const programmes = getEpgProgrammes(epg, epgCandidateKeys({ name, tvgId }));
  return NextResponse.json(
    { enabled: true, programmes, stale: epg.stale },
    { headers: { 'Cache-Control': 'private, max-age=60' } }
  );
}
