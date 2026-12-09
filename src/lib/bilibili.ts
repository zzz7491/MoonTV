/* eslint-disable @typescript-eslint/no-explicit-any, no-console */

// Bilibili 板块（卡 2）：只用公开接口——热门（x/web-interface/
// popular）与搜索（x/web-interface/wbi/search/type + WBI 签名；旧
// search/type 路径上游已改回 HTML 错误页，直连与代请求统一走 wbi 路径）。
// WBI 签名是 Bilibili 公开的接口签名算法（nav 接口取 img/sub
// key、固定置换表生成 mixin key、参数排序后 MD5），实现思路与
// Enhanced 的 bilibili-wbi.ts 一致（CC BY-NC-SA），代码自研。
// 不做扫码登录、不存 Cookie；播放走官方 embed 播放器 iframe，
// 不过本站流量、不碰任何登录态接口。
//
// 出口回落（契约 v1.2）：本站部署在 Cloudflare，机房出口 IP 直连
// B 站 API 常被风控（-412 等）。数据层一律「先直连、失败或命中
// 风控错误码即经 Mac 伴随服务（家里出口）代请求回落」；伴随未
// 配置或代请求亦失败时抛错，路由层保持既有静默降级口径。

import {
  companionBilibiliNav,
  companionBilibiliPopular,
  companionBilibiliSearch,
  isCompanionConfigured,
} from './companion';
import { withMemoryCache } from './memory-cache';
import { PlatformVideoItem } from './types';

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';
const REFERER = 'https://www.bilibili.com';

// ---- MD5（RFC 1321，自研实现；Edge 运行时没有 Node crypto 的 md5
// 之外的稳定选项，Web Crypto 不支持 MD5，故内置纯 TS 版） ----
const MD5_S: number[] = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];
const MD5_K: number[] = Array.from({ length: 64 }, (_, i) =>
  Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296)
);

/** UTF-8 编码（自研，避免依赖 TextEncoder 的环境差异） */
function utf8Bytes(input: string): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < input.length; i++) {
    let cp = input.charCodeAt(i);
    if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < input.length) {
      const lo = input.charCodeAt(i + 1);
      if (lo >= 0xdc00 && lo <= 0xdfff) {
        cp = 0x10000 + ((cp - 0xd800) << 10) + (lo - 0xdc00);
        i++;
      }
    }
    if (cp < 0x80) {
      out.push(cp);
    } else if (cp < 0x800) {
      out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    } else if (cp < 0x10000) {
      out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    } else {
      out.push(
        0xf0 | (cp >> 18),
        0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f)
      );
    }
  }
  return new Uint8Array(out);
}

export function md5(input: string): string {
  const bytes = utf8Bytes(input);
  const bitLen = bytes.length * 8;
  const padded = new Uint8Array(((bytes.length + 9 + 63) >> 6) << 6);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, bitLen >>> 0, true);
  view.setUint32(padded.length - 4, Math.floor(bitLen / 4294967296), true);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;

  const rotl = (x: number, n: number) => (x << n) | (x >>> (32 - n));

  for (let offset = 0; offset < padded.length; offset += 64) {
    const m: number[] = [];
    for (let j = 0; j < 16; j++) {
      m[j] = view.getUint32(offset + j * 4, true);
    }
    let a = a0;
    let b = b0;
    let c = c0;
    let d = d0;
    for (let i = 0; i < 64; i++) {
      let f: number;
      let g: number;
      if (i < 16) {
        f = (b & c) | (~b & d);
        g = i;
      } else if (i < 32) {
        f = (d & b) | (~d & c);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        f = b ^ c ^ d;
        g = (3 * i + 5) % 16;
      } else {
        f = c ^ (b | ~d);
        g = (7 * i) % 16;
      }
      const tmp = d;
      d = c;
      c = b;
      const sum = (a + f + MD5_K[i] + m[g]) | 0;
      b = (b + rotl(sum, MD5_S[i])) | 0;
      a = tmp;
    }
    a0 = (a0 + a) | 0;
    b0 = (b0 + b) | 0;
    c0 = (c0 + c) | 0;
    d0 = (d0 + d) | 0;
  }

  const hex = (n: number) => {
    let out = '';
    for (let i = 0; i < 4; i++) {
      out += ((n >>> (i * 8)) & 0xff).toString(16).padStart(2, '0');
    }
    return out;
  };
  return hex(a0) + hex(b0) + hex(c0) + hex(d0);
}

