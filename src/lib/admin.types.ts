export interface AdminConfig {
  SiteConfig: {
    SiteName: string;
    Announcement: string;
    SearchDownstreamMaxPage: number;
    SiteInterfaceCacheTime: number;
    ImageProxy: string;
    DoubanProxy: string;
    DisableYellowFilter: boolean;
  };
  UserConfig: {
    AllowRegister: boolean;
    Users: {
      username: string;
      role: 'user' | 'admin' | 'owner';
      banned?: boolean;
    }[];
  };
  SourceConfig: {
    key: string;
    name: string;
    api: string;
    detail?: string;
    /** 可选源类型标记，如 'shortdrama' 表示该源参与短剧专区聚合 */
    type?: string;
    from: 'config' | 'custom' | 'subscription';
    disabled?: boolean;
  }[];
  /** 功能开关（可选段，缺省时全部视为开启，可由站长在后台关闭） */
  FeatureConfig?: {
    EnableShortDrama: boolean;
    EnableDoubanComments: boolean;
    EnableExternalPlayer: boolean;
    /** 第 3 批（可选，缺省口径见 config.ts getFeatureFlags） */
    EnableDownloads?: boolean;
    EnableAcgSearch?: boolean;
    /** Anime4K 超分默认关，显式置 true 才开（PLAN 卡 9 定版） */
    EnableAnime4K?: boolean;
    EnableWebTV?: boolean;
    /** 第 2 批：TVBox 订阅输出（卡 18） */
    EnableTvBox?: boolean;
    /** 第 2 批：播放页外挂字幕（卡 4，本地文件/URL 挂载） */
    EnableExternalSubtitle?: boolean;
    /** 第 2 批：新番日历 + 我的追番（卡 3） */
    EnableBangumiFollow?: boolean;
    /** 第 2 批：AI 推荐（卡 7；无 Key 时只有规则推荐） */
    EnableAiRecommend?: boolean;
    /** 第 2 批：YouTube 板块（卡 2；需 YOUTUBE_API_KEY 环境变量） */
    EnableYouTube?: boolean;
    /** 第 2 批：Bilibili 板块（卡 2；公开接口，无需登录） */
    EnableBilibili?: boolean;
  };
  CustomCategories: {
    name?: string;
    type: 'movie' | 'tv';
    query: string;
    from: 'config' | 'custom' | 'subscription';
    disabled?: boolean;
  }[];
  /** 直播订阅源（D1 托管版）。为空/缺省时直播模块回退到 config.json 的 live_sources */
  LiveSourceConfig?: {
    key: string;
    name: string;
    url: string;
    from: 'config' | 'custom' | 'subscription';
    disabled?: boolean;
  }[];
  /** 配置订阅（卡 12）：订阅 URL 与最近一次拉取状态 */
  ConfigSubscription?: ConfigSubscriptionState;
  /** 测活与保鲜（卡 16 + 直播死台过滤）：开关与外部 cron 令牌 */
  HealthConfig?: HealthConfigState;
}

/** 配置订阅状态（URL 为站长自填的公开订阅地址，非凭据） */
export interface ConfigSubscriptionState {
  URL: string;
  AutoUpdate: boolean;
  /** 最近一次拉取/检查时间（epoch ms） */
  LastCheck?: number;
  /** 最近一次拉取结果的人读描述 */
  LastStatus?: string;
  /** 最近一次应用的订阅点播源 key 清单（用于下次应用时清理旧订阅源） */
  AppliedSourceKeys?: string[];
  /** 最近一次应用的订阅分类 query+type 清单 */
  AppliedCategoryKeys?: string[];
}

/** 测活相关开关（默认值见 config.ts 的 ensureInfraDefaults） */
export interface HealthConfigState {
  /** 点播源测活总开关 */
  SourceTestEnabled: boolean;
  /** 搜索时自动跳过已判死的源（默认开） */
  AutoSkipDeadSources: boolean;
  /** 连续判死轮数达到该值才标记 dead（多轮样本防误杀，默认 2） */
  DeadThreshold: number;
  /** 直播清单过滤已实测全死的频道（默认开） */
  LiveFilterDead: boolean;
  /** 外部 cron（GitHub Actions / Mac cron）调用受保护接口的共享令牌，空 = 禁止令牌访问 */
  CronToken: string;
}

export interface AdminConfigResult {
  Role: 'owner' | 'admin';
  Config: AdminConfig;
}
