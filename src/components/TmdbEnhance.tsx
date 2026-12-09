'use client';

import { useEffect, useState } from 'react';

import type { TmdbBundle } from '@/lib/tmdb';

// TMDB 详情增强区（卡 8）：演职员 / 剧照 / 相似影片。
// 静默口径：未启用、未匹配、请求失败时整组件不渲染，页面照常。
export default function TmdbEnhance({
  title,
  year,
  typeName,
}: {
  title: string;
  year?: string;
  typeName?: string;
}) {
  const [bundle, setBundle] = useState<TmdbBundle | null>(null);

  useEffect(() => {
    if (!title) return;
    let cancelled = false;
    (async () => {
      try {
        const params = new URLSearchParams({ title });
        if (year) params.set('year', year);
        // 类型提示：源站 type_name 是中文分类名，粗分电影/剧集即可
        if (typeName) {
          if (/电视|剧集|连续剧/.test(typeName)) params.set('type', 'tv');
          else if (/电影/.test(typeName)) params.set('type', 'movie');
        }
        const resp = await fetch(`/api/tmdb?${params.toString()}`);
        if (!resp.ok) return;
        const json = await resp.json();
        if (!cancelled && json.enabled && json.matched && json.data) {
          setBundle(json.data as TmdbBundle);
        }
      } catch {
        // 静默：TMDB 拿不到就不显示
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [title, year, typeName]);

  if (!bundle) return null;
  if (
    bundle.cast.length === 0 &&
    bundle.backdrops.length === 0 &&
    bundle.similar.length === 0
  ) {
    return null;
  }

  return (
    <div className='mt-6 space-y-5'>
      <div className='flex items-center gap-2'>
        <h2 className='text-lg font-semibold'>TMDB 增强</h2>
        {bundle.rating && (
          <span className='text-xs px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-700 dark:text-sky-400'>
            TMDB {bundle.rating.toFixed(1)}
          </span>
        )}
        {bundle.originalTitle && bundle.originalTitle !== bundle.title && (
          <span className='text-sm opacity-60'>{bundle.originalTitle}</span>
        )}
      </div>

      {bundle.cast.length > 0 && (
        <div>
          <h3 className='text-sm font-medium opacity-70 mb-2'>演职员</h3>
          <div className='flex gap-3 overflow-x-auto pb-1 scrollbar-hide'>
            {bundle.cast.map((p, i) => (
              <div
                key={`${p.name}-${i}`}
                className='w-16 shrink-0 text-center'
              >
                <div className='w-16 h-16 rounded-full overflow-hidden bg-gray-300 dark:bg-gray-700 flex items-center justify-center'>
                  {p.profileUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={p.profileUrl}
                      alt={p.name}
                      loading='lazy'
                      className='w-full h-full object-cover'
                    />
                  ) : (
                    <span className='text-lg opacity-60'>
                      {p.name.slice(0, 1)}
                    </span>
                  )}
                </div>
                <p className='mt-1 text-xs leading-tight line-clamp-2'>
                  {p.name}
                </p>
                {p.character && (
                  <p className='text-[10px] leading-tight opacity-50 line-clamp-1'>
                    {p.character}
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {bundle.backdrops.length > 0 && (
        <div>
          <h3 className='text-sm font-medium opacity-70 mb-2'>剧照</h3>
          <div className='flex gap-2 overflow-x-auto pb-1 scrollbar-hide'>
            {bundle.backdrops.map((url) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                key={url}
                src={url}
                alt='剧照'
                loading='lazy'
                className='h-28 w-auto rounded-lg object-cover shrink-0'
              />
            ))}
          </div>
        </div>
      )}

      {bundle.similar.length > 0 && (
        <div>
          <h3 className='text-sm font-medium opacity-70 mb-2'>相似影片</h3>
          <div className='flex gap-3 overflow-x-auto pb-1 scrollbar-hide'>
            {bundle.similar.map((s) => (
              <a
                key={s.id}
                href={`/search?q=${encodeURIComponent(s.title)}`}
                className='w-24 shrink-0 group'
              >
                <div className='w-24 aspect-[2/3] rounded-lg overflow-hidden bg-gray-300 dark:bg-gray-700'>
                  {s.posterUrl && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={s.posterUrl}
                      alt={s.title}
                      loading='lazy'
                      className='w-full h-full object-cover group-hover:opacity-80 transition-opacity'
                    />
                  )}
                </div>
                <p className='mt-1 text-xs leading-tight line-clamp-2'>
                  {s.title}
                </p>
                <p className='text-[10px] opacity-50'>
                  {[s.year, s.rating ? `★ ${s.rating.toFixed(1)}` : '']
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </a>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
