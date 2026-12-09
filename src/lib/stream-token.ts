/**
 * 直播流「绕开中转」令牌（streambypass 批次）。
 *
 * 背景：站点入口将改走东京中转（tv.zoximu.com:9443，流量金贵），但直播
 * 经 /api/live/proxy 的流媒体字节（播放列表/分片/密钥/FLV）若同走中转
 * 会吃光中转流量。开启本机制后，已登录页面从服务端领一张短时签名令牌，
 * 播放地址改拼直连域名（Pages 默认域，不过中转），proxy 路由凭令牌放行，
 * 鉴权不断链。
 *
 * 配置（只走环境变量，理由见 REPORT）：
 * - STREAM_DIRECT_BASE：直连基址，如 https://moontv-exm.pages.dev。
 *   为空 = 本机制关闭，全部行为与未改造前逐项一致。
 * - STREAM_TOKEN_SECRET：HMAC 密钥，只进环境变量 / CF Secrets，
 *   绝不下发前端、绝不进 server-config（该接口未登录可达）。
 *
 * 令牌格式：v1.<exp 秒级时间戳>.<base64url(HMAC-SHA256(secret, "v1.<exp>.live-proxy"))>
 * 作用域写死在签名消息里（live-proxy），且 middleware 与 proxy 路由
 * 双侧都只对 /api/live/proxy 这一个路径认令牌，拿它访问任何其他接口
 * 都按未登录处理（401 / 跳登录）。
 */

/** 令牌有效期：2 小时（覆盖一场直播观看；页面在临期时自动续领） */
export const STREAM_TOKEN_TTL_SECONDS = 7200;

/** 令牌作用域（写进签名消息，跨作用域复用即验签失败） */
const TOKEN_SCOPE = 'live-proxy';
const TOKEN_VERSION = 'v1';

/** 直连基址（未配置返回 null = 机制关闭） */
export function getStreamDirectBase(): string | null {
  const raw = (process.env.STREAM_DIRECT_BASE || '').trim().replace(/\/+$/, '');
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return raw;
  } catch {
    return null;
  }
}

function getStreamTokenSecret(): string | null {
  const secret = (process.env.STREAM_TOKEN_SECRET || '').trim();
  return secret ? secret : null;
}

/** 基址与密钥都配齐才算启用；缺一即关闭（fail-closed，宁走老路不裸奔） */
export function isStreamBypassEnabled(): boolean {
  return getStreamDirectBase() !== null && getStreamTokenSecret() !== null;
}

function base64UrlEncode(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = '';
  bytes.forEach((b) => {
    bin += String.fromCharCode(b);
  });
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function hmacSha256(secret: string, message: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(message));
  return base64UrlEncode(sig);
}

/** 常量时间字符串比较（防时序侧信道猜签名） */
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export interface IssuedStreamToken {
  token: string;
  /** 过期时间（毫秒级时间戳，与前端 Date.now() 同口径） */
  expiresAt: number;
}

/**
 * 签发令牌。未启用（基址/密钥缺一）返回 null，调用方据此走同源老路。
 * 只能在服务端调用（密钥不出服务端）。
 */
export async function issueStreamToken(
  nowMs: number = Date.now()
): Promise<IssuedStreamToken | null> {
  const secret = getStreamTokenSecret();
  if (!secret || !getStreamDirectBase()) return null;
  const exp = Math.floor(nowMs / 1000) + STREAM_TOKEN_TTL_SECONDS;
  const message = `${TOKEN_VERSION}.${exp}.${TOKEN_SCOPE}`;
  const sig = await hmacSha256(secret, message);
  return {
    token: `${TOKEN_VERSION}.${exp}.${sig}`,
    expiresAt: exp * 1000,
  };
}

/**
 * 校验令牌：格式、过期、签名（作用域在签名消息内）全过才放行。
 * 未配置密钥时一律拒绝（fail-closed）。
 */
export async function verifyStreamToken(
  token: string | null | undefined,
  nowMs: number = Date.now()
): Promise<boolean> {
  const secret = getStreamTokenSecret();
  if (!secret || !token) return false;
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== TOKEN_VERSION) return false;
  const exp = Number(parts[1]);
  if (!Number.isFinite(exp) || exp <= Math.floor(nowMs / 1000)) return false;
  const expected = await hmacSha256(
    secret,
    `${TOKEN_VERSION}.${exp}.${TOKEN_SCOPE}`
  );
  return timingSafeEqual(expected, parts[2]);
}
