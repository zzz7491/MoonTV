/**
 * @jest-environment node
 */
/* eslint-disable @typescript-eslint/no-explicit-any */

// 基建组纯逻辑单测（卡 12）：Base58 / SSRF 守卫 / 订阅解码与校验。
// 落库与真网络实测见 scripts/verify-infra.ts（node:sqlite 假 D1 +
// ts-node 直跑，jest 27 沙箱无法加载 node:sqlite）。

import { base58DecodeToString, base58EncodeString } from './base58';
import { assertPublicUrl } from './ssrf';
import { decodeSubscriptionText, validateSubscriptionConfig } from './subscription';

describe('base58', () => {
  it('经典向量 hello world', () => {
    expect(base58EncodeString('hello world')).toBe('StV1DL6CwTryKyV');
    expect(base58DecodeToString('StV1DL6CwTryKyV')).toBe('hello world');
  });

  it('中文 JSON 往返', () => {
    const text = JSON.stringify({ name: '电影天堂', n: 42 });
    expect(base58DecodeToString(base58EncodeString(text))).toBe(text);
  });

  it('非法字符抛错', () => {
    expect(() => base58DecodeToString('0OIl')).toThrow();
  });
});

describe('ssrf guard', () => {
  it('拒绝内网与本地域名', () => {
    for (const bad of [
      'http://127.0.0.1:8080/x',
      'http://192.168.9.110/config',
      'http://10.0.0.5/',
      'http://172.16.0.9/',
      'http://169.254.169.254/latest/meta-data',
      'http://localhost:3000/',
      'http://foo.local/',
      'ftp://example.com/x',
      'https://user:pass@example.com/',
    ]) {
      expect(() => assertPublicUrl(bad)).toThrow();
    }
  });

  it('放行公网地址', () => {
    expect(assertPublicUrl('https://example.com/sub').hostname).toBe(
      'example.com'
    );
    expect(assertPublicUrl('http://8.8.8.8/x').hostname).toBe('8.8.8.8');
  });
});

describe('subscription validate', () => {
  const good = {
    cache_time: 3600,
    api_site: {
      suba: { api: 'https://a.example.com/api.php/provide/vod', name: '源A' },
      subb: { api: 'https://b.example.com/api.php/provide/vod', name: '源B' },
    },
    live_sources: [
      { key: 'l1', name: '直播一', url: 'https://live.example.com/iptv.m3u' },
    ],
    custom_category: [{ name: '喜剧', type: 'movie', query: '喜剧' }],
  };

  it('合法载荷归一化', () => {
    const parsed = validateSubscriptionConfig(good);
    expect(parsed.apiSites).toHaveLength(2);
    expect(parsed.liveSources).toHaveLength(1);
    expect(parsed.categories).toHaveLength(1);
    expect(parsed.cacheTime).toBe(3600);
  });

  it('纯 JSON 文本直通', () => {
    const raw = decodeSubscriptionText(JSON.stringify(good));
    expect(validateSubscriptionConfig(raw).apiSites).toHaveLength(2);
  });

  it('Base58 载荷解码', () => {
    const encoded = base58EncodeString(JSON.stringify(good));
    const raw = decodeSubscriptionText(encoded);
    const parsed = validateSubscriptionConfig(raw);
    expect(parsed.apiSites.map((s) => s.key)).toEqual(['suba', 'subb']);
  });

  it('空 api_site 整单拒绝（防误清）', () => {
    expect(() => validateSubscriptionConfig({ api_site: {} })).toThrow();
  });

  it('坏 key / 坏 URL 整单拒绝', () => {
    expect(() =>
      validateSubscriptionConfig({
        api_site: { 'bad key!': { api: 'https://a.com', name: 'x' } },
      })
    ).toThrow();
    expect(() =>
      validateSubscriptionConfig({
        api_site: { ok: { api: 'file:///etc/passwd', name: 'x' } },
      })
    ).toThrow();
  });
});
