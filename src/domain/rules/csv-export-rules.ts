import type { FacebookPost, FanpageJob } from '../entities';

export const CSV_UTF8_BOM = '\uFEFF';

export const CSV_HEADERS = [
  'Task ID',
  'Fanpage Name',
  'Fanpage URL',
  'Post ID',
  'Post URL',
  'Post Published At',
  'Post Type',
  'Is Pinned',
  'Previous Reaction',
  'Current Reaction',
  'Status',
  'Processed At',
  'Error Code',
  'Error Message',
] as const;

const FORMULA_TRIGGER_RE = /^[\s]*[=+\-@\t\r]/;

/**
 * Neutralizes CSV Formula Injection (DDE / Excel formula execution)
 * by prefixing cells beginning with =, +, -, @, tab or CR with a single quote.
 */
export function sanitizeCsvFormula(value: string): string {
  if (!value) return '';
  if (FORMULA_TRIGGER_RE.test(value)) {
    return `'${value}`;
  }
  return value;
}

export function escapeCsvCell(rawValue: string | boolean | null | undefined): string {
  if (rawValue === null || rawValue === undefined) return '';
  const str = typeof rawValue === 'boolean' ? (rawValue ? 'TRUE' : 'FALSE') : String(rawValue);
  const safe = sanitizeCsvFormula(str);
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function exportPostsToCsv(params: {
  taskId: string;
  fanpages: Array<Pick<FanpageJob, 'id' | 'name' | 'canonicalUrl'>>;
  posts: FacebookPost[];
}): string {
  const fanpageMap = new Map(params.fanpages.map((f) => [f.id, f]));
  const lines: string[] = [CSV_HEADERS.map((h) => escapeCsvCell(h)).join(',')];

  for (const post of params.posts) {
    const fp = fanpageMap.get(post.fanpageId);
    const row = [
      params.taskId,
      fp?.name ?? post.fanpageName ?? '',
      fp?.canonicalUrl ?? '',
      post.facebookPostId ?? post.id,
      post.canonicalUrl ?? post.originalUrl ?? '',
      post.publishedAt ?? '',
      post.postType,
      post.isPinned === null ? 'UNKNOWN' : post.isPinned ? 'TRUE' : 'FALSE',
      post.previousReaction,
      post.reaction,
      post.status,
      post.reactedAt ?? post.updatedAt,
      post.errorCode ?? '',
      post.errorMessage ?? '',
    ];
    lines.push(row.map((cell) => escapeCsvCell(cell)).join(','));
  }

  return `${CSV_UTF8_BOM}${lines.join('\r\n')}`;
}
