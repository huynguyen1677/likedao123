export function triggerTextDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadCsvFile(taskId: string, csvContent: string): void {
  const safeId = taskId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const dateTag = new Date().toISOString().slice(0, 10);
  triggerTextDownload(
    `facebook-fanpage-assistant-${safeId}-${dateTag}.csv`,
    csvContent,
    'text/csv;charset=utf-8;',
  );
}

export function downloadJsonFile(filename: string, jsonContent: string): void {
  triggerTextDownload(filename, jsonContent, 'application/json;charset=utf-8;');
}
