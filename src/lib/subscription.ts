/* eslint-disable @typescript-eslint/no-explicit-any, no-console */

// 配置订阅（卡 12）：订阅 URL → 拉取（SSRF 守卫）→ Base58/JSON 解码 →
// 严校验 → 覆盖前备份 admin_config 到 D1 历史行 → 合并写入。
//
// 思路按官方 LunaTV 的订阅机制适配重写（其 README「订阅」节与
// config_subscription/fetch 路由，CC BY-NC-SA 4.0，署名见 NOTICE）：
// 官方是「完整配置文件 Base58 编码经 HTTP 提供」；mo 的配置结构是
// 编译时 runtime config + D1 AdminConfig，所以这里落地的是订阅链本身，
// 不搬官方 config.ts。
//
// 安全口径：
// - 拉取走 ssrf.ts 的 fetchPublicText（禁内网、逐跳校验、体积上限）；
// - 载荷条数/字段严校验，不合格整单拒绝，绝不部分落库；
// - 应用前先把当前 admin_config 写入历史表，可一键回滚；
// - 拉取失败保留旧配置，只更新 LastStatus，绝不清空。

import { AdminConfig } from './admin.types';
import { base58DecodeToString } from './base58';
import { ApiSite, getConfig, LiveSource } from './config';
import { getStorage } from './db';
import { fetchPublicText } from './ssrf';

/** 订阅载荷体积上限：2MB（解码后 JSON 文本） */
export const SUBSCRIPTION_MAX_BYTES = 2 * 1024 * 1024;
const MAX_API_SITES = 200;
const MAX_LIVE_SOURCES = 50;
const MAX_CATEGORIES = 100;

export interface ParsedSubscription {
  apiSites: ApiSite[];
  /** undefined = 订阅未提供直播源（应用时不动现有直播源） */
  liveSources?: LiveSource[];
  categories: { name?: string; type: 'movie' | 'tv'; query: string }[];
  cacheTime?: number;
}

export interface SubscriptionSummary {
  sourceCount: number;
  sourceNames: string[];
  liveCount: number | null;
  categoryCount: number;
}

/** 解码订阅文本：纯 JSON 直通；否则按 Base58 解码后再解析 */
export function decodeSubscriptionText(text: string): any {
  const trimmed = text.trim();
  if (!trimmed) throw new Error('订阅内容为空');
  let jsonText = trimmed;
  if (!trimmed.startsWith('{')) {
    try {
      jsonText = base58DecodeToString(trimmed);
    } catch (e) {
      throw new Error(`订阅解码失败（既不是 JSON 也不是合法 Base58）：${(e as Error).message}`);
    }
  }
  try {
    return JSON.parse(jsonText);
  } catch {
    throw new Error('订阅内容解码后不是合法 JSON');
  }
}

