import { createAppError } from '../src/constants';
import { FacebookAdapter } from '../src/adapters/facebook';
import { ErrorCode } from '../src/domain/enums';
import {
  RuntimeMessageSchema,
  verifyMessageSender,
  type RuntimeResponse,
} from '../src/services/messaging/contracts';

export default defineContentScript({
  matches: [
    'https://www.facebook.com/*',
    'https://m.facebook.com/*',
    'https://web.facebook.com/*',
  ],
  runAt: 'document_idle',

  main() {
    const adapter = new FacebookAdapter();

    const listener = (
      rawMessage: unknown,
      sender: chrome.runtime.MessageSender,
      sendResponse: (response: RuntimeResponse) => void,
    ) => {
      if (!verifyMessageSender(sender, chrome.runtime.id, false)) {
        sendResponse({
          ok: false,
          requestId: 'unauthorized',
          error: createAppError(ErrorCode.ACCESS_DENIED),
        });
        return false;
      }

      const parsed = RuntimeMessageSchema.safeParse(rawMessage);
      if (!parsed.success) {
        sendResponse({
          ok: false,
          requestId: 'invalid_schema',
          error: createAppError(ErrorCode.UNKNOWN_ERROR, {
            technicalDetails: parsed.error.message,
          }),
        });
        return false;
      }

      const msg = parsed.data;

      void (async () => {
        try {
          switch (msg.type) {
            case 'PAGE_VALIDATE': {
              const session = adapter.detectSession(document, window.location.href);
              if (!session.isAuthenticated || session.hasPlatformRestriction) {
                sendResponse({
                  ok: false,
                  requestId: msg.requestId,
                  data: {
                    ok: false,
                    isAuthenticated: session.isAuthenticated,
                    hasPlatformRestriction: session.hasPlatformRestriction,
                    isSupportedFanpage: false,
                    errorCode: session.errorCode,
                    reason: session.reason,
                  },
                });
                return;
              }

              const page = adapter.detectPage(document, window.location.href);
              sendResponse({
                ok: true,
                requestId: msg.requestId,
                data: {
                  ok: page.isSupportedFanpage,
                  isAuthenticated: true,
                  hasPlatformRestriction: false,
                  isSupportedFanpage: page.isSupportedFanpage,
                  pageName: page.pageName,
                  facebookPageId: page.facebookPageId,
                  canonicalUrl: page.canonicalUrl,
                  pageSlug: page.pageSlug,
                  errorCode: page.errorCode,
                  reason: page.reason,
                },
              });
              return;
            }

            case 'PAGE_SCAN_REQUEST': {
              const session = adapter.detectSession(document, window.location.href);
              if (!session.isAuthenticated || session.hasPlatformRestriction) {
                sendResponse({
                  ok: false,
                  requestId: msg.requestId,
                  error: createAppError(
                    session.errorCode ?? ErrorCode.FACEBOOK_LOGIN_REQUIRED,
                    { technicalDetails: session.reason },
                  ),
                });
                return;
              }

              const scan = await adapter.scanWithProgressiveScroll(
                document,
                window,
                {
                  canonicalUrl: msg.payload.canonicalUrl,
                  pageSlug: msg.payload.pageSlug,
                  facebookPageId: msg.payload.facebookPageId,
                  pageName: msg.payload.pageName,
                },
                {
                  timezone: msg.payload.timezone,
                  startUtc: msg.payload.startUtc,
                  endUtc: msg.payload.endUtc,
                  autoLikeInPlace: msg.payload.autoLikeInPlace ?? false,
                  actionDelayMs: msg.payload.actionDelayMs ?? 2000,
                },
              );

              sendResponse({
                ok: true,
                requestId: msg.requestId,
                data: {
                  ok: true,
                  posts: scan.posts,
                  scanCoverage: scan.scanCoverage,
                  errorCode: scan.haltedErrorCode,
                  reason: scan.haltedReason,
                },
              });
              return;
            }

            case 'POST_REVIEW_REQUEST': {
              const pre = await adapter.preCheckPostInteractionAsync(document, {
                facebookPostId: msg.payload.facebookPostId,
                canonicalUrl: msg.payload.canonicalUrl,
                contentPreview: msg.payload.contentPreview,
                currentUrl: window.location.href,
              });
              sendResponse({
                ok: true,
                requestId: msg.requestId,
                data: {
                  ok: pre.found,
                  found: pre.found,
                  reaction: pre.reaction,
                  canInteract: pre.canInteract,
                  errorCode: pre.errorCode,
                  reason: pre.reason,
                },
              });
              return;
            }

            case 'POST_CONFIRM_LIKE': {
              const res = await adapter.confirmPostLike(document, {
                facebookPostId: msg.payload.facebookPostId,
                canonicalUrl: msg.payload.canonicalUrl,
                contentPreview: msg.payload.contentPreview,
                currentUrl: window.location.href,
              });
              sendResponse({
                ok: true,
                requestId: msg.requestId,
                data: {
                  ok: true,
                  verified: res.verified,
                  previousReaction: res.previousReaction,
                  verifiedReaction: res.verifiedReaction,
                  errorCode: res.errorCode,
                  reason: res.reason,
                },
              });
              return;
            }

            default: {
              sendResponse({
                ok: false,
                requestId: msg.requestId,
                error: createAppError(ErrorCode.UNKNOWN_ERROR, {
                  technicalDetails: `Unsupported content script message: ${msg.type}`,
                }),
              });
            }
          }
        } catch (err) {
          sendResponse({
            ok: false,
            requestId: msg.requestId,
            error: createAppError(ErrorCode.UNKNOWN_ERROR, {
              technicalDetails: err instanceof Error ? err.message : String(err),
            }),
          });
        }
      })();

      return true;
    };

    chrome.runtime.onMessage.addListener(listener);
  },
});
