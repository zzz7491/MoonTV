/* eslint-disable @typescript-eslint/no-explicit-any, no-console */

// TMDB 详情增强（服务端）：按标题+年份匹配 TMDB 条目，取演职员/剧照/
// 相似影片补齐详情页。实现子集借鉴 LunaTV Enhanced 的 tmdb.client
// （SzeMeng76/LunaTV，CC BY-NC-SA 4.0，见仓内 NOTICE.md）：API v3
// 封装、结果归一、带缓存、端点可配（原版经其 VideoProxyConfig 绕访问
// 限制，本版改为环境变量配置端点/镜像，口径等价）。
//
// 红线口径（施工图〇/卡 8）：
// - API Key 只从 Pages 环境变量读（TMDB_API_KEY 或 TMDB_ACCESS_TOKEN），
//   绝不进 Git 与 D1 明文配置；无 Key 时整功能静默关闭。
// - 匹配定死：标题规范化后精确相等 + 年份相符（±1 容差）才算中，
//   匹配不到返回 null，上层静默不显示，绝不凑数乱配。
// - 结果走内存缓存（TTL 与站内 cache_time 一致），不许每开一页打一次 API。
// - douban_id 参数目前只作缓存键的一部分：TMDB 没有按豆瓣 id 的官方
//   查找通道（/find 只认 imdb/tvdb 等 id），豆瓣 id → TMDB 的映射无
//   可靠公开来源，故匹配仍以标题+年份为准（与 Enhanced 的做法一致）。

import { getCacheTime } from './config';
import { withMemoryCache } from './memory-cache';

export interface TmdbConfig {
  enabled: boolean;
  apiKey?: string;
  accessToken?: string;
  apiBase: string;
  imageBase: string;
}

export interface TmdbPerson {
  name: string;
  character?: string;
  profileUrl?: string;
}

export interface TmdbSimilarItem {
  id: number;
  mediaType: 'movie' | 'tv';
  title: string;
  year?: string;
  rating?: number;
  posterUrl?: string;
}

export interface TmdbBundle {
  id: number;
  mediaType: 'movie' | 'tv';
  title: string;
  originalTitle?: string;
  overview?: string;
  rating?: number;
  posterUrl?: string;
  backdropUrl?: string;
  cast: TmdbPerson[];
  backdrops: string[];
  similar: TmdbSimilarItem[];
}

const FETCH_TIMEOUT_MS = 10000;
const MAX_CAST = 15;
const MAX_BACKDROPS = 10;
const MAX_SIMILAR = 12;

/** TMDB 配置：全部来自环境变量；TMDB_ENABLED=false 可强制关闭 */
export function getTmdbConfig(): TmdbConfig {
  const apiKey = process.env.TMDB_API_KEY || '';
  const accessToken = process.env.TMDB_ACCESS_TOKEN || '';
  const enabled =
    process.env.TMDB_ENABLED !== 'false' && (!!apiKey || !!accessToken);
  return {
    enabled,
    apiKey: apiKey || undefined,
    accessToken: accessToken || undefined,
    apiBase: (
      process.env.TMDB_API_BASE || 'https://api.themoviedb.org/3'
    ).replace(/\/+$/, ''),
    imageBase: (
      process.env.TMDB_IMAGE_BASE || 'https://image.tmdb.org/t/p'
    ).replace(/\/+$/, ''),
  };
}

async function tmdbFetch(
  cfg: TmdbConfig,
  path: string,
  params: Record<string, string> = {}
): Promise<any> {
  const url = new URL(`${cfg.apiBase}${path}`);
  url.searchParams.set('language', 'zh-CN');
  for (const [k, v] of Object.entries(params)) {
    url.searchParams.set(k, v);
  }
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (cfg.accessToken) {
    headers.Authorization = `Bearer ${cfg.accessToken}`;
  } else if (cfg.apiKey) {
    url.searchParams.set('api_key', cfg.apiKey);
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const resp = await fetch(url.toString(), {
      signal: controller.signal,
      headers,
    });
    if (!resp.ok) {
      throw new Error(`TMDB HTTP ${resp.status}`);
    }
    return await resp.json();
  } finally {
    clearTimeout(timeoutId);
  }
}

function imageUrl(cfg: TmdbConfig, path: string | null | undefined, size: string): string | undefined {
  if (!path) return undefined;
  return `${cfg.imageBase}/${size}${path}`;
}

