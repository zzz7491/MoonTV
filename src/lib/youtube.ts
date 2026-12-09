/* eslint-disable @typescript-eslint/no-explicit-any, no-console */

// YouTube 板块（卡 2）：YouTube Data API v3 官方接口。API Key 只
// 从 Pages 环境变量 YOUTUBE_API_KEY 读，未配置时整区静默关闭
// （接口回 { enabled: false }）。播放走 youtube-nocookie 官方
// embed，不代理视频流。搜索两段式：search 取 id → videos 补
// 时长/播放量。

import { PlatformVideoItem } from './types';

const API_BASE = 'https://www.googleapis.com/youtube/v3';

export interface YouTubeConfig {
  enabled: boolean;
  defaultRegion: string;
}

export function getYouTubeConfig(): YouTubeConfig {
  return {
    enabled: !!process.env.YOUTUBE_API_KEY,
    defaultRegion: process.env.YOUTUBE_REGION || 'HK',
  };
}

/** ISO8601 时长（PT#H#M#S）→ 秒（纯函数，可单测） */
export function parseIsoDuration(iso?: string): number {
  if (!iso) return 0;
  const m = iso.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
  if (!m) return 0;
  return (
    (parseInt(m[1] || '0', 10) || 0) * 3600 +
    (parseInt(m[2] || '0', 10) || 0) * 60 +
    (parseInt(m[3] || '0', 10) || 0)
  );
}

async function ytFetch(path: string, params: Record<string, string>): Promise<any> {
  const key = process.env.YOUTUBE_API_KEY as string;
  const url = new URL(`${API_BASE}/${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  url.searchParams.set('key', key);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const resp = await fetch(url.toString(), {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!resp.ok) throw new Error(`YouTube API HTTP ${resp.status}`);
    return await resp.json();
  } finally {
    clearTimeout(timer);
  }
}

function toItem(id: string, snippet: any, detail?: any): PlatformVideoItem {
  const thumbs = snippet?.thumbnails || {};
  const cover =
    thumbs.medium?.url || thumbs.high?.url || thumbs.default?.url || '';
  return {
    platform: 'youtube',
    id,
    title: String(snippet?.title || ''),
    cover,
    author: String(snippet?.channelTitle || ''),
    duration: parseIsoDuration(detail?.contentDetails?.duration),
    play_count: Number(detail?.statistics?.viewCount || 0),
    published_at: snippet?.publishedAt
      ? Date.parse(snippet.publishedAt) || 0
      : 0,
    embed_url: `https://www.youtube-nocookie.com/embed/${id}`,
  };
}

/** 按 id 批量补时长/播放量 */
async function enrich(ids: string[]): Promise<Map<string, any>> {
  const map = new Map<string, any>();
  if (ids.length === 0) return map;
  const data = await ytFetch('videos', {
    part: 'contentDetails,statistics',
    id: ids.join(','),
  });
  for (const item of data?.items || []) {
    map.set(item.id, item);
  }
  return map;
}

export async function searchYouTube(
  keyword: string,
  maxResults = 20
): Promise<PlatformVideoItem[]> {
  const data = await ytFetch('search', {
    part: 'snippet',
    type: 'video',
    q: keyword,
    maxResults: String(maxResults),
    safeSearch: 'none',
  });
  const entries: { id: string; snippet: any }[] = (data?.items || [])
    .map((it: any) => ({ id: it?.id?.videoId, snippet: it?.snippet }))
    .filter((x: any) => !!x.id);
  const details = await enrich(entries.map((e) => e.id));
  return entries.map((e) => toItem(e.id, e.snippet, details.get(e.id)));
}

export async function getYouTubePopular(
  region: string,
  maxResults = 20
): Promise<PlatformVideoItem[]> {
  const data = await ytFetch('videos', {
    part: 'snippet,contentDetails,statistics',
    chart: 'mostPopular',
    regionCode: region,
    maxResults: String(maxResults),
  });
  return (data?.items || []).map((it: any) => toItem(it.id, it.snippet, it));
}
