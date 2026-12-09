/* eslint-disable no-console */

import { NextRequest, NextResponse } from 'next/server';

import { getAuthInfoFromCookie } from '@/lib/auth';
import { NO_STORE_HEADERS } from '@/lib/cache-headers';
import { CompanionError } from '@/lib/companion';
import { getFeatureFlags } from '@/lib/config';
import {
  createDownloadTask,
  listDownloadTasks,
} from '@/lib/downloads';
import { assertPublicUrl } from '@/lib/ssrf';

export const runtime = 'edge';

/**
 * 下载任务（第 3 批 卡 5/11）：任务下发与状态呈现。
 * 执行全在 Mac 伴随服务（契约 v1），本站只做鉴权、校验、镜像与转发；
 * 个人数据一律 NO_STORE_HEADERS 防串号（与收藏/记录接口同口径）。
 */

async function requireUser(request: NextRequest): Promise<string | null> {
  const authInfo = getAuthInfoFromCookie(request);
  return authInfo?.username || null;
}

export async function GET(request: NextRequest) {
  const username = await requireUser(request);
  if (!username) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const features = await getFeatureFlags();
  if (!features.downloads) {
    return NextResponse.json(
      { error: '下载功能未开启' },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }
  try {
    const result = await listDownloadTasks(username);
    return NextResponse.json(result, { headers: NO_STORE_HEADERS });
  } catch (e) {
    console.error('下载任务列表失败:', e);
    return NextResponse.json(
      { error: '下载任务列表获取失败' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}

export async function POST(request: NextRequest) {
  const username = await requireUser(request);
  if (!username) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const features = await getFeatureFlags();
  if (!features.downloads) {
    return NextResponse.json(
      { error: '下载功能未开启' },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  let body: { url?: string; title?: string; kind?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: '请求体不是合法 JSON' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }
  const url = (body.url || '').trim();
  if (!url) {
    return NextResponse.json(
      { error: '缺少 url' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const isMagnet = url.startsWith('magnet:');
  if (isMagnet) {
    if (!/^magnet:\?xt=urn:btih:[a-zA-Z0-9]+/.test(url)) {
      return NextResponse.json(
        { error: '磁力链接格式不正确（需要 magnet:?xt=urn:btih:...）' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }
  } else {
    // http/https 直链由伴随服务在家里网络执行下载，按 SSRF 红线先做
    // 公网地址校验：拒绝内网/保留地址，防止借下载通道探内网。
    try {
      assertPublicUrl(url);
    } catch (e) {
      return NextResponse.json(
        { error: (e as Error).message },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }
  }

  const kind =
    body.kind === 'hls' || body.kind === 'file' || body.kind === 'magnet'
      ? body.kind
      : undefined;

  try {
    const task = await createDownloadTask(username, {
      url,
      title: body.title,
      kind,
    });
    return NextResponse.json(task, {
      status: 201,
      headers: NO_STORE_HEADERS,
    });
  } catch (e) {
    if (e instanceof CompanionError) {
      return NextResponse.json(
        { error: e.message, code: e.code },
        { status: e.status, headers: NO_STORE_HEADERS }
      );
    }
    console.error('下载任务创建失败:', e);
    return NextResponse.json(
      { error: '下载任务创建失败' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
