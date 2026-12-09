/* eslint-disable @typescript-eslint/no-explicit-any, no-console */

// 配置订阅管理（卡 12）。仅站长（owner）可操作：订阅 URL 会让服务端
// 主动外拉并整体改写源配置，权限按最高档收。
// 动作：
//   GET                        → 当前订阅状态 + 历史备份列表
//   POST {action:'save'}       → 保存 URL / AutoUpdate 开关
//   POST {action:'preview'}    → 拉取 + 校验，返回摘要（不落库）
//   POST {action:'apply'}      → 拉取 + 校验 + 备份 + 合并写入
//   POST {action:'restore', id}→ 从历史备份恢复配置

import { NextRequest, NextResponse } from 'next/server';

import { getAuthInfoFromCookie } from '@/lib/auth';
import { getConfig } from '@/lib/config';
import { getStorage } from '@/lib/db';
import { assertPublicUrl } from '@/lib/ssrf';
import {
  applySubscription,
  fetchSubscription,
  recordSubscriptionFailure,
  restoreConfigFromHistory,
} from '@/lib/subscription';

export const runtime = 'edge';

function ownerOnly(request: NextRequest): string | NextResponse {
  const authInfo = getAuthInfoFromCookie(request);
  if (!authInfo || !authInfo.username) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (authInfo.username !== process.env.USERNAME) {
    return NextResponse.json(
      { error: '配置订阅仅站长可操作' },
      { status: 403 }
    );
  }
  return authInfo.username;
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
  const auth = ownerOnly(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const config = await getConfig();
    const storage: any = getStorage();
    const history =
      storage && typeof storage.listAdminConfigHistory === 'function'
        ? await storage.listAdminConfigHistory(20)
        : [];
    return NextResponse.json(
      {
        subscription: config.ConfigSubscription || { URL: '', AutoUpdate: false },
        history,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    console.error('获取订阅状态失败:', error);
    return NextResponse.json(
      { error: '获取订阅状态失败', details: (error as Error).message },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  const guard = storageGuard();
  if (guard) return guard;
  const auth = ownerOnly(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const body = (await request.json()) as Record<string, any>;
    const action = body.action as string;
    const storage: any = getStorage();

    switch (action) {
      case 'save': {
        const url = String(body.url || '').trim();
        if (url) assertPublicUrl(url); // 只做语法与内网校验，不实际拉取
        const config = await getConfig();
        if (!config.ConfigSubscription) {
          config.ConfigSubscription = { URL: '', AutoUpdate: false };
        }
        config.ConfigSubscription.URL = url;
        config.ConfigSubscription.AutoUpdate = Boolean(body.autoUpdate);
        await storage.setAdminConfig(config);
        return NextResponse.json({ ok: true });
      }
      case 'preview': {
        const config = await getConfig();
        const url = String(body.url || config.ConfigSubscription?.URL || '').trim();
        if (!url) {
          return NextResponse.json({ error: '未填写订阅 URL' }, { status: 400 });
        }
        const { summary } = await fetchSubscription(url);
        return NextResponse.json({ ok: true, summary });
      }
      case 'apply': {
        const config = await getConfig();
        const url = String(body.url || config.ConfigSubscription?.URL || '').trim();
        if (!url) {
          return NextResponse.json({ error: '未填写订阅 URL' }, { status: 400 });
        }
        try {
          const { parsed, summary } = await fetchSubscription(url);
          await applySubscription(parsed, { via: 'admin-manual' });
          return NextResponse.json({ ok: true, summary });
        } catch (e) {
          await recordSubscriptionFailure((e as Error).message);
          throw e;
        }
      }
      case 'restore': {
        const id = Number(body.id);
        if (!Number.isFinite(id) || id <= 0) {
          return NextResponse.json({ error: '缺少有效的历史 id' }, { status: 400 });
        }
        await restoreConfigFromHistory(id);
        return NextResponse.json({ ok: true });
      }
      default:
        return NextResponse.json({ error: '未知操作' }, { status: 400 });
    }
  } catch (error) {
    console.error('配置订阅操作失败:', error);
    return NextResponse.json(
      { error: '配置订阅操作失败', details: (error as Error).message },
      { status: 500 }
    );
  }
}
