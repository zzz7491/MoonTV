/* eslint-disable @typescript-eslint/no-explicit-any, no-console */

// 点播源测活（卡 16）：搜索响应 + 播放抽测，判死必须多轮样本。
//
// 口径沿用 2026-12-09 源清理的实测标准：可达 + 搜索命中 + 播放列表与
// 首分片非 404（暴风/量子那种「能搜不能播」靠播放抽测才能定性）。
// 单轮失败只记 suspect；连续判死轮数达到 HealthConfig.DeadThreshold
// 才置 dead，搜索聚合层据此自动跳过（开关默认开）。
//
// 执行位置：受保护接口 /api/cron/health 由外部定时器（GitHub Actions
// / Mac cron）触发，本模块只提供单轮执行函数，不依赖 Pages 调度器。

import { API_CONFIG, getConfig } from './config';
import { getStorage } from './db';
import { SourceHealthRecord } from './health.types';

const SEARCH_TIMEOUT_MS = 8000;
const PLAY_TIMEOUT_MS = 8000;
const CONCURRENCY = 3;
/** 探测关键词：主流 CMS 源均应命中；首选无结果时用备选再试一次 */
const PROBE_KEYWORDS = ['周星驰', '功夫女足'];

interface FetchResult {
  ok: boolean;
  status: number;
  text: string;
  ms: number;
}

async function timedFetch(
  url: string,
  timeoutMs: number,
  headers?: Record<string, string>
): Promise<FetchResult> {
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': API_CONFIG.search.headers['User-Agent'],
        Accept: '*/*',
        ...(headers || {}),
      },
      redirect: 'follow',
    });
    const text = await resp.text();
    return { ok: resp.ok, status: resp.status, text, ms: Date.now() - started };
  } finally {
    clearTimeout(timer);
  }
}

/** 从 CMS 播放字段中提取第一个 http(s) 播放地址 */
export function extractFirstPlayUrl(item: any): string | null {
  const candidates: string[] = [];
  if (typeof item?.vod_play_url === 'string') {
    candidates.push(item.vod_play_url);
  }
  if (typeof item?.vod_play_url_list === 'string') {
    candidates.push(item.vod_play_url_list);
  }
  for (const raw of candidates) {
    // 格式：源间 $$$ 分隔，集间 # 分隔，每集为「名称$地址」或纯地址
    for (const sourcePart of raw.split('$$$')) {
      for (const episode of sourcePart.split('#')) {
        const url = episode.includes('$')
          ? episode.slice(episode.indexOf('$') + 1)
          : episode;
        const trimmed = url.trim();
        if (/^https?:\/\//.test(trimmed)) return trimmed;
      }
    }
  }
  return null;
}

interface SourceProbe {
  searchOk: boolean;
  searchMs: number | null;
  playOk: boolean | null;
  playMs: number | null;
  /** 本轮是否计判死（搜索失败，或播放失败且非地区限制） */
  deadRound: boolean;
  error: string;
  sampleTitle?: string;
}

/** 地区限制型状态码：CDN 对非国内 IP 的典型拒绝（403/444/451）。
 *  测活在 CF 边缘执行，而生产播放是用户浏览器直连源站 CDN——边缘被
 *  拒不代表用户播不了（2026-12-09 点播全灭诊断实证：同一地址国内
 *  直连全通、美国出口 403）。这类失败只标注、不计判死，防误杀好源。 */
const GEO_BLOCK_STATUSES = new Set([403, 444, 451]);

interface PlayProbeResult {
  ok: boolean;
  /**
   * true = 本轮失败不能从边缘定罪、不计判死：地区限制状态码
   * （403/444/451），或播放 CDN 在网络层直接断连（国内 CDN 对境外
   * 连接常见的 TCP/TLS 层丢弃，与源站真死在边缘不可区分——按红线
   * 「不许误杀」从宽）。判死只认服务器明确应答的死亡证据：
   * 404/410/5xx、非 m3u8 内容、分片 404。
   */
  geo: boolean;
  ms: number;
  error: string;
}

/** 播放抽测：拉播放列表并验首分片（直链媒体文件则验 Range 请求） */
async function probePlay(playUrl: string): Promise<PlayProbeResult> {
  const started = Date.now();
  const fail = (error: string, geo = false): PlayProbeResult => ({
    ok: false,
    geo,
    ms: Date.now() - started,
    error,
  });
  try {
    const isPlaylist =
      playUrl.includes('.m3u8') || playUrl.includes('.m3u');
    const res = await timedFetch(playUrl, PLAY_TIMEOUT_MS);
    if (!res.ok) {
      return fail(
        `播放列表 HTTP ${res.status}`,
        GEO_BLOCK_STATUSES.has(res.status)
      );
    }
    if (!isPlaylist) {
      // 直链文件：能取回内容即算活（上面已整表拉取，体积风险由源站决定，
      // 抽测场景可接受；后续如需可改 Range）
      return { ok: true, geo: false, ms: Date.now() - started, error: '' };
    }
    if (!res.text.includes('#EXTM3U')) {
      return fail('播放列表内容不是 m3u8');
    }
    // 取第一个分片/子列表验活
    const segLine = res.text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith('#'));
    if (!segLine) {
      return fail('播放列表无分片条目');
    }
    const segUrl = new URL(segLine, playUrl).toString();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PLAY_TIMEOUT_MS);
    try {
      const segResp = await fetch(segUrl, {
        signal: controller.signal,
        headers: {
          'User-Agent': API_CONFIG.search.headers['User-Agent'],
          Range: 'bytes=0-1023',
        },
        redirect: 'follow',
      });
      // 读掉少量 body 即断开，避免整段下载
      try {
        await segResp.body?.cancel();
      } catch {
        /* ignore */
      }
      if (segResp.status !== 200 && segResp.status !== 206) {
        return fail(
          `首分片 HTTP ${segResp.status}`,
          GEO_BLOCK_STATUSES.has(segResp.status)
        );
      }
    } finally {
      clearTimeout(timer);
    }
    return { ok: true, geo: false, ms: Date.now() - started, error: '' };
  } catch (e) {
    // 网络层失败（断连/超时/DNS/TLS）：边缘不可定罪，不计判死
    return fail(`播放抽测网络层失败（不计判死）：${(e as Error).message}`, true);
  }
}

