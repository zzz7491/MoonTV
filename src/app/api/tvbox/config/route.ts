/* eslint-disable @typescript-eslint/no-explicit-any, no-console */

import { NextRequest, NextResponse } from 'next/server';

import { NO_STORE_HEADERS } from '@/lib/cache-headers';
import {
  getAdminLiveSources,
  getAvailableApiSites,
  getFeatureFlags,
} from '@/lib/config';
import { getStorage } from '@/lib/db';
import { getLiveSources } from '@/lib/live';
import { buildTvBoxConfig } from '@/lib/tvbox';

export const runtime = 'edge';

// TVBox 订阅输出（卡 18）：电视端 TVBox/FongMi 拉取的配置 JSON。
// 本路由在 middleware 排除名单内（电视端没有登录 cookie），自带
// 令牌鉴权：?token=<每用户令牌>，与 D1 user_tvbox_tokens 比对，
// 命中才下发。令牌错误/缺失一律 401，且不区分「不存在/错误」
// 避免枚举。开关关闭时 404。输出只含公开源地址，不含任何凭据。
export async function GET(request: NextRequest) {
  const flags = await getFeatureFlags();
  if (!flags.tvBox) {
    return NextResponse.json(
      { error: 'TVBox 订阅功能未开启' },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  const token = new URL(request.url).searchParams.get('token') || '';
  if (!token) {
    return NextResponse.json(
      { error: '缺少 token' },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  const storage: any = getStorage();
  if (!storage || typeof storage.getUserByTvBoxToken !== 'function') {
    // 非 D1 存储模式不支持令牌（生产为 D1）
    return NextResponse.json(
      { error: '当前存储模式不支持 TVBox 订阅' },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  let username: string | null = null;
  try {
    username = await storage.getUserByTvBoxToken(token);
  } catch (e) {
    console.error('TVBox 令牌校验失败:', e);
  }
  if (!username) {
    return NextResponse.json(
      { error: 'token 无效' },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  const sites = await getAvailableApiSites();
  const lives = (await getAdminLiveSources()) ?? getLiveSources();
  const config = buildTvBoxConfig(sites, lives);
  return NextResponse.json(config, { headers: NO_STORE_HEADERS });
}
