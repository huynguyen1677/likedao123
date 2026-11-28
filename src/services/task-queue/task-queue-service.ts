import { createAppError, MAX_FANPAGE_RETRIES } from '../../constants';
import type {
  DateRangeConfig,
  FacebookPost,
  FanpageJob,
  HistoryRecord,
  RawDiscoveredPost,
  ScanTask,
} from '../../domain/entities';
import {
  ErrorCode,
  FanpageStatus,
  PostStatus,
  ScanCoverage,
  TaskStatus,
} from '../../domain/enums';
import type { ReactionType } from '../../domain/enums';
import { mergeUniquePosts } from '../../domain/rules/deduplication-rules';
import { analyzeLinkBatch, deriveFanpageDisplayName } from '../../domain/rules/link-rules';
import {
  applyPostInteractionVerification,
  applyPreInteractionCheck,
  classifyDiscoveredPost,
  transitionPostStatus,
} from '../../domain/rules/post-status-rules';
import {
  computeTaskStatistics,
  recalculateFanpageJobCounters,
} from '../../domain/rules/statistics-rules';
import {
  isTaskActive,
  transitionFanpageStatus,
  transitionTaskStatus,
} from '../../domain/state-machines/task-state-machine';
import { createId } from '../../utils';
import type { BrowserTabManager } from '../../adapters/browser/browser-tab-manager';
import type { LoggerService } from '../logging/logger-service';
import type { StorageService } from '../storage/storage-service';

export interface PageValidationBridgeResult {
  ok: boolean;
  isAuthenticated: boolean;
  hasPlatformRestriction: boolean;
  isSupportedFanpage: boolean;
  pageName?: string;
  facebookPageId?: string;
  canonicalUrl?: string;
  pageSlug?: string;
  errorCode?: ErrorCode;
  reason?: string;
}

export interface PageScanBridgeResult {
  ok: boolean;
  posts: RawDiscoveredPost[];
  scanCoverage: ScanCoverage;
  errorCode?: ErrorCode;
  reason?: string;
}

export interface PostPreCheckBridgeResult {
  ok: boolean;
  found: boolean;
  reaction: ReactionType;
  canInteract: boolean;
  errorCode?: ErrorCode;
  reason?: string;
}

export interface PostConfirmLikeBridgeResult {
  ok: boolean;
  verified: boolean;
  previousReaction: ReactionType;
  verifiedReaction: ReactionType;
  errorCode?: ErrorCode;
  reason?: string;
}

export interface ContentScriptBridge {
  validatePage(tabId: number, expectedCanonicalUrl: string): Promise<PageValidationBridgeResult>;
  scanPage(
    tabId: number,
    job: FanpageJob,
    timezone: string,
    dateRange?: DateRangeConfig,
    actionDelayMs?: number,
  ): Promise<PageScanBridgeResult>;
  preCheckPost(tabId: number, post: FacebookPost): Promise<PostPreCheckBridgeResult>;
  confirmLikePost(tabId: number, post: FacebookPost): Promise<PostConfirmLikeBridgeResult>;
}

/**
 * Orchestrates multi-Fanpage ScanTasks sequentially with strict State Machines,
 * persistent checkpoints, pause/resume/cancel/retry, and SW suspend recovery.
 */
export class TaskQueueService {
  private activeTask: ScanTask | null = null;
  private isLoopRunning = false;
  private loopPromise: Promise<void> | null = null;
  private pauseRequested = false;
  private cancelRequested = false;
  private readonly processedRequestIds = new Set<string>();
  private readonly onTaskUpdated?: (task: ScanTask | null) => void;
  private readonly actionDelayMsOverride?: number;

  constructor(
    private readonly storage: StorageService,
    private readonly tabManager: BrowserTabManager,
    private readonly bridge: ContentScriptBridge,
    private readonly logger?: LoggerService,
    onTaskUpdated?: (task: ScanTask | null) => void,
    options?: { actionDelayMsOverride?: number },
  ) {
    this.onTaskUpdated = onTaskUpdated;
    this.actionDelayMsOverride = options?.actionDelayMsOverride;
  }

