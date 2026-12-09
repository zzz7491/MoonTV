'use client';

import { Search, X } from 'lucide-react';
import { Suspense, useCallback, useEffect, useRef, useState } from 'react';

import { useFeatureFlags } from '@/hooks/useFeatureFlags';
import { ShortDramaCategory, ShortDramaItem } from '@/lib/types';

import PageLayout from '@/components/PageLayout';
import ShortDramaCard from '@/components/ShortDramaCard';

function ShortDramaPageClient() {
  const features = useFeatureFlags();

  const [categories, setCategories] = useState<ShortDramaCategory[]>([]);
  const [activeCategory, setActiveCategory] = useState<string>('');
  const [items, setItems] = useState<ShortDramaItem[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [searchInput, setSearchInput] = useState('');
  const [searchKeyword, setSearchKeyword] = useState('');
  const searching = searchKeyword.trim().length > 0;

  const requestSeqRef = useRef(0);

  const fetchList = useCallback(
    async (category: string, pg: number, append: boolean) => {
      const seq = ++requestSeqRef.current;
      if (append) setLoadingMore(true);
      else setLoading(true);
      try {
        const res = await fetch(
          `/api/shortdrama/list?category=${encodeURIComponent(
            category
          )}&pg=${pg}`
        );
        if (!res.ok) throw new Error('获取短剧列表失败');
        const data = await res.json();
        if (seq !== requestSeqRef.current) return;
        setItems((prev) =>
          append ? [...prev, ...(data.list || [])] : data.list || []
        );
        setHasMore(!!data.hasMore);
        setPage(pg);
        setError(null);
      } catch (err) {
        if (seq !== requestSeqRef.current) return;
        if (!append) {
          setItems([]);
          setError('短剧列表加载失败，请稍后重试');
        }
      } finally {
        if (seq === requestSeqRef.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    []
  );

  // 初次加载：分类 + 默认分类列表
  useEffect(() => {
    (async () => {
      try {
        const res = await fetch('/api/shortdrama/categories');
        if (!res.ok) throw new Error('获取短剧分类失败');
        const data = await res.json();
        const cats: ShortDramaCategory[] = data.categories || [];
        setCategories(cats);
        const first = cats.find((c) => c.name === '短剧') || cats[0];
        if (first) {
          setActiveCategory(first.name);
          await fetchList(first.name, 1, false);
        } else {
          setLoading(false);
          setError('暂无可用的短剧分类（已配置源均未提供短剧分类）');
        }
      } catch (err) {
        setLoading(false);
        setError('短剧专区加载失败，请稍后重试');
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleCategoryChange = (name: string) => {
    if (name === activeCategory || searching) return;
    setActiveCategory(name);
    fetchList(name, 1, false);
  };

  const handleSearch = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const keyword = searchInput.trim();
    if (!keyword) return;
    setSearchKeyword(keyword);
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/shortdrama/search?q=${encodeURIComponent(keyword)}`
      );
      if (!res.ok) throw new Error('搜索失败');
      const data = await res.json();
      setItems(data.list || []);
      setHasMore(false);
      if (!data.list || data.list.length === 0) {
        setError(`没有找到与「${keyword}」相关的短剧`);
      }
    } catch (err) {
      setItems([]);
      setError('短剧搜索失败，请稍后重试');
    } finally {
      setLoading(false);
    }
  };

  const clearSearch = () => {
    setSearchInput('');
    setSearchKeyword('');
    setError(null);
    if (activeCategory) fetchList(activeCategory, 1, false);
  };

  if (features.loaded && !features.shortDrama) {
    return (
      <PageLayout activePath='/shortdrama'>
        <div className='flex items-center justify-center min-h-[50vh] px-6'>
          <p className='text-gray-500 dark:text-gray-400'>
            短剧专区已被站长关闭
          </p>
        </div>
      </PageLayout>
    );
  }

  return (
    <PageLayout activePath='/shortdrama'>
      <div className='px-5 lg:px-[3rem] 2xl:px-20 py-4'>
        {/* 标题 + 搜索 */}
        <div className='flex flex-col sm:flex-row sm:items-center gap-3 mb-4'>
          <h1 className='text-xl font-semibold text-gray-900 dark:text-gray-100 flex-shrink-0'>
            短剧专区
          </h1>
          <form
            onSubmit={handleSearch}
            className='relative flex-1 max-w-md'
          >
            <input
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder='在短剧里搜索…'
              className='w-full h-10 pl-4 pr-16 rounded-full bg-white/80 dark:bg-gray-800/80 border border-gray-200 dark:border-gray-700 text-sm text-gray-800 dark:text-gray-200 outline-none focus:ring-2 focus:ring-green-500/50'
            />
            {searchInput && (
              <button
                type='button'
                onClick={clearSearch}
                className='absolute right-10 top-1/2 -translate-y-1/2 p-1 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300'
                aria-label='清除搜索'
              >
                <X className='w-4 h-4' />
              </button>
            )}
            <button
              type='submit'
              className='absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-gray-500 hover:text-green-600 dark:text-gray-400 dark:hover:text-green-400'
              aria-label='搜索短剧'
            >
              <Search className='w-4 h-4' />
            </button>
          </form>
        </div>

        {/* 分类 chips */}
        {!searching && categories.length > 0 && (
          <div className='flex gap-2 overflow-x-auto scrollbar-hide pb-2 mb-4'>
            {categories.map((cat) => (
              <button
                key={cat.name}
                onClick={() => handleCategoryChange(cat.name)}
                className={`flex-shrink-0 px-3.5 py-1.5 rounded-full text-sm transition-colors ${
                  cat.name === activeCategory
                    ? 'bg-green-600 text-white'
                    : 'bg-white/70 dark:bg-gray-800/70 text-gray-700 dark:text-gray-300 hover:bg-green-50 dark:hover:bg-gray-700'
                }`}
              >
                {cat.name}
                <span className='ml-1 text-xs opacity-70'>
                  {cat.source_count}源
                </span>
              </button>
            ))}
          </div>
        )}

        {searching && (
          <div className='flex items-center gap-2 mb-4 text-sm text-gray-600 dark:text-gray-400'>
            <span>
              「{searchKeyword}」的搜索结果（{items.length}）
            </span>
            <button
              onClick={clearSearch}
              className='text-green-600 dark:text-green-400 hover:underline'
            >
              返回分类浏览
            </button>
          </div>
        )}

        {/* 列表 */}
        {loading ? (
          <div className='grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-4'>
            {Array.from({ length: 12 }).map((_, i) => (
              <div key={i} className='animate-pulse'>
                <div className='aspect-[2/3] rounded-xl bg-gray-200 dark:bg-gray-700' />
                <div className='mt-2 h-4 rounded bg-gray-200 dark:bg-gray-700 w-3/4' />
              </div>
            ))}
          </div>
        ) : items.length > 0 ? (
          <>
            <div className='grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-4'>
              {items.map((item) => (
                <ShortDramaCard
                  key={`${item.source}-${item.id}`}
                  item={item}
                />
              ))}
            </div>
            {hasMore && !searching && (
              <div className='flex justify-center mt-8'>
                <button
                  onClick={() => fetchList(activeCategory, page + 1, true)}
                  disabled={loadingMore}
                  className='px-6 py-2.5 rounded-full bg-white/80 dark:bg-gray-800/80 border border-gray-200 dark:border-gray-700 text-sm text-gray-700 dark:text-gray-300 hover:bg-green-50 dark:hover:bg-gray-700 disabled:opacity-50 transition-colors'
                >
                  {loadingMore ? '加载中…' : '加载更多'}
                </button>
              </div>
            )}
          </>
        ) : (
          <div className='flex items-center justify-center min-h-[40vh]'>
            <p className='text-gray-500 dark:text-gray-400'>
              {error || '暂无短剧数据'}
            </p>
          </div>
        )}

        {!loading && error && items.length > 0 && (
          <p className='mt-4 text-center text-sm text-red-500'>{error}</p>
        )}
      </div>
    </PageLayout>
  );
}

export default function ShortDramaPage() {
  return (
    <Suspense fallback={<div>Loading...</div>}>
      <ShortDramaPageClient />
    </Suspense>
  );
}
