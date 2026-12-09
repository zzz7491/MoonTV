/* eslint-disable no-console */

/**
 * Mac 伴随服务（moontv-companion）适配层 —— 第 3 批唯一的对接面。
 *
 * 契约：v1.0.0（~/workspace/moontv-companion/CONTRACT.md，2026-12-09 发布，
 * 伴随服务侧承诺不单方面变更）。与契约的对齐情况：
 * - 基址/令牌只读环境变量 COMPANION_BASE_URL / COMPANION_TOKEN
 *   （令牌按契约存 Pages Secrets，绝不进 D1 明文与 Git）。
 * - 伴随服务地址是站长部署时配置的可信地址，按 PLAN 红线 3 走单独
 *   白名单：本层不对其做公网 SSRF 校验（assertPublicUrl 会拒绝局域网
 *   地址），用户输入的 URL 校验在调用方路由完成。
 * - 响应信封 {ok:true,data} / {ok:false,error:{code,message}} 在本层
 *   统一拆解，上层只见 CompanionTask 或 CompanionError。
 * - 契约 v1 与 PLAN 假设的差异（全部收敛在本层，不外溢）：
 *   1) 契约只有 kind=hls|file 两种下载；PLAN 卡 11 的磁力执行
 *      （qBittorrent/OpenList 离线）不在 v1 内 → createDownloadTask 对
 *      magnet: 直接抛 ENGINE_PENDING，由上层落 D1 镜像记
 *      engine_pending，等契约 v1.1 补磁力端点后只改本层。
 *   2) 进度只有 progressBytes 字节数、无百分比（HLS 无总时长口径），
 *      展示层按字节数+状态呈现，不伪造百分比。
 *   3) 任务对象字段与本站 DownloadTask 的差异（username 归属）在
 *      downloads.ts 服务层补齐，本层只做契约字段映射。
 */

import type { DownloadKind, DownloadTask } from './download.types';

export class CompanionError extends Error {
  code: string;
  status: number;

