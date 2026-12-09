/* eslint-disable @typescript-eslint/no-explicit-any, no-console */

// 直播频道测活与死台过滤（卡 16 的直播侧最小版）。
//
// 两层数据：
// 1) 种子层：2026-12-09 双点实测报告（美国出口 + 国内直连逐台验活）
//    的定版结论（live-health-seed.ts），verified=true。报告判「全网死」
//    的台直接过滤；判「只认国内 IP」的台保留并标注 cn_only——这类台
//    经本站 CF 代拉必死是架构问题，不是源死了，绝不许误杀。
// 2) 运行时层：外部 cron 分批探测（每轮一个轮转切片），失败累计
//    failRounds，连续 3 轮失败才判 dead（多轮样本防误杀）；探测成功
//    立即恢复 ok。cn_only 的 verified 记录不因边缘探测失败被改判
//    （CF 出口失败对它们是必然），但探测成功说明已可达，会升级 ok。
//
// 过滤发生在直播清单合并前（按 URL 剔除），同名频道在其他源还有
// 活地址时可自动顶上。

import { getStorage } from './db';
import {
  LiveChannelHealthRecord,
  LiveChannelHealthStatus,
} from './health.types';
import type { LiveChannel } from './live';
import { LIVE_HEALTH_SEED } from './live-health-seed';

const SEED_FLAG_KEY = 'live_health_seed_v1';
const CURSOR_KEY = 'live_health_cursor';
/** 运行时探测连续失败多少轮判死（比点播源更保守：直播源抖动更常见） */
export const LIVE_DEAD_ROUNDS = 3;
const PROBE_TIMEOUT_MS = 6000;
const PROBE_CONCURRENCY = 8;
export const LIVE_PROBE_BATCH = 120;

function storageOrNull(): any {
  try {
    const storage: any = getStorage();
    if (storage && typeof storage.getLiveChannelHealthMap === 'function') {
      return storage;
    }
  } catch {
    /* ignore */
  }
  return null;
}

/** 首次调用时把种子写入 D1（INSERT OR IGNORE，不覆盖已有记录） */
export async function ensureLiveHealthSeeded(): Promise<void> {
  const storage = storageOrNull();
  if (!storage) return;
  try {
    const flag = await storage.getHealthState(SEED_FLAG_KEY);
    if (flag === 'done') return;
    await storage.seedLiveChannelHealth(LIVE_HEALTH_SEED);
    await storage.setHealthState(SEED_FLAG_KEY, 'done');
  } catch (e) {
    console.error('直播健康种子写入失败:', e);
  }
}

/** 读取全部直播健康记录（url -> record）；不可用时返回空表 */
export async function getLiveHealthMap(): Promise<
  Record<string, LiveChannelHealthRecord>
> {
  const storage = storageOrNull();
  if (!storage) return {};
  await ensureLiveHealthSeeded();
  try {
    return await storage.getLiveChannelHealthMap();
  } catch (e) {
    console.error('读取直播健康状态失败:', e);
    return {};
  }
}

/**
 * 按健康表加工频道列表：dead 剔除；cn_only / suspect 保留并回填
 * health 标注。filterDead=false 时只标注不剔除。
 */
export function applyLiveHealth(
  channels: LiveChannel[],
  healthMap: Record<string, LiveChannelHealthRecord>,
  filterDead: boolean
): LiveChannel[] {
  const out: LiveChannel[] = [];
  for (const channel of channels) {
    const rec = healthMap[channel.url];
    if (!rec) {
      out.push(channel);
      continue;
    }
    if (rec.status === 'dead') {
      if (filterDead) continue;
      out.push({ ...channel, health: 'dead' });
      continue;
    }
    if (rec.status === 'cn_only' || rec.status === 'suspect') {
      out.push({ ...channel, health: rec.status });
      continue;
    }
    out.push(channel);
  }
  return out;
}

