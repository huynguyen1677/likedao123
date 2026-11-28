import { ReactionType } from '../../domain/enums';
import { FACEBOOK_SELECTORS } from './selectors';

export interface ReactionDetectionResult {
  reaction: ReactionType;
  actionButton: HTMLElement | null;
  confidence: 'HIGH' | 'LOW';
  reason?: string;
}

const REMOVE_REACTION_PATTERNS: Array<{ type: ReactionType; patterns: RegExp[] }> = [
  {
    type: ReactionType.LOVE,
    patterns: [
      /\bremove love\b/i,
      /\bchange love\b/i,
      /\b(gỡ|bỏ|thay đổi|đã bày tỏ)\s+(cảm xúc\s+)?yêu thích\b/i,
      /^love$/i,
      /^yêu thích$/i,
    ],
  },
  {
    type: ReactionType.CARE,
    patterns: [
      /\bremove care\b/i,
      /\bchange care\b/i,
      /\b(gỡ|bỏ|thay đổi|đã bày tỏ)\s+(cảm xúc\s+)?thương thương\b/i,
      /^care$/i,
      /^thương thương$/i,
    ],
  },
  {
    type: ReactionType.HAHA,
    patterns: [
      /\bremove haha\b/i,
      /\bchange haha\b/i,
      /\b(gỡ|bỏ|thay đổi|đã bày tỏ)\s+(cảm xúc\s+)?haha\b/i,
      /^haha$/i,
    ],
  },
  {
    type: ReactionType.WOW,
    patterns: [
      /\bremove wow\b/i,
      /\bchange wow\b/i,
      /\b(gỡ|bỏ|thay đổi|đã bày tỏ)\s+(cảm xúc\s+)?wow\b/i,
      /^wow$/i,
    ],
  },
  {
    type: ReactionType.SAD,
    patterns: [
      /\bremove sad\b/i,
      /\bchange sad\b/i,
      /\b(gỡ|bỏ|thay đổi|đã bày tỏ)\s+(cảm xúc\s+)?buồn\b/i,
      /^sad$/i,
      /^buồn$/i,
    ],
  },
  {
    type: ReactionType.ANGRY,
    patterns: [
      /\bremove angry\b/i,
      /\bchange angry\b/i,
      /\b(gỡ|bỏ|thay đổi|đã bày tỏ)\s+(cảm xúc\s+)?phẫn nộ\b/i,
      /^angry$/i,
      /^phẫn nộ$/i,
    ],
  },
  {
    type: ReactionType.LIKE,
    patterns: [
      /\bremove like\b/i,
      /\bchange like\b/i,
      /\bunlike\b/i,
      /\bliked\b/i,
      /\b(gỡ|bỏ|thay đổi|đã bày tỏ)\s+(cảm xúc\s+)?thích\b/i,
      /\bđã thích\b/i,
    ],
  },
];

// Unreacted Like button labels across legacy & Comet 2026 (VI & EN)
// e.g. "Thích", "Like", "Bày tỏ cảm xúc Thích về bài viết của ...", "React Like to ...", "Like <Page>'s post"
const UNREACTED_LIKE_PATTERNS = [
  /^like$/i,
  /^thích$/i,
  /^bày tỏ cảm xúc thích\b/i,
  /^thả cảm xúc thích\b/i,
  /^react\s+like\b/i,
  /^like\s+.+'s\s+post\b/i,
  /^like\s+this\s+post\b/i,
];

// Patterns that indicate reaction counts / summary badges rather than the current user's action button
const REACTION_COUNT_PATTERNS = [
  /\b\d+\s*(likes?|reactions?|people|person|others?|lượt thích|cảm xúc|người)\b/i,
  /^(like|love|care|haha|wow|sad|angry|thích|yêu thích|thương thương|buồn|phẫn nộ)\s*:\s*\d+/i,
  /see who reacted/i,
  /xem ai đã bày tỏ cảm xúc/i,
  /all reactions/i,
  /tất cả cảm xúc/i,
];

