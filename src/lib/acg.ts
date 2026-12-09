/* eslint-disable no-console */

/**
 * ACG 种子搜索（第 3 批 卡 17）：蜜柑 / 动漫花园 / Nyaa / Acg.rip 的
 * 公开 RSS 聚合。只接 RSS/API 型公开接口——红线：绝不引入任何
 * JAR/Spider 远程可执行代码机制（PLAN 卡 17 定版）。
 *
 * 搜索层做法借鉴 Enhanced 的 /api/acg/* 站点划分与字段口径
 * （CC BY-NC-SA，见 NOTICE），解析器为本站自研（正则式轻量 RSS
 * 解析，edge 运行时无 DOMParser/XML 依赖）。
 *
 * 下载动作不在本层：结果里的 magnet/torrent 交给卡 11 的统一
 * 下载管线（/api/downloads）。
 */

export type AcgSite = 'mikan' | 'dmhy' | 'nyaa' | 'acgrip';

export const ACG_SITES: { key: AcgSite; name: string }[] = [
  { key: 'mikan', name: '蜜柑计划' },
  { key: 'dmhy', name: '动漫花园' },
  { key: 'nyaa', name: 'Nyaa' },
  { key: 'acgrip', name: 'Acg.rip' },
];

export interface AcgResult {
  site: AcgSite;
  title: string;
  detailUrl: string;
  torrentUrl?: string;
  magnet?: string;
  /** 人读大小，如 "1.2 GB"（源站给了才有） */
  size?: string;
  seeders?: number;
  leechers?: number;
  /** 发布时间（epoch ms，源站给了才有） */
  publishedAt?: number;
}

function siteRssUrl(site: AcgSite, query: string): string {
  const q = encodeURIComponent(query);
  switch (site) {
    case 'mikan':
      return `https://mikanani.me/RSS/Search?searchstr=${q}`;
    case 'dmhy':
      return `https://share.dmhy.org/topics/rss/rss.xml?keyword=${q}`;
    case 'nyaa':
      return `https://nyaa.si/?page=rss&q=${q}&c=0_0&f=0`;
    case 'acgrip':
      // 2026-12-09 实测：acg.rip 的 RSS 在 /.xml?term=（/page-rss.xml 已 404）
      return `https://acg.rip/.xml?term=${q}`;
  }
}

function decodeEntities(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .trim();
}

function tagText(block: string, tag: string): string | undefined {
  const m = block.match(
    new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i')
  );
  return m ? decodeEntities(m[1]) : undefined;
}

function extractMagnet(text: string | undefined): string | undefined {
  if (!text) return undefined;
  const m = text.match(/magnet:\?xt=urn:btih:[a-zA-Z0-9]+[^"<\s]*/);
  return m ? decodeEntities(m[0]) : undefined;
}

function extractSize(text: string | undefined): string | undefined {
  if (!text) return undefined;
  const m = text.match(/\d+(?:\.\d+)?\s*(?:GB|MB|KB|GiB|MiB)/i);
  return m ? m[0].replace(/\s+/g, ' ') : undefined;
}

/** 解析一份 RSS 文本为统一结果（纯函数，可测） */
export function parseAcgRss(site: AcgSite, xml: string): AcgResult[] {
  const items = xml.match(/<item[\s>][\s\S]*?<\/item>/gi) || [];
  const results: AcgResult[] = [];
  for (const block of items) {
    const title = tagText(block, 'title');
    if (!title) continue;
    const link = tagText(block, 'link');
    const guid = tagText(block, 'guid');
    const description = tagText(block, 'description');
    const enclosure = block.match(/<enclosure[^>]*url="([^"]+)"/i)?.[1];
    const pubDate = tagText(block, 'pubDate');

    let magnet = extractMagnet(description) || extractMagnet(block);
    let torrentUrl = enclosure ? decodeEntities(enclosure) : undefined;
    let detailUrl = link || guid || '';

    if (site === 'nyaa') {
      // Nyaa：link 是 .torrent 下载，guid 是详情页；带 nyaa: 命名空间字段
      const infoHash = tagText(block, 'nyaa:infoHash');
      const seeders = tagText(block, 'nyaa:seeders');
      const leechers = tagText(block, 'nyaa:leechers');
      const size = tagText(block, 'nyaa:size');
      if (infoHash && !magnet) {
        magnet = `magnet:?xt=urn:btih:${infoHash}&dn=${encodeURIComponent(title)}`;
      }
      if (link) torrentUrl = link;
      if (guid) detailUrl = guid;
      results.push({
        site,
        title,
        detailUrl,
        torrentUrl,
        magnet,
        size,
        seeders: seeders ? parseInt(seeders, 10) : undefined,
        leechers: leechers ? parseInt(leechers, 10) : undefined,
        publishedAt: pubDate ? Date.parse(pubDate) || undefined : undefined,
      });
      continue;
    }

    if (site === 'mikan') {
      // 蜜柑：enclosure 是 .torrent，link 是条目页
      results.push({
        site,
        title,
        detailUrl,
        torrentUrl,
        magnet,
        size: extractSize(description),
        publishedAt: pubDate ? Date.parse(pubDate) || undefined : undefined,
      });
      continue;
    }

    // dmhy / acgrip：description 里通常带磁力与大小
    results.push({
      site,
      title,
      detailUrl,
      torrentUrl,
      magnet,
      size: extractSize(description),
      publishedAt: pubDate ? Date.parse(pubDate) || undefined : undefined,
    });
  }
  return results;
}

export interface AcgSearchOutcome {
  site: AcgSite;
  results: AcgResult[];
  error?: string;
}

/** 拉单个站的 RSS 并解析；失败不抛错、回空结果带 error（聚合层降级口径） */
export async function searchAcgSite(
  site: AcgSite,
  query: string
): Promise<AcgSearchOutcome> {
  try {
    const res = await fetch(siteRssUrl(site, query), {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 MoonTV',
        Accept: 'application/rss+xml, application/xml, text/xml',
      },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) {
      return { site, results: [], error: `HTTP ${res.status}` };
    }
    const xml = await res.text();
    return { site, results: parseAcgRss(site, xml).slice(0, 50) };
  } catch (e) {
    return { site, results: [], error: (e as Error).message };
  }
}

/** 多站聚合：并行拉取，单站失败不影响其余站 */
export async function searchAcg(
  sites: AcgSite[],
  query: string
): Promise<AcgSearchOutcome[]> {
  return Promise.all(sites.map((s) => searchAcgSite(s, query)));
}
