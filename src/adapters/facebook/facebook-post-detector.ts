import type { RawDiscoveredPost } from '../../domain/entities';
import { PostType, ScanCoverage } from '../../domain/enums';
import { normalizeFacebookUrl } from '../../domain/rules/link-rules';
import { sanitizePlainText } from '../../utils';
import { FacebookDateParser } from './facebook-date-parser';
import { FacebookLinkParser } from './facebook-link-parser';
import { FacebookReactionDetector } from './facebook-reaction-detector';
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
}

export interface TargetFanpageContext {
  canonicalUrl: string;
  pageSlug?: string;
  facebookPageId?: string;
  pageName?: string;
}

export class FacebookPostDetector {
  constructor(
    private readonly linkParser = new FacebookLinkParser(),
    private readonly dateParser = new FacebookDateParser(),
    private readonly reactionDetector = new FacebookReactionDetector(),
  ) {}

  scanDocument(
    doc: Document,
    target: TargetFanpageContext,
    referenceNowUtc: Date = new Date(),
    timezone = 'Asia/Ho_Chi_Minh',
  ): PostScanResult {
    const articles = Array.from(doc.querySelectorAll(FACEBOOK_SELECTORS.articleNodes));
    const posts: RawDiscoveredPost[] = [];
    let skippedNoiseCount = 0;

    for (const article of articles) {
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

      const belongsToTarget = this.verifyTargetFanpageOwnership(article, target);
      if (belongsToTarget === false) {
        skippedNoiseCount++;
        continue;
      }

      const linkInfo = this.extractPostLink(article);
      const dateInfo = this.dateParser.extractFromPostElement(article, referenceNowUtc, timezone);
      const reactionInfo = this.reactionDetector.detectFromPostElement(article);
      const contentPreview = this.extractContentPreview(article);
      const isPinned = this.detectPinned(article);
      const postType = this.detectPostType(article, linkInfo?.canonicalUrl);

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

    // Never claim verified complete on infinite-scroll Facebook feeds unless explicitly marked end-of-feed
    const endOfFeed = Boolean(doc.querySelector('[data-ffa-end-of-feed="true"]'));
    return {
      posts,
      scanCoverage: endOfFeed ? ScanCoverage.VERIFIED_COMPLETE : ScanCoverage.OBSERVED_ONLY,
      skippedNoiseCount,
    };
  }

  private isNestedOrCommentArticle(article: Element): boolean {
    if (article.matches(FACEBOOK_SELECTORS.commentContainers)) return true;
    const parentArticle = article.parentElement?.closest(FACEBOOK_SELECTORS.articleNodes);
    if (parentArticle) return true;
    const parentComment = article.parentElement?.closest(FACEBOOK_SELECTORS.commentContainers);
    if (parentComment) return true;
    return false;
  }

  private isSponsoredOrSuggested(article: Element): boolean {
    if (article.getAttribute('data-ffa-sponsored') === 'true') return true;
    if (article.getAttribute('data-ffa-suggested') === 'true') return true;

    // Inspect header text only (first 400 chars excluding comments)
    const headerClone = this.getNonCommentText(article, 400).toLowerCase();
    if (SPONSORED_LABELS.some((label) => headerClone.includes(label))) return true;
    if (SUGGESTED_LABELS.some((label) => headerClone.includes(label))) return true;
    return false;
  }

  private verifyTargetFanpageOwnership(article: Element, target: TargetFanpageContext): boolean | null {
    // Explicit test/adapter attribute
    const explicitAuthorSlug = article.getAttribute('data-ffa-author-slug')?.toLowerCase();
    const explicitAuthorId = article.getAttribute('data-ffa-author-id');
    if (explicitAuthorId && target.facebookPageId) {
      return explicitAuthorId === target.facebookPageId;
    }
    if (explicitAuthorSlug && target.pageSlug) {
      return explicitAuthorSlug === target.pageSlug.toLowerCase();
    }

    const authorLink = article.querySelector<HTMLAnchorElement>(FACEBOOK_SELECTORS.postAuthorLink);
    if (!authorLink) return null;

    const href = authorLink.getAttribute('href');
    if (href) {
      const normalized = normalizeFacebookUrl(new URL(href, 'https://www.facebook.com').toString());
      if (normalized.ok) {
        const authorPath = normalized.url.pathname.toLowerCase();
        const targetNorm = normalizeFacebookUrl(target.canonicalUrl);
        if (targetNorm.ok) {
          const targetFirstSeg = targetNorm.url.pathname.split('/').filter(Boolean)[0]?.toLowerCase();
          const authorFirstSeg = authorPath.split('/').filter(Boolean)[0]?.toLowerCase();
          if (targetFirstSeg && authorFirstSeg && targetFirstSeg !== 'profile.php') {
            return authorFirstSeg === targetFirstSeg;
          }
          const targetId = target.facebookPageId ?? targetNorm.url.searchParams.get('id');
          const authorId = normalized.url.searchParams.get('id');
          if (targetId && authorId) {
            return targetId === authorId;
          }
        }
      }
    }

    const authorName = sanitizePlainText(authorLink.textContent, 120).toLowerCase();
    if (authorName && target.pageName) {
      return authorName === target.pageName.toLowerCase();
    }

    return null;
  }

  private extractPostLink(article: Element) {
    const links = Array.from(article.querySelectorAll<HTMLAnchorElement>(FACEBOOK_SELECTORS.postTimestampLink));
    for (const link of links) {
      if (link.closest(FACEBOOK_SELECTORS.commentContainers)) continue;
      if (link.closest(FACEBOOK_SELECTORS.sharedOriginContainers)) continue;
      const href = link.getAttribute('href');
      const parsed = this.linkParser.parsePostHref(href);
      if (parsed?.canonicalUrl) return parsed;
    }
    return null;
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
        !parentEl.closest(FACEBOOK_SELECTORS.commentContainers) &&
        !parentEl.closest(FACEBOOK_SELECTORS.postActionBar)
      ) {
        const text = node.textContent?.trim();
        if (text) {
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
