/* eslint-disable @typescript-eslint/no-explicit-any, no-console */

/**
 * 豆瓣短评服务端拉取（next-on-pages / edge 运行时版）。
 *
 * 改编自 LunaTV Enhanced（SzeMeng76/LunaTV，CC BY-NC-SA 4.0）的
 * src/app/api/douban/comments/route.ts，署名见仓根 NOTICE.md。
 * 与原版的差异（运行时改造）：
 * - 剥离全部 Node 专有部分：process.memoryUsage 性能监控、Node 式
 *   反爬验证链（sec.douban.com challenge 求解）、Puppeteer 兜底；
 * - 主数据源改为豆瓣移动端公开接口（rexxar interests，JSON），只需
 *   带 Referer 的普通 fetch；网页版 HTML 解析仅在配置了
 *   DOUBAN_COOKIE 环境变量时作兜底（无 Cookie 时网页版会被豆瓣
 *   跳转到登录/验证页，拉不到是常态）；
 * - 若站点配置了 DoubanProxy（SiteConfig.DoubanProxy），按本仓既有
 *   口径以「代理前缀 + encodeURIComponent(目标 URL)」方式走代理；
 * - 限速只保留「最小请求间隔」一档（豆瓣风控是真风险，宁可慢）；
 *   短超时 8 秒，失败返回空结果，由前端静默隐藏，绝不阻塞详情页。
 */

import { getConfig } from '@/lib/config';
import { DoubanComment } from '@/lib/types';

export type { DoubanComment };

export interface DoubanCommentsResult {
  comments: DoubanComment[];
  total: number;
  /** 是否成功从豆瓣拿到数据（false 时 comments 必为空） */
  available: boolean;
}

const FETCH_TIMEOUT_MS = 8000;
const MIN_REQUEST_INTERVAL_MS = 1500;

const MOBILE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';
const DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';

// 同一函数隔离内的豆瓣请求串行限速（最小间隔），避免并发打爆触发风控
let lastRequestAt = 0;
let throttleChain: Promise<void> = Promise.resolve();

function throttle(): Promise<void> {
  throttleChain = throttleChain.then(async () => {
    const wait = MIN_REQUEST_INTERVAL_MS - (Date.now() - lastRequestAt);
    if (wait > 0) {
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
    lastRequestAt = Date.now();
  });
  return throttleChain;
}

async function applyDoubanProxy(url: string): Promise<string> {
  try {
    const config = await getConfig();
    const proxy = config.SiteConfig.DoubanProxy;
    if (proxy) {
      return `${proxy}${encodeURIComponent(url)}`;
    }
  } catch {
    // 配置读取失败时直连
  }
  return url;
}

async function fetchWithTimeout(
  url: string,
  headers: Record<string, string>
): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    return await fetch(url, { headers, signal: controller.signal });
  } finally {
    clearTimeout(timeoutId);
  }
}

