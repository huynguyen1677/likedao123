import { create } from 'zustand';
import { DEFAULT_SETTINGS, STORAGE_KEYS } from '../constants';
import type {
  ExtensionSettings,
  FacebookPost,
  HistoryRecord,
  ScanTask,
} from '../domain/entities';
import { ErrorCode } from '../domain/enums';
import {
  buildDateRangeConfig,
  getFirstDayOfMonthString,
  getTodayDateString,
} from '../domain/rules/date-rules';
import { sendRuntimeMessage } from '../services/messaging/contracts';
import { StorageService } from '../services/storage/storage-service';

export type AppScreen = 'dashboard' | 'progress' | 'posts' | 'history' | 'settings';

export type ConnectionState = 'checking' | 'connected' | 'disconnected' | 'login_required' | 'restricted';

export interface ToastNotice {
  id: string;
  kind: 'info' | 'success' | 'warning' | 'error';
  message: string;
}

export interface AppState {
  screen: AppScreen;
  initialized: boolean;
  loading: boolean;
  connectionState: ConnectionState;
  connectedPageName?: string;

  // Draft Dashboard Inputs
  rawLinks: string;
  startDate: string;
  endDate: string;

  // Core synced data
  settings: ExtensionSettings;
  activeTask: ScanTask | null;
  history: HistoryRecord[];
  notice: ToastNotice | null;

  // Actions
  setScreen: (screen: AppScreen) => void;
  setRawLinks: (raw: string) => void;
  setStartDate: (date: string) => void;
  setEndDate: (date: string) => void;
  showNotice: (kind: ToastNotice['kind'], message: string) => void;
  clearNotice: () => void;

  hydrate: (storage?: StorageService) => Promise<void>;
  checkConnection: () => Promise<void>;
  startScanTask: () => Promise<boolean>;
  pauseTask: () => Promise<void>;
  resumeTask: () => Promise<void>;
  cancelTask: () => Promise<void>;
  retryFanpage: (fanpageId: string) => Promise<void>;
  clearCompletedTask: () => Promise<void>;

  openPostInTab: (url: string) => Promise<void>;
  reviewPost: (postId: string) => Promise<{ canProceed: boolean; post?: FacebookPost; reason?: string }>;
  confirmLikePost: (postId: string) => Promise<{ verified: boolean; reason?: string }>;
  skipPost: (postId: string) => Promise<void>;

  updateSettings: (patch: Partial<ExtensionSettings>) => Promise<void>;
  resetSettings: () => Promise<void>;
  deleteHistoryItem: (recordId: string) => Promise<void>;
  clearHistory: () => Promise<void>;
  rerunFromHistory: (record: HistoryRecord) => void;
  clearAllExtensionData: () => Promise<void>;
}

const defaultStorage = new StorageService();
let unsubscribeStorage: (() => void) | null = null;

