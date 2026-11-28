import { DEFAULT_TIMEZONE } from '../../constants';
import { DateConfidence } from '../../domain/enums';
import { parseFacebookDateText, type ParsedDateResult } from '../../domain/rules/date-rules';
import { FACEBOOK_SELECTORS } from './selectors';

export interface ExtractedDomDate {
  rawDateText?: string;
  isoTimestamp?: string;
  unixTimestamp?: number;
  parsed: ParsedDateResult;
}

function isInsideExcludedSubtree(el: Element, postRoot: Element): boolean {
  let cursor: Element | null = el;
  while (cursor && cursor !== postRoot) {
    if (
      cursor.matches(FACEBOOK_SELECTORS.commentContainers) ||
      cursor.matches(FACEBOOK_SELECTORS.sharedOriginContainers)
    ) {
      return true;
    }
    cursor = cursor.parentElement;
  }
  return false;
}

function resolveAriaLabelledByText(el: Element, doc: Document): string | null {
  const ids = (el.getAttribute('aria-labelledby') ?? '').trim().split(/\s+/).filter(Boolean);
  if (ids.length === 0) return null;
  const parts: string[] = [];
  for (const id of ids) {
    const target = doc.getElementById(id);
    const txt = target?.textContent?.trim();
    if (txt) parts.push(txt);
  }
  return parts.length > 0 ? parts.join(' ') : null;
}

/**
 * Extracts visible text inside an anchor/timestamp element while skipping
 * zero-size/hidden anti-scraper decoy spans commonly used by Facebook Comet.
 */
function extractCleanCandidateText(el: Element): string {
  const parts: string[] = [];
  const walker = el.ownerDocument.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node) {
    const parent = node.parentElement;
    const isHidden =
      parent &&
      (parent.getAttribute('aria-hidden') === 'true' ||
        parent.getAttribute('hidden') !== null ||
        parent.style?.display === 'none' ||
        parent.style?.visibility === 'hidden' ||
        parent.style?.opacity === '0');
    if (!isHidden) {
      const txt = node.textContent?.trim();
      if (txt) parts.push(txt);
    }
    node = walker.nextNode();
  }
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

const EMBEDDED_FULL_DATE_PATTERNS: RegExp[] = [
  // "Friday 27 November 2026 at 09:52" | "27 November 2026 at 09:52"
  /(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)?,?\s*\d{1,2}\s+(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{4}(?:\s+at\s+\d{1,2}:\d{2}(?:\s*(?:AM|PM))?)?/i,
  // "November 27, 2026 at 09:52"
  /(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},?\s+\d{4}(?:\s+at\s+\d{1,2}:\d{2}(?:\s*(?:AM|PM))?)?/i,
  // "Thứ Sáu, 27 Tháng 11, 2026 lúc 09:52" | "27 tháng 11, 2026"
  /(?:(?:Thứ\s+[A-Za-z0-9À-ỹ]+|Chủ\s+nhật),?\s+)?\d{1,2}\s+(?:tháng|thg)\s+\d{1,2}(?:[,\s]+(?:năm\s+)?\d{4})?(?:\s+lúc\s+\d{1,2}:\d{2})?/i,
];

export class FacebookDateParser {
  extractFromPostElement(
    postEl: Element,
    referenceNowUtc: Date = new Date(),
    timezone = DEFAULT_TIMEZONE,
  ): ExtractedDomDate {
    const doc = postEl.ownerDocument;
    const candidates = Array.from(postEl.querySelectorAll(FACEBOOK_SELECTORS.postTimestampLink));

    let bestRelative: ExtractedDomDate | null = null;

    for (const candidate of candidates) {
      if (isInsideExcludedSubtree(candidate, postEl)) continue;

      const href = candidate.getAttribute('href') ?? '';
      if (/\/stories\//i.test(href)) continue;

      // 1. Explicit unix timestamp (data-utime or data-timestamp)
      const utimeAttr = candidate.getAttribute('data-utime') ?? candidate.getAttribute('data-timestamp');
      if (utimeAttr && /^\d{10,13}$/.test(utimeAttr.trim())) {
        const num = Number(utimeAttr.trim());
        const ms = num > 1e12 ? num : num * 1000;
        const iso = new Date(ms).toISOString();
        return {
          rawDateText: candidate.textContent?.trim() || undefined,
          unixTimestamp: num,
          isoTimestamp: iso,
          parsed: { publishedAt: iso, confidence: DateConfidence.EXACT },
        };
      }

      // 2. Semantic <time datetime="...">
      const datetimeAttr = candidate.getAttribute('datetime');
      if (datetimeAttr && !Number.isNaN(Date.parse(datetimeAttr))) {
        const iso = new Date(datetimeAttr).toISOString();
        return {
          rawDateText: candidate.textContent?.trim() || datetimeAttr,
          isoTimestamp: iso,
          parsed: { publishedAt: iso, confidence: DateConfidence.EXACT },
        };
      }

      // 3. Comet screen-reader / tooltip sources (title, aria-labelledby, aria-label, clean text, raw text)
      const textSources = [
        candidate.getAttribute('title'),
        resolveAriaLabelledByText(candidate, doc),
        candidate.getAttribute('aria-label'),
        extractCleanCandidateText(candidate),
        candidate.textContent,
      ];

      for (const src of textSources) {
        if (!src || !src.trim()) continue;
        const parsed = parseFacebookDateText(src, referenceNowUtc, timezone);
        if (parsed.confidence === DateConfidence.EXACT) {
          return { rawDateText: src.trim(), parsed };
        }
        if (parsed.confidence !== DateConfidence.UNKNOWN && !bestRelative) {
          bestRelative = { rawDateText: src.trim(), parsed };
        }
      }
    }

    // 4. Check full screen-reader date embedded in post header (e.g., "Friday 27 November 2026 at 09:52")
    const headerText = this.extractHeaderText(postEl);
    for (const pattern of EMBEDDED_FULL_DATE_PATTERNS) {
      const match = headerText.match(pattern);
      if (match?.[0]) {
        const parsed = parseFacebookDateText(match[0], referenceNowUtc, timezone);
        if (parsed.confidence === DateConfidence.EXACT) {
          return { rawDateText: match[0].trim(), parsed };
        }
        if (parsed.confidence !== DateConfidence.UNKNOWN && !bestRelative) {
          bestRelative = { rawDateText: match[0].trim(), parsed };
        }
      }
    }

    if (bestRelative) return bestRelative;

    return {
      parsed: {
        confidence: DateConfidence.UNKNOWN,
        reason: 'Không tìm thấy mốc thời gian đăng bài đáng tin cậy trong DOM bài viết.',
      },
    };
  }

  private extractHeaderText(postEl: Element): string {
    const parts: string[] = [];
    let len = 0;
    const walker = postEl.ownerDocument.createTreeWalker(postEl, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node && len < 350) {
      const parent = node.parentElement;
      if (
        parent &&
        !isInsideExcludedSubtree(parent, postEl) &&
        !parent.closest(FACEBOOK_SELECTORS.postMessage) &&
        !parent.closest(FACEBOOK_SELECTORS.postActionBar)
      ) {
        const t = node.textContent?.trim();
        if (t) {
          parts.push(t);
          len += t.length + 1;
        }
      }
      node = walker.nextNode();
    }
    return parts.join(' ');
  }
}
