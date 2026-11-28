import { z } from 'zod';
import { createAppError, MESSAGE_TIMEOUT_MS } from '../../constants';
import type { AppError } from '../../domain/entities';
import { ErrorCode } from '../../domain/enums';
import { DateRangeConfigSchema } from '../../domain/schemas';
import { createId } from '../../utils';
import { isAllowedFacebookHostname } from '../../domain/rules/link-rules';

export const MessageTypeEnum = z.enum([
  'SESSION_CHECK',
  'SESSION_REQUIRED',
  'TASK_START',
  'TASK_PAUSE',
  'TASK_RESUME',
  'TASK_CANCEL',
  'TASK_RETRY_FANPAGE',
  'TASK_GET_STATE',
  'TASK_CLEAR',
  'TASK_STATUS_CHANGED',
  'PAGE_VALIDATE',
  'PAGE_DETECTED',
  'PAGE_SCAN_REQUEST',
  'PAGE_SCAN_RESULT',
  'POST_DISCOVERED',
  'POST_STATUS_CHANGED',
  'POST_OPEN_IN_TAB',
  'POST_REVIEW_REQUEST',
  'POST_CONFIRM_LIKE',
  'POST_SKIP',
  'POST_INTERACTION_VERIFIED',
  'ERROR_OCCURRED',
]);

export type MessageType = z.infer<typeof MessageTypeEnum>;

const BaseEnvelope = z.object({
  requestId: z.string().min(1),
  timestamp: z.string(),
});

export const RuntimeMessageSchema = z.discriminatedUnion('type', [
  BaseEnvelope.extend({ type: z.literal('SESSION_CHECK'), payload: z.object({}).default({}) }),
  BaseEnvelope.extend({
    type: z.literal('TASK_START'),
    payload: z.object({
      rawLinks: z.string().min(1),
      dateRange: DateRangeConfigSchema,
    }),
  }),
  BaseEnvelope.extend({ type: z.literal('TASK_PAUSE'), payload: z.object({}).default({}) }),
  BaseEnvelope.extend({ type: z.literal('TASK_RESUME'), payload: z.object({}).default({}) }),
  BaseEnvelope.extend({ type: z.literal('TASK_CANCEL'), payload: z.object({}).default({}) }),
  BaseEnvelope.extend({
    type: z.literal('TASK_RETRY_FANPAGE'),
    payload: z.object({ fanpageId: z.string().min(1) }),
  }),
  BaseEnvelope.extend({ type: z.literal('TASK_GET_STATE'), payload: z.object({}).default({}) }),
  BaseEnvelope.extend({ type: z.literal('TASK_CLEAR'), payload: z.object({}).default({}) }),
  BaseEnvelope.extend({
    type: z.literal('PAGE_VALIDATE'),
    payload: z.object({ expectedCanonicalUrl: z.string().url() }),
  }),
  BaseEnvelope.extend({
    type: z.literal('PAGE_SCAN_REQUEST'),
    payload: z.object({
      fanpageId: z.string().min(1),
      canonicalUrl: z.string().url(),
      pageSlug: z.string().optional(),
      facebookPageId: z.string().optional(),
      pageName: z.string().optional(),
      timezone: z.string().min(1),
      startUtc: z.string().optional(),
      endUtc: z.string().optional(),
      autoLikeInPlace: z.boolean().optional(),
      actionDelayMs: z.number().int().min(0).max(15000).optional(),
    }),
  }),
  BaseEnvelope.extend({
    type: z.literal('POST_OPEN_IN_TAB'),
    payload: z.object({ url: z.string().url() }),
  }),
  BaseEnvelope.extend({
    type: z.literal('POST_REVIEW_REQUEST'),
    payload: z.object({
      postId: z.string().min(1),
      facebookPostId: z.string().optional(),
      canonicalUrl: z.string().optional(),
      contentPreview: z.string().optional(),
    }),
  }),
  BaseEnvelope.extend({
    type: z.literal('POST_CONFIRM_LIKE'),
    payload: z.object({
      postId: z.string().min(1),
      facebookPostId: z.string().optional(),
      canonicalUrl: z.string().optional(),
      contentPreview: z.string().optional(),
      userConfirmed: z.literal(true),
    }),
  }),
  BaseEnvelope.extend({
    type: z.literal('POST_SKIP'),
    payload: z.object({ postId: z.string().min(1) }),
  }),
]);

export type ValidatedRuntimeMessage = z.infer<typeof RuntimeMessageSchema>;

export type MessagePayloadMap = {
  [M in ValidatedRuntimeMessage as M['type']]: M['payload'];
};

export interface RuntimeResponse<D = unknown> {
  ok: boolean;
  requestId: string;
  data?: D;
  error?: AppError;
}

