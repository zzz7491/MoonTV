import { md5, signWbiParams } from './bilibili';
import { parseIsoDuration } from './youtube';

describe('md5', () => {
  it('已知向量', () => {
    expect(md5('')).toBe('d41d8cd98f00b204e9800998ecf8427e');
    expect(md5('abc')).toBe('900150983cd24fb0d6963f7d28e17f72');
    expect(md5('The quick brown fox jumps over the lazy dog')).toBe(
      '9e107d9d372bb6826bd81d3542a419d6'
    );
    expect(md5('中文测试')).toBe('089b4943ea034acfa445d050c7913e55');
  });
});

describe('signWbiParams', () => {
  it('参数排序、加 wts 与 w_rid', () => {
    const q = signWbiParams({ b: '2', a: 'x y' }, 'mixin', 1700000000);
    expect(q.startsWith('a=x%20y&b=2&wts=1700000000&w_rid=')).toBe(true);
    const rid = q.split('&w_rid=')[1];
    expect(rid).toBe(md5('a=x%20y&b=2&wts=1700000000' + 'mixin'));
  });

  it('过滤签名敏感字符', () => {
    const q = signWbiParams({ kw: "a!b'c" }, 'k', 1);
    expect(q).toContain('kw=abc');
  });
});

describe('parseIsoDuration', () => {
  it('解析 PT 时长', () => {
    expect(parseIsoDuration('PT1H2M3S')).toBe(3723);
    expect(parseIsoDuration('PT45S')).toBe(45);
    expect(parseIsoDuration('PT10M')).toBe(600);
    expect(parseIsoDuration('')).toBe(0);
    expect(parseIsoDuration(undefined)).toBe(0);
  });
});
