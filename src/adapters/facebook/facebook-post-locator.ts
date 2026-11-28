import { FacebookLinkParser } from './facebook-link-parser';
import { FACEBOOK_SELECTORS } from './selectors';

export interface PostLocatorQuery {
  facebookPostId?: string;
  canonicalUrl?: string;
}

export class FacebookPostLocator {
  constructor(private readonly linkParser = new FacebookLinkParser()) {}

  locatePostElement(doc: Document, query: PostLocatorQuery): HTMLElement | null {
    const articles = Array.from(doc.querySelectorAll<HTMLElement>(FACEBOOK_SELECTORS.articleNodes));

    for (const article of articles) {
      // Never locate inside comment containers or nested articles
      if (article.matches(FACEBOOK_SELECTORS.commentContainers)) continue;
      if (article.parentElement?.closest(FACEBOOK_SELECTORS.articleNodes)) continue;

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
        const parsed = this.linkParser.parsePostHref(link.getAttribute('href'));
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

    return null;
  }
}