  /**
   * Restores state from Storage after Service Worker restart/suspend.
   * Never auto-resumes CANCELLED tasks; pauses interrupted RUNNING tasks safely for user resume.
   */
  async hydrate(): Promise<ScanTask | null> {
    const stored = await this.storage.getActiveTask();
    if (!stored) {
      this.activeTask = null;
      return null;
    }

    this.tabManager.restoreManagedTabId(stored.managedTabId);

    // If SW died while task was actively executing, recover cleanly into PAUSED state
    if (
      stored.status === TaskStatus.RUNNING ||
      stored.status === TaskStatus.VALIDATING ||
      stored.status === TaskStatus.READY ||
      stored.status === TaskStatus.PAUSING ||
      stored.status === TaskStatus.RESUMING
    ) {
      const nowIso = new Date().toISOString();
      const recoveredFanpages = stored.fanpages.map((fp) => {
        if (
          fp.status === FanpageStatus.SCANNING ||
          fp.status === FanpageStatus.VALIDATING ||
          fp.status === FanpageStatus.READY
        ) {
          return { ...fp, status: FanpageStatus.PAUSED };
        }
        return fp;
      });
      this.activeTask = {
        ...stored,
        status: TaskStatus.PAUSED,
        fanpages: recoveredFanpages,
        lastError: createAppError(ErrorCode.TASK_INTERRUPTED, { taskId: stored.id }),
        updatedAt: nowIso,
        checkpointVersion: stored.checkpointVersion + 1,
      };
      await this.persistCheckpoint();
      await this.logger?.warn('TaskQueue', 'Recovered interrupted task into PAUSED state', {
        taskId: stored.id,
      });
      return this.activeTask;
    }

    this.activeTask = stored;
    return this.activeTask;
  }

  getActiveTask(): ScanTask | null {
    return this.activeTask;
  }

  async startTask(
    rawLinks: string,
    dateRange: DateRangeConfig,
    requestId?: string,
  ): Promise<ScanTask> {
    if (requestId && this.processedRequestIds.has(requestId) && this.activeTask) {
      return this.activeTask;
    }

    if (this.activeTask && isTaskActive(this.activeTask.status)) {
      throw new Error('Đang có một tác vụ hoạt động. Vui lòng tạm dừng hoặc hủy trước khi tạo tác vụ mới.');
    }

    const analysis = analyzeLinkBatch(rawLinks);
    if (analysis.validEntries.length === 0) {
      throw Object.assign(new Error('Không có đường dẫn Facebook hợp lệ nào để quét.'), {
        code: ErrorCode.INVALID_URL,
      });
    }

    const nowIso = new Date().toISOString();
    const taskId = createId('task');

    const fanpages: FanpageJob[] = analysis.validEntries.map((entry) => ({
      id: createId('fp'),
      facebookPageId: entry.extractedPageId,
      name: deriveFanpageDisplayName(entry),
      originalUrl: entry.raw,
      canonicalUrl: entry.normalizedUrl!,
      linkType: entry.classification,
      status: FanpageStatus.PENDING,
      scanCoverage: ScanCoverage.OBSERVED_ONLY,
      retryCount: 0,
      maxRetries: MAX_FANPAGE_RETRIES,
      totalDiscoveredPosts: 0,
      matchedPosts: 0,
      alreadyLikedPosts: 0,
      alreadyReactedPosts: 0,
      pendingReviewPosts: 0,
      confirmedLikePosts: 0,
      outOfDateRangePosts: 0,
      skippedPosts: 0,
      failedPosts: 0,
    }));

    let status = transitionTaskStatus(TaskStatus.IDLE, TaskStatus.VALIDATING);
    status = transitionTaskStatus(status, TaskStatus.READY);

    this.activeTask = {
      id: taskId,
      status,
      dateRange,
      fanpages,
      posts: [],
      currentFanpageIndex: 0,
      managedTabId: this.tabManager.getManagedTabId(),
      createdAt: nowIso,
      startedAt: nowIso,
      updatedAt: nowIso,
      checkpointVersion: 1,
    };

    if (requestId) this.processedRequestIds.add(requestId);
    this.pauseRequested = false;
    this.cancelRequested = false;

    await this.persistCheckpoint();
    await this.logger?.info('TaskQueue', 'Created and starting scan task', {
      taskId,
      fanpageCount: fanpages.length,
    });

    void this.runQueueLoop();
    return this.activeTask;
  }

  async pauseTask(): Promise<ScanTask | null> {
    if (!this.activeTask) return null;
    if (
      this.activeTask.status !== TaskStatus.RUNNING &&
      this.activeTask.status !== TaskStatus.RESUMING
    ) {
      return this.activeTask;
    }

    this.pauseRequested = true;
    this.activeTask = {
      ...this.activeTask,
      status: transitionTaskStatus(this.activeTask.status, TaskStatus.PAUSING),
      updatedAt: new Date().toISOString(),
    };
    await this.persistCheckpoint();

    if (!this.isLoopRunning) {
      this.activeTask = {
        ...this.activeTask,
        status: transitionTaskStatus(this.activeTask.status, TaskStatus.PAUSED),
        updatedAt: new Date().toISOString(),
      };
      await this.persistCheckpoint();
    }
    return this.activeTask;
  }

