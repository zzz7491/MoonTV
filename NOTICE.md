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

## 第 3 批（2026-12-09）

- **ACG 种子搜索**（`src/lib/acg.ts`、`src/app/api/acg/route.ts`、
  `src/app/acg/page.tsx`）：站点划分与字段口径借鉴 LunaTV Enhanced
  （SzeMeng76/LunaTV，CC BY-NC-SA 4.0）的 `src/app/api/acg/*`，
  RSS 解析器为本站自研实现。只接公开 RSS/API，未引入其 spiderJar
  等任何远程可执行代码机制。
- **M3U8 浏览器档下载**（`src/lib/m3u8-download.client.ts`）：档位
  划分与流程（并发分片、失败重试、当页下载）借鉴 LunaTV Enhanced
  （CC BY-NC-SA 4.0）的 `docs/features/DOWNLOAD_FEATURES.md`，
  解析/解密/转封装为本站自研实现（转封装用 mux.js，MIT）。
- **Anime4K 超分**（`src/lib/anime4k.client.ts`、
  `src/components/play/Anime4KToggle.tsx`）：按 MoonTVPlus 的
  anime4k-webgpu 方案思路（只看方法，未复制其代码）自研挂载层；
  渲染管线使用 npm 包 anime4k-webgpu（MIT，Anime4K-WebGPU 项目，
  基于 bloc97/Anime4K 算法）。
- **WebTV**（`src/lib/webtv.ts`）：清单形态参考 MoonTVPlus 的
  web-live 思路（只看方法），频道清单为本站自行普查维护，各台
  HLS 为电视台官网公开直播流。
- **下载管线**（`src/lib/companion.ts`、`src/lib/downloads.ts`）：
  对接本站自研的 Mac 伴随服务 moontv-companion（契约 v1），
  磁力/离线下载的产品形态参考 MoonTVPlus 的方法，未复制其代码。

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

## 第 2 批站点功能（2026-12）

- **新番日历**（`src/lib/bangumi.ts`、`src/app/api/bangumi/calendar/`）：
  代理 Bangumi 公开 calendar 接口的做法借鉴官方 LunaTV
  （MoonTechLab/LunaTV，CC BY-NC-SA 4.0）的 calendar 代理口径
  （服务端拉取 + 缓存），归一化与缓存实现按本站结构重写。
- **我的追番**（`src/lib/bangumi.ts`、`src/app/api/follows/`、
  `src/app/api/cron/follows/`、D1 表 `bangumi_follows`）：数据模型
  借鉴 MoonTVPlus 的「订阅一部番 + 定时检查新集」思路（其 LICENSE
  为 NOASSERTION，只学方法），代码全部重写，未复制其实现。
- **外挂字幕**（`src/lib/subtitle.ts`、`src/components/play/SubtitleMenu.tsx`、
  `src/app/api/subtitle-proxy/`）：浏览器端 SRT/ASS/SSA → WebVTT
  转换 + Blob URL 挂载的方法参考 MoonTVPlus 的 subtitle-converter
  思路（只学方法），转换器代码自研重写；JASSUB 位图/特效渲染层
  未引入，ASS 只做文本转轨。
- **AI 推荐**（`src/lib/ai-recommend.ts`、`src/app/api/ai-recommend/`）：
  「影片上下文（标题/年份/类型）注入 + 模型重排」的接口形态借鉴
  LunaTV Enhanced（SzeMeng76/LunaTV，CC BY-NC-SA 4.0）的
  ai-recommend；规则推荐与重排逻辑按本站数据（收藏/播放记录 +
  CMS 源）重写，模型端点改为自家 AI 网关，Tavily 联网部分未引入。
- **Bilibili 板块**（`src/lib/bilibili.ts`）：WBI 签名是 Bilibili
  公开接口的签名算法（nav 取 key + 固定置换表 + MD5），实现思路
  与 LunaTV Enhanced 的 bilibili-wbi.ts 一致（CC BY-NC-SA 4.0），
  代码自研（含纯 TS MD5 实现）；只用公开接口，播放走官方 embed。
- **YouTube 板块**（`src/lib/youtube.ts`）：YouTube Data API v3
  官方接口直连，播放走 youtube-nocookie 官方 embed，无第三方
  代码来源。
- **TVBox 订阅输出**（`src/lib/tvbox.ts`、`src/app/api/tvbox/`）：
  输出层按施工图方法重写（参考 LunaTV Enhanced 的 TVBOX 集成
  文档口径与 MoonTVPlus 的订阅形态，只学方法）；不含任何
  spider/JAR 配置，不执行外部代码。
