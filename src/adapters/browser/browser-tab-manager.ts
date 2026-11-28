import { ErrorCode } from '../../domain/enums';
import { isAllowedFacebookHostname, normalizeFacebookUrl } from '../../domain/rules/link-rules';

export interface ManagedTabInfo {
  id: number;
  url?: string;
  status?: string;
}

export interface BrowserTabsApi {
  query(queryInfo: { active?: boolean; currentWindow?: boolean; url?: string | string[] }): Promise<ManagedTabInfo[]>;
  get(tabId: number): Promise<ManagedTabInfo | undefined>;
  create(createProperties: { url: string; active?: boolean }): Promise<ManagedTabInfo>;
  update(tabId: number, updateProperties: { url?: string; active?: boolean }): Promise<ManagedTabInfo>;
}

export class ChromeBrowserTabsApi implements BrowserTabsApi {
  async query(queryInfo: { active?: boolean; currentWindow?: boolean; url?: string | string[] }): Promise<ManagedTabInfo[]> {
    const tabs = await chrome.tabs.query(queryInfo);
    return tabs
      .filter((t): t is chrome.tabs.Tab & { id: number } => typeof t.id === 'number')
      .map((t) => ({ id: t.id, url: t.url, status: t.status }));
  }

  async get(tabId: number): Promise<ManagedTabInfo | undefined> {
    try {
      const tab = await chrome.tabs.get(tabId);
      if (typeof tab.id !== 'number') return undefined;
      return { id: tab.id, url: tab.url, status: tab.status };
    } catch {
      return undefined;
    }
  }

  async create(createProperties: { url: string; active?: boolean }): Promise<ManagedTabInfo> {
    const tab = await chrome.tabs.create(createProperties);
    if (typeof tab.id !== 'number') {
      throw new Error('Không tạo được tab trình duyệt mới.');
    }
    return { id: tab.id, url: tab.url, status: tab.status };
  }

  async update(tabId: number, updateProperties: { url?: string; active?: boolean }): Promise<ManagedTabInfo> {
    const tab = await chrome.tabs.update(tabId, updateProperties);
    if (!tab || typeof tab.id !== 'number') {
      throw new Error(`Không thể điều hướng tab #${tabId}.`);
    }
    return { id: tab.id, url: tab.url, status: tab.status };
  }
}

/**
 * Manages a single reusable Extension-owned Facebook tab.
 * - Never closes user-opened tabs.
 * - Never modifies unrelated tabs.
 * - Never opens multiple scan tabs simultaneously.
 * - Validates hostnames strictly before navigation.
 */
export class BrowserTabManager {
  private managedTabId: number | undefined;

  constructor(private readonly tabsApi: BrowserTabsApi = new ChromeBrowserTabsApi()) {}

  getManagedTabId(): number | undefined {
    return this.managedTabId;
  }

  restoreManagedTabId(tabId: number | undefined): void {
    this.managedTabId = tabId;
  }

  async findActiveFacebookTab(): Promise<ManagedTabInfo | null> {
    const activeTabs = await this.tabsApi.query({ active: true, currentWindow: true });
    for (const tab of activeTabs) {
      if (tab.url && this.isSafeFacebookUrl(tab.url)) {
        return tab;
      }
    }
    return null;
  }

  async ensureManagedTabForUrl(targetUrl: string, makeActive = true): Promise<ManagedTabInfo> {
    if (!this.isSafeFacebookUrl(targetUrl)) {
      throw Object.assign(new Error('Từ chối mở URL không thuộc domain Facebook hợp lệ.'), {
        code: ErrorCode.INVALID_URL,
      });
    }

    // Reuse existing managed tab if it is still open
    if (this.managedTabId !== undefined) {
      const existing = await this.tabsApi.get(this.managedTabId);
      if (existing) {
        // If already on the exact target URL, just focus it without forcing a full reload
        if (existing.url && this.areSameCanonicalFacebookUrl(existing.url, targetUrl)) {
          return this.tabsApi.update(existing.id, { active: makeActive });
        }
        const updated = await this.tabsApi.update(existing.id, {
          url: targetUrl,
          active: makeActive,
        });
        return updated;
      }
      // Tab was closed by user — reset link before creating a fresh managed tab
      this.managedTabId = undefined;
    }

    const created = await this.tabsApi.create({ url: targetUrl, active: makeActive });
    this.managedTabId = created.id;
    return created;
  }

  async verifyManagedTabStillValid(expectedHostOnly = true): Promise<{
    ok: boolean;
    tab?: ManagedTabInfo;
    errorCode?: ErrorCode;
  }> {
    if (this.managedTabId === undefined) {
      return { ok: false, errorCode: ErrorCode.TAB_CLOSED };
    }
    const tab = await this.tabsApi.get(this.managedTabId);
    if (!tab) {
      this.managedTabId = undefined;
      return { ok: false, errorCode: ErrorCode.TAB_CLOSED };
    }
    if (expectedHostOnly && (!tab.url || !this.isSafeFacebookUrl(tab.url))) {
      return { ok: false, tab, errorCode: ErrorCode.TAB_NAVIGATION_CHANGED };
    }
    return { ok: true, tab };
  }

  async waitForTabComplete(
    tabId: number,
    timeoutMs = 15_000,
    pollIntervalMs = 250,
    expectedUrl?: string,
  ): Promise<ManagedTabInfo> {
    const deadline = Date.now() + timeoutMs;
    const expectedNorm = expectedUrl ? normalizeFacebookUrl(expectedUrl) : null;
    let sawLoading = false;

    while (Date.now() < deadline) {
      const tab = await this.tabsApi.get(tabId);
      if (!tab) {
        throw Object.assign(new Error('Tab Facebook đã bị đóng trong lúc đang tải.'), {
          code: ErrorCode.TAB_CLOSED,
        });
      }
      if (tab.status === 'loading') {
        sawLoading = true;
      }
      if (tab.status === 'complete') {
        // Avoid race condition where tabs.get() returns previous page's 'complete' right after tabs.update()
        if (!expectedNorm || !expectedNorm.ok || sawLoading) {
          return tab;
        }
        if (tab.url && this.areSameCanonicalFacebookUrl(tab.url, expectedNorm.normalizedUrl)) {
          return tab;
        }
      }
      await new Promise((r) => setTimeout(r, pollIntervalMs));
    }
    throw Object.assign(new Error('Hết thời gian chờ tab Facebook tải xong.'), {
      code: ErrorCode.MESSAGE_TIMEOUT,
    });
  }

  private areSameCanonicalFacebookUrl(urlA: string, urlB: string): boolean {
    const normA = normalizeFacebookUrl(urlA);
    const normB = normalizeFacebookUrl(urlB);
    if (!normA.ok || !normB.ok) return urlA === urlB;
    return normA.canonicalKey === normB.canonicalKey;
  }

  isSafeFacebookUrl(rawUrl: string): boolean {
    try {
      const parsed = new URL(rawUrl);
      return parsed.protocol === 'https:' && isAllowedFacebookHostname(parsed.hostname);
    } catch {
      return false;
    }
  }
}
