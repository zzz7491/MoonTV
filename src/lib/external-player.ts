/**
 * 外部播放器跳转：把当前播放直链拼成各播放器的 URL Scheme。
 * 按方法重写（播放器清单参考 MoonTVPlus 的功能设计，未复制其代码）。
 *
 * 注意：scheme 能否拉起取决于用户设备是否装了对应播放器，网页无法
 * 可靠探测；拉不起时由菜单里的「复制播放链接」兜底。另外不少片源
 * 对播放请求做 Referer/UA 校验，外部播放器无法附带本站请求头，
 * 可能播不了——菜单里有统一提示（源端校验规则不可探测，不做按源
 * 的假置灰）。
 */

export type ExternalPlayerId =
  | 'vlc'
  | 'nplayer'
  | 'iina'
  | 'potplayer'
  | 'mxplayer';

export interface ExternalPlayerDef {
  id: ExternalPlayerId;
  name: string;
  platform: string;
  buildUrl: (rawUrl: string) => string;
}

export const EXTERNAL_PLAYERS: ExternalPlayerDef[] = [
  {
    id: 'vlc',
    name: 'VLC',
    platform: 'iOS / Android',
    buildUrl: (rawUrl) => `vlc://${rawUrl}`,
  },
  {
    id: 'nplayer',
    name: 'nPlayer',
    platform: 'iOS / Android',
    buildUrl: (rawUrl) => `nplayer-${rawUrl}`,
  },
  {
    id: 'iina',
    name: 'IINA',
    platform: 'macOS',
    buildUrl: (rawUrl) =>
      `iina://open?url=${encodeURIComponent(rawUrl)}`,
  },
  {
    id: 'potplayer',
    name: 'PotPlayer',
    platform: 'Windows',
    buildUrl: (rawUrl) => `potplayer://${rawUrl}`,
  },
  {
    id: 'mxplayer',
    name: 'MX Player',
    platform: 'Android',
    buildUrl: (rawUrl) => {
      try {
        const u = new URL(rawUrl);
        const scheme = u.protocol.replace(':', '');
        return `intent://${u.host}${u.pathname}${u.search}#Intent;scheme=${scheme};package=com.mxtech.videoplayer.ad;end`;
      } catch {
        return rawUrl;
      }
    },
  },
];

export function buildExternalPlayerUrl(
  id: ExternalPlayerId,
  rawUrl: string
): string {
  const def = EXTERNAL_PLAYERS.find((p) => p.id === id);
  return def ? def.buildUrl(rawUrl) : rawUrl;
}

/** 复制文本到剪贴板（带 execCommand 兜底），返回是否成功 */
export async function copyPlayUrl(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(textarea);
      return ok;
    } catch {
      return false;
    }
  }
}
