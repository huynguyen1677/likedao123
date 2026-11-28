import type { DateRangeConfig, FacebookPost, RawDiscoveredPost } from '../entities';
import { DateConfidence, NON_LIKE_REACTIONS, PostStatus, ReactionType } from '../enums';
import { createId, sanitizePlainText } from '../../utils';
import { isPublishedAtInDateRange, parseFacebookDateText } from './date-rules';

const ALLOWED_POST_TRANSITIONS: Record<PostStatus, ReadonlySet<PostStatus>> = {
  [PostStatus.DISCOVERED]: new Set([
    PostStatus.PENDING_REVIEW,
    PostStatus.ALREADY_LIKED,
    PostStatus.ALREADY_REACTED,
    PostStatus.OUT_OF_DATE_RANGE,
    PostStatus.DUPLICATE,
    PostStatus.UNKNOWN_DATE,
    PostStatus.REVIEW_REQUIRED,
    PostStatus.FAILED,
  ]),
  [PostStatus.PENDING_REVIEW]: new Set([
    PostStatus.LIKED,
    PostStatus.UNKNOWN_RESULT,
    PostStatus.ALREADY_LIKED,
    PostStatus.ALREADY_REACTED,
    PostStatus.SKIPPED,
    PostStatus.FAILED,
    PostStatus.REVIEW_REQUIRED,
  ]),
  [PostStatus.REVIEW_REQUIRED]: new Set([
    PostStatus.PENDING_REVIEW,
    PostStatus.ALREADY_LIKED,
    PostStatus.ALREADY_REACTED,
    PostStatus.OUT_OF_DATE_RANGE,
    PostStatus.UNKNOWN_DATE,
    PostStatus.SKIPPED,
    PostStatus.FAILED,
  ]),
  [PostStatus.UNKNOWN_DATE]: new Set([
    PostStatus.PENDING_REVIEW,
    PostStatus.OUT_OF_DATE_RANGE,
    PostStatus.SKIPPED,
    PostStatus.REVIEW_REQUIRED,
  ]),
  [PostStatus.UNKNOWN_RESULT]: new Set([
    PostStatus.LIKED,
    PostStatus.PENDING_REVIEW,
    PostStatus.ALREADY_LIKED,
    PostStatus.ALREADY_REACTED,
    PostStatus.FAILED,
    PostStatus.SKIPPED,
  ]),
  [PostStatus.FAILED]: new Set([PostStatus.PENDING_REVIEW, PostStatus.SKIPPED]),
  [PostStatus.SKIPPED]: new Set([PostStatus.PENDING_REVIEW]),
  // Protected terminal/safety states: never allow transitioning back to interactive states
  [PostStatus.ALREADY_LIKED]: new Set([]),
  [PostStatus.ALREADY_REACTED]: new Set([]),
  [PostStatus.OUT_OF_DATE_RANGE]: new Set([]),
  [PostStatus.DUPLICATE]: new Set([]),
  [PostStatus.LIKED]: new Set([]),
};

export function canTransitionPostStatus(from: PostStatus, to: PostStatus): boolean {
  if (from === to) return true;
  return ALLOWED_POST_TRANSITIONS[from].has(to);
}

export function transitionPostStatus(from: PostStatus, to: PostStatus): PostStatus {
  if (!canTransitionPostStatus(from, to)) {
    throw new Error(`Chuyển trạng thái bài viết không hợp lệ: ${from} → ${to}`);
  }
  return to;
}

export function isReactionProtected(reaction: ReactionType): boolean {
  return reaction === ReactionType.LIKE || NON_LIKE_REACTIONS.has(reaction);
}

/**
 * Applies all immutable Business Rules (BR-01 through BR-06) to a newly discovered post.
 */
