'use client';

import { Ban, Download, Plus, RefreshCw } from 'lucide-react';
import { Suspense, useCallback, useEffect, useState } from 'react';

import type { DownloadTask } from '@/lib/download.types';
import { useFeatureFlags } from '@/hooks/useFeatureFlags';

import PageLayout from '@/components/PageLayout';

const STATUS_LABEL: Record<DownloadTask['status'], string> = {
  queued: '排队中',
  running: '下载中',
  done: '已完成',
  failed: '失败',
  canceled: '已取消',
  engine_pending: '待补发',
};

const STATUS_COLOR: Record<DownloadTask['status'], string> = {
  queued: 'text-gray-500',
  running: 'text-blue-600',
  done: 'text-green-600',
  failed: 'text-red-500',
  canceled: 'text-gray-400',
  engine_pending: 'text-amber-600',
};

function formatBytes(bytes: number): string {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i++;
  }
  return `${value.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

function DownloadsPageClient() {
  const features = useFeatureFlags();
  const [tasks, setTasks] = useState<DownloadTask[]>([]);
  const [companionOnline, setCompanionOnline] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>('');
  const [newUrl, setNewUrl] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitMsg, setSubmitMsg] = useState('');

  const fetchTasks = useCallback(async () => {
    try {
      const res = await fetch('/api/downloads');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setTasks(data.tasks || []);
      setCompanionOnline(!!data.companionOnline);
      setError('');
    } catch (e) {
      setError(`任务列表加载失败：${(e as Error).message}`);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchTasks();
    // 有在跑/待补发的任务时 5 秒轮询（契约口径：页面轮询站点接口；
    // 待补发任务靠列表轮询触发服务端补发，补发后状态自动翻新）
    const timer = setInterval(() => {
      if (
        tasks.some(
          (t) =>
            t.status === 'queued' ||
            t.status === 'running' ||
            t.status === 'engine_pending'
        )
      ) {
        fetchTasks();
      }
    }, 5000);
    return () => clearInterval(timer);
  }, [fetchTasks, tasks]);

  const handleSubmit = async () => {
    const url = newUrl.trim();
    if (!url) return;
    setSubmitting(true);
    setSubmitMsg('');
    try {
      const res = await fetch('/api/downloads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url, title: newTitle.trim() || undefined }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
      setNewUrl('');
      setNewTitle('');
      setSubmitMsg(
        data.status === 'engine_pending'
          ? '磁力任务已登记：伴随服务连通后自动补发。'
          : '任务已下发到 Mac。'
      );
      fetchTasks();
    } catch (e) {
      setSubmitMsg(`提交失败：${(e as Error).message}`);
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancel = async (id: string) => {
    try {
      await fetch(`/api/downloads/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      fetchTasks();
    } catch {
      /* 取消失败保持原状，列表刷新会反映真实状态 */
    }
  };

  if (features.loaded && !features.downloads) {
    return (
      <PageLayout activePath='/downloads'>
        <div className='flex items-center justify-center min-h-[50vh] px-6'>
          <p className='text-gray-500 dark:text-gray-400'>下载功能已被站长关闭</p>
        </div>
      </PageLayout>
    );
  }

  return (
    <PageLayout activePath='/downloads'>
      <div className='max-w-4xl mx-auto px-4 py-6'>
        <div className='flex items-center justify-between mb-2'>
          <h1 className='text-xl font-bold flex items-center gap-2'>
            <Download className='h-5 w-5' /> 下载中心
          </h1>
          <button
            onClick={fetchTasks}
            className='flex items-center gap-1 text-sm text-gray-500 hover:text-green-600'
          >
            <RefreshCw className='h-4 w-4' /> 刷新
          </button>
        </div>
        <p className='text-sm text-gray-500 mb-6'>
          下载在家里 Mac 上由伴随服务执行，产物落在 Mac 磁盘。
          {companionOnline === false && (
            <span className='text-amber-600'>
              {' '}
              当前伴随服务离线/未配置，列表为最近镜像，新任务暂不可下发。
            </span>
          )}
        </p>

        {/* 新建任务 */}
        <div className='rounded-xl bg-gray-50 dark:bg-gray-800/60 p-4 mb-6 space-y-2'>
          <input
            value={newUrl}
            onChange={(e) => setNewUrl(e.target.value)}
            placeholder='粘贴视频直链 / m3u8 地址 / 磁力链接（magnet:?xt=urn:btih:…）'
            className='w-full rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 px-3 py-2 text-sm outline-none focus:border-green-500'
          />
          <div className='flex gap-2'>
            <input
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder='标题（可选，用作文件名）'
              className='flex-1 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 px-3 py-2 text-sm outline-none focus:border-green-500'
            />
            <button
              onClick={handleSubmit}
              disabled={submitting || !newUrl.trim()}
              className='flex items-center gap-1 rounded-lg bg-green-600 px-4 py-2 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-50'
            >
              <Plus className='h-4 w-4' /> 新建下载
            </button>
          </div>
          {submitMsg && <p className='text-xs text-gray-500'>{submitMsg}</p>}
        </div>

        {loading ? (
          <p className='text-gray-500 text-sm'>加载中…</p>
        ) : error ? (
          <p className='text-red-500 text-sm'>{error}</p>
        ) : tasks.length === 0 ? (
          <p className='text-gray-500 text-sm'>
            还没有下载任务。在播放页点「下载 → 存到 Mac」，或在上方粘贴链接新建。
          </p>
        ) : (
          <ul className='space-y-3'>
            {tasks.map((task) => (
              <li
                key={task.id}
                className='rounded-xl border border-gray-100 dark:border-gray-800 px-4 py-3'
              >
                <div className='flex items-start justify-between gap-3'>
                  <div className='min-w-0'>
                    <p className='font-medium truncate'>{task.title}</p>
                    <p className='text-xs text-gray-400 truncate'>{task.url}</p>
                  </div>
                  <span
                    className={`text-sm font-medium shrink-0 ${STATUS_COLOR[task.status]}`}
                  >
                    {STATUS_LABEL[task.status]}
                  </span>
                </div>
                <div className='mt-2 flex items-center gap-4 text-xs text-gray-500'>
                  <span>
                    {task.kind === 'hls'
                      ? 'HLS（存 MP4）'
                      : task.kind === 'magnet'
                        ? '磁力'
                        : '直链文件'}
                  </span>
                  <span>
                    已下载 {formatBytes(task.progressBytes)}
                    {task.totalBytes
                      ? ` / ${formatBytes(task.totalBytes)}`
                      : ''}
                  </span>
                  <span>
                    {new Date(task.createdAt).toLocaleString('zh-CN')}
                  </span>
                  {(task.status === 'queued' || task.status === 'running' || task.status === 'engine_pending') && (
                    <button
                      onClick={() => handleCancel(task.id)}
                      className='flex items-center gap-1 text-red-500 hover:underline'
                    >
                      <Ban className='h-3.5 w-3.5' /> 取消
                    </button>
                  )}
                </div>
                {task.kind === 'magnet' &&
                  (task.status === 'queued' || task.status === 'running') && (
                    <p className='mt-1 text-xs text-gray-500'>
                      {task.progressPercent != null
                        ? `进度 ${task.progressPercent.toFixed(1)}%`
                        : '连接中（正在获取种子元数据）…'}
                      {task.downloadSpeed
                        ? ` · ${formatBytes(task.downloadSpeed)}/s`
                        : ''}
                      {task.numPeers ? ` · ${task.numPeers} 个连接` : ''}
                    </p>
                  )}
                {task.status === 'done' && task.outPath && (
                  <p className='mt-1 text-xs text-gray-400 truncate'>
                    产物：{task.outPath}
                  </p>
                )}
                {task.status === 'failed' && task.error && (
                  <p className='mt-1 text-xs text-red-400'>{task.error}</p>
                )}
                {task.status === 'engine_pending' && (
                  <p className='mt-1 text-xs text-amber-600'>
                    任务已登记，伴随服务可用时自动补发到 Mac 执行。
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </PageLayout>
  );
}

export default function DownloadsPage() {
  return (
    <Suspense fallback={null}>
      <DownloadsPageClient />
    </Suspense>
  );
}
