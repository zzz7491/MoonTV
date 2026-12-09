/* eslint-disable no-console */

// SSRF 防护：凡「站长填 URL、服务端去拉」的功能（配置订阅等）都必须
// 先过 assertPublicUrl，再用 fetchPublicText 拉取（逐跳校验重定向、
// 响应体积上限、超时）。
//
// 已知边界：edge 运行时无法控制 DNS 解析，本守卫拦截的是字面量内网
// IP、localhost 类主机名与保留域名后缀；DNS rebinding（公网域名解析
// 到内网 IP）在本层无法完全防住，已在 REPORT 中如实记录。订阅功能
// 本身是站长（owner）权限，风险面按此定级。

const BLOCKED_HOST_SUFFIXES = ['.localhost', '.local', '.internal', '.lan', '.home'];

function parseIpv4(host: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return null;
  const parts = m.slice(1).map((x) => Number(x));
  if (parts.some((p) => p > 255)) return null;
  return parts;
}

function isPrivateIpv4([a, b]: number[]): boolean {
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10/8 私有
  if (a === 127) return true; // 环回
  if (a === 169 && b === 254) return true; // 链路本地（含云元数据 169.254.169.254）
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16/12 私有
  if (a === 192 && b === 168) return true; // 192.168/16 私有
  if (a === 192 && b === 0) return true; // 192.0.0/24、192.0.2/24 文档段
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64/10 CGNAT
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18/15 基准测试
  if (a >= 224) return true; // 组播 + 保留
  return false;
}

function isPrivateIpv6(host: string): boolean {
  const h = host.toLowerCase();
  if (h === '::1' || h === '::') return true;
  if (h.startsWith('fe8') || h.startsWith('fe9') || h.startsWith('fea') || h.startsWith('feb')) {
    return true; // fe80::/10 链路本地
  }
  if (h.startsWith('fc') || h.startsWith('fd')) return true; // fc00::/7 ULA
  if (h.startsWith('ff')) return true; // 组播
  if (h.startsWith('::ffff:')) {
    const v4 = parseIpv4(h.slice('::ffff:'.length));
    if (v4) return isPrivateIpv4(v4);
  }
  return false;
}

/**
 * 校验 URL 必须是可公网访问的 http/https 地址。
 * 合法返回 URL 对象；不合法抛 Error（消息可直接回给站长看）。
 */
export function assertPublicUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new Error('URL 格式不正确');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('只允许 http/https 地址');
  }
  if (url.username || url.password) {
    throw new Error('URL 不允许内嵌账号密码');
  }
  const host = url.hostname.toLowerCase();
  if (!host) throw new Error('URL 缺少主机名');
  if (host === 'localhost' || BLOCKED_HOST_SUFFIXES.some((s) => host.endsWith(s))) {
    throw new Error('不允许使用本地域名');
  }
  const v4 = parseIpv4(host);
  if (v4 && isPrivateIpv4(v4)) {
    throw new Error('不允许指向内网/保留 IP 地址');
  }
  if (host.includes(':') && isPrivateIpv6(host)) {
    throw new Error('不允许指向内网/保留 IPv6 地址');
  }
  return url;
}

export interface FetchPublicOptions {
  /** 响应体积上限（字节），超过立即中止 */
  maxBytes: number;
  timeoutMs?: number;
  maxRedirects?: number;
  headers?: Record<string, string>;
}

/** 带 SSRF 守卫的文本拉取：手动跟随重定向并逐跳复检，响应超限即中止 */
export async function fetchPublicText(
  rawUrl: string,
  options: FetchPublicOptions
): Promise<{ text: string; finalUrl: string }> {
  const maxRedirects = options.maxRedirects ?? 3;
  const timeoutMs = options.timeoutMs ?? 10000;
  let current = assertPublicUrl(rawUrl).toString();

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetch(current, {
        signal: controller.signal,
        redirect: 'manual',
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
          Accept: '*/*',
          ...(options.headers || {}),
        },
      });

      if (resp.status >= 300 && resp.status < 400) {
        const location = resp.headers.get('location');
        if (!location) throw new Error(`HTTP ${resp.status}（无重定向地址）`);
        if (hop === maxRedirects) throw new Error('重定向次数过多');
        current = assertPublicUrl(new URL(location, current).toString()).toString();
        continue;
      }
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
      }

      const declared = Number(resp.headers.get('content-length') || '0');
      if (declared > options.maxBytes) {
        throw new Error(`响应体积超过上限（${options.maxBytes} 字节）`);
      }
      if (!resp.body) {
        const text = await resp.text();
        if (text.length > options.maxBytes) throw new Error('响应体积超过上限');
        return { text, finalUrl: current };
      }
      const reader = resp.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          total += value.byteLength;
          if (total > options.maxBytes) {
            await reader.cancel().catch(() => undefined);
            throw new Error(`响应体积超过上限（${options.maxBytes} 字节）`);
          }
          chunks.push(value);
        }
      }
      const merged = new Uint8Array(total);
      let offset = 0;
      for (const c of chunks) {
        merged.set(c, offset);
        offset += c.byteLength;
      }
      return {
        text: new TextDecoder('utf-8').decode(merged),
        finalUrl: current,
      };
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error('重定向次数过多');
}
