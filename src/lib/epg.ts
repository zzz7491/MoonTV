/* eslint-disable @typescript-eslint/no-explicit-any, no-console */

// 直播 EPG 节目单（服务端）：XMLTV 拉取 + 按台名/tvg-id 匹配 + 内存缓存
//
// 实现思路借鉴官方 LunaTV 的 parseEpg（MoonTechLab/LunaTV，
// CC BY-NC-SA 4.0，见仓内 NOTICE.md）：订阅源上配 epg 地址，服务端
// 拉取 XMLTV 后只保留本站频道用得上的节目，接口侧给出「正在播 /
// 下一档」与单频道节目单。
//
// 与直播清单同一套容错哲学（mo 定版）：
// - 缓存 TTL 跟随直播清单（1 小时，LIVE_CACHE_TTL_MS）；
// - 刷新失败返回旧缓存并标 stale；从来没成功过则返回 null；
// - EPG 是纯增强：任何失败都只是「没有节目单」，绝不拖累频道清单。
//
// 匹配口径：两个实测可用的 EPG 源（51zmt、epg.pw CN 版）的 channel
// id 都是数字序号，真正的对齐键是 <display-name> 台名。因此解析时
// 以「规范化台名」建索引，查询时按 [tvgId, 台名, 去 CCTV 前缀变体]
// 逐个候选尝试。规范化 = 去空白/连字符后大写（CCTV-6 与 CCTV6 同键）。

import { getLiveSources, LIVE_CACHE_TTL_MS } from './live';

export interface EpgProgramme {
  title: string;
  desc?: string;
  /** 开始时间（epoch ms） */
  start: number;
  /** 结束时间（epoch ms） */
  stop: number;
}

export interface EpgNowNext {
  current?: EpgProgramme;
  next?: EpgProgramme;
}

export interface EpgData {
  /** 规范化台名 -> 节目表（按开始时间升序） */
  byName: Map<string, EpgProgramme[]>;
  /** 本份 EPG 实际拉取成功的时间（epoch ms） */
  fetchedAt: number;
}

export interface EpgResult {
  data: EpgData;
  /** true 表示本次刷新失败、返回的是旧缓存 */
  stale: boolean;
}

const FETCH_TIMEOUT_MS = 20000;
const MAX_EPG_BYTES = 40 * 1024 * 1024;
const FETCH_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';

/** EPG 总开关：环境变量 LIVE_EPG_ENABLED=false 时整功能关闭 */
export function isEpgEnabled(): boolean {
  return process.env.LIVE_EPG_ENABLED !== 'false';
}

/** 收集全部直播源配置的 epg 地址（去重、只收 http/https） */
export function getEpgUrls(): string[] {
  const urls = getLiveSources()
    .map((s) => s.epg)
    .filter((u): u is string => !!u && /^https?:\/\//.test(u));
  return Array.from(new Set(urls));
}

/** 台名规范化：去空白与连字符、大写，作为 EPG 索引键 */
export function normalizeEpgName(name: string): string {
  return name
    .trim()
    .toUpperCase()
    .replace(/[\s\-－—_·]/g, '');
}

/**
 * 生成一个频道的 EPG 查询候选键（按优先级排序、去重）：
 * tvgId、台名、以及 CCTV 前缀的加/减变体（清单里有「CCTV怀旧剧场」
 * 这类名，EPG 里可能只登记「怀旧剧场」，反之亦然）。
 */
export function epgCandidateKeys(channel: {
  name: string;
  tvgId?: string;
}): string[] {
  const raw = [channel.tvgId, channel.name].filter(
    (v): v is string => !!v && !!v.trim()
  );
  const keys: string[] = [];
  const push = (v: string) => {
    const k = normalizeEpgName(v);
    if (k && !keys.includes(k)) keys.push(k);
  };
  raw.forEach(push);
  raw.forEach((v) => {
    const t = v.trim();
    if (/^cctv/i.test(t)) push(t.replace(/^cctv/i, ''));
    else push(`CCTV${t}`);
  });
  return keys;
}

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, n: string) =>
      String.fromCodePoint(parseInt(n, 10))
    )
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, n: string) =>
      String.fromCodePoint(parseInt(n, 16))
    )
    .replace(/&amp;/g, '&');
}