/** 主数据源：豆瓣移动端 rexxar interests 接口（短评） */
async function fetchCommentsFromRexxar(
  id: string,
  start: number,
  limit: number,
  sort: 'hot' | 'latest'
): Promise<DoubanCommentsResult> {
  const target = `https://m.douban.com/rexxar/api/v2/movie/${id}/interests?start=${start}&count=${limit}&order_by=${sort}`;
  const url = await applyDoubanProxy(target);
  const response = await fetchWithTimeout(url, {
    'User-Agent': MOBILE_UA,
    Referer: `https://m.douban.com/movie/subject/${id}/`,
    Accept: 'application/json, text/plain, */*',
  });
  if (!response.ok) {
    throw new Error(`豆瓣移动端接口 HTTP ${response.status}`);
  }
  const data = await response.json();
  const interests: any[] = Array.isArray(data?.interests)
    ? data.interests
    : [];
  const comments: DoubanComment[] = interests
    .filter((it) => it && typeof it.comment === 'string' && it.comment.trim())
    .map((it) => ({
      username: it.user?.name || '',
      user_id: String(it.user?.uid || it.user?.id || ''),
      avatar: it.user?.avatar || '',
      rating:
        typeof it.rating?.value === 'number' ? it.rating.value : 0,
      time: it.create_time || '',
      location: it.user?.loc?.name || it.ip_location || '',
      content: String(it.comment).trim(),
      useful_count:
        typeof it.vote_count === 'number' ? it.vote_count : 0,
    }))
    .filter((c) => c.username && c.content);
  return {
    comments,
    total: typeof data?.total === 'number' ? data.total : comments.length,
    available: true,
  };
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

/** 网页版短评 HTML 解析（改编自 Enhanced 的 parseDoubanComments） */
function parseDoubanCommentsHtml(html: string): DoubanComment[] {
  const comments: DoubanComment[] = [];
  const commentItemRegex =
    /<div class="comment-item"[^>]*>([\s\S]*?)(?=<div class="comment-item"|<div id="paginator"|$)/g;
  let match: RegExpExecArray | null;
  while ((match = commentItemRegex.exec(html)) !== null) {
    try {
      const item = match[0];
      const userLinkMatch = item.match(
        /<span class="comment-info">[\s\S]*?<a href="https:\/\/www\.douban\.com\/people\/([^/]+)\/">([^<]+)<\/a>/
      );
      const username = userLinkMatch ? userLinkMatch[2].trim() : '';
      const user_id = userLinkMatch ? userLinkMatch[1] : '';
      const avatarMatch = item.match(
        /<div class="avatar">[\s\S]*?<img src="([^"]+)"/
      );
      const avatar = avatarMatch
        ? avatarMatch[1].replace(/^http:/, 'https:')
        : '';
      const ratingMatch = item.match(/<span class="allstar(\d)0 rating"/);
      const rating = ratingMatch ? parseInt(ratingMatch[1]) : 0;
      const timeMatch = item.match(
        /<span class="comment-time"[^>]*title="([^"]+)"/
      );
      const time = timeMatch ? timeMatch[1] : '';
      const locationMatch = item.match(
        /<span class="comment-location">([^<]+)<\/span>/
      );
      const location = locationMatch ? locationMatch[1].trim() : '';
      const contentMatch = item.match(/<span class="short">([\s\S]*?)<\/span>/);
      let content = '';
      if (contentMatch) {
        content = decodeHtmlEntities(
          contentMatch[1].replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')
        ).trim();
      }
      const usefulMatch = item.match(
        /<span class="votes vote-count">(\d+)<\/span>/
      );
      const useful_count = usefulMatch ? parseInt(usefulMatch[1]) : 0;
      if (username && content) {
        comments.push({
          username,
          user_id,
          avatar,
          rating,
          time,
          location,
          content,
          useful_count,
        });
      }
    } catch {
      // 跳过解析失败的单条短评
    }
  }
  return comments;
}

/** 兜底数据源：网页版短评页（需要 DOUBAN_COOKIE 才有机会成功） */
async function fetchCommentsFromWebPage(
  id: string,
  start: number,
  limit: number,
  sort: 'hot' | 'latest',
  cookie: string
): Promise<DoubanCommentsResult> {
  const sortParam = sort === 'latest' ? 'time' : 'new_score';
  const target = `https://movie.douban.com/subject/${id}/comments?start=${start}&limit=${limit}&status=P&sort=${sortParam}`;
  const url = await applyDoubanProxy(target);
  const response = await fetchWithTimeout(url, {
    'User-Agent': DESKTOP_UA,
    Referer: 'https://movie.douban.com/',
    Accept:
      'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    Cookie: cookie,
  });
  if (!response.ok) {
    throw new Error(`豆瓣网页版 HTTP ${response.status}`);
  }
  const html = await response.text();
  if (html.includes('sec.douban.com') || html.includes('accounts.douban.com/passport/login')) {
    throw new Error('豆瓣反爬/登录拦截');
  }
  const comments = parseDoubanCommentsHtml(html);
  return { comments, total: comments.length, available: true };
}

/**
 * 拉取豆瓣短评。sort: 'hot'（热门）| 'latest'（最新）。
 * 任何一步失败都返回 available:false + 空列表，不抛错给页面。
 */
export async function fetchDoubanComments(
  id: string,
  start: number,
  limit: number,
  sort: 'hot' | 'latest'
): Promise<DoubanCommentsResult> {
  await throttle();
  try {
    const result = await fetchCommentsFromRexxar(id, start, limit, sort);
    if (result.comments.length > 0) {
      return result;
    }
    // 移动端拿到空结果时，若配了 Cookie 再试网页版兜底
    const cookie = process.env.DOUBAN_COOKIE;
    if (cookie) {
      try {
        return await fetchCommentsFromWebPage(id, start, limit, sort, cookie);
      } catch (fallbackError) {
        console.warn('豆瓣短评网页版兜底失败:', fallbackError);
        return result;
      }
    }
    return result;
  } catch (error) {
    console.warn(`获取豆瓣短评失败 (subject ${id}):`, error);
    const cookie = process.env.DOUBAN_COOKIE;
    if (cookie) {
      try {
        return await fetchCommentsFromWebPage(id, start, limit, sort, cookie);
      } catch (fallbackError) {
        console.warn('豆瓣短评网页版兜底失败:', fallbackError);
      }
    }
    return { comments: [], total: 0, available: false };
  }
}