  constructor(code: string, message: string, status: number) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

/** 契约 v1 未覆盖磁力执行时的专用错误码（站点内部口径，非契约码） */
export const COMPANION_ENGINE_PENDING = 'ENGINE_PENDING';

export interface CompanionConfig {
  baseUrl: string;
  token: string;
}

export function getCompanionConfig(): CompanionConfig | null {
  const baseUrl = (process.env.COMPANION_BASE_URL || '').replace(/\/+$/, '');
  const token = process.env.COMPANION_TOKEN || '';
  if (!baseUrl || !token) return null;
  return { baseUrl, token };
}

export function isCompanionConfigured(): boolean {
  return getCompanionConfig() !== null;
}

interface CompanionEnvelope<T> {
  ok: boolean;
  data?: T;
  error?: { code: string; message: string };
}

async function companionFetch<T>(
  path: string,
  init: RequestInit = {},
  timeoutMs = 15000
): Promise<T> {
  const cfg = getCompanionConfig();
  if (!cfg) {
    throw new CompanionError(
      'NOT_CONFIGURED',
      '伴随服务未配置（COMPANION_BASE_URL / COMPANION_TOKEN 缺失）',
      501
    );
  }
  let res: Response;
  try {
    res = await fetch(`${cfg.baseUrl}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        'Content-Type': 'application/json',
        ...(init.headers || {}),
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    throw new CompanionError(
      'UPSTREAM_ERROR',
      `伴随服务连接失败: ${(e as Error).message}`,
      502
    );
  }
  const body = (await res.json().catch(() => null)) as CompanionEnvelope<T> | null;
  if (!body || typeof body.ok !== 'boolean') {
    throw new CompanionError('UPSTREAM_ERROR', '伴随服务响应格式异常', 502);
  }
  if (!body.ok) {
    throw new CompanionError(
      body.error?.code || 'INTERNAL',
      body.error?.message || '伴随服务返回错误',
      res.status
    );
  }
  return body.data as T;
}

/** 契约任务对象（伴随服务侧字段，username 由服务层补） */
export interface CompanionTaskRaw {
  id: string;
  url: string;
  title: string | null;
  kind: 'hls' | 'file';
  status: 'queued' | 'running' | 'done' | 'failed' | 'canceled';
  progressBytes: number;
  outPath: string | null;
  error: string | null;
  createdAt: number;
  updatedAt: number;
}

/** 把契约任务对象映射为本站 DownloadTask（纯函数，可测） */
export function mapCompanionTask(
  raw: CompanionTaskRaw,
  username: string
): DownloadTask {
  return {
    id: raw.id,
    username,
    kind: raw.kind,
    url: raw.url,
    title: raw.title || raw.url,
    status: raw.status,
    progressBytes: raw.progressBytes || 0,
    outPath: raw.outPath ?? null,
    error: raw.error ?? null,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
  };
}

/** GET /health（免鉴权，本层仍走统一 fetch 口径） */
export async function companionHealth(): Promise<{
  service: string;
  version: string;
  uptimeSec: number;
  now: string;
} | null> {
  const cfg = getCompanionConfig();
  if (!cfg) return null;
  try {
    const res = await fetch(`${cfg.baseUrl}/health`, {
      signal: AbortSignal.timeout(5000),
    });
    const body = (await res.json().catch(() => null)) as CompanionEnvelope<{
      service: string;
      version: string;
      uptimeSec: number;
      now: string;
    }> | null;
    return body?.ok ? (body.data ?? null) : null;
  } catch {
    return null;
  }
}

/** GET /v1/probe?url= —— 验证伴随服务→目标链路（Emby/OpenList 地址体检） */
export async function companionProbe(url: string): Promise<{
  status: number;
  contentType: string | null;
  contentLength: string | null;
  finalUrl: string;
  ms: number;
}> {
  return companionFetch(
    `/v1/probe?url=${encodeURIComponent(url)}`,
    {},
    15000
  );
}

/** GET /v1/downloads —— 伴随服务任务列表（创建时间倒序，最多 100 条） */
export async function companionListTasks(): Promise<CompanionTaskRaw[]> {
  const data = await companionFetch<{ tasks: CompanionTaskRaw[] }>(
    '/v1/downloads'
  );
  return data.tasks || [];
}

/** GET /v1/downloads/<id> */
export async function companionGetTask(
  id: string
): Promise<CompanionTaskRaw | null> {
  try {
    return await companionFetch<CompanionTaskRaw>(
      `/v1/downloads/${encodeURIComponent(id)}`
    );
  } catch (e) {
    if (e instanceof CompanionError && e.status === 404) return null;
    throw e;
  }
}

/**
 * POST /v1/downloads —— 只承接 http/https（契约 v1）。
 * magnet: 在本层直接抛 ENGINE_PENDING，不向伴随服务发无效请求。
 */
export async function companionCreateTask(input: {
  url: string;
  title?: string;
  kind?: DownloadKind;
}): Promise<CompanionTaskRaw> {
  if (input.url.startsWith('magnet:')) {
    throw new CompanionError(
      COMPANION_ENGINE_PENDING,
      '磁力下载引擎未就绪：伴随服务契约 v1 仅支持 http/https 直链与 HLS，磁力任务已在本站登记，待伴随服务升级后自动补发',
      501
    );
  }
  const kind =
    input.kind === 'hls' || input.kind === 'file'
      ? input.kind
      : /\.m3u8($|\?)/i.test(input.url)
        ? 'hls'
        : 'file';
  return companionFetch<CompanionTaskRaw>(
    '/v1/downloads',
    {
      method: 'POST',
      body: JSON.stringify({ url: input.url, title: input.title, kind }),
    },
    20000
  );
}

/** DELETE /v1/downloads/<id> —— 取消任务 */
export async function companionCancelTask(
  id: string
): Promise<CompanionTaskRaw | null> {
  try {
    return await companionFetch<CompanionTaskRaw>(
      `/v1/downloads/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    );
  } catch (e) {
    if (e instanceof CompanionError && e.status === 404) return null;
    throw e;
  }
}
