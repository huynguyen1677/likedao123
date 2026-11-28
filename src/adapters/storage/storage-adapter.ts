export interface StorageAdapter {
  get<T = unknown>(keys: string | string[]): Promise<Record<string, T>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
  clear(): Promise<void>;
  onChanged?(listener: (changes: Record<string, { oldValue?: unknown; newValue?: unknown }>) => void): () => void;
}

export class MemoryStorageAdapter implements StorageAdapter {
  private readonly store = new Map<string, unknown>();
  private readonly listeners = new Set<
    (changes: Record<string, { oldValue?: unknown; newValue?: unknown }>) => void
  >();

  async get<T = unknown>(keys: string | string[]): Promise<Record<string, T>> {
    const keyList = Array.isArray(keys) ? keys : [keys];
    const result: Record<string, T> = {};
    for (const k of keyList) {
      if (this.store.has(k)) {
        result[k] = structuredClone(this.store.get(k)) as T;
      }
    }
    return result;
  }

  async set(items: Record<string, unknown>): Promise<void> {
    const changes: Record<string, { oldValue?: unknown; newValue?: unknown }> = {};
    for (const [k, v] of Object.entries(items)) {
      const oldValue = this.store.get(k);
      const cloned = structuredClone(v);
      this.store.set(k, cloned);
      changes[k] = { oldValue, newValue: cloned };
    }
    for (const listener of this.listeners) {
      listener(changes);
    }
  }

  async remove(keys: string | string[]): Promise<void> {
    const keyList = Array.isArray(keys) ? keys : [keys];
    const changes: Record<string, { oldValue?: unknown; newValue?: unknown }> = {};
    for (const k of keyList) {
      if (this.store.has(k)) {
        const oldValue = this.store.get(k);
        this.store.delete(k);
        changes[k] = { oldValue, newValue: undefined };
      }
    }
    for (const listener of this.listeners) {
      listener(changes);
    }
  }

  async clear(): Promise<void> {
    this.store.clear();
  }

  onChanged(
    listener: (changes: Record<string, { oldValue?: unknown; newValue?: unknown }>) => void,
  ): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

export class ChromeStorageAdapter implements StorageAdapter {
  private get area() {
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      return chrome.storage.local;
    }
    return null;
  }

  async get<T = unknown>(keys: string | string[]): Promise<Record<string, T>> {
    const area = this.area;
    if (!area) return {};
    return (await area.get(keys)) as Record<string, T>;
  }

  async set(items: Record<string, unknown>): Promise<void> {
    const area = this.area;
    if (!area) return;
    await area.set(items);
  }

  async remove(keys: string | string[]): Promise<void> {
    const area = this.area;
    if (!area) return;
    await area.remove(keys);
  }

  async clear(): Promise<void> {
    const area = this.area;
    if (!area) return;
    await area.clear();
  }

  onChanged(
    listener: (changes: Record<string, { oldValue?: unknown; newValue?: unknown }>) => void,
  ): () => void {
    if (typeof chrome === 'undefined' || !chrome.storage?.onChanged) {
      return () => {};
    }
    const handler = (
      changes: Record<string, chrome.storage.StorageChange>,
      areaName: string,
    ) => {
      if (areaName !== 'local') return;
      listener(changes);
    };
    chrome.storage.onChanged.addListener(handler);
    return () => chrome.storage.onChanged.removeListener(handler);
  }
}

export function createDefaultStorageAdapter(): StorageAdapter {
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    return new ChromeStorageAdapter();
  }
  return new MemoryStorageAdapter();
}
