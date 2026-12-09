/* eslint-disable no-console */

/**
 * Mac 伴随服务（moontv-companion）适配层 —— 第 3 批唯一的对接面。
 *
 * 契约：v1.2（~/workspace/moontv-companion/CONTRACT.md，2026-12-09 修订，
 * 伴随服务侧承诺不单方面变更；v1.2 仅新增 /v1/bilibili/* 代请求）。
 * 与契约的对齐情况：
 * - 基址/令牌只读环境变量 COMPANION_BASE_URL / COMPANION_TOKEN
 *   （令牌按契约存 Pages Secrets，绝不进 D1 明文与 Git）。
 * - 伴随服务地址是站长部署时配置的可信地址，按 PLAN 红线 3 走单独
 *   白名单：本层不对其做公网 SSRF 校验（assertPublicUrl 会拒绝局域网
 *   地址），用户输入的 URL 校验在调用方路由完成。
 * - 响应信封 {ok:true,data} / {ok:false,error:{code,message}} 在本层
 *   统一拆解，上层只见 CompanionTask 或 CompanionError。
 * - 契约 v1.1 起 POST /v1/downloads 承接 kind=magnet（webtorrent
 *   执行），磁力任务与 hls/file 共用同一状态机与端点，本层不再对
 *   magnet: 做短路拦截。任务对象新增 totalBytes / progressPercent /
 *   downloadSpeed / numPeers 四字段（磁力口径），映射时带上；老镜像
 *   缺这些字段时展示层按 0/null 兜底（契约对接注意事项 4）。
 * - 任务对象字段与本站 DownloadTask 的差异（username 归属）在
 *   downloads.ts 服务层补齐，本层只做契约字段映射。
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
  kind: 'hls' | 'file' | 'magnet';
  status: 'queued' | 'running' | 'done' | 'failed' | 'canceled';
  progressBytes: number;
  /** 契约 v1.1 新增（磁力口径；hls/file 的 totalBytes 恒 0） */
  totalBytes?: number;
  /** 契约 v1.1 新增：totalBytes 未知时为 null，不伪造百分比 */
  progressPercent?: number | null;
  /** 契约 v1.1 新增：磁力运行中的瞬时值，其余 kind 恒 0 */
  downloadSpeed?: number;
  numPeers?: number;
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
    totalBytes: raw.totalBytes || 0,
    progressPercent:
      raw.progressPercent === undefined ? null : raw.progressPercent,
    downloadSpeed: raw.downloadSpeed || 0,
    numPeers: raw.numPeers || 0,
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

/**
 * 契约 v1.2：Bilibili 公开 API 代请求。伴随服务以家里出口请求上游，
 * 上游 JSON 原样置于信封 data 返回（code 由 bilibili.ts 判定成败/
 * 风控）；本层只负责把三个端点按契约路径调通，结构不做解读。
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
export async function companionBilibiliPopular(
  pn: number,
  ps: number
): Promise<any> {
  return companionFetch<any>(
    `/v1/bilibili/popular?pn=${pn}&ps=${ps}`,
    {},
    15000
  );
}

/** GET /v1/bilibili/nav —— 供 bilibili.ts 取 WBI mixin key */
export async function companionBilibiliNav(): Promise<any> {
  return companionFetch<any>('/v1/bilibili/nav', {}, 15000);
}

/**
 * GET /v1/bilibili/search?<signedQuery> —— query 串须为 bilibili.ts
 * 已完成 WBI 签名的成品；buvid 由伴随服务自行附带，本层不处理。
 */
export async function companionBilibiliSearch(
  signedQuery: string
): Promise<any> {
  return companionFetch<any>(`/v1/bilibili/search?${signedQuery}`, {}, 20000);
}
/* eslint-enable @typescript-eslint/no-explicit-any */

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
 * POST /v1/downloads —— 契约 v1.1：http/https 直链、HLS 与 magnet:
 * 同一端点承接。magnet: 强制 kind='magnet'（与 URL 类型冲突时伴随
 * 服务回 400，本层不预判合法性细节，btih 校验在伴随服务）。
 */
export async function companionCreateTask(input: {
  url: string;
  title?: string;
  kind?: DownloadKind;
}): Promise<CompanionTaskRaw> {
  const kind = input.url.startsWith('magnet:')
    ? 'magnet'
    : input.kind === 'hls' || input.kind === 'file'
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
