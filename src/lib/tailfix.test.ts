/**
 * @jest-environment node
 */
/* eslint-disable @typescript-eslint/no-explicit-any */

// 收尾三修单测：
// 1) 磁力适配解短路（companion.ts 契约 v1.1 映射/创建 + downloads.ts
//    存量 engine_pending 镜像补发全链，假存储 + 假伴随服务）；
// 2) 搜索扇出总截止（downstream.ts deadlineMs：慢源部分结果先回）。

import {
  type CompanionTaskRaw,
  companionCreateTask,
  mapCompanionTask,
} from './companion';
import {
  createDownloadTask,
  listDownloadTasks,
} from './downloads';
import { searchFromApi } from './downstream';

// ---- 假 D1 镜像存储（downloads.ts 只经 getStorage 取存储） ----
const mockRows = new Map<string, any>();
jest.mock('./db', () => ({
  getStorage: () => ({
    upsertDownloadTask: async (r: any) => {
      mockRows.set(r.id, { ...r });
    },
    listDownloadTasks: async (username: string) =>
      Array.from(mockRows.values()).filter((r) => r.username === username),
    getDownloadTask: async (username: string, id: string) => {
      const row = mockRows.get(id);
      return row && row.username === username ? row : null;
    },
    deleteDownloadTask: async (username: string, id: string) => {
      const row = mockRows.get(id);
      if (row && row.username === username) mockRows.delete(id);
    },
  }),
}));

// ---- downstream 只需要 config 的 API_CONFIG 与 SearchDownstreamMaxPage ----
jest.mock('@/lib/config', () => ({
  API_CONFIG: {
    search: {
      path: '?ac=videolist&wd=',
      pagePath: '?ac=videolist&wd={query}&pg={page}',
      headers: {},
    },
    detail: { path: '?ac=videolist&ids=', headers: {} },
  },
  getConfig: async () => ({
    SiteConfig: { SearchDownstreamMaxPage: 5 },
  }),
}));

const MAGNET =
  'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&dn=Test';

function jsonResponse(status: number, body: any) {
  return {
    status,
    ok: status >= 200 && status < 300,
    json: async () => body,
  } as Response;
}

