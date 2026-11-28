import * as React from 'react';
import type { ThemeMode } from '../../domain/entities';

interface ThemeProviderProps {
  theme: ThemeMode;
  children: React.ReactNode;
}

export function ThemeProvider({ theme, children }: ThemeProviderProps) {
  React.useEffect(() => {
    const root = document.documentElement;
    const apply = (isDark: boolean) => {
      root.classList.toggle('dark', isDark);
    };

    if (theme === 'dark') {
      apply(true);
      return;
    }
    if (theme === 'light') {
      apply(false);
      return;
    }

    const media = window.matchMedia?.('(prefers-color-scheme: dark)');
    apply(Boolean(media?.matches));
    const onChange = (e: MediaQueryListEvent) => apply(e.matches);
    media?.addEventListener?.('change', onChange);
    return () => media?.removeEventListener?.('change', onChange);
  }, [theme]);

  return <>{children}</>;
}
