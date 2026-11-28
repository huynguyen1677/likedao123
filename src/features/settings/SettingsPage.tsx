import * as React from 'react';
import { Download, Plus, RotateCcw, ShieldCheck, Trash2, Upload } from 'lucide-react';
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
import { COMMON_TIMEZONES } from '../../constants';
import type { AppLocale, LogLevel, ThemeMode } from '../../domain/entities';
import { analyzeLinkBatch, deriveFanpageDisplayName } from '../../domain/rules/link-rules';
import { getMessages } from '../../locales';
import { StorageService } from '../../services/storage/storage-service';
import { useAppStore } from '../../stores/app-store';
import { createId } from '../../utils';
import { downloadJsonFile } from '../export/download-csv';

const storageService = new StorageService();

export function SettingsPage() {
  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const resetSettings = useAppStore((s) => s.resetSettings);
  const clearAllExtensionData = useAppStore((s) => s.clearAllExtensionData);
  const showNotice = useAppStore((s) => s.showNotice);

  const [newFanpageUrl, setNewFanpageUrl] = React.useState('');
  const [confirmClearAllOpen, setConfirmClearAllOpen] = React.useState(false);
  const importRef = React.useRef<HTMLInputElement>(null);

  const t = getMessages(settings.locale);

  const handleAddSavedFanpage = async () => {
    const analysis = analyzeLinkBatch(newFanpageUrl);
    const valid = analysis.validEntries[0];
    if (!valid || !valid.normalizedUrl) {
      showNotice('error', 'Đường dẫn Facebook Fanpage không hợp lệ.');
      return;
    }
    const exists = settings.savedFanpages.some(
      (f) => f.url.toLowerCase() === valid.normalizedUrl!.toLowerCase(),
    );
    if (exists) {
      showNotice('warning', 'Fanpage này đã có trong danh sách đã lưu.');
      return;
    }

    await updateSettings({
      savedFanpages: [
        ...settings.savedFanpages,
        {
          id: createId('saved_fp'),
          name: deriveFanpageDisplayName(valid),
          url: valid.normalizedUrl,
          addedAt: new Date().toISOString(),
        },
      ],
    });
    setNewFanpageUrl('');
    showNotice('success', 'Đã lưu Fanpage vào danh sách.');
  };

  const handleRemoveSavedFanpage = async (id: string) => {
    await updateSettings({
      savedFanpages: settings.savedFanpages.filter((f) => f.id !== id),
    });
  };

  const handleExportConfig = async () => {
    const json = await storageService.exportSettingsJson();
    downloadJsonFile('facebook-fanpage-assistant-config.json', json);
    showNotice('success', 'Đã xuất tệp cấu hình JSON.');
  };

  const handleImportConfig = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const imported = await storageService.importSettingsJson(text);
      await updateSettings(imported);
      showNotice('success', 'Đã nhập cấu hình thành công.');
    } catch {
      showNotice('error', 'Tệp cấu hình JSON không hợp lệ.');
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div className="space-y-3">
      {/* General Preferences */}
      <Card>
        <CardContent className="space-y-3 p-3">
          <h2 className="text-xs font-bold uppercase tracking-wide">{t.settings.title}</h2>

          <div className="space-y-1">
            <label htmlFor="setting-locale" className="text-xs font-medium">
              {t.settings.language}
            </label>
            <select
              id="setting-locale"
              value={settings.locale}
              onChange={(e) => void updateSettings({ locale: e.target.value as AppLocale })}
              className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs focus:outline-none focus:ring-2 focus:ring-ring"
            >
              <option value="vi">Tiếng Việt</option>
              <option value="en">English</option>
            </select>
          </div>

          <div className="space-y-1">
            <label htmlFor="setting-theme" className="text-xs font-medium">
              {t.settings.theme}
            </label>
            <select
              id="setting-theme"
              value={settings.theme}
              onChange={(e) => void updateSettings({ theme: e.target.value as ThemeMode })}
              className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs focus:outline-none focus:ring-2 focus:ring-ring"
            >
              <option value="light">{t.settings.themeLight}</option>
              <option value="dark">{t.settings.themeDark}</option>
              <option value="system">{t.settings.themeSystem}</option>
            </select>
          </div>

          <div className="space-y-1">
            <label htmlFor="setting-timezone" className="text-xs font-medium">
              {t.settings.timezone}
            </label>
            <select
              id="setting-timezone"
              value={settings.timezone}
              onChange={(e) => void updateSettings({ timezone: e.target.value })}
              className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs focus:outline-none focus:ring-2 focus:ring-ring"
            >
              {COMMON_TIMEZONES.map((tz) => (
                <option key={tz.value} value={tz.value}>
                  {tz.label}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <label htmlFor="setting-retention" className="text-xs font-medium">
                {t.settings.retentionDays}
              </label>
              <Input
                id="setting-retention"
                type="number"
                min={1}
                max={365}
                value={settings.historyRetentionDays}
                onChange={(e) => {
                  const val = Math.max(1, Math.min(365, Number(e.target.value) || 30));
                  void updateSettings({ historyRetentionDays: val });
                }}
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="setting-log-level" className="text-xs font-medium">
                {t.settings.logLevel}
              </label>
              <select
                id="setting-log-level"
                value={settings.logLevel}
                onChange={(e) => void updateSettings({ logLevel: e.target.value as LogLevel })}
                className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs focus:outline-none focus:ring-2 focus:ring-ring"
              >
                <option value="error">Error</option>
                <option value="warn">Warn</option>
                <option value="info">Info</option>
                <option value="debug">Debug</option>
              </select>
            </div>
          </div>

          <div className="space-y-1">
            <label htmlFor="setting-action-delay" className="text-xs font-medium">
              {t.settings.actionDelay}
            </label>
            <select
              id="setting-action-delay"
              value={settings.actionDelayMs}
              onChange={(e) => void updateSettings({ actionDelayMs: Number(e.target.value) })}
              className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs focus:outline-none focus:ring-2 focus:ring-ring"
            >
              <option value={1000}>1 giây (1000ms)</option>
              <option value={2000}>2 giây (mặc định)</option>
              <option value={3000}>3 giây (3000ms)</option>
              <option value={5000}>5 giây (5000ms)</option>
              <option value={8000}>8 giây (8000ms)</option>
            </select>
          </div>
        </CardContent>
      </Card>

      {/* Saved Fanpages */}
      <Card>
        <CardContent className="space-y-2 p-3">
          <div className="text-xs font-semibold">{t.settings.savedFanpagesTitle}</div>
          <div className="flex gap-1.5">
            <Input
              aria-label={t.settings.savedFanpagesTitle}
              placeholder={t.settings.addFanpagePlaceholder}
              value={newFanpageUrl}
              onChange={(e) => setNewFanpageUrl(e.target.value)}
            />
            <Button size="sm" onClick={() => void handleAddSavedFanpage()}>
              <Plus className="h-3.5 w-3.5" />
            </Button>
          </div>
          {settings.savedFanpages.length > 0 ? (
            <ul className="space-y-1.5 pt-1">
              {settings.savedFanpages.map((fp) => (
                <li
                  key={fp.id}
                  className="flex items-center justify-between gap-2 rounded border bg-background px-2 py-1.5 text-xs"
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium">{fp.name}</div>
                    <div className="truncate font-mono text-[10px] text-muted-foreground">
                      {fp.url}
                    </div>
                  </div>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-6 w-6 text-destructive shrink-0"
                    onClick={() => void handleRemoveSavedFanpage(fp.id)}
                    aria-label={`Xóa ${fp.name}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
        </CardContent>
      </Card>

      {/* Immutable Safety Policy Reminder */}
      <div className="flex items-start gap-2 rounded-lg border border-primary/20 bg-primary/5 p-2.5 text-[11px] text-muted-foreground">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
        <span>{t.settings.safetyNote}</span>
      </div>

      {/* Config Import/Export & Data Management */}
      <Card>
        <CardContent className="space-y-2 p-3">
          <div className="grid grid-cols-2 gap-2">
            <Button size="sm" variant="outline" onClick={() => void handleExportConfig()}>
              <Download className="h-3.5 w-3.5" />
              {t.settings.exportConfig}
            </Button>
            <input
              ref={importRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => void handleImportConfig(e)}
            />
            <Button size="sm" variant="outline" onClick={() => importRef.current?.click()}>
              <Upload className="h-3.5 w-3.5" />
              {t.settings.importConfig}
            </Button>
          </div>

          <Button size="sm" variant="secondary" className="w-full" onClick={() => void resetSettings()}>
            <RotateCcw className="h-3.5 w-3.5" />
            {t.settings.resetDefaults}
          </Button>

          <Button
            size="sm"
            variant="destructive"
            className="w-full"
            onClick={() => setConfirmClearAllOpen(true)}
          >
            <Trash2 className="h-3.5 w-3.5" />
            {t.settings.clearAllData}
          </Button>
        </CardContent>
      </Card>

      {/* Confirm Clear All Data Dialog */}
      <Dialog open={confirmClearAllOpen} onOpenChange={setConfirmClearAllOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t.settings.clearAllConfirmTitle}</DialogTitle>
            <DialogDescription>{t.settings.clearAllConfirmDesc}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button size="sm" variant="outline" onClick={() => setConfirmClearAllOpen(false)}>
              {t.posts.cancelAction}
            </Button>
            <Button
              size="sm"
              variant="destructive"
              onClick={() => {
                void clearAllExtensionData();
                setConfirmClearAllOpen(false);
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
