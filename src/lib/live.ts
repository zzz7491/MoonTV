/* eslint-disable @typescript-eslint/no-explicit-any, no-console */

// 直播模块（服务端）：订阅源运行时拉取 + m3u 解析 + 内存缓存 + 多源容错
//
// 设计要点（mo 定版硬要求：源必须自动更新，不许存死列表）：
// - 代码/配置里只保存订阅 URL（config.json 的 live_sources），频道清单
//   永远来自订阅链接的运行时拉取，解析结果只进内存缓存，绝不落盘、
//   绝不写入 D1。
// - 缓存 TTL 1 小时（直播源在源站侧每几小时更新一次，1 小时既能跟上
//   源站更新节奏，又避免每次打开页面都去拉 GitHub raw）。
// - 多源容错：按配置顺序逐个尝试，第一个成功即用；全部失败时若有旧
//   缓存则返回旧缓存（stale-if-error），绝不返回空列表。

import type { LiveSource } from './config';
import runtimeConfig from './runtime';

export interface LiveChannel {
  name: string;
  logo: string;
  group: string;
  url: string;
  /** m3u 的 tvg-id，二期接 EPG 节目单（公共 EPG 订阅）时按此字段对齐，先预留 */
  tvgId?: string;
}

export interface LiveGroup {
  name: string;
  channels: LiveChannel[];
}

export interface LiveChannelsResult {
  sourceKey: string;
  sourceName: string;
  total: number;
  groups: LiveGroup[];
  /** 本次清单实际拉取成功的时间（epoch ms）；返回旧缓存时为旧缓存的时间 */
  fetchedAt: number;
  /** true 表示源站全部拉取失败、返回的是上一次的缓存清单 */
  stale: boolean;
}

/** 直播清单缓存 TTL：1 小时 */
export const LIVE_CACHE_TTL_MS = 60 * 60 * 1000;

const FETCH_TIMEOUT_MS = 10000;
const FETCH_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';

/** 读取 config.json 中的直播订阅源（与 config.ts 相同的文件/编译时双通道） */
export function getLiveSources(): LiveSource[] {
  let raw: any = runtimeConfig as any;
  if (process.env.DOCKER_ENV === 'true') {
    try {
      // eslint-disable-next-line @typescript-eslint/no-implied-eval
      const _require = eval('require') as NodeRequire;
      const fs = _require('fs') as typeof import('fs');
      const path = _require('path') as typeof import('path');
      const configPath = path.join(process.cwd(), 'config.json');
      raw = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
    } catch (e) {
      console.error('读取直播源配置失败，回退到编译时配置:', e);
      raw = runtimeConfig as any;
    }
  }
  const sources = (raw?.live_sources || []) as LiveSource[];
  return sources.filter((s) => s && s.url && /^https?:\/\//.test(s.url));
}

/** 解析 m3u 文本为分组频道列表（保持源文件中的分组出现顺序） */
export function parseM3u(text: string): LiveGroup[] {
  const lines = text.split(/\r?\n/);
  const groupMap = new Map<string, LiveChannel[]>();
  const seenUrls = new Set<string>();
  let pending: {
    name: string;
    logo: string;
    group: string;
    tvgId?: string;
  } | null = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('#EXTINF')) {
      const attrs: Record<string, string> = {};
      const attrRe = /([a-zA-Z0-9-]+)="([^"]*)"/g;
      let m: RegExpExecArray | null;
      while ((m = attrRe.exec(line)) !== null) {
        attrs[m[1]] = m[2];
      }
      const commaIdx = line.lastIndexOf(',');
      const name = commaIdx >= 0 ? line.slice(commaIdx + 1).trim() : '';
      pending = {
        name: name || attrs['tvg-name'] || '未知频道',
        logo: attrs['tvg-logo'] || '',
        group: (attrs['group-title'] || '其他').trim() || '其他',
        tvgId: attrs['tvg-id'] || undefined,
      };
    } else if (line.startsWith('#')) {
      continue;
    } else if (pending) {
      const url = line;
      // 只收 http/https 流；跳过“更新时间”类伪频道条目；同源内按 URL 去重
      if (
        /^https?:\/\//.test(url) &&
        !/更新(时间|日期)/.test(pending.group) &&
        !seenUrls.has(url)
      ) {
        seenUrls.add(url);
        const arr = groupMap.get(pending.group) || [];
        arr.push({ ...pending, url });
        groupMap.set(pending.group, arr);
      }
      pending = null;
    }
  }

  return Array.from(groupMap.entries()).map(([name, channels]) => ({
    name,
    channels,
  }));
}

async function fetchSubscription(source: LiveSource): Promise<LiveGroup[]> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const resp = await fetch(source.url, {
      signal: controller.signal,
      headers: { 'User-Agent': FETCH_UA, Accept: '*/*' },
      redirect: 'follow',
    });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    const text = await resp.text();
    if (!text.includes('#EXTINF')) {
      throw new Error('订阅内容不是有效的 m3u');
    }
    const groups = parseM3u(text);
    const total = groups.reduce((n, g) => n + g.channels.length, 0);
    if (total < 10) {
      throw new Error(`订阅解析出的频道过少（${total}）`);
    }
    return groups;
  } finally {
    clearTimeout(timeoutId);
  }
}

interface LiveCacheEntry {
  result: LiveChannelsResult;
  expiresAt: number;
}

let liveCache: LiveCacheEntry | null = null;
let liveInflight: Promise<LiveChannelsResult> | null = null;

