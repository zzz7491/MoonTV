'use client';

import { Download, ExternalLink, Magnet, Search } from 'lucide-react';
import { Suspense, useState } from 'react';

import { useFeatureFlags } from '@/hooks/useFeatureFlags';
import type { AcgResult, AcgSite } from '@/lib/acg';

import PageLayout from '@/components/PageLayout';

const SITE_TABS: { key: AcgSite | 'all'; name: string }[] = [
  { key: 'all', name: '全部' },
  { key: 'mikan', name: '蜜柑计划' },
  { key: 'dmhy', name: '动漫花园' },
  { key: 'nyaa', name: 'Nyaa' },
  { key: 'acgrip', name: 'Acg.rip' },
];

const SITE_NAME: Record<AcgSite, string> = {
  mikan: '蜜柑',
  dmhy: '花园',
  nyaa: 'Nyaa',
  acgrip: 'Acg.rip',
};

interface Outcome {
  site: AcgSite;
  results: AcgResult[];
  error?: string;
}

function AcgPageClient() {
  const features = useFeatureFlags();
  const [keyword, setKeyword] = useState('');
  const [activeSite, setActiveSite] = useState<AcgSite | 'all'>('all');
  const [outcomes, setOutcomes] = useState<Outcome[]>([]);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [sendingId, setSendingId] = useState<string>('');
  const [sentMsg, setSentMsg] = useState<Record<string, string>>({});

  const doSearch = async () => {
    const q = keyword.trim();
    if (!q) return;
    setLoading(true);
    setSearched(true);
    try {
      const res = await fetch(
        `/api/acg?q=${encodeURIComponent(q)}&site=${activeSite}`
      );
      const data = await res.json();
      setOutcomes(data.outcomes || []);
    } catch {
      setOutcomes([]);
    } finally {
      setLoading(false);
    }
  };

  const sendDownload = async (result: AcgResult) => {
    const url = result.magnet || result.torrentUrl;
    if (!url) return;
    const key = `${result.site}-${result.title}`;
    setSendingId(key);
    try {
      const res = await fetch('/api/downloads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url, title: result.title }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
      setSentMsg((prev) => ({
        ...prev,
        [key]:
          data.status === 'engine_pending'
            ? '已登记到下载中心（磁力待引擎）'
            : '已送到下载中心',
      }));
    } catch (e) {
      setSentMsg((prev) => ({
        ...prev,
        [key]: `发送失败：${(e as Error).message}`,
      }));
    } finally {
      setSendingId('');
    }
  };

  if (features.loaded && !features.acgSearch) {
    return (
      <PageLayout activePath='/acg'>
        <div className='flex items-center justify-center min-h-[50vh] px-6'>
          <p className='text-gray-500 dark:text-gray-400'>ACG 搜索已被站长关闭</p>
        </div>
      </PageLayout>
    );
  }

  const allResults = outcomes.flatMap((o) => o.results);

  return (
    <PageLayout activePath='/acg'>
      <div className='max-w-5xl mx-auto px-4 py-6'>
        <h1 className='text-xl font-bold flex items-center gap-2 mb-2'>
          <Magnet className='h-5 w-5' /> ACG 种子搜索
        </h1>
        <p className='text-sm text-gray-500 mb-4'>
          聚合蜜柑计划 / 动漫花园 / Nyaa / Acg.rip 的公开 RSS；选一条可直接送进下载中心（磁力任务待伴随服务引擎就绪后执行）。
        </p>

        <div className='flex gap-2 mb-4'>
          <div className='relative flex-1'>
            <Search className='absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400' />
            <input
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && doSearch()}
              placeholder='输入番剧名，如 葬送的芙莉莲'
              className='w-full rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 pl-9 pr-3 py-2 text-sm outline-none focus:border-green-500'
            />
          </div>
          <button
            onClick={doSearch}
            disabled={loading || !keyword.trim()}
            className='rounded-lg bg-green-600 px-4 py-2 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-50'
          >
            {loading ? '搜索中…' : '搜索'}
          </button>
        </div>

        <div className='flex gap-2 mb-6 flex-wrap'>
          {SITE_TABS.map((tab) => (
            <button
              key={tab.key}
              onClick={() => setActiveSite(tab.key)}
              className={`px-3 py-1.5 rounded-full text-sm transition-colors ${
                activeSite === tab.key
                  ? 'bg-green-600 text-white'
                  : 'bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300 hover:bg-green-100 dark:hover:bg-green-900/30'
              }`}
            >
              {tab.name}
            </button>
          ))}
        </div>

        {searched && !loading && (
          <p className='text-sm text-gray-500 mb-3'>
            共 {allResults.length} 条结果
            {outcomes
              .filter((o) => o.error)
              .map((o) => (
                <span key={o.site} className='text-amber-600'>
                  {' '}
                  · {SITE_NAME[o.site]} 暂时不可用（{o.error}）
                </span>
              ))}
          </p>
        )}

        <ul className='space-y-2'>
          {allResults.map((result, idx) => {
            const key = `${result.site}-${result.title}`;
            return (
              <li
                key={`${key}-${idx}`}
                className='rounded-xl border border-gray-100 dark:border-gray-800 px-4 py-3'
              >
                <div className='flex items-start justify-between gap-3'>
                  <div className='min-w-0'>
                    <p className='font-medium break-all'>{result.title}</p>
                    <p className='mt-1 text-xs text-gray-500 flex flex-wrap gap-x-3'>
                      <span>{SITE_NAME[result.site]}</span>
                      {result.size && <span>{result.size}</span>}
                      {typeof result.seeders === 'number' && (
                        <span>做种 {result.seeders}</span>
                      )}
                      {result.publishedAt && (
                        <span>
                          {new Date(result.publishedAt).toLocaleDateString(
                            'zh-CN'
                          )}
                        </span>
                      )}
                    </p>
                  </div>
                  <div className='flex shrink-0 gap-2'>
                    <a
                      href={result.detailUrl}
                      target='_blank'
                      rel='noreferrer'
                      className='flex items-center gap-1 rounded-lg bg-gray-100 dark:bg-gray-800 px-3 py-1.5 text-sm hover:bg-gray-200 dark:hover:bg-gray-700'
                    >
                      <ExternalLink className='h-4 w-4' /> 详情
                    </a>
                    {(result.magnet || result.torrentUrl) && (
                      <button
                        onClick={() => sendDownload(result)}
                        disabled={sendingId === key}
                        className='flex items-center gap-1 rounded-lg bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-50'
                      >
                        <Download className='h-4 w-4' />
                        {sendingId === key ? '发送中' : '下载'}
                      </button>
                    )}
                  </div>
                </div>
                {sentMsg[key] && (
                  <p className='mt-1 text-xs text-green-600'>{sentMsg[key]}</p>
                )}
              </li>
            );
          })}
        </ul>

        {searched && !loading && allResults.length === 0 && (
          <p className='text-gray-500 text-sm'>
            没有搜到结果，换个关键词（试试日文原名或英文名）再试。
          </p>
        )}
      </div>
    </PageLayout>
  );
}

export default function AcgPage() {
  return (
    <Suspense fallback={null}>
      <AcgPageClient />
    </Suspense>
  );
}
