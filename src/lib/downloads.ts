/* eslint-disable no-console, @typescript-eslint/no-explicit-any */

/**
 * 下载任务服务层（第 3 批 卡 5/11）：合并「伴随服务主状态」与「D1 镜像」。
 *
 * 口径（PLAN 共享架构 4 + 契约 v1 对接注意事项 1）：
 * - 伴随服务是任务主状态来源；它不记 username，归属关系只存在 D1
 *   镜像里（本站创建任务时以伴随服务返回的 id 落镜像）。
 * - 列表 = 用户镜像 ⋈ 伴随服务实时状态（伴随状态覆盖镜像状态）；
 *   伴随服务不可达时退回纯镜像展示（状态可能陈旧，如实标注 stale）。
 * - 磁力任务契约 v1 无执行端：只落镜像、状态 engine_pending。
 * - 非 D1 存储模式下镜像不可用：创建 http/hls 任务仍可下发伴随服务，
 *   但列表只能看伴随服务全量（无法按用户隔离）——该模式仅本地调试，
 *   生产为 D1，不在此做降级隔离承诺，list 时会显式标注 mirror=false。
 */

import {
  COMPANION_ENGINE_PENDING,
  CompanionError,
  companionCancelTask,
  companionCreateTask,
  companionGetTask,
  companionListTasks,
  isCompanionConfigured,
  mapCompanionTask,
} from './companion';
import { getStorage } from './db';
import type {
  DownloadKind,
  DownloadTask,
  DownloadTaskRecord,
} from './download.types';

function mirrorStorage(): any | null {
  const storage: any = getStorage();
  if (
    !storage ||
    typeof storage.upsertDownloadTask !== 'function' ||
    typeof storage.listDownloadTasks !== 'function'
  ) {
    return null;
  }
  return storage;
}

async function saveMirror(task: DownloadTask): Promise<void> {
  const storage = mirrorStorage();
  if (!storage) return;
  try {
    await storage.upsertDownloadTask(task as DownloadTaskRecord);
  } catch (e) {
    console.error('下载任务镜像写入失败（不影响主状态）:', e);
  }
}

export interface DownloadListResult {
  tasks: DownloadTask[];
  /** 伴随服务已配置且本次成功取到实时状态 */
  companionOnline: boolean;
  /** 列表里含仅镜像数据（伴随离线时的陈旧状态） */
  stale: boolean;
  /** D1 镜像可用（可按用户隔离） */
  mirror: boolean;
}

export async function listDownloadTasks(
  username: string
): Promise<DownloadListResult> {
  const storage = mirrorStorage();
  const mirrorRows: DownloadTaskRecord[] = storage
    ? await storage.listDownloadTasks(username).catch(() => [])
    : [];
  const byId = new Map<string, DownloadTask>();
  for (const row of mirrorRows) {
    byId.set(row.id, { ...row });
  }

  if (!isCompanionConfigured()) {
    return {
      tasks: Array.from(byId.values()),
      companionOnline: false,
      stale: byId.size > 0,
      mirror: !!storage,
    };
  }

  try {
    const remote = await companionListTasks();
    let stale = false;
    for (const raw of remote) {
      const local = byId.get(raw.id);
      if (!local) continue; // 非本站创建（或非本用户）的任务不进列表
      const merged = mapCompanionTask(raw, username);
      byId.set(raw.id, merged);
      void saveMirror(merged);
    }
    // 镜像里有、伴随服务没有的任务：磁力 engine_pending 属正常；
    // 其余状态说明伴随侧已无此任务（如服务重装），保留镜像如实展示。
    for (const task of Array.from(byId.values())) {
      if (
        task.status !== 'engine_pending' &&
        !remote.some((r) => r.id === task.id) &&
        (task.status === 'queued' || task.status === 'running')
      ) {
        stale = true;
      }
    }
    return {
      tasks: Array.from(byId.values()).sort((a, b) => b.createdAt - a.createdAt),
      companionOnline: true,
      stale,
      mirror: !!storage,
    };
  } catch (e) {
    console.error('伴随服务任务列表拉取失败，回退镜像:', e);
    return {
      tasks: Array.from(byId.values()),
      companionOnline: false,
      stale: true,
      mirror: !!storage,
    };
  }
}

export interface CreateDownloadInput {
  url: string;
  title?: string;
  kind?: DownloadKind;
}

export async function createDownloadTask(
  username: string,
  input: CreateDownloadInput
): Promise<DownloadTask> {
  const isMagnet = input.url.startsWith('magnet:');
  const kind: DownloadKind =
    input.kind || (isMagnet ? 'magnet' : /\.m3u8($|\?)/i.test(input.url) ? 'hls' : 'file');
  const title = (input.title || '').trim() || input.url.slice(0, 120);
  const now = Date.now();

  if (isMagnet) {
    // 契约 v1 无磁力执行端：先登记镜像，等伴随服务 v1.1 补发。
    const task: DownloadTask = {
      id: `magnet-${now.toString(36)}-${Math.random().toString(36).slice(2, 10)}`,
      username,
      kind: 'magnet',
      url: input.url,
      title,
      status: 'engine_pending',
      progressBytes: 0,
      outPath: null,
      error: null,
      createdAt: now,
      updatedAt: now,
    };
    await saveMirror(task);
    return task;
  }

  const raw = await companionCreateTask({
    url: input.url,
    title,
    kind: kind === 'magnet' ? undefined : kind,
  });
  const task = mapCompanionTask(raw, username);
  await saveMirror(task);
  return task;
}

export async function getDownloadTask(
  username: string,
  id: string
): Promise<DownloadTask | null> {
  const storage = mirrorStorage();
  const local: DownloadTaskRecord | null = storage
    ? await storage.getDownloadTask(username, id).catch(() => null)
    : null;
  if (!local) return null;
  if (local.kind === 'magnet') return { ...local };
  try {
    const raw = await companionGetTask(id);
    if (raw) {
      const merged = mapCompanionTask(raw, username);
      void saveMirror(merged);
      return merged;
    }
  } catch (e) {
    console.error('伴随服务任务查询失败，回退镜像:', e);
  }
  return { ...local };
}

export async function cancelDownloadTask(
  username: string,
  id: string
): Promise<DownloadTask | null> {
  const storage = mirrorStorage();
  const local: DownloadTaskRecord | null = storage
    ? await storage.getDownloadTask(username, id).catch(() => null)
    : null;
  if (!local) return null;
  if (local.kind === 'magnet') {
    const canceled: DownloadTask = {
      ...local,
      status: 'canceled',
      updatedAt: Date.now(),
    };
    await saveMirror(canceled);
    return canceled;
  }
  const raw = await companionCancelTask(id);
  if (!raw) return { ...local };
  const merged = mapCompanionTask(raw, username);
  await saveMirror(merged);
  return merged;
}

export { COMPANION_ENGINE_PENDING, CompanionError };
