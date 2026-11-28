import { describe, expect, it } from 'vitest';
import {
  BrowserTabManager,
  type BrowserTabsApi,
  type ManagedTabInfo,
} from '@/adapters/browser/browser-tab-manager';
import { MemoryStorageAdapter } from '@/adapters/storage/storage-adapter';
import {
  ErrorCode,
  FanpageStatus,
  PostStatus,
  PostType,
  ReactionType,
  ScanCoverage,
  TaskStatus,
} from '@/domain/enums';
import { buildDateRangeConfig } from '@/domain/rules/date-rules';
import {
  createMessage,
  RuntimeMessageSchema,
  verifyMessageSender,
} from '@/services/messaging/contracts';
import { StorageService } from '@/services/storage/storage-service';
import {
  TaskQueueService,
  type ContentScriptBridge,
} from '@/services/task-queue/task-queue-service';

class MockTabsApi implements BrowserTabsApi {
  tabs = new Map<number, ManagedTabInfo>();
  nextId = 100;
  createdCount = 0;

  async query(): Promise<ManagedTabInfo[]> {
    return Array.from(this.tabs.values());
  }
  async get(tabId: number): Promise<ManagedTabInfo | undefined> {
    return this.tabs.get(tabId);
  }
  async create(props: { url: string; active?: boolean }): Promise<ManagedTabInfo> {
    const tab: ManagedTabInfo = { id: this.nextId++, url: props.url, status: 'complete' };
    this.tabs.set(tab.id, tab);
    this.createdCount++;
    return tab;
  }
  async update(tabId: number, props: { url?: string }): Promise<ManagedTabInfo> {
    const existing = this.tabs.get(tabId);
    if (!existing) throw new Error('Tab not found');
    const updated: ManagedTabInfo = { ...existing, url: props.url ?? existing.url, status: 'complete' };
    this.tabs.set(tabId, updated);
    return updated;
  }
}