  async resumeTask(): Promise<ScanTask | null> {
    if (!this.activeTask) return null;
    if (
      this.activeTask.status !== TaskStatus.PAUSED &&
      this.activeTask.status !== TaskStatus.REVIEW_REQUIRED &&
      this.activeTask.status !== TaskStatus.COMPLETED_WITH_ERRORS &&
      this.activeTask.status !== TaskStatus.FAILED
    ) {
      return this.activeTask;
    }

    this.pauseRequested = false;
    this.cancelRequested = false;

    // Reset PAUSED / REVIEW_REQUIRED fanpage back to PENDING/VALIDATING flow
    const fanpages = this.activeTask.fanpages.map((fp) => {
      if (fp.status === FanpageStatus.PAUSED || fp.status === FanpageStatus.REVIEW_REQUIRED) {
        return { ...fp, status: FanpageStatus.PENDING, errorCode: undefined, errorMessage: undefined };
      }
      return fp;
    });

    this.activeTask = {
      ...this.activeTask,
      status: transitionTaskStatus(this.activeTask.status, TaskStatus.RESUMING),
      fanpages,
      lastError: undefined,
      updatedAt: new Date().toISOString(),
    };
    await this.persistCheckpoint();
    void this.runQueueLoop();
    return this.activeTask;
  }

  async cancelTask(): Promise<ScanTask | null> {
    if (!this.activeTask) return null;
    if (this.activeTask.status === TaskStatus.CANCELLED) return this.activeTask;

    this.cancelRequested = true;
    this.pauseRequested = false;

    if (
      this.activeTask.status === TaskStatus.RUNNING ||
      this.activeTask.status === TaskStatus.PAUSED ||
      this.activeTask.status === TaskStatus.PAUSING ||
      this.activeTask.status === TaskStatus.RESUMING ||
      this.activeTask.status === TaskStatus.REVIEW_REQUIRED ||
      this.activeTask.status === TaskStatus.READY
    ) {
      this.activeTask = {
        ...this.activeTask,
        status: transitionTaskStatus(this.activeTask.status, TaskStatus.CANCELLING),
        updatedAt: new Date().toISOString(),
      };
      await this.persistCheckpoint();
    }

    if (!this.isLoopRunning) {
      await this.finalizeCancellation();
    }
    return this.activeTask;
  }

  async retryFanpage(fanpageId: string): Promise<ScanTask | null> {
    if (!this.activeTask) return null;
    const idx = this.activeTask.fanpages.findIndex((f) => f.id === fanpageId);
    if (idx === -1) return this.activeTask;
    const target = this.activeTask.fanpages[idx]!;

    if (target.retryCount >= target.maxRetries) {
      throw new Error(`Fanpage "${target.name}" đã vượt quá giới hạn thử lại (${target.maxRetries} lần).`);
    }

    const updatedFanpages = [...this.activeTask.fanpages];
    updatedFanpages[idx] = {
      ...target,
      status: transitionFanpageStatus(target.status, FanpageStatus.PENDING),
      retryCount: target.retryCount + 1,
      errorCode: undefined,
      errorMessage: undefined,
    };

    const nextStatus =
      this.activeTask.status === TaskStatus.COMPLETED_WITH_ERRORS ||
      this.activeTask.status === TaskStatus.FAILED ||
      this.activeTask.status === TaskStatus.PAUSED ||
      this.activeTask.status === TaskStatus.REVIEW_REQUIRED
        ? transitionTaskStatus(this.activeTask.status, TaskStatus.RESUMING)
        : this.activeTask.status;

    this.activeTask = {
      ...this.activeTask,
      status: nextStatus,
      fanpages: updatedFanpages,
      currentFanpageIndex: Math.min(this.activeTask.currentFanpageIndex, idx),
      completedAt: undefined,
      lastError: undefined,
      updatedAt: new Date().toISOString(),
    };
    this.pauseRequested = false;
    this.cancelRequested = false;
    await this.persistCheckpoint();
    void this.runQueueLoop();
    return this.activeTask;
  }

  async clearCompletedTask(): Promise<void> {
    if (this.activeTask && isTaskActive(this.activeTask.status)) {
      throw new Error('Không thể xóa tác vụ đang chạy. Hãy hủy tác vụ trước.');
    }
    this.activeTask = null;
    await this.storage.saveActiveTask(null);
    this.onTaskUpdated?.(null);
  }

  async skipPost(postId: string): Promise<ScanTask | null> {
    if (!this.activeTask) return null;
    const idx = this.activeTask.posts.findIndex((p) => p.id === postId);
    if (idx === -1) return this.activeTask;

    const post = this.activeTask.posts[idx]!;
    const nextStatus = transitionPostStatus(post.status, PostStatus.SKIPPED);
    const updatedPosts = [...this.activeTask.posts];
    updatedPosts[idx] = {
      ...post,
      status: nextStatus,
      updatedAt: new Date().toISOString(),
    };
    this.updatePostsAndCounters(updatedPosts);
    await this.persistCheckpoint();
    return this.activeTask;
  }

