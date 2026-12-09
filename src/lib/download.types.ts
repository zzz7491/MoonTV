/**
 * 下载任务类型（第 3 批 卡 5 M3U8 下载 / 卡 11 磁力+OpenList 离线）。
 *
 * 任务主状态以 Mac 伴随服务（moontv-companion）为准（契约 v1，
 * ~/workspace/moontv-companion/CONTRACT.md）；D1 只存镜像供页面展示。
 * 契约 v1 的 POST /v1/downloads 只接受 http/https URL：kind=hls 走
 * 伴随服务 ffmpeg 落 mp4，kind=file 流式直下。磁力链接不在契约 v1
 * 范围内，站点侧先落镜像、状态记 engine_pending，等伴随服务升
 * v1.1（qBittorrent 适配）后由适配层补发——差异收敛在 companion.ts。
 */

export type DownloadKind = 'hls' | 'file' | 'magnet';

/** 伴随服务任务状态机（契约 v1）+ 站点侧磁力待引擎状态 */
export type DownloadStatus =
  | 'queued'
  | 'running'
  | 'done'
  | 'failed'
  | 'canceled'
  | 'engine_pending';

export interface DownloadTask {
  id: string;
  username: string;
  kind: DownloadKind;
  /** http(s) 地址或 magnet:? 链接 */
  url: string;
  title: string;
  status: DownloadStatus;
  progressBytes: number;
  /** 产物在 Mac 上的落盘路径（伴随服务回填，磁力待引擎时为空） */
  outPath: string | null;
  error: string | null;
  createdAt: number;
  updatedAt: number;
}

/** D1 镜像行（download_tasks 表） */
export interface DownloadTaskRecord {
  id: string;
  username: string;
  kind: DownloadKind;
  url: string;
  title: string;
  status: DownloadStatus;
  progressBytes: number;
  outPath: string | null;
  error: string | null;
  createdAt: number;
  updatedAt: number;
}
