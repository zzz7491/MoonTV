/* eslint-disable no-console, @typescript-eslint/no-explicit-any, @typescript-eslint/no-non-null-assertion */

import { AdminConfig } from './admin.types';
import type { DownloadTaskRecord } from './download.types';
import {
  AdminConfigHistoryEntry,
  LiveChannelHealthRecord,
  SourceHealthRecord,
} from './health.types';
import { BangumiFollow, Favorite, IStorage, PlayRecord, SkipConfig } from './types';

// 搜索历史最大条数
const SEARCH_HISTORY_LIMIT = 20;

// D1 数据库接口
interface D1Database {
  prepare(sql: string): D1PreparedStatement;
  exec(sql: string): Promise<D1ExecResult>;
  batch(statements: D1PreparedStatement[]): Promise<D1Result[]>;
}

interface D1PreparedStatement {
  bind(...values: any[]): D1PreparedStatement;
  first<T = any>(colName?: string): Promise<T | null>;
  run(): Promise<D1Result>;
  all<T = any>(): Promise<D1Result<T>>;
}

interface D1Result<T = any> {
  results: T[];
  success: boolean;
  error?: string;
  meta: {
    changed_db: boolean;
    changes: number;
    last_row_id: number;
    duration: number;
  };
}

interface D1ExecResult {
  count: number;
  duration: number;
}

// 获取全局D1数据库实例
function getD1Database(): D1Database {
  return (process.env as any).DB as D1Database;
}

export class D1Storage implements IStorage {
  private db: D1Database | null = null;

  private async getDatabase(): Promise<D1Database> {
    if (!this.db) {
      this.db = getD1Database();
    }
    return this.db;
  }

  // 播放记录相关
  async getPlayRecord(
    userName: string,
    key: string
  ): Promise<PlayRecord | null> {
    try {
      const db = await this.getDatabase();
      const result = await db
        .prepare('SELECT * FROM play_records WHERE username = ? AND key = ?')
        .bind(userName, key)
        .first<any>();

      if (!result) return null;

      return {
        title: result.title,
        source_name: result.source_name,
        cover: result.cover,
        year: result.year,
        index: result.index_episode,
        total_episodes: result.total_episodes,
        play_time: result.play_time,
        total_time: result.total_time,
        save_time: result.save_time,
        search_title: result.search_title || undefined,
      };
    } catch (err) {
      console.error('Failed to get play record:', err);
      throw err;
    }
  }

  async setPlayRecord(
    userName: string,
    key: string,
    record: PlayRecord
  ): Promise<void> {
    try {
      const db = await this.getDatabase();
      await db
        .prepare(
          `
          INSERT OR REPLACE INTO play_records 
          (username, key, title, source_name, cover, year, index_episode, total_episodes, play_time, total_time, save_time, search_title)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `
        )
        .bind(
          userName,
          key,
          record.title,
          record.source_name,
          record.cover,
          record.year,
          record.index,
          record.total_episodes,
          record.play_time,
          record.total_time,
          record.save_time,
          record.search_title || null
        )
        .run();
    } catch (err) {
      console.error('Failed to set play record:', err);
      throw err;
    }
  }

  async getAllPlayRecords(
    userName: string
  ): Promise<Record<string, PlayRecord>> {
    try {
      const db = await this.getDatabase();
      const result = await db
        .prepare(
          'SELECT * FROM play_records WHERE username = ? ORDER BY save_time DESC'
        )
        .bind(userName)
        .all<any>();

      const records: Record<string, PlayRecord> = {};

      result.results.forEach((row: any) => {
        records[row.key] = {
          title: row.title,
          source_name: row.source_name,
          cover: row.cover,
          year: row.year,
          index: row.index_episode,
          total_episodes: row.total_episodes,
          play_time: row.play_time,
          total_time: row.total_time,
          save_time: row.save_time,
          search_title: row.search_title || undefined,
        };
      });

      return records;
    } catch (err) {
      console.error('Failed to get all play records:', err);
      throw err;
    }
  }

