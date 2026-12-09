'use client';

import { useEffect, useState } from 'react';

export interface FeatureFlagsState {
  shortDrama: boolean;
  doubanComments: boolean;
  externalPlayer: boolean;
  /** 是否已从 /api/server-config 拿到真实开关（拿到前按默认全开渲染） */
  loaded: boolean;
}

const DEFAULT_FLAGS: FeatureFlagsState = {
  shortDrama: true,
  doubanComments: true,
  externalPlayer: true,
  loaded: false,
};

// 模块级缓存：多个组件共用同一次请求
let inflight: Promise<FeatureFlagsState> | null = null;

function fetchFeatureFlags(): Promise<FeatureFlagsState> {
  if (!inflight) {
    inflight = fetch('/api/server-config')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        const features = data?.Features || {};
        return {
          shortDrama: features.shortDrama !== false,
          doubanComments: features.doubanComments !== false,
          externalPlayer: features.externalPlayer !== false,
          loaded: true,
        } as FeatureFlagsState;
      })
      .catch(() => ({ ...DEFAULT_FLAGS, loaded: true }));
  }
  return inflight;
}

/** 读取站长功能开关（短剧/短评/外部播放器），失败时按全开处理不阻塞页面 */
export function useFeatureFlags(): FeatureFlagsState {
  const [flags, setFlags] = useState<FeatureFlagsState>(DEFAULT_FLAGS);

  useEffect(() => {
    let cancelled = false;
    fetchFeatureFlags().then((result) => {
      if (!cancelled) setFlags(result);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return flags;
}
