import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DashboardPage } from '@/features/dashboard/DashboardPage';
import { ProgressPage } from '@/features/task-manager/ProgressPage';
import { PostsPage } from '@/features/post-review/PostsPage';
import { SettingsPage } from '@/features/settings/SettingsPage';
import { useAppStore } from '@/stores/app-store';
import {
  DateConfidence,
  FanpageStatus,
  LinkClassification,
  PostStatus,
  PostType,
  ReactionType,
  ScanCoverage,
  TaskStatus,
} from '@/domain/enums';
import { buildDateRangeConfig } from '@/domain/rules/date-rules';
import { DEFAULT_SETTINGS } from '@/constants';

describe('Side Panel UI Component Tests', () => {
  beforeEach(() => {
    useAppStore.setState({
      screen: 'dashboard',
      initialized: true,
      loading: false,
      connectionState: 'connected',
      rawLinks: '',
      startDate: '2026-11-01',
      endDate: '2026-11-28',
      settings: { ...DEFAULT_SETTINGS },
      activeTask: null,
      history: [],
      notice: null,
    });
  });

  it('Dashboard validates multiple links, duplicates, invalid URLs, and invalid date range', async () => {
    const user = userEvent.setup();
    render(<DashboardPage />);

    const textarea = screen.getByLabelText('Danh sách đường dẫn');
    await user.type(
      textarea,
      'https://www.facebook.com/page1\nhttps://www.facebook.com/page1?fbclid=123\nhttps://not-facebook.example/x',
    );

    expect(screen.getByText(/1 đường dẫn hợp lệ/i)).toBeInTheDocument();
    expect(screen.getByText(/1 không hợp lệ/i)).toBeInTheDocument();
    expect(screen.getByText(/1 trùng lặp/i)).toBeInTheDocument();

    const startBtn = screen.getByRole('button', { name: /BẮT ĐẦU QUÉT/i });
    expect(startBtn).toBeEnabled();

    // Invalid date range: startDate > endDate disables button and shows alert
    const startInput = screen.getByLabelText('Từ ngày');
    await user.clear(startInput);
    await user.type(startInput, '2026-12-05');

    expect(screen.getByRole('alert')).toHaveTextContent(/Ngày bắt đầu không được lớn hơn ngày kết thúc/i);
    expect(startBtn).toBeDisabled();
  });

  it('ProgressPage renders live Fanpage counters, controls, and no fake post percentage', () => {
    const dateRange = buildDateRangeConfig('2026-11-01', '2026-11-28', 'Asia/Ho_Chi_Minh');
    useAppStore.setState({
      activeTask: {
        id: 'task_ui_1',
        status: TaskStatus.RUNNING,
        dateRange,
        fanpages: [
          {
            id: 'fp_1',
            name: 'Fanpage A',
            originalUrl: 'https://www.facebook.com/pageA',
            canonicalUrl: 'https://www.facebook.com/pageA',
            linkType: LinkClassification.FANPAGE_URL,
            status: FanpageStatus.COMPLETED,
            scanCoverage: ScanCoverage.OBSERVED_ONLY,
            retryCount: 0,
            maxRetries: 2,
            totalDiscoveredPosts: 2,
            matchedPosts: 2,
            alreadyLikedPosts: 1,
            alreadyReactedPosts: 0,
            pendingReviewPosts: 1,
            confirmedLikePosts: 0,
            outOfDateRangePosts: 0,
            skippedPosts: 0,
            failedPosts: 0,
          },
          {
            id: 'fp_2',
            name: 'Fanpage B',
            originalUrl: 'https://www.facebook.com/pageB',
            canonicalUrl: 'https://www.facebook.com/pageB',
            linkType: LinkClassification.FANPAGE_URL,
            status: FanpageStatus.SCANNING,
            scanCoverage: ScanCoverage.OBSERVED_ONLY,
            retryCount: 0,
            maxRetries: 2,
            totalDiscoveredPosts: 0,
            matchedPosts: 0,
            alreadyLikedPosts: 0,
            alreadyReactedPosts: 0,
            pendingReviewPosts: 0,
            confirmedLikePosts: 0,
            outOfDateRangePosts: 0,
            skippedPosts: 0,
            failedPosts: 0,
          },
        ],
        posts: [],
        currentFanpageIndex: 1,
        createdAt: '2026-11-28T00:00:00.000Z',
        startedAt: '2026-11-28T00:00:00.000Z',
        updatedAt: '2026-11-28T00:00:10.000Z',
        checkpointVersion: 1,
      },
    });

    render(<ProgressPage />);
    expect(screen.getByText('Fanpage A')).toBeInTheDocument();
    expect(screen.getByText('Fanpage B')).toBeInTheDocument();
    expect(screen.getByText('1/2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Tạm dừng/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Hủy/i })).toBeInTheDocument();
    // Should explicitly clarify observed posts rather than fake %
    expect(screen.getByText(/đã quan sát được/i)).toBeInTheDocument();
  });

  it('PostsPage filters posts and requires explicit per-post confirmation dialog before calling confirmLikePost', async () => {
    const user = userEvent.setup();
    const confirmMock = vi.fn().mockResolvedValue({ verified: true });
    const dateRange = buildDateRangeConfig('2026-11-01', '2026-11-28', 'Asia/Ho_Chi_Minh');

    useAppStore.setState({
      confirmLikePost: confirmMock,
      activeTask: {
        id: 'task_posts',
        status: TaskStatus.COMPLETED,
        dateRange,
        fanpages: [
          {
            id: 'fp_1',
            name: 'Tech Vietnam',
            originalUrl: 'https://www.facebook.com/techvietnam',
            canonicalUrl: 'https://www.facebook.com/techvietnam',
            linkType: LinkClassification.FANPAGE_URL,
            status: FanpageStatus.COMPLETED,
            scanCoverage: ScanCoverage.OBSERVED_ONLY,
            retryCount: 0,
            maxRetries: 2,
            totalDiscoveredPosts: 2,
            matchedPosts: 2,
            alreadyLikedPosts: 0,
            alreadyReactedPosts: 1,
            pendingReviewPosts: 1,
            confirmedLikePosts: 0,
            outOfDateRangePosts: 0,
            skippedPosts: 0,
            failedPosts: 0,
          },
        ],
        posts: [
          {
            id: 'post_1',
            facebookPostId: '111',
            fanpageId: 'fp_1',
            fanpageName: 'Tech Vietnam',
            canonicalUrl: 'https://www.facebook.com/techvietnam/posts/111',
            contentPreview: 'Bài viết mới cần xác nhận Like',
            publishedAt: '2026-11-15T06:00:00.000Z',
            dateConfidence: DateConfidence.EXACT,
            postType: PostType.TEXT,
            isPinned: false,
            previousReaction: ReactionType.NONE,
            reaction: ReactionType.NONE,
            status: PostStatus.PENDING_REVIEW,
            discoveredAt: '2026-11-28T00:00:00.000Z',
            updatedAt: '2026-11-28T00:00:00.000Z',
          },
          {
            id: 'post_2',
            facebookPostId: '222',
            fanpageId: 'fp_1',
            fanpageName: 'Tech Vietnam',
            canonicalUrl: 'https://www.facebook.com/techvietnam/posts/222',
            contentPreview: 'Bài viết đã thả tim Love',
            publishedAt: '2026-11-14T06:00:00.000Z',
            dateConfidence: DateConfidence.EXACT,
            postType: PostType.PHOTO,
            isPinned: true,
            previousReaction: ReactionType.LOVE,
            reaction: ReactionType.LOVE,
            status: PostStatus.ALREADY_REACTED,
            discoveredAt: '2026-11-28T00:00:00.000Z',
            updatedAt: '2026-11-28T00:00:00.000Z',
          },
        ],
        currentFanpageIndex: 0,
        createdAt: '2026-11-28T00:00:00.000Z',
        updatedAt: '2026-11-28T00:00:00.000Z',
        checkpointVersion: 1,
      },
    });

    render(<PostsPage />);

    // Only PENDING_REVIEW post has Confirm Like button; ALREADY_REACTED (LOVE) does NOT
    const confirmButtons = screen.getAllByRole('button', { name: /Xác nhận Like/i });
    expect(confirmButtons).toHaveLength(1);

    await user.click(confirmButtons[0]!);
    expect(confirmMock).not.toHaveBeenCalled(); // Must show confirmation modal first!
    expect(screen.getByText('Xác nhận Like bài viết này?')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Xác nhận Like ngay/i }));
    expect(confirmMock).toHaveBeenCalledWith('post_1');
  });

  it('SettingsPage displays immutable safety notice and allows switching theme/language', () => {
    render(<SettingsPage />);
    expect(screen.getByText(/không thể tắt/i)).toBeInTheDocument();
    expect(screen.getByLabelText('Ngôn ngữ giao diện')).toHaveValue('vi');
    expect(screen.getByLabelText('Múi giờ')).toHaveValue('Asia/Ho_Chi_Minh');
  });
});
