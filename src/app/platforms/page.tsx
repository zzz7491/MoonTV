'use client';

import { MonitorPlay, Search } from 'lucide-react';
import { FormEvent, useCallback, useEffect, useState, Suspense} from 'react';

import { useFeatureFlags } from '@/hooks/useFeatureFlags';
import { PlatformVideoItem } from '@/lib/types';

import PageLayout from '@/components/PageLayout';

type Tab = 'bilibili' | 'youtube';

function formatDuration(sec: number): string {
  if (!sec) return '';
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatPlayCount(n: number): string {
  if (!n) return '';
  if (n >= 10000) return `${(n / 10000).toFixed(1)}万`;
  return String(n);
}

// 视频平台（卡 2）：Bilibili / YouTube 双标签。搜索与热门走本站
// 公开接口代理，播放用官方 embed 播放器在页首内嵌，不切 App、
// 不过本站流量。YouTube 未配置 API Key 时该标签显示未配置提示。
function PlatformsPageClient() {
  const features = useFeatureFlags();
  const [tab, setTab] = useState<Tab>('bilibili');
  const [items, setItems] = useState<PlatformVideoItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState('');
  const [keyword, setKeyword] = useState('');
  const [searching, setSearching] = useState(false);
  const [playing, setPlaying] = useState<PlatformVideoItem | null>(null);

  const loadPopular = useCallback(async (which: Tab) => {
    setLoading(true);
    setNotice('');
    try {
      const res = await fetch(`/api/${which}/popular`);
      const data = await res.json();
      if (data.enabled === false) {
        setItems([]);
        setNotice(
          which === 'youtube'
            ? '站长尚未配置 YouTube API Key，该板块未启用。'
            : '该板块已被站长关闭。'
        );
        return;
      }
      setItems(data.items || []);
      if (data.error) setNotice('上游暂时不可用，请稍后再试。');
    } catch {
      setNotice('加载失败，请稍后再试。');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setPlaying(null);
    setSearching(false);
    setKeyword('');
    loadPopular(tab);
  }, [tab, loadPopular]);

  const handleSearch = async (e: FormEvent) => {
    e.preventDefault();
    const q = keyword.trim();
    if (!q) {
      setSearching(false);
      loadPopular(tab);
      return;
    }
    setLoading(true);
    setNotice('');
    try {
      const res = await fetch(
        `/api/${tab}/search?q=${encodeURIComponent(q)}`
      );
      const data = await res.json();
      setItems(data.items || []);
      setSearching(true);
      if (data.error) setNotice('上游暂时不可用，请稍后再试。');
      else if ((data.items || []).length === 0) setNotice('没有找到相关视频。');
    } catch {
      setNotice('搜索失败，请稍后再试。');
    } finally {
      setLoading(false);
    }
  };

  const tabs: { key: Tab; label: string; show: boolean }[] = [
    { key: 'bilibili', label: 'Bilibili', show: features.bilibili },
    { key: 'youtube', label: 'YouTube', show: features.youTube },
  ];
  const visibleTabs = tabs.filter((t) => t.show);

  return (
    <PageLayout>
      <div className='px-2 sm:px-10 py-4 sm:py-8 max-w-[95%] mx-auto'>
        <h1 className='flex items-center gap-2 text-2xl font-bold text-gray-900 dark:text-gray-100 mb-6'>
          <MonitorPlay className='h-6 w-6 text-green-600' />
          视频平台
        </h1>

        {visibleTabs.length === 0 ? (
          <p className='text-gray-500'>两个板块都已被站长关闭。</p>
        ) : (
          <>
            <div className='mb-4 flex flex-wrap items-center gap-3'>
              <div className='flex gap-2'>
                {visibleTabs.map((t) => (
                  <button
                    key={t.key}
                    type='button'
                    onClick={() => setTab(t.key)}
                    className={`rounded-full px-4 py-1.5 text-sm transition-colors ${
                      tab === t.key
                        ? 'bg-green-600 text-white'
                        : 'bg-gray-200 text-gray-700 hover:bg-gray-300 dark:bg-gray-700 dark:text-gray-200'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
              <form onSubmit={handleSearch} className='flex min-w-0 flex-1 gap-2 sm:max-w-md'>
                <div className='relative min-w-0 flex-1'>
                  <Search className='pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400' />
                  <input
                    value={keyword}
                    onChange={(e) => setKeyword(e.target.value)}
                    placeholder={`在 ${tab === 'bilibili' ? 'Bilibili' : 'YouTube'} 搜索…`}
                    className='w-full rounded-lg border border-gray-300 bg-transparent py-2 pl-9 pr-3 text-sm dark:border-gray-700'
                  />
                </div>
                <button
                  type='submit'
                  className='shrink-0 rounded-lg bg-green-600 px-4 py-2 text-sm text-white hover:bg-green-700'
                >
                  搜索
                </button>
              </form>
            </div>

            {playing && (
              <div className='mb-6 overflow-hidden rounded-xl bg-black'>
                <div className='aspect-video w-full'>
                  <iframe
                    key={playing.embed_url}
                    src={playing.embed_url}
                    title={playing.title}
                    className='h-full w-full'
                    allow='accelerometer; autoplay; encrypted-media; picture-in-picture'
                    allowFullScreen
                  />
                </div>
                <p className='truncate px-3 py-2 text-sm text-gray-200'>
                  {playing.title}
                </p>
              </div>
            )}

            <h2 className='mb-3 text-base font-semibold text-gray-700 dark:text-gray-300'>
              {searching ? '搜索结果' : '热门'}
            </h2>
            {notice && <p className='mb-3 text-sm text-gray-500'>{notice}</p>}
            {loading ? (
              <p className='text-gray-500'>加载中…</p>
            ) : (
              <div className='grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5'>
                {items.map((item) => (
                  <button
                    key={`${item.platform}-${item.id}`}
                    type='button'
                    onClick={() => {
                      setPlaying(item);
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className='overflow-hidden rounded-xl bg-gray-100 text-left dark:bg-gray-800'
                  >
                    <div className='relative aspect-video bg-gray-300 dark:bg-gray-700'>
                      {item.cover && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={item.cover}
                          alt={item.title}
                          className='h-full w-full object-cover'
                          loading='lazy'
                          referrerPolicy='no-referrer'
                        />
                      )}
                      {item.duration > 0 && (
                        <span className='absolute bottom-1.5 right-1.5 rounded bg-black/70 px-1.5 py-0.5 text-[11px] text-white'>
                          {formatDuration(item.duration)}
                        </span>
                      )}
                    </div>
                    <div className='p-2.5'>
                      <p
                        className='line-clamp-2 min-h-[2.5em] text-sm font-medium leading-snug'
                        title={item.title}
                      >
                        {item.title}
                      </p>
                      <p className='mt-1 truncate text-xs text-gray-500'>
                        {item.author}
                        {item.play_count > 0 &&
                          ` · ${formatPlayCount(item.play_count)} 播放`}
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </PageLayout>
  );
}

export default function PlatformsPage() {
  return (
    <Suspense fallback={<div>Loading...</div>}>
      <PlatformsPageClient />
    </Suspense>
  );
}
