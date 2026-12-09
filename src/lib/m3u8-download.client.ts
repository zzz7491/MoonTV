/* eslint-disable no-console */

/**
 * M3U8 浏览器档下载器（第 3 批 卡 5 浏览器档）。
 *
 * 方法借鉴 Enhanced 下载文档的档位划分（并发分片、失败重试、当页
 * 下载；CC BY-NC-SA 见 NOTICE），实现为本站自研：解析播放列表 →
 * 并发拉分片 → AES-128 解密（WebCrypto）→ mux.js 转封装 MP4 →
 * Blob 触发浏览器下载。转封装失败时回退原始 TS 拼接，不假装成功。
 *
 * 边界（诚实口径，与 PLAN 卡 5 一致）：只承诺当页、中小文件；
 * iPad Safari 切后台可能中断；源站无 CORS 时分片拉取会失败并报错，
 * 这类片请用「存到 Mac」档（伴随服务 ffmpeg 执行）。
 */

export interface M3u8Variant {
  url: string;
  bandwidth: number;
}

export interface M3u8Key {
  method: string;
  uri?: string;
  ivHex?: string;
}

export interface ParsedPlaylist {
  isMaster: boolean;
  variants: M3u8Variant[];
  segments: string[];
  key?: M3u8Key;
  mediaSequence: number;
}

function resolveUrl(ref: string, base: string): string {
  try {
    return new URL(ref, base).toString();
  } catch {
    return ref;
  }
}

/** 解析 m3u8 文本（纯函数，可测） */
export function parseM3u8(text: string, baseUrl: string): ParsedPlaylist {
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  const variants: M3u8Variant[] = [];
  const segments: string[] = [];
  let key: M3u8Key | undefined;
  let mediaSequence = 0;
  let pendingBandwidth = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith('#EXT-X-STREAM-INF')) {
      const bw = line.match(/BANDWIDTH=(\d+)/);
      pendingBandwidth = bw ? parseInt(bw[1], 10) : 0;
      const next = lines[i + 1];
      if (next && !next.startsWith('#')) {
        variants.push({ url: resolveUrl(next, baseUrl), bandwidth: pendingBandwidth });
        i++;
      }
    } else if (line.startsWith('#EXT-X-MEDIA-SEQUENCE')) {
      mediaSequence = parseInt(line.split(':')[1] || '0', 10) || 0;
    } else if (line.startsWith('#EXT-X-KEY')) {
      const method = line.match(/METHOD=([^,]+)/)?.[1] || 'NONE';
      const uri = line.match(/URI="([^"]+)"/)?.[1];
      const iv = line.match(/IV=0x([0-9a-fA-F]+)/)?.[1];
      key = {
        method,
        uri: uri ? resolveUrl(uri, baseUrl) : undefined,
        ivHex: iv,
      };
    } else if (!line.startsWith('#')) {
      segments.push(resolveUrl(line, baseUrl));
    }
  }

  return {
    isMaster: variants.length > 0,
    variants,
    segments,
    key,
    mediaSequence,
  };
}

export interface DownloadProgress {
  doneSegments: number;
  totalSegments: number;
  doneBytes: number;
}

export interface BrowserDownloadResult {
  filename: string;
  bytes: number;
  /** 实际落盘格式：mp4（转封装成功）或 ts（回退） */
  format: 'mp4' | 'ts';
}

async function fetchText(url: string): Promise<string> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`播放列表拉取失败 HTTP ${res.status}`);
  return res.text();
}

async function fetchSegment(
  url: string,
  retries = 2
): Promise<ArrayBuffer> {
  let lastError: Error | null = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.arrayBuffer();
    } catch (e) {
      lastError = e as Error;
    }
  }
  throw new Error(`分片下载失败（${url.slice(0, 80)}…）：${lastError?.message}`);
}

function ivFromHexOrSequence(ivHex: string | undefined, seq: number): Uint8Array {
  if (ivHex) {
    const bytes = new Uint8Array(16);
    const hex = ivHex.padStart(32, '0').slice(-32);
    for (let i = 0; i < 16; i++) {
      bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    }
    return bytes;
  }
  const bytes = new Uint8Array(16);
  let n = seq;
  for (let i = 15; i >= 0 && n > 0; i--) {
    bytes[i] = n & 0xff;
    n = Math.floor(n / 256);
  }
  return bytes;
}

async function decryptSegment(
  cryptoKey: CryptoKey,
  data: ArrayBuffer,
  iv: Uint8Array
): Promise<ArrayBuffer> {
  return crypto.subtle.decrypt(
    { name: 'AES-CBC', iv: iv as BufferSource },
    cryptoKey,
    data
  );
}

