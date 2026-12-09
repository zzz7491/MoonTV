/**
* @jest-environment node
*/
/* eslint-disable @typescript-eslint/no-explicit-any */

// 第 3 批纯逻辑单测：M3U8 列表解析（卡 5 浏览器档）、ACG RSS 解析
// （卡 17）、伴随服务任务映射（卡 5/11 契约 v1 对齐）。

import { parseAcgRss} from './acg';
import { mapCompanionTask} from './companion';
import { parseM3u8} from './m3u8-download.client';

describe('parseM3u8', () => {
it('主列表：解析子列表与码率、相对地址按基址展开', () => {
const text = [
'#EXTM3U',
'#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360',
'low/index.m3u8',
'#EXT-X-STREAM-INF:BANDWIDTH=2400000,RESOLUTION=1280x720',
'https://cdn.example.com/hi/index.m3u8',
].join('\n');
const parsed = parseM3u8(text, 'https://src.example.com/play/master.m3u8');
expect(parsed.isMaster).toBe(true);
expect(parsed.variants).toHaveLength(2);
expect(parsed.variants[0].url).toBe(
'https://src.example.com/play/low/index.m3u8'
);
expect(parsed.variants[1].bandwidth).toBe(2400000);
});

it('媒体列表：分片、AES-128 密钥与媒体序列号', () => {
const text = [
'#EXTM3U',
'#EXT-X-MEDIA-SEQUENCE:42',
'#EXT-X-KEY:METHOD=AES-128,URI="key.bin",IV=0x0000000000000000000000000000002a',
'#EXTINF:10,',
'seg1.ts',
'#EXTINF:10,',
'https://cdn.example.com/seg2.ts',
'#EXT-X-ENDLIST',
].join('\n');
const parsed = parseM3u8(text, 'https://src.example.com/v/list.m3u8');
expect(parsed.isMaster).toBe(false);
expect(parsed.segments).toEqual([
'https://src.example.com/v/seg1.ts',
'https://cdn.example.com/seg2.ts',
]);
expect(parsed.mediaSequence).toBe(42);
expect(parsed.key?.method).toBe('AES-128');
expect(parsed.key?.uri).toBe('https://src.example.com/v/key.bin');
expect(parsed.key?.ivHex).toBe('0000000000000000000000000000002a');
});
});

describe('parseAcgRss', () => {
it('nyaa：infoHash 拼磁力、做种/大小字段', () => {
const xml = `<?xml version="1.0"?>
<rss><channel>
<item>
<title>[Group] Some Anime - 01 [1080p]</title>
<link>https://nyaa.si/download/123.torrent</link>
<guid isPermaLink="true">https://nyaa.si/view/123</guid>
<pubDate>Mon, 08 Dec 2025 10:00:00 +0000</pubDate>
<nyaa:seeders>17</nyaa:seeders>
<nyaa:leechers>2</nyaa:leechers>
<nyaa:size>1.4 GiB</nyaa:size>
<nyaa:infoHash>abcdef0123456789abcdef0123456789abcdef01</nyaa:infoHash>
</item>
</channel></rss>`;
const results = parseAcgRss('nyaa', xml);
expect(results).toHaveLength(1);
expect(results[0].magnet).toContain(
'magnet:?xt=urn:btih:abcdef0123456789abcdef0123456789abcdef01'
);
expect(results[0].seeders).toBe(17);
expect(results[0].size).toBe('1.4 GiB');
expect(results[0].detailUrl).toBe('https://nyaa.si/view/123');
expect(results[0].torrentUrl).toBe('https://nyaa.si/download/123.torrent');
});

it('dmhy：从 description 提取磁力与大小', () => {
const xml = `<rss><channel>
<item>
<title>某番 01 1080p</title>
<link>https://share.dmhy.org/topics/view/1_x.html</link>
<pubDate>Mon, 08 Dec 2025 09:00:00 +0000</pubDate>
<description><![CDATA[大小：2.3 GB 磁力：magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&amp;dn=x]]></description>
<enclosure url="https://dl.dmhy.org/1.torrent" type="application/x-bittorrent" />
</item>
</channel></rss>`;
const results = parseAcgRss('dmhy', xml);
expect(results).toHaveLength(1);
expect(results[0].magnet).toContain('urn:btih:0123456789abcdef');
expect(results[0].size).toBe('2.3 GB');
expect(results[0].torrentUrl).toBe('https://dl.dmhy.org/1.torrent');
});

it('空/坏 RSS 返回空数组不抛错', () => {
expect(parseAcgRss('mikan', '')).toEqual([]);
expect(parseAcgRss('acgrip', '<html>not rss</html>')).toEqual([]);
});
});

describe('mapCompanionTask（契约 v1 字段映射）', () => {
it('字段直通 + username 补齐 + title 空回退 url', () => {
const task = mapCompanionTask(
{
id: 'abc',
url: 'https://example.com/a.m3u8',
title: null,
kind: 'hls',
status: 'running',
progressBytes: 1024,
outPath: null,
error: null,
createdAt: 100,
updatedAt: 200,
} as any,
'mo'
);
expect(task.username).toBe('mo');
expect(task.kind).toBe('hls');
expect(task.title).toBe('https://example.com/a.m3u8');
expect(task.progressBytes).toBe(1024);
expect(task.status).toBe('running');
});
});
