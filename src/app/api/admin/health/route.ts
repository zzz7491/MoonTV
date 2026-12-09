/* eslint-disable @typescript-eslint/no-explicit-any, no-console */

// 测活管理（卡 16）：管理端读取健康总览、保存测活开关、生成 cron 令牌。
// 实际的测活执行在 /api/cron/health（受令牌/站长双通道保护），
// 本路由只做配置与数据读取，owner/admin 均可。

import { NextRequest, NextResponse } from 'next/server';

import { getAuthInfoFromCookie } from '@/lib/auth';
import { getConfig } from '@/lib/config';
import { getStorage } from '@/lib/db';
import { getSourceHealthList } from '@/lib/source-health';

export const runtime = 'edge';

async function requireAdmin(
  request: NextRequest
): Promise<NextResponse | null> {
  const authInfo = getAuthInfoFromCookie(request);
  if (!authInfo || !authInfo.username) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (authInfo.username === process.env.USERNAME) return null;
  const config = await getConfig();
  const user = config.UserConfig.Users.find(
    (u) => u.username === authInfo.username
  );
  if (!user || user.role !== 'admin') {
    return NextResponse.json({ error: '权限不足' }, { status: 403 });
  }
  return null;
}

function storageGuard(): NextResponse | null {
  const storageType = process.env.NEXT_PUBLIC_STORAGE_TYPE || 'localstorage';
  if (storageType === 'localstorage') {
    return NextResponse.json(
      { error: '不支持本地存储进行管理员配置' },
      { status: 400 }
    );
  }
  return null;
}

export async function GET(request: NextRequest) {
  const guard = storageGuard();
  if (guard) return guard;
  const denied = await requireAdmin(request);
  if (denied) return denied;

  try {
    const config = await getConfig();
    const sources = await getSourceHealthList();

    const liveSummary = { total: 0, ok: 0, suspect: 0, dead: 0, cnOnly: 0 };
    try {
      const storage: any = getStorage();
      if (storage && typeof storage.getAllLiveChannelHealth === 'function') {
        const all = await storage.getAllLiveChannelHealth();
        liveSummary.total = all.length;
        for (const r of all) {
          if (r.status === 'ok') liveSummary.ok++;
          else if (r.status === 'suspect') liveSummary.suspect++;
          else if (r.status === 'dead') liveSummary.dead++;
          else if (r.status === 'cn_only') liveSummary.cnOnly++;
        }
      }
    } catch (e) {
      console.error('读取直播健康汇总失败:', e);
    }

    return NextResponse.json(
      {
        healthConfig: config.HealthConfig,
        sources,
        liveSummary,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    console.error('获取测活总览失败:', error);
    return NextResponse.json(
      { error: '获取测活总览失败', details: (error as Error).message },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  const guard = storageGuard();
  if (guard) return guard;
  const denied = await requireAdmin(request);
  if (denied) return denied;

  try {
    const body = (await request.json()) as Record<string, any>;
    const action = body.action as string;
    const storage: any = getStorage();
    const config = await getConfig();
    if (!config.HealthConfig) {
      config.HealthConfig = {
        SourceTestEnabled: true,
        AutoSkipDeadSources: true,
        DeadThreshold: 2,
        LiveFilterDead: true,
        CronToken: '',
      };
    }

    switch (action) {
      case 'save': {
        config.HealthConfig.SourceTestEnabled = Boolean(body.sourceTestEnabled);
        config.HealthConfig.AutoSkipDeadSources = Boolean(body.autoSkipDeadSources);
        const threshold = Number(body.deadThreshold);
        config.HealthConfig.DeadThreshold =
          Number.isFinite(threshold) && threshold >= 1 && threshold <= 10
            ? Math.floor(threshold)
            : 2;
        config.HealthConfig.LiveFilterDead = Boolean(body.liveFilterDead);
        await storage.setAdminConfig(config);
        return NextResponse.json({ ok: true });
      }
      case 'generate-token': {
        // 32 位随机令牌（edge 运行时 crypto 可用）
        const bytes = new Uint8Array(24);
        crypto.getRandomValues(bytes);
        const token = Array.from(bytes)
          .map((b) => b.toString(16).padStart(2, '0'))
          .join('');
        config.HealthConfig.CronToken = token;
        await storage.setAdminConfig(config);
        return NextResponse.json({ ok: true, token });
      }
      case 'clear-token': {
        config.HealthConfig.CronToken = '';
        await storage.setAdminConfig(config);
        return NextResponse.json({ ok: true });
      }
      default:
        return NextResponse.json({ error: '未知操作' }, { status: 400 });
    }
  } catch (error) {
    console.error('测活设置操作失败:', error);
    return NextResponse.json(
      { error: '测活设置操作失败', details: (error as Error).message },
      { status: 500 }
    );
  }
}