  async deletePlayRecord(userName: string, key: string): Promise<void> {
    try {
      const db = await this.getDatabase();
      await db
        .prepare('DELETE FROM play_records WHERE username = ? AND key = ?')
        .bind(userName, key)
        .run();
    } catch (err) {
      console.error('Failed to delete play record:', err);
      throw err;
    }
  }

  // 收藏相关
  async getFavorite(userName: string, key: string): Promise<Favorite | null> {
    try {
      const db = await this.getDatabase();
      const result = await db
        .prepare('SELECT * FROM favorites WHERE username = ? AND key = ?')
        .bind(userName, key)
        .first<any>();

      if (!result) return null;

      return {
        title: result.title,
        source_name: result.source_name,
        cover: result.cover,
        year: result.year,
        total_episodes: result.total_episodes,
        save_time: result.save_time,
        search_title: result.search_title,
      };
    } catch (err) {
      console.error('Failed to get favorite:', err);
      throw err;
    }
  }

  async setFavorite(
    userName: string,
    key: string,
    favorite: Favorite
  ): Promise<void> {
    try {
      const db = await this.getDatabase();
      await db
        .prepare(
          `
          INSERT OR REPLACE INTO favorites 
          (username, key, title, source_name, cover, year, total_episodes, save_time)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `
        )
        .bind(
          userName,
          key,
          favorite.title,
          favorite.source_name,
          favorite.cover,
          favorite.year,
          favorite.total_episodes,
          favorite.save_time
        )
        .run();
    } catch (err) {
      console.error('Failed to set favorite:', err);
      throw err;
    }
  }

  async getAllFavorites(userName: string): Promise<Record<string, Favorite>> {
    try {
      const db = await this.getDatabase();
      const result = await db
        .prepare(
          'SELECT * FROM favorites WHERE username = ? ORDER BY save_time DESC'
        )
        .bind(userName)
        .all<any>();

      const favorites: Record<string, Favorite> = {};

      result.results.forEach((row: any) => {
        favorites[row.key] = {
          title: row.title,
          source_name: row.source_name,
          cover: row.cover,
          year: row.year,
          total_episodes: row.total_episodes,
          save_time: row.save_time,
          search_title: row.search_title,
        };
      });

      return favorites;
    } catch (err) {
      console.error('Failed to get all favorites:', err);
      throw err;
    }
  }

  async deleteFavorite(userName: string, key: string): Promise<void> {
    try {
      const db = await this.getDatabase();
      await db
        .prepare('DELETE FROM favorites WHERE username = ? AND key = ?')
        .bind(userName, key)
        .run();
    } catch (err) {
      console.error('Failed to delete favorite:', err);
      throw err;
    }
  }

  // 用户相关
  async registerUser(userName: string, password: string): Promise<void> {
    try {
      const db = await this.getDatabase();
      await db
        .prepare('INSERT INTO users (username, password) VALUES (?, ?)')
        .bind(userName, password)
        .run();
    } catch (err) {
      console.error('Failed to register user:', err);
      throw err;
    }
  }

  async verifyUser(userName: string, password: string): Promise<boolean> {
    try {
      const db = await this.getDatabase();
      const result = await db
        .prepare('SELECT password FROM users WHERE username = ?')
        .bind(userName)
        .first<{ password: string }>();

      return result?.password === password;
    } catch (err) {
      console.error('Failed to verify user:', err);
      throw err;
    }
  }

  async checkUserExist(userName: string): Promise<boolean> {
    try {
      const db = await this.getDatabase();
      const result = await db
        .prepare('SELECT 1 FROM users WHERE username = ?')
        .bind(userName)
        .first();

      return result !== null;
    } catch (err) {
      console.error('Failed to check user existence:', err);
      throw err;
    }
  }

  async changePassword(userName: string, newPassword: string): Promise<void> {
    try {
      const db = await this.getDatabase();
      await db
        .prepare('UPDATE users SET password = ? WHERE username = ?')
        .bind(newPassword, userName)
        .run();
    } catch (err) {
      console.error('Failed to change password:', err);
      throw err;
    }
  }