  async reviewPostBeforeLike(postId: string): Promise<{
    canProceed: boolean;
    post: FacebookPost;
    reason?: string;
  }> {
    if (!this.activeTask) throw new Error('Không có tác vụ đang hoạt động.');
    const post = this.activeTask.posts.find((p) => p.id === postId);
    if (!post) throw new Error('Không tìm thấy bài viết.');

    const fanpage = this.activeTask.fanpages.find((f) => f.id === post.fanpageId);
    const targetUrl = post.canonicalUrl ?? post.originalUrl ?? fanpage?.canonicalUrl;
    if (!targetUrl) {
      throw Object.assign(new Error('Bài viết thiếu đường dẫn để xác minh.'), {
        code: ErrorCode.POST_NOT_FOUND,
      });
    }

    // If managed tab is already open on Facebook and contains this post, check in-place first without forcing navigation
    let check: PostPreCheckBridgeResult | null = null;
    const currentTabCheck = await this.tabManager.verifyManagedTabStillValid(true);
    if (currentTabCheck.ok && currentTabCheck.tab) {
      const inPlace = await this.bridge.preCheckPost(currentTabCheck.tab.id, post);
      if (inPlace.ok && inPlace.found) {
        check = inPlace;
      }
    }

    if (!check) {
      const tab = await this.tabManager.ensureManagedTabForUrl(targetUrl, true);
      await this.tabManager.waitForTabComplete(tab.id, 15_000, 250, targetUrl);
      check = await this.bridge.preCheckPost(tab.id, post);
    }
    if (!check.ok || !check.found) {
      const updated = this.patchPost(post.id, {
        errorCode: check.errorCode ?? ErrorCode.POST_NOT_FOUND,
        errorMessage: check.reason ?? 'Không tìm thấy bài viết trên tab Facebook.',
        updatedAt: new Date().toISOString(),
      });
      await this.persistCheckpoint();
      return { canProceed: false, post: updated, reason: check.reason };
    }

    const evaluated = applyPreInteractionCheck(post, check.reaction);
    const updated = this.replacePost(evaluated.updatedPost);
    await this.persistCheckpoint();
    return {
      canProceed: evaluated.canProceedToLike && check.canInteract,
      post: updated,
      reason: evaluated.reason ?? check.reason,
    };
  }

  /**
   * Executes a single user-confirmed Like interaction (BR-07):
   * - Requires explicit userConfirmed === true
   * - Re-checks reaction before clicking
   * - Verifies actual DOM reaction after clicking (LIKED vs UNKNOWN_RESULT)
   */
  async confirmLikeSinglePost(
    postId: string,
    userConfirmed: true,
  ): Promise<{ post: FacebookPost; verified: boolean; reason?: string }> {
    if (userConfirmed !== true) {
      throw new Error('Mọi tương tác Like bắt buộc có xác nhận riêng từ người dùng.');
    }
    if (!this.activeTask) throw new Error('Không có tác vụ đang hoạt động.');
    const post = this.activeTask.posts.find((p) => p.id === postId);
    if (!post) throw new Error('Không tìm thấy bài viết.');

    if (post.status !== PostStatus.PENDING_REVIEW && post.status !== PostStatus.UNKNOWN_RESULT) {
      throw new Error(`Bài viết đang ở trạng thái ${post.status}, không thể xác nhận Like.`);
    }

    const fanpage = this.activeTask.fanpages.find((f) => f.id === post.fanpageId);
    const targetUrl = post.canonicalUrl ?? post.originalUrl ?? fanpage?.canonicalUrl;
    if (!targetUrl) {
      throw Object.assign(new Error('Thiếu đường dẫn bài viết.'), { code: ErrorCode.POST_NOT_FOUND });
    }

    // Try locating the post directly on the currently open managed Facebook tab first (instant, no reload)
    let activeTabId: number | undefined;
    let pre: PostPreCheckBridgeResult | null = null;
    const currentTabCheck = await this.tabManager.verifyManagedTabStillValid(true);
    if (currentTabCheck.ok && currentTabCheck.tab) {
      const inPlace = await this.bridge.preCheckPost(currentTabCheck.tab.id, post);
      if (
        (inPlace.ok && inPlace.found) ||
        inPlace.errorCode === ErrorCode.PLATFORM_RESTRICTION ||
        inPlace.errorCode === ErrorCode.FACEBOOK_LOGIN_REQUIRED
      ) {
        activeTabId = currentTabCheck.tab.id;
        pre = inPlace;
      }
    }

    if (!pre || activeTabId === undefined) {
      const tab = await this.tabManager.ensureManagedTabForUrl(targetUrl, true);
      await this.tabManager.waitForTabComplete(tab.id, 15_000, 250, targetUrl);
      activeTabId = tab.id;
      pre = await this.bridge.preCheckPost(tab.id, post);
    }

    if (!pre.ok || !pre.found) {
      const updated = this.patchPost(post.id, {
        errorCode: pre.errorCode ?? ErrorCode.POST_NOT_FOUND,
        errorMessage: pre.reason,
        updatedAt: new Date().toISOString(),
      });
      await this.persistCheckpoint();
      return { post: updated, verified: false, reason: pre.reason };
    }

    const preEvaluated = applyPreInteractionCheck(post, pre.reaction);
    if (!preEvaluated.canProceedToLike) {
      const updated = this.replacePost(preEvaluated.updatedPost);
      await this.persistCheckpoint();
      return { post: updated, verified: false, reason: preEvaluated.reason };
    }

    // Trigger user-confirmed Like and verify post-interaction DOM state
    const exec = await this.bridge.confirmLikePost(activeTabId, post);
    const verifiedPost = applyPostInteractionVerification(post, exec.verifiedReaction);
    const finalPost = this.replacePost({
      ...verifiedPost,
      errorCode: exec.verified ? undefined : exec.errorCode ?? ErrorCode.INTERACTION_NOT_VERIFIED,
      errorMessage: exec.verified ? undefined : exec.reason,
    });

    await this.persistCheckpoint();
    await this.archiveTaskToHistoryIfTerminal();

    return {
      post: finalPost,
      verified: exec.verified && finalPost.status === PostStatus.LIKED,
      reason: exec.reason,
    };
  }

