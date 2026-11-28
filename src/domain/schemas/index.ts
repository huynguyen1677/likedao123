import { z } from 'zod';
import {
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

export const AppErrorSchema = z.object({
  code: z.nativeEnum(ErrorCode),
  message: z.string(),
  guidance: z.string(),
  technicalDetails: z.string().optional(),
  timestamp: z.string(),
  retryable: z.boolean(),
  taskId: z.string().optional(),
  fanpageId: z.string().optional(),
  postId: z.string().optional(),
});

export const DateRangeConfigSchema = z.object({
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  timezone: z.string().min(1),
  startUtc: z.string(),
  endUtc: z.string(),
});

export const FacebookPostSchema = z.object({
  id: z.string().min(1),
  facebookPostId: z.string().optional(),
  fanpageId: z.string().min(1),
  fanpageName: z.string().optional(),
  originalUrl: z.string().optional(),
  canonicalUrl: z.string().optional(),
  contentPreview: z.string().optional(),
  publishedAt: z.string().optional(),
  rawDateText: z.string().optional(),
  dateConfidence: z.nativeEnum(DateConfidence),
  postType: z.nativeEnum(PostType),
  isPinned: z.boolean().nullable(),
  previousReaction: z.nativeEnum(ReactionType),
  reaction: z.nativeEnum(ReactionType),
  status: z.nativeEnum(PostStatus),
  reviewReason: z.string().optional(),
  discoveredAt: z.string(),
  updatedAt: z.string(),
  reactedAt: z.string().optional(),
  errorCode: z.nativeEnum(ErrorCode).optional(),
  errorMessage: z.string().optional(),
});

export const FanpageJobSchema = z.object({
  id: z.string().min(1),
  facebookPageId: z.string().optional(),
  name: z.string(),
  originalUrl: z.string(),
  canonicalUrl: z.string(),
  linkType: z.nativeEnum(LinkClassification),
  status: z.nativeEnum(FanpageStatus),
  scanCoverage: z.nativeEnum(ScanCoverage),
  retryCount: z.number().int().min(0),
  maxRetries: z.number().int().min(0),
  totalDiscoveredPosts: z.number().int().min(0),
  matchedPosts: z.number().int().min(0),
  alreadyLikedPosts: z.number().int().min(0),
  alreadyReactedPosts: z.number().int().min(0),
  pendingReviewPosts: z.number().int().min(0),
  confirmedLikePosts: z.number().int().min(0),
  outOfDateRangePosts: z.number().int().min(0),
  skippedPosts: z.number().int().min(0),
  failedPosts: z.number().int().min(0),
  startedAt: z.string().optional(),
  completedAt: z.string().optional(),
  errorCode: z.nativeEnum(ErrorCode).optional(),
  errorMessage: z.string().optional(),
});

export const ScanTaskSchema = z.object({
  id: z.string().min(1),
  status: z.nativeEnum(TaskStatus),
  dateRange: DateRangeConfigSchema,
  fanpages: z.array(FanpageJobSchema),
  posts: z.array(FacebookPostSchema),
  currentFanpageIndex: z.number().int().min(0),
  managedTabId: z.number().int().optional(),
  createdAt: z.string(),
  startedAt: z.string().optional(),
  updatedAt: z.string(),
  completedAt: z.string().optional(),
  lastError: AppErrorSchema.optional(),
  checkpointVersion: z.number().int().min(0),
});

export const SavedFanpageSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(160),
  url: z.string().url(),
  addedAt: z.string(),
});

export const ExtensionSettingsSchema = z.object({
  locale: z.enum(['vi', 'en']),
  theme: z.enum(['light', 'dark', 'system']),
  timezone: z.string().min(1),
  historyRetentionDays: z.number().int().min(1).max(365),
  logLevel: z.enum(['error', 'warn', 'info', 'debug']),
  actionDelayMs: z.number().int().min(500).max(15000).default(2000),
  savedFanpages: z.array(SavedFanpageSchema),
});

export const TaskStatisticsSchema = z.object({
  totalFanpages: z.number().int().min(0),
  completedFanpages: z.number().int().min(0),
  processingFanpages: z.number().int().min(0),
  pendingFanpages: z.number().int().min(0),
  failedFanpages: z.number().int().min(0),
  totalDiscoveredPosts: z.number().int().min(0),
  matchedPosts: z.number().int().min(0),
  alreadyLikedPosts: z.number().int().min(0),
  alreadyReactedPosts: z.number().int().min(0),
  pendingReviewPosts: z.number().int().min(0),
  confirmedLikePosts: z.number().int().min(0),
  outOfDateRangePosts: z.number().int().min(0),
  unknownDatePosts: z.number().int().min(0),
  reviewRequiredPosts: z.number().int().min(0),
  unknownResultPosts: z.number().int().min(0),
  skippedPosts: z.number().int().min(0),
  failedPosts: z.number().int().min(0),
  durationMs: z.number().min(0),
});

export const HistoryRecordSchema = z.object({
  id: z.string().min(1),
  taskId: z.string().min(1),
  status: z.nativeEnum(TaskStatus),
  createdAt: z.string(),
  completedAt: z.string(),
  dateRange: DateRangeConfigSchema,
  fanpageUrls: z.array(z.string()),
  fanpages: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      canonicalUrl: z.string(),
      status: z.nativeEnum(FanpageStatus),
      scanCoverage: z.nativeEnum(ScanCoverage),
      totalDiscoveredPosts: z.number().int().min(0),
      matchedPosts: z.number().int().min(0),
      confirmedLikePosts: z.number().int().min(0),
      errorMessage: z.string().optional(),
    }),
  ),
  statistics: TaskStatisticsSchema,
  errors: z.array(AppErrorSchema),
  posts: z.array(FacebookPostSchema),
});

export const LogEntrySchema = z.object({
  id: z.string(),
  level: z.enum(['error', 'warn', 'info', 'debug']),
  scope: z.string(),
  message: z.string(),
  timestamp: z.string(),
  context: z.record(z.union([z.string(), z.number(), z.boolean(), z.null()])).optional(),
});
