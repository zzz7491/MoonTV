/* eslint-disable @typescript-eslint/no-explicit-any, no-console */

import { NextRequest, NextResponse } from 'next/server';

import { getAuthInfoFromCookie } from '@/lib/auth';
import { NO_STORE_HEADERS } from '@/lib/cache-headers';
import { getFeatureFlags } from '@/lib/config';
import { getStorage } from '@/lib/db';
import { generateTvBoxToken } from '@/lib/tvbox';

export const runtime = 'edge';

// TVBox 令牌管理（卡 18，用户侧，cookie 鉴权）：
// GET    查看当前令牌与订阅地址（未生成时 token 为 null）
// POST   生成/重新生成令牌（重新生成即吊销旧令牌）
// DELETE 吊销令牌
async function requireUser(request: NextRequest): Promise<string | null> {
  const authInfo = getAuthInfoFromCookie(request);
  return authInfo?.username || null;
}

function storageOrNull(): any {
  const storage: any = getStorage();
  if (!storage || typeof storage.getTvBoxToken !== 'function') return null;
  return storage;
}

function subscribePath(token: string): string {
  return `/api/tvbox/config?token=${token}`;
}

export async function GET(request: NextRequest) {
  const username = await requireUser(request);
  if (!username) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const flags = await getFeatureFlags();
  if (!flags.tvBox) {
    return NextResponse.json(
      { enabled: false },
      { headers: NO_STORE_HEADERS }
    );
  }
  const storage = storageOrNull();
  if (!storage) {
    return NextResponse.json(
      { enabled: false, reason: 'storage' },
      { headers: NO_STORE_HEADERS }
    );
  }
  const token = await storage.getTvBoxToken(username);
  return NextResponse.json(
    {
      enabled: true,
      token,
      subscribePath: token ? subscribePath(token) : null,
    },
    { headers: NO_STORE_HEADERS }
  );
}

export async function POST(request: NextRequest) {
  const username = await requireUser(request);
  if (!username) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const flags = await getFeatureFlags();
  if (!flags.tvBox) {
    return NextResponse.json(
      { error: 'TVBox 订阅功能未开启' },
      { status: 404 }
    );
  }
  const storage = storageOrNull();
  if (!storage) {
    return NextResponse.json(
      { error: '当前存储模式不支持 TVBox 订阅' },
      { status: 400 }
    );
  }
  const token = generateTvBoxToken();
  await storage.setTvBoxToken(username, token);
  return NextResponse.json(
    { token, subscribePath: subscribePath(token) },
    { headers: NO_STORE_HEADERS }
  );
}

export async function DELETE(request: NextRequest) {
  const username = await requireUser(request);
  if (!username) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const storage = storageOrNull();
  if (!storage) {
    return NextResponse.json(
      { error: '当前存储模式不支持 TVBox 订阅' },
      { status: 400 }
    );
  }
  await storage.deleteTvBoxToken(username);
  return NextResponse.json({ ok: true }, { headers: NO_STORE_HEADERS });
}
