/* eslint-disable no-console, @typescript-eslint/no-explicit-any */

/**
 * 下载任务服务层（第 3 批 卡 5/11）：合并「伴随服务主状态」与「D1 镜像」。
 *
 * 口径（PLAN 共享架构 4 + 契约 v1.1 对接注意事项 1/4）：
 * - 伴随服务是任务主状态来源；它不记 username，归属关系只存在 D1
 *   镜像里（本站创建任务时以伴随服务返回的 id 落镜像）。
 * - 列表 = 用户镜像 ⋈ 伴随服务实时状态（伴随状态覆盖镜像状态）；
 *   伴随服务不可达时退回纯镜像展示（状态可能陈旧，如实标注 stale）。
 * - 磁力任务契约 v1.1 起由伴随服务 webtorrent 执行，创建即下发；
 *   契约 v1 时期落的 engine_pending 存量镜像、以及伴随未配置时登记
 *   的磁力任务，在列表/单查（轮询）时按原 magnet url 逐条补发：
 *   先对伴随任务列表按 url 查已有任务防重复建，命中直接认领，
 *   未命中才 POST 新建；拿到伴随任务 id 后回填镜像（新 id 落行、
 *   旧行删除）。补发失败逐条静默（保持 engine_pending，下轮再试）。
 * - 非 D1 存储模式下镜像不可用：创建 http/hls 任务仍可下发伴随服务，
 *   但列表只能看伴随服务全量（无法按用户隔离）——该模式仅本地调试，
 *   生产为 D1，不在此做降级隔离承诺，list 时会显式标注 mirror=false。
 */

import {
  type CompanionTaskRaw,
  companionCancelTask,
  companionCreateTask,
  CompanionError,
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

async function deleteMirror(username: string, id: string): Promise<void> {
  const storage = mirrorStorage();
  if (!storage || typeof storage.deleteDownloadTask !== 'function') return;
  try {
    await storage.deleteDownloadTask(username, id);
  } catch (e) {
    console.error('下载任务镜像旧行删除失败（可能双份展示）:', e);
  }
}

/** 正在补发的镜像（username:镜像id），防并发列表/轮询重复 POST */
const backfillInFlight = new Set<string>();

/**
 * 把一条 engine_pending 磁力镜像补发到伴随服务（契约 v1.1 对接说明 2）。
 * remote 为已拉到的伴随任务列表：先按 url 查已有任务防重复建
 * （端点本身不做去重），命中直接认领；未命中才 POST 新建。
 * 成功返回映射后的本站任务（id 已换成伴随任务 id、镜像已回填），
 * 失败返回 null（镜像保持 engine_pending，下轮列表/轮询再试）。
 */
async function backfillPendingMagnet(
  username: string,
  pending: DownloadTaskRecord,
  remote: CompanionTaskRaw[]
): Promise<DownloadTask | null> {
  const guardKey = `${username}:${pending.id}`;
  if (backfillInFlight.has(guardKey)) return null;
  backfillInFlight.add(guardKey);
  try {
    let raw = remote.find((r) => r.url === pending.url) || null;
    if (!raw) {
      raw = await companionCreateTask({
        url: pending.url,
        title: pending.title,
        kind: 'magnet',
      });
      remote.push(raw);
    }
    const mapped = mapCompanionTask(raw, username);
    await saveMirror(mapped);
    if (mapped.id !== pending.id) {
      await deleteMirror(username, pending.id);
    }
    return mapped;
  } catch (e) {
    console.error(`磁力任务补发失败（保持待补发）: ${pending.id}`, e);
    return null;
  } finally {
    backfillInFlight.delete(guardKey);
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
    // 存量 engine_pending 磁力镜像先逐条补发（认领/新建 + 回填 id），
    // 补发成功的从 byId 里换成伴随任务，后续合并循环按新 id 刷新状态。
    for (const task of Array.from(byId.values())) {
      if (task.status === 'engine_pending' && task.kind === 'magnet') {
        const adopted = await backfillPendingMagnet(username, task, remote);
        if (adopted) {
          byId.delete(task.id);
          byId.set(adopted.id, adopted);
        }
      }
    }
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

  if (isMagnet && !isCompanionConfigured()) {
    // 伴随服务未配置（COMPANION_* 缺失）时磁力任务无处下发：沿用
    // 登记口径落镜像记 engine_pending，配置就绪后由列表/轮询自动
    // 补发。已配置时磁力与 http/hls 同路，下发失败（如磁力格式被
    // 伴随服务判 400）由 CompanionError 如实上抛，不静默登记。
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
    kind,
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
  let local: DownloadTaskRecord | null = storage
    ? await storage.getDownloadTask(username, id).catch(() => null)
    : null;
  if (!local) return null;
  if (local.status === 'engine_pending' && local.kind === 'magnet') {
    // 单查（轮询）同样触发补发：补发成功后换新 id 继续走实时状态查询
    if (!isCompanionConfigured()) return { ...local };
    try {
      const remote = await companionListTasks();
      const adopted = await backfillPendingMagnet(username, local, remote);
      if (adopted) {
        local = { ...(adopted as DownloadTaskRecord) };
        id = adopted.id;
      } else {
        return { ...local };
      }
    } catch (e) {
      console.error('伴随服务任务列表拉取失败，跳过补发:', e);
      return { ...local };
    }
  }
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
  if (local.status === 'engine_pending') {
    // 尚未下发到伴随服务的任务只存在于镜像，本地置 canceled 即可；
    // 补发只认 engine_pending，canceled 不会被重新下发。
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

export { CompanionError };
