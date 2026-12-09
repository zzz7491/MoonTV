# NOTICE — 第三方代码来源与协议声明

本仓库主体为 MoonTV（Copyright (c) 2025 senshinya，MIT License，见根目录
LICENSE）。以下模块在移植官方续作 / 增强分支功能时参考或改编了
CC BY-NC-SA 4.0 授权的代码，按协议要求在此署名；相关改编部分以相同
协议（CC BY-NC-SA 4.0）提供，仅供非商业、自用目的。

## LunaTV Enhanced（SzeMeng76/LunaTV，CC BY-NC-SA 4.0）

- **短剧专区聚合方法**（`src/lib/shortdrama.server.ts` 及
  `src/app/api/shortdrama/*`）：改编自 Enhanced 的
  `src/lib/shortdrama.server.ts` 与 `src/app/api/shortdrama/*`。
  改动：去掉原版硬编码默认源兜底（只聚合站长已配置的源）、分类改为
  跨源统一聚合、缓存改用本仓 `withMemoryCache` + 共享缓存头、
  条目结构对齐本仓 `SearchResult` 播放链路。
- **豆瓣短评**（`src/lib/douban-comments.ts`、
  `src/app/api/douban/comments/route.ts`、
  `src/components/play/CommentItem.tsx`、
  `src/components/play/CommentSection.tsx`）：改编自 Enhanced 的
  `src/app/api/douban/comments/route.ts` 与
  `src/components/play/{CommentSection,CommentItem}.tsx`。
  改动：剥离 Node 运行时专有部分（`process.memoryUsage` 性能监控、
  Node 式反爬验证链、Puppeteer 兜底），主数据源改为豆瓣移动端公开
  接口（rexxar interests），网页 HTML 解析仅作带 Cookie 时的兜底；
  限速保留最小请求间隔一档，拉取失败静默隐藏不阻塞页面。
- **TMDB 详情增强**（`src/lib/tmdb.ts`、`src/app/api/tmdb/route.ts`、
  `src/components/TmdbEnhance.tsx`）：借鉴 Enhanced 的
  `src/lib/tmdb.client.ts` 封装与归一化思路（search 匹配 →
  detail/credits/images/similar）后按本站结构重写。

## 官方 LunaTV（MoonTechLab/LunaTV，CC BY-NC-SA 4.0）

- **直播 EPG 节目单**（`src/lib/epg.ts`、`src/app/api/live/epg/route.ts`）：
  借鉴官方 LunaTV 的 parseEpg 思路（服务端 XMLTV 解析、按频道过滤、
  缓存容错）后按本站结构重写。

## MoonTVPlus

仅参考功能与实现思路（如外部播放器的播放器清单），全部按方法重写，
未复制其代码（其 LICENSE 为 NOASSERTION，未作直抄依据）。

## 配置订阅与测活（基建组，2026-12）

- **配置订阅机制**（`src/lib/subscription.ts`、`src/lib/base58.ts`、
  `src/app/api/admin/config-subscription/`）：思路来源为官方续作
  MoonTechLab/LunaTV（CC BY-NC-SA 4.0）README「订阅」节与其
  config_subscription 路由、refineConfig 合并口径；实现按本仓配置
  结构（runtime config + D1 AdminConfig）适配重写，Base58 为标准
  算法自研实现，未直接复制其代码文件。
- **点播源测活口径**（`src/lib/source-health.ts`）：方法来源为
  hafrey1/LunaTV-config 的「Actions 定时测活 + 健康报告」流水线
  思路，以及 SzeMeng76/LunaTV Enhanced 的站内测活页口径；代码为
  本仓自研实现。
