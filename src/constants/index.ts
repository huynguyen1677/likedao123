import { ErrorCode } from '../domain/enums';
import type { AppError, ExtensionSettings } from '../domain/entities';

export const APP_NAME = 'Facebook Fanpage Assistant';
export const APP_VERSION = '1.0.0';

export const DEFAULT_TIMEZONE = 'Asia/Ho_Chi_Minh';
export const DEFAULT_HISTORY_RETENTION_DAYS = 30;
export const DEFAULT_ACTION_DELAY_MS = 2000;
export const MAX_LOG_ENTRIES = 500;
export const MAX_FANPAGE_RETRIES = 2;
export const CONTENT_PREVIEW_MAX_LENGTH = 280;
export const MESSAGE_TIMEOUT_MS = 15_000;
export const STORAGE_SCHEMA_VERSION = 1;

export const STORAGE_KEYS = {
  SCHEMA_VERSION: 'ffa_schema_version',
  SETTINGS: 'ffa_settings',
  ACTIVE_TASK: 'ffa_active_task',
  HISTORY: 'ffa_history',
  LOGS: 'ffa_logs',
} as const;

export const ALLOWED_FACEBOOK_HOSTNAMES: ReadonlySet<string> = new Set([
  'facebook.com',
  'www.facebook.com',
  'm.facebook.com',
  'web.facebook.com',
]);

export const DEFAULT_SETTINGS: ExtensionSettings = {
  locale: 'vi',
  theme: 'system',
  timezone: DEFAULT_TIMEZONE,
  historyRetentionDays: DEFAULT_HISTORY_RETENTION_DAYS,
  logLevel: 'info',
  actionDelayMs: DEFAULT_ACTION_DELAY_MS,
  savedFanpages: [],
};

export const COMMON_TIMEZONES: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'Asia/Ho_Chi_Minh', label: 'Asia/Ho_Chi_Minh (GMT+7)' },
  { value: 'Asia/Bangkok', label: 'Asia/Bangkok (GMT+7)' },
  { value: 'Asia/Singapore', label: 'Asia/Singapore (GMT+8)' },
  { value: 'Asia/Tokyo', label: 'Asia/Tokyo (GMT+9)' },
  { value: 'UTC', label: 'UTC (GMT+0)' },
  { value: 'Europe/London', label: 'Europe/London' },
  { value: 'America/New_York', label: 'America/New_York' },
  { value: 'America/Los_Angeles', label: 'America/Los_Angeles' },
];

export interface ErrorCatalogItem {
  message: string;
  guidance: string;
  retryable: boolean;
}

