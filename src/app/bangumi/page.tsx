'use client';

import { BellRing, CalendarDays, Check, Play, RefreshCw, X } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState, Suspense} from 'react';

import { useFeatureFlags } from '@/hooks/useFeatureFlags';
import { BangumiFollow, BangumiItem } from '@/lib/types';

import PageLayout from '@/components/PageLayout';

const WEEKDAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

/** JS getDay（0=周日）→ bgm weekday（1=周一..7=周日） */
function todayWeekday(): number {
  const d = new Date().getDay();
  return d === 0 ? 7 : d;
}

function BangumiPageClient() {
  const features = useFeatureFlags();
  const [days, setDays] = useState<{ weekday: number; items: BangumiItem[] }[]>([]);
  const [activeDay, setActiveDay] = useState<number>(todayWeekday());
  const [calendarLoading, setCalendarLoading] = useState(true);
  const [calendarError, setCalendarError] = useState(false);
  const [follows, setFollows] = useState<BangumiFollow[]>([]);
  const [checking, setChecking] = useState(false);

  const followedIds = useMemo(
    () => new Set(follows.map((f) => f.bangumi_id)),
    [follows]
  );

  const loadFollows = useCallback(async () => {
    try {
      const res = await fetch('/api/follows');
      if (!res.ok) return;
      const data = await res.json();
      setFollows(data.follows || []);
    } catch {
      // 静默：追番区为空即可
    }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch('/api/bangumi/calendar');
        const data = await res.json();
        setDays(data.days || []);
        if (data.error) setCalendarError(true);
      } catch {
        setCalendarError(true);
      } finally {
        setCalendarLoading(false);
      }
    })();
    loadFollows();
  }, [loadFollows]);

  const handleFollow = async (item: BangumiItem) => {
    try {
      const res = await fetch('/api/follows', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bangumi_id: item.id,
          title: item.name_cn || item.name,
          cover: item.cover,
        }),
      });
      if (res.ok) await loadFollows();
    } catch {
      // ignore
    }
  };

  const handleUnfollow = async (bangumiId: number) => {
    try {
      await fetch(`/api/follows?bangumi_id=${bangumiId}`, { method: 'DELETE' });
      await loadFollows();
    } catch {
      // ignore
    }
  };

  const handleAck = async (follow: BangumiFollow) => {
    try {
      await fetch('/api/follows', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bangumi_id: follow.bangumi_id,
          watched_episodes: follow.source_episodes,
        }),
      });
      await loadFollows();
    } catch {
      // ignore
    }
  };

  const handleCheck = async () => {
    setChecking(true);
    try {
      const res = await fetch('/api/follows/check', { method: 'POST' });
      if (res.ok) {
        const data = await res.json();
        setFollows(data.follows || []);
      }
    } catch {
      // ignore
    } finally {
      setChecking(false);
    }
  };

  const activeItems = days.find((d) => d.weekday === activeDay)?.items || [];
  const updateCount = follows.filter((f) => f.has_update).length;

  if (features.loaded && !features.bangumiFollow) {
    return (
      <PageLayout>
        <div className='px-4 py-16 text-center text-gray-500'>追番功能已被站长关闭。</div>
      </PageLayout>
    );
  }

  return (
    <PageLayout>
      <div className='px-2 sm:px-10 py-4 sm:py-8 max-w-[95%] mx-auto'>
        <h1 className='flex items-center gap-2 text-2xl font-bold text-gray-900 dark:text-gray-100 mb-6'>
          <CalendarDays className='h-6 w-6 text-green-600' />
          追番
          {updateCount > 0 && (
            <span className='rounded-full bg-red-500 px-2 py-0.5 text-xs text-white'>
              {updateCount} 部有新集
            </span>
          )}
        </h1>

        {/* 我的追番 */}
        <section className='mb-10'>
          <div className='mb-4 flex items-center justify-between'>
            <h2 className='text-lg font-semibold text-gray-800 dark:text-gray-200'>
              我的追番
            </h2>
            <button
              type='button'
              onClick={handleCheck}
              disabled={checking || follows.length === 0}
              className='inline-flex items-center gap-1.5 rounded-lg border border-gray-400/50 px-3 py-1.5 text-sm hover:bg-gray-500/10 disabled:opacity-50'
            >
              <RefreshCw className={`h-4 w-4 ${checking ? 'animate-spin' : ''}`} />
              检测新集
            </button>
          </div>
          {follows.length === 0 ? (
            <p className='text-sm text-gray-500 dark:text-gray-400'>
              还没有追番。在下方新番日历里点「追番」即可订阅，更新了会在这里标红点。
            </p>
          ) : (
            <div className='grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5'>
              {follows.map((f) => (
                <div
                  key={f.bangumi_id}
                  className='overflow-hidden rounded-xl bg-gray-100 dark:bg-gray-800'
                >
                  <div className='relative aspect-[3/4] bg-gray-300 dark:bg-gray-700'>
                    {f.cover && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={f.cover}
                        alt={f.title}
                        className='h-full w-full object-cover'
                        loading='lazy'
                      />
                    )}
                    {f.has_update && (
                      <span className='absolute left-2 top-2 inline-flex items-center gap-1 rounded-full bg-red-500 px-2 py-0.5 text-xs text-white'>
                        <BellRing className='h-3 w-3' />
                        更新至 {f.source_episodes} 集
                      </span>
                    )}
                  </div>
                  <div className='p-3'>
                    <p className='truncate text-sm font-medium' title={f.title}>
                      {f.title}
                    </p>
                    <p className='mt-1 text-xs text-gray-500'>
                      {f.source_key
                        ? `源侧 ${f.source_episodes} 集 · 已看 ${f.watched_episodes} 集`
                        : '站内暂未匹配到源'}
                    </p>
                    <div className='mt-2 flex flex-wrap gap-1.5'>
                      {f.source_key && (
                        <Link
                          href={`/play?source=${f.source_key}&id=${f.source_id}&title=${encodeURIComponent(f.title)}`}
                          className='inline-flex items-center gap-1 rounded-md bg-green-600 px-2 py-1 text-xs text-white hover:bg-green-700'
                        >
                          <Play className='h-3 w-3' />
                          去看
                        </Link>
                      )}
                      {f.has_update && (
                        <button
                          type='button'
                          onClick={() => handleAck(f)}
                          className='inline-flex items-center gap-1 rounded-md border border-gray-400/50 px-2 py-1 text-xs hover:bg-gray-500/10'
                        >
                          <Check className='h-3 w-3' />
                          标记已看
                        </button>
                      )}
                      <button
                        type='button'
                        onClick={() => handleUnfollow(f.bangumi_id)}
                        className='inline-flex items-center gap-1 rounded-md border border-gray-400/50 px-2 py-1 text-xs hover:bg-gray-500/10'
                      >
                        <X className='h-3 w-3' />
                        取消
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* 新番日历 */}
        <section>
          <h2 className='mb-4 text-lg font-semibold text-gray-800 dark:text-gray-200'>
            新番日历
          </h2>
          <div className='mb-4 flex flex-wrap gap-2'>
            {WEEKDAYS.map((label, i) => {
              const weekday = i + 1;
              const isToday = weekday === todayWeekday();
              return (
                <button
                  key={weekday}
                  type='button'
                  onClick={() => setActiveDay(weekday)}
                  className={`rounded-full px-4 py-1.5 text-sm transition-colors ${
                    activeDay === weekday
                      ? 'bg-green-600 text-white'
                      : 'bg-gray-200 text-gray-700 hover:bg-gray-300 dark:bg-gray-700 dark:text-gray-200'
                  }`}
                >
                  {label}
                  {isToday && <span className='ml-1 text-xs opacity-80'>· 今天</span>}
                </button>
              );
            })}
          </div>
          {calendarLoading ? (
            <p className='text-gray-500'>加载中…</p>
          ) : calendarError || activeItems.length === 0 ? (
            <p className='text-gray-500'>日历暂不可用，请稍后再试。</p>
          ) : (
            <div className='grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6'>
              {activeItems.map((item) => {
                const followed = followedIds.has(item.id);
                return (
                  <div
                    key={item.id}
                    className='overflow-hidden rounded-xl bg-gray-100 dark:bg-gray-800'
                  >
                    <div className='relative aspect-[3/4] bg-gray-300 dark:bg-gray-700'>
                      {item.cover && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={item.cover}
                          alt={item.name_cn}
                          className='h-full w-full object-cover'
                          loading='lazy'
                        />
                      )}
                      {item.rating > 0 && (
                        <span className='absolute right-2 top-2 rounded bg-black/60 px-1.5 py-0.5 text-xs text-yellow-300'>
                          {item.rating.toFixed(1)}
                        </span>
                      )}
                    </div>
                    <div className='p-3'>
                      <p
                        className='truncate text-sm font-medium'
                        title={item.name_cn || item.name}
                      >
                        {item.name_cn || item.name}
                      </p>
                      <p className='mt-1 truncate text-xs text-gray-500'>
                        {item.air_date}
                      </p>
                      <button
                        type='button'
                        disabled={followed}
                        onClick={() => handleFollow(item)}
                        className={`mt-2 w-full rounded-md px-2 py-1 text-xs ${
                          followed
                            ? 'cursor-default bg-gray-300 text-gray-500 dark:bg-gray-700'
                            : 'bg-green-600 text-white hover:bg-green-700'
                        }`}
                      >
                        {followed ? '已追番' : '追番'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </PageLayout>
  );
}

export default function BangumiPage() {
  return (
    <Suspense fallback={<div>Loading...</div>}>
      <BangumiPageClient />
    </Suspense>
  );
}
