import { buildTvBoxConfig, generateTvBoxToken, tokenEquals } from './tvbox';

describe('buildTvBoxConfig', () => {
  it('把 CMS 源与直播源转成 TVBox 结构', () => {
    const cfg = buildTvBoxConfig(
      [
        { key: 'dyttzy', name: '电影天堂资源', api: 'http://a.com/api.php/provide/vod' },
        { key: 'ffzy', name: '非凡影视', api: 'http://b.com/api.php/provide/vod' },
      ],
      [
        { key: 'l1', name: '综合直播源', url: 'https://x.com/iptv.m3u', epg: 'https://x.com/e.xml' },
        { key: 'l2', name: '国际中文源', url: 'https://y.com/cn.m3u' },
      ]
    );
    expect(cfg.sites).toHaveLength(2);
    expect(cfg.sites[0]).toMatchObject({
      key: 'moontv_dyttzy',
      type: 1,
      api: 'http://a.com/api.php/provide/vod',
      searchable: 1,
    });
    expect(cfg.lives).toHaveLength(2);
    expect(cfg.lives[0].epg).toBe('https://x.com/e.xml');
    expect(cfg.lives[1].epg).toBeUndefined();
    // 红线：绝不输出 spider/JAR
    expect(JSON.stringify(cfg)).not.toContain('spider');
    expect(cfg.parses).toEqual([]);
  });

  it('空源清单也产出合法空配置', () => {
    const cfg = buildTvBoxConfig([], []);
    expect(cfg.sites).toEqual([]);
    expect(cfg.lives).toEqual([]);
  });
});

describe('tvbox token', () => {
  it('生成 64 位 hex 且两次不同', () => {
    const a = generateTvBoxToken();
    const b = generateTvBoxToken();
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).not.toBe(b);
  });

  it('常量时间比较语义正确', () => {
    expect(tokenEquals('abc', 'abc')).toBe(true);
    expect(tokenEquals('abc', 'abd')).toBe(false);
    expect(tokenEquals('abc', 'abcd')).toBe(false);
    expect(tokenEquals('', '')).toBe(false);
  });
});
