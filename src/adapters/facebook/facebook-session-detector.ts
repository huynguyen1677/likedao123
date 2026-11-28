import { ErrorCode } from '../../domain/enums';
import { FACEBOOK_SELECTORS, RESTRICTION_TEXT_PATTERNS } from './selectors';

export interface SessionDetectionResult {
  isAuthenticated: boolean;
  hasPlatformRestriction: boolean;
  errorCode?: ErrorCode;
  reason?: string;
}

export class FacebookSessionDetector {
  detect(doc: Document, currentUrl?: string): SessionDetectionResult {
    const urlStr = currentUrl ?? doc.location?.href ?? '';

    // Check URL-level checkpoint / restriction first
    if (/\/checkpoint\/|\/challenge\/|\/block\/|\/two_step_verification\//i.test(urlStr)) {
      return {
        isAuthenticated: false,
        hasPlatformRestriction: true,
        errorCode: ErrorCode.PLATFORM_RESTRICTION,
        reason: 'Phát hiện trang checkpoint/hạn chế bảo mật của Facebook.',
      };
    }

    // Check DOM-level restriction / CAPTCHA indicators
    if (doc.querySelector(FACEBOOK_SELECTORS.restrictionIndicators)) {
      return {
        isAuthenticated: false,
        hasPlatformRestriction: true,
        errorCode: ErrorCode.PLATFORM_RESTRICTION,
        reason: 'Phát hiện cảnh báo bảo mật hoặc CAPTCHA trên Facebook.',
      };
    }

    const bodyText = (doc.body?.textContent ?? '').slice(0, 4000);
    for (const pattern of RESTRICTION_TEXT_PATTERNS) {
      if (pattern.test(bodyText)) {
        return {
          isAuthenticated: false,
          hasPlatformRestriction: true,
          errorCode: ErrorCode.PLATFORM_RESTRICTION,
          reason: 'Facebook đang hiển thị giới hạn tương tác hoặc yêu cầu xác minh bảo mật.',
        };
      }
    }

    // Check explicit logged-in signals
    const hasLoggedInNode = Boolean(doc.querySelector(FACEBOOK_SELECTORS.loggedInIndicators));
    const hasLoginForm = Boolean(doc.querySelector(FACEBOOK_SELECTORS.loginForms));
    const isLoginPath = /\/login(\.php)?(\?|$|\/)/i.test(urlStr);

    if (isLoginPath || (hasLoginForm && !hasLoggedInNode)) {
      return {
        isAuthenticated: false,
        hasPlatformRestriction: false,
        errorCode: ErrorCode.FACEBOOK_LOGIN_REQUIRED,
        reason: 'Chưa đăng nhập Facebook trên trình duyệt hiện tại.',
      };
    }

    if (hasLoggedInNode) {
      return {
        isAuthenticated: true,
        hasPlatformRestriction: false,
      };
    }

    // Fallback: if a feed/main region exists without login form, treat as authenticated
    if (doc.querySelector(FACEBOOK_SELECTORS.mainRegion) && !hasLoginForm) {
      return {
        isAuthenticated: true,
        hasPlatformRestriction: false,
      };
    }

    return {
      isAuthenticated: false,
      hasPlatformRestriction: false,
      errorCode: ErrorCode.FACEBOOK_LOGIN_REQUIRED,
      reason: 'Không xác minh được phiên đăng nhập Facebook.',
    };
  }
}
