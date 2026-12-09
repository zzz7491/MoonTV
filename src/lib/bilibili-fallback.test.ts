/**
 * @jest-environment node
 */
/* eslint-disable @typescript-eslint/no-explicit-any */

// Bilibili 出口回落（契约 v1.2）：直连被风控（-412 等）或抛错时，
// 经 Mac 伴随服务代请求回落；伴随未配置时保持原抛错行为。
// 全部用 fetch 分发 mock，不打真实网络。

import { getBilibiliPopular, searchBilibili } from './bilibili';
import { companionBilibiliSearch } from './companion';

const COMPANION_BASE = 'http://companion.test:8931';

const NAV_DATA = {
  code: -101,
  message: '账号未登录',
  data: {
    wbi_img: {
      img_url:
        'https://i0.hdslb.com/bfs/wbi/7cd084941338484aae1ad9425b84077c.png',
      sub_url:
        'https://i0.hdslb.com/bfs/wbi/4932caff0ff746eab6f01bf08b70ac45.png',
    },
  },
};
const SPI_DATA = { code: 0, data: { b_3: 'B3VALUE', b_4: 'B4VALUE' } };
const POPULAR_DATA = {
  code: 0,
  data: {
    list: [
      {
        bvid: 'BV1xx411c7mD',
        title: '测试<em>热门</em>',
        pic: '//i0.hdslb.com/x.jpg',
        owner: { name: 'UP主甲' },
        stat: { view: 123 },
        duration: 95,
        pubdate: 1700000000,
      },
    ],
  },
};
const SEARCH_DATA = {
  code: 0,
  data: {
    result: [
      {
        bvid: 'BV1yy411c7mE',
        title: '搜索结果一',
        pic: 'https://i0.hdslb.com/y.jpg',
        author: '作者乙',
        play: 456,
        duration: '10:20',
        pubdate: 1700000000,
      },
    ],
  },
};
const RISK_DATA = { code: -412, message: 'request was banned' };

function biliResp(body: any, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
    json: async () => body,
  } as Response;
}

function setCompanionEnv() {
  process.env.COMPANION_BASE_URL = COMPANION_BASE;
  process.env.COMPANION_TOKEN = 'test-token';
}
function clearCompanionEnv() {
  delete process.env.COMPANION_BASE_URL;
  delete process.env.COMPANION_TOKEN;
}

afterEach(() => {
  jest.restoreAllMocks();
  clearCompanionEnv();
});

describe('getBilibiliPopular 出口回落', () => {
  it('直连命中 -412 → 经伴随代请求拿到真数据', async () => {
    setCompanionEnv();
    const calls: string[] = [];
    global.fetch = jest.fn(async (url: any) => {
      const u = String(url);
      calls.push(u);
      if (u.startsWith('https://api.bilibili.com/x/web-interface/popular')) {
        return biliResp(RISK_DATA);
      }
      if (u.startsWith(`${COMPANION_BASE}/v1/bilibili/popular`)) {
        return biliResp({ ok: true, data: POPULAR_DATA });
      }
      throw new Error(`unexpected url ${u}`);
    }) as any;

    const items = await getBilibiliPopular(2, 10);
    expect(items).toHaveLength(1);
    expect(items[0].id).toBe('BV1xx411c7mD');
    expect(items[0].title).toBe('测试热门');
    expect(items[0].author).toBe('UP主甲');
    const companionCall = calls.find((u) =>
      u.startsWith(`${COMPANION_BASE}/v1/bilibili/popular`)
    );
    expect(companionCall).toContain('pn=2');
    expect(companionCall).toContain('ps=10');
  });

  it('直连成功 → 不调伴随', async () => {
    setCompanionEnv();
    const calls: string[] = [];
    global.fetch = jest.fn(async (url: any) => {
      const u = String(url);
      calls.push(u);
      if (u.startsWith('https://api.bilibili.com/x/web-interface/popular')) {
        return biliResp(POPULAR_DATA);
      }
      throw new Error(`unexpected url ${u}`);
    }) as any;

    const items = await getBilibiliPopular(1, 20);
    expect(items).toHaveLength(1);
    expect(calls.some((u) => u.startsWith(COMPANION_BASE))).toBe(false);
  });

  it('直连抛错且伴随未配置 → 原样抛错（保持既有降级）', async () => {
    clearCompanionEnv();
    global.fetch = jest.fn(async () => {
      throw new Error('network down');
    }) as any;
    await expect(getBilibiliPopular(1, 20)).rejects.toThrow('network down');
  });
});

describe('searchBilibili 出口回落', () => {
  it('直连搜索命中 -412 → 伴随代请求（已签名 query 透传）拿到数据', async () => {
    setCompanionEnv();
    const calls: string[] = [];
    global.fetch = jest.fn(async (url: any) => {
      const u = String(url);
      calls.push(u);
      if (u.startsWith('https://api.bilibili.com/x/web-interface/nav')) {
        return biliResp(NAV_DATA);
      }
      if (u.startsWith('https://api.bilibili.com/x/frontend/finger/spi')) {
        return biliResp(SPI_DATA);
      }
      if (u.startsWith('https://api.bilibili.com/x/web-interface/wbi/search/type')) {
        return biliResp(RISK_DATA);
      }
      if (u.startsWith(`${COMPANION_BASE}/v1/bilibili/search`)) {
        return biliResp({ ok: true, data: SEARCH_DATA });
      }
      throw new Error(`unexpected url ${u}`);
    }) as any;

    const items = await searchBilibili('测试', 1);
    expect(items).toHaveLength(1);
    expect(items[0].id).toBe('BV1yy411c7mE');
    expect(items[0].duration).toBe(620);
    const companionSearch = calls.find((u) =>
      u.startsWith(`${COMPANION_BASE}/v1/bilibili/search`)
    );
    expect(companionSearch).toBeTruthy();
    expect(companionSearch).toContain('search_type=video');
    expect(companionSearch).toContain('w_rid=');
  });
});

describe('companionBilibiliSearch 契约路径', () => {
  it('按契约 v1.2 路径调 /v1/bilibili/search 并带 Bearer 令牌', async () => {
    setCompanionEnv();
    const fetchMock = jest.fn(async () =>
      biliResp({ ok: true, data: { code: 0 } })
    );
    global.fetch = fetchMock as any;

    await companionBilibiliSearch('search_type=video&keyword=x&w_rid=abc');
    const [url, init] = fetchMock.mock.calls[0] as any[];
    expect(url).toBe(
      `${COMPANION_BASE}/v1/bilibili/search?search_type=video&keyword=x&w_rid=abc`
    );
    expect(init.headers.Authorization).toBe('Bearer test-token');
  });
});
