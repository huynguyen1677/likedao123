import { ErrorCode } from '../../domain/enums';
import { normalizeFacebookUrl } from '../../domain/rules/link-rules';
import { sanitizePlainText } from '../../utils';
import { FACEBOOK_SELECTORS, PAGE_UNAVAILABLE_PATTERNS } from './selectors';

export interface PageDetectionResult {
  isSupportedFanpage: boolean;
  pageName?: string;
  facebookPageId?: string;
  canonicalUrl?: string;
  pageSlug?: string;
  errorCode?: ErrorCode;
  reason?: string;
}

export class FacebookPageDetector {
  detect(doc: Document, currentUrl?: string): PageDetectionResult {
    const rawUrl = currentUrl ?? doc.location?.href ?? '';
    const normalized = normalizeFacebookUrl(rawUrl);

    if (!normalized.ok) {
      return {
        isSupportedFanpage: false,
        errorCode: ErrorCode.INVALID_URL,
        reason: normalized.errorMessage,
      };
    }

    const pathLower = normalized.url.pathname.toLowerCase();

    // Check unavailable / 404 page text
    const mainEl = doc.querySelector(FACEBOOK_SELECTORS.mainRegion);
    const inspectionText = (mainEl?.textContent ?? doc.body?.textContent ?? '').slice(0, 2000);
    for (const pattern of PAGE_UNAVAILABLE_PATTERNS) {
      if (pattern.test(inspectionText)) {
        return {
          isSupportedFanpage: false,
          canonicalUrl: normalized.normalizedUrl,
          errorCode: ErrorCode.PAGE_UNAVAILABLE,
          reason: 'Nội dung Fanpage không khả dụng hoặc không có quyền truy cập.',
        };
      }
    }

    // Reject Group or Personal Profile explicitly
    if (pathLower.startsWith('/groups/') || doc.querySelector(FACEBOOK_SELECTORS.groupIndicators)) {
      return {
        isSupportedFanpage: false,
        canonicalUrl: normalized.normalizedUrl,
        errorCode: ErrorCode.UNSUPPORTED_PAGE_TYPE,
        reason: 'Trang hiện tại là Facebook Group — không thuộc phạm vi hỗ trợ.',
      };
    }

    if (doc.querySelector(FACEBOOK_SELECTORS.profileIndicators)) {
      return {
        isSupportedFanpage: false,
        canonicalUrl: normalized.normalizedUrl,
        errorCode: ErrorCode.UNSUPPORTED_PAGE_TYPE,
        reason: 'Trang hiện tại là Trang cá nhân — chỉ hỗ trợ Facebook Fanpage.',
      };
    }

    // Check layout support: require main/feed region or articles
    const hasMain = Boolean(mainEl);
    const hasFeedOrArticles = Boolean(
      doc.querySelector(FACEBOOK_SELECTORS.feedRegion) ||
        doc.querySelector(FACEBOOK_SELECTORS.articleNodes),
    );
    const hasFanpageSignal = Boolean(doc.querySelector(FACEBOOK_SELECTORS.fanpageIndicators));

    if (!hasMain && !hasFeedOrArticles) {
      return {
        isSupportedFanpage: false,
        canonicalUrl: normalized.normalizedUrl,
        errorCode: ErrorCode.UNSUPPORTED_FACEBOOK_LAYOUT,
        reason: 'Không nhận diện được cấu trúc trang Fanpage hợp lệ.',
      };
    }

    // Scope <h1> lookup inside [role="main"] first so we NEVER pick up top-navbar headings like "Thông báo" / "Notifications"
    const IGNORED_HEADINGS = new Set([
      'thông báo',
      'notifications',
      'facebook',
      'menu',
      'messenger',
      'bài viết',
      'posts',
    ]);

    const headingCandidates = [
      ...(mainEl ? Array.from(mainEl.querySelectorAll(FACEBOOK_SELECTORS.pageHeading)) : []),
      ...Array.from(doc.querySelectorAll(FACEBOOK_SELECTORS.pageHeading)),
    ];

    let headingText: string | undefined;
    for (const h of headingCandidates) {
      const cleaned = sanitizePlainText(h.textContent, 160);
      if (cleaned && !IGNORED_HEADINGS.has(cleaned.toLowerCase())) {
        headingText = cleaned;
        break;
      }
    }

    const titleFallback = sanitizePlainText(
      doc.title.replace(/\s*\|\s*Facebook.*$/i, '').split('|')[0],
      160,
    );

    const pageName =
      headingText ??
      sanitizePlainText(
        doc.querySelector('[data-ffa-page-name]')?.getAttribute('data-ffa-page-name'),
        160,
      ) ??
      (titleFallback || undefined);

    const facebookPageId =
      doc.querySelector('[data-ffa-page-id]')?.getAttribute('data-ffa-page-id') ??
      normalized.url.searchParams.get('id') ??
      undefined;

    const firstSegment = normalized.url.pathname.split('/').filter(Boolean)[0];

    if (!hasFanpageSignal && !hasFeedOrArticles) {
      return {
        isSupportedFanpage: false,
        pageName,
        canonicalUrl: normalized.normalizedUrl,
        errorCode: ErrorCode.UNSUPPORTED_FACEBOOK_LAYOUT,
        reason: 'Không xác minh được giao diện Fanpage trên trang hiện tại.',
      };
    }

    return {
      isSupportedFanpage: true,
      pageName,
      facebookPageId,
      canonicalUrl: normalized.normalizedUrl,
      pageSlug: firstSegment,
    };
  }
}
