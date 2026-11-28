import {
  DEFAULT_SETTINGS,
  MAX_LOG_ENTRIES,
  STORAGE_KEYS,
} from '../../constants';
import type {
  ExtensionSettings,
  HistoryRecord,
  LogEntry,
  ScanTask,
} from '../../domain/entities';
import {
  ExtensionSettingsSchema,
  HistoryRecordSchema,
  LogEntrySchema,
  ScanTaskSchema,
} from '../../domain/schemas';
import { migrateStorage } from '../../adapters/storage/migrations';
import {
  createDefaultStorageAdapter,
  type StorageAdapter,
} from '../../adapters/storage/storage-adapter';

export class StorageService {
  private initialized = false;

  constructor(private readonly adapter: StorageAdapter = createDefaultStorageAdapter()) {}

  async init(): Promise<void> {
    if (this.initialized) return;
    await migrateStorage(this.adapter);
    this.initialized = true;
  }

  onStorageChanged(
    listener: (changes: Record<string, { oldValue?: unknown; newValue?: unknown }>) => void,
  ): () => void {
    return this.adapter.onChanged ? this.adapter.onChanged(listener) : () => {};
  }

  async getSettings(): Promise<ExtensionSettings> {
    await this.init();
    const res = await this.adapter.get<unknown>(STORAGE_KEYS.SETTINGS);
    const parsed = ExtensionSettingsSchema.safeParse(res[STORAGE_KEYS.SETTINGS]);
    if (parsed.success) return parsed.data;
    return { ...DEFAULT_SETTINGS };
  }

  async saveSettings(settings: ExtensionSettings): Promise<ExtensionSettings> {
    await this.init();
    const validated = ExtensionSettingsSchema.parse(settings);
    await this.adapter.set({ [STORAGE_KEYS.SETTINGS]: validated });
    await this.pruneExpiredHistory(validated.historyRetentionDays);
    return validated;
  }

  async resetSettings(): Promise<ExtensionSettings> {
    return this.saveSettings({ ...DEFAULT_SETTINGS });
  }

  async exportSettingsJson(): Promise<string> {
    const settings = await this.getSettings();
    return JSON.stringify(
      {
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        settings,
      },
      null,
      2,
    );
  }

  async importSettingsJson(jsonText: string): Promise<ExtensionSettings> {
    const parsed = JSON.parse(jsonText) as unknown;
    const rawSettings =
      typeof parsed === 'object' && parsed !== null && 'settings' in parsed
        ? (parsed as { settings: unknown }).settings
        : parsed;
    const validated = ExtensionSettingsSchema.parse(rawSettings);
    return this.saveSettings(validated);
  }

  async getActiveTask(): Promise<ScanTask | null> {
    await this.init();
    const res = await this.adapter.get<unknown>(STORAGE_KEYS.ACTIVE_TASK);
    const raw = res[STORAGE_KEYS.ACTIVE_TASK];
    if (!raw) return null;
    const parsed = ScanTaskSchema.safeParse(raw);
    return parsed.success ? parsed.data : null;
  }

  async saveActiveTask(task: ScanTask | null): Promise<void> {
    await this.init();
    if (task === null) {
      await this.adapter.remove(STORAGE_KEYS.ACTIVE_TASK);
      return;
    }
    const validated = ScanTaskSchema.parse(task);
    await this.adapter.set({ [STORAGE_KEYS.ACTIVE_TASK]: validated });
  }

  async getHistory(): Promise<HistoryRecord[]> {
    await this.init();
    const res = await this.adapter.get<unknown>(STORAGE_KEYS.HISTORY);
    const rawList = res[STORAGE_KEYS.HISTORY];
    if (!Array.isArray(rawList)) return [];
    const valid: HistoryRecord[] = [];
    for (const item of rawList) {
      const parsed = HistoryRecordSchema.safeParse(item);
      if (parsed.success) valid.push(parsed.data);
    }
    return valid.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }

  async appendHistoryRecord(record: HistoryRecord): Promise<HistoryRecord[]> {
    await this.init();
    const validated = HistoryRecordSchema.parse(record);
    const settings = await this.getSettings();
    const existing = await this.getHistory();
    const filtered = existing.filter((r) => r.taskId !== validated.taskId);
    const next = this.filterByRetention([validated, ...filtered], settings.historyRetentionDays);
    await this.adapter.set({ [STORAGE_KEYS.HISTORY]: next });
    return next;
  }

  async deleteHistoryRecord(recordId: string): Promise<HistoryRecord[]> {
    await this.init();
    const existing = await this.getHistory();
    const next = existing.filter((r) => r.id !== recordId);
    await this.adapter.set({ [STORAGE_KEYS.HISTORY]: next });
    return next;
  }

  async clearHistory(): Promise<void> {
    await this.init();
    await this.adapter.set({ [STORAGE_KEYS.HISTORY]: [] });
  }

  async pruneExpiredHistory(retentionDays: number, nowMs = Date.now()): Promise<HistoryRecord[]> {
    const existing = await this.getHistory();
    const next = this.filterByRetention(existing, retentionDays, nowMs);
    if (next.length !== existing.length) {
      await this.adapter.set({ [STORAGE_KEYS.HISTORY]: next });
    }
    return next;
  }

  private filterByRetention(
    records: HistoryRecord[],
    retentionDays: number,
    nowMs = Date.now(),
  ): HistoryRecord[] {
    const cutoffMs = nowMs - retentionDays * 86_400_000;
    return records.filter((r) => {
      const ts = Date.parse(r.completedAt || r.createdAt);
      return !Number.isNaN(ts) && ts >= cutoffMs;
    });
  }

  async getLogs(): Promise<LogEntry[]> {
    await this.init();
    const res = await this.adapter.get<unknown>(STORAGE_KEYS.LOGS);
    const raw = res[STORAGE_KEYS.LOGS];
    if (!Array.isArray(raw)) return [];
    const valid: LogEntry[] = [];
    for (const item of raw) {
      const parsed = LogEntrySchema.safeParse(item);
      if (parsed.success) valid.push(parsed.data);
    }
    return valid;
  }

  async appendLog(entry: LogEntry): Promise<void> {
    await this.init();
    const logs = await this.getLogs();
    const next = [...logs, entry].slice(-MAX_LOG_ENTRIES);
    await this.adapter.set({ [STORAGE_KEYS.LOGS]: next });
  }

  async clearLogs(): Promise<void> {
    await this.init();
    await this.adapter.set({ [STORAGE_KEYS.LOGS]: [] });
  }

  async clearAllExtensionData(): Promise<void> {
    await this.adapter.clear();
    this.initialized = false;
    await this.init();
  }
}