  /**
   * Executes pending Fanpage jobs sequentially.
   * If a loop is already running, returns the active loop promise so callers can await settlement.
   */
  runQueueLoop(): Promise<void> {
    if (this.loopPromise) return this.loopPromise;
    if (!this.activeTask) return Promise.resolve();

    this.isLoopRunning = true;
    this.loopPromise = this.executeQueueLoop().finally(() => {
      this.isLoopRunning = false;
      this.loopPromise = null;
    });
    return this.loopPromise;
  }

  private async executeQueueLoop(): Promise<void> {
    if (!this.activeTask) return;

    if (
      this.activeTask.status === TaskStatus.READY ||
      this.activeTask.status === TaskStatus.RESUMING
    ) {
      this.activeTask = {
        ...this.activeTask,
        status: transitionTaskStatus(this.activeTask.status, TaskStatus.RUNNING),
        updatedAt: new Date().toISOString(),
      };
      await this.persistCheckpoint();
    }

    for (let i = 0; i < this.activeTask.fanpages.length; i++) {
      if (this.cancelRequested) {
        await this.finalizeCancellation();
        return;
      }
      if (this.pauseRequested) {
        await this.finalizePause();
        return;
      }

      const job = this.activeTask.fanpages[i]!;
      if (job.status !== FanpageStatus.PENDING) continue;

      this.activeTask = {
        ...this.activeTask,
        currentFanpageIndex: i,
        updatedAt: new Date().toISOString(),
      };

      const outcome = await this.processSingleFanpage(i);
      if (outcome === 'STOP_FOR_REVIEW') {
        return;
      }
      if (this.cancelRequested) {
        await this.finalizeCancellation();
        return;
      }
      if (this.pauseRequested) {
        await this.finalizePause();
        return;
      }
    }

    await this.finalizeTaskCompletion();
  }

