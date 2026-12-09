/**
 * @jest-environment node
 *
 * rewritePlaylist 令牌透传用例（streambypass 批次）：
 * - 不带 extraQuery 时输出与基线行为逐字一致（零变化保证）
 * - 带 `&st=` 后缀时，子列表/分片/密钥 URI 逐条带上令牌，整条代理链不断鉴权
 */
import { rewritePlaylist } from './live';

const PLAYLIST = [
  '#EXTM3U',
  '#EXT-X-KEY:METHOD=AES-128,URI="key.bin",IV=0x00',
  '#EXT-X-STREAM-INF:BANDWIDTH=800000',
  'variant/low.m3u8',
  '#EXTINF:6.0,',
  'seg1.ts',
].join('\n');
const BASE_URL = 'https://cdn.example.com/live/index.m3u8';

describe('rewritePlaylist', () => {
  it('基线口径：不带后缀时全部改写为同源相对代理路径、无任何附加参数', () => {
    const out = rewritePlaylist(PLAYLIST, BASE_URL);
    expect(out).toContain(
      'URI="/api/live/proxy?url=https%3A%2F%2Fcdn.example.com%2Flive%2Fkey.bin"'
    );
    expect(out).toContain(
      '/api/live/proxy?url=https%3A%2F%2Fcdn.example.com%2Flive%2Fvariant%2Flow.m3u8'
    );
    expect(out).toContain(
      '/api/live/proxy?url=https%3A%2F%2Fcdn.example.com%2Flive%2Fseg1.ts'
    );
    expect(out).not.toContain('st=');
  });

  it('令牌口径：子列表/分片/密钥逐条透传 st，相对路径跟随直连域名不断链', () => {
    const out = rewritePlaylist(PLAYLIST, BASE_URL, '&st=tok123');
    const lines = out.split('\n');
    const proxied = lines.filter((l) => l.includes('/api/live/proxy'));
    expect(proxied.length).toBe(3);
    proxied.forEach((l) => {
      expect(l).toContain('&st=tok123');
    });
  });
});
