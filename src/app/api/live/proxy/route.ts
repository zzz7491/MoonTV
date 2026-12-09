import { NextResponse } from 'next/server';

import { rewritePlaylist } from '@/lib/live';
import { verifyStreamToken } from '@/lib/stream-token';

export const runtime = 'edge';

// 直播播放列表短缓存（函数内存，单个 isolate 内有效）：同一频道被
// 反复打开、多人同时看、或播放器周期轮询列表时，避免每次都回源拉取，
// 压起播与换台的等待。TTL 取 4 秒，理由：直播分片时长多在 2–10 秒，
// 4 秒最多让列表慢半个到一个分片的更新，而分片在源站的保留时长远超
// 4 秒，不会引到已下线的分片；同时回源列表请求被压到每频道每 4 秒
// 至多一次。只缓存改写后的播放列表文本；分片/密钥与 FLV 流不走此缓存。
const PLAYLIST_CACHE_TTL_MS = 4000;
const PLAYLIST_CACHE_MAX_ENTRIES = 300;
const playlistCache = new Map<
  string,
  { expiresAt: number; body: string }
>();

// 直播流中转代理：本站是 HTTPS，订阅里大量频道流是 http:// 的 m3u8，
// 浏览器会以混合内容拦截、且不少源站不给跨域头。统一经本站转发：
// 播放列表内的分片/子列表地址逐条改写回本代理，形成完整代理链。
// 本接口由 middleware 的登录门禁保护，不是公开代理。
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);

  // 鉴权纵深（与 middleware 双侧同口径）：middleware 是权威门禁，本路由
  // 再独立判一次，防止路由被单独暴露时成公开代理。放行条件二选一：
  // 有效的 auth cookie（有效性由 middleware 验）或有效的 st 流令牌
  // （绕开中转时跨域请求带不了 cookie）。带了 st 但无效/过期且无
  // cookie → 401，绝不因为「带了个令牌的样子」就放行。
  const streamToken = searchParams.get('st');
  let tokenAuthed = false;
  if (streamToken) {
    tokenAuthed = await verifyStreamToken(streamToken);
    if (!tokenAuthed) {
      const cookieHeader = request.headers.get('cookie') || '';
      if (!/(?:^|;\s*)auth=/.test(cookieHeader)) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
      }
    }
  }
  // 令牌模式下改写子地址时逐条透传令牌（相对路径不自带查询串）；
  // 且响应体里嵌着令牌，不进共享的播放列表短缓存（防串令牌给他人）
  const rewriteExtraQuery = tokenAuthed
    ? `&st=${encodeURIComponent(streamToken as string)}`
    : '';

  const target = searchParams.get('url');

  if (!target) {
    return NextResponse.json({ error: '缺少 url 参数' }, { status: 400 });
  }

  let targetUrl: URL;
  try {
    targetUrl = new URL(target);
  } catch {
    return NextResponse.json({ error: 'url 参数不合法' }, { status: 400 });
  }
  if (targetUrl.protocol !== 'http:' && targetUrl.protocol !== 'https:') {
    return NextResponse.json({ error: '只允许 http/https 流' }, { status: 400 });
  }

  // 播放列表短缓存命中时直接返回，不回源（仅 .m3u8 目标才可能是列表；
  // 分片/FLV 的判定仍以下方实际上游响应为准，缓存里只存过列表文本）
  // 令牌模式跳过缓存读：缓存体不含令牌，命中会让后续子请求丢令牌 401
  if (!tokenAuthed && targetUrl.pathname.endsWith('.m3u8')) {
    const hit = playlistCache.get(targetUrl.toString());
    if (hit && hit.expiresAt > Date.now()) {
      return new Response(hit.body, {
        status: 200,
        headers: {
          'Content-Type': 'application/vnd.apple.mpegurl',
          'Cache-Control': 'public, max-age=4',
          'X-Playlist-Cache': 'hit',
        },
      });
    }
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 15000);

  try {
    const upstream = await fetch(targetUrl.toString(), {
      signal: controller.signal,
      redirect: 'follow',
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
        Accept: '*/*',
      },
    });
    clearTimeout(timeoutId);

    if (!upstream.ok) {
      return NextResponse.json(
        { error: `上游返回 ${upstream.status}` },
        { status: upstream.status }
      );
    }

    const contentType = upstream.headers.get('content-type') || '';
    const isPlaylist =
      contentType.includes('mpegurl') ||
      contentType.includes('vnd.apple') ||
      targetUrl.pathname.endsWith('.m3u8');

    if (isPlaylist) {
      const text = await upstream.text();
      if (!text.trimStart().startsWith('#EXTM3U')) {
        return NextResponse.json(
          { error: '上游返回的不是有效的播放列表' },
          { status: 502 }
        );
      }
      // 子列表/分片地址以最终响应 URL（跟随重定向后）为基准解析
      const rewritten = rewritePlaylist(
        text,
        upstream.url || target,
        rewriteExtraQuery
      );
      // 写入短缓存（容量上限内简单淘汰最旧一条）；子列表同样适用，
      // 键是各自的请求 URL，互不影响。令牌模式不写：体里嵌着令牌，
      // 不能存进共享缓存发给其他请求
      if (!tokenAuthed) {
        if (playlistCache.size >= PLAYLIST_CACHE_MAX_ENTRIES) {
          const oldest = playlistCache.keys().next().value;
          if (oldest) playlistCache.delete(oldest);
        }
        playlistCache.set(targetUrl.toString(), {
          expiresAt: Date.now() + PLAYLIST_CACHE_TTL_MS,
          body: rewritten,
        });
      }
      return new Response(rewritten, {
        status: 200,
        headers: {
          'Content-Type': 'application/vnd.apple.mpegurl',
          // 秒级短缓存：客户端/中间层 4 秒内可复用，与上方内存缓存同口径
          'Cache-Control': 'public, max-age=4',
          'X-Playlist-Cache': 'miss',
        },
      });
    }

    // FLV 直播流（虎牙/YY 轮播台经 metshop 302 跳转而来）：无头无尾的
    // 持续字节流，必须流式透传——不整段缓冲、不当分片缓存、不带
    // Content-Length（上游本就没有），让 mpegts.js 边下边播。
    const finalPath = (() => {
      try {
        return new URL(upstream.url || target).pathname.toLowerCase();
      } catch {
        return '';
      }
    })();
    const isFlvStream =
      contentType.includes('flv') || finalPath.endsWith('.flv');
    if (isFlvStream) {
      if (!upstream.body) {
        return NextResponse.json(
          { error: '上游响应无内容' },
          { status: 502 }
        );
      }
      const headers = new Headers();
      headers.set('Content-Type', contentType || 'video/x-flv');
      headers.set('Cache-Control', 'no-cache');
      return new Response(upstream.body, { status: 200, headers });
    }

    // 分片/密钥等二进制内容：原样透传
    if (!upstream.body) {
      return NextResponse.json({ error: '上游响应无内容' }, { status: 502 });
    }
    const headers = new Headers();
    headers.set(
      'Content-Type',
      contentType || 'application/octet-stream'
    );
    const contentLength = upstream.headers.get('content-length');
    if (contentLength) {
      headers.set('Content-Length', contentLength);
    }
    headers.set('Cache-Control', 'public, max-age=60');
    return new Response(upstream.body, { status: 200, headers });
  } catch (error) {
    clearTimeout(timeoutId);
    return NextResponse.json(
      { error: '拉取直播流失败', details: (error as Error).message },
      { status: 502 }
    );
  }
}
