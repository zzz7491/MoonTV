/* eslint-disable @typescript-eslint/no-explicit-any, no-console */

// 追番新集检测受保护接口（卡 3）。Pages 没有调度器，定时由外部
// 执行：GitHub Actions / Mac cron 定时 POST 本接口。middleware 已
// 把 /api/cron 排除登录门禁，本接口自带鉴权（与 /api/cron/health
// 同口径）：站长 cookie，或 Authorization: Bearer <CronToken>
// （HealthConfig.CronToken，空则令牌通道关闭）。
// 作用：刷新全用户追番的源侧集数，has_update 随之更新，页面
// 打开即见红点；本站不做推送（推送二期再议）。

import { NextRequest, NextResponse } from 'next/server';

import { getAuthInfoFromCookie } from '@/lib/auth';
import { refreshFollow } from '@/lib/bangumi';
import { getConfig, getFeatureFlags } from '@/lib/config';
import { getStorage } from '@/lib/db';

export const runtime = 'edge';

/** 单轮最多刷新的追番条数，防止单次请求跑太久 */
const MAX_FOLLOWS_PER_RUN = 100;

async function authorize(request: NextRequest): Promise<boolean> {
  const authInfo = getAuthInfoFromCookie(request);
  if (authInfo?.username && authInfo.username === process.env.USERNAME) {
    return true;
  }
  const config = await getConfig();
  const expected = config.HealthConfig?.CronToken || '';
  if (!expected) return false;
  const headerToken =
    request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ||
    request.headers.get('x-cron-token') ||
    '';
  const queryToken = new URL(request.url).searchParams.get('token') || '';
  return headerToken === expected || queryToken === expected;
}

export async function POST(request: NextRequest) {
  if (!(await authorize(request))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const flags = await getFeatureFlags();
  if (!flags.bangumiFollow) {
    return NextResponse.json({ ok: true, skipped: 'feature_disabled' });
  }
  const storage: any = getStorage();
  if (!storage || typeof storage.getAllFollowsAllUsers !== 'function') {
    return NextResponse.json(
      { error: '当前存储模式不支持追番' },
      { status: 400 }
    );
  }
  const all = await storage.getAllFollowsAllUsers();
  const batch = all.slice(0, MAX_FOLLOWS_PER_RUN);
  let updatedCount = 0;
  let newEpisodeCount = 0;
  for (const row of batch) {
    const { username, ...follow } = row;
    const refreshed = await refreshFollow(follow).catch(() => follow);
    if (
      refreshed.source_episodes !== follow.source_episodes ||
      refreshed.source_key !== follow.source_key
    ) {
      updatedCount++;
    }
    if (refreshed.has_update && !follow.has_update) newEpisodeCount++;
    await storage.upsertFollow(username, refreshed);
  }
  return NextResponse.json({
    ok: true,
    checked: batch.length,
    total: all.length,
    updated: updatedCount,
    newlyUpdated: newEpisodeCount,
  });
}
