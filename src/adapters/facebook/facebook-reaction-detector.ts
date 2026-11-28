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
      /\bgỡ yêu thích\b/i,
      /\bbỏ yêu thích\b/i,
      /^love$/i,
      /^yêu thích$/i,
    ],
  },
  {
    type: ReactionType.CARE,
    patterns: [
      /\bremove care\b/i,
      /\bchange care\b/i,
      /\bgỡ thương thương\b/i,
      /\bbỏ thương thương\b/i,
      /^care$/i,
      /^thương thương$/i,
    ],
  },
  {
    type: ReactionType.HAHA,
    patterns: [/\bremove haha\b/i, /\bchange haha\b/i, /\bgỡ haha\b/i, /\bbỏ haha\b/i, /^haha$/i],
  },
  {
    type: ReactionType.WOW,
    patterns: [/\bremove wow\b/i, /\bchange wow\b/i, /\bgỡ wow\b/i, /\bbỏ wow\b/i, /^wow$/i],
  },
  {
    type: ReactionType.SAD,
    patterns: [
      /\bremove sad\b/i,
      /\bchange sad\b/i,
      /\bgỡ buồn\b/i,
      /\bbỏ buồn\b/i,
      /^sad$/i,
      /^buồn$/i,
    ],
  },
  {
    type: ReactionType.ANGRY,
    patterns: [
      /\bremove angry\b/i,
      /\bchange angry\b/i,
      /\bgỡ phẫn nộ\b/i,
      /\bbỏ phẫn nộ\b/i,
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
      /\bbỏ thích\b/i,
      /\bgỡ thích\b/i,
      /\bđã thích\b/i,
      /\bthay đổi cảm xúc thích\b/i,
    ],
  },
];

const UNREACTED_LIKE_PATTERNS = [/^like$/i, /^thích$/i];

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

function isReactionSummaryControl(label: string, text: string): boolean {
  const combined = `${label} ${text}`.trim();
  return REACTION_COUNT_PATTERNS.some((re) => re.test(combined));
}

function hasActiveFacebookBlueAccent(btn: HTMLElement): boolean {
  try {
    const win = btn.ownerDocument.defaultView;
    if (!win || typeof win.getComputedStyle !== 'function') return false;
    const targets: Element[] = [btn, ...Array.from(btn.querySelectorAll('span, i, svg')).slice(0, 6)];
    for (const el of targets) {
      const color = win.getComputedStyle(el).color ?? '';
      // Parse rgb(r, g, b) — Facebook active Like blue has high B (>180), low R (<90)
      const m = color.match(/rgb\(\s*(\d+),\s*(\d+),\s*(\d+)/i);
      if (m) {
        const r = Number(m[1]);
        const g = Number(m[2]);
        const b = Number(m[3]);
        if (b >= 180 && r <= 95 && b - r >= 100 && g >= 70) {
          return true;
        }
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

  if (isReactionSummaryControl(ariaLabel, text)) return null;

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
        !/remove|change|gỡ|bỏ/i.test(ariaLabel) &&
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

  // 3. Check Like / Thích action button (including Comet buttons where aria-label is null and text is "Like"/"Thích")
  const isLikeLabel = UNREACTED_LIKE_PATTERNS.some(
    (p) => (ariaLabel.length > 0 && p.test(ariaLabel)) || (text.length > 0 && p.test(text)),
  );
  if (isLikeLabel) {
    if (ariaPressed === 'true') {
      return {
        reaction: ReactionType.LIKE,
        actionButton: btn,
        confidence: 'HIGH',
      };
    }
    // Secondary signal ONLY when Facebook Comet omits aria-pressed & uses plain "Like"/"Thích"
    if (ariaPressed === null && hasActiveFacebookBlueAccent(btn)) {
      return {
        reaction: ReactionType.LIKE,
        actionButton: btn,
        confidence: 'HIGH',
      };
    }
    if (ariaPressed === 'false' || ariaPressed === null) {
      return {
        reaction: ReactionType.NONE,
        actionButton: btn,
        confidence: 'HIGH',
      };
    }
  }

  return null;
}

/**
 * Independent Reaction Detector module.
 * Supports both legacy ARIA-labeled buttons and Facebook Comet 2026 buttons
 * (including data-ad-rendering-role="like_button" and aria-label=null text="Like"/"Thích").
 * Never confuses post reaction counts ("Like: 3 people", "Love: 1 person") with the user's own reaction,
 * and strictly excludes comment Like buttons.
 */
export class FacebookReactionDetector {
  detectFromPostElement(postEl: Element): ReactionDetectionResult {
    // Pass 1: Facebook Comet semantic like_button marker (highest precision)
    const cometLikeMarkers = Array.from(postEl.querySelectorAll(FACEBOOK_SELECTORS.likeButtonRole));
    for (const marker of cometLikeMarkers) {
      if (isInsideCommentOrNestedArticle(marker, postEl)) continue;
      const btn = marker.closest<HTMLElement>(FACEBOOK_SELECTORS.reactionButtons);
      if (!btn || isInsideCommentOrNestedArticle(btn, postEl)) continue;
      const res = classifyButton(btn, true);
      if (res) return res;
    }

    // Pass 2: Scoped post action bar when present, otherwise all non-comment buttons inside post
    const actionBar = postEl.querySelector(FACEBOOK_SELECTORS.postActionBar);
    const searchRoot =
      actionBar && !isInsideCommentOrNestedArticle(actionBar, postEl) ? actionBar : postEl;
    const buttons = Array.from(
      searchRoot.querySelectorAll<HTMLElement>(FACEBOOK_SELECTORS.reactionButtons),
    );

    for (const btn of buttons) {
      if (isInsideCommentOrNestedArticle(btn, postEl)) continue;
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
