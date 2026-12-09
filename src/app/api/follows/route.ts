/* eslint-disable @typescript-eslint/no-explicit-any, no-console */

import { NextRequest, NextResponse } from 'next/server';

import { getAuthInfoFromCookie } from '@/lib/auth';
import { refreshFollow } from '@/lib/bangumi';
import { NO_STORE_HEADERS } from '@/lib/cache-headers';
import { getFeatureFlags } from '@/lib/config';
import { getStorage } from '@/lib/db';
import { BangumiFollow } from '@/lib/types';

export const runtime = 'edge';

// 我的追番（卡 3，用户级，cookie 鉴权，数据落 D1 bangumi_follows）：
// GET    我的追番清单（含 has_update 标记）
// POST   加入追番 { bangumi_id, title, cover }（加入即做一次源匹配）
// PATCH  更新已看集数 { bangumi_id, watched_episodes }（标记已看走这条）
// DELETE 取消追番 ?bangumi_id=
function storageOrNull(): any {
  const storage: any = getStorage();
  if (!storage || typeof storage.getAllFollows !== 'function') return null;
  return storage;
}

async function guard(request: NextRequest) {
  const authInfo = getAuthInfoFromCookie(request);
  if (!authInfo?.username) return { error: 'Unauthorized', status: 401 };
  const flags = await getFeatureFlags();
  if (!flags.bangumiFollow) return { error: '追番功能未开启', status: 404 };
  const storage = storageOrNull();
  if (!storage) return { error: '当前存储模式不支持追番', status: 400 };
  return { username: authInfo.username, storage };
}

export async function GET(request: NextRequest) {
  const g = await guard(request);
  if ('error' in g) {
    return NextResponse.json({ error: g.error }, { status: g.status });
  }
  const follows = await g.storage.getAllFollows(g.username);
  return NextResponse.json(
    { follows },
    { headers: NO_STORE_HEADERS }
  );
}

export async function POST(request: NextRequest) {
  const g = await guard(request);
  if ('error' in g) {
    return NextResponse.json({ error: g.error }, { status: g.status });
  }
  const body = await request.json().catch(() => null);
  const bangumiId = Number(body?.bangumi_id);
  const title = String(body?.title || '').trim();
  if (!bangumiId || !title) {
    return NextResponse.json(
      { error: '缺少 bangumi_id 或 title' },
      { status: 400 }
    );
  }
  const existing = await g.storage.getFollow(g.username, bangumiId);
  const base: BangumiFollow = existing || {
    bangumi_id: bangumiId,
    title,
    cover: String(body?.cover || ''),
    watched_episodes: 0,
    source_episodes: 0,
    source_key: '',
    source_id: '',
    has_update: false,
    updated_at: Date.now(),
  };
  // 加入即匹配一次源侧集数（匹配不到照常保存，检测时再试）
  const refreshed = await refreshFollow(base).catch(() => base);
  await g.storage.upsertFollow(g.username, refreshed);
  return NextResponse.json(
    { follow: refreshed },
    { headers: NO_STORE_HEADERS }
  );
}

export async function PATCH(request: NextRequest) {
  const g = await guard(request);
  if ('error' in g) {
    return NextResponse.json({ error: g.error }, { status: g.status });
  }
  const body = await request.json().catch(() => null);
  const bangumiId = Number(body?.bangumi_id);
  const watched = Number(body?.watched_episodes);
  if (!bangumiId || Number.isNaN(watched) || watched < 0) {
    return NextResponse.json({ error: '参数不正确' }, { status: 400 });
  }
  const follow = await g.storage.getFollow(g.username, bangumiId);
  if (!follow) {
    return NextResponse.json({ error: '未追这部番' }, { status: 404 });
  }
  const updated: BangumiFollow = {
    ...follow,
    watched_episodes: watched,
    has_update: follow.source_episodes > watched,
    updated_at: Date.now(),
  };
  await g.storage.upsertFollow(g.username, updated);
  return NextResponse.json(
    { follow: updated },
    { headers: NO_STORE_HEADERS }
  );
}

export async function DELETE(request: NextRequest) {
  const g = await guard(request);
  if ('error' in g) {
    return NextResponse.json({ error: g.error }, { status: g.status });
  }
  const bangumiId = Number(
    new URL(request.url).searchParams.get('bangumi_id')
  );
  if (!bangumiId) {
    return NextResponse.json({ error: '缺少 bangumi_id' }, { status: 400 });
  }
  await g.storage.deleteFollow(g.username, bangumiId);
  return NextResponse.json({ ok: true }, { headers: NO_STORE_HEADERS });
}