export function classifyDiscoveredPost(params: {
  raw: RawDiscoveredPost;
  fanpageId: string;
  fanpageName: string;
  dateRange: DateRangeConfig;
  referenceNowUtc?: Date;
}): FacebookPost {
  const { raw, fanpageId, fanpageName, dateRange } = params;
  const now = params.referenceNowUtc ?? new Date();
  const nowIso = now.toISOString();

  // Resolve publish timestamp
  let publishedAt: string | undefined;
  let dateConfidence: DateConfidence = DateConfidence.UNKNOWN;
  let dateReason: string | undefined;

  if (raw.unixTimestamp && Number.isFinite(raw.unixTimestamp) && raw.unixTimestamp > 0) {
    const ms = raw.unixTimestamp > 1e12 ? raw.unixTimestamp : raw.unixTimestamp * 1000;
    publishedAt = new Date(ms).toISOString();
    dateConfidence = DateConfidence.EXACT;
  } else if (raw.isoTimestamp && !Number.isNaN(Date.parse(raw.isoTimestamp))) {
    publishedAt = new Date(raw.isoTimestamp).toISOString();
    dateConfidence = DateConfidence.EXACT;
  } else {
    const parsed = parseFacebookDateText(raw.rawDateText, now, dateRange.timezone);
    publishedAt = parsed.publishedAt;
    dateConfidence = parsed.confidence;
    dateReason = parsed.reason;
  }

  let status: PostStatus = PostStatus.DISCOVERED;
  let reviewReason: string | undefined;
  let previousReaction: ReactionType = raw.reaction;
  let currentReaction: ReactionType = raw.reaction;
  let reactedAt: string | undefined;

  if (raw.autoLikeAttempted) {
    previousReaction = ReactionType.NONE;
    if (raw.autoLikeVerified && raw.reaction === ReactionType.LIKE) {
      status = transitionPostStatus(status, PostStatus.PENDING_REVIEW);
      status = transitionPostStatus(status, PostStatus.LIKED);
      currentReaction = ReactionType.LIKE;
      reactedAt = nowIso;
    } else {
      status = transitionPostStatus(status, PostStatus.PENDING_REVIEW);
      status = transitionPostStatus(status, PostStatus.UNKNOWN_RESULT);
      currentReaction = raw.reaction;
      reviewReason = 'Không xác minh được trạng thái Like thực tế sau khi thao tác trên feed.';
    }
  } else if (raw.belongsToTargetFanpage === false || raw.belongsToTargetFanpage === null) {
    // BR-06: Ownership verification
    status = transitionPostStatus(status, PostStatus.REVIEW_REQUIRED);
    reviewReason = 'Không xác minh được bài viết thuộc đúng Fanpage mục tiêu.';
  } else if (dateConfidence === DateConfidence.UNKNOWN || !publishedAt) {
    // BR-06: Unknown date must not be assumed
    status = transitionPostStatus(status, PostStatus.UNKNOWN_DATE);
    reviewReason = dateReason ?? 'Không xác định được ngày đăng bài viết.';
  } else if (!isPublishedAtInDateRange(publishedAt, dateRange)) {
    // BR-03 & BR-04: Out of date range applies to both pinned and regular posts
    status = transitionPostStatus(status, PostStatus.OUT_OF_DATE_RANGE);
    reviewReason = raw.isPinned
      ? 'Bài ghim nằm ngoài khoảng thời gian đã chọn.'
      : 'Bài viết nằm ngoài khoảng thời gian đã chọn.';
  } else if (raw.reaction === ReactionType.LIKE) {
    // BR-01: Skip already liked — never unlike
    status = transitionPostStatus(status, PostStatus.ALREADY_LIKED);
  } else if (NON_LIKE_REACTIONS.has(raw.reaction)) {
    // BR-02: Preserve existing non-Like reaction (Love, Care, Haha, Wow, Sad, Angry)
    status = transitionPostStatus(status, PostStatus.ALREADY_REACTED);
  } else if (raw.reaction === ReactionType.UNKNOWN) {
    // BR-06: Unknown reaction state — never interact automatically
    status = transitionPostStatus(status, PostStatus.REVIEW_REQUIRED);
    reviewReason = 'Không xác định được trạng thái cảm xúc hiện tại của bài viết.';
  } else {
    // In date range, belongs to target fanpage, ReactionType.NONE → ready for action
    status = transitionPostStatus(status, PostStatus.PENDING_REVIEW);
  }

  return {
    id: createId('post'),
    facebookPostId: raw.facebookPostId?.trim() || undefined,
    fanpageId,
    fanpageName,
    originalUrl: raw.originalUrl,
    canonicalUrl: raw.canonicalUrl,
    contentPreview: sanitizePlainText(raw.contentPreview),
    publishedAt,
    rawDateText: raw.rawDateText ? sanitizePlainText(raw.rawDateText, 80) : undefined,
    dateConfidence,
    postType: raw.postType,
    isPinned: raw.isPinned,
    previousReaction,
    reaction: currentReaction,
    status,
    reviewReason,
    discoveredAt: nowIso,
    updatedAt: nowIso,
    reactedAt,
  };
}

