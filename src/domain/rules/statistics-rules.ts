import type { FacebookPost, FanpageJob, HistoryRecord, ScanTask, TaskStatistics } from '../entities';
import { FanpageStatus, PostStatus } from '../enums';
import { getPostDeduplicationKey } from './deduplication-rules';

function uniquePosts(posts: FacebookPost[]): FacebookPost[] {
  const seen = new Set<string>();
  const result: FacebookPost[] = [];
  for (const post of posts) {
    const key = getPostDeduplicationKey(post) ?? `internal:${post.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(post);
  }
  return result;
}

const IN_RANGE_STATUSES = new Set<PostStatus>([
  PostStatus.PENDING_REVIEW,
  PostStatus.ALREADY_LIKED,
  PostStatus.ALREADY_REACTED,
  PostStatus.LIKED,
  PostStatus.UNKNOWN_RESULT,
  PostStatus.SKIPPED,
  PostStatus.FAILED,
]);

export function recalculateFanpageJobCounters(job: FanpageJob, allPosts: FacebookPost[]): FanpageJob {
  const fanpagePosts = uniquePosts(allPosts.filter((p) => p.fanpageId === job.id));

  let matchedPosts = 0;
  let alreadyLikedPosts = 0;
  let alreadyReactedPosts = 0;
  let pendingReviewPosts = 0;
  let confirmedLikePosts = 0;
  let outOfDateRangePosts = 0;
  let skippedPosts = 0;
  let failedPosts = 0;

  for (const p of fanpagePosts) {
    if (p.status === PostStatus.DUPLICATE) continue;
    if (IN_RANGE_STATUSES.has(p.status)) matchedPosts++;
    switch (p.status) {
      case PostStatus.ALREADY_LIKED:
        alreadyLikedPosts++;
        break;
      case PostStatus.ALREADY_REACTED:
        alreadyReactedPosts++;
        break;
      case PostStatus.PENDING_REVIEW:
        pendingReviewPosts++;
        break;
      case PostStatus.LIKED:
        confirmedLikePosts++;
        break;
      case PostStatus.OUT_OF_DATE_RANGE:
        outOfDateRangePosts++;
        break;
      case PostStatus.SKIPPED:
        skippedPosts++;
        break;
      case PostStatus.FAILED:
        failedPosts++;
        break;
      default:
        break;
    }
  }

  return {
    ...job,
    totalDiscoveredPosts: fanpagePosts.filter((p) => p.status !== PostStatus.DUPLICATE).length,
    matchedPosts,
    alreadyLikedPosts,
    alreadyReactedPosts,
    pendingReviewPosts,
    confirmedLikePosts,
    outOfDateRangePosts,
    skippedPosts,
    failedPosts,
  };
}

export function computeTaskStatistics(task: ScanTask, nowMs = Date.now()): TaskStatistics {
  const posts = uniquePosts(task.posts).filter((p) => p.status !== PostStatus.DUPLICATE);

  let completedFanpages = 0;
  let processingFanpages = 0;
  let pendingFanpages = 0;
  let failedFanpages = 0;

  for (const fp of task.fanpages) {
    switch (fp.status) {
      case FanpageStatus.COMPLETED:
        completedFanpages++;
        break;
      case FanpageStatus.VALIDATING:
      case FanpageStatus.READY:
      case FanpageStatus.SCANNING:
        processingFanpages++;
        break;
      case FanpageStatus.PENDING:
      case FanpageStatus.PAUSED:
      case FanpageStatus.REVIEW_REQUIRED:
        pendingFanpages++;
        break;
      case FanpageStatus.FAILED:
        failedFanpages++;
        break;
      default:
        break;
    }
  }

  let matchedPosts = 0;
  let alreadyLikedPosts = 0;
  let alreadyReactedPosts = 0;
  let pendingReviewPosts = 0;
  let confirmedLikePosts = 0;
  let outOfDateRangePosts = 0;
  let unknownDatePosts = 0;
  let reviewRequiredPosts = 0;
  let unknownResultPosts = 0;
  let skippedPosts = 0;
  let failedPosts = 0;

  for (const p of posts) {
    if (IN_RANGE_STATUSES.has(p.status)) matchedPosts++;
    switch (p.status) {
      case PostStatus.ALREADY_LIKED:
        alreadyLikedPosts++;
        break;
      case PostStatus.ALREADY_REACTED:
        alreadyReactedPosts++;
        break;
      case PostStatus.PENDING_REVIEW:
        pendingReviewPosts++;
        break;
      case PostStatus.LIKED:
        // Only verified LIKED counts as confirmedLikePosts; UNKNOWN_RESULT is never counted as success
        confirmedLikePosts++;
        break;
      case PostStatus.OUT_OF_DATE_RANGE:
        outOfDateRangePosts++;
        break;
      case PostStatus.UNKNOWN_DATE:
        unknownDatePosts++;
        break;
      case PostStatus.REVIEW_REQUIRED:
        reviewRequiredPosts++;
        break;
      case PostStatus.UNKNOWN_RESULT:
        unknownResultPosts++;
        break;
      case PostStatus.SKIPPED:
        skippedPosts++;
        break;
      case PostStatus.FAILED:
        failedPosts++;
        break;
      default:
        break;
    }
  }

  const startMs = task.startedAt ? Date.parse(task.startedAt) : Date.parse(task.createdAt);
  const endMs = task.completedAt ? Date.parse(task.completedAt) : nowMs;
  const durationMs = Number.isNaN(startMs) || Number.isNaN(endMs) ? 0 : Math.max(0, endMs - startMs);

  return {
    totalFanpages: task.fanpages.length,
    completedFanpages,
    processingFanpages,
    pendingFanpages,
    failedFanpages,
    totalDiscoveredPosts: posts.length,
    matchedPosts,
    alreadyLikedPosts,
    alreadyReactedPosts,
    pendingReviewPosts,
    confirmedLikePosts,
    outOfDateRangePosts,
    unknownDatePosts,
    reviewRequiredPosts,
    unknownResultPosts,
    skippedPosts,
    failedPosts,
    durationMs,
  };
}

export function computeHistoryAggregateStatistics(records: HistoryRecord[]): {
  totalTasks: number;
  totalFanpages: number;
  totalDiscoveredPosts: number;
  totalConfirmedLikes: number;
  totalAlreadyReacted: number;
} {
  return records.reduce(
    (acc, rec) => ({
      totalTasks: acc.totalTasks + 1,
      totalFanpages: acc.totalFanpages + rec.statistics.totalFanpages,
      totalDiscoveredPosts: acc.totalDiscoveredPosts + rec.statistics.totalDiscoveredPosts,
      totalConfirmedLikes: acc.totalConfirmedLikes + rec.statistics.confirmedLikePosts,
      totalAlreadyReacted:
        acc.totalAlreadyReacted +
        rec.statistics.alreadyLikedPosts +
        rec.statistics.alreadyReactedPosts,
    }),
    {
      totalTasks: 0,
      totalFanpages: 0,
      totalDiscoveredPosts: 0,
      totalConfirmedLikes: 0,
      totalAlreadyReacted: 0,
    },
  );
}
