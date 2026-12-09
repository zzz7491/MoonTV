/* eslint-disable @typescript-eslint/no-explicit-any, no-console */

// 测活/保鲜受保护接口（卡 12 自动更新 + 卡 16 测活的统一触发口）。
//
// Pages 没有调度器，定时由外部执行：GitHub Actions / Mac cron 定时
// POST 本接口。middleware 把 /api/cron 排除了登录门禁，所以本接口
// 自带鉴权，二选一：
//   1) 令牌：Authorization: Bearer <CronToken>（或 x-cron-token 头、
//      ?token= 查询参数），与 HealthConfig.CronToken 比对；令牌为空
//      时令牌通道关闭；
//   2) 站长 cookie（管理端「立即执行」按钮走这条）。
//
// POST body: { run: 'sources' | 'live' | 'subscription' | 'all', liveBatch?: number }
//   - sources：点播源测活一轮（搜索 + 播放抽测，落库）
//   - live：直播频道探测一个轮转切片（落库），死台过滤在清单侧生效
//   - subscription：强制拉取并应用配置订阅一次（不受 AutoUpdate 影响）
//   - all：sources + live +（AutoUpdate 开启时）subscription
//   - 任一 POST 在主任务后都顺带做热点预热（豆瓣分类 + 短剧默认
//     视图，结果记在响应 prewarm 字段；失败静默，不影响主任务）
// GET：同鉴权，返回已落库的测活结果（外部监控/管理端共用）。

import { NextRequest, NextResponse } from 'next/server';

import { getAuthInfoFromCookie } from '@/lib/auth';
import { getConfig } from '@/lib/config';
import { getLiveChannels } from '@/lib/live';
import { runLiveHealthRound } from '@/lib/live-health';
import { runPrewarm } from '@/lib/prewarm';
import { getSourceHealthList, runSourceHealthRound } from '@/lib/source-health';
import {
  applySubscription,
  fetchSubscription,
  recordSubscriptionFailure,
} from '@/lib/subscription';

export const runtime = 'edge';

async function authorize(request: NextRequest): Promise<boolean> {
  // 站长 cookie 通道
  const authInfo = getAuthInfoFromCookie(request);
  if (authInfo?.username && authInfo.username === process.env.USERNAME) {
    return true;
  }
  // 令牌通道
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

async function runSubscriptionOnce(): Promise<{ ok: boolean; message: string }> {
  const config = await getConfig();
  const url = (config.ConfigSubscription?.URL || '').trim();
  if (!url) return { ok: false, message: '未配置订阅 URL' };
  try {
    const { parsed, summary } = await fetchSubscription(url);
    await applySubscription(parsed, { via: 'cron' });
    return {
      ok: true,
      message: `应用成功：点播源 ${summary.sourceCount} 个、分类 ${summary.categoryCount} 个`,
    };
  } catch (e) {
    await recordSubscriptionFailure((e as Error).message);
    return { ok: false, message: (e as Error).message };
  }
}

export async function POST(request: NextRequest) {
  if (!(await authorize(request))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: Record<string, any> = {};
  try {
    body = (await request.json()) as Record<string, any>;
  } catch {
    /* 空 body 按 all 处理 */
  }
  const run = (body.run as string) || 'all';
  const result: Record<string, any> = { run, at: new Date().toISOString() };

  try {
    const config = await getConfig();

    if (run === 'sources' || run === 'all') {
      if (config.HealthConfig?.SourceTestEnabled) {
        const records = await runSourceHealthRound();
        result.sources = {
          tested: records.length,
          ok: records.filter((r) => r.status === 'ok').length,
          suspect: records.filter((r) => r.status === 'suspect').length,
          dead: records.filter((r) => r.status === 'dead').length,
          details: records,
        };
      } else {
        result.sources = { skipped: '测活总开关关闭' };
      }
    }

    if (run === 'live' || run === 'all') {
      const live = await getLiveChannels();
      const seen = new Set<string>();
      const channels: { name: string; url: string; format: 'flv' | 'hls' }[] = [];
      for (const group of live.groups) {
        for (const ch of group.channels) {
          if (seen.has(ch.url)) continue;
          seen.add(ch.url);
          channels.push({ name: ch.name, url: ch.url, format: ch.format });
        }
      }
      const batch = Number(body.liveBatch);
      result.live = await runLiveHealthRound(
        channels,
        Number.isFinite(batch) && batch > 0 ? batch : undefined
      );
    }

    if (
      run === 'subscription' ||
      (run === 'all' && config.ConfigSubscription?.AutoUpdate)
    ) {
      result.subscription = await runSubscriptionOnce();
    }

    // 热点预热（perf2 修法 3）：豆瓣首页分类 + 短剧默认视图的服务端
    // 缓存顺带热好。逐项失败静默、单独计时、总时长有硬上限，结果
    // 只记进响应供巡检看，绝不拖垮上面的测活主任务。
    try {
      result.prewarm = await runPrewarm();
    } catch (e) {
      result.prewarm = { error: (e as Error).message };
    }

    return NextResponse.json(result, {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    console.error('测活执行失败:', error);
    return NextResponse.json(
      { error: '测活执行失败', details: (error as Error).message },
      { status: 500 }
    );
  }
}

export async function GET(request: NextRequest) {
  if (!(await authorize(request))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const sources = await getSourceHealthList();
  return NextResponse.json(
    { sources },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
