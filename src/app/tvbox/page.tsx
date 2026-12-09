'use client';

import { Check, Copy, RefreshCw, Trash2, Tv } from 'lucide-react';
import { useCallback, useEffect, useState, Suspense} from 'react';

import { useFeatureFlags } from '@/hooks/useFeatureFlags';

import PageLayout from '@/components/PageLayout';

// TVBox 订阅页（卡 18）：展示当前用户的订阅地址（带个人令牌），
// 可复制 / 重新生成（即吊销旧令牌）/ 吊销。电视端 TVBox/FongMi
// 粘贴该地址即可拉到本站的点播源与直播频道清单。
function TvBoxPageClient() {
  const features = useFeatureFlags();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [subscribePath, setSubscribePath] = useState<string | null>(null);
  const [hasToken, setHasToken] = useState(false);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [message, setMessage] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/user/tvbox-token');
      const data = await res.json();
      setEnabled(!!data.enabled);
      setHasToken(!!data.token);
      setSubscribePath(data.subscribePath || null);
    } catch {
      setEnabled(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const fullUrl =
    subscribePath && typeof window !== 'undefined'
      ? `${window.location.origin}${subscribePath}`
      : subscribePath || '';

  const handleGenerate = async () => {
    setBusy(true);
    setMessage('');
    try {
      const res = await fetch('/api/user/tvbox-token', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || '生成失败');
      setHasToken(true);
      setSubscribePath(data.subscribePath);
      setMessage('新令牌已生成，旧订阅地址立即失效。');
    } catch (e) {
      setMessage(e instanceof Error ? e.message : '生成失败');
    } finally {
      setBusy(false);
    }
  };

  const handleRevoke = async () => {
    setBusy(true);
    setMessage('');
    try {
      await fetch('/api/user/tvbox-token', { method: 'DELETE' });
      setHasToken(false);
      setSubscribePath(null);
      setMessage('令牌已吊销，旧订阅地址立即失效。');
    } catch {
      setMessage('吊销失败，请重试');
    } finally {
      setBusy(false);
    }
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setMessage('复制失败，请长按地址手动复制');
    }
  };

  return (
    <PageLayout>
      <div className='px-4 sm:px-10 py-6 sm:py-10 max-w-3xl mx-auto'>
        <h1 className='flex items-center gap-2 text-2xl font-bold text-gray-900 dark:text-gray-100 mb-2'>
          <Tv className='h-6 w-6 text-green-600' />
          TVBox 订阅
        </h1>
        <p className='text-sm text-gray-500 dark:text-gray-400 mb-6'>
          在电视/盒子的 TVBox 或 FongMi 里粘贴下面的订阅地址，即可使用本站的点播源与直播频道。地址带你的个人令牌，请勿外传；怀疑泄露时重新生成即可让旧地址失效。
        </p>

        {features.loaded && !features.tvBox ? (
          <p className='text-gray-500'>该功能已被站长关闭。</p>
        ) : enabled === null ? (
          <p className='text-gray-500'>加载中…</p>
        ) : enabled === false ? (
          <p className='text-gray-500'>
            当前存储模式不支持 TVBox 订阅（需要 D1 存储）。
          </p>
        ) : (
          <div className='space-y-4'>
            {hasToken ? (
              <>
                <div className='flex items-stretch gap-2'>
                  <code className='min-w-0 flex-1 break-all rounded-lg bg-gray-100 dark:bg-gray-800 px-3 py-2 text-xs leading-relaxed'>
                    {fullUrl}
                  </code>
                  <button
                    type='button'
                    onClick={handleCopy}
                    className='inline-flex shrink-0 items-center gap-1 rounded-lg bg-green-600 px-3 text-sm text-white hover:bg-green-700'
                  >
                    {copied ? (
                      <Check className='h-4 w-4' />
                    ) : (
                      <Copy className='h-4 w-4' />
                    )}
                    {copied ? '已复制' : '复制'}
                  </button>
                </div>
                <div className='flex gap-2'>
                  <button
                    type='button'
                    disabled={busy}
                    onClick={handleGenerate}
                    className='inline-flex items-center gap-1.5 rounded-lg border border-gray-400/60 px-3 py-2 text-sm hover:bg-gray-500/10 disabled:opacity-50'
                  >
                    <RefreshCw className='h-4 w-4' />
                    重新生成（吊销旧地址）
                  </button>
                  <button
                    type='button'
                    disabled={busy}
                    onClick={handleRevoke}
                    className='inline-flex items-center gap-1.5 rounded-lg border border-red-400/60 px-3 py-2 text-sm text-red-600 hover:bg-red-500/10 disabled:opacity-50'
                  >
                    <Trash2 className='h-4 w-4' />
                    吊销令牌
                  </button>
                </div>
              </>
            ) : (
              <button
                type='button'
                disabled={busy}
                onClick={handleGenerate}
                className='rounded-lg bg-green-600 px-4 py-2 text-sm text-white hover:bg-green-700 disabled:opacity-50'
              >
                生成我的订阅地址
              </button>
            )}
            {message && (
              <p className='text-sm text-gray-500 dark:text-gray-400'>
                {message}
              </p>
            )}
          </div>
        )}
      </div>
    </PageLayout>
  );
}

export default function TvBoxPage() {
  return (
    <Suspense fallback={<div>Loading...</div>}>
      <TvBoxPageClient />
    </Suspense>
  );
}
