'use client';

import { Check, Download, HardDriveDownload, MonitorDown } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { downloadM3u8InBrowser } from '@/lib/m3u8-download.client';

interface DownloadMenuProps {
  /** 当前集播放直链（m3u8） */
  videoUrl: string;
  /** 当前集标题（用作下载文件名/任务名） */
  videoTitle: string;
}

/**
 * 「下载」菜单（第 3 批 卡 5）：两档——
 * - 浏览器下载：当页拉分片转 MP4 保存，只承诺中小文件、关页即断；
 * - 存到 Mac：把任务下发给 Mac 伴随服务（ffmpeg 执行），进度去
 *   「下载中心」看，产物落 Mac 磁盘后进私人库。
 */
export default function DownloadMenu({ videoUrl, videoTitle }: DownloadMenuProps) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<'browser' | 'mac' | null>(null);
  const [progress, setProgress] = useState<string>('');
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(
    null
  );
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [open ]);

  if (!videoUrl) return null;

  const handleBrowserDownload = async () => {
    setBusy('browser');
    setMessage(null);
    setProgress('准备中…');
    try {
      const result = await downloadM3u8InBrowser(videoUrl, {
        title: videoTitle,
        onProgress: (p) =>
          setProgress(
            `已下载 ${p.doneSegments}/${p.totalSegments} 个分片（${(p.doneBytes / 1048576).toFixed(1)} MB）`
          ),
      });
      setMessage({
        ok: true,
        text: `已保存 ${result.filename}（${(result.bytes / 1048576).toFixed(1)} MB，${result.format.toUpperCase()}）`,
      });
    } catch (e) {
      setMessage({
        ok: false,
        text: `浏览器下载失败：${(e as Error).message}。可改用「存到 Mac」。`,
      });
    } finally {
      setBusy(null);
      setProgress('');
    }
  };

  const handleMacDownload = async () => {
    setBusy('mac');
    setMessage(null);
    try {
      const res = await fetch('/api/downloads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: videoUrl, title: videoTitle, kind: 'hls' }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(data?.error || `HTTP ${res.status}`);
      }
      setMessage({
        ok: true,
        text: '已下发到 Mac，进度在「下载中心」查看。',
      });
    } catch (e) {
      setMessage({ ok: false, text: `存到 Mac 失败：${(e as Error).message}` });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className='relative' ref={rootRef}>
      <button
        onClick={() => setOpen((v) => !v)}
        className='flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-gray-700 dark:text-gray-300 bg-gray-100/80 dark:bg-gray-800/80 hover:bg-green-100 dark:hover:bg-green-900/30 hover:text-green-700 dark:hover:text-green-400 rounded-full transition-colors'
        title='下载当前集（浏览器下载 / 存到 Mac）'
      >
        <Download className='h-4 w-4' />
        下载
      </button>

      {open && (
        <div className='absolute right-0 top-full mt-2 w-72 rounded-xl bg-white dark:bg-gray-900 shadow-xl ring-1 ring-black/10 dark:ring-white/10 z-50 overflow-hidden'>
          <div className='py-1.5'>
            <button
              onClick={handleBrowserDownload}
              disabled={busy !== null}
              className='w-full flex items-center gap-2 px-4 py-2 text-sm text-gray-700 dark:text-gray-200 hover:bg-green-50 dark:hover:bg-gray-800 transition-colors disabled:opacity-50'
            >
              <MonitorDown className='h-4 w-4 shrink-0' />
              <span className='text-left'>
                <span className='font-medium block'>浏览器下载</span>
                <span className='text-xs text-gray-400'>
                  当页下载转 MP4，适合短剧/单集，关页即中断
                </span>
              </span>
            </button>
            <button
              onClick={handleMacDownload}
              disabled={busy !== null}
              className='w-full flex items-center gap-2 px-4 py-2 text-sm text-gray-700 dark:text-gray-200 hover:bg-green-50 dark:hover:bg-gray-800 transition-colors disabled:opacity-50'
            >
              <HardDriveDownload className='h-4 w-4 shrink-0' />
              <span className='text-left'>
                <span className='font-medium block'>存到 Mac</span>
                <span className='text-xs text-gray-400'>
                  伴随服务在 Mac 上执行，适合整部电影
                </span>
              </span>
            </button>
          </div>
          {(progress || message) && (
            <div className='border-t border-gray-100 dark:border-gray-800 px-4 py-2 text-xs'>
              {progress && <p className='text-gray-500'>{progress}</p>}
              {message && (
                <p
                  className={
                    message.ok
                      ? 'text-green-600 flex items-center gap-1'
                      : 'text-red-500'
                  }
                >
                  {message.ok && <Check className='h-3.5 w-3.5' />}
                  {message.text}
                </p>
              )}
            </div>
          )}
          <div className='border-t border-gray-100 dark:border-gray-800 px-4 py-2'>
            <a
              href='/downloads'
              className='text-xs text-green-600 hover:underline'
            >
              打开下载中心 →
            </a>
          </div>
        </div>
      )}
    </div>
  );
}
