import * as React from 'react';
import {
  AlertCircle,
  Bookmark,
  Calendar,
  Check,
  ChevronDown,
  ChevronUp,
  Play,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Card, CardContent } from '../../components/ui/card';
import { Input } from '../../components/ui/input';
import { Textarea } from '../../components/ui/textarea';
import { validateDateRangeStrings } from '../../domain/rules/date-rules';
import { analyzeLinkBatch, extractLinksFromFileContent } from '../../domain/rules/link-rules';
import { isTaskActive } from '../../domain/state-machines/task-state-machine';
import { getMessages } from '../../locales';
import { useAppStore } from '../../stores/app-store';

export function DashboardPage() {
  const rawLinks = useAppStore((s) => s.rawLinks);
  const setRawLinks = useAppStore((s) => s.setRawLinks);
  const startDate = useAppStore((s) => s.startDate);
  const setStartDate = useAppStore((s) => s.setStartDate);
  const endDate = useAppStore((s) => s.endDate);
  const setEndDate = useAppStore((s) => s.setEndDate);
  const settings = useAppStore((s) => s.settings);
  const activeTask = useAppStore((s) => s.activeTask);
  const startScanTask = useAppStore((s) => s.startScanTask);
  const setScreen = useAppStore((s) => s.setScreen);
  const showNotice = useAppStore((s) => s.showNotice);

  const [showLinkDetails, setShowLinkDetails] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const fileInputRef = React.useRef<HTMLInputElement>(null);

  const t = getMessages(settings.locale);

  const analysis = React.useMemo(() => analyzeLinkBatch(rawLinks), [rawLinks]);
  const dateCheck = React.useMemo(
    () => validateDateRangeStrings(startDate, endDate),
    [startDate, endDate],
  );

  const hasRunningTask = Boolean(activeTask && isTaskActive(activeTask.status));
  const canStart =
    analysis.validEntries.length > 0 && dateCheck.valid && !hasRunningTask && !submitting;

  const handleFileImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const content = await file.text();
      const extracted = extractLinksFromFileContent(content, file.name);
      if (extracted.length === 0) {
        showNotice('warning', 'Không tìm thấy đường dẫn nào trong tệp đã chọn.');
      } else {
        const merged = [rawLinks.trim(), ...extracted].filter(Boolean).join('\n');
        setRawLinks(merged);
        showNotice('success', `Đã nhập ${extracted.length} đường dẫn từ ${file.name}.`);
      }
    } catch {
      showNotice('error', 'Không thể đọc tệp đã chọn.');
    } finally {
      e.target.value = '';
    }
  };

  const handleLoadSavedFanpages = () => {
    if (settings.savedFanpages.length === 0) {
      showNotice('info', 'Chưa có Fanpage đã lưu trong Cài đặt.');
      return;
    }
    const urls = settings.savedFanpages.map((f) => f.url);
    const merged = [rawLinks.trim(), ...urls].filter(Boolean).join('\n');
    setRawLinks(merged);
    showNotice('success', `Đã thêm ${urls.length} Fanpage đã lưu.`);
  };

  const handleStart = async () => {
    if (!canStart) return;
    setSubmitting(true);
    try {
      await startScanTask();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-3">
      {hasRunningTask ? (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-primary/30 bg-primary/10 px-3 py-2 text-xs">
          <span>{t.dashboard.activeTaskNotice}</span>
          <Button size="sm" variant="default" onClick={() => setScreen('progress')}>
            {t.nav.progress}
          </Button>
        </div>
      ) : null}

      {/* Link List Card */}
      <Card>
        <CardContent className="space-y-2.5 p-3">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="fanpage-links-input" className="text-xs font-semibold">
              {t.dashboard.linkListLabel}
            </label>
            <div className="flex items-center gap-1">
              <input
                ref={fileInputRef}
                type="file"
                accept=".txt,.csv,text/plain,text/csv"
                className="hidden"
                aria-label={t.dashboard.importFile}
                onChange={(e) => void handleFileImport(e)}
              />
              <Button
                size="sm"
                variant="outline"
                onClick={() => fileInputRef.current?.click()}
                className="h-7 px-2 text-[11px]"
              >
                <Upload className="h-3 w-3" />
                {t.dashboard.importFile}
              </Button>
              {settings.savedFanpages.length > 0 ? (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={handleLoadSavedFanpages}
                  className="h-7 px-2 text-[11px]"
                  title={t.dashboard.savedFanpages}
                >
                  <Bookmark className="h-3 w-3" />
                </Button>
              ) : null}
              <Button
                size="sm"
                variant="ghost"
                disabled={!rawLinks.trim()}
                onClick={() => setRawLinks('')}
                className="h-7 px-2 text-[11px] text-muted-foreground hover:text-destructive"
                aria-label={t.dashboard.clearList}
                title={t.dashboard.clearList}
              >
                <Trash2 className="h-3 w-3" />
              </Button>
            </div>
          </div>

          <Textarea
            id="fanpage-links-input"
            value={rawLinks}
            onChange={(e) => setRawLinks(e.target.value)}
            placeholder={t.dashboard.linkPlaceholder}
            rows={5}
            className="font-mono text-[11px] leading-relaxed"
          />

          {/* Live Link Stats */}
          <div className="flex flex-wrap items-center gap-1.5" aria-live="polite">
            <Badge variant={analysis.validEntries.length > 0 ? 'success' : 'secondary'}>
              {analysis.validEntries.length} {t.dashboard.validLinks}
            </Badge>
            {analysis.invalidEntries.length > 0 ? (
              <Badge variant="destructive">
                {analysis.invalidEntries.length} {t.dashboard.invalidLinks}
              </Badge>
            ) : null}
            {analysis.duplicateEntries.length > 0 ? (
              <Badge variant="warning">
                {analysis.duplicateEntries.length} {t.dashboard.duplicateLinks}
              </Badge>
            ) : null}
            {analysis.reviewEntries.length > 0 ? (
              <Badge variant="outline">
                {analysis.reviewEntries.length} {t.dashboard.needsReviewLinks}
              </Badge>
            ) : null}

            {analysis.entries.length > 0 ? (
              <button
                type="button"
                onClick={() => setShowLinkDetails((v) => !v)}
                className="ml-auto inline-flex items-center gap-0.5 text-[11px] font-medium text-primary hover:underline"
              >
                {showLinkDetails ? (
                  <>
                    {t.dashboard.hideDetails} <ChevronUp className="h-3 w-3" />
                  </>
                ) : (
                  <>
                    {t.dashboard.viewDetails} <ChevronDown className="h-3 w-3" />
                  </>
                )}
              </button>
            ) : null}
          </div>

          {/* Expandable Link Diagnostics */}
          {showLinkDetails && analysis.entries.length > 0 ? (
            <ul className="max-h-40 space-y-1.5 overflow-y-auto rounded-md border bg-muted/40 p-2 text-[11px]">
              {analysis.entries.map((entry) => (
                <li
                  key={`${entry.lineNumber}-${entry.raw}`}
                  className="flex flex-col gap-0.5 border-b pb-1.5 last:border-b-0 last:pb-0"
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="truncate font-mono text-[10px]">
                      L{entry.lineNumber}: {entry.normalizedUrl ?? entry.raw}
                    </span>
                    <Badge
                      variant={
                        entry.isDuplicate
                          ? 'warning'
                          : entry.isValid
                            ? 'success'
                            : 'destructive'
                      }
                      className="shrink-0 text-[9px] px-1.5 py-0"
                    >
                      {entry.isDuplicate ? 'DUPLICATE' : entry.classification}
                    </Badge>
                  </div>
                  {entry.errorMessage ? (
                    <span className="text-[10px] text-destructive">{entry.errorMessage}</span>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
        </CardContent>
      </Card>

      {/* Date Range Picker Card */}
      <Card>
        <CardContent className="space-y-2.5 p-3">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
              <Calendar className="h-3.5 w-3.5 text-primary" />
              Khoảng thời gian
            </span>
            <span className="text-[10px] text-muted-foreground">
              {t.dashboard.timezoneLabel}: {settings.timezone}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <label htmlFor="start-date-input" className="text-[11px] text-muted-foreground">
                {t.dashboard.startDate}
              </label>
              <Input
                id="start-date-input"
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="end-date-input" className="text-[11px] text-muted-foreground">
                {t.dashboard.endDate}
              </label>
              <Input
                id="end-date-input"
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
              />
            </div>
          </div>

          {!dateCheck.valid ? (
            <div
              role="alert"
              className="flex items-center gap-1.5 rounded-md border border-destructive/40 bg-destructive/10 px-2 py-1.5 text-[11px] text-destructive"
            >
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              <span>{dateCheck.error}</span>
            </div>
          ) : null}
        </CardContent>
      </Card>

      {/* Immutable Safety Rules Summary */}
      <Card className="border-primary/20 bg-primary/5">
        <CardContent className="space-y-1.5 p-3">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-primary">
            <ShieldCheck className="h-3.5 w-3.5" />
            <span>{t.dashboard.rulesTitle}</span>
          </div>
          <ul className="space-y-1 text-xs text-foreground/90">
            {[
              t.dashboard.ruleSkipReacted,
              t.dashboard.ruleDateRange,
              t.dashboard.ruleDeduplicate,
              t.dashboard.rulePreserveEmotion,
            ].map((rule) => (
              <li key={rule} className="flex items-center gap-1.5">
                <Check className="h-3.5 w-3.5 shrink-0 text-success" />
                <span>{rule}</span>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>

      {/* Primary Action */}
      <Button
        size="lg"
        className="w-full"
        disabled={!canStart}
        onClick={() => void handleStart()}
      >
        <Play className="h-4 w-4" />
        {t.dashboard.startScan}
      </Button>
    </div>
  );
}
