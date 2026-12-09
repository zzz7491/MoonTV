import { NextResponse } from 'next/server';

import {
  getStreamDirectBase,
  issueStreamToken,
} from '@/lib/stream-token';

export const runtime = 'edge';

// 直播流绕开中转的令牌签发口。本接口不在 middleware 的 matcher 排除
// 名单里，天然受登录 cookie 门禁保护：只有已登录页面能领令牌。
// 未配置 STREAM_DIRECT_BASE / STREAM_TOKEN_SECRET 时返回 enabled:false，
// 前端据此保持同源相对路径（与未改造前行为一致）。
export async function GET() {
  const directBase = getStreamDirectBase();
  const issued = await issueStreamToken();
  if (!directBase || !issued) {
    return NextResponse.json({ enabled: false });
  }
  return NextResponse.json({
    enabled: true,
    directBase,
    token: issued.token,
    expiresAt: issued.expiresAt,
  });
}
