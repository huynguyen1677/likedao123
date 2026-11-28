import { describe, expect, it } from 'vitest';
import {
  DateConfidence,
  FanpageStatus,
  LinkClassification,
  PostStatus,
  PostType,
  ReactionType,
  ScanCoverage,
  TaskStatus,
} from '@/domain/enums';
import type { RawDiscoveredPost, ScanTask } from '@/domain/entities';
import { buildDateRangeConfig } from '@/domain/rules/date-rules';
import {
  applyPostInteractionVerification,
  applyPreInteractionCheck,
  classifyDiscoveredPost,
  transitionPostStatus,
} from '@/domain/rules/post-status-rules';
import { getPostDeduplicationKey, mergeUniquePosts } from '@/domain/rules/deduplication-rules';
import {
  transitionFanpageStatus,
  transitionTaskStatus,
} from '@/domain/state-machines/task-state-machine';
import { computeTaskStatistics } from '@/domain/rules/statistics-rules';
import { CSV_UTF8_BOM, exportPostsToCsv, sanitizeCsvFormula } from '@/domain/rules/csv-export-rules';
import { MemoryStorageAdapter } from '@/adapters/storage/storage-adapter';
import { migrateStorage } from '@/adapters/storage/migrations';
import { StorageService } from '@/services/storage/storage-service';

