/* eslint-disable no-console */

// 外挂字幕转换（卡 4）：浏览器端把 SRT / ASS / SSA 转 WebVTT，
// 喂给 Artplayer 的 subtitle 通道。方法参考 MoonTVPlus 的
// subtitle-converter 思路（浏览器端转换 + Blob URL），代码按
// 本仓需求重写，未复制其实现。VTT 原样透传；PGS/SUP 等位图
// 字幕不在文本转换范围内，明确不支持。

export type SubtitleFormat = 'srt' | 'vtt' | 'ass' | 'ssa' | 'unknown';

/** 按文件名后缀判断字幕格式 */
export function detectSubtitleFormat(nameOrUrl: string): SubtitleFormat {
  const clean = nameOrUrl.split(/[?#]/)[0].toLowerCase();
  if (clean.endsWith('.srt')) return 'srt';
  if (clean.endsWith('.vtt')) return 'vtt';
  if (clean.endsWith('.ass')) return 'ass';
  if (clean.endsWith('.ssa')) return 'ssa';
  return 'unknown';
}

/** 按内容嗅探格式（无文件名时用，如粘贴 URL 拉回的文本） */
export function sniffSubtitleFormat(content: string): SubtitleFormat {
  const head = content.slice(0, 512).trimStart();
  if (head.startsWith('WEBVTT')) return 'vtt';
  if (head.includes('[Script Info]') || head.includes('[Events]')) return 'ass';
  if (/^\d+\s*\n\d{2}:\d{2}:\d{2},\d{3}\s*-->/.test(head)) return 'srt';
  return 'unknown';
}

const SRT_TIME = /(\d{2}):(\d{2}):(\d{2}),(\d{3})/g;

/** SRT → WebVTT：时间戳逗号改点、补 WEBVTT 头、去掉序号行 */
export function srtToVtt(content: string): string {
  const normalized = content.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const body = normalized
    .replace(SRT_TIME, '$1:$2:$3.$4')
    // 去掉纯序号行（时间轴行之前的一行纯数字）
    .replace(/^\d+\n(?=\d{2}:\d{2}:\d{2}\.\d{3})/gm, '');
  return `WEBVTT\n\n${body.trim()}\n`;
}

/** ASS 时间 h:mm:ss.cc → WebVTT hh:mm:ss.mmm */
export function assTimeToVtt(time: string): string | null {
  const m = time.trim().match(/^(\d+):(\d{2}):(\d{2})\.(\d{1,3})$/);
  if (!m) return null;
  const [, h, min, sec, frac] = m;
  const ms = (frac + '00').slice(0, 3);
  return `${h.padStart(2, '0')}:${min}:${sec}.${ms}`;
}

/** 去掉 ASS 覆盖标签与转义，得到纯文本（多行） */
export function stripAssText(text: string): string {
  return text
    .replace(/\{[^}]*\}/g, '') // {\pos(...)} 等覆盖块
    .replace(/\\N/g, '\n')
    .replace(/\\h/g, ' ')
    .trim();
}

/** ASS/SSA → WebVTT：只取 [Events] 的 Dialogue 行 */
export function assToVtt(content: string): string {
  const lines = content.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  let inEvents = false;
  let format: string[] | null = null;
  const cues: string[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (/^\[.*\]$/.test(line)) {
      inEvents = line.toLowerCase() === '[events]';
      continue;
    }
    if (!inEvents) continue;
    if (line.toLowerCase().startsWith('format:')) {
      format = line
        .slice('format:'.length)
        .split(',')
        .map((s) => s.trim().toLowerCase());
      continue;
    }
    if (!line.toLowerCase().startsWith('dialogue:') || !format) continue;

    const startIdx = format.indexOf('start');
    const endIdx = format.indexOf('end');
    const textIdx = format.indexOf('text');
    if (startIdx < 0 || endIdx < 0 || textIdx < 0) continue;

    // Text 是最后一个字段且本身可含逗号：只切前 textIdx 个逗号
    const rest = line.slice('dialogue:'.length).trim();
    const parts: string[] = [];
    let remaining = rest;
    for (let i = 0; i < textIdx; i++) {
      const comma = remaining.indexOf(',');
      if (comma < 0) break;
      parts.push(remaining.slice(0, comma));
      remaining = remaining.slice(comma + 1);
    }
    if (parts.length < textIdx) continue;
    parts.push(remaining);

    const start = assTimeToVtt(parts[startIdx]);
    const end = assTimeToVtt(parts[endIdx]);
    const text = stripAssText(parts[textIdx]);
    if (!start || !end || !text) continue;
    cues.push(`${start} --> ${end}\n${text}`);
  }

  return `WEBVTT\n\n${cues.join('\n\n')}${cues.length ? '\n' : ''}`;
}

/**
 * 统一入口：任意受支持格式 → WebVTT 文本。
 * 不支持的格式抛错，由调用方提示用户。
 */
export function convertSubtitleToVtt(
  content: string,
  formatHint?: SubtitleFormat
): string {
  const format =
    formatHint && formatHint !== 'unknown'
      ? formatHint
      : sniffSubtitleFormat(content);
  switch (format) {
    case 'vtt':
      return content.startsWith('WEBVTT') ? content : `WEBVTT\n\n${content}`;
    case 'srt':
      return srtToVtt(content);
    case 'ass':
    case 'ssa':
      return assToVtt(content);
    default:
      throw new Error('不支持的字幕格式（仅支持 srt / vtt / ass / ssa）');
  }
}

/** 把 VTT 文本生成 Blob URL 供播放器加载（仅浏览器端） */
export function vttToObjectUrl(vtt: string): string {
  const blob = new Blob([vtt], { type: 'text/vtt;charset=utf-8' });
  return URL.createObjectURL(blob);
}