  async deleteUser(userName: string): Promise<void> {
    try {
      await this.ensureBatch2Tables();
      const db = await this.getDatabase();
      const statements = [
        db.prepare('DELETE FROM users WHERE username = ?').bind(userName),
        db
          .prepare('DELETE FROM play_records WHERE username = ?')
          .bind(userName),
        db.prepare('DELETE FROM favorites WHERE username = ?').bind(userName),
        db
          .prepare('DELETE FROM search_history WHERE username = ?')
          .bind(userName),
        db
          .prepare('DELETE FROM skip_configs WHERE username = ?')
          .bind(userName),
        db
          .prepare('DELETE FROM user_tvbox_tokens WHERE username = ?')
          .bind(userName),
        db
          .prepare('DELETE FROM bangumi_follows WHERE username = ?')
          .bind(userName),
      ];

      await db.batch(statements);
    } catch (err) {
      console.error('Failed to delete user:', err);
      throw err;
    }
  }

  // 搜索历史相关
  async getSearchHistory(userName: string): Promise<string[]> {
    try {
      const db = await this.getDatabase();
      const result = await db
        .prepare(
          'SELECT keyword FROM search_history WHERE username = ? ORDER BY created_at DESC LIMIT ?'
        )
        .bind(userName, SEARCH_HISTORY_LIMIT)
        .all<{ keyword: string }>();

      return result.results.map((row) => row.keyword);
    } catch (err) {
      console.error('Failed to get search history:', err);
      throw err;
    }
  }

  async addSearchHistory(userName: string, keyword: string): Promise<void> {
    try {
      const db = await this.getDatabase();
      // 先删除可能存在的重复记录
      await db
        .prepare(
          'DELETE FROM search_history WHERE username = ? AND keyword = ?'
        )
        .bind(userName, keyword)
        .run();

      // 添加新记录
      await db
        .prepare('INSERT INTO search_history (username, keyword) VALUES (?, ?)')
        .bind(userName, keyword)
        .run();

      // 保持历史记录条数限制
      await db
        .prepare(
          `
          DELETE FROM search_history 
          WHERE username = ? AND id NOT IN (
            SELECT id FROM search_history 
            WHERE username = ? 
            ORDER BY created_at DESC 
            LIMIT ?
          )
        `
        )
        .bind(userName, userName, SEARCH_HISTORY_LIMIT)
        .run();
    } catch (err) {
      console.error('Failed to add search history:', err);
      throw err;
    }
  }

  async deleteSearchHistory(userName: string, keyword?: string): Promise<void> {
    try {
      const db = await this.getDatabase();
      if (keyword) {
        await db
          .prepare(
            'DELETE FROM search_history WHERE username = ? AND keyword = ?'
          )
          .bind(userName, keyword)
          .run();
      } else {
        await db
          .prepare('DELETE FROM search_history WHERE username = ?')
          .bind(userName)
          .run();
      }
    } catch (err) {
      console.error('Failed to delete search history:', err);
      throw err;
    }
  }

  // 用户列表
  async getAllUsers(): Promise<string[]> {
    try {
      const db = await this.getDatabase();
      const result = await db
        .prepare('SELECT username FROM users ORDER BY created_at ASC')
        .all<{ username: string }>();

      return result.results.map((row) => row.username);
    } catch (err) {
      console.error('Failed to get all users:', err);
      throw err;
    }
  }

  // 管理员配置相关
  async getAdminConfig(): Promise<AdminConfig | null> {
    try {
      const db = await this.getDatabase();
      const result = await db
        .prepare('SELECT config FROM admin_config WHERE id = 1')
        .first<{ config: string }>();

      if (!result) return null;

      return JSON.parse(result.config) as AdminConfig;
    } catch (err) {
      console.error('Failed to get admin config:', err);
      throw err;
    }
  }