export function createMessage<T extends keyof MessagePayloadMap>(
  type: T,
  payload: MessagePayloadMap[T],
): Extract<ValidatedRuntimeMessage, { type: T }> {
  return {
    type,
    requestId: createId('req'),
    timestamp: new Date().toISOString(),
    payload,
  } as Extract<ValidatedRuntimeMessage, { type: T }>;
}

export function verifyMessageSender(
  sender: { id?: string; tab?: { url?: string } } | undefined,
  expectedExtensionId?: string,
  requireFacebookTab = false,
): boolean {
  if (!sender) return false;
  if (expectedExtensionId && sender.id !== expectedExtensionId) {
    return false;
  }
  if (requireFacebookTab) {
    const url = sender.tab?.url;
    if (!url) return false;
    try {
      const parsed = new URL(url);
      return parsed.protocol === 'https:' && isAllowedFacebookHostname(parsed.hostname);
    } catch {
      return false;
    }
  }
  return true;
}

export async function sendRuntimeMessage<
  T extends keyof MessagePayloadMap,
  D = unknown,
>(
  type: T,
  payload: MessagePayloadMap[T],
  timeoutMs = MESSAGE_TIMEOUT_MS,
): Promise<RuntimeResponse<D>> {
  const msg = createMessage(type, payload);
  if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) {
    return {
      ok: false,
      requestId: msg.requestId,
      error: createAppError(ErrorCode.CONTENT_SCRIPT_UNAVAILABLE, {
        technicalDetails: 'Chrome runtime messaging unavailable in current environment.',
      }),
    };
  }

  return new Promise<RuntimeResponse<D>>((resolve) => {
    const timer = setTimeout(() => {
      resolve({
        ok: false,
        requestId: msg.requestId,
        error: createAppError(ErrorCode.MESSAGE_TIMEOUT),
      });
    }, timeoutMs);

    try {
      chrome.runtime.sendMessage(msg, (response: RuntimeResponse<D> | undefined) => {
        clearTimeout(timer);
        if (chrome.runtime.lastError) {
          resolve({
            ok: false,
            requestId: msg.requestId,
            error: createAppError(ErrorCode.CONTENT_SCRIPT_UNAVAILABLE, {
              technicalDetails: chrome.runtime.lastError.message,
            }),
          });
          return;
        }
        resolve(
          response ?? {
            ok: false,
            requestId: msg.requestId,
            error: createAppError(ErrorCode.UNKNOWN_ERROR, {
              technicalDetails: 'Empty response from background service worker.',
            }),
          },
        );
      });
    } catch (err) {
      clearTimeout(timer);
      resolve({
        ok: false,
        requestId: msg.requestId,
        error: createAppError(ErrorCode.UNKNOWN_ERROR, {
          technicalDetails: err instanceof Error ? err.message : String(err),
        }),
      });
    }
  });
}

export async function sendTabMessageWithTimeout<D = unknown>(
  tabId: number,
  message: ValidatedRuntimeMessage,
  timeoutMs = MESSAGE_TIMEOUT_MS,
): Promise<RuntimeResponse<D>> {
  if (typeof chrome === 'undefined' || !chrome.tabs?.sendMessage) {
    return {
      ok: false,
      requestId: message.requestId,
      error: createAppError(ErrorCode.CONTENT_SCRIPT_UNAVAILABLE),
    };
  }

  return new Promise<RuntimeResponse<D>>((resolve) => {
    const timer = setTimeout(() => {
      resolve({
        ok: false,
        requestId: message.requestId,
        error: createAppError(ErrorCode.MESSAGE_TIMEOUT),
      });
    }, timeoutMs);

    try {
      chrome.tabs.sendMessage(tabId, message, (response: RuntimeResponse<D> | undefined) => {
        clearTimeout(timer);
        if (chrome.runtime.lastError) {
          resolve({
            ok: false,
            requestId: message.requestId,
            error: createAppError(ErrorCode.CONTENT_SCRIPT_UNAVAILABLE, {
              technicalDetails: chrome.runtime.lastError.message,
            }),
          });
          return;
        }
        resolve(
          response ?? {
            ok: false,
            requestId: message.requestId,
            error: createAppError(ErrorCode.CONTENT_SCRIPT_UNAVAILABLE),
          },
        );
      });
    } catch (err) {
      clearTimeout(timer);
      resolve({
        ok: false,
        requestId: message.requestId,
        error: createAppError(ErrorCode.CONTENT_SCRIPT_UNAVAILABLE, {
          technicalDetails: err instanceof Error ? err.message : String(err),
        }),
      });
    }
  });
}
