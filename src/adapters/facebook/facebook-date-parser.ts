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

export class FacebookDateParser {
  extractFromPostElement(
    postEl: Element,
    referenceNowUtc: Date = new Date(),
    timezone = DEFAULT_TIMEZONE,
  ): ExtractedDomDate {
    const candidates = Array.from(postEl.querySelectorAll(FACEBOOK_SELECTORS.postTimestampLink));

    for (const candidate of candidates) {
      if (isInsideExcludedSubtree(candidate, postEl)) continue;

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

      // 3. Tooltip / aria-label / text content
      const textSources = [
        candidate.getAttribute('title'),
        candidate.getAttribute('aria-label'),
        candidate.textContent,
      ];

      for (const src of textSources) {
        if (!src || !src.trim()) continue;
        const parsed = parseFacebookDateText(src, referenceNowUtc, timezone);
        if (parsed.confidence !== DateConfidence.UNKNOWN) {
          return {
            rawDateText: src.trim(),
            parsed,
          };
        }
      }
    }

    return {
      parsed: {
        confidence: DateConfidence.UNKNOWN,
        reason: 'Không tìm thấy mốc thời gian đăng bài đáng tin cậy trong DOM bài viết.',
      },
    };
  }
}