describe('companion 磁力适配（契约 v1.1）', () => {
  const rawMagnet: CompanionTaskRaw = {
    id: 'ct-magnet-1',
    url: MAGNET,
    title: 'Test',
    kind: 'magnet',
    status: 'running',
    progressBytes: 524288,
    totalBytes: 1048576,
    progressPercent: 50,
    downloadSpeed: 131072,
    numPeers: 7,
    outPath: null,
    error: null,
    createdAt: 1000,
    updatedAt: 2000,
  };

  beforeAll(() => {
    process.env.COMPANION_BASE_URL = 'http://companion.test:8931';
    process.env.COMPANION_TOKEN = 'test-token';
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('mapCompanionTask：磁力新字段全量映射', () => {
    const task = mapCompanionTask(rawMagnet, 'alice');
    expect(task.kind).toBe('magnet');
    expect(task.totalBytes).toBe(1048576);
    expect(task.progressPercent).toBe(50);
    expect(task.downloadSpeed).toBe(131072);
    expect(task.numPeers).toBe(7);
  });

  it('mapCompanionTask：v1 老任务对象缺新字段时按 0/null 兜底', () => {
    const legacy = { ...rawMagnet } as any;
    delete legacy.totalBytes;
    delete legacy.progressPercent;
    delete legacy.downloadSpeed;
    delete legacy.numPeers;
    const task = mapCompanionTask(legacy, 'alice');
    expect(task.totalBytes).toBe(0);
    expect(task.progressPercent).toBeNull();
    expect(task.downloadSpeed).toBe(0);
    expect(task.numPeers).toBe(0);
  });

  it('mapCompanionTask：progressPercent=null（元数据未到）原样保留，不伪造 0', () => {
    const task = mapCompanionTask(
      { ...rawMagnet, progressPercent: null, totalBytes: 0 },
      'alice'
    );
    expect(task.progressPercent).toBeNull();
  });

  it('companionCreateTask：magnet 不再短路，带 kind=magnet 正常 POST', async () => {
    const fetchMock = jest.fn(async () =>
      jsonResponse(201, { ok: true, data: rawMagnet })
    );
    global.fetch = fetchMock as any;

    const raw = await companionCreateTask({ url: MAGNET, title: 'Test' });
    expect(raw.id).toBe('ct-magnet-1');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0] as any[];
    expect(JSON.parse(init.body)).toEqual({
      url: MAGNET,
      title: 'Test',
      kind: 'magnet',
    });
  });
});

describe('downloads 存量 engine_pending 磁力补发', () => {
  const companionTask: CompanionTaskRaw = {
    id: 'ct-backfilled-1',
    url: MAGNET,
    title: '存量磁力',
    kind: 'magnet',
    status: 'running',
    progressBytes: 1024,
    totalBytes: 0,
    progressPercent: null,
    downloadSpeed: 0,
    numPeers: 3,
    outPath: null,
    error: null,
    createdAt: 5000,
    updatedAt: 6000,
  };

  let postCount: number;
  let companionTasks: CompanionTaskRaw[];

  beforeAll(() => {
    process.env.COMPANION_BASE_URL = 'http://companion.test:8931';
    process.env.COMPANION_TOKEN = 'test-token';
  });

  beforeEach(() => {
    mockRows.clear();
    postCount = 0;
    companionTasks = [];
    mockRows.set('magnet-legacy-1', {
      id: 'magnet-legacy-1',
      username: 'alice',
      kind: 'magnet',
      url: MAGNET,
      title: '存量磁力',
      status: 'engine_pending',
      progressBytes: 0,
      outPath: null,
      error: null,
      createdAt: 1000,
      updatedAt: 1000,
    });
    global.fetch = jest.fn(async (url: any, init: any) => {
      const u = String(url);
      if (u.endsWith('/v1/downloads') && (!init || !init.method)) {
        return jsonResponse(200, { ok: true, data: { tasks: companionTasks } });
      }
      if (u.endsWith('/v1/downloads') && init?.method === 'POST') {
        postCount++;
        companionTasks = [companionTask];
        return jsonResponse(201, { ok: true, data: companionTask });
      }
      throw new Error(`未预期的请求: ${init?.method || 'GET'} ${u}`);
    }) as any;
  });

  it('列表触发补发：POST 建任务、回填新 id、删旧镜像行、进度字段带回', async () => {
    const result = await listDownloadTasks('alice');
    expect(postCount).toBe(1);
    expect(result.companionOnline).toBe(true);
    const task = result.tasks.find((t) => t.id === 'ct-backfilled-1');
    expect(task).toBeDefined();
    expect(task?.status).toBe('running');
    expect(task?.progressPercent).toBeNull();
    expect(task?.numPeers).toBe(3);
    // 镜像已回填：旧行删除、新行以伴随 id 落盘且状态翻新
    expect(mockRows.has('magnet-legacy-1')).toBe(false);
    expect(mockRows.get('ct-backfilled-1')?.status).toBe('running');

    // 再列一次：已非 engine_pending，不重复 POST
    const again = await listDownloadTasks('alice');
    expect(postCount).toBe(1);
    expect(again.tasks).toHaveLength(1);
  });

  it('伴随侧已有同 url 任务时直接认领，不重复 POST', async () => {
    companionTasks = [companionTask];
    const result = await listDownloadTasks('alice');
    expect(postCount).toBe(0);
    const task = result.tasks.find((t) => t.id === 'ct-backfilled-1');
    expect(task?.status).toBe('running');
    expect(mockRows.has('magnet-legacy-1')).toBe(false);
  });

  it('创建磁力任务（伴随已配置）直接下发，不再落 engine_pending', async () => {
    const created = await createDownloadTask('alice', {
      url: MAGNET,
      title: '新磁力',
    });
    expect(postCount).toBe(1);
    expect(created.id).toBe('ct-backfilled-1');
    expect(created.status).toBe('running');
    expect(mockRows.get('ct-backfilled-1')).toBeDefined();
  });
});

describe('searchFromApi 扇出总截止', () => {
  const site: any = {
    key: 'slow',
    name: '慢源',
    api: 'https://slow.example.com/api.php/provide/vod/',
  };

  const item = {
    vod_id: 42,
    vod_name: '测试片',
    vod_pic: '',
    vod_play_url: '',
    vod_year: '2024',
  };

  /** 尊重 AbortSignal 的挂起 fetch：信号中止时以 AbortError 拒绝 */
  function hangingFetch() {
    return jest.fn(
      (_url: any, init: any) =>
        new Promise((_resolve, reject) => {
          const signal: AbortSignal | undefined = init?.signal;
          if (signal) {
            signal.addEventListener('abort', () => {
              const err = new Error('aborted');
              err.name = 'AbortError';
              reject(err);
            });
          }
        })
    );
  }

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('单源整体挂起：deadlineMs 到点返回空，总耗时约等于截止而非 8s', async () => {
    global.fetch = hangingFetch() as any;
    const start = Date.now();
    const results = await searchFromApi(site, '测试', { deadlineMs: 150 });
    const elapsed = Date.now() - start;
    expect(results).toEqual([]);
    expect(elapsed).toBeLessThan(2000);
  });

  it('首页快回、追加页挂起：截止后带首页部分结果先回', async () => {
    global.fetch = jest.fn(async (url: any, init: any) => {
      if (String(url).includes('pg=')) {
        // 追加页挂起，只认 abort
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const err = new Error('aborted');
            err.name = 'AbortError';
            reject(err);
          });
        });
      }
      return jsonResponse(200, { list: [item], pagecount: 3 });
    }) as any;
    const start = Date.now();
    const results = await searchFromApi(site, '测试', { deadlineMs: 250 });
    const elapsed = Date.now() - start;
    expect(results).toHaveLength(1);
    expect(results[0].title).toBe('测试片');
    expect(elapsed).toBeLessThan(2000);
  });

  it('不传 deadlineMs 时行为不变：正常源完整返回', async () => {
    global.fetch = jest.fn(async () =>
      jsonResponse(200, { list: [item], pagecount: 1 })
    ) as any;
    const results = await searchFromApi(site, '测试');
    expect(results).toHaveLength(1);
    expect(results[0].id).toBe('42');
  });
});