describe('TaskQueue, BrowserTabManager, Messaging & SW Recovery Integration', () => {
  const dateRange = buildDateRangeConfig('2026-11-01', '2026-11-28', 'Asia/Ho_Chi_Minh');

  it('processes multiple Fanpages sequentially, isolates Fanpage A error from Fanpage B, and reuses one managed tab', async () => {
    const storage = new StorageService(new MemoryStorageAdapter());
    const tabsApi = new MockTabsApi();
    const tabManager = new BrowserTabManager(tabsApi);

    const bridge: ContentScriptBridge = {
      async validatePage(_tabId, url) {
        if (url.includes('brokenpage')) {
          return {
            ok: false,
            isAuthenticated: true,
            hasPlatformRestriction: false,
            isSupportedFanpage: false,
            errorCode: ErrorCode.PAGE_NOT_FOUND,
            reason: 'Page not found',
          };
        }
        return {
          ok: true,
          isAuthenticated: true,
          hasPlatformRestriction: false,
          isSupportedFanpage: true,
          pageName: 'Healthy Page',
          facebookPageId: '999',
        };
      },
      async scanPage() {
        return {
          ok: true,
          scanCoverage: ScanCoverage.OBSERVED_ONLY,
          posts: [
            {
              facebookPostId: 'fp_post_1',
              canonicalUrl: 'https://www.facebook.com/healthypage/posts/fp_post_1',
              contentPreview: 'Bài viết mới hợp lệ',
              isoTimestamp: '2026-11-15T06:00:00.000Z',
              postType: PostType.TEXT,
              isPinned: false,
              reaction: ReactionType.NONE,
              belongsToTargetFanpage: true,
            },
            {
              facebookPostId: 'fp_post_2',
              canonicalUrl: 'https://www.facebook.com/healthypage/posts/fp_post_2',
              contentPreview: 'Bài viết đã thả tim',
              isoTimestamp: '2026-11-16T06:00:00.000Z',
              postType: PostType.PHOTO,
              isPinned: false,
              reaction: ReactionType.LOVE,
              belongsToTargetFanpage: true,
            },
          ],
        };
      },
      async preCheckPost() {
        return { ok: true, found: true, reaction: ReactionType.NONE, canInteract: true };
      },
      async confirmLikePost() {
        return {
          ok: true,
          verified: true,
          previousReaction: ReactionType.NONE,
          verifiedReaction: ReactionType.LIKE,
        };
      },
    };

    const queue = new TaskQueueService(storage, tabManager, bridge, undefined, undefined, {
      actionDelayMsOverride: 0,
    });
    await queue.startTask(
      'https://www.facebook.com/brokenpage\nhttps://www.facebook.com/healthypage',
      dateRange,
      'req_1',
    );
    await queue.runQueueLoop();

    const task = queue.getActiveTask()!;
    expect(task.status).toBe(TaskStatus.COMPLETED_WITH_ERRORS);
    expect(task.fanpages[0]?.status).toBe(FanpageStatus.FAILED);
    expect(task.fanpages[1]?.status).toBe(FanpageStatus.COMPLETED);
    expect(task.posts).toHaveLength(2);
    expect(tabsApi.createdCount).toBe(1); // Reused single managed tab!

    // Unreacted post was automatically Liked & verified; LOVE post was strictly preserved!
    const likedPost = task.posts.find((p) => p.facebookPostId === 'fp_post_1')!;
    const lovePost = task.posts.find((p) => p.facebookPostId === 'fp_post_2')!;
    expect(likedPost.status).toBe(PostStatus.LIKED);
    expect(lovePost.status).toBe(PostStatus.ALREADY_REACTED);
    expect(lovePost.reaction).toBe(ReactionType.LOVE);

    const history = await storage.getHistory();
    expect(history).toHaveLength(1);
    expect(history[0]?.statistics.confirmedLikePosts).toBe(1);
    expect(history[0]?.statistics.alreadyReactedPosts).toBe(1);
  });

  it('recovers safely after simulated Service Worker suspend/restart and enforces duplicate requestId idempotency', async () => {
    const memory = new MemoryStorageAdapter();
    const storage1 = new StorageService(memory);
    const tabManager1 = new BrowserTabManager(new MockTabsApi());

    let releaseFirstPage!: () => void;
    const firstPageGate = new Promise<void>((r) => {
      releaseFirstPage = r;
    });

    const slowBridge: ContentScriptBridge = {
      async validatePage() {
        await firstPageGate;
        return {
          ok: true,
          isAuthenticated: true,
          hasPlatformRestriction: false,
          isSupportedFanpage: true,
          pageName: 'Page A',
        };
      },
      async scanPage() {
        return { ok: true, scanCoverage: ScanCoverage.OBSERVED_ONLY, posts: [] };
      },
      async preCheckPost() {
        return { ok: true, found: true, reaction: ReactionType.NONE, canInteract: true };
      },
      async confirmLikePost() {
        return {
          ok: true,
          verified: false,
          previousReaction: ReactionType.NONE,
          verifiedReaction: ReactionType.NONE,
          errorCode: ErrorCode.INTERACTION_NOT_VERIFIED,
        };
      },
    };

    const queue1 = new TaskQueueService(storage1, tabManager1, slowBridge);
    const t1 = await queue1.startTask('https://www.facebook.com/pageA', dateRange, 'dup_req');
    // Duplicate requestId returns the same task without creating a second one
    const tDup = await queue1.startTask('https://www.facebook.com/pageA', dateRange, 'dup_req');
    expect(tDup.id).toBe(t1.id);

    // Simulate SW restart: brand-new TaskQueueService instance reading same persisted storage
    const storage2 = new StorageService(memory);
    const queue2 = new TaskQueueService(storage2, new BrowserTabManager(new MockTabsApi()), slowBridge);
    const recovered = await queue2.hydrate();

    expect(recovered).not.toBeNull();
    expect(recovered?.status).toBe(TaskStatus.PAUSED);
    expect(recovered?.lastError?.code).toBe(ErrorCode.TASK_INTERRUPTED);

    // Cancel recovered task and verify subsequent hydrate keeps it CANCELLED (never auto-resumes)
    await queue2.cancelTask();
    const queue3 = new TaskQueueService(storage2, new BrowserTabManager(new MockTabsApi()), slowBridge);
    const afterCancelHydrate = await queue3.hydrate();
    expect(afterCancelHydrate?.status).toBe(TaskStatus.CANCELLED);

    releaseFirstPage();
  });

  it('validates message schemas with Zod and rejects unauthorized senders', () => {
    const validMsg = createMessage('TASK_PAUSE', {});
    expect(RuntimeMessageSchema.safeParse(validMsg).success).toBe(true);

    // Invalid: POST_CONFIRM_LIKE without userConfirmed: true MUST be rejected by schema
    const invalidLikeMsg = {
      type: 'POST_CONFIRM_LIKE',
      requestId: 'req_bad',
      timestamp: new Date().toISOString(),
      payload: { postId: 'p1', userConfirmed: false },
    };
    expect(RuntimeMessageSchema.safeParse(invalidLikeMsg).success).toBe(false);

    expect(verifyMessageSender({ id: 'ext_123' }, 'ext_123')).toBe(true);
    expect(verifyMessageSender({ id: 'malicious_ext' }, 'ext_123')).toBe(false);
    expect(
      verifyMessageSender(
        { id: 'ext_123', tab: { url: 'https://facebook.com.evil.example/page' } },
        'ext_123',
        true,
      ),
    ).toBe(false);
  });

  it('immediately halts sequential auto-like into REVIEW_REQUIRED when PLATFORM_RESTRICTION is detected', async () => {
    const storage = new StorageService(new MemoryStorageAdapter());
    const tabManager = new BrowserTabManager(new MockTabsApi());
    let likeAttempts = 0;

    const restrictedBridge: ContentScriptBridge = {
      async validatePage() {
        return {
          ok: true,
          isAuthenticated: true,
          hasPlatformRestriction: false,
          isSupportedFanpage: true,
          pageName: 'Test Page',
        };
      },
      async scanPage() {
        return {
          ok: true,
          scanCoverage: ScanCoverage.OBSERVED_ONLY,
          posts: [
            {
              facebookPostId: 'p_ok_1',
              canonicalUrl: 'https://www.facebook.com/testpage/posts/p_ok_1',
              contentPreview: 'Bài 1 chưa tương tác',
              isoTimestamp: '2026-11-15T06:00:00.000Z',
              postType: PostType.TEXT,
              isPinned: false,
              reaction: ReactionType.NONE,
              belongsToTargetFanpage: true,
            },
            {
              facebookPostId: 'p_ok_2',
              canonicalUrl: 'https://www.facebook.com/testpage/posts/p_ok_2',
              contentPreview: 'Bài 2 chưa tương tác',
              isoTimestamp: '2026-11-16T06:00:00.000Z',
              postType: PostType.TEXT,
              isPinned: false,
              reaction: ReactionType.NONE,
              belongsToTargetFanpage: true,
            },
          ],
        };
      },
      async preCheckPost() {
        likeAttempts++;
        return {
          ok: false,
          found: false,
          reaction: ReactionType.UNKNOWN,
          canInteract: false,
          errorCode: ErrorCode.PLATFORM_RESTRICTION,
          reason: 'CAPTCHA detected',
        };
      },
      async confirmLikePost() {
        throw new Error('Should never attempt click when PLATFORM_RESTRICTION is detected');
      },
    };

    const queue = new TaskQueueService(storage, tabManager, restrictedBridge, undefined, undefined, {
      actionDelayMsOverride: 0,
    });
    await queue.startTask('https://www.facebook.com/testpage', dateRange, 'req_restrict');
    await queue.runQueueLoop();

    const task = queue.getActiveTask()!;
    expect(task.status).toBe(TaskStatus.REVIEW_REQUIRED);
    expect(task.lastError?.code).toBe(ErrorCode.PLATFORM_RESTRICTION);
    // Stopped immediately on first post without attempting navigation or the second post
    expect(likeAttempts).toBe(1);
  });
});
