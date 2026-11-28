import { ALLOWED_FACEBOOK_HOSTNAMES } from '../../constants';
import type { LinkBatchAnalysis, ParsedLinkEntry } from '../entities';
import { ErrorCode, LinkClassification } from '../enums';

const PRESERVED_QUERY_PARAMS = new Set([
  'id',
  'story_fbid',
  'fbid',
  'v',
  'set',
  'multi_permalinks',
  'permalink',
]);

const RESERVED_NON_FANPAGE_ROOTS = new Set([
  'groups',
  'group',
  'events',
  'marketplace',
  'messages',
  'notifications',
  'settings',
  'bookmarks',
  'friends',
  'gaming',
  'login',
  'login.php',
  'recover',
  'checkpoint',
  'help',
  'policies',
  'privacy',
  'stories',
  'saved',
  'memories',
  'ads',
  'business',
  'search',
  'hashtag',
  'home.php',
  'index.php',
]);

export function isAllowedFacebookHostname(hostname: string): boolean {
  return ALLOWED_FACEBOOK_HOSTNAMES.has(hostname.toLowerCase());
}

export function normalizeFacebookUrl(rawUrl: string): {
  ok: true;
  normalizedUrl: string;
  canonicalKey: string;
  url: URL;
} | {
  ok: false;
  errorCode: ErrorCode;
  errorMessage: string;
} {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return {
      ok: false,
      errorCode: ErrorCode.INVALID_URL,
      errorMessage: 'Đường dẫn rỗng.',
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      errorCode: ErrorCode.INVALID_URL,
      errorMessage: 'Định dạng URL không hợp lệ (cần bắt đầu bằng https://).',
    };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return {
      ok: false,
      errorCode: ErrorCode.INVALID_URL,
      errorMessage: 'Chỉ chấp nhận đường dẫn HTTP/HTTPS hợp lệ.',
    };
  }

  if (!isAllowedFacebookHostname(parsed.hostname)) {
    return {
      ok: false,
      errorCode: ErrorCode.INVALID_URL,
      errorMessage: `Hostname "${parsed.hostname}" không phải domain Facebook hợp lệ.`,
    };
  }

  // Always upgrade to https://www.facebook.com for canonical form
  const normalized = new URL(parsed.toString());
  normalized.protocol = 'https:';
  normalized.hostname = 'www.facebook.com';
  normalized.hash = '';

  // Remove trailing slash except root
  if (normalized.pathname.length > 1) {
    normalized.pathname = normalized.pathname.replace(/\/+$/, '');
  }

  // Filter query params: strip tracking params (fbclid, utm_*, __cft__*, __tn__, ref, etc.), keep identity params
  const keptEntries: Array<[string, string]> = [];
  normalized.searchParams.forEach((value, key) => {
    const lowerKey = key.toLowerCase();
    if (PRESERVED_QUERY_PARAMS.has(lowerKey) && value.trim().length > 0) {
      keptEntries.push([lowerKey, value.trim()]);
    }
  });
  keptEntries.sort(([a], [b]) => a.localeCompare(b));

  const cleanSearch = new URLSearchParams();
  for (const [k, v] of keptEntries) {
    cleanSearch.set(k, v);
  }
  const searchStr = cleanSearch.toString();
  normalized.search = searchStr ? `?${searchStr}` : '';

  const normalizedUrl = normalized.toString();
  const canonicalKey = normalizedUrl.toLowerCase();

  return {
    ok: true,
    normalizedUrl,
    canonicalKey,
    url: normalized,
  };
}

