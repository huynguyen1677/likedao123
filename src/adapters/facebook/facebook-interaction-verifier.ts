import { ErrorCode, NON_LIKE_REACTIONS, ReactionType } from '../../domain/enums';
import { FacebookPostLocator, type PostLocatorQuery } from './facebook-post-locator';
import { FacebookReactionDetector } from './facebook-reaction-detector';

export interface PreCheckResult {
  found: boolean;
  reaction: ReactionType;
  canInteract: boolean;
  errorCode?: ErrorCode;
  reason?: string;
}

export interface InteractionExecutionResult {
  verified: boolean;
  previousReaction: ReactionType;
  verifiedReaction: ReactionType;
  errorCode?: ErrorCode;
  reason?: string;
}

/**
 * Handles safe pre-check, user-confirmed single-post Like trigger,
 * and post-interaction verification (BR-01, BR-02, BR-07).
 */
export class FacebookInteractionVerifier {
  constructor(
    private readonly postLocator = new FacebookPostLocator(),
    private readonly reactionDetector = new FacebookReactionDetector(),
  ) {}

  preCheck(doc: Document, query: PostLocatorQuery): PreCheckResult {
    const postEl = this.postLocator.locatePostElement(doc, query);
    if (!postEl) {
      return {
        found: false,
        reaction: ReactionType.UNKNOWN,
        canInteract: false,
        errorCode: ErrorCode.POST_NOT_FOUND,
        reason: 'Không tìm thấy đúng bài viết trên trang hiện tại.',
      };
    }

    const detected = this.reactionDetector.detectFromPostElement(postEl);
    if (detected.reaction === ReactionType.LIKE) {
      return {
        found: true,
        reaction: ReactionType.LIKE,
        canInteract: false,
        reason: 'Bài viết đã được Like — giữ nguyên, không hủy Like.',
      };
    }
    if (NON_LIKE_REACTIONS.has(detected.reaction)) {
      return {
        found: true,
        reaction: detected.reaction,
        canInteract: false,
        reason: `Bài viết đã có cảm xúc ${detected.reaction} — giữ nguyên cảm xúc hiện tại.`,
      };
    }
    if (detected.reaction === ReactionType.UNKNOWN || !detected.actionButton) {
      return {
        found: true,
        reaction: ReactionType.UNKNOWN,
        canInteract: false,
        errorCode: ErrorCode.REACTION_STATE_UNKNOWN,
        reason: detected.reason ?? 'Không xác định được nút tương tác bài viết.',
      };
    }

    return {
      found: true,
      reaction: ReactionType.NONE,
      canInteract: true,
    };
  }

  /**
   * Executes a single user-confirmed Like interaction and verifies the actual post-click state.
   */
  async executeConfirmedLike(
    doc: Document,
    query: PostLocatorQuery,
    verifyDelayMs = 350,
  ): Promise<InteractionExecutionResult> {
    const postEl = this.postLocator.locatePostElement(doc, query);
    if (!postEl) {
      return {
        verified: false,
        previousReaction: ReactionType.UNKNOWN,
        verifiedReaction: ReactionType.UNKNOWN,
        errorCode: ErrorCode.POST_NOT_FOUND,
        reason: 'Không tìm thấy đúng bài viết để xác nhận tương tác.',
      };
    }

    // Re-check immediately before clicking
    const before = this.reactionDetector.detectFromPostElement(postEl);
    if (before.reaction !== ReactionType.NONE || !before.actionButton) {
      return {
        verified: false,
        previousReaction: before.reaction,
        verifiedReaction: before.reaction,
        errorCode:
          before.reaction === ReactionType.UNKNOWN ? ErrorCode.REACTION_STATE_UNKNOWN : undefined,
        reason:
          before.reaction === ReactionType.LIKE
            ? 'Bài viết đã được Like trước đó — dừng an toàn.'
            : NON_LIKE_REACTIONS.has(before.reaction)
              ? `Bài viết đã có cảm xúc ${before.reaction} — giữ nguyên cảm xúc.`
              : 'Không xác định được trạng thái tương tác trước khi bấm.',
      };
    }

    if (typeof postEl.scrollIntoView === 'function') {
      postEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }

    // Perform user-confirmed click on the verified post-level Like button
    before.actionButton.click();

    if (verifyDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, verifyDelayMs));
    }

    // Re-verify actual DOM state after interaction
    const after = this.reactionDetector.detectFromPostElement(postEl);
    if (after.reaction === ReactionType.LIKE) {
      return {
        verified: true,
        previousReaction: ReactionType.NONE,
        verifiedReaction: ReactionType.LIKE,
      };
    }

    return {
      verified: false,
      previousReaction: ReactionType.NONE,
      verifiedReaction: after.reaction,
      errorCode: ErrorCode.INTERACTION_NOT_VERIFIED,
      reason: 'Không xác minh được trạng thái Like thực tế sau khi thao tác.',
    };
  }
}
