import * as React from 'react';
import { Download, History, RotateCw, Search, Trash2 } from 'lucide-react';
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
import { exportPostsToCsv } from '../../domain/rules/csv-export-rules';
import { formatDateInTimezone } from '../../domain/rules/date-rules';
import { computeHistoryAggregateStatistics } from '../../domain/rules/statistics-rules';
import { getMessages } from '../../locales';
import { useAppStore } from '../../stores/app-store';
import { downloadCsvFile } from '../export/download-csv';

export function HistoryPage() {
  const history = useAppStore((s) => s.history);
  const settings = useAppStore((s) => s.settings);
  const rerunFromHistory = useAppStore((s) => s.rerunFromHistory);
  const deleteHistoryItem = useAppStore((s) => s.deleteHistoryItem);
  const clearHistory = useAppStore((s) => s.clearHistory);

  const [query, setQuery] = React.useState('');
  const [confirmClearOpen, setConfirmClearOpen] = React.useState(false);

  const t = getMessages(settings.locale);

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return history;
    return history.filter((rec) => {
      const hay = `${rec.taskId} ${rec.fanpageUrls.join(' ')} ${rec.fanpages.map((f) => f.name).join(' ')}`.toLowerCase();
      return hay.includes(q);
    });
  }, [history, query]);

  const aggregate = React.useMemo(() => computeHistoryAggregateStatistics(history), [history]);

  if (history.length === 0) {
    return (
      <EmptyState
        icon={<History className="h-5 w-5" />}
        title={t.history.emptyTitle}
        description={t.history.emptyDesc}
      />
    );
  }

  return (
    <div className="space-y-3">
      {/* Aggregate Stats */}
      <div className="grid grid-cols-3 gap-1.5">
        <Card>
          <CardContent className="p-2 text-center">
            <div className="text-[10px] text-muted-foreground">Tác vụ</div>
            <div className="text-base font-bold">{aggregate.totalTasks}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-2 text-center">
            <div className="text-[10px] text-muted-foreground">Phát hiện</div>
            <div className="text-base font-bold">{aggregate.totalDiscoveredPosts}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-2 text-center">
            <div className="text-[10px] text-muted-foreground">Đã Like</div>
            <div className="text-base font-bold text-success">{aggregate.totalConfirmedLikes}</div>
          </CardContent>
        </Card>
      </div>

      {/* Search & Clear All */}
      <div className="flex items-center gap-1.5">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            aria-label={t.history.searchPlaceholder}
            placeholder={t.history.searchPlaceholder}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="pl-8"
          />
        </div>
        <Button
          size="sm"
          variant="outline"
          className="text-destructive hover:text-destructive shrink-0"
          onClick={() => setConfirmClearOpen(true)}
        >
          <Trash2 className="h-3.5 w-3.5" />
        </Button>
      </div>

      {/* History List */}
      <ul className="space-y-2">
        {filtered.map((rec) => (
          <li key={rec.id}>
            <Card>
              <CardContent className="space-y-2 p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-mono text-[11px] font-semibold">{rec.taskId}</span>
                  <Badge variant="outline" className="text-[10px] shrink-0">
                    {t.statuses.task[rec.status]}
                  </Badge>
                </div>

                <div className="text-[10px] text-muted-foreground">
                  {formatDateInTimezone(rec.createdAt, settings.timezone, settings.locale)} · Khoảng:{' '}
                  {rec.dateRange.startDate} → {rec.dateRange.endDate}
                </div>

                <div className="text-[11px]">
                  Fanpage: <strong>{rec.statistics.totalFanpages}</strong> · Phát hiện:{' '}
                  <strong>{rec.statistics.totalDiscoveredPosts}</strong> · Đã Like:{' '}
                  <strong className="text-success">{rec.statistics.confirmedLikePosts}</strong>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  <Button size="sm" variant="outline" onClick={() => rerunFromHistory(rec)}>
                    <RotateCw className="h-3 w-3" />
                    {t.history.rerun}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      const csv = exportPostsToCsv({
                        taskId: rec.taskId,
                        fanpages: rec.fanpages,
                        posts: rec.posts,
                      });
                      downloadCsvFile(rec.taskId, csv);
                    }}
                  >
                    <Download className="h-3 w-3" />
                    {t.history.exportCsv}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-destructive hover:text-destructive"
                    onClick={() => void deleteHistoryItem(rec.id)}
                  >
                    <Trash2 className="h-3 w-3" />
                    {t.history.deleteOne}
                  </Button>
                </div>
              </CardContent>
            </Card>
          </li>
        ))}
      </ul>

      {/* Confirm Clear All History Dialog */}
      <Dialog open={confirmClearOpen} onOpenChange={setConfirmClearOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t.history.clearConfirmTitle}</DialogTitle>
            <DialogDescription>{t.history.clearConfirmDesc}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button size="sm" variant="outline" onClick={() => setConfirmClearOpen(false)}>
              {t.posts.cancelAction}
            </Button>
            <Button
              size="sm"
              variant="destructive"
              onClick={() => {
                void clearHistory();
                setConfirmClearOpen(false);
              }}
            >
              {t.history.confirmDelete}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