export function classifyFacebookUrl(url: URL): {
  classification: LinkClassification;
  isValid: boolean;
  needsVerification: boolean;
  extractedPageSlug?: string;
  extractedPageId?: string;
  extractedPostId?: string;
  errorCode?: ErrorCode;
  errorMessage?: string;
} {
  const path = url.pathname.replace(/\/+$/, '');
  const segments = path.split('/').filter(Boolean);
  const lowerSegments = segments.map((s) => s.toLowerCase());

  if (segments.length === 0) {
    return {
      classification: LinkClassification.INVALID,
      isValid: false,
      needsVerification: false,
      errorCode: ErrorCode.INVALID_URL,
      errorMessage: 'Đường dẫn trang chủ Facebook không xác định được Fanpage cụ thể.',
    };
  }

  const first = lowerSegments[0]!;

  // Explicitly unsupported Facebook surfaces (Groups, Marketplace, Events, etc.)
  if (RESERVED_NON_FANPAGE_ROOTS.has(first)) {
    return {
      classification: LinkClassification.UNSUPPORTED,
      isValid: false,
      needsVerification: false,
      errorCode: ErrorCode.UNSUPPORTED_PAGE_TYPE,
      errorMessage: `Không hỗ trợ loại đường dẫn "/${first}" (chỉ hỗ trợ Facebook Fanpage và bài viết thuộc Fanpage).`,
    };
  }

  // Share links require redirect verification on Facebook
  if (first === 'share' && segments.length >= 2) {
    return {
      classification: LinkClassification.SHARE_URL,
      isValid: true,
      needsVerification: true,
    };
  }

  // permalink.php?story_fbid=...&id=...
  if (first === 'permalink.php') {
    const storyFbid = url.searchParams.get('story_fbid') ?? undefined;
    const pageId = url.searchParams.get('id') ?? undefined;
    if (storyFbid && pageId) {
      return {
        classification: LinkClassification.POST_URL,
        isValid: true,
        needsVerification: false,
        extractedPageId: pageId,
        extractedPostId: storyFbid,
      };
    }
    return {
      classification: LinkClassification.UNKNOWN_NEEDS_REVIEW,
      isValid: false,
      needsVerification: true,
      errorCode: ErrorCode.INVALID_URL,
      errorMessage: 'Đường dẫn permalink.php thiếu tham số story_fbid hoặc id.',
    };
  }

  // photo / photo.php
  if (first === 'photo' || first === 'photo.php') {
    const fbid = url.searchParams.get('fbid') ?? undefined;
    if (fbid) {
      return {
        classification: LinkClassification.PHOTO_POST_URL,
        isValid: true,
        needsVerification: true,
        extractedPostId: fbid,
      };
    }
    return {
      classification: LinkClassification.UNKNOWN_NEEDS_REVIEW,
      isValid: false,
      needsVerification: true,
      errorCode: ErrorCode.INVALID_URL,
      errorMessage: 'Đường dẫn ảnh thiếu tham số fbid.',
    };
  }

  // watch/?v=... or reel/<id>
  if (first === 'watch') {
    const videoId = url.searchParams.get('v') ?? undefined;
    if (videoId) {
      return {
        classification: LinkClassification.VIDEO_POST_URL,
        isValid: true,
        needsVerification: true,
        extractedPostId: videoId,
      };
    }
    return {
      classification: LinkClassification.UNSUPPORTED,
      isValid: false,
      needsVerification: false,
      errorCode: ErrorCode.UNSUPPORTED_PAGE_TYPE,
      errorMessage: 'Đường dẫn Facebook Watch không chỉ định video cụ thể.',
    };
  }

  if (first === 'reel' && segments[1]) {
    return {
      classification: LinkClassification.REEL_URL,
      isValid: true,
      needsVerification: true,
      extractedPostId: segments[1],
    };
  }

  // profile.php?id=... (Could be Fanpage ID or Personal Profile — mark needs verification!)
  if (first === 'profile.php') {
    const id = url.searchParams.get('id');
    if (id && /^\d+$/.test(id)) {
      return {
        classification: LinkClassification.FANPAGE_ID_URL,
        isValid: true,
        needsVerification: true,
        extractedPageId: id,
      };
    }
    return {
      classification: LinkClassification.UNKNOWN_NEEDS_REVIEW,
      isValid: false,
      needsVerification: true,
      errorCode: ErrorCode.INVALID_URL,
      errorMessage: 'Đường dẫn profile.php thiếu ID hợp lệ.',
    };
  }

  // /pages/<name>/<id> or /p/<slug>-<id> or /pg/<slug>
  if (first === 'pages' && segments.length >= 3) {
    const possibleId = segments[segments.length - 1];
    if (possibleId && /^\d+$/.test(possibleId)) {
      return {
        classification: LinkClassification.FANPAGE_ID_URL,
        isValid: true,
        needsVerification: false,
        extractedPageSlug: segments[1],
        extractedPageId: possibleId,
      };
    }
  }

  if ((first === 'p' || first === 'pg') && segments[1]) {
    return {
      classification: LinkClassification.FANPAGE_URL,
      isValid: true,
      needsVerification: false,
      extractedPageSlug: segments[1],
    };
  }

  // /<slug>/posts/<postId>
  if (segments.length >= 3 && lowerSegments[1] === 'posts' && segments[2]) {
    return {
      classification: LinkClassification.POST_URL,
      isValid: true,
      needsVerification: false,
      extractedPageSlug: segments[0],
      extractedPostId: segments[2],
    };
  }

  // /<slug>/photos/.../<photoId>
  if (segments.length >= 3 && lowerSegments[1] === 'photos') {
    const lastSeg = segments[segments.length - 1];
    return {
      classification: LinkClassification.PHOTO_POST_URL,
      isValid: true,
      needsVerification: false,
      extractedPageSlug: segments[0],
      extractedPostId: lastSeg,
    };
  }

  // /<slug>/videos/.../<videoId>
  if (segments.length >= 3 && lowerSegments[1] === 'videos') {
    const lastSeg = segments[segments.length - 1];
    return {
      classification: LinkClassification.VIDEO_POST_URL,
      isValid: true,
      needsVerification: false,
      extractedPageSlug: segments[0],
      extractedPostId: lastSeg,
    };
  }

  // /<slug>/reels/<reelId> or /<slug>/reel/<reelId>
  if (segments.length >= 3 && (lowerSegments[1] === 'reels' || lowerSegments[1] === 'reel')) {
    return {
      classification: LinkClassification.REEL_URL,
      isValid: true,
      needsVerification: false,
      extractedPageSlug: segments[0],
      extractedPostId: segments[2],
    };
  }

  // Single segment: /<fanpageSlug> or /<numericId>
  if (segments.length === 1) {
    const slug = segments[0]!;
    if (/^\d{5,}$/.test(slug)) {
      return {
        classification: LinkClassification.FANPAGE_ID_URL,
        isValid: true,
        needsVerification: false,
        extractedPageId: slug,
      };
    }
    if (/^[a-zA-Z0-9._-]{2,100}$/.test(slug)) {
      return {
        classification: LinkClassification.FANPAGE_URL,
        isValid: true,
        needsVerification: false,
        extractedPageSlug: slug,
      };
    }
  }

  // Two segments like /<slug>/about or /<slug>/posts (tab on fanpage)
  if (
    segments.length === 2 &&
    ['posts', 'about', 'photos', 'videos', 'reels', 'mentions'].includes(lowerSegments[1]!)
  ) {
    return {
      classification: LinkClassification.FANPAGE_URL,
      isValid: true,
      needsVerification: false,
      extractedPageSlug: segments[0],
    };
  }

  // Do not blindly assume any unknown Facebook path is a valid Fanpage
  return {
    classification: LinkClassification.UNKNOWN_NEEDS_REVIEW,
    isValid: false,
    needsVerification: true,
    errorCode: ErrorCode.UNSUPPORTED_PAGE_TYPE,
    errorMessage: 'Không xác định được chắc chắn loại đường dẫn Facebook này — cần kiểm tra thủ công.',
  };
}

