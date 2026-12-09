import { AdminConfig } from './admin.types';

// 播放记录数据结构
export interface PlayRecord {
  title: string;
  source_name: string;
  cover: string;
  year: string;
  index: number; // 第几集
  total_episodes: number; // 总集数
  play_time: number; // 播放进度（秒）
  total_time: number; // 总进度（秒）
  save_time: number; // 记录保存时间（时间戳）
  search_title: string; // 搜索时使用的标题
}

// 收藏数据结构
export interface Favorite {
  source_name: string;
  total_episodes: number; // 总集数
  title: string;
  year: string;
  cover: string;
  save_time: number; // 记录保存时间（时间戳）
  search_title: string; // 搜索时使用的标题
}

// 存储接口
export interface IStorage {
  // 播放记录相关
  getPlayRecord(userName: string, key: string): Promise<PlayRecord | null>;
  setPlayRecord(
    userName: string,
    key: string,
    record: PlayRecord
  ): Promise<void>;
  getAllPlayRecords(userName: string): Promise<{ [key: string]: PlayRecord }>;
  deletePlayRecord(userName: string, key: string): Promise<void>;

  // 收藏相关
  getFavorite(userName: string, key: string): Promise<Favorite | null>;
  setFavorite(userName: string, key: string, favorite: Favorite): Promise<void>;
  getAllFavorites(userName: string): Promise<{ [key: string]: Favorite }>;
  deleteFavorite(userName: string, key: string): Promise<void>;

  // 用户相关
  registerUser(userName: string, password: string): Promise<void>;
  verifyUser(userName: string, password: string): Promise<boolean>;
  // 检查用户是否存在（无需密码）
  checkUserExist(userName: string): Promise<boolean>;
  // 修改用户密码
  changePassword(userName: string, newPassword: string): Promise<void>;
  // 删除用户（包括密码、搜索历史、播放记录、收藏夹）
  deleteUser(userName: string): Promise<void>;

  // 搜索历史相关
  getSearchHistory(userName: string): Promise<string[]>;
  addSearchHistory(userName: string, keyword: string): Promise<void>;
  deleteSearchHistory(userName: string, keyword?: string): Promise<void>;

  // 用户列表
  getAllUsers(): Promise<string[]>;

  // 管理员配置相关
  getAdminConfig(): Promise<AdminConfig | null>;
  setAdminConfig(config: AdminConfig): Promise<void>;

  // 跳过片头片尾配置相关
  getSkipConfig(
    userName: string,
    source: string,
    id: string
  ): Promise<SkipConfig | null>;
  setSkipConfig(
    userName: string,
    source: string,
    id: string,
    config: SkipConfig
  ): Promise<void>;
  deleteSkipConfig(userName: string, source: string, id: string): Promise<void>;
  getAllSkipConfigs(userName: string): Promise<{ [key: string]: SkipConfig }>;
}

// 搜索结果数据结构
export interface SearchResult {
  id: string;
  title: string;
  poster: string;
  episodes: string[];
  source: string;
  source_name: string;
  class?: string;
  year: string;
  desc?: string;
  type_name?: string;
  douban_id?: number;
}

// 豆瓣数据结构
export interface DoubanItem {
  id: string;
  title: string;
  poster: string;
  rate: string;
  year: string;
}

export interface DoubanResult {
  code: number;
  message: string;
  list: DoubanItem[];
}

// 豆瓣短评条目
export interface DoubanComment {
  username: string;
  user_id: string;
  avatar: string;
  /** 0-5 星，0 表示未评分 */
  rating: number;
  time: string;
  location: string;
  content: string;
  useful_count: number;
}

// 短剧条目（短剧专区聚合结果，字段与 SearchResult 对齐以便复用播放页）
export interface ShortDramaItem {
  id: string;
  title: string;
  poster: string;
  remarks?: string;
  year: string;
  source: string;
  source_name: string;
  /** 所属短剧分类名（如「短剧」「反转爽剧」） */
  category: string;
}

// 短剧分类（跨源聚合后的统一分类）
export interface ShortDramaCategory {
  name: string;
  /** 有该分类的源数量 */
  source_count: number;
}

// 跳过片头片尾配置数据结构
export interface SkipConfig {
  enable: boolean; // 是否启用跳过片头片尾
  intro_time: number; // 片头时间（秒）
  outro_time: number; // 片尾时间（秒）
}

// ---------- 第 2 批新增类型 ----------

// 新番日历条目（Bangumi calendar 归一化后，卡 3）
export interface BangumiItem {
  id: number;
  name: string;
  name_cn: string;
  /** 放送开始日期 YYYY-MM-DD */
  air_date: string;
  /** 放送星期 1-7（1=周一） */
  air_weekday: number;
  rating: number;
  rating_total: number;
  rank: number;
  cover: string;
  summary: string;
}

// 我的追番（卡 3，D1 表 bangumi_follows 一行）
export interface BangumiFollow {
  bangumi_id: number;
  title: string;
  cover: string;
  /** 用户已确认看过的集数 */
  watched_episodes: number;
  /** 源侧最新总集数（检测时回写） */
  source_episodes: number;
  /** 命中的 CMS 源 key（空 = 尚未在站内源匹配到） */
  source_key: string;
  /** 命中的 CMS 条目 id */
  source_id: string;
  /** 是否有新集：source_episodes > watched_episodes */
  has_update: boolean;
  /** 最近一次检测时间（epoch ms） */
  updated_at: number;
}

// TVBox 订阅输出（卡 18）
export interface TvBoxSiteEntry {
  key: string;
  name: string;
  /** 1 = JSON 接口（MacCMS provide/vod JSON 模式） */
  type: 1;
  api: string;
  searchable: 1;
  quickSearch: 1;
  filterable: 1;
}

export interface TvBoxLiveEntry {
  name: string;
  type: 0;
  url: string;
  epg?: string;
}

export interface TvBoxConfig {
  sites: TvBoxSiteEntry[];
  lives: TvBoxLiveEntry[];
  parses: never[];
  flags: string[];
  ads: string[];
}

// 外部平台视频条目（卡 2，YouTube / Bilibili 归一化）
export interface PlatformVideoItem {
  platform: 'youtube' | 'bilibili';
  /** 平台侧视频 id（YouTube videoId / Bilibili bvid） */
  id: string;
  title: string;
  cover: string;
  author: string;
  /** 时长（秒），未知为 0 */
  duration: number;
  /** 播放量，未知为 0 */
  play_count: number;
  /** 发布时间（epoch ms），未知为 0 */
  published_at: number;
  /** 内嵌播放器地址（官方 embed） */
  embed_url: string;
}

// AI 推荐条目（卡 7）：在 SearchResult 上附加推荐理由
export interface AiRecommendItem extends SearchResult {
  /** 推荐理由（AI 生成或规则生成），可空 */
  reason?: string;
}
