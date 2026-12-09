/* eslint-disable @typescript-eslint/no-explicit-any, no-console */

import { NextRequest, NextResponse } from 'next/server';

import { getAuthInfoFromCookie } from '@/lib/auth';
import { refreshFollow } from '@/lib/bangumi';
import { NO_STORE_HEADERS } from '@/lib/cache-headers';
import { getFeatureFlags } from '@/lib/config';
import { getStorage } from '@/lib/db';
import { BangumiFollow } from '@/lib/types';

export const runtime = 'edge';

// 手动检测新集（卡 3）：刷新当前用户全部追番的源侧集数。
// 自动检测由外部 cron 打 /api/cron/follows，本接口供页面按钮用。
export async function POST(request: NextRequest) {
  const authInfo = getAuthInfoFromCookie(request);
  if (!authInfo?.username) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const flags = await getFeatureFlags();
  if (!flags.bangumiFollow) {
    return NextResponse.json({ error: '追番功能未开启' }, { status: 404 });
  }
  const storage: any = getStorage();
  if (!storage || typeof storage.getAllFollows !== 'function') {
    return NextResponse.json(
      { error: '当前存储模式不支持追番' },
      { status: 400 }
    );
  }
  const follows: BangumiFollow[] = await storage.getAllFollows(
    authInfo.username
  );
  const updated: BangumiFollow[] = [];
  for (const f of follows) {
    const refreshed = await refreshFollow(f).catch(() => f);
    await storage.upsertFollow(authInfo.username, refreshed);
    updated.push(refreshed);
  }
  return NextResponse.json(
    { follows: updated },
    { headers: NO_STORE_HEADERS }
  );
}
