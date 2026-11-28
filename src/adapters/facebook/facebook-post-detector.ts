import type { RawDiscoveredPost } from '../../domain/entities';
import { ErrorCode, PostType, ReactionType, ScanCoverage } from '../../domain/enums';
import { normalizeFacebookUrl } from '../../domain/rules/link-rules';
import { sanitizePlainText } from '../../utils';
import { FacebookDateParser } from './facebook-date-parser';
import { FacebookLinkParser } from './facebook-link-parser';
import { FacebookReactionDetector } from './facebook-reaction-detector';
import { FacebookSessionDetector } from './facebook-session-detector';
import {
  FACEBOOK_SELECTORS,
  PINNED_TEXT_PATTERNS,
  SPONSORED_LABELS,
  SUGGESTED_LABELS,
} from './selectors';

export interface PostScanResult {
  posts: RawDiscoveredPost[];
  scanCoverage: ScanCoverage;
  skippedNoiseCount: number;
  scrollStepsExecuted?: number;
  haltedErrorCode?: ErrorCode;
  haltedReason?: string;
}

export interface TargetFanpageContext {
  canonicalUrl: string;
  pageSlug?: string;
  facebookPageId?: string;
  pageName?: string;
}

export interface ProgressiveScrollScanOptions {
  timezone?: string;
  startUtc?: string;
  endUtc?: string;
  referenceNowUtc?: Date;
  maxScrollSteps?: number;
  scrollDelayMs?: number;
  initialWaitMs?: number;
  consecutiveOlderStopThreshold?: number;
  autoLikeInPlace?: boolean;
  actionDelayMs?: number;
  verifyLikeTimeoutMs?: number;
}

function normalizePageTitleName(name: string | undefined): string {
  if (!name) return '';
  return name
    .replace(/\s*\|\s*Facebook.*$/i, '')
    .split('|')[0]!
    .trim()
    .toLowerCase();
}

export class FacebookPostDetector {
  constructor(
    private readonly linkParser = new FacebookLinkParser(),
    private readonly dateParser = new FacebookDateParser(),
    private readonly reactionDetector = new FacebookReactionDetector(),
    private readonly sessionDetector = new FacebookSessionDetector(),
  ) {}

  scanDocument(
    doc: Document,
    target: TargetFanpageContext,
    referenceNowUtc: Date = new Date(),
    timezone = 'Asia/Ho_Chi_Minh',
  ): PostScanResult {
    const rawNodes = Array.from(doc.querySelectorAll(FACEBOOK_SELECTORS.articleNodes));
    // Deduplicate elements matched by both [role="article"] and [aria-posinset]
    const seenEls = new Set<Element>();
    const articles: Element[] = [];
    for (const node of rawNodes) {
      if (seenEls.has(node)) continue;
      seenEls.add(node);
      articles.push(node);
    }

    const posts: RawDiscoveredPost[] = [];
    let skippedNoiseCount = 0;

    // Also inspect current document URL slug in case Facebook redirected profile.php?id=... -> /slug
    const liveUrlSlug = this.extractSlugFromUrl(doc.location?.href);
    const effectiveTarget: TargetFanpageContext = {
      ...target,
      pageSlug: target.pageSlug ?? liveUrlSlug,
    };

    for (const article of articles) {
      // Skip empty Comet skeleton placeholders (no text & no links)
      if (this.isEmptySkeleton(article)) {
        skippedNoiseCount++;
        continue;
      }

      // Skip nested articles (comments or embedded quoted articles)
      if (this.isNestedOrCommentArticle(article)) {
        skippedNoiseCount++;
        continue;
      }

      // Skip Sponsored / Ads and Suggested posts
      if (this.isSponsoredOrSuggested(article)) {
        skippedNoiseCount++;
        continue;
      }

      const belongsToTarget = this.verifyTargetFanpageOwnership(article, effectiveTarget, liveUrlSlug);
      if (belongsToTarget === false) {
        skippedNoiseCount++;
        continue;
      }

      const linkInfo = this.extractPostLink(article, effectiveTarget.pageSlug);
      const dateInfo = this.dateParser.extractFromPostElement(article, referenceNowUtc, timezone);
      const reactionInfo = this.reactionDetector.detectFromPostElement(article);
      const contentPreview = this.extractContentPreview(article);
      const isPinned = this.detectPinned(article);
      const postType = this.detectPostType(article, linkInfo?.canonicalUrl);

      // Skip completely empty non-post containers that have no link, no date, and no content
      if (!linkInfo && !dateInfo.parsed.publishedAt && !contentPreview) {
        skippedNoiseCount++;
        continue;
      }

      posts.push({
        facebookPostId:
          article.getAttribute('data-ffa-post-id') ?? linkInfo?.facebookPostId ?? undefined,
        originalUrl: linkInfo?.originalUrl,
        canonicalUrl: linkInfo?.canonicalUrl,
        contentPreview,
        rawDateText: dateInfo.rawDateText,
        isoTimestamp: dateInfo.isoTimestamp ?? dateInfo.parsed.publishedAt,
        unixTimestamp: dateInfo.unixTimestamp,
        postType,
        isPinned,
        reaction: reactionInfo.reaction,
        belongsToTargetFanpage: belongsToTarget,
      });
    }

    const endOfFeed = Boolean(doc.querySelector('[data-ffa-end-of-feed="true"]'));
    return {
      posts,
      scanCoverage: endOfFeed ? ScanCoverage.VERIFIED_COMPLETE : ScanCoverage.OBSERVED_ONLY,
      skippedNoiseCount,
    };
  }