/** 标题规范化：去空白与常见标点、小写（中英混排的精确匹配用） */
function normalizeTitle(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .replace(/[\s·・:：!！?？,，.。'"'"\-—()（）[\]]/g, '');
}

function yearOf(item: any): string {
  const d = (item.release_date || item.first_air_date || '') as string;
  return d ? d.slice(0, 4) : '';
}

interface Candidate {
  id: number;
  mediaType: 'movie' | 'tv';
  item: any;
  score: number;
}

function scoreCandidate(
  item: any,
  mediaType: 'movie' | 'tv',
  title: string,
  year: string
): Candidate | null {
  const target = normalizeTitle(title);
  const names = [
    item.title || item.name || '',
    item.original_title || item.original_name || '',
  ]
    .map(normalizeTitle)
    .filter(Boolean);
  if (!names.includes(target)) return null; // 标题必须精确相等，不凑数
  let score = 10;
  const y = yearOf(item);
  if (year && y) {
    const diff = Math.abs(parseInt(y, 10) - parseInt(year, 10));
    if (diff === 0) score += 5;
    else if (diff === 1) score += 2;
    else return null; // 标题同名但年份差太多，是另一部作品
  }
  score += Math.min(3, Math.floor((item.popularity || 0) / 50));
  return { id: item.id, mediaType, item, score };
}

async function searchCandidates(
  cfg: TmdbConfig,
  title: string,
  year: string,
  typeHint?: string
): Promise<Candidate[]> {
  const types: ('movie' | 'tv')[] =
    typeHint === 'tv'
      ? ['tv', 'movie']
      : typeHint === 'movie'
        ? ['movie', 'tv']
        : ['movie', 'tv'];
  const out: Candidate[] = [];
  for (const t of types) {
    try {
      const params: Record<string, string> = { query: title };
      if (year) {
        if (t === 'movie') params.year = year;
        else params.first_air_date_year = year;
      }
      const data = await tmdbFetch(cfg, `/search/${t}`, params);
      for (const item of data.results || []) {
        const c = scoreCandidate(item, t, title, year);
        if (c) out.push(c);
      }
      // 带年份搜不到时再放宽一年（年份口径在源站与 TMDB 间常差一年）
      if (out.length === 0 && year) {
        const data2 = await tmdbFetch(cfg, `/search/${t}`, { query: title });
        for (const item of data2.results || []) {
          const c = scoreCandidate(item, t, title, year);
          if (c) out.push(c);
        }
      }
    } catch (e) {
      console.error(`TMDB 搜索失败（${t}）:`, e);
    }
    if (out.length > 0 && types.indexOf(t) === 0 && typeHint) break;
  }
  out.sort((a, b) => b.score - a.score);
  return out;
}

async function fetchBundle(
  cfg: TmdbConfig,
  cand: Candidate
): Promise<TmdbBundle> {
  const data = await tmdbFetch(cfg, `/${cand.mediaType}/${cand.id}`, {
    append_to_response: 'credits,images,similar',
    include_image_language: 'zh,en,null',
  });

  const cast: TmdbPerson[] = ((data.credits?.cast || []) as any[])
    .slice(0, MAX_CAST)
    .map((p) => ({
      name: p.name || p.original_name || '',
      character: p.character || undefined,
      profileUrl: imageUrl(cfg, p.profile_path, 'w185'),
    }))
    .filter((p) => p.name);

  const backdrops: string[] = ((data.images?.backdrops || []) as any[])
    .slice(0, MAX_BACKDROPS)
    .map((b) => imageUrl(cfg, b.file_path, 'w780'))
    .filter((u): u is string => !!u);

  const similar: TmdbSimilarItem[] = ((data.similar?.results || []) as any[])
    .slice(0, MAX_SIMILAR)
    .map((s) => ({
      id: s.id,
      mediaType: cand.mediaType,
      title: s.title || s.name || '',
      year: yearOf(s) || undefined,
      rating:
        typeof s.vote_average === 'number' && s.vote_average > 0
          ? Math.round(s.vote_average * 10) / 10
          : undefined,
      posterUrl: imageUrl(cfg, s.poster_path, 'w342'),
    }))
    .filter((s) => s.title);

  return {
    id: data.id,
    mediaType: cand.mediaType,
    title: data.title || data.name || cand.item.title || cand.item.name || '',
    originalTitle:
      data.original_title || data.original_name || undefined,
    overview: data.overview || undefined,
    rating:
      typeof data.vote_average === 'number' && data.vote_average > 0
        ? Math.round(data.vote_average * 10) / 10
        : undefined,
    posterUrl: imageUrl(cfg, data.poster_path, 'w342'),
    backdropUrl: imageUrl(cfg, data.backdrop_path, 'w780'),
    cast,
    backdrops,
    similar,
  };
}

/**
 * 按标题+年份取 TMDB 增强包；未启用抛错由上层处理，匹配不到或
 * 上游失败返回 null（上层静默不显示）。结果（含未匹配）进内存
 * 缓存，TTL 与站内 cache_time 一致。
 */
export async function getTmdbBundle(
  title: string,
  year: string,
  typeHint?: string,
  doubanId?: string
): Promise<TmdbBundle | null> {
  const cfg = getTmdbConfig();
  if (!cfg.enabled) return null;
  const cacheTime = await getCacheTime().catch(() => 7200);
  const key = `tmdb:${typeHint || 'auto'}:${title}:${year}:${doubanId || ''}`;
  return withMemoryCache<TmdbBundle | null>(key, cacheTime * 1000, async () => {
    const candidates = await searchCandidates(cfg, title, year, typeHint);
    if (candidates.length === 0) return null;
    try {
      return await fetchBundle(cfg, candidates[0]);
    } catch (e) {
      console.error('TMDB 详情拉取失败:', e);
      return null;
    }
  });
}