function assertHttpUrl(value: string, field: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${field} 不是合法 URL：${value}`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`${field} 只允许 http/https：${value}`);
  }
  return value;
}

const KEY_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** 严校验订阅载荷并归一化为内部结构；任何一项不合格整单抛错 */
export function validateSubscriptionConfig(raw: any): ParsedSubscription {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('订阅配置根节点必须是对象');
  }
  if (!raw.api_site || typeof raw.api_site !== 'object' || Array.isArray(raw.api_site)) {
    throw new Error('订阅配置缺少 api_site 对象');
  }
  const siteEntries = Object.entries(raw.api_site as Record<string, any>);
  if (siteEntries.length === 0) {
    throw new Error('订阅配置 api_site 为空，拒绝应用（防误清全站源）');
  }
  if (siteEntries.length > MAX_API_SITES) {
    throw new Error(`点播源条数超限（${siteEntries.length} > ${MAX_API_SITES}）`);
  }
  const apiSites: ApiSite[] = siteEntries.map(([key, site]) => {
    if (!KEY_RE.test(key)) throw new Error(`源 key 不合法：${key}`);
    if (!site || typeof site !== 'object') throw new Error(`源 ${key} 不是对象`);
    const name = String(site.name || '').trim();
    if (!name || name.length > 100) throw new Error(`源 ${key} 的 name 缺失或过长`);
    const api = assertHttpUrl(String(site.api || ''), `源 ${key} 的 api`);
    let detail: string | undefined;
    if (site.detail !== undefined && site.detail !== null && site.detail !== '') {
      detail = assertHttpUrl(String(site.detail), `源 ${key} 的 detail`);
    }
    return { key, name, api, detail };
  });

  let liveSources: LiveSource[] | undefined;
  if (raw.live_sources !== undefined) {
    if (!Array.isArray(raw.live_sources)) {
      throw new Error('live_sources 必须是数组');
    }
    if (raw.live_sources.length > MAX_LIVE_SOURCES) {
      throw new Error(`直播源条数超限（${raw.live_sources.length} > ${MAX_LIVE_SOURCES}）`);
    }
    liveSources = raw.live_sources.map((s: any, i: number) => {
      if (!s || typeof s !== 'object') throw new Error(`直播源 #${i} 不是对象`);
      const key = String(s.key || '');
      if (!KEY_RE.test(key)) throw new Error(`直播源 key 不合法：${key}`);
      const name = String(s.name || '').trim();
      if (!name || name.length > 100) throw new Error(`直播源 ${key} 的 name 缺失或过长`);
      const url = assertHttpUrl(String(s.url || ''), `直播源 ${key} 的 url`);
      return { key, name, url };
    });
  }

  const categories: ParsedSubscription['categories'] = [];
  if (raw.custom_category !== undefined) {
    if (!Array.isArray(raw.custom_category)) {
      throw new Error('custom_category 必须是数组');
    }
    if (raw.custom_category.length > MAX_CATEGORIES) {
      throw new Error(`分类条数超限（${raw.custom_category.length} > ${MAX_CATEGORIES}）`);
    }
    for (const c of raw.custom_category as any[]) {
      if (!c || typeof c !== 'object') throw new Error('分类条目不是对象');
      if (c.type !== 'movie' && c.type !== 'tv') {
        throw new Error(`分类 type 只允许 movie/tv：${String(c.type)}`);
      }
      const query = String(c.query || '').trim();
      if (!query || query.length > 200) throw new Error('分类 query 缺失或过长');
      categories.push({
        name: c.name ? String(c.name).slice(0, 100) : undefined,
        type: c.type,
        query,
      });
    }
  }

  let cacheTime: number | undefined;
  if (raw.cache_time !== undefined) {
    const n = Number(raw.cache_time);
    if (Number.isFinite(n) && n >= 0 && n <= 86400) cacheTime = n;
  }

  return { apiSites, liveSources, categories, cacheTime };
}

export function summarizeSubscription(
  parsed: ParsedSubscription
): SubscriptionSummary {
  return {
    sourceCount: parsed.apiSites.length,
    sourceNames: parsed.apiSites.map((s) => s.name),
    liveCount: parsed.liveSources ? parsed.liveSources.length : null,
    categoryCount: parsed.categories.length,
  };
}

/** 拉取 + 解码 + 校验（不落库），供预览与应用共用 */
export async function fetchSubscription(
  url: string
): Promise<{ parsed: ParsedSubscription; summary: SubscriptionSummary }> {
  const { text } = await fetchPublicText(url, {
    maxBytes: SUBSCRIPTION_MAX_BYTES,
    timeoutMs: 15000,
  });
  const raw = decodeSubscriptionText(text);
  const parsed = validateSubscriptionConfig(raw);
  return { parsed, summary: summarizeSubscription(parsed) };
}

function requireAdminStorage() {
  const storage: any = getStorage();
  if (
    !storage ||
    typeof storage.getAdminConfig !== 'function' ||
    typeof storage.setAdminConfig !== 'function'
  ) {
    throw new Error('当前存储模式不支持配置订阅（需要 D1 等数据库存储）');
  }
  return storage;
}

/**
 * 应用订阅：先备份当前配置到历史行，再合并写入。
 * 合并口径：
 * - 点播源：按 key upsert 为 from='subscription'；上次订阅写入、本次
 *   不再出现的源会被移除；手动 custom 源与文件 config 源不受影响
 *   （同 key 冲突时以订阅为准并转 subscription 标记，disabled 保留）；
 * - 直播源：订阅提供了 live_sources 且非空时整表替换 LiveSourceConfig；
 * - 分类：按 query+type upsert 为 from='subscription'，旧订阅分类同理清理；
 * - cache_time：合法时同步到 SiteInterfaceCacheTime。
 */
