/* eslint-disable @typescript-eslint/no-explicit-any, no-console */

// AI 推荐（卡 7）：两步落地——
// 1) 规则推荐（保底，零 AI 成本）：以用户收藏/播放记录为种子，
// 在 CMS 源里找同类（class 题材 + type_name 品类）条目聚合打分，
// 排除已看过/已收藏的，得到候选序。
// 2) AI 重排（增强）：把种子与候选标题发给自家 AI 网关
// （OpenAI 兼容，默认 https://api.mootlsv.com:9443/v1），让模型
// 挑出更对胃口的并给一句话理由。网关地址/模型/Key 只从环境
// 变量读（AI_API_BASE / AI_MODEL / AI_API_KEY），不进代码与
// 仓库；未配 Key 或调用失败时静默回落规则序（aiUsed=false）。
// 方法参考 Enhanced 的 ai-recommend（上下文=标题/年份/类型，
// CC BY-NC-SA），实现按本站数据结构重写，Tavily 联网部分不引入。

import { getAvailableApiSites} from './config';
import { getStorage} from './db';
import { searchFromApi} from './downstream';
import { AiRecommendItem, SearchResult} from './types';

export interface AiGatewayConfig {
base: string;
model: string;
/** 是否配置了 Key（未配则跳过 AI 步） */
hasKey: boolean;
}

export function getAiGatewayConfig(): AiGatewayConfig {
return {
base: (
process.env.AI_API_BASE || 'https://api.mootlsv.com:9443/v1'
).replace(/\/+$/, ''),
model: process.env.AI_MODEL || 'qwen3.6',
hasKey:!!process.env.AI_API_KEY,
};
}

function splitGenres(cls?: string): string[] {
if (!cls) return [];
return cls
.split(/[,，、/]/)
.map((s) => s.trim())
.filter(Boolean);
}

