'use client';

import { Check, Copy, ExternalLink } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import {
  buildExternalPlayerUrl,
  copyPlayUrl,
  EXTERNAL_PLAYERS,
  ExternalPlayerId,
} from '@/lib/external-player';

interface ExternalPlayerMenuProps {
  /** 当前播放直链（videoUrl） */
  videoUrl: string;
}

/**
 * 「外部播放器」菜单：把当前播放直链拼成各播放器 URL Scheme 跳转；
 * scheme 拉不起（未装对应播放器）时用「复制播放链接」兜底。
 * 部分片源对播放请求做 Referer/UA 校验，外部播放器可能播不了，
 * 菜单底部有统一提示。
 */
export default function ExternalPlayerMenu({
  videoUrl,
}: ExternalPlayerMenuProps) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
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

  const openPlayer = (id: ExternalPlayerId) => {
    const url = buildExternalPlayerUrl(id, videoUrl);
    setOpen(false);
    window.location.href = url;
  };

  const handleCopy = async () => {
    const ok = await copyPlayUrl(videoUrl);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  if (!videoUrl) return null;

  return (
    <div className='relative' ref={rootRef}>
      <button
        onClick={() => setOpen((v) => !v)}
        className='flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-gray-700 dark:text-gray-300 bg-gray-100/80 dark:bg-gray-800/80 hover:bg-green-100 dark:hover:bg-green-900/30 hover:text-green-700 dark:hover:text-green-400 rounded-full transition-colors'
        title='用外部播放器打开当前播放直链'
      >
        <ExternalLink className='h-4 w-4' />
        外部播放器
      </button>

      {open && (
        <div className='absolute right-0 top-full mt-2 w-64 rounded-xl bg-white dark:bg-gray-900 shadow-xl ring-1 ring-black/10 dark:ring-white/10 z-50 overflow-hidden'>
          <div className='py-1.5'>
            {EXTERNAL_PLAYERS.map((player) => (
              <button
                key={player.id}
                onClick={() => openPlayer(player.id)}
                className='w-full flex items-center justify-between px-4 py-2 text-sm text-gray-700 dark:text-gray-200 hover:bg-green-50 dark:hover:bg-gray-800 transition-colors'
              >
                <span className='font-medium'>{player.name}</span>
                <span className='text-xs text-gray-400'>
                  {player.platform}
                </span>
              </button>
            ))}
          </div>
          <div className='border-t border-gray-100 dark:border-gray-800 py-1.5'>
            <button
              onClick={handleCopy}
              className='w-full flex items-center gap-2 px-4 py-2 text-sm text-gray-700 dark:text-gray-200 hover:bg-green-50 dark:hover:bg-gray-800 transition-colors'
            >
              {copied ? (
                <Check className='h-4 w-4 text-green-600' />
              ) : (
                <Copy className='h-4 w-4' />
              )}
              {copied ? '已复制播放链接' : '复制播放链接'}
            </button>
          </div>
          <p className='px-4 py-2.5 text-xs leading-relaxed text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/20'>
            提示：部分片源对播放做了来源校验，外部播放器可能无法播放；若拉不起播放器或播不了，请用「复制播放链接」粘贴到播放器中打开，或继续使用站内播放器。
          </p>
        </div>
      )}
    </div>
  );
}