export const useAppStore = create<AppState>((set, get) => ({
  screen: 'dashboard',
  initialized: false,
  loading: false,
  connectionState: 'checking',

  rawLinks: '',
  startDate: getFirstDayOfMonthString(DEFAULT_SETTINGS.timezone),
  endDate: getTodayDateString(DEFAULT_SETTINGS.timezone),

  settings: DEFAULT_SETTINGS,
  activeTask: null,
  history: [],
  notice: null,

  setScreen: (screen) => set({ screen }),
  setRawLinks: (rawLinks) => set({ rawLinks }),
  setStartDate: (startDate) => set({ startDate }),
  setEndDate: (endDate) => set({ endDate }),
  showNotice: (kind, message) => set({ notice: { id: String(Date.now()), kind, message } }),
  clearNotice: () => set({ notice: null }),

  hydrate: async (storage = defaultStorage) => {
    set({ loading: true });
    try {
      const [settings, activeTask, history] = await Promise.all([
        storage.getSettings(),
        storage.getActiveTask(),
        storage.getHistory(),
      ]);

      set({
        settings,
        activeTask,
        history,
        startDate: getFirstDayOfMonthString(settings.timezone),
        endDate: getTodayDateString(settings.timezone),
        initialized: true,
        loading: false,
      });

      // Keep UI live-synced with background checkpoints
      if (!unsubscribeStorage) {
        unsubscribeStorage = storage.onStorageChanged((changes) => {
          const activeTaskChange = changes[STORAGE_KEYS.ACTIVE_TASK];
          if (activeTaskChange) {
            const nextTask = (activeTaskChange.newValue as ScanTask | null) ?? null;
            set({ activeTask: nextTask });
          }
          const historyChange = changes[STORAGE_KEYS.HISTORY];
          if (historyChange) {
            const nextHistory = (historyChange.newValue as HistoryRecord[]) ?? [];
            set({ history: nextHistory });
          }
          const settingsChange = changes[STORAGE_KEYS.SETTINGS];
          if (settingsChange) {
            const nextSettings = settingsChange.newValue as ExtensionSettings | undefined;
            if (nextSettings) set({ settings: nextSettings });
          }
        });
      }
    } catch {
      set({ initialized: true, loading: false });
    }
  },

  checkConnection: async () => {
    set({ connectionState: 'checking' });
    const res = await sendRuntimeMessage<'SESSION_CHECK', {
      connected: boolean;
      isAuthenticated: boolean;
      hasPlatformRestriction?: boolean;
      hasFacebookTab: boolean;
      pageName?: string;
      errorCode?: ErrorCode;
    }>('SESSION_CHECK', {});

    if (!res.ok || !res.data) {
      set({ connectionState: 'disconnected', connectedPageName: undefined });
      return;
    }

    if (res.data.hasPlatformRestriction || res.data.errorCode === ErrorCode.PLATFORM_RESTRICTION) {
      set({ connectionState: 'restricted', connectedPageName: undefined });
      return;
    }

    if (!res.data.hasFacebookTab) {
      set({ connectionState: 'disconnected', connectedPageName: undefined });
      return;
    }

    if (!res.data.isAuthenticated) {
      set({ connectionState: 'login_required', connectedPageName: undefined });
      return;
    }

    set({ connectionState: 'connected', connectedPageName: res.data.pageName });
  },

  startScanTask: async () => {
    const { rawLinks, startDate, endDate, settings } = get();
    try {
      const dateRange = buildDateRangeConfig(startDate, endDate, settings.timezone);
      const res = await sendRuntimeMessage<'TASK_START', ScanTask>('TASK_START', {
        rawLinks,
        dateRange,
      });
      if (!res.ok || !res.data) {
        get().showNotice('error', res.error?.message ?? 'Không thể khởi tạo tác vụ quét.');
        return false;
      }
      set({ activeTask: res.data, screen: 'progress' });
      get().showNotice('success', 'Đã bắt đầu tác vụ quét Fanpage.');
      return true;
    } catch (err) {
      get().showNotice('error', err instanceof Error ? err.message : 'Khoảng thời gian không hợp lệ.');
      return false;
    }
  },

  pauseTask: async () => {
    const res = await sendRuntimeMessage<'TASK_PAUSE', ScanTask | null>('TASK_PAUSE', {});
    if (res.ok) set({ activeTask: res.data ?? get().activeTask });
    else get().showNotice('error', res.error?.message ?? 'Không thể tạm dừng tác vụ.');
  },

  resumeTask: async () => {
    const res = await sendRuntimeMessage<'TASK_RESUME', ScanTask | null>('TASK_RESUME', {});
    if (res.ok) set({ activeTask: res.data ?? get().activeTask });
    else get().showNotice('error', res.error?.message ?? 'Không thể tiếp tục tác vụ.');
  },

  cancelTask: async () => {
    const res = await sendRuntimeMessage<'TASK_CANCEL', ScanTask | null>('TASK_CANCEL', {});
    if (res.ok) {
      set({ activeTask: res.data ?? get().activeTask });
      get().showNotice('info', 'Đã hủy tác vụ.');
    } else {
      get().showNotice('error', res.error?.message ?? 'Không thể hủy tác vụ.');
    }
  },

  retryFanpage: async (fanpageId: string) => {
    const res = await sendRuntimeMessage<'TASK_RETRY_FANPAGE', ScanTask | null>(
      'TASK_RETRY_FANPAGE',
      { fanpageId },
    );
    if (res.ok) {
      set({ activeTask: res.data ?? get().activeTask });
      get().showNotice('info', 'Đang thử lại Fanpage.');
    } else {
      get().showNotice('error', res.error?.message ?? 'Không thể thử lại Fanpage.');
    }
  },

  clearCompletedTask: async () => {
    const res = await sendRuntimeMessage<'TASK_CLEAR', null>('TASK_CLEAR', {});
    if (res.ok) {
      set({ activeTask: null });
    } else {
      get().showNotice('error', res.error?.message ?? 'Không thể đóng tác vụ.');
    }
  },

  openPostInTab: async (url: string) => {
    const res = await sendRuntimeMessage('POST_OPEN_IN_TAB', { url });
    if (!res.ok) {
      get().showNotice('error', res.error?.message ?? 'Không thể mở đường dẫn bài viết.');
    }
  },

  reviewPost: async (postId: string) => {
    const res = await sendRuntimeMessage<
      'POST_REVIEW_REQUEST',
      { canProceed: boolean; post: FacebookPost; reason?: string }
    >('POST_REVIEW_REQUEST', { postId });

    if (!res.ok || !res.data) {
      const msg = res.error?.message ?? 'Không thể kiểm tra lại trạng thái bài viết.';
      get().showNotice('error', msg);
      return { canProceed: false, reason: msg };
    }

    // Refresh active task
    const taskRes = await sendRuntimeMessage<'TASK_GET_STATE', ScanTask | null>('TASK_GET_STATE', {});
    if (taskRes.ok && taskRes.data) set({ activeTask: taskRes.data });

    if (!res.data.canProceed && res.data.reason) {
      get().showNotice('warning', res.data.reason);
    }
    return res.data;
  },

  confirmLikePost: async (postId: string) => {
    const res = await sendRuntimeMessage<
      'POST_CONFIRM_LIKE',
      { post: FacebookPost; verified: boolean; reason?: string }
    >('POST_CONFIRM_LIKE', { postId, userConfirmed: true });

    const taskRes = await sendRuntimeMessage<'TASK_GET_STATE', ScanTask | null>('TASK_GET_STATE', {});
    if (taskRes.ok && taskRes.data) set({ activeTask: taskRes.data });

    if (!res.ok || !res.data) {
      const msg = res.error?.message ?? 'Không thể xác nhận Like bài viết.';
      get().showNotice('error', msg);
      return { verified: false, reason: msg };
    }

    if (res.data.verified) {
      get().showNotice('success', 'Đã xác minh trạng thái Like thành công.');
    } else {
      get().showNotice(
        'warning',
        res.data.reason ?? 'Chưa xác minh được trạng thái Like thực tế (UNKNOWN_RESULT).',
      );
    }
    return { verified: res.data.verified, reason: res.data.reason };
  },

  skipPost: async (postId: string) => {
    const res = await sendRuntimeMessage<'POST_SKIP', ScanTask | null>('POST_SKIP', { postId });
    if (res.ok && res.data) {
      set({ activeTask: res.data });
      get().showNotice('info', 'Đã bỏ qua bài viết.');
    } else {
      get().showNotice('error', res.error?.message ?? 'Không thể bỏ qua bài viết.');
    }
  },

  updateSettings: async (patch: Partial<ExtensionSettings>) => {
    const next = { ...get().settings, ...patch };
    const saved = await defaultStorage.saveSettings(next);
    const history = await defaultStorage.getHistory();
    set({ settings: saved, history });
  },

  resetSettings: async () => {
    const saved = await defaultStorage.resetSettings();
    set({ settings: saved });
    get().showNotice('success', 'Đã khôi phục cài đặt mặc định.');
  },

  deleteHistoryItem: async (recordId: string) => {
    const next = await defaultStorage.deleteHistoryRecord(recordId);
    set({ history: next });
  },

  clearHistory: async () => {
    await defaultStorage.clearHistory();
    set({ history: [] });
    get().showNotice('info', 'Đã xóa toàn bộ lịch sử.');
  },

  rerunFromHistory: (record: HistoryRecord) => {
    set({
      rawLinks: record.fanpageUrls.join('\n'),
      startDate: record.dateRange.startDate,
      endDate: record.dateRange.endDate,
      screen: 'dashboard',
    });
    get().showNotice('info', 'Đã nạp cấu hình từ lịch sử vào Trang chủ.');
  },

  clearAllExtensionData: async () => {
    await defaultStorage.clearAllExtensionData();
    set({
      settings: DEFAULT_SETTINGS,
      activeTask: null,
      history: [],
      rawLinks: '',
      screen: 'dashboard',
    });
    get().showNotice('info', 'Đã xóa toàn bộ dữ liệu Extension.');
  },
}));
