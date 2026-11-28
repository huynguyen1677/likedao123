import * as React from 'react';
import {
  Download,
  ExternalLink,
  ListChecks,
  Pin,
  RefreshCw,
  Search,
  SkipForward,
  ThumbsUp,
} from 'lucide-react';
import { EmptyState } from '../../components/common/EmptyState';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Card, CardContent } from '../../components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../components/ui/dialog';
import { Input } from '../../components/ui/input';
import type { FacebookPost } from '../../domain/entities';
import { PostStatus } from '../../domain/enums';
import { exportPostsToCsv } from '../../domain/rules/csv-export-rules';
import { formatDateInTimezone } from '../../domain/rules/date-rules';
import { getMessages } from '../../locales';
import { useAppStore } from '../../stores/app-store';
import { downloadCsvFile } from '../export/download-csv';

const PAGE_SIZE = 20;

type SortMode = 'newest' | 'oldest' | 'fanpage' | 'status';

export function PostsPage() {
  const activeTask = useAppStore((s) => s.activeTask);
  const settings = useAppStore((s) => s.settings);
  const openPostInTab = useAppStore((s) => s.openPostInTab);
  const reviewPost = useAppStore((s) => s.reviewPost);
  const confirmLikePost = useAppStore((s) => s.confirmLikePost);
  const skipPost = useAppStore((s) => s.skipPost);
  const setScreen = useAppStore((s) => s.setScreen);

  const [searchQuery, setSearchQuery] = React.useState('');
  const [fanpageFilter, setFanpageFilter] = React.useState<string>('ALL');
  const [statusFilter, setStatusFilter] = React.useState<string>('ALL');
  const [sortMode, setSortMode] = React.useState<SortMode>('newest');
  const [page, setPage] = React.useState(1);

  const [confirmingPost, setConfirmingPost] = React.useState<FacebookPost | null>(null);
  const [busyPostId, setBusyPostId] = React.useState<string | null>(null);

  const t = getMessages(settings.locale);

  const filteredPosts = React.useMemo(() => {
    if (!activeTask) return [];
    const q = searchQuery.trim().toLowerCase();

    const list = activeTask.posts.filter((post) => {
      if (fanpageFilter !== 'ALL' && post.fanpageId !== fanpageFilter) return false;
      if (statusFilter === 'REVIEW_GROUP') {
        if (
          post.status !== PostStatus.REVIEW_REQUIRED &&
          post.status !== PostStatus.UNKNOWN_DATE &&
          post.status !== PostStatus.UNKNOWN_RESULT
        ) {
          return false;
        }
      } else if (statusFilter !== 'ALL' && post.status !== statusFilter) {
        return false;
      }

      if (q) {
        const hay = `${post.contentPreview ?? ''} ${post.fanpageName ?? ''} ${post.canonicalUrl ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      switch (sortMode) {
        case 'oldest':
          return (Date.parse(a.publishedAt ?? '') || 0) - (Date.parse(b.publishedAt ?? '') || 0);
        case 'fanpage':
          return (a.fanpageName ?? '').localeCompare(b.fanpageName ?? '');
        case 'status':
          return a.status.localeCompare(b.status);
        case 'newest':
        default:
          return (Date.parse(b.publishedAt ?? '') || 0) - (Date.parse(a.publishedAt ?? '') || 0);
      }
    });
  }, [activeTask, fanpageFilter, statusFilter, searchQuery, sortMode]);

  React.useEffect(() => {
    setPage(1);
  }, [fanpageFilter, statusFilter, searchQuery, sortMode]);

  if (!activeTask || activeTask.posts.length === 0) {
    return (
      <EmptyState
        icon={<ListChecks className="h-5 w-5" />}
        title={t.posts.emptyTitle}
        description={t.posts.emptyDesc}
        action={
          <Button size="sm" onClick={() => setScreen('dashboard')}>
            {t.nav.dashboard}
          </Button>
        }
      />
    );
  }

  const totalPages = Math.max(1, Math.ceil(filteredPosts.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageItems = filteredPosts.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const handleConfirmLike = async () => {
    if (!confirmingPost) return;
    setBusyPostId(confirmingPost.id);
    try {
      await confirmLikePost(confirmingPost.id);
    } finally {
      setBusyPostId(null);
      setConfirmingPost(null);
    }
  };

  const handleRecheck = async (postId: string) => {
    setBusyPostId(postId);
    try {
      await reviewPost(postId);
    } finally {
      setBusyPostId(null);
    }
  };

  const handleExportFiltered = () => {
    const csv = exportPostsToCsv({
      taskId: activeTask.id,
      fanpages: activeTask.fanpages,
      posts: filteredPosts,
    });
    downloadCsvFile(activeTask.id, csv);
  };

  const statusBadgeVariant = (status: PostStatus) => {
    switch (status) {
      case PostStatus.LIKED:
        return 'success' as const;
      case PostStatus.PENDING_REVIEW:
        return 'default' as const;
      case PostStatus.ALREADY_LIKED:
      case PostStatus.ALREADY_REACTED:
      case PostStatus.OUT_OF_DATE_RANGE:
      case PostStatus.SKIPPED:
        return 'secondary' as const;
      case PostStatus.UNKNOWN_DATE:
      case PostStatus.REVIEW_REQUIRED:
      case PostStatus.UNKNOWN_RESULT:
        return 'warning' as const;
      case PostStatus.FAILED:
        return 'destructive' as const;
      default:
        return 'outline' as const;
    }
  };

  return (
    <div className="space-y-2.5">
      {/* Search & Filters */}
      <Card>
        <CardContent className="space-y-2 p-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              aria-label={t.posts.searchPlaceholder}
              placeholder={t.posts.searchPlaceholder}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-8"
            />
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <select
              aria-label="Lọc theo Fanpage"
              value={fanpageFilter}
              onChange={(e) => setFanpageFilter(e.target.value)}
              className="h-8 rounded-md border border-input bg-background px-2 text-xs focus:outline-none focus:ring-2 focus:ring-ring"
            >
              <option value="ALL">{t.posts.allFanpages}</option>
              {activeTask.fanpages.map((fp) => (
                <option key={fp.id} value={fp.id}>
                  {fp.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Lọc theo trạng thái"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="h-8 rounded-md border border-input bg-background px-2 text-xs focus:outline-none focus:ring-2 focus:ring-ring"
            >
              <option value="ALL">{t.posts.allStatuses}</option>
              <option value={PostStatus.PENDING_REVIEW}>{t.posts.filterPending}</option>
              <option value={PostStatus.ALREADY_LIKED}>{t.posts.filterAlreadyLiked}</option>
              <option value={PostStatus.ALREADY_REACTED}>{t.posts.filterAlreadyReacted}</option>
              <option value={PostStatus.LIKED}>{t.posts.filterLiked}</option>
              <option value={PostStatus.SKIPPED}>{t.posts.filterSkipped}</option>
              <option value={PostStatus.FAILED}>{t.posts.filterFailed}</option>
              <option value="REVIEW_GROUP">{t.posts.filterReview}</option>
            </select>
          </div>

          <div className="flex items-center justify-between gap-2">
            <select
              aria-label="Sắp xếp bài viết"
              value={sortMode}
              onChange={(e) => setSortMode(e.target.value as SortMode)}
              className="h-7 rounded-md border border-input bg-background px-2 text-[11px] focus:outline-none focus:ring-2 focus:ring-ring"
            >
              <option value="newest">{t.posts.sortNewest}</option>
              <option value="oldest">{t.posts.sortOldest}</option>
              <option value="fanpage">{t.posts.sortFanpage}</option>
              <option value="status">{t.posts.sortStatus}</option>
            </select>

            <div className="flex items-center gap-1.5">
              <span className="text-[11px] text-muted-foreground">
                {filteredPosts.length} bài
              </span>
              <Button size="sm" variant="outline" className="h-7 px-2 text-[11px]" onClick={handleExportFiltered}>
                <Download className="h-3 w-3" />
                CSV
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Post List */}
      {pageItems.length === 0 ? (
        <div className="rounded-lg border border-dashed p-6 text-center text-xs text-muted-foreground">
          {t.posts.noMatchFilter}
        </div>
      ) : (
        <ul className="space-y-2">
          {pageItems.map((post) => {
            const canConfirmLike =
              post.status === PostStatus.PENDING_REVIEW ||
              post.status === PostStatus.UNKNOWN_RESULT;
            const canSkip =
              post.status === PostStatus.PENDING_REVIEW ||
              post.status === PostStatus.REVIEW_REQUIRED ||
              post.status === PostStatus.UNKNOWN_DATE ||
              post.status === PostStatus.UNKNOWN_RESULT ||
              post.status === PostStatus.FAILED;
            const isBusy = busyPostId === post.id;

            return (
              <li key={post.id}>
                <Card>
                  <CardContent className="space-y-2 p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate text-xs font-semibold">
                          {post.fanpageName ?? 'Fanpage'}
                        </div>
                        <div className="mt-0.5 text-[10px] text-muted-foreground">
                          {post.publishedAt
                            ? formatDateInTimezone(post.publishedAt, settings.timezone, settings.locale)
                            : post.rawDateText ?? t.statuses.post.UNKNOWN_DATE}
                        </div>
                      </div>
                      <Badge variant={statusBadgeVariant(post.status)} className="shrink-0 text-[10px]">
                        {t.statuses.post[post.status]}
                      </Badge>
                    </div>

                    <div className="flex flex-wrap gap-1">
                      <Badge variant="outline" className="text-[10px] px-1.5 py-0">
                        {post.postType}
                      </Badge>
                      {post.isPinned ? (
                        <Badge variant="warning" className="text-[10px] px-1.5 py-0">
                          <Pin className="h-2.5 w-2.5" />
                          {t.posts.pinnedBadge}
                        </Badge>
                      ) : null}
                      <Badge variant="secondary" className="text-[10px] px-1.5 py-0">
                        Cảm xúc: {post.reaction}
                      </Badge>
                    </div>

                    {post.contentPreview ? (
                      <p className="text-xs leading-relaxed text-foreground/90 break-words">
                        {post.contentPreview}
                      </p>
                    ) : null}

                    {post.reviewReason || post.errorMessage ? (
                      <div className="rounded bg-muted/60 px-2 py-1 text-[10px] text-muted-foreground break-words">
                        {post.errorMessage ?? post.reviewReason}
                      </div>
                    ) : null}

                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {post.canonicalUrl || post.originalUrl ? (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => void openPostInTab((post.canonicalUrl ?? post.originalUrl)!)}
                        >
                          <ExternalLink className="h-3 w-3" />
                          {t.posts.openPost}
                        </Button>
                      ) : null}

                      {canConfirmLike ? (
                        <Button
                          size="sm"
                          variant="default"
                          disabled={isBusy}
                          onClick={() => setConfirmingPost(post)}
                        >
                          <ThumbsUp className="h-3 w-3" />
                          {t.posts.confirmLike}
                        </Button>
                      ) : null}

                      {post.status === PostStatus.PENDING_REVIEW ||
                      post.status === PostStatus.UNKNOWN_RESULT ||
                      post.status === PostStatus.REVIEW_REQUIRED ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={isBusy}
                          onClick={() => void handleRecheck(post.id)}
                        >
                          <RefreshCw className="h-3 w-3" />
                          {t.posts.recheck}
                        </Button>
                      ) : null}

                      {canSkip ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={isBusy}
                          onClick={() => void skipPost(post.id)}
                        >
                          <SkipForward className="h-3 w-3" />
                          {t.posts.skip}
                        </Button>
                      ) : null}
                    </div>
                  </CardContent>
                </Card>
              </li>
            );
          })}
        </ul>
      )}

      {/* Pagination */}
      {totalPages > 1 ? (
        <div className="flex items-center justify-between pt-1 text-xs">
          <Button
            size="sm"
            variant="outline"
            disabled={safePage <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
          >
            {t.posts.prevPage}
          </Button>
          <span className="text-muted-foreground">
            Trang {safePage} / {totalPages}
          </span>
          <Button
            size="sm"
            variant="outline"
            disabled={safePage >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
          >
            {t.posts.nextPage}
          </Button>
        </div>
      ) : null}

      {/* Per-Post Explicit Confirmation Dialog (BR-07) */}
      <Dialog open={Boolean(confirmingPost)} onOpenChange={(open) => !open && setConfirmingPost(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t.posts.confirmDialogTitle}</DialogTitle>
            <DialogDescription>{t.posts.confirmDialogBody}</DialogDescription>
          </DialogHeader>
          {confirmingPost ? (
            <div className="rounded-md border bg-muted/40 p-2.5 text-xs space-y-1">
              <div className="font-semibold">{confirmingPost.fanpageName}</div>
              <p className="line-clamp-3 text-muted-foreground">
                {confirmingPost.contentPreview || confirmingPost.canonicalUrl}
              </p>
            </div>
          ) : null}
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setConfirmingPost(null)}>
              {t.posts.cancelAction}
            </Button>
            <Button
              variant="default"
              size="sm"
              disabled={busyPostId !== null}
              onClick={() => void handleConfirmLike()}
            >
              <ThumbsUp className="h-3.5 w-3.5" />
              {t.posts.confirmDialogAction}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