  async setAdminConfig(config: AdminConfig): Promise<void> {
    try {
      const db = await this.getDatabase();
      await db
        .prepare(
          'INSERT OR REPLACE INTO admin_config (id, config) VALUES (1, ?)'
        )
        .bind(JSON.stringify(config))
        .run();
    } catch (err) {
      console.error('Failed to set admin config:', err);
      throw err;
    }
  }

  // ---------- 跳过片头片尾配置 ----------
  async getSkipConfig(
    userName: string,
    source: string,
    id: string
  ): Promise<SkipConfig | null> {
    try {
      const db = await this.getDatabase();
      const result = await db
        .prepare(
          'SELECT * FROM skip_configs WHERE username = ? AND source = ? AND id_video = ?'
        )
        .bind(userName, source, id)
        .first<any>();

      if (!result) return null;

      return {
        enable: Boolean(result.enable),
        intro_time: result.intro_time,
        outro_time: result.outro_time,
      };
    } catch (err) {
      console.error('Failed to get skip config:', err);
      throw err;
    }
  }

  async setSkipConfig(
    userName: string,
    source: string,
    id: string,
    config: SkipConfig
  ): Promise<void> {
    try {
      const db = await this.getDatabase();
      await db
        .prepare(
          `
          INSERT OR REPLACE INTO skip_configs 
          (username, source, id_video, enable, intro_time, outro_time)
          VALUES (?, ?, ?, ?, ?, ?)
        `
        )
        .bind(
          userName,
          source,
          id,
          config.enable ? 1 : 0,
          config.intro_time,
          config.outro_time
        )
        .run();
    } catch (err) {
      console.error('Failed to set skip config:', err);
      throw err;
    }
  }

  async deleteSkipConfig(
    userName: string,
    source: string,
    id: string
  ): Promise<void> {
    try {
      const db = await this.getDatabase();
      await db
        .prepare(
          'DELETE FROM skip_configs WHERE username = ? AND source = ? AND id_video = ?'
        )
        .bind(userName, source, id)
        .run();
    } catch (err) {
      console.error('Failed to delete skip config:', err);
      throw err;
    }
  }

  async getAllSkipConfigs(
    userName: string
  ): Promise<{ [key: string]: SkipConfig }> {
    try {
      const db = await this.getDatabase();
      const result = await db
        .prepare(
          'SELECT source, id_video, enable, intro_time, outro_time FROM skip_configs WHERE username = ?'
        )
        .bind(userName)
        .all<any>();

      const configs: { [key: string]: SkipConfig } = {};

      result.results.forEach((row) => {
        const key = `${row.source}+${row.id_video}`;
        configs[key] = {
          enable: Boolean(row.enable),
          intro_time: row.intro_time,
          outro_time: row.outro_time,
        };
      });

      return configs;
    } catch (err) {
      console.error('Failed to get all skip configs:', err);
      throw err;
    }
  }

  // ---------- 基建表（配置历史 / 测活）：懒建表，幂等 ----------
  private infraTablesReady: Promise<void> | null = null;

  private async ensureInfraTables(): Promise<void> {
    if (!this.infraTablesReady) {
      this.infraTablesReady = (async () => {
        const db = await this.getDatabase();
        const ddls = [
          `CREATE TABLE IF NOT EXISTS admin_config_history (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            config TEXT NOT NULL,
            reason TEXT NOT NULL DEFAULT '',
            created_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
          )`,
          `CREATE TABLE IF NOT EXISTS source_health (
            key TEXT PRIMARY KEY,
            status TEXT NOT NULL,
            search_ok INTEGER NOT NULL DEFAULT 0,
            search_ms INTEGER,
            play_ok INTEGER,
            play_ms INTEGER,
            fail_rounds INTEGER NOT NULL DEFAULT 0,
            last_checked_at INTEGER NOT NULL DEFAULT 0,
            last_error TEXT NOT NULL DEFAULT '',
            sample_title TEXT
          )`,
          `CREATE TABLE IF NOT EXISTS live_channel_health (
            url TEXT PRIMARY KEY,
            name TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL,
            verified INTEGER NOT NULL DEFAULT 0,
            fail_rounds INTEGER NOT NULL DEFAULT 0,
            last_checked_at INTEGER NOT NULL DEFAULT 0,
            last_error TEXT NOT NULL DEFAULT ''
          )`,
          `CREATE TABLE IF NOT EXISTS health_state (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
          )`,
        ];
        for (const sql of ddls) {
          await db.prepare(sql).run();
        }
      })();
    }
    return this.infraTablesReady;
  }