export async function applySubscription(
  parsed: ParsedSubscription,
  opts: { via: string }
): Promise<SubscriptionSummary> {
  const storage = requireAdminStorage();
  const config: AdminConfig = await getConfig();
  const summary = summarizeSubscription(parsed);

  // 覆盖前备份（一键回滚的数据基础）
  if (typeof storage.addAdminConfigHistory === 'function') {
    await storage.addAdminConfigHistory(
      JSON.stringify(config),
      `before-subscription:${opts.via}`
    );
  }

  const prevAppliedKeys = new Set(
    config.ConfigSubscription?.AppliedSourceKeys || []
  );
  const newKeys = new Set(parsed.apiSites.map((s) => s.key));

  // 移除「上次订阅写入、本次消失」的源
  config.SourceConfig = (config.SourceConfig || []).filter(
    (s) => !(prevAppliedKeys.has(s.key) && !newKeys.has(s.key))
  );
  const sourceMap = new Map(config.SourceConfig.map((s) => [s.key, s]));
  for (const site of parsed.apiSites) {
    const existing = sourceMap.get(site.key);
    sourceMap.set(site.key, {
      key: site.key,
      name: site.name,
      api: site.api,
      detail: site.detail,
      from: 'subscription',
      disabled: existing?.disabled ?? false,
    });
  }
  config.SourceConfig = Array.from(sourceMap.values());

  // 直播源整表替换（订阅未提供或为空时不动）
  if (parsed.liveSources && parsed.liveSources.length > 0) {
    config.LiveSourceConfig = parsed.liveSources.map((s) => ({
      key: s.key,
      name: s.name,
      url: s.url,
      from: 'subscription' as const,
      disabled: false,
    }));
  }

  // 分类 upsert + 旧订阅分类清理
  const prevCatKeys = new Set(config.ConfigSubscription?.AppliedCategoryKeys || []);
  const newCatKeys = new Set(parsed.categories.map((c) => c.query + c.type));
  config.CustomCategories = (config.CustomCategories || []).filter(
    (c) => !(prevCatKeys.has(c.query + c.type) && !newCatKeys.has(c.query + c.type))
  );
  const catMap = new Map(
    config.CustomCategories.map((c) => [c.query + c.type, c])
  );
  for (const cat of parsed.categories) {
    const k = cat.query + cat.type;
    const existing = catMap.get(k);
    catMap.set(k, {
      name: cat.name,
      type: cat.type,
      query: cat.query,
      from: 'subscription',
      disabled: existing?.disabled ?? false,
    });
  }
  config.CustomCategories = Array.from(catMap.values());

  if (parsed.cacheTime !== undefined) {
    config.SiteConfig.SiteInterfaceCacheTime = parsed.cacheTime;
  }

  if (!config.ConfigSubscription) {
    config.ConfigSubscription = { URL: '', AutoUpdate: false };
  }
  config.ConfigSubscription.AppliedSourceKeys = Array.from(newKeys);
  config.ConfigSubscription.AppliedCategoryKeys = Array.from(newCatKeys);
  config.ConfigSubscription.LastCheck = Date.now();
  config.ConfigSubscription.LastStatus =
    `应用成功（${opts.via}）：点播源 ${summary.sourceCount} 个` +
    (summary.liveCount !== null ? `、直播源 ${summary.liveCount} 个` : '') +
    `、分类 ${summary.categoryCount} 个`;

  await storage.setAdminConfig(config);
  return summary;
}

/** 记录一次失败的拉取（只写状态，绝不动源配置） */
export async function recordSubscriptionFailure(message: string): Promise<void> {
  try {
    const storage = requireAdminStorage();
    const config: AdminConfig = await getConfig();
    if (!config.ConfigSubscription) {
      config.ConfigSubscription = { URL: '', AutoUpdate: false };
    }
    config.ConfigSubscription.LastCheck = Date.now();
    config.ConfigSubscription.LastStatus = `拉取失败：${message}`;
    await storage.setAdminConfig(config);
  } catch (e) {
    console.error('记录订阅失败状态失败:', e);
  }
}

/** 从历史行恢复配置（恢复前同样先备份当前配置） */
export async function restoreConfigFromHistory(id: number): Promise<void> {
  const storage = requireAdminStorage();
  if (typeof storage.getAdminConfigHistory !== 'function') {
    throw new Error('当前存储不支持配置历史');
  }
  const raw = await storage.getAdminConfigHistory(id);
  if (!raw) throw new Error('历史记录不存在');
  let parsed: AdminConfig;
  try {
    parsed = JSON.parse(raw) as AdminConfig;
  } catch {
    throw new Error('历史记录内容损坏，无法恢复');
  }
  const current: AdminConfig = await getConfig();
  if (typeof storage.addAdminConfigHistory === 'function') {
    await storage.addAdminConfigHistory(
      JSON.stringify(current),
      `before-restore:${id}`
    );
  }
  await storage.setAdminConfig(parsed);
}
