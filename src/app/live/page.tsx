'use client';

import { Radio, RefreshCw, Search } from 'lucide-react';
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';

import type { LiveChannel, LiveChannelsResult } from '@/lib/live';

import LivePlayer from '@/components/LivePlayer';
import PageLayout from '@/components/PageLayout';

function proxyUrl(rawUrl: string): string {
  return `/api/live/proxy?url=${encodeURIComponent(rawUrl)}`;
}

function ChannelLogo({ channel }: { channel: LiveChannel }) {
  const [imgError, setImgError] = useState(false);
  if (!channel.logo || imgError) {
    return (
      <div className='h-10 w-16 flex items-center justify-center rounded bg-gray-200/70 dark:bg-gray-700/70 text-gray-500 dark:text-gray-300 text-sm font-bold select-none'>
        {channel.name.slice(0, 2)}
      </div>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={channel.logo}
      alt={channel.name}
      loading='lazy'
      referrerPolicy='no-referrer'
      onError={() => setImgError(true)}
      className='h-10 w-16 object-contain select-none'
      draggable={false}
    />
  );
}

function LiveClient() {
  const [data, setData] = useState<LiveChannelsResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [current, setCurrent] = useState<LiveChannel | null>(null);
  const [playerError, setPlayerError] = useState('');
  const [keyword, setKeyword] = useState('');

  const load = useCallback(async (refresh = false) => {
    setLoading(true);
    setLoadError('');
    try {
      const resp = await fetch(
        `/api/live/channels${refresh ? '?refresh=1' : ''}`
      );
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
      }
      const json = (await resp.json()) as LiveChannelsResult;
      setData(json);
      setCurrent((prev) => {
        if (prev) return prev;
        return json.groups[0]?.channels[0] || null;
      });
    } catch (e) {
      setLoadError('直播频道加载失败，请检查网络后重试');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const filteredGroups = useMemo(() => {
    if (!data) return [];
    const kw = keyword.trim().toLowerCase();
    if (!kw) return data.groups;
    return data.groups
      .map((g) => ({
        ...g,
        channels: g.channels.filter((c) =>
          c.name.toLowerCase().includes(kw)
        ),
      }))
      .filter((g) => g.channels.length > 0);
  }, [data, keyword]);

  const handleSelect = useCallback((channel: LiveChannel) => {
    setPlayerError('');
    setCurrent(channel);
    // 播放器已 sticky 钉在顶部，换台时不再把页面滚回顶部，
    // 让用户停留在列表当前位置继续挑台、同时能看到画面状态
  }, []);

  return (
    <PageLayout activePath='/live'>
      <div className='px-4 sm:px-10 py-4 sm:py-8 overflow-visible'>
        {/* 播放器区：sticky 钉在视口顶部，下方列表独立滚动换台，画面始终可见。
            底色取页面渐变顶部的近不透明色防列表透底；不用 backdrop-blur，
            避免给播放器全屏（fixed 定位）制造包含块导致全屏错位 */}
        <div className='sticky top-0 z-30 max-w-5xl mx-auto pt-3 sm:pt-4 pb-3 bg-[#eaf3f7]/95 dark:bg-gray-900/95 shadow-md'>
          {current ? (
            <>
              <LivePlayer
                url={proxyUrl(current.url)}
                format={current.format}
                channelKey={`${current.group}:${current.name}:${current.url}`}
                onError={setPlayerError}
              />
              <div className='mt-3 flex items-center gap-2 flex-wrap'>
                <span className='inline-flex items-center gap-1.5 text-lg font-semibold text-gray-900 dark:text-gray-100'>
                  <Radio className='h-5 w-5 text-green-600' />
                  {current.name}
                </span>
                <span className='text-xs px-2 py-0.5 rounded-full bg-green-500/15 text-green-700 dark:text-green-400'>
                  {current.group}
                </span>
                <span className='text-xs px-2 py-0.5 rounded-full bg-red-500/15 text-red-600 dark:text-red-400'>
                  直播中
                </span>
                {current.format === 'flv' && (
                  <span className='text-xs px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400'>
                    FLV 流
                  </span>
                )}
              </div>
              {playerError && (
                <p className='mt-2 text-sm text-red-500'>{playerError}</p>
              )}
            </>
          ) : (
            <div className='w-full aspect-video bg-black rounded-lg flex items-center justify-center text-gray-400 text-sm'>
              {loading ? '正在加载直播频道…' : '请选择下方频道开始观看'}
            </div>
          )}
        </div>

        {/* 工具栏 */}
        <div className='max-w-5xl mx-auto mt-6 flex flex-col sm:flex-row sm:items-center gap-3'>
          <div className='relative flex-1'>
            <Search className='absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400' />
            <input
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder='搜索频道，如 CCTV、湖南卫视…'
              className='w-full rounded-lg border border-gray-200 dark:border-gray-700 bg-white/70 dark:bg-gray-800/70 pl-9 pr-3 py-2 text-sm outline-none focus:border-green-500 transition-colors'
            />
          </div>
          <div className='flex items-center gap-3 text-xs text-gray-500 dark:text-gray-400'>
            {data && (
              <span>
                来源：{data.sourceName} · 共 {data.total} 个频道 · 更新于{' '}
                {new Date(data.fetchedAt).toLocaleTimeString('zh-CN', {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
                {data.stale && (
                  <span className='text-amber-500'>（源站暂不可达，显示上次清单）</span>
                )}
              </span>
            )}
            <button
              onClick={() => load(true)}
              disabled={loading}
              className='inline-flex items-center gap-1 rounded-lg border border-gray-200 dark:border-gray-700 px-2.5 py-1.5 hover:text-green-600 hover:border-green-500 transition-colors disabled:opacity-50'
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
              />
              刷新
            </button>
          </div>
        </div>

        {/* 频道列表 */}
        <div className='max-w-5xl mx-auto'>
          {loadError && (
            <div className='mt-10 text-center'>
              <p className='text-red-500 text-sm'>{loadError}</p>
              <button
                onClick={() => load(true)}
                className='mt-3 rounded-lg bg-green-600 text-white px-4 py-2 text-sm hover:bg-green-700 transition-colors'
              >
                重试
              </button>
            </div>
          )}
          {!loadError && loading && !data && (
            <p className='mt-10 text-center text-sm text-gray-500'>
              正在拉取最新频道清单…
            </p>
          )}
          {!loadError &&
            data &&
            filteredGroups.map((group) => (
              <section key={group.name} className='mt-8'>
                <h2 className='text-base font-semibold text-gray-900 dark:text-gray-100 mb-3'>
                  {group.name}
                  <span className='ml-2 text-xs font-normal text-gray-400'>
                    {group.channels.length} 个频道
                  </span>
                </h2>
                <div className='grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-2.5'>
                  {group.channels.map((channel) => {
                    const isCurrent =
                      current?.url === channel.url &&
                      current?.name === channel.name;
                    return (
                      <button
                        key={`${channel.name}:${channel.url}`}
                        onClick={() => handleSelect(channel)}
                        className={`flex flex-col items-center gap-1.5 rounded-lg border px-2 py-3 transition-all duration-200 hover:border-green-500 hover:shadow ${
                          isCurrent
                            ? 'border-green-500 bg-green-500/10'
                            : 'border-gray-200/70 dark:border-gray-700/70 bg-white/50 dark:bg-gray-800/50'
                        }`}
                      >
                        <ChannelLogo channel={channel} />
                        <span className='text-xs text-center text-gray-700 dark:text-gray-200 leading-tight line-clamp-2 w-full'>
                          {channel.name}
                        </span>
                        {channel.format === 'flv' && (
                          <span className='text-[10px] px-1.5 py-px rounded bg-amber-500/15 text-amber-600 dark:text-amber-400 leading-tight'>
                            FLV
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </section>
            ))}
          {!loadError && data && filteredGroups.length === 0 && (
            <p className='mt-10 text-center text-sm text-gray-500'>
              没有找到匹配「{keyword}」的频道
            </p>
          )}
        </div>
      </div>
    </PageLayout>
  );
}

export default function LivePage() {
  return (
    <Suspense>
      <LiveClient />
    </Suspense>
  );
}
