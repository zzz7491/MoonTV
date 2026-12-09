/* eslint-disable @typescript-eslint/no-explicit-any, no-console */

import { NextRequest, NextResponse } from 'next/server';

import { getAuthInfoFromCookie } from '@/lib/auth';
import { getConfig } from '@/lib/config';
import { getStorage } from '@/lib/db';

export const runtime = 'edge';

/**
 * 功能开关设置（短剧专区 / 豆瓣短评 / 外部播放器）。
 * 与其他 admin 路由一致：仅 DB 存储模式可用，需站长或管理员身份。
 * POST body 可带 EnableShortDrama / EnableDoubanComments /
 * EnableExternalPlayer 中的任意几项（boolean），未带的项保持原值。
 */
export async function POST(request: NextRequest) {
  const storageType = process.env.NEXT_PUBLIC_STORAGE_TYPE || 'localstorage';
  if (storageType === 'localstorage') {
    return NextResponse.json(
      { error: '不支持本地存储进行管理员配置' },
      { status: 400 }
    );
  }

  try {
    const body = (await request.json()) as Record<string, any>;

    const authInfo = getAuthInfoFromCookie(request);
    if (!authInfo || !authInfo.username) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const username = authInfo.username;

    const adminConfig = await getConfig();
    const storage = getStorage();
    if (!storage) {
      return NextResponse.json({ error: '存储不可用' }, { status: 500 });
    }

    if (username !== process.env.USERNAME) {
      const userEntry = adminConfig.UserConfig.Users.find(
        (u) => u.username === username
      );
      if (!userEntry || userEntry.role !== 'admin') {
        return NextResponse.json({ error: '权限不足' }, { status: 401 });
      }
    }

    const current = adminConfig.FeatureConfig || {
      EnableShortDrama: true,
      EnableDoubanComments: true,
      EnableExternalPlayer: true,
    };

    const keys = [
      'EnableShortDrama',
      'EnableDoubanComments',
      'EnableExternalPlayer',
      'EnableDownloads',
      'EnableAcgSearch',
      'EnableAnime4K',
      'EnableWebTV',
    ] as const;
    let touched = false;
    for (const key of keys) {
      if (typeof body[key] === 'boolean') {
        current[key] = body[key];
        touched = true;
      }
    }
    if (!touched) {
      return NextResponse.json(
        { error: '参数格式错误：至少提供一个 boolean 开关' },
        { status: 400 }
      );
    }

    adminConfig.FeatureConfig = current;
    await storage.setAdminConfig(adminConfig);

    return NextResponse.json({ ok: true, FeatureConfig: current });
  } catch (error) {
    console.error('设置功能开关失败:', error);
    return NextResponse.json(
      { error: '设置功能开关失败', details: (error as Error).message },
      { status: 500 }
    );
  }
}
