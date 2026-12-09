/**
 * 下载任务类型（第 3 批 卡 5 M3U8 下载 / 卡 11 磁力+OpenList 离线）。
 *
 * 任务主状态以 Mac 伴随服务（moontv-companion）为准（契约 v1.1，
 * ~/workspace/moontv-companion/CONTRACT.md）；D1 只存镜像供页面展示。
 * POST /v1/downloads：kind=hls 走伴随服务 ffmpeg 落 mp4，kind=file
 * 流式直下，kind=magnet（契约 v1.1 新增）走伴随服务内 webtorrent
 * 执行。契约 v1 时期落盘的磁力镜像（状态 engine_pending）由适配层在
 * 列表/轮询时按原 magnet url 逐条补发——差异收敛在 companion.ts 与
 * downloads.ts。
 */

export type DownloadKind = 'hls' | 'file' | 'magnet';

/** 伴随服务任务状态机（契约 v1.1）+ 站点侧磁力待补发状态（存量镜像/伴随未配置时） */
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
  /**
   * 种子总字节数（契约 v1.1 磁力字段）：磁力在拿到元数据后由伴随
   * 服务回填；hls/file 恒 0。D1 镜像不存此字段，缺失时按 0 展示。
   */
  totalBytes?: number;
  /**
   * 下载进度百分比 0–100（契约 v1.1）：totalBytes 未知（磁力元数据
   * 未到）时为 null——展示层须显示「连接中」类文案，不许伪造 0%。
   */
  progressPercent?: number | null;
  /** 瞬时下载速度（字节/秒，磁力运行中由伴随服务内存态提供，其余为 0） */
  downloadSpeed?: number;
  /** 当前连接的 peer 数（磁力运行中，其余为 0） */
  numPeers?: number;
  /** 产物在 Mac 上的落盘路径（伴随服务回填） */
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
