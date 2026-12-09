'use client';

import { Sparkles } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import {
  Anime4KHandle,
  isWebGPUSupported,
  mountAnime4K,
} from '@/lib/anime4k.client';

interface Anime4KToggleProps {
  /** 取当前播放器 <video> 元素（切集后元素可能重建，按需现取） */
  getVideo: () => HTMLVideoElement | null;
  /** 当前播放地址，变化时若超分开着则自动重挂 */
  videoUrl: string;
}

/**
 * Anime4K 超分开关（第 3 批 卡 9）：默认关（功能开关下发开启后才
 * 渲染本组件）。WebGPU 不可用直接置灰提示；挂载失败显示原因。
 * 已知限制提示见 anime4k.client.ts 头注（关闭后离屏渲染持续到
 * 视频元素销毁为止）。
 */
export default function Anime4KToggle({ getVideo, videoUrl }: Anime4KToggleProps) {
  const [enabled, setEnabled] = useState(false);
  const [error, setError] = useState<string>('');
  const handleRef = useRef<Anime4KHandle | null>(null);
  const supported = isWebGPUSupported();

  useEffect(() => {
    if (!enabled) {
      handleRef.current?.destroy();
      handleRef.current = null;
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      const video = getVideo();
      if (!video) {
        setError('播放器未就绪');
        return;
      }
      try {
        handleRef.current?.destroy();
        const handle = await mountAnime4K(video);
        if (cancelled) {
          handle.destroy();
          return;
        }
        handleRef.current = handle;
        setError('');
      } catch (e) {
        if (!cancelled) {
          setError((e as Error).message);
          setEnabled(false);
        }
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, videoUrl]);

  useEffect(() => {
    return () => {
      handleRef.current?.destroy();
      handleRef.current = null;
    };
  }, []);

  return (
    <div className='flex items-center gap-2'>
      <button
        onClick={() => supported && setEnabled((v) => !v)}
        disabled={!supported}
        className={`flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-full transition-colors ${
          enabled
            ? 'bg-green-600 text-white hover:bg-green-700'
            : 'text-gray-700 dark:text-gray-300 bg-gray-100/80 dark:bg-gray-800/80 hover:bg-green-100 dark:hover:bg-green-900/30 hover:text-green-700 dark:hover:text-green-400'
        } disabled:opacity-50 disabled:cursor-not-allowed`}
        title={
          supported
            ? 'Anime4K 超分（WebGPU）：把低清动漫源实时放大锐化'
            : '当前浏览器不支持 WebGPU，无法启用超分'
        }
      >
        <Sparkles className='h-4 w-4' />
        超分 {enabled ? '开' : '关'}
      </button>
      {!supported && (
        <span className='text-xs text-gray-400'>浏览器不支持 WebGPU</span>
      )}
      {error && <span className='text-xs text-red-500'>{error}</span>}
    </div>
  );
}