/** 解析 XMLTV 时间 "20261209103239 +0800" 为 epoch ms；无时区按 UTC */
export function parseXmltvTime(raw: string): number {
  const m = raw
    .trim()
    .match(
      /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?\s*([+-]\d{4})?$/
    );
  if (!m) return NaN;
  const [, y, mo, d, h, mi, s, tz] = m;
  let ms = Date.UTC(
    parseInt(y, 10),
    parseInt(mo, 10) - 1,
    parseInt(d, 10),
    parseInt(h, 10),
    parseInt(mi, 10),
    parseInt(s || '0', 10)
  );
  if (tz) {
    const sign = tz.startsWith('-') ? -1 : 1;
    const offMin =
      sign *
      (parseInt(tz.slice(1, 3), 10) * 60 + parseInt(tz.slice(3, 5), 10));
    ms -= offMin * 60 * 1000;
  }
  return ms;
}

/**
 * 解析一份 XMLTV 文本，只保留窗口内的节目：
 * stop >= now-2h 且 start <= now+36h（EPG 缓存 1 小时，窗口留足余量，
 * 同时把几万条节目压到可用规模）。
 */
export function parseXmltv(text: string, now = Date.now()): EpgData {
  const winStart = now - 2 * 60 * 60 * 1000;
  const winEnd = now + 36 * 60 * 60 * 1000;

  // channel id -> 全部 display-name
  const channelNames = new Map<string, string[]>();
  const channelRe = /<channel\b[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/channel>/g;
  let cm: RegExpExecArray | null;
  while ((cm = channelRe.exec(text)) !== null) {
    const names: string[] = [];
    const nameRe = /<display-name[^>]*>([^<]*)<\/display-name>/g;
    let nm: RegExpExecArray | null;
    while ((nm = nameRe.exec(cm[2])) !== null) {
      const n = decodeXmlEntities(nm[1]).trim();
      if (n) names.push(n);
    }
    if (names.length > 0) channelNames.set(cm[1], names);
  }

  const byName = new Map<string, EpgProgramme[]>();
  // 属性顺序各源不同（51zmt 是 start/stop/channel，epg.pw 是
  // channel/start/stop），先整段匹配开标签再逐个取属性，与顺序无关
  const progRe = /<programme\b([^>]*)>([\s\S]*?)<\/programme>/g;
  let pm: RegExpExecArray | null;
  while ((pm = progRe.exec(text)) !== null) {
    const attrs = pm[1];
    const startRaw = attrs.match(/\bstart="([^"]+)"/)?.[1];
    const stopRaw = attrs.match(/\bstop="([^"]+)"/)?.[1];
    const channelId = attrs.match(/\bchannel="([^"]+)"/)?.[1];
    if (!startRaw || !stopRaw || !channelId) continue;
    const start = parseXmltvTime(startRaw);
    const stop = parseXmltvTime(stopRaw);
    if (isNaN(start) || isNaN(stop)) continue;
    if (stop < winStart || start > winEnd) continue;
    const names = channelNames.get(channelId);
    if (!names) continue;
    const titleM = pm[2].match(/<title[^>]*>([^<]*)<\/title>/);
    if (!titleM) continue;
    const descM = pm[2].match(/<desc[^>]*>([^<]*)<\/desc>/);
    const programme: EpgProgramme = {
      title: decodeXmlEntities(titleM[1]).trim(),
      desc: descM ? decodeXmlEntities(descM[1]).trim() || undefined : undefined,
      start,
      stop,
    };
    for (const name of names) {
      const key = normalizeEpgName(name);
      if (!key) continue;
      const arr = byName.get(key) || [];
      arr.push(programme);
      byName.set(key, arr);
    }
  }

  // 排序 + 去重（同一节目可能经多个 display-name/源重复进入）
  byName.forEach((arr, key) => {
    arr.sort((a, b) => a.start - b.start);
    byName.set(
      key,
      arr.filter(
        (p, i) =>
          i === 0 || p.start !== arr[i - 1].start || p.title !== arr[i - 1].title
      )
    );
  });

  return { byName, fetchedAt: now };
}

