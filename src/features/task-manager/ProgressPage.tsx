import * as React from 'react';
import {
  Activity,
  AlertTriangle,
  Download,
  ListChecks,
  Pause,
  Play,
  RotateCcw,
  Square,
  X,
} from 'lucide-react';
import { EmptyState } from '../../components/common/EmptyState';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Card, CardContent } from '../../components/ui/card';
import { FanpageStatus, ScanCoverage, TaskStatus } from '../../domain/enums';
import { exportPostsToCsv } from '../../domain/rules/csv-export-rules';
import { formatDateInTimezone } from '../../domain/rules/date-rules';
import { computeTaskStatistics } from '../../domain/rules/statistics-rules';
import { isTaskTerminal } from '../../domain/state-machines/task-state-machine';
import { getMessages } from '../../locales';
import { useAppStore } from '../../stores/app-store';
import { formatDurationMs } from '../../utils';
import { downloadCsvFile } from '../export/download-csv';

export function ProgressPage() {
  const activeTask = useAppStore((s) => s.activeTask);
  const settings = useAppStore((s) => s.settings);
  const pauseTask = useAppStore((s) => s.pauseTask);
  const resumeTask = useAppStore((s) => s.resumeTask);
  const cancelTask = useAppStore((s) => s.cancelTask);
  const retryFanpage = useAppStore((s) => s.retryFanpage);
  const clearCompletedTask = useAppStore((s) => s.clearCompletedTask);
  const setScreen = useAppStore((s) => s.setScreen);

  const [nowMs, setNowMs] = React.useState(() => Date.now());
  const t = getMessages(settings.locale);

  React.useEffect(() => {
    if (!activeTask || isTaskTerminal(activeTask.status)) return;
    const interval = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(interval);
  }, [activeTask]);

  if (!activeTask) {
    return (
      <EmptyState
        icon={<Activity className="h-5 w-5" />}
        title={t.progress.emptyTitle}
        description={t.progress.emptyDesc}
        action={
          <Button size="sm" onClick={() => setScreen('dashboard')}>
            {t.nav.dashboard}
          </Button>
        }
      />
    );
  }

  const stats = computeTaskStatistics(activeTask, nowMs);
  const canPause = activeTask.status === TaskStatus.RUNNING;
  const canResume =
    activeTask.status === TaskStatus.PAUSED ||
    activeTask.status === TaskStatus.REVIEW_REQUIRED;
  const canCancel = !isTaskTerminal(activeTask.status);
  const terminal = isTaskTerminal(activeTask.status);

  const taskBadgeVariant = (() => {
    switch (activeTask.status) {
      case TaskStatus.COMPLETED:
        return 'success' as const;
      case TaskStatus.FAILED:
      case TaskStatus.CANCELLED:
        return 'destructive' as const;
      case TaskStatus.PAUSED:
      case TaskStatus.REVIEW_REQUIRED:
      case TaskStatus.COMPLETED_WITH_ERRORS:
        return 'warning' as const;
      default:
        return 'default' as const;
    }
  })();

  const handleExportCsv = () => {
    const csv = exportPostsToCsv({
      taskId: activeTask.id,
      fanpages: activeTask.fanpages,
      posts: activeTask.posts,
    });
    downloadCsvFile(activeTask.id, csv);
  };

  return (
    <div className="space-y-3">
      {/* Header Summary Card */}
      <Card>
        <CardContent className="space-y-2.5 p-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs font-bold uppercase tracking-wide">{t.progress.title}</h2>
            <Badge variant={taskBadgeVariant}>{t.statuses.task[activeTask.status]}</Badge>
          </div>

          <div className="flex items-center justify-between text-xs">
            <span className="text-muted-foreground">
              {t.progress.fanpageRatio}:{' '}
              <strong className="text-foreground">
                {stats.completedFanpages}/{stats.totalFanpages}
              </strong>
            </span>
            <span className="text-[11px] text-muted-foreground">
              {t.progress.elapsed}: <strong>{formatDurationMs(stats.durationMs)}</strong>
            </span>
          </div>

          <div className="text-[11px] text-muted-foreground">
            {t.progress.startedAt}:{' '}
            {formatDateInTimezone(activeTask.startedAt ?? activeTask.createdAt, settings.timezone, settings.locale)}
          </div>

          {/* Note: Never show fake post percentage when total posts on FB is unknown */}
          <p className="rounded bg-muted/60 px-2 py-1 text-[10px] text-muted-foreground">
            {t.progress.observedNote}
          </p>

          {activeTask.lastError ? (
            <div
              role="alert"
              className="rounded-md border border-warning/40 bg-warning/10 p-2 text-[11px]"
            >
              <div className="flex items-center gap-1.5 font-semibold text-warning">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>{activeTask.lastError.code}</span>
              </div>
              <p className="mt-0.5 text-foreground">{activeTask.lastError.message}</p>
              <p className="mt-0.5 text-muted-foreground">{activeTask.lastError.guidance}</p>
            </div>
          ) : null}

          {/* Controls */}
          <div className="flex flex-wrap gap-1.5 pt-1">
            {canPause ? (
              <Button size="sm" variant="outline" onClick={() => void pauseTask()}>
                <Pause className="h-3.5 w-3.5" />
                {t.progress.pause}
              </Button>
            ) : null}
            {canResume ? (
              <Button size="sm" variant="default" onClick={() => void resumeTask()}>
                <Play className="h-3.5 w-3.5" />
                {t.progress.resume}
              </Button>
            ) : null}
            {canCancel ? (
              <Button size="sm" variant="destructive" onClick={() => void cancelTask()}>
                <Square className="h-3.5 w-3.5" />
                {t.progress.cancel}
              </Button>
            ) : null}
            <Button size="sm" variant="secondary" onClick={() => setScreen('posts')}>
              <ListChecks className="h-3.5 w-3.5" />
              {t.progress.viewPosts}
            </Button>
            {activeTask.posts.length > 0 ? (
              <Button size="sm" variant="outline" onClick={handleExportCsv}>
                <Download className="h-3.5 w-3.5" />
                {t.progress.exportCsv}
              </Button>
            ) : null}
            {terminal ? (
              <Button size="sm" variant="ghost" onClick={() => void clearCompletedTask()}>
                <X className="h-3.5 w-3.5" />
                {t.progress.clearTask}
              </Button>
            ) : null}
          </div>
        </CardContent>
      </Card>

      {/* Real-time Statistics Grid */}
      <div className="grid grid-cols-2 gap-2">
        {[
          { label: t.progress.totalDiscovered, value: stats.totalDiscoveredPosts },
          { label: t.progress.matchedInRange, value: stats.matchedPosts },
          { label: t.progress.alreadyLiked, value: stats.alreadyLikedPosts },
          { label: t.progress.alreadyReacted, value: stats.alreadyReactedPosts },
          { label: t.progress.pendingReview, value: stats.pendingReviewPosts, highlight: true },
          { label: t.progress.confirmedLikes, value: stats.confirmedLikePosts, success: true },
        ].map((item) => (
          <Card key={item.label}>
            <CardContent className="p-2.5">
              <div className="text-[10px] text-muted-foreground">{item.label}</div>
              <div
                className={
                  item.success
                    ? 'mt-0.5 text-lg font-bold text-success'
                    : item.highlight
                      ? 'mt-0.5 text-lg font-bold text-primary'
                      : 'mt-0.5 text-lg font-bold'
                }
              >
                {item.value}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Per-Fanpage Queue List */}
      <Card>
        <CardContent className="space-y-2 p-3">
          <div className="text-xs font-semibold">
            Fanpage ({activeTask.fanpages.length})
          </div>
          <ul className="space-y-2">
            {activeTask.fanpages.map((fp) => {
              const badgeVariant =
                fp.status === FanpageStatus.COMPLETED
                  ? 'success'
                  : fp.status === FanpageStatus.FAILED
                    ? 'destructive'
                    : fp.status === FanpageStatus.SCANNING || fp.status === FanpageStatus.VALIDATING
                      ? 'default'
                      : fp.status === FanpageStatus.PAUSED || fp.status === FanpageStatus.REVIEW_REQUIRED
                        ? 'warning'
                        : 'secondary';

              const canRetry =
                (fp.status === FanpageStatus.FAILED || fp.status === FanpageStatus.REVIEW_REQUIRED) &&
                fp.retryCount < fp.maxRetries;

              return (
                <li
                  key={fp.id}
                  className="rounded-md border bg-background p-2 text-xs space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium">{fp.name}</span>
                    <Badge variant={badgeVariant} className="shrink-0 text-[10px]">
                      {t.statuses.fanpage[fp.status]}
                    </Badge>
                  </div>
                  <div className="truncate font-mono text-[10px] text-muted-foreground">
                    {fp.canonicalUrl}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-1 text-[10px] text-muted-foreground">
                    <span>
                      Phát hiện: {fp.totalDiscoveredPosts} · Chờ xác nhận: {fp.pendingReviewPosts} · Đã Like: {fp.confirmedLikePosts}
                    </span>
                    {fp.status === FanpageStatus.COMPLETED ? (
                      <span>
                        {fp.scanCoverage === ScanCoverage.VERIFIED_COMPLETE
                          ? 'Đầy đủ'
                          : 'Đã quan sát'}
                      </span>
                    ) : null}
                  </div>
                  {fp.errorMessage ? (
                    <div className="flex items-center justify-between gap-2 rounded bg-destructive/10 px-2 py-1 text-[10px] text-destructive">
                      <span className="break-words">{fp.errorMessage}</span>
                      {canRetry ? (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-6 px-2 text-[10px] shrink-0"
                          onClick={() => void retryFanpage(fp.id)}
                        >
                          <RotateCcw className="h-3 w-3" />
                          {t.progress.retry}
                        </Button>
                      ) : null}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}