  // ---------- 下载任务镜像（第 3 批 卡 5/11）：懒建表，幂等 ----------
  // 主状态在 Mac 伴随服务，D1 只存镜像（PLAN 共享架构 4）。表名
  // download_tasks 与第 2 批 user_media_sources / follows 不冲突；
  // 懒建表 IF NOT EXISTS，无迁移编号占用。
  private downloadTablesReady: Promise<void> | null = null;

  private async ensureDownloadTables(): Promise<void> {
    if (!this.downloadTablesReady) {
      this.downloadTablesReady = (async () => {
        const db = await this.getDatabase();
        await db
          .prepare(
            `CREATE TABLE IF NOT EXISTS download_tasks (
              id TEXT PRIMARY KEY,
              username TEXT NOT NULL,
              kind TEXT NOT NULL,
              url TEXT NOT NULL,
              title TEXT NOT NULL DEFAULT '',
              status TEXT NOT NULL,
              progress_bytes INTEGER NOT NULL DEFAULT 0,
              out_path TEXT,
              error TEXT,
              created_at INTEGER NOT NULL DEFAULT 0,
              updated_at INTEGER NOT NULL DEFAULT 0
            )`
          )
          .run();
        await db
          .prepare(
            'CREATE INDEX IF NOT EXISTS idx_download_tasks_user ON download_tasks(username, created_at DESC)'
          )
          .run();
      })();
    }
    return this.downloadTablesReady;
  }

  async upsertDownloadTask(record: DownloadTaskRecord): Promise<void> {
    await this.ensureDownloadTables();
    const db = await this.getDatabase();
    await db
      .prepare(
        `INSERT INTO download_tasks (id, username, kind, url, title, status, progress_bytes, out_path, error, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET status=excluded.status, progress_bytes=excluded.progress_bytes,
           out_path=excluded.out_path, error=excluded.error, updated_at=excluded.updated_at`
      )
      .bind(
        record.id,
        record.username,
        record.kind,
        record.url,
        record.title,
        record.status,
        record.progressBytes,
        record.outPath,
        record.error,
        record.createdAt,
        record.updatedAt
      )
      .run();
  }