export function analyzeLinkBatch(rawInput: string): LinkBatchAnalysis {
  const lines = rawInput.split(/\r?\n/);
  const seenKeys = new Set<string>();
  const entries: ParsedLinkEntry[] = [];

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]?.trim() ?? '';
    if (!raw) continue;

    const lineNumber = i + 1;
    const normalized = normalizeFacebookUrl(raw);

    if (!normalized.ok) {
      entries.push({
        raw,
        lineNumber,
        classification: LinkClassification.INVALID,
        isValid: false,
        isDuplicate: false,
        needsVerification: false,
        errorCode: normalized.errorCode,
        errorMessage: normalized.errorMessage,
      });
      continue;
    }

    const classified = classifyFacebookUrl(normalized.url);
    const isDuplicate = seenKeys.has(normalized.canonicalKey);

    if (!isDuplicate && classified.isValid) {
      seenKeys.add(normalized.canonicalKey);
    }

    entries.push({
      raw,
      lineNumber,
      normalizedUrl: normalized.normalizedUrl,
      canonicalKey: normalized.canonicalKey,
      classification: classified.classification,
      isValid: classified.isValid && !isDuplicate,
      isDuplicate,
      needsVerification: classified.needsVerification,
      extractedPageSlug: classified.extractedPageSlug,
      extractedPageId: classified.extractedPageId,
      extractedPostId: classified.extractedPostId,
      errorCode: isDuplicate ? undefined : classified.errorCode,
      errorMessage: isDuplicate ? 'Đường dẫn bị trùng lặp với dòng trước đó.' : classified.errorMessage,
    });
  }

  return {
    entries,
    validEntries: entries.filter((e) => e.isValid && !e.isDuplicate),
    invalidEntries: entries.filter((e) => !e.isValid && !e.isDuplicate),
    duplicateEntries: entries.filter((e) => e.isDuplicate),
    reviewEntries: entries.filter((e) => e.needsVerification && !e.isDuplicate),
  };
}

/**
 * Extracts Facebook URLs from uploaded TXT or CSV file content.
 */
export function extractLinksFromFileContent(content: string, filename: string): string[] {
  const cleaned = content.replace(/^\uFEFF/, '');
  const lowerName = filename.toLowerCase();
  const lines = cleaned.split(/\r?\n/);
  const results: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    if (lowerName.endsWith('.csv')) {
      // Split CSV columns safely respecting quotes
      const cells = parseCsvLine(trimmed);
      for (const cell of cells) {
        const val = cell.trim();
        if (/^https?:\/\//i.test(val)) {
          results.push(val);
        }
      }
    } else {
      // TXT: take each non-empty non-comment line
      if (!trimmed.startsWith('#')) {
        results.push(trimmed);
      }
    }
  }

  return results;
}

function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cells.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current);
  return cells;
}

export function deriveFanpageDisplayName(entry: ParsedLinkEntry): string {
  if (entry.extractedPageSlug) {
    return decodeURIComponent(entry.extractedPageSlug).replace(/[._-]+/g, ' ').trim();
  }
  if (entry.extractedPageId) {
    return `Fanpage #${entry.extractedPageId}`;
  }
  return entry.normalizedUrl ?? entry.raw;
}
