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
      /\bgỡ thương thương\b/i,
      /\bbỏ thương thương\b/i,
      /^care$/i,
      /^thương thương$/i,
    ],
  },
  {
    type: ReactionType.HAHA,
    patterns: [/\bremove haha\b/i, /\bgỡ haha\b/i, /\bbỏ haha\b/i, /^haha$/i],
  },
  {
    type: ReactionType.WOW,
    patterns: [/\bremove wow\b/i, /\bgỡ wow\b/i, /\bbỏ wow\b/i, /^wow$/i],
  },
  {
    type: ReactionType.SAD,
    patterns: [/\bremove sad\b/i, /\bgỡ buồn\b/i, /\bbỏ buồn\b/i, /^sad$/i, /^buồn$/i],
  },
  {
    type: ReactionType.ANGRY,
    patterns: [
      /\bremove angry\b/i,
      /\bgỡ phẫn nộ\b/i,
      /\bbỏ phẫn nộ\b/i,
      /^angry$/i,
      /^phẫn nộ$/i,
    ],
  },
  {
    type: ReactionType.LIKE,
    patterns: [/\bremove like\b/i, /\bunlike\b/i, /\bbỏ thích\b/i, /\bgỡ thích\b/i],
  },
];

const UNREACTED_LIKE_PATTERNS = [/^like$/i, /^thích$/i];

// Patterns that indicate reaction counts / summary badges rather than the current user's action button
const REACTION_COUNT_PATTERNS = [
  /\b\d+\s*(likes?|reactions?|lượt thích|cảm xúc|người)\b/i,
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

/**
 * Independent Reaction Detector module.
 * Never confuses post reaction counts with the current account's reaction state,
 * never relies solely on CSS color, and strictly excludes comment Like buttons.
 */
export class FacebookReactionDetector {
  detectFromPostElement(postEl: Element): ReactionDetectionResult {
    // Prefer scoped post action bar when present, otherwise scan post buttons excluding comments
    const actionBar = postEl.querySelector(FACEBOOK_SELECTORS.postActionBar);
    const searchRoot = actionBar && !isInsideCommentOrNestedArticle(actionBar, postEl) ? actionBar : postEl;
    const buttons = Array.from(searchRoot.querySelectorAll<HTMLElement>(FACEBOOK_SELECTORS.reactionButtons));

    for (const btn of buttons) {
      if (isInsideCommentOrNestedArticle(btn, postEl)) continue;

      const ariaLabel = (btn.getAttribute('aria-label') ?? '').trim();
      const text = (btn.textContent ?? '').trim();
      const ariaPressed = btn.getAttribute('aria-pressed');
      const dataReaction = btn.getAttribute('data-ffa-reaction')?.toUpperCase();

      if (isReactionSummaryControl(ariaLabel, text)) continue;

      // 1. Explicit semantic attribute (if provided by adapter/fixture)
      if (dataReaction && dataReaction in ReactionType) {
        return {
          reaction: dataReaction as ReactionType,
          actionButton: btn,
          confidence: 'HIGH',
        };
      }

      // 2. Check explicit active/remove reaction labels (Love/Care/Haha/Wow/Sad/Angry/Remove Like)
      for (const entry of REMOVE_REACTION_PATTERNS) {
        const matchedLabel = entry.patterns.some((p) => p.test(ariaLabel));
        const matchedTextWithPressed =
          ariaPressed === 'true' && entry.patterns.some((p) => p.test(text));
        if (matchedLabel || matchedTextWithPressed) {
          // Special care: if ariaLabel is "Love"/"Yêu thích" without aria-pressed="true",
          // ensure it's the active reaction toggle button (not a reaction picker hover option)
          if (
            entry.type !== ReactionType.LIKE &&
            !/remove|gỡ|bỏ/i.test(ariaLabel) &&
            ariaPressed === 'false'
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

      // 3. Check Like / Thích button with aria-pressed state
      const isLikeLabel = UNREACTED_LIKE_PATTERNS.some((p) => p.test(ariaLabel) || p.test(text));
      if (isLikeLabel) {
        if (ariaPressed === 'true') {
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
    }

    return {
      reaction: ReactionType.UNKNOWN,
      actionButton: null,
      confidence: 'LOW',
      reason: 'Không tìm thấy nút tương tác hợp lệ ở cấp bài viết.',
    };
  }
}