  async listDownloadTasks(
    username: string,
    limit = 100
  ): Promise<DownloadTaskRecord[]> {
    await this.ensureDownloadTables();
    const db = await this.getDatabase();
    const result = await db
      .prepare(
        'SELECT * FROM download_tasks WHERE username = ? ORDER BY created_at DESC LIMIT ?'
      )
      .bind(username, limit)
      .all<any>();
    return result.results.map((row: any) => ({
      id: row.id,
      username: row.username,
      kind: row.kind,
      url: row.url,
      title: row.title,
      status: row.status,
      progressBytes: row.progress_bytes || 0,
      outPath: row.out_path ?? null,
      error: row.error ?? null,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  }

  async getDownloadTask(
    username: string,
    id: string
  ): Promise<DownloadTaskRecord | null> {
    await this.ensureDownloadTables();
    const db = await this.getDatabase();
    const row = await db
      .prepare('SELECT * FROM download_tasks WHERE username = ? AND id = ?')
      .bind(username, id)
      .first<any>();
    if (!row) return null;
    return {
      id: row.id,
      username: row.username,
      kind: row.kind,
      url: row.url,
      title: row.title,
      status: row.status,
      progressBytes: row.progress_bytes || 0,
      outPath: row.out_path ?? null,
      error: row.error ?? null,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  /**
   * 删除一条镜像行。磁力存量镜像补发（engine_pending → 伴随任务）
   * 时用：新行以伴随任务 id 落盘后删旧行，避免同一任务双份展示。
   */
  async deleteDownloadTask(username: string, id: string): Promise<void> {
    await this.ensureDownloadTables();
    const db = await this.getDatabase();
    await db
      .prepare('DELETE FROM download_tasks WHERE username = ? AND id = ?')
      .bind(username, id)
      .run();
  }

  // ---------- 管理员配置历史（订阅覆盖前备份 / 一键回滚） ----------
  async addAdminConfigHistory(
    configJson: string,
    reason: string
  ): Promise<void> {
    await this.ensureInfraTables();
    const db = await this.getDatabase();
    await db
      .prepare('INSERT INTO admin_config_history (config, reason) VALUES (?, ?)')
      .bind(configJson, reason)
      .run();
    // 只保留最近 20 份历史，防止表无限增长
    await db
      .prepare(
        'DELETE FROM admin_config_history WHERE id NOT IN (SELECT id FROM admin_config_history ORDER BY id DESC LIMIT 20)'
      )
      .run();
  }

  async listAdminConfigHistory(
    limit = 20
  ): Promise<AdminConfigHistoryEntry[]> {
    await this.ensureInfraTables();
    const db = await this.getDatabase();
    const result = await db
      .prepare(
        'SELECT id, reason, created_at, length(config) AS size FROM admin_config_history ORDER BY id DESC LIMIT ?'
      )
      .bind(limit)
      .all<any>();
    return result.results.map((row: any) => ({
      id: row.id,
      reason: row.reason,
      createdAt: row.created_at * 1000,
      size: row.size,
    }));
  }

  async getAdminConfigHistory(id: number): Promise<string | null> {
    await this.ensureInfraTables();
    const db = await this.getDatabase();
    const result = await db
      .prepare('SELECT config FROM admin_config_history WHERE id = ?')
      .bind(id)
      .first<{ config: string }>();
    return result?.config ?? null;
  }

  // ---------- 点播源测活 ----------
  async getAllSourceHealth(): Promise<SourceHealthRecord[]> {
    await this.ensureInfraTables();
    const db = await this.getDatabase();
    const result = await db
      .prepare('SELECT * FROM source_health')
      .all<any>();
    return result.results.map((row: any) => ({
      key: row.key,
      status: row.status,
      searchOk: Boolean(row.search_ok),
      searchMs: row.search_ms,
      playOk: row.play_ok === null ? null : Boolean(row.play_ok),
      playMs: row.play_ms,
      failRounds: row.fail_rounds,
      lastCheckedAt: row.last_checked_at,
      lastError: row.last_error || '',
      sampleTitle: row.sample_title || undefined,
    }));
  }

  async getSourceHealthMap(): Promise<Record<string, SourceHealthRecord>> {
    const all = await this.getAllSourceHealth();
    const map: Record<string, SourceHealthRecord> = {};
    for (const r of all) map[r.key] = r;
    return map;
  }

  async setSourceHealth(record: SourceHealthRecord): Promise<void> {
    await this.ensureInfraTables();
    const db = await this.getDatabase();
    await db
      .prepare(
        `INSERT OR REPLACE INTO source_health
         (key, status, search_ok, search_ms, play_ok, play_ms, fail_rounds, last_checked_at, last_error, sample_title)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        record.key,
        record.status,
        record.searchOk ? 1 : 0,
        record.searchMs,
        record.playOk === null ? null : record.playOk ? 1 : 0,
        record.playMs,
        record.failRounds,
        record.lastCheckedAt,
        record.lastError || '',
        record.sampleTitle || null
      )
      .run();
  }

  // ---------- 直播频道测活 ----------
  async getAllLiveChannelHealth(): Promise<LiveChannelHealthRecord[]> {
    await this.ensureInfraTables();
    const db = await this.getDatabase();
    const result = await db.prepare('SELECT * FROM live_channel_health').all<any>();
    return result.results.map((row: any) => ({
      url: row.url,
      name: row.name || '',
      status: row.status,
      verified: Boolean(row.verified),
      failRounds: row.fail_rounds,
      lastCheckedAt: row.last_checked_at,
      lastError: row.last_error || '',
    }));
  }

  async getLiveChannelHealthMap(): Promise<
    Record<string, LiveChannelHealthRecord>
  > {
    const all = await this.getAllLiveChannelHealth();
    const map: Record<string, LiveChannelHealthRecord> = {};
    for (const r of all) map[r.url] = r;
    return map;
  }

  async setLiveChannelHealth(record: LiveChannelHealthRecord): Promise<void> {
    await this.ensureInfraTables();
    const db = await this.getDatabase();
    await db
      .prepare(
        `INSERT OR REPLACE INTO live_channel_health
         (url, name, status, verified, fail_rounds, last_checked_at, last_error)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        record.url,
        record.name || '',
        record.status,
        record.verified ? 1 : 0,
        record.failRounds,
        record.lastCheckedAt,
        record.lastError || ''
      )
      .run();
  }

  /** 批量写入种子数据（双点实测报告）：已存在的行不覆盖（INSERT OR IGNORE） */
  async seedLiveChannelHealth(
    records: LiveChannelHealthRecord[]
  ): Promise<void> {
    if (records.length === 0) return;
    await this.ensureInfraTables();
    const db = await this.getDatabase();
    const statements = records.map((r) =>
      db
        .prepare(
          `INSERT OR IGNORE INTO live_channel_health
           (url, name, status, verified, fail_rounds, last_checked_at, last_error)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          r.url,
          r.name || '',
          r.status,
          r.verified ? 1 : 0,
          r.failRounds,
          r.lastCheckedAt,
          r.lastError || ''
        )
    );
    // D1 batch 单次条数有限，分片执行
    for (let i = 0; i < statements.length; i += 50) {
      await db.batch(statements.slice(i, i + 50));
    }
  }

  // ---------- 测活杂项状态（轮转游标、种子标记等） ----------
  async getHealthState(key: string): Promise<string | null> {
    await this.ensureInfraTables();
    const db = await this.getDatabase();
    const result = await db
      .prepare('SELECT value FROM health_state WHERE key = ?')
      .bind(key)
      .first<{ value: string }>();
    return result?.value ?? null;
  }

  async setHealthState(key: string, value: string): Promise<void> {
    await this.ensureInfraTables();
    const db = await this.getDatabase();
    await db
      .prepare('INSERT OR REPLACE INTO health_state (key, value) VALUES (?, ?)')
      .bind(key, value)
      .run();
  }

  // ---------- 第 2 批用户级表（TVBox 令牌 / 追番）：懒建表，幂等 ----------
  private batch2TablesReady: Promise<void> | null = null;

  private async ensureBatch2Tables(): Promise<void> {
    if (!this.batch2TablesReady) {
      this.batch2TablesReady = (async () => {
        const db = await this.getDatabase();
        const ddls = [
          `CREATE TABLE IF NOT EXISTS user_tvbox_tokens (
            username TEXT PRIMARY KEY,
            token TEXT NOT NULL,
            updated_at INTEGER NOT NULL DEFAULT 0
          )`,
          `CREATE UNIQUE INDEX IF NOT EXISTS idx_tvbox_token ON user_tvbox_tokens(token)`,
          `CREATE TABLE IF NOT EXISTS bangumi_follows (
            username TEXT NOT NULL,
            bangumi_id INTEGER NOT NULL,
            title TEXT NOT NULL,
            cover TEXT NOT NULL DEFAULT '',
            watched_episodes INTEGER NOT NULL DEFAULT 0,
            source_episodes INTEGER NOT NULL DEFAULT 0,
            source_key TEXT NOT NULL DEFAULT '',
            source_id TEXT NOT NULL DEFAULT '',
            updated_at INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (username, bangumi_id)
          )`,
        ];
        for (const sql of ddls) {
          await db.prepare(sql).run();
        }
      })();
    }
    return this.batch2TablesReady;
  }

  // ---------- TVBox 订阅令牌（卡 18，每用户一个，可重新生成即吊销） ----------
  async getTvBoxToken(userName: string): Promise<string | null> {
    await this.ensureBatch2Tables();
    const db = await this.getDatabase();
    const result = await db
      .prepare('SELECT token FROM user_tvbox_tokens WHERE username = ?')
      .bind(userName)
      .first<{ token: string }>();
    return result?.token ?? null;
  }

  async setTvBoxToken(userName: string, token: string): Promise<void> {
    await this.ensureBatch2Tables();
    const db = await this.getDatabase();
    await db
      .prepare(
        'INSERT OR REPLACE INTO user_tvbox_tokens (username, token, updated_at) VALUES (?, ?, ?)'
      )
      .bind(userName, token, Date.now())
      .run();
  }

  async deleteTvBoxToken(userName: string): Promise<void> {
    await this.ensureBatch2Tables();
    const db = await this.getDatabase();
    await db
      .prepare('DELETE FROM user_tvbox_tokens WHERE username = ?')
      .bind(userName)
      .run();
  }

  async getUserByTvBoxToken(token: string): Promise<string | null> {
    await this.ensureBatch2Tables();
    const db = await this.getDatabase();
    const result = await db
      .prepare('SELECT username FROM user_tvbox_tokens WHERE token = ?')
      .bind(token)
      .first<{ username: string }>();
    return result?.username ?? null;
  }

  // ---------- 我的追番（卡 3） ----------
  private rowToFollow(row: any): BangumiFollow {
    return {
      bangumi_id: row.bangumi_id,
      title: row.title,
      cover: row.cover || '',
      watched_episodes: row.watched_episodes,
      source_episodes: row.source_episodes,
      source_key: row.source_key || '',
      source_id: row.source_id || '',
      has_update: row.source_episodes > row.watched_episodes,
      updated_at: row.updated_at,
    };
  }

  async getAllFollows(userName: string): Promise<BangumiFollow[]> {
    await this.ensureBatch2Tables();
    const db = await this.getDatabase();
    const result = await db
      .prepare(
        'SELECT * FROM bangumi_follows WHERE username = ? ORDER BY updated_at DESC'
      )
      .bind(userName)
      .all<any>();
    return result.results.map((row: any) => this.rowToFollow(row));
  }

  async getFollow(
    userName: string,
    bangumiId: number
  ): Promise<BangumiFollow | null> {
    await this.ensureBatch2Tables();
    const db = await this.getDatabase();
    const result = await db
      .prepare(
        'SELECT * FROM bangumi_follows WHERE username = ? AND bangumi_id = ?'
      )
      .bind(userName, bangumiId)
      .first<any>();
    return result ? this.rowToFollow(result) : null;
  }

  async upsertFollow(
    userName: string,
    follow: Omit<BangumiFollow, 'has_update'>
  ): Promise<void> {
    await this.ensureBatch2Tables();
    const db = await this.getDatabase();
    await db
      .prepare(
        `INSERT OR REPLACE INTO bangumi_follows
         (username, bangumi_id, title, cover, watched_episodes, source_episodes, source_key, source_id, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        userName,
        follow.bangumi_id,
        follow.title,
        follow.cover || '',
        follow.watched_episodes,
        follow.source_episodes,
        follow.source_key || '',
        follow.source_id || '',
        follow.updated_at
      )
      .run();
  }

  async deleteFollow(userName: string, bangumiId: number): Promise<void> {
    await this.ensureBatch2Tables();
    const db = await this.getDatabase();
    await db
      .prepare(
        'DELETE FROM bangumi_follows WHERE username = ? AND bangumi_id = ?'
      )
      .bind(userName, bangumiId)
      .run();
  }

  /** 全用户追番清单（外部 cron 检测新集时用），带 username */
  async getAllFollowsAllUsers(): Promise<
    (BangumiFollow & { username: string })[]
  > {
    await this.ensureBatch2Tables();
    const db = await this.getDatabase();
    const result = await db
      .prepare('SELECT * FROM bangumi_follows')
      .all<any>();
    return result.results.map((row: any) => ({
      ...this.rowToFollow(row),
      username: row.username,
    }));
  }
}
