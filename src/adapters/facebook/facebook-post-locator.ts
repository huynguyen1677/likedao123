import { normalizeFacebookUrl } from '../../domain/rules/link-rules';
import { FacebookLinkParser } from './facebook-link-parser';
import { FACEBOOK_SELECTORS } from './selectors';

export interface PostLocatorQuery {
  facebookPostId?: string;
  canonicalUrl?: string;
  currentUrl?: string;
  contentPreview?: string;
}

function isUrlMatchingPost(rawUrl: string | undefined, query: PostLocatorQuery): boolean {
  if (!rawUrl) return false;
  const lower = rawUrl.toLowerCase();

  if (query.facebookPostId && query.facebookPostId.length >= 4) {
    if (lower.includes(query.facebookPostId.toLowerCase())) {
      return true;
    }
  }

  if (query.canonicalUrl) {
    const normCurrent = normalizeFacebookUrl(rawUrl);
    const normTarget = normalizeFacebookUrl(query.canonicalUrl);
    if (normCurrent.ok && normTarget.ok) {
      if (normCurrent.canonicalKey === normTarget.canonicalKey) return true;
    }
  }

  return false;
}

export class FacebookPostLocator {
  constructor(private readonly linkParser = new FacebookLinkParser()) {}

  locatePostElement(doc: Document, query: PostLocatorQuery): HTMLElement | null {
    const rawNodes = Array.from(doc.querySelectorAll<HTMLElement>(FACEBOOK_SELECTORS.articleNodes));
    const seen = new Set<HTMLElement>();
    const articles: HTMLElement[] = [];
    for (const el of rawNodes) {
      if (seen.has(el)) continue;
      seen.add(el);
      articles.push(el);
    }

    // Pass 1: Match specific article on a feed or permalink page by post ID or canonical URL
    for (const article of articles) {
      if (article.matches(FACEBOOK_SELECTORS.commentContainers)) continue;
      const parentArticle = article.parentElement?.closest(FACEBOOK_SELECTORS.articleNodes);
      if (parentArticle && parentArticle !== article) continue;

      if (query.facebookPostId) {
        const attrId = article.getAttribute('data-ffa-post-id');
        if (attrId && attrId === query.facebookPostId) {
          return article;
        }
      }

      const links = Array.from(
        article.querySelectorAll<HTMLAnchorElement>(FACEBOOK_SELECTORS.postTimestampLink),
      );
      for (const link of links) {
        if (link.closest(FACEBOOK_SELECTORS.commentContainers)) continue;
        if (link.closest(FACEBOOK_SELECTORS.sharedOriginContainers)) continue;
        const href = link.getAttribute('href');
        if (!href || /\/stories\//i.test(href)) continue;

        if (query.facebookPostId && href.includes(query.facebookPostId)) {
          return article;
        }

        const parsed = this.linkParser.parsePostHref(href);
        if (!parsed) continue;
        if (query.facebookPostId && parsed.facebookPostId === query.facebookPostId) {
          return article;
        }
        if (
          query.canonicalUrl &&
          parsed.canonicalUrl &&
          parsed.canonicalUrl.toLowerCase() === query.canonicalUrl.toLowerCase()
        ) {
          return article;
        }
      }
    }

    // Pass 2: Dedicated Single-Post / Reel / Photo / Video permalink page
    // When the browser is ALREADY on the exact post's URL, Facebook Comet (especially Reels & Photo Viewer)
    // often renders the post inside [role="dialog"] or [role="main"] instead of a feed [role="article"].
    const currentUrl = query.currentUrl ?? doc.location?.href;
    if (isUrlMatchingPost(currentUrl, query)) {
      // 2a. First non-comment, non-empty top-level article on the permalink page
      for (const article of articles) {
        if (article.matches(FACEBOOK_SELECTORS.commentContainers)) continue;
        const parentArticle = article.parentElement?.closest(FACEBOOK_SELECTORS.articleNodes);
        if (parentArticle && parentArticle !== article) continue;
        if ((article.textContent ?? '').trim().length > 0) {
          return article;
        }
      }

      // 2b. Photo / Theater dialog container
      const dialogs = Array.from(doc.querySelectorAll<HTMLElement>('[role="dialog"]'));
      for (const dialog of dialogs) {
        if (dialog.querySelector(FACEBOOK_SELECTORS.reactionButtons)) {
          return dialog;
        }
      }

      // 2c. Main region (Reels / Watch / Video standalone pages)
      const main = doc.querySelector<HTMLElement>(FACEBOOK_SELECTORS.mainRegion);
      if (main && main.querySelector(FACEBOOK_SELECTORS.reactionButtons)) {
        return main;
      }
    }

    // Pass 3: Safe fallback on Fanpage feed for posts where Comet deferred populating permalink hrefs
    // (only matches when an article's story message clearly contains a distinctive prefix of contentPreview)
    const snippet = query.contentPreview?.replace(/…$/, '').trim();
    if (snippet && snippet.length >= 24) {
      const probe = snippet.slice(0, 48).toLowerCase();
      for (const article of articles) {
        if (article.matches(FACEBOOK_SELECTORS.commentContainers)) continue;
        const parentArticle = article.parentElement?.closest(FACEBOOK_SELECTORS.articleNodes);
        if (parentArticle && parentArticle !== article) continue;
        const msgEl = article.querySelector(FACEBOOK_SELECTORS.postMessage);
        const text = (msgEl?.textContent ?? article.textContent ?? '').replace(/\s+/g, ' ').toLowerCase();
        if (text.includes(probe)) {
          return article;
        }
      }
    }

    return null;
  }

  /**
   * Waits for Facebook Comet SPA to hydrate the target post element after navigation.
   */
  async waitForPostElement(
    doc: Document,
    query: PostLocatorQuery,
    timeoutMs = 5000,
    pollIntervalMs = 250,
  ): Promise<HTMLElement | null> {
    const immediate = this.locatePostElement(doc, query);
    if (immediate) return immediate;

    if (timeoutMs <= 0) return null;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, pollIntervalMs));
      const found = this.locatePostElement(doc, query);
      if (found) return found;
    }
    return null;
  }
}