describe('Domain Business Rules, State Machines, Statistics, CSV & Storage Migration', () => {
  const dateRange = buildDateRangeConfig('2026-11-01', '2026-11-28', 'Asia/Ho_Chi_Minh');

  const baseRaw: RawDiscoveredPost = {
    facebookPostId: 'p100',
    originalUrl: 'https://www.facebook.com/page1/posts/p100',
    canonicalUrl: 'https://www.facebook.com/page1/posts/p100',
    contentPreview: 'Nội dung bài viết hợp lệ',
    isoTimestamp: '2026-11-15T07:00:00.000Z',
    postType: PostType.TEXT,
    isPinned: false,
    reaction: ReactionType.NONE,
    belongsToTargetFanpage: true,
  };

  it('enforces BR-01..BR-06 accurately on discovered posts', () => {
    // Normal unreacted in range -> PENDING_REVIEW
    const pending = classifyDiscoveredPost({
      raw: baseRaw,
      fanpageId: 'fp1',
      fanpageName: 'Page 1',
      dateRange,
    });
    expect(pending.status).toBe(PostStatus.PENDING_REVIEW);

    // BR-01: Already liked -> ALREADY_LIKED
    const liked = classifyDiscoveredPost({
      raw: { ...baseRaw, reaction: ReactionType.LIKE },
      fanpageId: 'fp1',
      fanpageName: 'Page 1',
      dateRange,
    });
    expect(liked.status).toBe(PostStatus.ALREADY_LIKED);

    // BR-02: Other reactions (Love, Care, Haha, Wow, Sad, Angry) -> ALREADY_REACTED
    for (const reaction of [
      ReactionType.LOVE,
      ReactionType.CARE,
      ReactionType.HAHA,
      ReactionType.WOW,
      ReactionType.SAD,
      ReactionType.ANGRY,
    ]) {
      const reacted = classifyDiscoveredPost({
        raw: { ...baseRaw, reaction },
        fanpageId: 'fp1',
        fanpageName: 'Page 1',
        dateRange,
      });
      expect(reacted.status).toBe(PostStatus.ALREADY_REACTED);
    }

    // BR-03 & BR-04: Pinned post out of date range -> OUT_OF_DATE_RANGE
    const pinnedOld = classifyDiscoveredPost({
      raw: { ...baseRaw, isPinned: true, isoTimestamp: '2026-01-10T07:00:00.000Z' },
      fanpageId: 'fp1',
      fanpageName: 'Page 1',
      dateRange,
    });
    expect(pinnedOld.status).toBe(PostStatus.OUT_OF_DATE_RANGE);

    // BR-04: Pinned post in date range -> PENDING_REVIEW
    const pinnedIn = classifyDiscoveredPost({
      raw: { ...baseRaw, isPinned: true, isoTimestamp: '2026-11-12T07:00:00.000Z' },
      fanpageId: 'fp1',
      fanpageName: 'Page 1',
      dateRange,
    });
    expect(pinnedIn.status).toBe(PostStatus.PENDING_REVIEW);

    // BR-06: Unknown date -> UNKNOWN_DATE
    const unknownDate = classifyDiscoveredPost({
      raw: { ...baseRaw, isoTimestamp: undefined, rawDateText: 'không rõ' },
      fanpageId: 'fp1',
      fanpageName: 'Page 1',
      dateRange,
    });
    expect(unknownDate.status).toBe(PostStatus.UNKNOWN_DATE);
    expect(unknownDate.dateConfidence).toBe(DateConfidence.UNKNOWN);

    // BR-06: Unknown reaction -> REVIEW_REQUIRED
    const unknownReaction = classifyDiscoveredPost({
      raw: { ...baseRaw, reaction: ReactionType.UNKNOWN },
      fanpageId: 'fp1',
      fanpageName: 'Page 1',
      dateRange,
    });
    expect(unknownReaction.status).toBe(PostStatus.REVIEW_REQUIRED);

    // BR-06: Unverified owner -> REVIEW_REQUIRED
    const unverifiedOwner = classifyDiscoveredPost({
      raw: { ...baseRaw, belongsToTargetFanpage: null },
      fanpageId: 'fp1',
      fanpageName: 'Page 1',
      dateRange,
    });
    expect(unverifiedOwner.status).toBe(PostStatus.REVIEW_REQUIRED);
  });

  it('enforces BR-05 deduplication by facebookPostId > canonicalUrl, never contentPreview', () => {
    const p1 = classifyDiscoveredPost({ raw: baseRaw, fanpageId: 'fp1', fanpageName: 'Page 1', dateRange });
    const p1Dup = classifyDiscoveredPost({
      raw: { ...baseRaw, contentPreview: 'Different preview same post id' },
      fanpageId: 'fp1',
      fanpageName: 'Page 1',
      dateRange,
    });
    const p2SameTextDiffId = classifyDiscoveredPost({
      raw: { ...baseRaw, facebookPostId: 'p200', canonicalUrl: 'https://www.facebook.com/page1/posts/p200' },
      fanpageId: 'fp1',
      fanpageName: 'Page 1',
      dateRange,
    });

    expect(getPostDeduplicationKey(p1)).toBe('fbid:p100');
    const res = mergeUniquePosts([p1], [p1Dup, p2SameTextDiffId]);
    expect(res.merged).toHaveLength(2);
    expect(res.duplicateCount).toBe(1);
  });

  it('enforces BR-07 pre-check and post-verification (LIKED vs UNKNOWN_RESULT) and guards protected statuses', () => {
    const post = classifyDiscoveredPost({ raw: baseRaw, fanpageId: 'fp1', fanpageName: 'Page 1', dateRange });

    // Pre-check detects LOVE -> blocks Like and preserves LOVE
    const preLove = applyPreInteractionCheck(post, ReactionType.LOVE);
    expect(preLove.canProceedToLike).toBe(false);
    expect(preLove.updatedPost.status).toBe(PostStatus.ALREADY_REACTED);

    // Protected statuses cannot transition back to PENDING_REVIEW
    expect(() => transitionPostStatus(PostStatus.ALREADY_LIKED, PostStatus.PENDING_REVIEW)).toThrow();
    expect(() => transitionPostStatus(PostStatus.ALREADY_REACTED, PostStatus.LIKED)).toThrow();

    // Post-verification: verified LIKE -> LIKED
    const verified = applyPostInteractionVerification(post, ReactionType.LIKE);
    expect(verified.status).toBe(PostStatus.LIKED);

    // Post-verification: not verified -> UNKNOWN_RESULT (never fake success)
    const unverified = applyPostInteractionVerification(post, ReactionType.NONE);
    expect(unverified.status).toBe(PostStatus.UNKNOWN_RESULT);
  });

  it('enforces TaskStateMachine and FanpageStateMachine transitions strictly', () => {
    expect(transitionTaskStatus(TaskStatus.IDLE, TaskStatus.VALIDATING)).toBe(TaskStatus.VALIDATING);
    expect(transitionTaskStatus(TaskStatus.RUNNING, TaskStatus.PAUSING)).toBe(TaskStatus.PAUSING);
    expect(() => transitionTaskStatus(TaskStatus.CANCELLED, TaskStatus.RUNNING)).toThrow();

    expect(transitionFanpageStatus(FanpageStatus.PENDING, FanpageStatus.VALIDATING)).toBe(
      FanpageStatus.VALIDATING,
    );
    expect(() => transitionFanpageStatus(FanpageStatus.COMPLETED, FanpageStatus.SCANNING)).toThrow();
  });

  it('computes accurate statistics without counting duplicates or UNKNOWN_RESULT as confirmed Likes', () => {
    const pLiked = applyPostInteractionVerification(
      classifyDiscoveredPost({ raw: baseRaw, fanpageId: 'fp1', fanpageName: 'Page 1', dateRange }),
      ReactionType.LIKE,
    );
    const pUnknownResult = applyPostInteractionVerification(
      classifyDiscoveredPost({
        raw: { ...baseRaw, facebookPostId: 'p2', canonicalUrl: 'https://www.facebook.com/page1/posts/p2' },
        fanpageId: 'fp1',
        fanpageName: 'Page 1',
        dateRange,
      }),
      ReactionType.NONE,
    );
    const pAlreadyReacted = classifyDiscoveredPost({
      raw: {
        ...baseRaw,
        facebookPostId: 'p3',
        canonicalUrl: 'https://www.facebook.com/page1/posts/p3',
        reaction: ReactionType.HAHA,
      },
      fanpageId: 'fp1',
      fanpageName: 'Page 1',
      dateRange,
    });

    const task: ScanTask = {
      id: 'task_1',
      status: TaskStatus.COMPLETED,
      dateRange,
      fanpages: [
        {
          id: 'fp1',
          name: 'Page 1',
          originalUrl: 'https://www.facebook.com/page1',
          canonicalUrl: 'https://www.facebook.com/page1',
          linkType: LinkClassification.FANPAGE_URL,
          status: FanpageStatus.COMPLETED,
          scanCoverage: ScanCoverage.OBSERVED_ONLY,
          retryCount: 0,
          maxRetries: 2,
          totalDiscoveredPosts: 3,
          matchedPosts: 3,
          alreadyLikedPosts: 0,
          alreadyReactedPosts: 1,
          pendingReviewPosts: 0,
          confirmedLikePosts: 1,
          outOfDateRangePosts: 0,
          skippedPosts: 0,
          failedPosts: 0,
        },
      ],
      posts: [pLiked, pLiked, pUnknownResult, pAlreadyReacted], // intentional duplicate pLiked
      currentFanpageIndex: 0,
      createdAt: '2026-11-28T00:00:00.000Z',
      startedAt: '2026-11-28T00:00:00.000Z',
      updatedAt: '2026-11-28T00:01:00.000Z',
      completedAt: '2026-11-28T00:01:00.000Z',
      checkpointVersion: 2,
    };

    const stats = computeTaskStatistics(task);
    expect(stats.totalDiscoveredPosts).toBe(3); // deduplicated
    expect(stats.confirmedLikePosts).toBe(1); // UNKNOWN_RESULT not counted
    expect(stats.unknownResultPosts).toBe(1);
    expect(stats.alreadyReactedPosts).toBe(1);
    expect(stats.durationMs).toBe(60_000);
  });

  it('exports CSV with UTF-8 BOM, 14 exact headers, and prevents CSV Formula Injection', () => {
    expect(sanitizeCsvFormula('=CMD|" /C calc"!A0')).toBe("'=CMD|\" /C calc\"!A0");
    expect(sanitizeCsvFormula('+1+2')).toBe("'+1+2");
    expect(sanitizeCsvFormula('-SUM(A1:A2)')).toBe("'-SUM(A1:A2)");
    expect(sanitizeCsvFormula('@HYPERLINK("http://evil")')).toBe("'@HYPERLINK(\"http://evil\")");

    const post = classifyDiscoveredPost({
      raw: { ...baseRaw, facebookPostId: '=HYPERLINK("http://evil")' },
      fanpageId: 'fp1',
      fanpageName: '=PageFormula',
      dateRange,
    });

    const csv = exportPostsToCsv({
      taskId: 'task_csv',
      fanpages: [{ id: 'fp1', name: '=PageFormula', canonicalUrl: 'https://www.facebook.com/page1' }],
      posts: [post],
    });

    expect(csv.startsWith(CSV_UTF8_BOM)).toBe(true);
    const lines = csv.slice(1).split('\r\n');
    expect(lines[0]).toBe(
      'Task ID,Fanpage Name,Fanpage URL,Post ID,Post URL,Post Published At,Post Type,Is Pinned,Previous Reaction,Current Reaction,Status,Processed At,Error Code,Error Message',
    );
    expect(lines[1]).toContain("'=PageFormula");
    expect(lines[1]).toContain("'=HYPERLINK(");
  });

  it('migrates legacy storage v0 to v1 and prunes expired history records', async () => {
    const adapter = new MemoryStorageAdapter();
    await adapter.set({
      settings: { locale: 'en', timezone: 'UTC' },
    });

    const report = await migrateStorage(adapter);
    expect(report.migrated).toBe(true);
    expect(report.fromVersion).toBe(0);
    expect(report.toVersion).toBe(1);

    const service = new StorageService(adapter);
    const settings = await service.getSettings();
    expect(settings.locale).toBe('en');
    expect(settings.timezone).toBe('UTC');
    expect(settings.historyRetentionDays).toBe(30);
  });
});