// ---- WBI 签名 ----
const MIXIN_KEY_ENC_TAB = [
  46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49,
  33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40,
  61, 26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11,
  36, 20, 34, 44, 52,
];

async function fetchJson(
  url: string,
  timeoutMs = 8000,
  withBuvid = false
): Promise<any> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers: Record<string, string> = {
      'User-Agent': UA,
      Referer: REFERER,
      Accept: 'application/json',
    };
    if (withBuvid) {
      const buvid = await getBuvid().catch(() => '');
      if (buvid) headers.Cookie = buvid;
    }
    const resp = await fetch(url, {
      signal: controller.signal,
      headers,
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const text = await resp.text();
    try {
      return JSON.parse(text);
    } catch {
      // 风控时上游会回 HTML 验证页而非 JSON
      throw new Error('上游返回非 JSON（疑似风控拦截）');
    }
  } finally {
    clearTimeout(timer);
  }
}

/** 取 buvid3/buvid4（公开 spi 接口，搜索风控通行用，缓存 1 小时） */
async function getBuvid(): Promise<string> {
  return withMemoryCache('bilibili:buvid', 60 * 60 * 1000, async () => {
    const data = await fetchJson(
      'https://api.bilibili.com/x/frontend/finger/spi'
    );
    const b3 = data?.data?.b_3;
    const b4 = data?.data?.b_4;
    if (!b3) return '';
    return b4 ? `buvid3=${b3}; buvid4=${b4}` : `buvid3=${b3}`;
  });
}

/** B 站风控类错误码：命中即视为直连被风控，触发伴随代请求回落 */
const RISK_CONTROL_CODES = new Set([-412, -352, -799, -509]);

function isRiskControl(data: any): boolean {
  return (
    !!data && typeof data.code === 'number' && RISK_CONTROL_CODES.has(data.code)
  );
}

/**
 * 直连优先、伴随回落的统一取数口径：
 * - 直连成功且未命中风控码 → 用直连结果；
 * - 直连抛错（网络/HTTP/非 JSON）或命中风控码 → 改走伴随代请求；
 * - 伴随未配置 → 原样抛直连错误（保持未配伴随时的既有行为）；
 * - 伴随亦失败 → 抛伴随错误，路由层统一降级为 upstream_unavailable。
 */
async function biliWithFallback(
  directFn: () => Promise<any>,
  companionFn: () => Promise<any>
): Promise<any> {
  try {
    const data = await directFn();
    if (isRiskControl(data)) {
      throw new Error(
        `Bilibili 风控拦截 code=${data.code} ${data.message || ''}`
      );
    }
    return data;
  } catch (e) {
    if (!isCompanionConfigured()) throw e;
    return companionFn();
  }
}

/** 取 WBI mixin key（nav 公开接口，内存缓存 1 小时） */
async function getMixinKey(): Promise<string> {
  return withMemoryCache('bilibili:wbi-mixin', 60 * 60 * 1000, async () => {
    const data = await biliWithFallback(
      () => fetchJson('https://api.bilibili.com/x/web-interface/nav'),
      () => companionBilibiliNav()
    );
    const imgUrl: string = data?.data?.wbi_img?.img_url || '';
    const subUrl: string = data?.data?.wbi_img?.sub_url || '';
    const imgKey = imgUrl.slice(imgUrl.lastIndexOf('/') + 1, imgUrl.lastIndexOf('.'));
    const subKey = subUrl.slice(subUrl.lastIndexOf('/') + 1, subUrl.lastIndexOf('.'));
    const raw = imgKey + subKey;
    return MIXIN_KEY_ENC_TAB.map((idx) => raw[idx] || '').join('').slice(0, 32);
  });
}

