/* eslint-disable @typescript-eslint/no-explicit-any, no-console */

// TVBox 订阅输出（卡 18）：按方法重写——站内把已配置的点播源与
// 直播源生成一份 TVBox/FongMi 格式 JSON，电视端粘贴带令牌的订阅
// URL 直接拉取。输出的源地址就是现有源（电视端直连源站，不走
// Pages 流量）；不含任何 spider/JAR 配置（红线：不引入远程
// 可执行代码）。令牌每用户一个，存 D1 user_tvbox_tokens，
// 重新生成即吊销旧令牌。

import type { ApiSite, LiveSource } from './config';
import { TvBoxConfig } from './types';

/** 纯函数：源清单 → TVBox 配置 JSON 结构（可单测） */
export function buildTvBoxConfig(
  sites: ApiSite[],
  lives: LiveSource[]
): TvBoxConfig {
  return {
    sites: sites.map((s) => ({
      key: `moontv_${s.key}`,
      name: s.name,
      // 本站 CMS 源均为 MacCMS JSON 接口（provide/vod），TVBox type 1 = JSON
      type: 1 as const,
      api: s.api,
      searchable: 1 as const,
      quickSearch: 1 as const,
      filterable: 1 as const,
    })),
    lives: lives.map((l) => ({
      name: l.name,
      type: 0 as const,
      url: l.url,
      ...(l.epg ? { epg: l.epg } : {}),
    })),
    parses: [],
    flags: ['youku', 'qq', 'iqiyi', 'qiyi', 'letv', 'sohu', 'tudou', 'pptv', 'mgtv'],
    ads: [],
  };
}

/** 生成新令牌（32 字节随机 → 64 位 hex） */
export function generateTvBoxToken(): string {
  const bytes = new Uint8Array(32);
  const cryptoObj = (globalThis as any).crypto;
  if (cryptoObj?.getRandomValues) {
    cryptoObj.getRandomValues(bytes);
  } else {
    // 仅非标准环境（如个别测试运行时）兜底；Edge 运行时恒走上面分支
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/** 常量时间比较（令牌校验，避免时序侧信道；长度不同直接 false） */
export function tokenEquals(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}