function normalizeTitle(t: string): string {
return t
.toLowerCase()
.replace(/[\s·・:：!！?？,，.。\-—_'"“”‘’()（）[\]]/g, '');
}

export interface SeedInfo {
title: string;
genres: string[];
typeName: string;
}

/** 纯函数：按种子题材给候选打分排序（可单测） */
export function scoreCandidates(
seeds: SeedInfo[],
candidates: SearchResult[],
excludeTitles: Set<string>
): AiRecommendItem[] {
const genreWeight = new Map<string, number>();
const typeWeight = new Map<string, number>();
for (const seed of seeds) {
for (const g of seed.genres) {
genreWeight.set(g, (genreWeight.get(g) || 0) + 1);
}
if (seed.typeName) {
typeWeight.set(seed.typeName, (typeWeight.get(seed.typeName) || 0) + 1);
}
}

const seen = new Set<string>();
const scored: { item: SearchResult; score: number}[] = [];
for (const c of candidates) {
const key = normalizeTitle(c.title);
if (!key || seen.has(key) || excludeTitles.has(key)) continue;
seen.add(key);
let score = 0;
for (const g of splitGenres(c.class)) {
score += (genreWeight.get(g) || 0) * 3;
}
if (c.type_name) score += (typeWeight.get(c.type_name) || 0) * 2;
if (c.douban_id) score += 0.5;
const year = parseInt(c.year || '0', 10);
if (year >= 2023) score += 0.5;
scored.push({ item: c, score});
}
scored.sort((a, b) => b.score - a.score);
return scored.map(({ item}) => ({...item}));
}

/** 收集用户种子（收藏优先，其次最近播放记录） */
async function collectSeeds(username: string): Promise<{
seedTitles: string[];
excludeTitles: Set<string>;
}> {
const storage: any = getStorage();
const seedTitles: string[] = [];
const excludeTitles = new Set<string>();
if (!storage) return { seedTitles, excludeTitles};

const pushTitle = (t?: string) => {
if (!t) return;
excludeTitles.add(normalizeTitle(t));
if (seedTitles.length < 12 &&!seedTitles.includes(t)) {
seedTitles.push(t);
}
};

try {
const favorites = await storage.getAllFavorites(username);
Object.values(favorites || {}).forEach((f: any) =>
pushTitle(f.search_title || f.title)
);
} catch {
// 无收藏不阻塞
}
try {
const records = await storage.getAllPlayRecords(username);
Object.values(records || {}).forEach((r: any) =>
pushTitle(r.search_title || r.title)
);
} catch {
// 无记录不阻塞
}
return { seedTitles, excludeTitles};
}

/** 规则推荐主流程 */
export async function buildRecommendations(
username: string,
limit = 12
): Promise<{ items: AiRecommendItem[]; seeds: string[]}> {
const { seedTitles, excludeTitles} = await collectSeeds(username);
if (seedTitles.length === 0) return { items: [], seeds: []};

const sites = await getAvailableApiSites();
const topSeeds = seedTitles.slice(0, 4);
const seeds: SeedInfo[] = [];
const pool: SearchResult[] = [];

await Promise.all(
topSeeds.map(async (title) => {
const perSite = await Promise.allSettled(
sites.map((site) => searchFromApi(site, title))
);
const results: SearchResult[] = [];
for (const s of perSite) {
if (s.status === 'fulfilled') results.push(...s.value);
}
pool.push(...results);
const target = normalizeTitle(title);
const self =
results.find((r) => normalizeTitle(r.title) === target) || results[0];
if (self) {
seeds.push({
title,
genres: splitGenres(self.class),
typeName: self.type_name || '',
});
}
})
);

const items = scoreCandidates(seeds, pool, excludeTitles).slice(0, limit * 2);
return { items, seeds: topSeeds};
}

interface AiPick {
title: string;
reason: string;
}

/** 从模型回复里抽 JSON 数组（容忍代码块与前后缀文本） */
export function parseAiPicks(text: string): AiPick[] {
const match = text.match(/\[[\s\S]*\]/);
if (!match) return [];
try {
const arr = JSON.parse(match[0]);
if (!Array.isArray(arr)) return [];
return arr
.filter((x) => x && typeof x.title === 'string')
.map((x) => ({
title: String(x.title),
reason: String(x.reason || '').slice(0, 60),
}));
} catch {
return [];
}
}

/** AI 重排：成功返回带理由的新序，任何失败返回 null（调用方回落规则序） */
export async function aiRerank(
seeds: string[],
items: AiRecommendItem[],
limit: number
): Promise<AiRecommendItem[] | null> {
const cfg = getAiGatewayConfig();
if (!cfg.hasKey || items.length === 0) return null;

const candidates = items.slice(0, 24).map((i) => ({
title: i.title,
year: i.year,
type: i.type_name || '',
genre: i.class || '',
}));

const controller = new AbortController();
const timer = setTimeout(() => controller.abort(), 20000);
try {
const resp = await fetch(`${cfg.base}/chat/completions`, {
method: 'POST',
signal: controller.signal,
headers: {
'Content-Type': 'application/json',
Authorization: `Bearer ${process.env.AI_API_KEY}`,
},
body: JSON.stringify({
model: cfg.model,
temperature: 0.3,
messages: [
{
role: 'system',
content:
'你是影视推荐助手。根据用户看过/收藏的片子，从候选里挑最对胃口的，输出 JSON 数组，每项 {"title":"片名","reason":"一句话理由（20字内）"}，只输出 JSON，不要解释。',
},
{
role: 'user',
content: JSON.stringify({
watched_or_favorite: seeds,
candidates,
want: limit,
}),
},
],
}),
});
if (!resp.ok) return null;
const data = await resp.json();
const text = data?.choices?.[0]?.message?.content || '';
const picks = parseAiPicks(text);
if (picks.length === 0) return null;

const byTitle = new Map(
items.map((i) => [normalizeTitle(i.title), i] as const)
);
const picked: AiRecommendItem[] = [];
const used = new Set<string>();
for (const pick of picks) {
const hit = byTitle.get(normalizeTitle(pick.title));
if (hit &&!used.has(normalizeTitle(hit.title))) {
used.add(normalizeTitle(hit.title));
picked.push({...hit, reason: pick.reason});
}
}
if (picked.length === 0) return null;
// AI 没挑满时用规则序补齐
for (const item of items) {
if (picked.length >= limit) break;
if (!used.has(normalizeTitle(item.title))) {
picked.push(item);
used.add(normalizeTitle(item.title));
}
}
return picked.slice(0, limit);
} catch (e) {
console.warn('AI 推荐重排失败，回落规则序:', e);
return null;
} finally {
clearTimeout(timer);
}
}