  /**
   * Waits for Facebook Comet SPA feed to hydrate, then progressively scrolls and
   * accumulates posts across virtualized DOM passes.
   * When `autoLikeInPlace` is enabled, likes eligible in-range unreacted posts directly
   * while they are live in the feed DOM (eliminating virtualized POST_NOT_FOUND and
   * Photo/Reel navigation issues), with fixed pacing and strict reaction safety checks.
   */
  async scanWithProgressiveScroll(
    doc: Document,
    win: Window,
    target: TargetFanpageContext,
    options: ProgressiveScrollScanOptions = {},
  ): Promise<PostScanResult> {
    const timezone = options.timezone ?? 'Asia/Ho_Chi_Minh';
    const referenceNowUtc = options.referenceNowUtc ?? new Date();
    const maxScrollSteps = options.maxScrollSteps ?? 150;
    const scrollDelayMs = options.scrollDelayMs ?? 1200;
    const initialWaitMs = options.initialWaitMs ?? 4000;
    const consecutiveOlderStopThreshold = options.consecutiveOlderStopThreshold ?? 5;
    const autoLikeInPlace = options.autoLikeInPlace ?? false;
    const actionDelayMs = options.actionDelayMs ?? 2000;
    const verifyLikeTimeoutMs = options.verifyLikeTimeoutMs ?? 2000;
    const startUtcMs = options.startUtc ? Date.parse(options.startUtc) : Number.NaN;
    const endUtcMs = options.endUtc ? Date.parse(options.endUtc) : Number.NaN;

    // 1. Wait for at least one non-skeleton post to hydrate on Comet SPA
    const waitDeadline = Date.now() + initialWaitMs;
    while (Date.now() < waitDeadline) {
      const initialCheck = this.scanDocument(doc, target, referenceNowUtc, timezone);
      if (initialCheck.posts.length > 0) break;
      await this.sleep(300);
    }

    const accumulated = new Map<string, RawDiscoveredPost>();
    let totalSkippedNoise = 0;
    let consecutiveNoGrowth = 0;
    let scrollStepsExecuted = 0;
    let reachedEndOfFeed = false;
    let likesPerformedInSession = 0;
    let haltedErrorCode: ErrorCode | undefined;
    let haltedReason: string | undefined;

    const isTimestampInRange = (iso: string | undefined): boolean => {
      if (!iso) return false;
      const ts = Date.parse(iso);
      if (Number.isNaN(ts)) return false;
      if (!Number.isNaN(startUtcMs) && ts < startUtcMs) return false;
      if (!Number.isNaN(endUtcMs) && ts > endUtcMs) return false;
      return true;
    };

    const collectAndOptionallyLikePass = async (): Promise<{
      addedCount: number;
      nonPinnedOlderStreak: number;
      endOfFeed: boolean;
      halted: boolean;
    }> => {
      const rawNodes = Array.from(doc.querySelectorAll(FACEBOOK_SELECTORS.articleNodes));
      const seenEls = new Set<Element>();
      const liveUrlSlug = this.extractSlugFromUrl(doc.location?.href);
      const effectiveTarget: TargetFanpageContext = {
        ...target,
        pageSlug: target.pageSlug ?? liveUrlSlug,
      };

      let addedCount = 0;

      for (const article of rawNodes) {
        if (seenEls.has(article)) continue;
        seenEls.add(article);

        if (this.isEmptySkeleton(article) || this.isNestedOrCommentArticle(article) || this.isSponsoredOrSuggested(article)) {
          totalSkippedNoise++;
          continue;
        }

        const belongsToTarget = this.verifyTargetFanpageOwnership(article, effectiveTarget, liveUrlSlug);
        if (belongsToTarget === false) {
          totalSkippedNoise++;
          continue;
        }

        const linkInfo = this.extractPostLink(article, effectiveTarget.pageSlug);
        const dateInfo = this.dateParser.extractFromPostElement(article, referenceNowUtc, timezone);
        const reactionInfo = this.reactionDetector.detectFromPostElement(article);
        const contentPreview = this.extractContentPreview(article);
        const isPinned = this.detectPinned(article);
        const postType = this.detectPostType(article, linkInfo?.canonicalUrl);

        if (!linkInfo && !dateInfo.parsed.publishedAt && !contentPreview) {
          totalSkippedNoise++;
          continue;
        }

        const post: RawDiscoveredPost = {
          facebookPostId:
            article.getAttribute('data-ffa-post-id') ?? linkInfo?.facebookPostId ?? undefined,
          originalUrl: linkInfo?.originalUrl,
          canonicalUrl: linkInfo?.canonicalUrl,
          contentPreview,
          rawDateText: dateInfo.rawDateText,
          isoTimestamp: dateInfo.isoTimestamp ?? dateInfo.parsed.publishedAt,
          unixTimestamp: dateInfo.unixTimestamp,
          postType,
          isPinned,
          reaction: reactionInfo.reaction,
          belongsToTargetFanpage: belongsToTarget,
        };

        const key = this.buildAccumulationKey(post);
        const alreadySeen = accumulated.has(key);

        if (!alreadySeen) {
          addedCount++;
          accumulated.set(key, post);
        } else {
          const existing = accumulated.get(key)!;
          if (!existing.isoTimestamp && post.isoTimestamp) {
            accumulated.set(key, { ...existing, ...post });
          }
          // Never re-attempt auto-like on an already processed post
          continue;
        }

        // In-place sequential auto-like on live feed DOM for eligible posts
        if (
          autoLikeInPlace &&
          post.belongsToTargetFanpage === true &&
          isTimestampInRange(post.isoTimestamp) &&
          post.reaction === ReactionType.NONE &&
          reactionInfo.actionButton
        ) {
          // Session & restriction check before every Like
          const session = this.sessionDetector.detect(doc, doc.location?.href);
          if (!session.isAuthenticated || session.hasPlatformRestriction) {
            haltedErrorCode = session.errorCode ?? ErrorCode.PLATFORM_RESTRICTION;
            haltedReason = session.reason;
            return { addedCount, nonPinnedOlderStreak: 0, endOfFeed: false, halted: true };
          }

          // Fixed pacing cooldown between consecutive Like actions
          if (likesPerformedInSession > 0 && actionDelayMs > 0) {
            await this.sleep(actionDelayMs);
          }

          // Re-verify reaction immediately before clicking (never unlike, never overwrite other reactions)
          const beforeClick = this.reactionDetector.detectFromPostElement(article);
          if (beforeClick.reaction === ReactionType.NONE && beforeClick.actionButton) {
            if (typeof article.scrollIntoView === 'function') {
              try {
                article.scrollIntoView({ behavior: 'instant' as ScrollBehavior, block: 'center' });
              } catch {
                // ignore
              }
            }
            if (typeof beforeClick.actionButton.focus === 'function') {
              beforeClick.actionButton.focus();
            }
            beforeClick.actionButton.click();
            likesPerformedInSession++;

            // Poll to verify actual LIKE state committed on this live post element
            const pollInterval = Math.min(250, Math.max(10, verifyLikeTimeoutMs));
            const verifyDeadline = Date.now() + Math.max(0, verifyLikeTimeoutMs);
            let verifiedReaction: ReactionType = ReactionType.NONE;
            do {
              if (verifyLikeTimeoutMs > 0) await this.sleep(pollInterval);
              const afterClick = this.reactionDetector.detectFromPostElement(article);
              verifiedReaction = afterClick.reaction;
              if (verifiedReaction === ReactionType.LIKE) break;
            } while (Date.now() < verifyDeadline);

            accumulated.set(key, {
              ...post,
              reaction: verifiedReaction,
              autoLikeAttempted: true,
              autoLikeVerified: verifiedReaction === ReactionType.LIKE,
            });
          } else {
            // Reaction changed before click (e.g. already LIKE or LOVE) — preserve it safely
            accumulated.set(key, { ...post, reaction: beforeClick.reaction });
          }
        }
      }

      // Evaluate trailing older streak across accumulated non-pinned posts
      let nonPinnedOlderStreak = 0;
      if (!Number.isNaN(startUtcMs)) {
        const allValues = Array.from(accumulated.values());
        for (let i = allValues.length - 1; i >= 0; i--) {
          const p = allValues[i]!;
          if (p.isPinned) continue;
          const ts = p.isoTimestamp ? Date.parse(p.isoTimestamp) : Number.NaN;
          if (Number.isNaN(ts)) continue;
          if (ts < startUtcMs) {
            nonPinnedOlderStreak++;
          } else {
            break;
          }
        }
      }

      const endOfFeed = Boolean(doc.querySelector('[data-ffa-end-of-feed="true"]'));
      return { addedCount, nonPinnedOlderStreak, endOfFeed, halted: false };
    };

    const firstPass = await collectAndOptionallyLikePass();
    if (firstPass.halted) {
      return {
        posts: Array.from(accumulated.values()),
        scanCoverage: ScanCoverage.OBSERVED_ONLY,
        skippedNoiseCount: totalSkippedNoise,
        scrollStepsExecuted,
        haltedErrorCode,
        haltedReason,
      };
    }
    if (firstPass.endOfFeed) {
      reachedEndOfFeed = true;
    }

    let lastScrollHeight = doc.documentElement?.scrollHeight ?? 0;

    for (let step = 0; step < maxScrollSteps && !reachedEndOfFeed; step++) {
      const session = this.sessionDetector.detect(doc, doc.location?.href);
      if (!session.isAuthenticated || session.hasPlatformRestriction) {
        haltedErrorCode = session.errorCode ?? ErrorCode.PLATFORM_RESTRICTION;
        haltedReason = session.reason;
        break;
      }

      if (firstPass.nonPinnedOlderStreak >= consecutiveOlderStopThreshold) {
        break;
      }

      // Advance down the feed; when stalled, scroll straight to bottom to trigger Facebook's infinite-scroll sentinel
      if (consecutiveNoGrowth >= 1) {
        const bottom = doc.documentElement?.scrollHeight ?? 0;
        win.scrollTo({ top: bottom, behavior: 'instant' as ScrollBehavior });
      } else {
        const delta = Math.max(850, Math.floor((win.innerHeight || 900) * 1.15));
        win.scrollBy({ top: delta, behavior: 'instant' as ScrollBehavior });
      }
      scrollStepsExecuted++;

      await this.sleep(scrollDelayMs);

      const passResult = await collectAndOptionallyLikePass();
      if (passResult.halted) break;
      if (passResult.endOfFeed) {
        reachedEndOfFeed = true;
        break;
      }
      if (passResult.nonPinnedOlderStreak >= consecutiveOlderStopThreshold) {
        break;
      }

      const currentScrollHeight = doc.documentElement?.scrollHeight ?? 0;
      if (passResult.addedCount === 0 && currentScrollHeight <= lastScrollHeight) {
        consecutiveNoGrowth++;
        if (consecutiveNoGrowth >= 5) {
          break;
        }
      } else {
        consecutiveNoGrowth = 0;
      }
      lastScrollHeight = Math.max(lastScrollHeight, currentScrollHeight);
    }

    try {
      win.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    } catch {
      // Ignore in non-scrollable environments
    }

    return {
      posts: Array.from(accumulated.values()),
      scanCoverage: reachedEndOfFeed ? ScanCoverage.VERIFIED_COMPLETE : ScanCoverage.OBSERVED_ONLY,
      skippedNoiseCount: totalSkippedNoise,
      scrollStepsExecuted,
      haltedErrorCode,
      haltedReason,
    };
  }

