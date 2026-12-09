'use client';

import { Sparkles } from 'lucide-react';
import { useEffect, useState } from 'react';

import { useFeatureFlags } from '@/hooks/useFeatureFlags';
import { AiRecommendItem } from '@/lib/types';

import ScrollableRow from './ScrollableRow';
import VideoCard from './VideoCard';

// 首页「为你推荐」（卡 7）：拉 /api/ai-recommend（规则保底 +
// AI 重排）。没有历史或功能关闭时整区不渲染，不占版面。
export default function AIRecommend() {
  const features = useFeatureFlags();
  const [items, setItems] = useState<AiRecommendItem[]>([]);
  const [aiUsed, setAiUsed] = useState(false);

  useEffect(() => {
    if (!features.aiRecommend) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/ai-recommend');
        if (!res.ok) return;
        const data = await res.json();
        if (cancelled) return;
        setItems(Array.isArray(data.items) ? data.items : []);
        setAiUsed(!!data.aiUsed);
      } catch {
        // 静默：推荐区不出现即可
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [features.aiRecommend]);

  if (!features.aiRecommend || items.length === 0) return null;

  return (
    <section className='mb-8'>
      <div className='mb-4 flex items-center gap-2'>
        <h2 className='flex items-center gap-1.5 text-xl font-bold text-gray-800 dark:text-gray-200'>
          <Sparkles className='h-5 w-5 text-green-600' />
          为你推荐
        </h2>
        <span className='text-xs text-gray-400'>
          {aiUsed ? 'AI 按你的口味挑选' : '按你的收藏与观看口味'}
        </span>
      </div>
      <ScrollableRow>
        {items.map((item) => (
          <div key={`${item.source}+${item.id}`} className='w-32 sm:w-40 shrink-0'>
            <VideoCard
              id={item.id}
              source={item.source}
              title={item.title}
              poster={item.poster}
              episodes={item.episodes?.length}
              source_name={item.source_name}
              year={item.year}
              from='search'
              douban_id={item.douban_id ? String(item.douban_id) : undefined}
            />
            {item.reason && (
              <p className='mt-1 line-clamp-2 px-0.5 text-xs text-gray-500 dark:text-gray-400'>
                {item.reason}
              </p>
            )}
          </div>
        ))}
      </ScrollableRow>
    </section>
  );
}
