'use client';

import { useEffect, useState } from 'react';

export interface FeatureFlagsState {
  shortDrama: boolean;
  doubanComments: boolean;
  externalPlayer: boolean;
  downloads: boolean;
  acgSearch: boolean;
  /** Anime4K 超分默认关（与服务端同口径，拿到真实开关前也不渲染） */
  anime4k: boolean;
  webtv: boolean;
  /** 第 2 批 */
  tvBox: boolean;
  externalSubtitle: boolean;
  bangumiFollow: boolean;
  aiRecommend: boolean;
  youTube: boolean;
  bilibili: boolean;
  /** 是否已从 /api/server-config 拿到真实开关（拿到前按默认全开渲染） */
  loaded: boolean;
}

const DEFAULT_FLAGS: FeatureFlagsState = {
  shortDrama: true,
  doubanComments: true,
  externalPlayer: true,
  downloads: true,
  acgSearch: true,
  anime4k: false,
  webtv: true,
  tvBox: true,
  externalSubtitle: true,
  bangumiFollow: true,
  aiRecommend: true,
  youTube: true,
  bilibili: true,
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
          downloads: features.downloads !== false,
          acgSearch: features.acgSearch !== false,
          anime4k: features.anime4k === true,
          webtv: features.webtv !== false,
          tvBox: features.tvBox !== false,
          externalSubtitle: features.externalSubtitle !== false,
          bangumiFollow: features.bangumiFollow !== false,
          aiRecommend: features.aiRecommend !== false,
          youTube: features.youTube !== false,
          bilibili: features.bilibili !== false,
          loaded: true,
        } as FeatureFlagsState;
      })
      .catch(() => ({ ...DEFAULT_FLAGS, loaded: true }));
  }
  return inflight;
}

/** 读取站长功能开关，失败时按全开处理不阻塞页面 */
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
