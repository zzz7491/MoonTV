'use client';

import { Radio, RefreshCw, Search } from 'lucide-react';
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';

import type { EpgProgramme } from '@/lib/epg';
import type { LiveChannel, LiveChannelsResult } from '@/lib/live';

import LivePlayer from '@/components/LivePlayer';
import PageLayout from '@/components/PageLayout';

/** 直播流绕开中转的直连凭据（服务端 /api/live/stream-token 签发） */
interface StreamAccess {
  directBase: string;
  token: string;
  expiresAt: number;
}

/** 令牌剩余不足 10 分钟视为临期，起播前先续领，避免播放中途分片 401 */
const STREAM_TOKEN_REFRESH_MARGIN_MS = 10 * 60 * 1000;

function proxyUrl(rawUrl: string, access: StreamAccess | null): string {
  const rel = `/api/live/proxy?url=${encodeURIComponent(rawUrl)}`;
  // 未启用绕开中转（服务端未配置）或令牌临期未续上时保持同源相对路径，
  // 与未改造前行为一致；启用时拼直连域名 + 令牌，流字节不过中转。
  // 后续子列表/分片地址由服务端改写为相对路径，天然跟随本地址的域名。
  if (
    access &&
    access.expiresAt - Date.now() > STREAM_TOKEN_REFRESH_MARGIN_MS
  ) {
    return `${access.directBase}${rel}&st=${encodeURIComponent(access.token)}`;
  }
  return rel;
}

