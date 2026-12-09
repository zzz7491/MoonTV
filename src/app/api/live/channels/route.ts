import { NextResponse } from 'next/server';

import { getLiveChannels } from '@/lib/live';

export const runtime = 'edge';

// 直播频道清单：来自订阅源的运行时拉取（服务端内存缓存 1 小时，
// 多源容错 + 全部失败时返回旧缓存）。登录门禁由 middleware 统一处理。
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const force = searchParams.get('refresh') === '1';

  try {
    const result = await getLiveChannels(force);
    return NextResponse.json(result, {
      headers: {
        // 登录后接口，浏览器侧短缓存即可；清单新鲜度由服务端缓存控制
        'Cache-Control': 'private, max-age=300',
      },
    });
  } catch (error) {
    return NextResponse.json(
      { error: '获取直播频道失败', details: (error as Error).message },
      { status: 502 }
    );
  }
}
