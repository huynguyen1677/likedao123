import { ErrorCode, NON_LIKE_REACTIONS, ReactionType } from '../../domain/enums';
import { FacebookPostLocator, type PostLocatorQuery } from './facebook-post-locator';
import { FacebookReactionDetector } from './facebook-reaction-detector';
import { FacebookSessionDetector } from './facebook-session-detector';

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
    private readonly sessionDetector = new FacebookSessionDetector(),
  ) {}

  preCheck(doc: Document, query: PostLocatorQuery): PreCheckResult {
    const session = this.sessionDetector.detect(doc, query.currentUrl);
    if (session.hasPlatformRestriction || session.errorCode === ErrorCode.PLATFORM_RESTRICTION) {
      return {
        found: false,
        reaction: ReactionType.UNKNOWN,
        canInteract: false,
        errorCode: ErrorCode.PLATFORM_RESTRICTION,
        reason: session.reason,
      };
    }
    const postEl = this.postLocator.locatePostElement(doc, query);
    return this.evaluatePostElement(postEl);
  }

  /**
   * Waits briefly for Facebook Comet SPA to render the post after navigation,
   * then performs the pre-interaction safety check.
   */
  async preCheckWithWait(
    doc: Document,
    query: PostLocatorQuery,
    waitTimeoutMs = 4500,
  ): Promise<PreCheckResult> {
    const session = this.sessionDetector.detect(doc, query.currentUrl);
    if (session.hasPlatformRestriction || session.errorCode === ErrorCode.PLATFORM_RESTRICTION) {
      return {
        found: false,
        reaction: ReactionType.UNKNOWN,
        canInteract: false,
        errorCode: ErrorCode.PLATFORM_RESTRICTION,
        reason: session.reason,
      };
    }
    const postEl = await this.postLocator.waitForPostElement(doc, query, waitTimeoutMs);
    return this.evaluatePostElement(postEl);
  }

  private evaluatePostElement(postEl: HTMLElement | null): PreCheckResult {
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
   * Executes a single user-confirmed Like interaction and polls DOM to verify the actual post-click state.
   */
  async executeConfirmedLike(
    doc: Document,
    query: PostLocatorQuery,
    verifyTimeoutMs = 2500,
    locateWaitMs = 4500,
  ): Promise<InteractionExecutionResult> {
    const session = this.sessionDetector.detect(doc, query.currentUrl);
    if (session.hasPlatformRestriction || session.errorCode === ErrorCode.PLATFORM_RESTRICTION) {
      return {
        verified: false,
        previousReaction: ReactionType.UNKNOWN,
        verifiedReaction: ReactionType.UNKNOWN,
        errorCode: ErrorCode.PLATFORM_RESTRICTION,
        reason: session.reason,
      };
    }

    const postEl = await this.postLocator.waitForPostElement(doc, query, locateWaitMs);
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
      postEl.scrollIntoView({ behavior: 'instant' as ScrollBehavior, block: 'center' });
    }

    // Perform user-confirmed click on the verified post-level Like button
    const btn = before.actionButton;
    if (typeof btn.focus === 'function') {
      btn.focus();
    }
    btn.click();

    // Poll until Facebook Comet commits the Like state (bounded by verifyTimeoutMs)
    const pollInterval = Math.min(250, Math.max(10, verifyTimeoutMs));
    const deadline = Date.now() + Math.max(0, verifyTimeoutMs);
    let lastObserved: ReactionType = ReactionType.NONE;

    do {
      if (verifyTimeoutMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, pollInterval));
      }
      // Re-locate post in case React replaced DOM subtree during mutation
      const currentPostEl = this.postLocator.locatePostElement(doc, query) ?? postEl;
      const after = this.reactionDetector.detectFromPostElement(currentPostEl);
      lastObserved = after.reaction;
      if (after.reaction === ReactionType.LIKE) {
        return {
          verified: true,
          previousReaction: ReactionType.NONE,
          verifiedReaction: ReactionType.LIKE,
        };
      }
    } while (Date.now() < deadline);

    return {
      verified: false,
      previousReaction: ReactionType.NONE,
      verifiedReaction: lastObserved,
      errorCode: ErrorCode.INTERACTION_NOT_VERIFIED,
      reason: 'Không xác minh được trạng thái Like thực tế sau khi thao tác.',
    };
  }
}
