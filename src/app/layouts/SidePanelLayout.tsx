import type * as React from 'react';
import {
  Activity,
  History,
  Home,
  ListChecks,
  RefreshCw,
  Settings,
  ThumbsUp,
} from 'lucide-react';
import { APP_VERSION } from '../../constants';
import { getMessages } from '../../locales';
import { useAppStore, type AppScreen } from '../../stores/app-store';
import { cn } from '../../utils';
import { Badge } from '../../components/ui/badge';
import { NoticeBanner } from '../../components/feedback/NoticeBanner';

interface SidePanelLayoutProps {
  children: React.ReactNode;
}

export function SidePanelLayout({ children }: SidePanelLayoutProps) {
  const screen = useAppStore((s) => s.screen);
  const setScreen = useAppStore((s) => s.setScreen);
  const settings = useAppStore((s) => s.settings);
  const connectionState = useAppStore((s) => s.connectionState);
  const checkConnection = useAppStore((s) => s.checkConnection);
  const activeTask = useAppStore((s) => s.activeTask);
  const notice = useAppStore((s) => s.notice);
  const clearNotice = useAppStore((s) => s.clearNotice);

  const t = getMessages(settings.locale);

  const pendingReviewCount = activeTask
    ? activeTask.posts.filter((p) => p.status === 'PENDING_REVIEW').length
    : 0;

  const navItems: Array<{ id: AppScreen; label: string; icon: React.ReactNode; badge?: number }> = [
    { id: 'dashboard', label: t.nav.dashboard, icon: <Home className="h-4 w-4" /> },
    { id: 'progress', label: t.nav.progress, icon: <Activity className="h-4 w-4" /> },
    {
      id: 'posts',
      label: t.nav.posts,
      icon: <ListChecks className="h-4 w-4" />,
      badge: pendingReviewCount > 0 ? pendingReviewCount : undefined,
    },
    { id: 'history', label: t.nav.history, icon: <History className="h-4 w-4" /> },
    { id: 'settings', label: t.nav.settings, icon: <Settings className="h-4 w-4" /> },
  ];

  const connectionBadge = (() => {
    switch (connectionState) {
      case 'connected':
        return { variant: 'success' as const, label: t.app.connected };
      case 'login_required':
        return { variant: 'warning' as const, label: t.app.loginRequired };
      case 'restricted':
        return { variant: 'destructive' as const, label: t.app.restricted };
      default:
        return { variant: 'secondary' as const, label: t.app.disconnected };
    }
  })();

  return (
    <div className="flex h-screen w-full max-w-full flex-col overflow-x-hidden bg-background text-foreground">
      {/* Top Header */}
      <header className="shrink-0 border-b bg-card px-3 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-sm">
              <ThumbsUp className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h1 className="truncate text-xs font-bold tracking-tight uppercase">
                  {t.app.title}
                </h1>
                <span className="shrink-0 rounded bg-muted px-1 py-0.5 text-[10px] font-medium text-muted-foreground">
                  v{APP_VERSION}
                </span>
              </div>
              <div className="mt-0.5 flex items-center gap-1.5">
                <Badge variant={connectionBadge.variant} className="px-1.5 py-0 text-[10px]">
                  {connectionBadge.label}
                </Badge>
                <button
                  type="button"
                  onClick={() => void checkConnection()}
                  aria-label={t.app.refreshConnection}
                  title={t.app.refreshConnection}
                  className="text-muted-foreground hover:text-foreground focus:outline-none focus:ring-2 focus:ring-ring rounded p-0.5"
                >
                  <RefreshCw className="h-3 w-3" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </header>

      {/* Notice Banner */}
      {notice ? (
        <div className="shrink-0 px-3 pt-2">
          <NoticeBanner notice={notice} onDismiss={clearNotice} />
        </div>
      ) : null}

      {/* Main Scrollable Content */}
      <main className="flex-1 overflow-y-auto overflow-x-hidden px-3 py-3">{children}</main>

      {/* Bottom 5-Screen Navigation */}
      <nav
        aria-label="Điều hướng chính"
        className="shrink-0 border-t bg-card px-1 py-1.5"
      >
        <div className="grid grid-cols-5 gap-0.5">
          {navItems.map((item) => {
            const active = screen === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => setScreen(item.id)}
                className={cn(
                  'relative flex flex-col items-center justify-center gap-0.5 rounded-md py-1.5 text-[10px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  active
                    ? 'bg-primary/10 text-primary'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                )}
              >
                {item.icon}
                <span className="truncate max-w-full px-0.5">{item.label}</span>
                {item.badge !== undefined ? (
                  <span className="absolute right-1.5 top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-primary px-1 text-[9px] font-bold text-primary-foreground">
                    {item.badge > 99 ? '99+' : item.badge}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
