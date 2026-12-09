/* eslint-disable no-console */

import { NextRequest, NextResponse } from 'next/server';

import { aiRerank, buildRecommendations } from '@/lib/ai-recommend';
import { getAuthInfoFromCookie } from '@/lib/auth';
import { NO_STORE_HEADERS } from '@/lib/cache-headers';
import { getFeatureFlags } from '@/lib/config';

export const runtime = 'edge';

// 为你推荐（卡 7，用户级，cookie 鉴权）：规则推荐保底 + AI 重排
// 增强。个人数据，禁止任何共享缓存。无历史（新用户）→ 空清单，
// 前端不渲染本区；AI 未配 Key/失败 → aiUsed=false 走规则序，
// 页面无感知。
export async function GET(request: NextRequest) {
  const authInfo = getAuthInfoFromCookie(request);
  if (!authInfo?.username) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const flags = await getFeatureFlags();
  if (!flags.aiRecommend) {
    return NextResponse.json(
      { items: [], aiUsed: false, disabled: true },
      { headers: NO_STORE_HEADERS }
    );
  }

  const limit = 12;
  try {
    const { items, seeds } = await buildRecommendations(
      authInfo.username,
      limit
    );
    if (items.length === 0) {
      return NextResponse.json(
        { items: [], aiUsed: false, seeds },
        { headers: NO_STORE_HEADERS }
      );
    }
    const reranked = await aiRerank(seeds, items, limit);
    return NextResponse.json(
      {
        items: (reranked ?? items).slice(0, limit),
        aiUsed: reranked !== null,
        seeds,
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch (e) {
    console.error('AI 推荐生成失败:', e);
    return NextResponse.json(
      { items: [], aiUsed: false },
      { headers: NO_STORE_HEADERS }
    );
  }
}
