/* eslint-disable @typescript-eslint/no-explicit-any, no-console */

'use client';

import { Captions, CaptionsOff, Link2, Upload } from 'lucide-react';
import { MutableRefObject, useEffect, useRef, useState } from 'react';

import {
  convertSubtitleToVtt,
  detectSubtitleFormat,
  vttToObjectUrl,
} from '@/lib/subtitle';

interface SubtitleMenuProps {
  /** 播放页的 Artplayer 实例 ref（useArtPlayer 同一个） */
  artPlayerRef: MutableRefObject<any>;
}

/**
 * 「外挂字幕」菜单（卡 4）：本地文件 / URL 两种挂载方式。
 * 转换（SRT/ASS/SSA → WebVTT）全在浏览器端完成，生成 Blob URL
 * 后用 Artplayer 的 subtitle.switch 喂给播放器；切集导致播放器
 * 重建时字幕会重置，重新挂一次即可（v1 口径）。PGS/SUP 位图
 * 字幕不支持。
 */
export default function SubtitleMenu({ artPlayerRef }: SubtitleMenuProps) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<string>('');
  const [activeName, setActiveName] = useState<string>('');
  const [urlInput, setUrlInput] = useState('');
  const [busy, setBusy] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const objectUrlRef = useRef<string>('');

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

  const applyVtt = (vtt: string, name: string) => {
    const art = artPlayerRef.current;
    if (!art || !art.subtitle || typeof art.subtitle.switch !== 'function') {
      setStatus('播放器尚未就绪，请稍后再试');
      return;
    }
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
    }
    const url = vttToObjectUrl(vtt);
    objectUrlRef.current = url;
    try {
      art.subtitle.switch(url, { name });
      art.subtitle.show = true;
      setActiveName(name);
      setStatus(`已挂载：${name}`);
    } catch (e) {
      console.error('挂载字幕失败:', e);
      setStatus('挂载失败，字幕格式可能不受支持');
    }
  };

  const handleFile = async (file: File) => {
    setBusy(true);
    setStatus('正在解析字幕…');
    try {
      const text = await file.text();
      const vtt = convertSubtitleToVtt(text, detectSubtitleFormat(file.name));
      applyVtt(vtt, file.name);
    } catch (e) {
      setStatus(e instanceof Error ? e.message : '字幕解析失败');
    } finally {
      setBusy(false);
    }
  };

  const handleUrl = async () => {
    const target = urlInput.trim();
    if (!target) return;
    setBusy(true);
    setStatus('正在拉取字幕…');
    try {
      const resp = await fetch(
        `/api/subtitle-proxy?url=${encodeURIComponent(target)}`
      );
      if (!resp.ok) {
        const data = await resp.json().catch(() => null);
        throw new Error(data?.error || `拉取失败（HTTP ${resp.status}）`);
      }
      const text = await resp.text();
      const vtt = convertSubtitleToVtt(text, detectSubtitleFormat(target));
      applyVtt(vtt, target.split('/').pop() || '在线字幕');
      setOpen(false);
    } catch (e) {
      setStatus(e instanceof Error ? e.message : '拉取字幕失败');
    } finally {
      setBusy(false);
    }
  };

  const handleOff = () => {
    const art = artPlayerRef.current;
    try {
      if (art?.subtitle) art.subtitle.show = false;
    } catch {
      // ignore
    }
    setActiveName('');
    setStatus('字幕已关闭');
  };

  return (
    <div className='relative' ref={rootRef}>
      <button
        type='button'
        onClick={() => setOpen((v) => !v)}
        className='inline-flex items-center gap-1.5 rounded-lg border border-gray-500/50 px-3 py-1.5 text-sm hover:bg-gray-500/10 transition-colors'
      >
        <Captions className='h-4 w-4' />
        外挂字幕
        {activeName && (
          <span className='max-w-[10rem] truncate text-xs opacity-70'>
            {activeName}
          </span>
        )}
      </button>

      {open && (
        <div className='absolute left-0 z-30 mt-2 w-80 max-w-[85vw] rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 shadow-xl p-3 space-y-3'>
          <button
            type='button'
            disabled={busy}
            onClick={() => fileRef.current?.click()}
            className='flex w-full items-center gap-2 rounded-lg bg-green-600 px-3 py-2 text-sm text-white hover:bg-green-700 disabled:opacity-50'
          >
            <Upload className='h-4 w-4' />
            选择本地字幕文件
          </button>
          <input
            ref={fileRef}
            type='file'
            accept='.srt,.vtt,.ass,.ssa'
            className='hidden'
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleFile(f);
              e.target.value = '';
            }}
          />

          <div className='flex gap-2'>
            <input
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder='粘贴字幕直链（srt/vtt/ass）'
              className='min-w-0 flex-1 rounded-lg border border-gray-300 dark:border-gray-700 bg-transparent px-2 py-1.5 text-sm'
            />
            <button
              type='button'
              disabled={busy || !urlInput.trim()}
              onClick={handleUrl}
              className='inline-flex shrink-0 items-center gap-1 rounded-lg border border-gray-500/50 px-2.5 py-1.5 text-sm hover:bg-gray-500/10 disabled:opacity-50'
            >
              <Link2 className='h-4 w-4' />
              挂载
            </button>
          </div>

          <button
            type='button'
            onClick={handleOff}
            className='inline-flex items-center gap-1.5 text-sm opacity-80 hover:opacity-100'
          >
            <CaptionsOff className='h-4 w-4' />
            关闭字幕
          </button>

          {status && <p className='text-xs opacity-70'>{status}</p>}
          <p className='text-xs opacity-50'>
            支持 srt / vtt / ass / ssa（自动转轨）；位图字幕（sup）不支持。
          </p>
        </div>
      )}
    </div>
  );
}