  private async processSingleFanpage(index: number): Promise<'CONTINUE' | 'STOP_FOR_REVIEW'> {
    if (!this.activeTask) return 'CONTINUE';
    const job = this.activeTask.fanpages[index]!;
    const nowIso = new Date().toISOString();

    this.updateFanpageAt(index, {
      status: transitionFanpageStatus(job.status, FanpageStatus.VALIDATING),
      startedAt: job.startedAt ?? nowIso,
      errorCode: undefined,
      errorMessage: undefined,
    });
    await this.persistCheckpoint();

    try {
      const tab = await this.tabManager.ensureManagedTabForUrl(job.canonicalUrl, true);
      this.activeTask.managedTabId = tab.id;
      await this.tabManager.waitForTabComplete(tab.id);

      const validation = await this.bridge.validatePage(tab.id, job.canonicalUrl);

      if (validation.hasPlatformRestriction || validation.errorCode === ErrorCode.PLATFORM_RESTRICTION) {
        const err = createAppError(ErrorCode.PLATFORM_RESTRICTION, {
          taskId: this.activeTask.id,
          fanpageId: job.id,
          technicalDetails: validation.reason,
        });
        this.updateFanpageAt(index, {
          status: transitionFanpageStatus(FanpageStatus.VALIDATING, FanpageStatus.REVIEW_REQUIRED),
          errorCode: err.code,
          errorMessage: err.message,
        });
        this.activeTask = {
          ...this.activeTask,
          status: transitionTaskStatus(this.activeTask.status, TaskStatus.REVIEW_REQUIRED),
          lastError: err,
          updatedAt: new Date().toISOString(),
        };
        await this.persistCheckpoint();
        return 'STOP_FOR_REVIEW';
      }

      if (!validation.isAuthenticated || validation.errorCode === ErrorCode.FACEBOOK_LOGIN_REQUIRED) {
        const err = createAppError(ErrorCode.FACEBOOK_LOGIN_REQUIRED, {
          taskId: this.activeTask.id,
          fanpageId: job.id,
          technicalDetails: validation.reason,
        });
        this.updateFanpageAt(index, {
          status: transitionFanpageStatus(FanpageStatus.VALIDATING, FanpageStatus.REVIEW_REQUIRED),
          errorCode: err.code,
          errorMessage: err.message,
        });
        this.activeTask = {
          ...this.activeTask,
          status: transitionTaskStatus(this.activeTask.status, TaskStatus.REVIEW_REQUIRED),
          lastError: err,
          updatedAt: new Date().toISOString(),
        };
        await this.persistCheckpoint();
        return 'STOP_FOR_REVIEW';
      }

      if (!validation.ok || !validation.isSupportedFanpage) {
        const code = validation.errorCode ?? ErrorCode.UNSUPPORTED_FACEBOOK_LAYOUT;
        const err = createAppError(code, {
          taskId: this.activeTask.id,
          fanpageId: job.id,
          technicalDetails: validation.reason,
        });
        this.updateFanpageAt(index, {
          status: transitionFanpageStatus(FanpageStatus.VALIDATING, FanpageStatus.FAILED),
          errorCode: err.code,
          errorMessage: err.message,
          completedAt: new Date().toISOString(),
        });
        await this.persistCheckpoint();
        return 'CONTINUE';
      }

      const resolvedName = validation.pageName ?? job.name;
      const resolvedPageId = validation.facebookPageId ?? job.facebookPageId;
      const resolvedCanonicalUrl = validation.canonicalUrl ?? job.canonicalUrl;
      this.updateFanpageAt(index, {
        name: resolvedName,
        facebookPageId: resolvedPageId,
        canonicalUrl: resolvedCanonicalUrl,
        status: transitionFanpageStatus(FanpageStatus.VALIDATING, FanpageStatus.READY),
      });
      this.updateFanpageAt(index, {
        status: transitionFanpageStatus(FanpageStatus.READY, FanpageStatus.SCANNING),
      });
      await this.persistCheckpoint();

      // Verify tab wasn't closed or navigated away right before scanning
      const tabCheck = await this.tabManager.verifyManagedTabStillValid();
      if (!tabCheck.ok) {
        throw Object.assign(new Error('Tab Facebook không còn hợp lệ.'), {
          code: tabCheck.errorCode ?? ErrorCode.TAB_CLOSED,
        });
      }

      const settings = await this.storage.getSettings();
      const pacingMs =
        this.actionDelayMsOverride !== undefined
          ? this.actionDelayMsOverride
          : settings.actionDelayMs;

      const scanResult = await this.bridge.scanPage(
        tab.id,
        this.activeTask.fanpages[index]!,
        this.activeTask.dateRange.timezone,
        this.activeTask.dateRange,
        pacingMs,
      );

      if (!scanResult.ok) {
        const code = scanResult.errorCode ?? ErrorCode.UNKNOWN_ERROR;
        const err = createAppError(code, {
          taskId: this.activeTask.id,
          fanpageId: job.id,
          technicalDetails: scanResult.reason,
        });
        this.updateFanpageAt(index, {
          status: transitionFanpageStatus(FanpageStatus.SCANNING, FanpageStatus.FAILED),
          errorCode: err.code,
          errorMessage: err.message,
          completedAt: new Date().toISOString(),
        });
        await this.persistCheckpoint();
        return 'CONTINUE';
      }

      // Classify every discovered post using pure Domain Business Rules
      const classified = scanResult.posts.map((raw) =>
        classifyDiscoveredPost({
          raw,
          fanpageId: job.id,
          fanpageName: resolvedName,
          dateRange: this.activeTask!.dateRange,
        }),
      );

      const { merged } = mergeUniquePosts(this.activeTask.posts, classified);
      this.updatePostsAndCounters(merged);
      await this.persistCheckpoint();

      // If in-place scan halted early due to login wall / CAPTCHA / platform restriction, pause task immediately
      if (
        scanResult.errorCode === ErrorCode.PLATFORM_RESTRICTION ||
        scanResult.errorCode === ErrorCode.FACEBOOK_LOGIN_REQUIRED
      ) {
        const haltErr = createAppError(scanResult.errorCode, {
          taskId: this.activeTask.id,
          fanpageId: job.id,
          technicalDetails: scanResult.reason,
        });
        this.updateFanpageAt(index, {
          status: transitionFanpageStatus(FanpageStatus.SCANNING, FanpageStatus.REVIEW_REQUIRED),
          errorCode: haltErr.code,
          errorMessage: haltErr.message,
        });
        this.activeTask = {
          ...this.activeTask,
          status: transitionTaskStatus(this.activeTask.status, TaskStatus.REVIEW_REQUIRED),
          lastError: haltErr,
          updatedAt: new Date().toISOString(),
        };
        await this.persistCheckpoint();
        return 'STOP_FOR_REVIEW';
      }

      // Fallback: Like any remaining PENDING_REVIEW posts (e.g. if not liked in-place during scroll)
      const pendingPosts = this.activeTask.posts.filter(
        (p) => p.fanpageId === job.id && p.status === PostStatus.PENDING_REVIEW,
      );

      for (let pIdx = 0; pIdx < pendingPosts.length; pIdx++) {
        if (this.cancelRequested || this.pauseRequested) {
          this.updateFanpageAt(index, {
            status: transitionFanpageStatus(FanpageStatus.SCANNING, FanpageStatus.PAUSED),
          });
          await this.persistCheckpoint();
          return 'CONTINUE';
        }

        if (pIdx > 0 && pacingMs > 0) {
          await new Promise((r) => setTimeout(r, pacingMs));
        }
        if (this.cancelRequested || this.pauseRequested) {
          this.updateFanpageAt(index, {
            status: transitionFanpageStatus(FanpageStatus.SCANNING, FanpageStatus.PAUSED),
          });
          await this.persistCheckpoint();
          return 'CONTINUE';
        }

        const pendingPost = pendingPosts[pIdx]!;
        const likeOutcome = await this.confirmLikeSinglePost(pendingPost.id, true);

        // Immediately halt task if Facebook presents login wall, CAPTCHA, or platform restriction
        if (
          likeOutcome.post.errorCode === ErrorCode.PLATFORM_RESTRICTION ||
          likeOutcome.post.errorCode === ErrorCode.FACEBOOK_LOGIN_REQUIRED
        ) {
          const haltErr = createAppError(likeOutcome.post.errorCode, {
            taskId: this.activeTask.id,
            fanpageId: job.id,
            postId: pendingPost.id,
            technicalDetails: likeOutcome.reason,
          });
          this.updateFanpageAt(index, {
            status: transitionFanpageStatus(FanpageStatus.SCANNING, FanpageStatus.REVIEW_REQUIRED),
            errorCode: haltErr.code,
            errorMessage: haltErr.message,
          });
          this.activeTask = {
            ...this.activeTask,
            status: transitionTaskStatus(this.activeTask.status, TaskStatus.REVIEW_REQUIRED),
            lastError: haltErr,
            updatedAt: new Date().toISOString(),
          };
          await this.persistCheckpoint();
          return 'STOP_FOR_REVIEW';
        }
      }

      this.updateFanpageAt(index, {
        status: transitionFanpageStatus(FanpageStatus.SCANNING, FanpageStatus.COMPLETED),
        scanCoverage: scanResult.scanCoverage,
        completedAt: new Date().toISOString(),
      });
      // Recalculate counters after status update
      this.updatePostsAndCounters(this.activeTask.posts);
      await this.persistCheckpoint();
      return 'CONTINUE';
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? ((err as { code: ErrorCode }).code ?? ErrorCode.UNKNOWN_ERROR)
          : ErrorCode.UNKNOWN_ERROR;
      const appErr = createAppError(code, {
        taskId: this.activeTask.id,
        fanpageId: job.id,
        technicalDetails: err instanceof Error ? err.message : String(err),
      });
      const currentFpStatus = this.activeTask.fanpages[index]!.status;
      this.updateFanpageAt(index, {
        status: transitionFanpageStatus(currentFpStatus, FanpageStatus.FAILED),
        errorCode: appErr.code,
        errorMessage: appErr.message,
        completedAt: new Date().toISOString(),
      });
      await this.persistCheckpoint();
      return 'CONTINUE';
    }
  }

