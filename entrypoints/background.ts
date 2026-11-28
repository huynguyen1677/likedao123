import { createAppError } from '../src/constants';
import { BrowserTabManager } from '../src/adapters/browser/browser-tab-manager';
import { ErrorCode, ReactionType, ScanCoverage } from '../src/domain/enums';
import { LoggerService } from '../src/services/logging/logger-service';
import {
  createMessage,
  RuntimeMessageSchema,
  sendTabMessageWithTimeout,
  verifyMessageSender,
  type RuntimeResponse,
} from '../src/services/messaging/contracts';
import { StorageService } from '../src/services/storage/storage-service';
import {
  TaskQueueService,
  type ContentScriptBridge,
  type PageScanBridgeResult,
  type PageValidationBridgeResult,
  type PostConfirmLikeBridgeResult,
  type PostPreCheckBridgeResult,
} from '../src/services/task-queue/task-queue-service';

export default defineBackground(() => {
  const storage = new StorageService();
  const logger = new LoggerService(storage);
  const tabManager = new BrowserTabManager();

  const sendTabMessageReliable = async <D>(
    tabId: number,
    msg: Parameters<typeof sendTabMessageWithTimeout>[1],
    timeoutMs?: number,
    retries = 4,
  ): Promise<RuntimeResponse<D>> => {
    let lastRes: RuntimeResponse<D> | null = null;
    for (let attempt = 0; attempt <= retries; attempt++) {
      const res = await sendTabMessageWithTimeout<D>(tabId, msg, timeoutMs);
      if (res.ok || res.error?.code !== ErrorCode.CONTENT_SCRIPT_UNAVAILABLE) {
        return res;
      }
      lastRes = res;
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 600));
      }
    }
    return lastRes!;
  };

  const contentBridge: ContentScriptBridge = {
    async validatePage(tabId, expectedCanonicalUrl): Promise<PageValidationBridgeResult> {
      const msg = createMessage('PAGE_VALIDATE', { expectedCanonicalUrl });
      const res = await sendTabMessageReliable<PageValidationBridgeResult>(tabId, msg);
      if (!res.ok || !res.data) {
        return {
          ok: false,
          isAuthenticated: false,
          hasPlatformRestriction: false,
          isSupportedFanpage: false,
          errorCode: res.error?.code ?? ErrorCode.CONTENT_SCRIPT_UNAVAILABLE,
          reason: res.error?.message,
        };
      }
      return res.data;
    },

    async scanPage(tabId, job, timezone, dateRange, actionDelayMs): Promise<PageScanBridgeResult> {
      const slug = (() => {
        try {
          const seg = new URL(job.canonicalUrl).pathname.split('/').filter(Boolean)[0];
          return seg && seg !== 'profile.php' ? seg : undefined;
        } catch {
          return undefined;
        }
      })();

      const msg = createMessage('PAGE_SCAN_REQUEST', {
        fanpageId: job.id,
        canonicalUrl: job.canonicalUrl,
        pageSlug: slug,
        facebookPageId: job.facebookPageId,
        pageName: job.name,
        timezone,
        startUtc: dateRange?.startUtc,
        endUtc: dateRange?.endUtc,
        autoLikeInPlace: true,
        actionDelayMs,
      });
      // Allow up to 10 minutes for deep progressive scroll + in-place paced liking across a full month
      const res = await sendTabMessageReliable<PageScanBridgeResult>(tabId, msg, 600_000);
      if (!res.ok || !res.data) {
        return {
          ok: false,
          posts: [],
          scanCoverage: ScanCoverage.OBSERVED_ONLY,
          errorCode: res.error?.code ?? ErrorCode.CONTENT_SCRIPT_UNAVAILABLE,
          reason: res.error?.message,
        };
      }
      return res.data;
    },

    async preCheckPost(tabId, post): Promise<PostPreCheckBridgeResult> {
      const msg = createMessage('POST_REVIEW_REQUEST', {
        postId: post.id,
        facebookPostId: post.facebookPostId,
        canonicalUrl: post.canonicalUrl,
        contentPreview: post.contentPreview,
      });
      const res = await sendTabMessageReliable<PostPreCheckBridgeResult>(tabId, msg);
      if (!res.ok || !res.data) {
        return {
          ok: false,
          found: false,
          reaction: ReactionType.UNKNOWN,
          canInteract: false,
          errorCode: res.error?.code ?? ErrorCode.CONTENT_SCRIPT_UNAVAILABLE,
          reason: res.error?.message,
        };
      }
      return res.data;
    },

    async confirmLikePost(tabId, post): Promise<PostConfirmLikeBridgeResult> {
      const msg = createMessage('POST_CONFIRM_LIKE', {
        postId: post.id,
        facebookPostId: post.facebookPostId,
        canonicalUrl: post.canonicalUrl,
        contentPreview: post.contentPreview,
        userConfirmed: true,
      });
      const res = await sendTabMessageReliable<PostConfirmLikeBridgeResult>(tabId, msg, 20_000);
      if (!res.ok || !res.data) {
        return {
          ok: false,
          verified: false,
          previousReaction: post.reaction,
          verifiedReaction: ReactionType.UNKNOWN,
          errorCode: res.error?.code ?? ErrorCode.INTERACTION_NOT_VERIFIED,
          reason: res.error?.message,
        };
      }
      return res.data;
    },
  };

  const taskQueue = new TaskQueueService(storage, tabManager, contentBridge, logger);

  const ensureHydrated = async () => {
    const settings = await storage.getSettings();
    logger.setLevel(settings.logLevel);
    if (!taskQueue.getActiveTask()) {
      await taskQueue.hydrate();
    }
  };

  // Configure Side Panel to open directly when clicking toolbar icon (ADR-002)
  if (chrome.sidePanel?.setPanelBehavior) {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {
      // Ignore on unsupported browser versions
    });
  }

  chrome.runtime.onInstalled.addListener(() => {
    void ensureHydrated();
  });

  chrome.runtime.onStartup.addListener(() => {
    void ensureHydrated();
  });

  chrome.runtime.onMessage.addListener((rawMessage, sender, sendResponse) => {
    // Enforce sender verification
    if (!verifyMessageSender(sender, chrome.runtime.id, false)) {
      sendResponse({
        ok: false,
        requestId: 'invalid_sender',
        error: createAppError(ErrorCode.ACCESS_DENIED, {
          technicalDetails: 'Rejected message from unauthorized sender.',
        }),
      } satisfies RuntimeResponse);
      return false;
    }

    const parsed = RuntimeMessageSchema.safeParse(rawMessage);
    if (!parsed.success) {
      sendResponse({
        ok: false,
        requestId: 'invalid_schema',
        error: createAppError(ErrorCode.UNKNOWN_ERROR, {
          technicalDetails: `Invalid message payload: ${parsed.error.message}`,
        }),
      } satisfies RuntimeResponse);
      return false;
    }

    const msg = parsed.data;

    void (async () => {
      try {
        await ensureHydrated();

        switch (msg.type) {
          case 'SESSION_CHECK': {
            const fbTab = await tabManager.findActiveFacebookTab();
            if (!fbTab) {
              sendResponse({
                ok: true,
                requestId: msg.requestId,
                data: {
                  connected: false,
                  isAuthenticated: false,
                  hasFacebookTab: false,
                },
              } satisfies RuntimeResponse);
              return;
            }
            const validation = await contentBridge.validatePage(fbTab.id, fbTab.url ?? 'https://www.facebook.com');
            sendResponse({
              ok: true,
              requestId: msg.requestId,
              data: {
                connected: validation.isAuthenticated && !validation.hasPlatformRestriction,
                isAuthenticated: validation.isAuthenticated,
                hasPlatformRestriction: validation.hasPlatformRestriction,
                hasFacebookTab: true,
                pageName: validation.pageName,
                errorCode: validation.errorCode,
              },
            } satisfies RuntimeResponse);
            return;
          }

          case 'TASK_GET_STATE': {
            sendResponse({
              ok: true,
              requestId: msg.requestId,
              data: taskQueue.getActiveTask(),
            } satisfies RuntimeResponse);
            return;
          }

          case 'TASK_START': {
            const task = await taskQueue.startTask(
              msg.payload.rawLinks,
              msg.payload.dateRange,
              msg.requestId,
            );
            sendResponse({
              ok: true,
              requestId: msg.requestId,
              data: task,
            } satisfies RuntimeResponse);
            return;
          }

          case 'TASK_PAUSE': {
            const task = await taskQueue.pauseTask();
            sendResponse({ ok: true, requestId: msg.requestId, data: task } satisfies RuntimeResponse);
            return;
          }

          case 'TASK_RESUME': {
            const task = await taskQueue.resumeTask();
            sendResponse({ ok: true, requestId: msg.requestId, data: task } satisfies RuntimeResponse);
            return;
          }

          case 'TASK_CANCEL': {
            const task = await taskQueue.cancelTask();
            sendResponse({ ok: true, requestId: msg.requestId, data: task } satisfies RuntimeResponse);
            return;
          }

          case 'TASK_RETRY_FANPAGE': {
            const task = await taskQueue.retryFanpage(msg.payload.fanpageId);
            sendResponse({ ok: true, requestId: msg.requestId, data: task } satisfies RuntimeResponse);
            return;
          }

          case 'TASK_CLEAR': {
            await taskQueue.clearCompletedTask();
            sendResponse({ ok: true, requestId: msg.requestId, data: null } satisfies RuntimeResponse);
            return;
          }

          case 'POST_OPEN_IN_TAB': {
            const tab = await tabManager.ensureManagedTabForUrl(msg.payload.url, true);
            sendResponse({ ok: true, requestId: msg.requestId, data: tab } satisfies RuntimeResponse);
            return;
          }

          case 'POST_REVIEW_REQUEST': {
            const review = await taskQueue.reviewPostBeforeLike(msg.payload.postId);
            sendResponse({ ok: true, requestId: msg.requestId, data: review } satisfies RuntimeResponse);
            return;
          }

          case 'POST_CONFIRM_LIKE': {
            const result = await taskQueue.confirmLikeSinglePost(
              msg.payload.postId,
              msg.payload.userConfirmed,
            );
            sendResponse({ ok: true, requestId: msg.requestId, data: result } satisfies RuntimeResponse);
            return;
          }

          case 'POST_SKIP': {
            const task = await taskQueue.skipPost(msg.payload.postId);
            sendResponse({ ok: true, requestId: msg.requestId, data: task } satisfies RuntimeResponse);
            return;
          }

          default: {
            sendResponse({
              ok: false,
              requestId: msg.requestId,
              error: createAppError(ErrorCode.UNKNOWN_ERROR, {
                technicalDetails: `Unhandled message type: ${msg.type}`,
              }),
            } satisfies RuntimeResponse);
          }
        }
      } catch (err) {
        const code =
          typeof err === 'object' && err !== null && 'code' in err
            ? ((err as { code: ErrorCode }).code ?? ErrorCode.UNKNOWN_ERROR)
            : ErrorCode.UNKNOWN_ERROR;
        sendResponse({
          ok: false,
          requestId: msg.requestId,
          error: createAppError(code, {
            customMessage: err instanceof Error ? err.message : undefined,
            technicalDetails: err instanceof Error ? err.stack ?? err.message : String(err),
          }),
        } satisfies RuntimeResponse);
      }
    })();

    return true; // Async response
  });
});
