import * as React from 'react';
import { SidePanelLayout } from '../../src/app/layouts/SidePanelLayout';
import { ThemeProvider } from '../../src/app/providers/ThemeProvider';
import { DashboardPage } from '../../src/features/dashboard/DashboardPage';
import { HistoryPage } from '../../src/features/history/HistoryPage';
import { PostsPage } from '../../src/features/post-review/PostsPage';
import { SettingsPage } from '../../src/features/settings/SettingsPage';
import { ProgressPage } from '../../src/features/task-manager/ProgressPage';
import { useAppStore } from '../../src/stores/app-store';

export default function App() {
  const screen = useAppStore((s) => s.screen);
  const settings = useAppStore((s) => s.settings);
  const hydrate = useAppStore((s) => s.hydrate);
  const checkConnection = useAppStore((s) => s.checkConnection);

  React.useEffect(() => {
    void hydrate().then(() => checkConnection());
  }, [hydrate, checkConnection]);

  return (
    <ThemeProvider theme={settings.theme}>
      <SidePanelLayout>
        {screen === 'dashboard' ? <DashboardPage /> : null}
        {screen === 'progress' ? <ProgressPage /> : null}
        {screen === 'posts' ? <PostsPage /> : null}
        {screen === 'history' ? <HistoryPage /> : null}
        {screen === 'settings' ? <SettingsPage /> : null}
      </SidePanelLayout>
    </ThemeProvider>
  );
}