/** 把拼接好的 TS 转封装为 MP4（mux.js）；失败返回 null 由调用方回退 */
async function transmuxToMp4(ts: Uint8Array): Promise<Uint8Array | null> {
  try {
    // 深路径只引 transmuxer 本体：mux.js 顶层入口会连带加载
    // probe/caption-parser，它们 import 的 'global/window' 在本站
    // 构建里无解（global 包未引入），transmuxer 链不依赖它们。
    const { Transmuxer } = await import('mux.js/cjs/mp4/transmuxer.js');
    const parts: Uint8Array[] = [];
    let initSegment: Uint8Array | null = null;
    const transmuxer = new Transmuxer({ remux: true });
    transmuxer.on('data', (segment) => {
      if (!initSegment && segment.initSegment) {
        initSegment = segment.initSegment;
      }
      if (segment.data) parts.push(segment.data);
    });
    transmuxer.push(ts);
    transmuxer.flush();
    if (!initSegment || parts.length === 0) return null;
    const total =
      (initSegment as Uint8Array).length +
      parts.reduce((sum, p) => sum + p.length, 0);
    const out = new Uint8Array(total);
    let offset = 0;
    out.set(initSegment as Uint8Array, offset);
    offset += (initSegment as Uint8Array).length;
    for (const p of parts) {
      out.set(p, offset);
      offset += p.length;
    }
    return out;
  } catch (e) {
    console.warn('MP4 转封装失败，回退 TS:', e);
    return null;
  }
}

/**
 * 浏览器档下载：拉列表（主列表自动选最高码率）→ 并发分片 → 解密 →
 * 转封装 → 触发下载。全程在当前页执行，关页即终止。
 */
export async function downloadM3u8InBrowser(
  playlistUrl: string,
  options: {
    title: string;
    onProgress?: (p: DownloadProgress) => void;
    concurrency?: number;
  }
): Promise<BrowserDownloadResult> {
  let parsed = parseM3u8(await fetchText(playlistUrl), playlistUrl);
  if (parsed.isMaster) {
    const best = [...parsed.variants].sort((a, b) => b.bandwidth - a.bandwidth)[0];
    if (!best) throw new Error('主播放列表里没有可用子列表');
    parsed = parseM3u8(await fetchText(best.url), best.url);
  }
  if (parsed.segments.length === 0) {
    throw new Error('播放列表里没有分片（可能是直播流，不支持下载）');
  }

  let cryptoKey: CryptoKey | null = null;
  if (parsed.key && parsed.key.method === 'AES-128' && parsed.key.uri) {
    const keyRes = await fetch(parsed.key.uri);
    if (!keyRes.ok) throw new Error('解密密钥拉取失败');
    const keyBytes = await keyRes.arrayBuffer();
    cryptoKey = await crypto.subtle.importKey(
      'raw',
      keyBytes,
      { name: 'AES-CBC' },
      false,
      ['decrypt']
    );
  } else if (parsed.key && parsed.key.method !== 'NONE') {
    throw new Error(`不支持的加密方式: ${parsed.key.method}`);
  }

  const total = parsed.segments.length;
  const chunks: ArrayBuffer[] = new Array(total);
  let doneSegments = 0;
  let doneBytes = 0;
  let cursor = 0;
  const concurrency = options.concurrency || 4;

  async function worker() {
    while (cursor < total) {
      const idx = cursor++;
      let buf = await fetchSegment(parsed.segments[idx]);
      if (cryptoKey && parsed.key) {
        const iv = ivFromHexOrSequence(
          parsed.key.ivHex,
          parsed.mediaSequence + idx
        );
        buf = await decryptSegment(cryptoKey, buf, iv);
      }
      chunks[idx] = buf;
      doneSegments++;
      doneBytes += buf.byteLength;
      options.onProgress?.({ doneSegments, totalSegments: total, doneBytes });
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(concurrency, total) }, () => worker())
  );

  const tsTotal = chunks.reduce((sum, c) => sum + c.byteLength, 0);
  const ts = new Uint8Array(tsTotal);
  let offset = 0;
  for (const c of chunks) {
    ts.set(new Uint8Array(c), offset);
    offset += c.byteLength;
  }

  const mp4 = await transmuxToMp4(ts);
  const payload = mp4 ?? ts;
  const format: 'mp4' | 'ts' = mp4 ? 'mp4' : 'ts';
  const safeTitle =
    options.title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 80) || 'video';
  const filename = `${safeTitle}.${format}`;
  const blob = new Blob([payload as BlobPart], {
    type: format === 'mp4' ? 'video/mp4' : 'video/mp2t',
  });
  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objectUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 30000);
  return { filename, bytes: payload.length, format };
}