async function fetchEpgText(url: string): Promise<string> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const resp = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': FETCH_UA, Accept: '*/*' },
      redirect: 'follow',
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const len = parseInt(resp.headers.get('content-length') || '0', 10);
    if (len > MAX_EPG_BYTES) {
      throw new Error(`EPG 文件过大（${len} 字节）`);
    }
    const text = await resp.text();
    if (text.length > MAX_EPG_BYTES) {
      throw new Error(`EPG 文件过大（${text.length} 字节）`);
    }
    if (!text.includes('<programme')) {
      throw new Error('EPG 内容不是有效的 XMLTV');
    }
    return text;
  } finally {
    clearTimeout(timeoutId);
  }
}

interface EpgCacheEntry {
  result: EpgResult;
  expiresAt: number;
}

let epgCache: EpgCacheEntry | null = null;
let epgInflight: Promise<EpgResult | null> | null = null;

async function refreshEpg(): Promise<EpgResult | null> {
  const urls = getEpgUrls();
  if (urls.length === 0) return null;
  const merged = new Map<string, EpgProgramme[]>();
  // 多源并行拉取（EPG 文件是 MB 级，串行会把冷启动拖到几十秒）
  const settled = await Promise.all(
    urls.map(async (url) => {
      try {
        const text = await fetchEpgText(url);
        return parseXmltv(text);
      } catch (e) {
        console.error(`EPG 拉取失败（${url}）:`, e);
        return null;
      }
    })
  );
  let okCount = 0;
  for (const parsed of settled) {
    if (!parsed) continue;
    okCount++;
    parsed.byName.forEach((arr, key) => {
      const cur = merged.get(key) || [];
      merged.set(key, cur.concat(arr));
    });
  }
  if (okCount === 0) {
    // 全部失败：有旧缓存回旧缓存（stale），没有就 null（页面无节目单）
    if (epgCache) return { data: epgCache.result.data, stale: true };
    return null;
  }
  merged.forEach((arr, key) => {
    arr.sort((a, b) => a.start - b.start);
    merged.set(
      key,
      arr.filter(
        (p, i) =>
          i === 0 || p.start !== arr[i - 1].start || p.title !== arr[i - 1].title
      )
    );
  });
  const result: EpgResult = {
    data: { byName: merged, fetchedAt: Date.now() },
    stale: false,
  };
  epgCache = { result, expiresAt: Date.now() + LIVE_CACHE_TTL_MS };
  return result;
}

/**
 * 获取 EPG 数据（缓存 1 小时、并发去重、失败回旧缓存）。
 * 未启用或无可用数据时返回 null，调用方据此静默降级。
 */
export async function getEpg(force = false): Promise<EpgResult | null> {
  if (!isEpgEnabled()) return null;
  if (!force && epgCache && Date.now() < epgCache.expiresAt) {
    return epgCache.result;
  }
  if (!epgInflight) {
    epgInflight = refreshEpg()
      .catch((e) => {
        console.error('EPG 刷新失败:', e);
        return epgCache ? { data: epgCache.result.data, stale: true } : null;
      })
      .finally(() => {
        epgInflight = null;
      });
  }
  return epgInflight;
}

function lookupProgrammes(
  data: EpgData,
  candidateKeys: string[]
): EpgProgramme[] | undefined {
  for (const key of candidateKeys) {
    const arr = data.byName.get(key);
    if (arr && arr.length > 0) return arr;
  }
  return undefined;
}

/** 按候选键查「正在播 / 下一档」；无数据返回 undefined */
export function getEpgNowNext(
  result: EpgResult,
  candidateKeys: string[],
  now = Date.now()
): EpgNowNext | undefined {
  const arr = lookupProgrammes(result.data, candidateKeys);
  if (!arr) return undefined;
  let current: EpgProgramme | undefined;
  let next: EpgProgramme | undefined;
  for (const p of arr) {
    if (p.start <= now && now < p.stop) {
      current = p;
    } else if (p.start > now) {
      next = p;
      break;
    }
  }
  if (!current && !next) return undefined;
  return { current, next };
}

/** 按候选键查某频道从当前时刻往后的节目单（供单频道节目表接口） */
export function getEpgProgrammes(
  result: EpgResult,
  candidateKeys: string[],
  now = Date.now()
): EpgProgramme[] {
  const arr = lookupProgrammes(result.data, candidateKeys);
  if (!arr) return [];
  // 留当前正在播的一档在最前，其后按时间往下翻（最多 60 条防响应过大）
  return arr.filter((p) => p.stop > now).slice(0, 60);
}