function isInsideCommentOrNestedArticle(el: Element, postRoot: Element): boolean {
  let cursor: Element | null = el;
  while (cursor && cursor !== postRoot) {
    if (cursor.matches(FACEBOOK_SELECTORS.commentContainers)) {
      return true;
    }
    if (cursor !== postRoot && cursor.getAttribute('role') === 'article') {
      return true;
    }
    cursor = cursor.parentElement;
  }
  return false;
}

function isReactionSummaryControl(label: string, text: string, isDirectLikeRoleButton: boolean): boolean {
  // Facebook Comet 2026 puts the reaction counter (e.g. "4", "16") inside the actual like_button text;
  // never treat an explicit like_button marker as a summary badge.
  if (isDirectLikeRoleButton) {
    return REACTION_COUNT_PATTERNS.some((re) => re.test(label));
  }
  const combined = `${label} ${text}`.trim();
  return REACTION_COUNT_PATTERNS.some((re) => re.test(combined));
}

function isFacebookBlueRgb(colorStr: string): boolean {
  const m = colorStr.match(/rgb\(\s*(\d+),\s*(\d+),\s*(\d+)/i);
  if (!m) return false;
  const r = Number(m[1]);
  const g = Number(m[2]);
  const b = Number(m[3]);
  return b >= 180 && r <= 95 && b - r >= 100 && g >= 70;
}

function hasActiveFacebookBlueAccent(btn: HTMLElement): boolean {
  try {
    const win = btn.ownerDocument.defaultView;
    if (!win || typeof win.getComputedStyle !== 'function') return false;
    const targets: Element[] = [btn, ...Array.from(btn.querySelectorAll('span, i, svg, path')).slice(0, 8)];
    for (const el of targets) {
      const cs = win.getComputedStyle(el);
      if (isFacebookBlueRgb(cs.color ?? '') || isFacebookBlueRgb(cs.fill ?? '')) {
        return true;
      }
    }
  } catch {
    // Ignore computedStyle errors in restricted environments
  }
  return false;
}

function classifyButton(btn: HTMLElement, isDirectLikeRoleButton: boolean): ReactionDetectionResult | null {
  const ariaLabel = (btn.getAttribute('aria-label') ?? '').trim();
  const text = (btn.textContent ?? '').trim();
  const ariaPressed = btn.getAttribute('aria-pressed');
  const dataReaction = btn.getAttribute('data-ffa-reaction')?.toUpperCase();

  if (isReactionSummaryControl(ariaLabel, text, isDirectLikeRoleButton)) return null;

  // 1. Explicit semantic attribute (fixture/adapter)
  if (dataReaction && dataReaction in ReactionType) {
    return {
      reaction: dataReaction as ReactionType,
      actionButton: btn,
      confidence: 'HIGH',
    };
  }

  // 2. Check explicit active/remove reaction labels (Love/Care/Haha/Wow/Sad/Angry/Remove Like)
  for (const entry of REMOVE_REACTION_PATTERNS) {
    const matchedLabel = ariaLabel.length > 0 && entry.patterns.some((p) => p.test(ariaLabel));
    const matchedTextOnActiveOrRole =
      (ariaPressed === 'true' || isDirectLikeRoleButton) &&
      text.length > 0 &&
      entry.patterns.some((p) => p.test(text));

    if (matchedLabel || matchedTextOnActiveOrRole) {
      if (
        entry.type !== ReactionType.LIKE &&
        !/remove|change|gỡ|bỏ|thay đổi|đã bày tỏ/i.test(ariaLabel) &&
        ariaPressed === 'false' &&
        !isDirectLikeRoleButton
      ) {
        continue;
      }
      return {
        reaction: entry.type,
        actionButton: btn,
        confidence: 'HIGH',
      };
    }
  }

  // 3. Check Like / Thích action button (legacy + Comet 2026 "Bày tỏ cảm xúc Thích về bài viết của ...")
  const isLikeLabel = UNREACTED_LIKE_PATTERNS.some(
    (p) => (ariaLabel.length > 0 && p.test(ariaLabel)) || (text.length > 0 && p.test(text)),
  );
  if (isLikeLabel || isDirectLikeRoleButton) {
    if (ariaPressed === 'true') {
      return {
        reaction: ReactionType.LIKE,
        actionButton: btn,
        confidence: 'HIGH',
      };
    }
    // Secondary signal ONLY when Facebook Comet omits aria-pressed & active aria-label
    if (ariaPressed === null && hasActiveFacebookBlueAccent(btn)) {
      return {
        reaction: ReactionType.LIKE,
        actionButton: btn,
        confidence: 'HIGH',
      };
    }
    if (isLikeLabel && (ariaPressed === 'false' || ariaPressed === null)) {
      return {
        reaction: ReactionType.NONE,
        actionButton: btn,
        confidence: 'HIGH',
      };
    }
  }

  return null;
}

function isSiblingOfCommentOrShareAction(btn: HTMLElement, postRoot: Element): boolean {
  let container: HTMLElement | null = btn.parentElement;
  for (let depth = 0; depth < 4 && container && container !== postRoot; depth++) {
    const siblingBtns = Array.from(
      container.querySelectorAll<HTMLElement>(FACEBOOK_SELECTORS.reactionButtons),
    );
    const hasCommentOrShare = siblingBtns.some((other) => {
      if (other === btn) return false;
      const label = `${other.getAttribute('aria-label') ?? ''} ${other.textContent ?? ''}`.trim();
      return /\b(comment|leave a comment|share|bình luận|viết bình luận|chia sẻ|gửi)\b/i.test(label);
    });
    if (hasCommentOrShare) return true;
    container = container.parentElement;
  }
  return false;
}

/**
 * Independent Reaction Detector module.
 * Supports legacy ARIA-labeled buttons and Facebook Comet 2026 logged-in buttons:
 * - data-ad-rendering-role="like_button"
 * - aria-label="Bày tỏ cảm xúc Thích về bài viết của ..." with numeric count text ("4")
 * - Never gets trapped by reaction-summary [role="toolbar"] ("Thích: 3 người", "Like: 3 people")
 * - Strictly excludes comment Like buttons.
 */
export class FacebookReactionDetector {
  detectFromPostElement(postEl: Element): ReactionDetectionResult {
    // Pass 1: Facebook Comet semantic like_button marker (highest precision)
    const cometLikeMarkers = Array.from(postEl.querySelectorAll(FACEBOOK_SELECTORS.likeButtonRole));
    for (const marker of cometLikeMarkers) {
      if (isInsideCommentOrNestedArticle(marker, postEl)) continue;
      const btn =
        marker.closest<HTMLElement>(FACEBOOK_SELECTORS.reactionButtons) ??
        (marker instanceof HTMLElement ? marker : null);
      if (!btn || isInsideCommentOrNestedArticle(btn, postEl)) continue;
      const res = classifyButton(btn, true);
      if (res) return res;
    }

    // Pass 2: Explicit post-actions container (fixtures or semantic containers)
    const explicitActionBars = Array.from(postEl.querySelectorAll('[data-ffa-role="post-actions"]'));
    for (const bar of explicitActionBars) {
      if (isInsideCommentOrNestedArticle(bar, postEl)) continue;
      const barButtons = Array.from(bar.querySelectorAll<HTMLElement>(FACEBOOK_SELECTORS.reactionButtons));
      for (const btn of barButtons) {
        if (isInsideCommentOrNestedArticle(btn, postEl)) continue;
        const res = classifyButton(btn, true);
        if (res) return res;
      }
    }

    // Pass 3: All non-comment buttons across the entire post element
    const allButtons = Array.from(
      postEl.querySelectorAll<HTMLElement>(FACEBOOK_SELECTORS.reactionButtons),
    ).filter((btn) => !isInsideCommentOrNestedArticle(btn, postEl));

    // 3a. Prefer buttons located directly in the Like / Comment / Share action row
    for (const btn of allButtons) {
      if (!isSiblingOfCommentOrShareAction(btn, postEl)) continue;
      const res = classifyButton(btn, true);
      if (res) return res;
    }

    // 3b. Fallback: any valid post-level reaction button (e.g. standalone Reel player)
    for (const btn of allButtons) {
      const res = classifyButton(btn, false);
      if (res) return res;
    }

    return {
      reaction: ReactionType.UNKNOWN,
      actionButton: null,
      confidence: 'LOW',
      reason: 'Không tìm thấy nút tương tác hợp lệ ở cấp bài viết.',
    };
  }
}