  private async finalizePause(): Promise<void> {
    if (!this.activeTask) return;
    const nextStatus =
      this.activeTask.status === TaskStatus.PAUSING
        ? transitionTaskStatus(TaskStatus.PAUSING, TaskStatus.PAUSED)
        : transitionTaskStatus(this.activeTask.status, TaskStatus.PAUSED);

    this.activeTask = {
      ...this.activeTask,
      status: nextStatus,
      updatedAt: new Date().toISOString(),
    };
    await this.persistCheckpoint();
  }

  private async finalizeCancellation(): Promise<void> {
    if (!this.activeTask) return;
    const nowIso = new Date().toISOString();
    const fanpages = this.activeTask.fanpages.map((fp) => {
      if (fp.status === FanpageStatus.COMPLETED || fp.status === FanpageStatus.FAILED) return fp;
      return { ...fp, status: FanpageStatus.CANCELLED };
    });

    const nextStatus =
      this.activeTask.status === TaskStatus.CANCELLING
        ? transitionTaskStatus(TaskStatus.CANCELLING, TaskStatus.CANCELLED)
        : TaskStatus.CANCELLED;

    this.activeTask = {
      ...this.activeTask,
      status: nextStatus,
      fanpages,
      completedAt: nowIso,
      updatedAt: nowIso,
    };
    await this.persistCheckpoint();
    await this.archiveTaskToHistoryIfTerminal();
  }

