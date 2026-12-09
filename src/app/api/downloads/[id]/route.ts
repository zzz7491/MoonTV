/* eslint-disable no-console */

import { NextRequest, NextResponse } from 'next/server';

import { getAuthInfoFromCookie } from '@/lib/auth';
import { NO_STORE_HEADERS } from '@/lib/cache-headers';
import { CompanionError } from '@/lib/companion';
import { getFeatureFlags } from '@/lib/config';
import { cancelDownloadTask, getDownloadTask } from '@/lib/downloads';

export const runtime = 'edge';

/** 单个下载任务：查询（伴随服务实时状态优先）与取消。第 3 批 卡 5/11。 */

export async function GET(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const authInfo = getAuthInfoFromCookie(request);
  if (!authInfo?.username) {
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
    const task = await getDownloadTask(authInfo.username, params.id);
    if (!task) {
      return NextResponse.json(
        { error: '任务不存在' },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }
    return NextResponse.json(task, { headers: NO_STORE_HEADERS });
  } catch (e) {
    console.error('下载任务查询失败:', e);
    return NextResponse.json(
      { error: '下载任务查询失败' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const authInfo = getAuthInfoFromCookie(request);
  if (!authInfo?.username) {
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
    const task = await cancelDownloadTask(authInfo.username, params.id);
    if (!task) {
      return NextResponse.json(
        { error: '任务不存在' },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }
    return NextResponse.json(task, { headers: NO_STORE_HEADERS });
  } catch (e) {
    if (e instanceof CompanionError) {
      return NextResponse.json(
        { error: e.message, code: e.code },
        { status: e.status, headers: NO_STORE_HEADERS }
      );
    }
    console.error('下载任务取消失败:', e);
    return NextResponse.json(
      { error: '下载任务取消失败' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