/**
 * Evaluates pre-interaction reaction re-check before confirming Like (BR-07).
 */
export function applyPreInteractionCheck(
  post: FacebookPost,
  latestReaction: ReactionType,
  nowIso = new Date().toISOString(),
): {
  canProceedToLike: boolean;
  updatedPost: FacebookPost;
  reason?: string;
} {
  if (latestReaction === ReactionType.LIKE) {
    return {
      canProceedToLike: false,
      updatedPost: {
        ...post,
        reaction: ReactionType.LIKE,
        status: transitionPostStatus(post.status, PostStatus.ALREADY_LIKED),
        reviewReason: 'Bài viết đã được Like trước đó.',
        updatedAt: nowIso,
      },
      reason: 'Bài viết đã được Like trước đó — hệ thống giữ nguyên và không hủy Like.',
    };
  }

  if (NON_LIKE_REACTIONS.has(latestReaction)) {
    return {
      canProceedToLike: false,
      updatedPost: {
        ...post,
        reaction: latestReaction,
        status: transitionPostStatus(post.status, PostStatus.ALREADY_REACTED),
        reviewReason: `Bài viết đã có cảm xúc ${latestReaction} — giữ nguyên cảm xúc hiện tại.`,
        updatedAt: nowIso,
      },
      reason: `Bài viết đã có cảm xúc ${latestReaction} — không chuyển sang Like.`,
    };
  }

  if (latestReaction === ReactionType.UNKNOWN) {
    return {
      canProceedToLike: false,
      updatedPost: {
        ...post,
        reaction: ReactionType.UNKNOWN,
        status: transitionPostStatus(post.status, PostStatus.REVIEW_REQUIRED),
        reviewReason: 'Không xác định được trạng thái cảm xúc trước khi tương tác.',
        updatedAt: nowIso,
      },
      reason: 'Không xác định được trạng thái cảm xúc hiện tại — yêu cầu kiểm tra thủ công.',
    };
  }

  return {
    canProceedToLike: true,
    updatedPost: {
      ...post,
      reaction: ReactionType.NONE,
      updatedAt: nowIso,
    },
  };
}

/**
 * Evaluates post-interaction verification result (BR-07).
 * Only marks LIKED if actual verified reaction is LIKE; otherwise UNKNOWN_RESULT.
 */
export function applyPostInteractionVerification(
  post: FacebookPost,
  verifiedReaction: ReactionType,
  nowIso = new Date().toISOString(),
): FacebookPost {
  if (verifiedReaction === ReactionType.LIKE) {
    return {
      ...post,
      reaction: ReactionType.LIKE,
      status: transitionPostStatus(post.status, PostStatus.LIKED),
      reactedAt: nowIso,
      updatedAt: nowIso,
      reviewReason: undefined,
      errorCode: undefined,
      errorMessage: undefined,
    };
  }

  return {
    ...post,
    reaction: verifiedReaction,
    status: transitionPostStatus(post.status, PostStatus.UNKNOWN_RESULT),
    reviewReason: 'Không xác minh được trạng thái Like thực tế sau thao tác.',
    updatedAt: nowIso,
  };
}