/** 单个源一轮探测：搜索（双关键词兜底）+ 播放抽测 */
export async function probeSource(source: {
  key: string;
  api: string;
}): Promise<SourceProbe> {
  let searchOk = false;
  let searchMs: number | null = null;
  let searchError = '';
  let items: any[] = [];

  // 整体两遍：部分源（如如意）境外访问偶发整轮抖动，单遍失败先重试
  // 一遍再定，避免抖动被记成判死轮次
  for (let pass = 0; pass < 2 && !searchOk; pass++) {
    if (pass > 0) {
      await new Promise((r) => setTimeout(r, 1000));
    }
    for (const keyword of PROBE_KEYWORDS) {
    try {
      const url = `${source.api}${API_CONFIG.search.path}${encodeURIComponent(keyword)}`;
      const res = await timedFetch(url, SEARCH_TIMEOUT_MS, API_CONFIG.search.headers);
      searchMs = res.ms;
      if (!res.ok) {
        searchError = `搜索 HTTP ${res.status}`;
        continue;
      }
      let data: any;
      try {
        data = JSON.parse(res.text);
      } catch {
        searchError = '搜索响应不是合法 JSON';
        continue;
      }
      const list = Array.isArray(data?.list) ? data.list : [];
      if (list.length > 0) {
        searchOk = true;
        items = list;
        searchError = '';
        break;
      }
      searchError = `搜索「${keyword}」无结果`;
    } catch (e) {
      searchError = `搜索失败：${(e as Error).message}`;
    }
    }
  }

  if (!searchOk) {
    return {
      searchOk: false,
      searchMs,
      playOk: null,
      playMs: null,
      deadRound: true,
      error: searchError || '搜索失败',
    };
  }

  // 播放抽测：在前 5 条结果里找第一条带播放地址的
  let playUrl: string | null = null;
  let sampleTitle: string | undefined;
  for (const item of items.slice(0, 5)) {
    const u = extractFirstPlayUrl(item);
    if (u) {
      playUrl = u;
      sampleTitle = item?.vod_name ? String(item.vod_name) : undefined;
      break;
    }
  }
  if (!playUrl) {
    return {
      searchOk: true,
      searchMs,
      playOk: null,
      playMs: null,
      deadRound: false,
      error: '搜索命中但结果均无播放地址（无样本）',
      sampleTitle,
    };
  }
  const play = await probePlay(playUrl);
  return {
    searchOk: true,
    searchMs,
    playOk: play.ok,
    playMs: play.ms,
    deadRound: !play.ok && !play.geo,
    error: play.ok
      ? ''
      : play.geo
        ? `${play.error}（疑似地区限制，不计判死）`
        : play.error,
    sampleTitle,
  };
}

/**
 * 执行一轮全量测活并落库。返回每源本轮结果摘要。
 * 存储不可用（非 D1 等）时抛错，由调用方处理。
 */
export async function runSourceHealthRound(): Promise<SourceHealthRecord[]> {
  const storage: any = getStorage();
  if (
    !storage ||
    typeof storage.getAllSourceHealth !== 'function' ||
    typeof storage.setSourceHealth !== 'function'
  ) {
    throw new Error('当前存储模式不支持测活落库（需要 D1 等数据库存储）');
  }
  const config = await getConfig();
  const threshold = config.HealthConfig?.DeadThreshold || 2;
  const previous: Record<string, SourceHealthRecord> =
    await storage.getSourceHealthMap();

  const sources = config.SourceConfig || [];
  const results: SourceHealthRecord[] = new Array(sources.length);
  let cursor = 0;

  async function worker() {
    while (cursor < sources.length) {
      const idx = cursor++;
      const source = sources[idx];
      const probe = await probeSource(source);
      const deadRound = probe.deadRound;
      const prev = previous[source.key];
      const failRounds = deadRound ? (prev?.failRounds || 0) + 1 : 0;
      const record: SourceHealthRecord = {
        key: source.key,
        status: !deadRound
          ? 'ok'
          : failRounds >= threshold
            ? 'dead'
            : 'suspect',
        searchOk: probe.searchOk,
        searchMs: probe.searchMs,
        playOk: probe.playOk,
        playMs: probe.playMs,
        failRounds,
        lastCheckedAt: Date.now(),
        // 判死轮记失败原因；地区限制类标注也保留，便于管理端知情
        lastError: probe.error,
        sampleTitle: probe.sampleTitle,
      };
      await storage.setSourceHealth(record);
      results[idx] = record;
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, sources.length) }, worker)
  );
  return results;
}

/** 读取已落库的测活结果（管理端展示用）；存储不支持时返回空数组 */
export async function getSourceHealthList(): Promise<SourceHealthRecord[]> {
  try {
    const storage: any = getStorage();
    if (storage && typeof storage.getAllSourceHealth === 'function') {
      return await storage.getAllSourceHealth();
    }
  } catch (e) {
    console.error('读取源测活结果失败:', e);
  }
  return [];
}