  private async finalizeTaskCompletion(): Promise<void> {
    if (!this.activeTask) return;
    const nowIso = new Date().toISOString();
    const failedCount = this.activeTask.fanpages.filter((f) => f.status === FanpageStatus.FAILED).length;
    const completedCount = this.activeTask.fanpages.filter(
      (f) => f.status === FanpageStatus.COMPLETED,
    ).length;

    let terminalStatus: TaskStatus;
    if (failedCount === 0) {
      terminalStatus = TaskStatus.COMPLETED;
    } else if (completedCount > 0) {
      terminalStatus = TaskStatus.COMPLETED_WITH_ERRORS;
    } else {
      terminalStatus = TaskStatus.FAILED;
    }

    this.activeTask = {
      ...this.activeTask,
      status: transitionTaskStatus(this.activeTask.status, terminalStatus),
      completedAt: nowIso,
      updatedAt: nowIso,
    };
    await this.persistCheckpoint();
    await this.archiveTaskToHistoryIfTerminal();
  }

  private async archiveTaskToHistoryIfTerminal(): Promise<void> {
    if (!this.activeTask) return;
    const t = this.activeTask;
    if (
      t.status !== TaskStatus.COMPLETED &&
      t.status !== TaskStatus.COMPLETED_WITH_ERRORS &&
      t.status !== TaskStatus.FAILED &&
      t.status !== TaskStatus.CANCELLED
    ) {
      return;
    }

    const errors = t.fanpages
      .filter((f) => f.errorCode)
      .map((f) =>
        createAppError(f.errorCode!, {
          taskId: t.id,
          fanpageId: f.id,
          customMessage: f.errorMessage,
        }),
      );
    if (t.lastError) errors.push(t.lastError);

    const record: HistoryRecord = {
      id: createId('hist'),
      taskId: t.id,
      status: t.status,
      createdAt: t.createdAt,
      completedAt: t.completedAt ?? new Date().toISOString(),
      dateRange: t.dateRange,
      fanpageUrls: t.fanpages.map((f) => f.canonicalUrl),
      fanpages: t.fanpages.map((f) => ({
        id: f.id,
        name: f.name,
        canonicalUrl: f.canonicalUrl,
        status: f.status,
        scanCoverage: f.scanCoverage,
        totalDiscoveredPosts: f.totalDiscoveredPosts,
        matchedPosts: f.matchedPosts,
        confirmedLikePosts: f.confirmedLikePosts,
        errorMessage: f.errorMessage,
      })),
      statistics: computeTaskStatistics(t),
      errors,
      posts: t.posts,
    };
    await this.storage.appendHistoryRecord(record);
  }

  private updateFanpageAt(index: number, patch: Partial<FanpageJob>): void {
    if (!this.activeTask) return;
    const fanpages = [...this.activeTask.fanpages];
    fanpages[index] = { ...fanpages[index]!, ...patch };
    this.activeTask = {
      ...this.activeTask,
      fanpages,
      updatedAt: new Date().toISOString(),
    };
  }

  private updatePostsAndCounters(posts: FacebookPost[]): void {
    if (!this.activeTask) return;
    const fanpages = this.activeTask.fanpages.map((fp) => recalculateFanpageJobCounters(fp, posts));
    this.activeTask = {
      ...this.activeTask,
      posts,
      fanpages,
      updatedAt: new Date().toISOString(),
    };
  }

  private patchPost(postId: string, patch: Partial<FacebookPost>): FacebookPost {
    const existing = this.activeTask!.posts.find((p) => p.id === postId)!;
    const updated: FacebookPost = { ...existing, ...patch };
    return this.replacePost(updated);
  }

  private replacePost(updated: FacebookPost): FacebookPost {
    const posts = this.activeTask!.posts.map((p) => (p.id === updated.id ? updated : p));
    this.updatePostsAndCounters(posts);
    return updated;
  }

  private async persistCheckpoint(): Promise<void> {
    if (!this.activeTask) return;
    this.activeTask = {
      ...this.activeTask,
      checkpointVersion: this.activeTask.checkpointVersion + 1,
    };
    await this.storage.saveActiveTask(this.activeTask);
    this.onTaskUpdated?.(this.activeTask);
  }
}
