/**
 * @jest-environment node
 *
 * 直播流绕开中转令牌的安全自审用例：
 * - 伪造：无密钥/错密钥签出的令牌验不过；篡改过期时间即验签失败
 * - 重放：过期令牌验不过（短时有效 + 页面临期续领兜底）
 * - 越权：作用域写死在签名消息里，为别的用途签的令牌在此验不过；
 *   且 middleware/route 双侧只对 /api/live/proxy 认令牌（见 REPORT）
 */
import { webcrypto } from 'crypto';

import {
  STREAM_TOKEN_TTL_SECONDS,
  issueStreamToken,
  verifyStreamToken,
} from './stream-token';

// jest 的 node 环境未暴露 WebCrypto 全局，测试内补上（生产 edge/浏览器
// 运行时 globalThis.crypto 原生存在，lib 本体不做此处理）
if (!globalThis.crypto) {
  (globalThis as unknown as { crypto: unknown }).crypto = webcrypto;
}

const SECRET = 'test-secret-for-stream-token';
const BASE = 'https://moontv-exm.pages.dev';

async function signWith(secret: string, message: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(message));
  return Buffer.from(sig)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

describe('stream-token', () => {
  const savedEnv = { ...process.env };
  beforeEach(() => {
    process.env.STREAM_DIRECT_BASE = BASE;
    process.env.STREAM_TOKEN_SECRET = SECRET;
  });
  afterEach(() => {
    process.env = { ...savedEnv };
  });

  it('签发→验签通过，且有效期为约定 TTL', async () => {
    const now = 1_700_000_000_000;
    const issued = await issueStreamToken(now);
    expect(issued).not.toBeNull();
    expect(issued!.expiresAt).toBe(now + STREAM_TOKEN_TTL_SECONDS * 1000);
    await expect(verifyStreamToken(issued!.token, now)).resolves.toBe(true);
    // 有效期最后一秒仍有效
    await expect(
      verifyStreamToken(issued!.token, issued!.expiresAt - 1000)
    ).resolves.toBe(true);
  });

  it('重放防护：过期令牌验不过', async () => {
    const now = 1_700_000_000_000;
    const issued = await issueStreamToken(now);
    await expect(
      verifyStreamToken(issued!.token, issued!.expiresAt + 1000)
    ).resolves.toBe(false);
  });

  it('伪造防护：篡改签名/过期时间/错密钥都验不过', async () => {
    const now = 1_700_000_000_000;
    const issued = await issueStreamToken(now);
    const [v, exp, sig] = issued!.token.split('.');

    // 篡改签名一位
    const badSig = `${v}.${exp}.${sig.slice(0, -1)}${sig.endsWith('A') ? 'B' : 'A'}`;
    await expect(verifyStreamToken(badSig, now)).resolves.toBe(false);

    // 篡改过期时间（延后一年）——签名对不上
    const badExp = `${v}.${Number(exp) + 31_536_000}.${sig}`;
    await expect(verifyStreamToken(badExp, now)).resolves.toBe(false);

    // 用错密钥自签一张格式完全一样的令牌
    const forgedSig = await signWith('attacker-secret', `${v}.${exp}.live-proxy`);
    await expect(
      verifyStreamToken(`${v}.${exp}.${forgedSig}`, now)
    ).resolves.toBe(false);

    // 垃圾格式
    await expect(verifyStreamToken('not-a-token', now)).resolves.toBe(false);
    await expect(verifyStreamToken('', now)).resolves.toBe(false);
    await expect(verifyStreamToken(null, now)).resolves.toBe(false);
  });

  it('越权防护：为其他作用域签的令牌在本作用域验不过', async () => {
    const now = 1_700_000_000_000;
    const exp = Math.floor(now / 1000) + 3600;
    // 同一密钥、同一格式，仅作用域不同（模拟令牌被挪作他用/他处签发）
    const otherScopeSig = await signWith(SECRET, `v1.${exp}.admin-api`);
    await expect(
      verifyStreamToken(`v1.${exp}.${otherScopeSig}`, now)
    ).resolves.toBe(false);
  });

  it('未配置齐全时 fail-closed：不签发、验签恒拒绝', async () => {
    const now = 1_700_000_000_000;
    const issued = await issueStreamToken(now);

    delete process.env.STREAM_TOKEN_SECRET;
    await expect(issueStreamToken(now)).resolves.toBeNull();
    await expect(verifyStreamToken(issued!.token, now)).resolves.toBe(false);

    process.env.STREAM_TOKEN_SECRET = SECRET;
    delete process.env.STREAM_DIRECT_BASE;
    await expect(issueStreamToken(now)).resolves.toBeNull();
  });
});
