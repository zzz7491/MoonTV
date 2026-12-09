/* eslint-disable no-console */

import { NextRequest, NextResponse } from 'next/server';

import { getConfig, getFeatureFlags } from '@/lib/config';

export const runtime = 'edge';

export async function GET(request: NextRequest) {
  console.log('server-config called: ', request.url);

  const config = await getConfig();
  const features = await getFeatureFlags();
  const result = {
    SiteName: config.SiteConfig.SiteName,
    StorageType: process.env.NEXT_PUBLIC_STORAGE_TYPE || 'localstorage',
    // 功能开关下发：前端据此决定是否渲染短剧入口/短评区/外部播放器菜单
    // 以及第 2 批的 TVBox/外挂字幕/追番/AI 推荐/视频平台入口
    Features: {
      shortDrama: features.shortDrama,
      doubanComments: features.doubanComments,
      externalPlayer: features.externalPlayer,
      downloads: features.downloads,
      acgSearch: features.acgSearch,
      anime4k: features.anime4k,
      webtv: features.webtv,
      tvBox: features.tvBox,
      externalSubtitle: features.externalSubtitle,
      bangumiFollow: features.bangumiFollow,
      aiRecommend: features.aiRecommend,
      youTube: features.youTube,
      bilibili: features.bilibili,
    },
  };
  return NextResponse.json(result);
}
