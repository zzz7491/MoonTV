// 测活数据模型（卡 16 点播源测活 + 直播死台过滤共用）。
// 记录只存 D1（source_health / live_channel_health 两张表），
// 非 D1 存储后端下相关功能自动降级（接口返回空结果，不报错）。

/** 点播源健康状态：ok 正常 / suspect 单轮异常未达判死门槛 / dead 已判死 */
export type SourceHealthStatus = 'ok' | 'suspect' | 'dead';

export interface SourceHealthRecord {
  key: string;
  status: SourceHealthStatus;
  /** 最近一轮搜索是否成功（含命中） */
  searchOk: boolean;
  /** 最近一轮搜索耗时（ms），失败为 null */
  searchMs: number | null;
  /** 最近一轮播放抽测结果；null = 无样本（搜索无带播放地址的结果） */
  playOk: boolean | null;
  /** 最近一轮播放抽测耗时（ms） */
  playMs: number | null;
  /** 连续判死轮数（达 DeadThreshold 即置 dead） */
  failRounds: number;
  /** 最近一轮检测时间（epoch ms） */
  lastCheckedAt: number;
  /** 最近一轮的失败原因（人读） */
  lastError: string;
  /** 播放抽测命中的样片标题（便于人工核对） */
  sampleTitle?: string;
}

/** 直播频道健康状态：ok 可达 / suspect 连续失败未达门槛 / dead 已判死 / cn_only 只认国内 IP（保留并标注，永不因边缘探测失败判死） */
export type LiveChannelHealthStatus = 'ok' | 'suspect' | 'dead' | 'cn_only';

export interface LiveChannelHealthRecord {
  url: string;
  name: string;
  status: LiveChannelHealthStatus;
  /** true = 来自双点实测报告的定版数据（人工实测背书）；false = 运行时探测积累 */
  verified: boolean;
  /** 连续失败轮数 */
  failRounds: number;
  lastCheckedAt: number;
  lastError: string;
}

/** admin_config 历史备份行 */
export interface AdminConfigHistoryEntry {
  id: number;
  reason: string;
  createdAt: number;
  /** 备份内容体积（字节） */
  size: number;
}
