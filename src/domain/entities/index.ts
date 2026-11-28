import type {
  DateConfidence,
  ErrorCode,
  FanpageStatus,
  LinkClassification,
  PostStatus,
  PostType,
  ReactionType,
  ScanCoverage,
  TaskStatus,
} from '../enums';

export interface AppError {
  code: ErrorCode;
  message: string;
  guidance: string;
  technicalDetails?: string;
  timestamp: string;
  retryable: boolean;
  taskId?: string;
  fanpageId?: string;
  postId?: string;
}

export interface DateRangeConfig {
  startDate: string; // YYYY-MM-DD in user timezone
  endDate: string; // YYYY-MM-DD in user timezone
  timezone: string; // IANA timezone, default Asia/Ho_Chi_Minh
  startUtc: string; // ISO 8601 UTC start of startDate
  endUtc: string; // ISO 8601 UTC end of endDate
}

export interface FacebookPost {
  id: string;
  facebookPostId?: string;
  fanpageId: string;
  fanpageName?: string;

  originalUrl?: string;
  canonicalUrl?: string;

  contentPreview?: string;

  publishedAt?: string; // ISO 8601 UTC
  rawDateText?: string;
  dateConfidence: DateConfidence;

  postType: PostType;
  isPinned: boolean | null;

  previousReaction: ReactionType;
  reaction: ReactionType;
  status: PostStatus;
  reviewReason?: string;

  discoveredAt: string;
  updatedAt: string;
  reactedAt?: string;

  errorCode?: ErrorCode;
  errorMessage?: string;
}

export interface FanpageJob {
  id: string;
  facebookPageId?: string;
  name: string;
  originalUrl: string;
  canonicalUrl: string;
  linkType: LinkClassification;
  status: FanpageStatus;
  scanCoverage: ScanCoverage;
  retryCount: number;
  maxRetries: number;

  totalDiscoveredPosts: number;
  matchedPosts: number;
  alreadyLikedPosts: number;
  alreadyReactedPosts: number;
  pendingReviewPosts: number;
  confirmedLikePosts: number;
  outOfDateRangePosts: number;
  skippedPosts: number;
  failedPosts: number;

  startedAt?: string;
  completedAt?: string;
  errorCode?: ErrorCode;
  errorMessage?: string;
}

export interface ScanTask {
  id: string;
  status: TaskStatus;
  dateRange: DateRangeConfig;
  fanpages: FanpageJob[];
  posts: FacebookPost[];
  currentFanpageIndex: number;
  managedTabId?: number;
  createdAt: string;
  startedAt?: string;
  updatedAt: string;
  completedAt?: string;
  lastError?: AppError;
  checkpointVersion: number;
}

export interface TaskStatistics {
  totalFanpages: number;
  completedFanpages: number;
  processingFanpages: number;
  pendingFanpages: number;
  failedFanpages: number;
  totalDiscoveredPosts: number;
  matchedPosts: number;
  alreadyLikedPosts: number;
  alreadyReactedPosts: number;
  pendingReviewPosts: number;
  confirmedLikePosts: number;
  outOfDateRangePosts: number;
  unknownDatePosts: number;
  reviewRequiredPosts: number;
  unknownResultPosts: number;
  skippedPosts: number;
  failedPosts: number;
  durationMs: number;
}

export interface SavedFanpage {
  id: string;
  name: string;
  url: string;
  addedAt: string;
}

export type AppLocale = 'vi' | 'en';
export type ThemeMode = 'light' | 'dark' | 'system';
export type LogLevel = 'error' | 'warn' | 'info' | 'debug';

export interface ExtensionSettings {
  locale: AppLocale;
  theme: ThemeMode;
  timezone: string;
  historyRetentionDays: number;
  logLevel: LogLevel;
  actionDelayMs: number;
  savedFanpages: SavedFanpage[];
}

export interface HistoryFanpageSummary {
  id: string;
  name: string;
  canonicalUrl: string;
  status: FanpageStatus;
  scanCoverage: ScanCoverage;
  totalDiscoveredPosts: number;
  matchedPosts: number;
  confirmedLikePosts: number;
  errorMessage?: string;
}

export interface HistoryRecord {
  id: string;
  taskId: string;
  status: TaskStatus;
  createdAt: string;
  completedAt: string;
  dateRange: DateRangeConfig;
  fanpageUrls: string[];
  fanpages: HistoryFanpageSummary[];
  statistics: TaskStatistics;
  errors: AppError[];
  posts: FacebookPost[];
}

export interface LogEntry {
  id: string;
  level: LogLevel;
  scope: string;
  message: string;
  timestamp: string;
  context?: Record<string, string | number | boolean | null>;
}

export interface ParsedLinkEntry {
  raw: string;
  lineNumber: number;
  normalizedUrl?: string;
  canonicalKey?: string;
  classification: LinkClassification;
  isValid: boolean;
  isDuplicate: boolean;
  needsVerification: boolean;
  extractedPageSlug?: string;
  extractedPageId?: string;
  extractedPostId?: string;
  errorCode?: ErrorCode;
  errorMessage?: string;
}

export interface LinkBatchAnalysis {
  entries: ParsedLinkEntry[];
  validEntries: ParsedLinkEntry[];
  invalidEntries: ParsedLinkEntry[];
  duplicateEntries: ParsedLinkEntry[];
  reviewEntries: ParsedLinkEntry[];
}

export interface RawDiscoveredPost {
  facebookPostId?: string;
  originalUrl?: string;
  canonicalUrl?: string;
  contentPreview?: string;
  rawDateText?: string;
  isoTimestamp?: string;
  unixTimestamp?: number;
  postType: PostType;
  isPinned: boolean | null;
  reaction: ReactionType;
  belongsToTargetFanpage: boolean | null;
  authorHref?: string;
  authorName?: string;
  isSponsored?: boolean;
  isSuggested?: boolean;
  autoLikeAttempted?: boolean;
  autoLikeVerified?: boolean;
}
