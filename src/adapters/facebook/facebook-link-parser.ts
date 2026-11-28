import {
  analyzeLinkBatch,
  classifyFacebookUrl,
  deriveFanpageDisplayName,
  normalizeFacebookUrl,
} from '../../domain/rules/link-rules';
import type { LinkBatchAnalysis, ParsedLinkEntry } from '../../domain/entities';
import type { LinkClassification } from '../../domain/enums';

export interface ParsedPostLinkInfo {
  originalUrl: string;
  canonicalUrl?: string;
  facebookPostId?: string;
  classification: LinkClassification;
}

export class FacebookLinkParser {
  analyzeBatch(rawInput: string): LinkBatchAnalysis {
    return analyzeLinkBatch(rawInput);
  }

  deriveName(entry: ParsedLinkEntry): string {
    return deriveFanpageDisplayName(entry);
  }

  parsePostHref(rawHref: string | null | undefined, baseOrigin = 'https://www.facebook.com'): ParsedPostLinkInfo | null {
    if (!rawHref) return null;
    const trimmed = rawHref.trim();
    if (!trimmed || trimmed === '#' || trimmed.startsWith('javascript:')) return null;

    let resolved: string;
    try {
      resolved = new URL(trimmed, baseOrigin).toString();
    } catch {
      return null;
    }

    const normalized = normalizeFacebookUrl(resolved);
    if (!normalized.ok) return null;

    const classified = classifyFacebookUrl(normalized.url);
    return {
      originalUrl: resolved,
      canonicalUrl: normalized.normalizedUrl,
      facebookPostId: classified.extractedPostId,
      classification: classified.classification,
    };
  }
}
