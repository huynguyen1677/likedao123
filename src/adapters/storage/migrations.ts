import { DEFAULT_SETTINGS, STORAGE_KEYS, STORAGE_SCHEMA_VERSION } from '../../constants';
import { ExtensionSettingsSchema } from '../../domain/schemas';
import type { StorageAdapter } from './storage-adapter';

export interface MigrationReport {
  fromVersion: number;
  toVersion: number;
  migrated: boolean;
}

/**
 * Sequential, idempotent storage schema migration pipeline (ADR-003).
 */
export async function migrateStorage(adapter: StorageAdapter): Promise<MigrationReport> {
  const versionData = await adapter.get<number>(STORAGE_KEYS.SCHEMA_VERSION);
  const currentVersion =
    typeof versionData[STORAGE_KEYS.SCHEMA_VERSION] === 'number'
      ? versionData[STORAGE_KEYS.SCHEMA_VERSION]!
      : 0;

  if (currentVersion >= STORAGE_SCHEMA_VERSION) {
    return {
      fromVersion: currentVersion,
      toVersion: currentVersion,
      migrated: false,
    };
  }

  let version = currentVersion;

  // Migration v0 -> v1: normalize legacy or partial settings, initialize history & logs
  if (version < 1) {
    const raw = await adapter.get<unknown>([
      STORAGE_KEYS.SETTINGS,
      STORAGE_KEYS.HISTORY,
      STORAGE_KEYS.LOGS,
      'settings', // legacy unprefixed key if any
    ]);

    const candidateSettings = raw[STORAGE_KEYS.SETTINGS] ?? raw['settings'];
    const mergedSettings = {
      ...DEFAULT_SETTINGS,
      ...(typeof candidateSettings === 'object' && candidateSettings !== null
        ? (candidateSettings as Record<string, unknown>)
        : {}),
    };
    const parsedSettings = ExtensionSettingsSchema.safeParse(mergedSettings);

    const history = Array.isArray(raw[STORAGE_KEYS.HISTORY]) ? raw[STORAGE_KEYS.HISTORY] : [];
    const logs = Array.isArray(raw[STORAGE_KEYS.LOGS]) ? raw[STORAGE_KEYS.LOGS] : [];

    await adapter.set({
      [STORAGE_KEYS.SETTINGS]: parsedSettings.success ? parsedSettings.data : DEFAULT_SETTINGS,
      [STORAGE_KEYS.HISTORY]: history,
      [STORAGE_KEYS.LOGS]: logs,
      [STORAGE_KEYS.SCHEMA_VERSION]: 1,
    });

    if (raw['settings'] !== undefined) {
      await adapter.remove('settings');
    }

    version = 1;
  }

  return {
    fromVersion: currentVersion,
    toVersion: version,
    migrated: version !== currentVersion,
  };
}
