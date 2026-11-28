import { AlertCircle, CheckCircle2, Info, TriangleAlert, X } from 'lucide-react';
import type { ToastNotice } from '../../stores/app-store';
import { cn } from '../../utils';

interface NoticeBannerProps {
  notice: ToastNotice;
  onDismiss: () => void;
}

const STYLES: Record<ToastNotice['kind'], string> = {
  info: 'border-primary/30 bg-primary/10 text-foreground',
  success: 'border-success/30 bg-success/10 text-foreground',
  warning: 'border-warning/40 bg-warning/10 text-foreground',
  error: 'border-destructive/40 bg-destructive/10 text-destructive',
};

export function NoticeBanner({ notice, onDismiss }: NoticeBannerProps) {
  const Icon =
    notice.kind === 'success'
      ? CheckCircle2
      : notice.kind === 'warning'
        ? TriangleAlert
        : notice.kind === 'error'
          ? AlertCircle
          : Info;

  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        'flex items-start justify-between gap-2 rounded-md border px-2.5 py-2 text-xs',
        STYLES[notice.kind],
      )}
    >
      <div className="flex items-start gap-2 min-w-0">
        <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <span className="break-words leading-snug">{notice.message}</span>
      </div>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Đóng thông báo"
        className="shrink-0 opacity-70 hover:opacity-100 focus:outline-none focus:ring-2 focus:ring-ring rounded"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
