import { FacebookDateParser } from './facebook-date-parser';
import {
  FacebookInteractionVerifier,
  type InteractionExecutionResult,
  type PreCheckResult,
} from './facebook-interaction-verifier';
import { FacebookLinkParser } from './facebook-link-parser';
import { FacebookPageDetector, type PageDetectionResult } from './facebook-page-detector';
import {
  FacebookPostDetector,
  type PostScanResult,
  type ProgressiveScrollScanOptions,
  type TargetFanpageContext,
} from './facebook-post-detector';
import { FacebookPostLocator, type PostLocatorQuery } from './facebook-post-locator';
import { FacebookReactionDetector } from './facebook-reaction-detector';
import {
  FacebookSessionDetector,
  type SessionDetectionResult,
} from './facebook-session-detector';

/**
 * Facade isolating all Facebook DOM-dependent operations behind a single replaceable boundary.
 */
export class FacebookAdapter {
  readonly linkParser: FacebookLinkParser;
  readonly sessionDetector: FacebookSessionDetector;
  readonly pageDetector: FacebookPageDetector;
  readonly dateParser: FacebookDateParser;
  readonly reactionDetector: FacebookReactionDetector;
  readonly postDetector: FacebookPostDetector;
  readonly postLocator: FacebookPostLocator;
  readonly interactionVerifier: FacebookInteractionVerifier;

  constructor() {
    this.linkParser = new FacebookLinkParser();
    this.sessionDetector = new FacebookSessionDetector();
    this.pageDetector = new FacebookPageDetector();
    this.dateParser = new FacebookDateParser();
    this.reactionDetector = new FacebookReactionDetector();
    this.postDetector = new FacebookPostDetector(
      this.linkParser,
      this.dateParser,
      this.reactionDetector,
      this.sessionDetector,
    );
    this.postLocator = new FacebookPostLocator(this.linkParser);
    this.interactionVerifier = new FacebookInteractionVerifier(
      this.postLocator,
      this.reactionDetector,
    );
  }

  detectSession(doc: Document, currentUrl?: string): SessionDetectionResult {
    return this.sessionDetector.detect(doc, currentUrl);
  }

  detectPage(doc: Document, currentUrl?: string): PageDetectionResult {
    return this.pageDetector.detect(doc, currentUrl);
  }

  scanVisiblePosts(
    doc: Document,
    target: TargetFanpageContext,
    referenceNowUtc: Date = new Date(),
    timezone = 'Asia/Ho_Chi_Minh',
  ): PostScanResult {
    return this.postDetector.scanDocument(doc, target, referenceNowUtc, timezone);
  }

  scanWithProgressiveScroll(
    doc: Document,
    win: Window,
    target: TargetFanpageContext,
    options?: ProgressiveScrollScanOptions,
  ): Promise<PostScanResult> {
    return this.postDetector.scanWithProgressiveScroll(doc, win, target, options);
  }

  preCheckPostInteraction(doc: Document, query: PostLocatorQuery): PreCheckResult {
    return this.interactionVerifier.preCheck(doc, query);
  }

  preCheckPostInteractionAsync(
    doc: Document,
    query: PostLocatorQuery,
    waitTimeoutMs = 4500,
  ): Promise<PreCheckResult> {
    return this.interactionVerifier.preCheckWithWait(doc, query, waitTimeoutMs);
  }

  confirmPostLike(
    doc: Document,
    query: PostLocatorQuery,
    verifyTimeoutMs = 2500,
    locateWaitMs = 4500,
  ): Promise<InteractionExecutionResult> {
    return this.interactionVerifier.executeConfirmedLike(doc, query, verifyTimeoutMs, locateWaitMs);
  }
}
