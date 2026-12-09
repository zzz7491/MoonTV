/* eslint-disable no-console */

import { NextRequest, NextResponse } from 'next/server';

import { NO_STORE_HEADERS } from '@/lib/cache-headers';
import { getFeatureFlags } from '@/lib/config';
import { fetchPublicText } from '@/lib/ssrf';

export const runtime = 'edge';

// 外挂字幕 URL 代理（卡 4）：浏览器同源限制下字幕直链常不可直拉，
// 经站内代理取回文本，转换仍在浏览器端完成。SSRF 口径与配置订阅
// 一致：assertPublicUrl 拦截内网/保留地址、逐跳重定向复检、
// 2MB 体积上限。登录门禁由 middleware 统一把守（本路由不在排除
// 名单内），开关关闭时直接 404。
const MAX_SUBTITLE_BYTES = 2 * 1024 * 1024;

export async function GET(request: NextRequest) {
  const flags = await getFeatureFlags();
  if (!flags.externalSubtitle) {
    return NextResponse.json(
      { error: '外挂字幕功能未开启' },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  const url = new URL(request.url).searchParams.get('url') || '';
  if (!url) {
    return NextResponse.json(
      { error: '缺少 url 参数' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const { text } = await fetchPublicText(url, {
      maxBytes: MAX_SUBTITLE_BYTES,
      timeoutMs: 10000,
    });
    return new NextResponse(text, {
      status: 200,
      headers: {
        ...NO_STORE_HEADERS,
        'Content-Type': 'text/plain; charset=utf-8',
      },
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : '拉取字幕失败';
    return NextResponse.json(
      { error: message },
      { status: 502, headers: NO_STORE_HEADERS }
    );
  }
}