function fmtTime(ms: number): string {
  return new Date(ms).toLocaleTimeString('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

/** EPG 在清单响应里的键：tvgId 优先、无则台名（与服务端合并口径一致） */
function epgKeyOf(channel: LiveChannel): string {
  return channel.tvgId || channel.name;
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
  // 直连凭据：null = 未启用/未领到，播放地址走同源老路
  const [streamAccess, setStreamAccess] = useState<StreamAccess | null>(null);
  const [playerError, setPlayerError] = useState('');
  const [keyword, setKeyword] = useState('');
  // 当前选中频道的节目单（卡 15 EPG）；null 表示未取到/无此频道数据
  const [epgList, setEpgList] = useState<EpgProgramme[] | null>(null);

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

  // 领直连令牌：失败/未启用一律静默保持 null（走同源老路），不打扰观看
  const fetchStreamAccess = useCallback(async () => {
    try {
      const resp = await fetch('/api/live/stream-token');
      if (!resp.ok) return;
      const json = await resp.json();
      if (json.enabled && json.directBase && json.token) {
        setStreamAccess({
          directBase: json.directBase,
          token: json.token,
          expiresAt: json.expiresAt,
        });
      }
    } catch {
      // 静默降级
    }
  }, []);

  useEffect(() => {
    fetchStreamAccess();
  }, [fetchStreamAccess]);

  // 选中频道变化时拉它的节目单；清单响应没带 EPG 时整段跳过（功能未启用）
  const epgAvailable = !!data?.epg;
  useEffect(() => {
    if (!current || !epgAvailable) {
      setEpgList(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const params = new URLSearchParams({ name: current.name });
        if (current.tvgId) params.set('tvgId', current.tvgId);
        const resp = await fetch(`/api/live/epg?${params.toString()}`);
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const json = await resp.json();
        if (!cancelled) {
          setEpgList(
            Array.isArray(json.programmes) && json.programmes.length > 0
              ? (json.programmes as EpgProgramme[])
              : null
          );
        }
      } catch {
        if (!cancelled) setEpgList(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [current, epgAvailable]);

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

  const handleSelect = useCallback(
    (channel: LiveChannel) => {
      setPlayerError('');
      // 令牌临期时先续领再换台，避免新台起播后不久分片 401
      if (
        streamAccess &&
        streamAccess.expiresAt - Date.now() <= STREAM_TOKEN_REFRESH_MARGIN_MS
      ) {
        fetchStreamAccess();
      }
      setCurrent(channel);
      // 播放器已 sticky 钉在顶部，换台时不再把页面滚回顶部，
      // 让用户停留在列表当前位置继续挑台、同时能看到画面状态
    },
    [streamAccess, fetchStreamAccess]
  );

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
                url={proxyUrl(current.url, streamAccess)}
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
              {/* EPG 正在播/下一档（有数据才显示） */}
              {(() => {
                const nn = data?.epg?.[epgKeyOf(current)];
                if (!nn) return null;
                return (
                  <div className='mt-1.5 text-sm text-gray-600 dark:text-gray-300 space-y-0.5'>
                    {nn.current && (
                      <p>
                        正在播：
                        <span className='text-gray-900 dark:text-gray-100 font-medium'>
                          {nn.current.title}
                        </span>
                        <span className='ml-2 text-xs text-gray-400'>
                          {fmtTime(nn.current.start)}–{fmtTime(nn.current.stop)}
                        </span>
                      </p>
                    )}
                    {nn.next && (
                      <p className='text-xs text-gray-500 dark:text-gray-400'>
                        下一档：{nn.next.title}
                        <span className='ml-2 text-gray-400'>
                          {fmtTime(nn.next.start)} 开始
                        </span>
                      </p>
                    )}
                  </div>
                );
              })()}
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

        {/* 当前频道节目单（EPG）：按时间往下翻，正在播的高亮 */}
        {current && epgList && (
          <div className='max-w-5xl mx-auto mt-4 rounded-lg border border-gray-200/70 dark:border-gray-700/70 bg-white/50 dark:bg-gray-800/50'>
            <div className='px-3 py-2 text-xs font-medium text-gray-500 dark:text-gray-400 border-b border-gray-200/60 dark:border-gray-700/60'>
              {current.name} · 节目单
              {data?.epgStale && (
                <span className='ml-2 text-amber-500'>
                  （节目源暂不可达，显示上次数据）
                </span>
              )}
            </div>
            <ul className='max-h-56 overflow-y-auto overscroll-contain divide-y divide-gray-100 dark:divide-gray-700/50'>
              {epgList.map((p, i) => {
                const nowMs = Date.now();
                const isCurrent = p.start <= nowMs && nowMs < p.stop;
                return (
                  <li
                    key={`${p.start}-${p.title}-${i}`}
                    className={`flex items-baseline gap-3 px-3 py-1.5 text-sm ${
                      isCurrent
                        ? 'bg-green-500/10 text-gray-900 dark:text-gray-100'
                        : 'text-gray-600 dark:text-gray-300'
                    }`}
                  >
                    <span className='shrink-0 text-xs text-gray-400 tabular-nums'>
                      {fmtTime(p.start)}–{fmtTime(p.stop)}
                    </span>
                    <span className='flex-1 leading-snug'>{p.title}</span>
                    {isCurrent && (
                      <span className='shrink-0 text-[10px] px-1.5 py-px rounded bg-red-500/15 text-red-600 dark:text-red-400'>
                        正在播
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        )}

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
                        {data?.epg?.[epgKeyOf(channel)]?.current && (
                          <span className='text-[10px] text-center text-gray-400 dark:text-gray-500 leading-tight line-clamp-1 w-full'>
                            {data.epg[epgKeyOf(channel)]!.current!.title}
                          </span>
                        )}
                        {channel.format === 'flv' && (
                          <span className='text-[10px] px-1.5 py-px rounded bg-amber-500/15 text-amber-600 dark:text-amber-400 leading-tight'>
                            FLV
                          </span>
                        )}
                        {channel.health === 'cn_only' && (
                          <span
                            className='text-[10px] px-1.5 py-px rounded bg-sky-500/15 text-sky-600 dark:text-sky-400 leading-tight'
                            title='实测只认国内 IP：源本身没死，但经本站代拉大概率播不了'
                          >
                            仅国内IP
                          </span>
                        )}
                        {channel.health === 'suspect' && (
                          <span
                            className='text-[10px] px-1.5 py-px rounded bg-yellow-500/15 text-yellow-600 dark:text-yellow-500 leading-tight'
                            title='最近探测连续失败，未达判死门槛，可能不稳定'
                          >
                            不稳定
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