/** 给参数加 WBI 签名，返回 query string（纯逻辑部分可单测） */
export function signWbiParams(
  params: Record<string, string | number>,
  mixinKey: string,
  wts: number
): string {
  const merged: Record<string, string> = { ...params, wts: String(wts) };
  const keys = Object.keys(merged).sort();
  const query = keys
    .map((k) => {
      const v = String(merged[k]).replace(/[!'()*]/g, '');
      return `${encodeURIComponent(k)}=${encodeURIComponent(v)}`;
    })
    .join('&');
  const wRid = md5(query + mixinKey);
  return `${query}&w_rid=${wRid}`;
}

function parseDuration(value?: string | number): number {
  if (typeof value === 'number') return Math.max(0, Math.floor(value));
  if (!value) return 0;
  const parts = value.split(':').map((p) => parseInt(p, 10) || 0);
  return parts.reduce((acc, n) => acc * 60 + n, 0);
}

function normalizeBiliItem(raw: any): PlatformVideoItem | null {
  const bvid = raw?.bvid;
  if (!bvid) return null;
  const pic: string = raw.pic || '';
  return {
    platform: 'bilibili',
    id: bvid,
    title: String(raw.title || '').replace(/<[^>]+>/g, ''),
    cover: pic.startsWith('//') ? `https:${pic}` : pic,
    // 热门接口是 owner.name / stat.view，搜索接口是 author / play，两边都兼容
    author: String(raw.author || raw.owner?.name || ''),
    duration: parseDuration(raw.duration),
    play_count: Number(raw.play ?? raw.stat?.view ?? 0),
    published_at: raw.pubdate ? Number(raw.pubdate) * 1000 : 0,
    embed_url: `https://player.bilibili.com/player.html?bvid=${bvid}&page=1&high_quality=1&danmaku=0`,
  };
}

/** 热门（公开接口，无需签名；直连被风控时经伴随代请求回落） */
export async function getBilibiliPopular(
  pn = 1,
  ps = 20
): Promise<PlatformVideoItem[]> {
  const data = await biliWithFallback(
    () =>
      fetchJson(
        `https://api.bilibili.com/x/web-interface/popular?ps=${ps}&pn=${pn}`
      ),
    () => companionBilibiliPopular(pn, ps)
  );
  if (data?.code !== 0) throw new Error(`Bilibili 热门接口 code=${data?.code}`);
  const list: any[] = data?.data?.list || [];
  return list
    .map(normalizeBiliItem)
    .filter((x): x is PlatformVideoItem => x !== null);
}

/** 构造已 WBI 签名的搜索 query 串（直连与代请求共用，只换出口） */
async function buildSignedSearchQuery(
  keyword: string,
  page: number
): Promise<string> {
  const mixinKey = await getMixinKey();
  return signWbiParams(
    {
      search_type: 'video',
      keyword,
      page,
      order: 'totalrank',
      duration: 0,
      tids: 0,
    },
    mixinKey,
    Math.floor(Date.now() / 1000)
  );
}

/** 搜索（WBI 签名；直连被风控时经伴随代请求回落，buvid 由伴随附带） */
export async function searchBilibili(
  keyword: string,
  page = 1
): Promise<PlatformVideoItem[]> {
  const data = await biliWithFallback(
    async () => {
      const query = await buildSignedSearchQuery(keyword, page);
      return fetchJson(
        `https://api.bilibili.com/x/web-interface/wbi/search/type?${query}`,
        8000,
        true
      );
    },
    async () => {
      const query = await buildSignedSearchQuery(keyword, page);
      return companionBilibiliSearch(query);
    }
  );
  if (data?.code !== 0) {
    throw new Error(`Bilibili 搜索接口 code=${data?.code} ${data?.message || ''}`);
  }
  const list: any[] = data?.data?.result || [];
  return list
    .map(normalizeBiliItem)
    .filter((x): x is PlatformVideoItem => x !== null);
}