  private buildAccumulationKey(post: RawDiscoveredPost): string {
    if (post.facebookPostId) return `fbid:${post.facebookPostId}`;
    if (post.canonicalUrl) return `url:${post.canonicalUrl.toLowerCase()}`;
    return `fallback:${post.isoTimestamp ?? ''}:${(post.contentPreview ?? '').slice(0, 60)}`;
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  private extractSlugFromUrl(rawUrl: string | undefined): string | undefined {
    if (!rawUrl) return undefined;
    const norm = normalizeFacebookUrl(rawUrl);
    if (!norm.ok) return undefined;
    const first = norm.url.pathname.split('/').filter(Boolean)[0]?.toLowerCase();
    if (!first || first === 'profile.php' || first === 'pages') return undefined;
    return first;
  }

  private isEmptySkeleton(article: Element): boolean {
    const hasText = (article.textContent ?? '').trim().length > 0;
    if (hasText) return false;
    return !article.querySelector('a[href], img, video');
  }

  private isNestedOrCommentArticle(article: Element): boolean {
    if (article.matches(FACEBOOK_SELECTORS.commentContainers)) return true;
    const parentArticle = article.parentElement?.closest(FACEBOOK_SELECTORS.articleNodes);
    if (parentArticle && parentArticle !== article) return true;
    const parentComment = article.parentElement?.closest(FACEBOOK_SELECTORS.commentContainers);
    if (parentComment) return true;
    return false;
  }

  private isSponsoredOrSuggested(article: Element): boolean {
    if (article.getAttribute('data-ffa-sponsored') === 'true') return true;
    if (article.getAttribute('data-ffa-suggested') === 'true') return true;

    const headerText = this.getNonCommentText(article, 400).toLowerCase();
    if (SPONSORED_LABELS.some((label) => headerText.includes(label))) return true;
    if (SUGGESTED_LABELS.some((label) => headerText.includes(label))) return true;
    return false;
  }

  private verifyTargetFanpageOwnership(
    article: Element,
    target: TargetFanpageContext,
    liveUrlSlug?: string,
  ): boolean | null {
    const explicitAuthorSlug = article.getAttribute('data-ffa-author-slug')?.toLowerCase();
    const explicitAuthorId = article.getAttribute('data-ffa-author-id');
    if (explicitAuthorId && target.facebookPageId) {
      return explicitAuthorId === target.facebookPageId;
    }
    if (explicitAuthorSlug && (target.pageSlug || liveUrlSlug)) {
      const expectedSlugs = new Set(
        [target.pageSlug?.toLowerCase(), liveUrlSlug?.toLowerCase()].filter(Boolean),
      );
      return expectedSlugs.has(explicitAuthorSlug);
    }

    // Gather candidate author links (preferring Comet profile_name and headings, skipping /stories/)
    const authorCandidates = Array.from(
      article.querySelectorAll<HTMLAnchorElement>(FACEBOOK_SELECTORS.postAuthorLink),
    ).filter((a) => !a.closest(FACEBOOK_SELECTORS.commentContainers) && !/\/stories\//i.test(a.getAttribute('href') ?? ''));

    // Fallback: first non-story, non-post link in top of article (Comet sometimes puts author in plain <a role="link">)
    if (authorCandidates.length === 0) {
      const genericLinks = Array.from(article.querySelectorAll<HTMLAnchorElement>('a[href]')).filter(
        (a) => {
          if (a.closest(FACEBOOK_SELECTORS.commentContainers)) return false;
          if (a.closest(FACEBOOK_SELECTORS.sharedOriginContainers)) return false;
          const href = a.getAttribute('href') ?? '';
          if (!href || /\/(stories|posts|reel|reels|videos|photos|photo|permalink\.php)/i.test(href)) {
            return false;
          }
          return (a.textContent ?? '').trim().length > 1;
        },
      );
      if (genericLinks[0]) authorCandidates.push(genericLinks[0]);
    }

    const authorLink = authorCandidates[0];
    if (!authorLink) return null;

    const targetNorm = normalizeFacebookUrl(target.canonicalUrl);
    const expectedSlugs = new Set<string>();
    if (target.pageSlug) expectedSlugs.add(target.pageSlug.toLowerCase());
    if (liveUrlSlug) expectedSlugs.add(liveUrlSlug.toLowerCase());
    if (targetNorm.ok) {
      const seg = targetNorm.url.pathname.split('/').filter(Boolean)[0]?.toLowerCase();
      if (seg && seg !== 'profile.php' && seg !== 'pages') expectedSlugs.add(seg);
    }
    const targetId = target.facebookPageId ?? (targetNorm.ok ? targetNorm.url.searchParams.get('id') : null);
    const normalizedTargetName = normalizePageTitleName(target.pageName);

    const href = authorLink.getAttribute('href');
    if (href) {
      try {
        const normalized = normalizeFacebookUrl(new URL(href, 'https://www.facebook.com').toString());
        if (normalized.ok) {
          const authorFirstSeg = normalized.url.pathname.split('/').filter(Boolean)[0]?.toLowerCase();
          if (authorFirstSeg && authorFirstSeg !== 'profile.php' && expectedSlugs.size > 0) {
            if (expectedSlugs.has(authorFirstSeg)) return true;
          }
          const authorId = normalized.url.searchParams.get('id');
          if (targetId && authorId) {
            return targetId === authorId;
          }
          // If author slug clearly points to a DIFFERENT named page and name doesn't match, exclude it
          if (authorFirstSeg && authorFirstSeg !== 'profile.php' && expectedSlugs.size > 0) {
            const authorName = sanitizePlainText(authorLink.textContent, 120).toLowerCase();
            if (normalizedTargetName && authorName && authorName === normalizedTargetName) {
              return true;
            }
            return false;
          }
        }
      } catch {
        // Fallback to name comparison
      }
    }

    const authorName = sanitizePlainText(authorLink.textContent, 120).toLowerCase();
    if (authorName && normalizedTargetName) {
      return authorName === normalizedTargetName;
    }

    return null;
  }

  private extractPostLink(article: Element, pageSlug?: string) {
    const links = Array.from(article.querySelectorAll<HTMLAnchorElement>(FACEBOOK_SELECTORS.postTimestampLink));
    let fallbackParsed: ReturnType<FacebookLinkParser['parsePostHref']> = null;

    for (const link of links) {
      if (link.closest(FACEBOOK_SELECTORS.commentContainers)) continue;
      if (link.closest(FACEBOOK_SELECTORS.sharedOriginContainers)) continue;
      const href = link.getAttribute('href');
      if (!href || /\/stories\//i.test(href) || /[?&]comment_id=/i.test(href)) continue;
      const parsed = this.linkParser.parsePostHref(href);
      if (!parsed?.canonicalUrl) continue;

      // Prefer direct post / permalink / reel / video links
      if (parsed.facebookPostId && /\/(posts|reel|reels|videos)\/|permalink\.php|story_fbid=/i.test(parsed.canonicalUrl)) {
        return parsed;
      }

      // Extract parent post ID from multi-photo set=pcb.<postId> parameter when present
      const pcbMatch = parsed.canonicalUrl.match(/[?&]set=pcb\.(\d+)/i);
      if (pcbMatch?.[1]) {
        const postId = pcbMatch[1];
        return {
          ...parsed,
          facebookPostId: postId,
          canonicalUrl: pageSlug
            ? `https://www.facebook.com/${pageSlug}/posts/${postId}`
            : parsed.canonicalUrl,
        };
      }

      if (!fallbackParsed) {
        fallbackParsed = parsed;
      }
    }
    return fallbackParsed;
  }

  private extractContentPreview(article: Element): string {
    const messageEl = article.querySelector(FACEBOOK_SELECTORS.postMessage);
    if (messageEl && !messageEl.closest(FACEBOOK_SELECTORS.commentContainers)) {
      return sanitizePlainText(messageEl.textContent);
    }
    return sanitizePlainText(this.getNonCommentText(article, 320));
  }

  private getNonCommentText(article: Element, limit: number): string {
    const parts: string[] = [];
    let len = 0;
    const walker = article.ownerDocument.createTreeWalker(article, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node && len < limit) {
      const parentEl = node.parentElement;
      if (
        parentEl &&
        parentEl.getAttribute('aria-hidden') !== 'true' &&
        !parentEl.closest(FACEBOOK_SELECTORS.commentContainers) &&
        !parentEl.closest(FACEBOOK_SELECTORS.postActionBar)
      ) {
        const text = node.textContent?.trim();
        // Skip Facebook Comet anti-scraper decoy text ("FacebookFacebookFacebook...")
        if (text && !/^(facebook){3,}$/i.test(text)) {
          parts.push(text);
          len += text.length + 1;
        }
      }
      node = walker.nextNode();
    }
    return parts.join(' ').slice(0, limit);
  }

  private detectPinned(article: Element): boolean {
    if (article.getAttribute('data-ffa-pinned') === 'true') return true;
    if (article.querySelector(FACEBOOK_SELECTORS.pinnedIndicators)) return true;
    const topText = this.getNonCommentText(article, 200);
    return PINNED_TEXT_PATTERNS.some((p) => p.test(topText));
  }

  private detectPostType(article: Element, canonicalUrl?: string): PostType {
    const explicitType = article.getAttribute('data-ffa-post-type')?.toUpperCase();
    if (explicitType && explicitType in PostType) {
      return explicitType as PostType;
    }
    if (canonicalUrl && /\/reels?\//i.test(canonicalUrl)) return PostType.REEL;
    if (article.querySelector(FACEBOOK_SELECTORS.sharedOriginContainers)) return PostType.SHARE;
    if (
      (canonicalUrl && /\/videos?\//i.test(canonicalUrl)) ||
      article.querySelector(FACEBOOK_SELECTORS.videoElements)
    ) {
      return PostType.VIDEO;
    }
    if (
      (canonicalUrl && /\/photos?\//i.test(canonicalUrl)) ||
      article.querySelector(FACEBOOK_SELECTORS.photoElements)
    ) {
      return PostType.PHOTO;
    }
    if (this.extractContentPreview(article).length > 0) {
      return PostType.TEXT;
    }
    return PostType.UNKNOWN;
  }
}