/**
 * 不可播条目过滤（2026-12-09 电影频道全灭排查结论，报告见
 * ~/workspace/moontv-live/MOVIE-CHANNELS-REPORT.md）：
 * live.metshop.top 是虎牙/YY 轮播流的聚合跳转域名，实测其全部条目都
 * 302 跳到 *.flv.huya.com 的 FLV 直播流（源是活的、双点实测 200），
 * 但本站播放器只有 hls.js、FLV 播不了，留在列表里用户点一个死一个
 * （转圈→加载失败）。在播放器支持 FLV 之前，先把这类条目滤掉，
 * 避免「满列表假频道」。若日后播放器接入 mpegts.js，删掉此过滤即可。
 */
const UNPLAYABLE_HOSTS = new Set(['live.metshop.top']);

function isUnplayable(channel: LiveChannel): boolean {
  try {
    return UNPLAYABLE_HOSTS.has(new URL(channel.url).hostname);
  } catch {
    return false;
  }
}

/** 跨源分组名对齐：iptv-org 的英文组名并入对应的中文组 */
const GROUP_ALIASES: Record<string, string> = {
  Movies: '电影频道',
};

/** URL 是否长得像可直接播的 HLS 播放列表（同名频道多地址时择优用） */
function looksLikeHls(url: string): boolean {
  try {
    return new URL(url).pathname.includes('.m3u8');
  } catch {
    return url.includes('.m3u8');
  }
}

/**
 * 多源合并（2026-12-09 改版）：旧逻辑是「第一个成功的源整表采用、其余
 * 源仅作整表备份」，结果 suxuang/iptv-org 里的好频道（如 CCTV-6 的可用
 * 地址）永远露不出来。改为：所有源都拉、按组名归并、同名频道只留一条
 * （优先 .m3u8 地址，其次先配置的源），单个源失败不影响其余源。
 */
export function mergeLiveGroups(
  perSource: { source: LiveSource; groups: LiveGroup[] }[]
): LiveGroup[] {
  const groupOrder: string[] = [];
  const groupMap = new Map<string, Map<string, LiveChannel>>();
  for (const { groups } of perSource) {
    for (const group of groups) {
      const gname = GROUP_ALIASES[group.name] || group.name;
      if (!groupMap.has(gname)) {
        groupMap.set(gname, new Map());
        groupOrder.push(gname);
      }
      const byName = groupMap.get(gname)!;
      for (const channel of group.channels) {
        if (isUnplayable(channel)) continue;
        const key = channel.name.trim();
        const kept = byName.get(key);
        if (!kept) {
          byName.set(key, { ...channel, group: gname });
        } else if (!looksLikeHls(kept.url) && looksLikeHls(channel.url)) {
          // 同名频道已有非 HLS 地址、新地址是 HLS：换成更可能播得出的
          byName.set(key, { ...channel, group: gname });
        }
      }
    }
  }
  return groupOrder
    .map((name) => ({
      name,
      channels: Array.from(groupMap.get(name)!.values()),
    }))
    .filter((g) => g.channels.length > 0);
}

async function refreshLiveChannels(): Promise<LiveChannelsResult> {
  const sources = getLiveSources();
  const errors: string[] = [];
  const perSource: { source: LiveSource; groups: LiveGroup[] }[] = [];
  for (const source of sources) {
    try {
      const groups = await fetchSubscription(source);
      perSource.push({ source, groups });
    } catch (e) {
      errors.push(`${source.key}: ${(e as Error).message}`);
      console.error(`直播源拉取失败（${source.name}）:`, e);
    }
  }
  if (perSource.length > 0) {
    const groups = mergeLiveGroups(perSource);
    const result: LiveChannelsResult = {
      sourceKey: perSource.map((p) => p.source.key).join('+'),
      sourceName:
        perSource.length === 1
          ? perSource[0].source.name
          : `${perSource.length} 个直播源合并`,
      total: groups.reduce((n, g) => n + g.channels.length, 0),
      groups,
      fetchedAt: Date.now(),
      stale: false,
    };
    liveCache = { result, expiresAt: Date.now() + LIVE_CACHE_TTL_MS };
    return result;
  }
  // 全部源失败：有旧缓存就返回旧缓存（stale-if-error），绝不返回空列表
  if (liveCache) {
    return { ...liveCache.result, stale: true };
  }
  throw new Error(`全部直播源拉取失败：${errors.join('; ')}`);
}

/**
 * 获取直播频道清单。
 * 缓存未过期直接返回缓存；过期则重新拉取（多源容错 + stale-if-error）。
 * force=true 时跳过缓存新鲜度检查强制刷新（失败仍回退旧缓存）。
 */
export async function getLiveChannels(
  force = false
): Promise<LiveChannelsResult> {
  if (!force && liveCache && Date.now() < liveCache.expiresAt) {
    return liveCache.result;
  }
  if (!liveInflight) {
    liveInflight = refreshLiveChannels().finally(() => {
      liveInflight = null;
    });
  }
  return liveInflight;
}

/** 把上游播放列表中的 URI 逐条改写为本站代理地址（解决 http 混合内容与跨域） */
export function rewritePlaylist(text: string, baseUrl: string): string {
  const toProxy = (uri: string): string => {
    const trimmed = uri.trim();
    if (!trimmed || trimmed.startsWith('data:')) return uri;
    try {
      const abs = new URL(trimmed, baseUrl).toString();
      if (!/^https?:\/\//.test(abs)) return uri;
      return `/api/live/proxy?url=${encodeURIComponent(abs)}`;
    } catch {
      return uri;
    }
  };

  return text
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith('#')) {
        // 处理 EXT-X-KEY / EXT-X-MAP / EXT-X-MEDIA 等标签里的 URI="..."
        if (trimmed.includes('URI="')) {
          return line.replace(/URI="([^"]+)"/g, (_all, uri: string) => {
            return `URI="${toProxy(uri)}"`;
          });
        }
        return line;
      }
      return toProxy(trimmed);
    })
    .join('\n');
}