export const ERROR_CATALOG: Record<ErrorCode, ErrorCatalogItem> = {
  [ErrorCode.INVALID_URL]: {
    message: 'Đường dẫn không hợp lệ hoặc không thuộc Facebook.',
    guidance: 'Kiểm tra lại định dạng URL (bắt đầu bằng https://www.facebook.com/...).',
    retryable: false,
  },
  [ErrorCode.UNSUPPORTED_PAGE_TYPE]: {
    message: 'Loại trang Facebook này không nằm trong phạm vi hỗ trợ (chỉ hỗ trợ Fanpage).',
    guidance: 'Sử dụng đường dẫn Facebook Fanpage hoặc bài viết thuộc Fanpage.',
    retryable: false,
  },
  [ErrorCode.PAGE_NOT_FOUND]: {
    message: 'Không tìm thấy Fanpage hoặc nội dung đã bị xóa.',
    guidance: 'Kiểm tra lại đường dẫn Fanpage trực tiếp trên trình duyệt.',
    retryable: false,
  },
  [ErrorCode.PAGE_UNAVAILABLE]: {
    message: 'Fanpage hiện không khả dụng hoặc bị giới hạn hiển thị.',
    guidance: 'Mở trang trực tiếp trên Facebook để kiểm tra quyền truy cập.',
    retryable: true,
  },
  [ErrorCode.FACEBOOK_LOGIN_REQUIRED]: {
    message: 'Bạn chưa đăng nhập Facebook hoặc phiên đăng nhập đã hết hạn.',
    guidance: 'Đăng nhập Facebook trên trình duyệt hiện tại, sau đó bấm Tiếp tục.',
    retryable: true,
  },
  [ErrorCode.ACCESS_DENIED]: {
    message: 'Tài khoản hiện tại không có quyền xem nội dung này.',
    guidance: 'Kiểm tra quyền truy cập Fanpage bằng tài khoản Facebook đang đăng nhập.',
    retryable: false,
  },
  [ErrorCode.TAB_CLOSED]: {
    message: 'Tab Facebook đang quét đã bị đóng.',
    guidance: 'Bấm Thử lại để Extension mở lại đúng Fanpage mục tiêu.',
    retryable: true,
  },
  [ErrorCode.TAB_NAVIGATION_CHANGED]: {
    message: 'Tab đang quét đã bị chuyển sang một trang khác.',
    guidance: 'Bấm Thử lại để điều hướng về đúng Fanpage và tiếp tục.',
    retryable: true,
  },
  [ErrorCode.CONTENT_SCRIPT_UNAVAILABLE]: {
    message: 'Không thể kết nối tới nội dung trang Facebook.',
    guidance: 'Tải lại trang Facebook (F5) rồi thử lại tác vụ.',
    retryable: true,
  },
  [ErrorCode.UNSUPPORTED_FACEBOOK_LAYOUT]: {
    message: 'Cấu trúc giao diện Facebook hiện tại chưa được Adapter nhận diện chắc chắn.',
    guidance: 'Không tiếp tục thao tác tự động để bảo đảm an toàn. Vui lòng kiểm tra thủ công hoặc cập nhật Extension.',
    retryable: false,
  },
  [ErrorCode.POST_NOT_FOUND]: {
    message: 'Không tìm thấy bài viết tương ứng trên trang đang mở.',
    guidance: 'Mở trực tiếp đường dẫn bài viết trên Facebook để kiểm tra.',
    retryable: true,
  },
  [ErrorCode.POST_DATE_UNKNOWN]: {
    message: 'Không thể xác định chắc chắn ngày đăng bài viết.',
    guidance: 'Mở bài viết trên Facebook để kiểm tra thủ công ngày đăng.',
    retryable: false,
  },
  [ErrorCode.REACTION_STATE_UNKNOWN]: {
    message: 'Không thể xác định chắc chắn trạng thái cảm xúc hiện tại.',
    guidance: 'Mở bài viết và kiểm tra thủ công để tránh thay đổi cảm xúc đã thả.',
    retryable: true,
  },
  [ErrorCode.INTERACTION_NOT_VERIFIED]: {
    message: 'Không xác minh được trạng thái Like sau thao tác.',
    guidance: 'Bấm Kiểm tra lại trạng thái hoặc mở bài viết để xác nhận thực tế.',
    retryable: true,
  },
  [ErrorCode.TASK_CANCELLED]: {
    message: 'Tác vụ đã bị hủy theo yêu cầu người dùng.',
    guidance: 'Bạn có thể tạo tác vụ mới bất kỳ lúc nào.',
    retryable: false,
  },
  [ErrorCode.TASK_INTERRUPTED]: {
    message: 'Tác vụ bị gián đoạn do Service Worker hoặc trình duyệt khởi động lại.',
    guidance: 'Dữ liệu đã quét được bảo toàn. Bấm Tiếp tục để chạy tiếp từ checkpoint.',
    retryable: true,
  },
  [ErrorCode.STORAGE_ERROR]: {
    message: 'Không thể đọc hoặc ghi dữ liệu cục bộ của Extension.',
    guidance: 'Kiểm tra dung lượng lưu trữ trình duyệt hoặc xóa lịch sử cũ trong Cài đặt.',
    retryable: true,
  },
  [ErrorCode.MESSAGE_TIMEOUT]: {
    message: 'Hết thời gian chờ phản hồi từ trang Facebook.',
    guidance: 'Kiểm tra kết nối mạng và đảm bảo tab Facebook đã tải xong trước khi thử lại.',
    retryable: true,
  },
  [ErrorCode.PLATFORM_RESTRICTION]: {
    message: 'Facebook đang hiển thị cảnh báo bảo mật, CAPTCHA hoặc giới hạn tương tác.',
    guidance: 'Tác vụ đã tự động dừng an toàn. Vui lòng tự xử lý trên Facebook và không cố gắng vượt qua giới hạn.',
    retryable: false,
  },
  [ErrorCode.UNKNOWN_ERROR]: {
    message: 'Đã xảy ra lỗi không xác định trong quá trình xử lý.',
    guidance: 'Xem chi tiết lỗi và thử lại nếu cần.',
    retryable: true,
  },
};

export function createAppError(
  code: ErrorCode,
  options?: {
    technicalDetails?: string;
    taskId?: string;
    fanpageId?: string;
    postId?: string;
    customMessage?: string;
  },
): AppError {
  const catalog = ERROR_CATALOG[code];
  return {
    code,
    message: options?.customMessage ?? catalog.message,
    guidance: catalog.guidance,
    technicalDetails: options?.technicalDetails,
    timestamp: new Date().toISOString(),
    retryable: catalog.retryable,
    taskId: options?.taskId,
    fanpageId: options?.fanpageId,
    postId: options?.postId,
  };
}
