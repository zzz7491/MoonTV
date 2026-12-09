/* eslint-disable @typescript-eslint/no-explicit-any, no-console */

// 追番（卡 3）：新番日历 + 我的追番。
// - 日历：代理 Bangumi 官方公开接口 api.bgm.tv/calendar（方法与
// 官方 LunaTV 的 calendar 代理一致：服务端拉取 + 缓存），归一化
// 成 BangumiItem 后下发，页面只读本站接口。
// - 追番：数据模型按 MoonTVPlus 的「订阅 + 定时检查」思路重写
// （只借鉴模型，未复制代码）：D1 表 bangumi_follows 存用户订阅，
// 源侧集数靠 CMS 源按标题匹配回写；新集检测由外部 cron 打
// /api/cron/follows 触发，页面打开时也可手动刷新自己的清单。

import { getAvailableApiSites} from './config';
import { searchFromApi} from './downstream';
import { withMemoryCache} from './memory-cache';
import { BangumiFollow, BangumiItem} from './types';

const BGM_CALENDAR_URL = 'https://api.bgm.tv/calendar';
const FETCH_UA =
'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';

/** 归一化单个 bgm 条目（纯函数，可单测） */
export function normalizeBangumiItem(raw: any): BangumiItem | null {
if (!raw || typeof raw.id!== 'number') return null;
const images = raw.images || {};
return {
id: raw.id,
name: String(raw.name || ''),
name_cn: String(raw.name_cn || raw.name || ''),
air_date: String(raw.air_date || ''),
air_weekday: Number(raw.air_weekday || 0),
rating: Number(raw.rating?.score || 0),
rating_total: Number(raw.rating?.total || 0),
rank: Number(raw.rank || 0),
cover: images.common || images.large || images.medium || '',
summary: String(raw.summary || '').slice(0, 300),
};
}

/** 归一化整个 calendar 响应（纯函数，可单测） */
export function normalizeBangumiCalendar(
raw: any
): { weekday: number; items: BangumiItem[]}[] {
if (!Array.isArray(raw)) return [];
const days: { weekday: number; items: BangumiItem[]}[] = [];
for (const day of raw) {
const weekday = Number(day?.weekday?.id || 0);
if (!weekday) continue;
const items = (Array.isArray(day.items)? day.items: [])
.map(normalizeBangumiItem)
.filter((x: BangumiItem | null): x is BangumiItem => x!== null);
days.push({ weekday, items});
}
return days.sort((a, b) => a.weekday - b.weekday);
}

/** 拉新番日历（内存缓存 1 小时；失败抛错由路由兜底） */
export async function fetchBangumiCalendar(): Promise<
{ weekday: number; items: BangumiItem[]}[]
> {
return withMemoryCache('bangumi:calendar', 60 * 60 * 1000, async () => {
const controller = new AbortController();
const timer = setTimeout(() => controller.abort(), 20000);
try {
const resp = await fetch(BGM_CALENDAR_URL, {
signal: controller.signal,
headers: { 'User-Agent': FETCH_UA, Accept: 'application/json'},
});
if (!resp.ok) throw new Error(`Bangumi 日历 HTTP ${resp.status}`);
const data = await resp.json();
return normalizeBangumiCalendar(data);
} finally {
clearTimeout(timer);
}
});
}

function normalizeTitle(t: string): string {
return t
.toLowerCase()
.replace(/[\s·・:：!！?？,，.。\-—_'"“”‘’()（）[\]]/g, '');
}

export interface FollowSourceMatch {
source_key: string;
source_id: string;
source_episodes: number;
}

/**
* 按标题在站内 CMS 源里找这部番，返回集数最多的命中。
* 找不到返回 null（追番照常保存，集数留 0，检测时再试）。
*/
export async function matchFollowInSources(
title: string
): Promise<FollowSourceMatch | null> {
const target = normalizeTitle(title);
if (!target) return null;
const sites = (await getAvailableApiSites()).slice(0, 6);
const perSite = await Promise.allSettled(
sites.map((site) => searchFromApi(site, title))
);
let best: FollowSourceMatch | null = null;
for (const settled of perSite) {
if (settled.status!== 'fulfilled') continue;
for (const r of settled.value) {
const candidate = normalizeTitle(r.title);
if (!candidate) continue;
if (candidate!== target &&!candidate.includes(target) &&!target.includes(candidate)) {
continue;
}
const episodes = r.episodes?.length || 0;
if (!best || episodes > best.source_episodes) {
best = {
source_key: r.source,
source_id: r.id,
source_episodes: episodes,
};
}
}
}
return best;
}

/** 刷新一条追番的源侧信息（检测新集用），返回更新后的记录字段 */
export async function refreshFollow(
follow: BangumiFollow
): Promise<BangumiFollow> {
const match = await matchFollowInSources(follow.title).catch(() => null);
return {
...follow,
source_key: match?.source_key?? follow.source_key,
source_id: match?.source_id?? follow.source_id,
source_episodes: match?.source_episodes?? follow.source_episodes,
has_update:
(match?.source_episodes?? follow.source_episodes) >
follow.watched_episodes,
updated_at: Date.now(),
};
}