/** 单台探测：HLS 验 #EXTM3U；FLV 验可达即可 */
export async function probeLiveChannel(channel: {
  url: string;
  format: 'flv' | 'hls';
}): Promise<{ ok: boolean; error: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    const resp = await fetch(channel.url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
        Accept: '*/*',
      },
    });
    if (!resp.ok) {
      return { ok: false, error: `HTTP ${resp.status}` };
    }
    if (channel.format === 'flv') {
      try {
        await resp.body?.cancel();
      } catch {
        /* ignore */
      }
      return { ok: true, error: '' };
    }
    const text = await resp.text();
    if (!text.includes('#EXTM3U')) {
      return { ok: false, error: '响应不是 m3u8 播放列表' };
    }
    return { ok: true, error: '' };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  } finally {
    clearTimeout(timer);
  }
}

export interface LiveHealthRoundResult {
  probed: number;
  ok: number;
  failed: number;
  newlyDead: string[];
  totalChannels: number;
  cursor: number;
}

/**
 * 执行一轮直播探测（轮转切片，避免单次请求跑全量 1000+ 台）。
 * channels 由调用方传入当前合并清单的去重频道表。
 */
export async function runLiveHealthRound(
  channels: { name: string; url: string; format: 'flv' | 'hls' }[],
  batchSize: number = LIVE_PROBE_BATCH
): Promise<LiveHealthRoundResult> {
  const storage = storageOrNull();
  if (!storage) {
    throw new Error('当前存储模式不支持直播测活落库（需要 D1 等数据库存储）');
  }
  await ensureLiveHealthSeeded();
  const healthMap: Record<string, LiveChannelHealthRecord> =
    await storage.getLiveChannelHealthMap();

  const total = channels.length;
  let cursor = 0;
  try {
    cursor = Number((await storage.getHealthState(CURSOR_KEY)) || '0') || 0;
  } catch {
    cursor = 0;
  }
  if (cursor >= total) cursor = 0;
  const slice: typeof channels = [];
  for (let i = 0; i < Math.min(batchSize, total); i++) {
    slice.push(channels[(cursor + i) % total]);
  }
  const nextCursor = total === 0 ? 0 : (cursor + slice.length) % total;

  let ok = 0;
  let failed = 0;
  const newlyDead: string[] = [];
  let idx = 0;

  async function worker() {
    while (idx < slice.length) {
      const channel = slice[idx++];
      const prev = healthMap[channel.url];
      // verified 的 cn_only：边缘探测失败是必然，不浪费请求也不改判；
      // 但要给它恢复的机会——每轮仍以 1/4 概率抽测一次，成功即升级 ok
      if (
        prev?.verified &&
        prev.status === 'cn_only' &&
        Math.random() >= 0.25
      ) {
        continue;
      }
      const result = await probeLiveChannel(channel);
      const now = Date.now();
      if (result.ok) {
        ok++;
        await storage.setLiveChannelHealth({
          url: channel.url,
          name: channel.name,
          status: 'ok',
          verified: prev?.verified ?? false,
          failRounds: 0,
          lastCheckedAt: now,
          lastError: '',
        });
      } else {
        failed++;
        if (prev?.verified && prev.status === 'cn_only') {
          // 保持 cn_only 不动
          continue;
        }
        const failRounds = (prev?.failRounds || 0) + 1;
        const status: LiveChannelHealthStatus =
          failRounds >= LIVE_DEAD_ROUNDS ? 'dead' : 'suspect';
        if (status === 'dead' && prev?.status !== 'dead') {
          newlyDead.push(channel.name);
        }
        await storage.setLiveChannelHealth({
          url: channel.url,
          name: channel.name,
          status,
          verified: prev?.verified ?? false,
          failRounds,
          lastCheckedAt: now,
          lastError: result.error,
        });
      }
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(PROBE_CONCURRENCY, slice.length || 1) }, worker)
  );
  await storage.setHealthState(CURSOR_KEY, String(nextCursor));

  return {
    probed: ok + failed,
    ok,
    failed,
    newlyDead,
    totalChannels: total,
    cursor: nextCursor,
  };
}
