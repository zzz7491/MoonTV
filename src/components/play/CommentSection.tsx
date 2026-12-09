'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { DoubanComment } from '@/lib/types';

import CommentItem from './CommentItem';

interface CommentSectionProps {
  /** 豆瓣 subject id（源数据里的 douban_id） */
  doubanId: number;
}

const PAGE_SIZE = 20;

/**
 * 豆瓣短评区（播放页挂载）：挂载后异步拉取，拉不到/为空时整区不渲染，
 * 绝不阻塞或拖慢播放页主体。支持热门/最新切换与「加载更多」翻页。
 * 结构改编自 LunaTV Enhanced（CC BY-NC-SA 4.0）的 CommentSection，
 * 改为自带数据拉取与分页，署名见仓根 NOTICE.md。
 */
export default function CommentSection({ doubanId }: CommentSectionProps) {
  const [comments, setComments] = useState<DoubanComment[]>([]);
  const [total, setTotal] = useState(0);
  const [sort, setSort] = useState<'hot' | 'latest'>('hot');
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [available, setAvailable] = useState(true);
  const seqRef = useRef(0);

  const fetchPage = useCallback(
    async (start: number, sortBy: 'hot' | 'latest', append: boolean) => {
      const seq = ++seqRef.current;
      if (append) setLoadingMore(true);
      else setLoading(true);
      try {
        const res = await fetch(
          `/api/douban/comments?id=${doubanId}&start=${start}&limit=${PAGE_SIZE}&sort=${sortBy}`
        );
        if (!res.ok) throw new Error('短评请求失败');
        const json = await res.json();
        if (seq !== seqRef.current) return;
        const data = json.data || {};
        setAvailable(data.available !== false);
        setTotal(typeof data.total === 'number' ? data.total : 0);
        setComments((prev) =>
          append
            ? [...prev, ...(data.comments || [])]
            : data.comments || []
        );
      } catch {
        if (seq !== seqRef.current) return;
        if (!append) {
          setComments([]);
          setAvailable(false);
        }
      } finally {
        if (seq === seqRef.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [doubanId]
  );

  useEffect(() => {
    setComments([]);
    setTotal(0);
    fetchPage(0, sort, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doubanId, sort]);

  // 加载中、不可用或无短评：整区静默不渲染
  if (loading && comments.length === 0) return null;
  if (!available || comments.length === 0) return null;

  const hasMore = total > comments.length;

  return (
    <div className='mt-2 border-t border-gray-200 dark:border-gray-700 pt-5'>
      <div className='flex items-center justify-between mb-4'>
        <h3 className='text-lg font-semibold text-gray-800 dark:text-gray-200 flex items-center gap-2'>
          <span>💬</span>
          <span>豆瓣短评</span>
          {total > 0 && (
            <span className='text-sm font-normal text-gray-500 dark:text-gray-400'>
              共 {total} 条
            </span>
          )}
        </h3>
        <div className='flex gap-1 text-sm'>
          {(
            [
              { key: 'hot', label: '热门' },
              { key: 'latest', label: '最新' },
            ] as const
          ).map((opt) => (
            <button
              key={opt.key}
              onClick={() => setSort(opt.key)}
              className={`px-2.5 py-1 rounded-full transition-colors ${
                sort === opt.key
                  ? 'bg-green-600 text-white'
                  : 'text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      <div className='space-y-4'>
        {comments.map((comment, index) => (
          <CommentItem
            key={`${comment.user_id}-${comment.time}-${index}`}
            comment={comment}
          />
        ))}
      </div>

      <div className='mt-4 flex items-center justify-center gap-4'>
        {hasMore && (
          <button
            onClick={() => fetchPage(comments.length, sort, true)}
            disabled={loadingMore}
            className='px-5 py-2 rounded-full bg-white/80 dark:bg-gray-800/80 border border-gray-200 dark:border-gray-700 text-sm text-gray-700 dark:text-gray-300 hover:bg-green-50 dark:hover:bg-gray-700 disabled:opacity-50 transition-colors'
          >
            {loadingMore ? '加载中…' : '加载更多短评'}
          </button>
        )}
        <a
          href={`https://movie.douban.com/subject/${doubanId}/comments?status=P`}
          target='_blank'
          rel='noopener noreferrer'
          className='text-sm text-blue-600 dark:text-blue-400 hover:underline'
        >
          去豆瓣看全部短评
        </a>
      </div>
    </div>
  );
}
