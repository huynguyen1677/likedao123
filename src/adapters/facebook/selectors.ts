/**
 * Centralized Facebook DOM selectors and semantic patterns.
 * All DOM-dependent logic MUST read selectors from this module so Facebook UI updates
 * only require isolated changes inside src/adapters/facebook/.
 */

export const FACEBOOK_SELECTORS = {
  // Primary page landmarks
  mainRegion: '[role="main"]',
  feedRegion: '[role="feed"], [data-pagelet*="ProfileTimeline"], [data-pagelet*="PageFeed"]',
  articleNodes: '[role="article"], [aria-posinset]',

  // Comment containers (MUST be excluded when inspecting post metadata or post reaction buttons)
  // Scoped to real comment blocks so post-level action bars are never falsely excluded.
  commentContainers: [
    '[aria-label^="Comment by" i]',
    '[aria-label^="Reply by" i]',
    '[aria-label^="Bình luận của" i]',
    '[aria-label^="Bình luận dưới" i]',
    '[aria-label^="Phản hồi của" i]',
    '[data-testid*="UFI2Comment" i]',
    '[data-testid*="comment" i]',
    '[data-ffa-role="comment"]',
  ].join(', '),

  // Nested shared post / quoted attachment containers
  sharedOriginContainers: [
    '[data-ffa-role="shared-origin"]',
    '[data-testid="shared-post-origin"]',
    'blockquote',
  ].join(', '),

  // Login & platform restriction signals
  loginForms: 'form[action*="/login"], input[name="email"][type="text"], input[name="pass"][type="password"]',
  loggedInIndicators: [
    '[aria-label="Your profile"]',
    '[aria-label="Trang cá nhân của bạn"]',
    '[aria-label="Account" i]',
    '[aria-label="Tài khoản" i]',
    '[data-ffa-session="authenticated"]',
  ].join(', '),
  restrictionIndicators: [
    '[data-ffa-restriction="true"]',
    'form[action*="/checkpoint"]',
    'iframe[src*="captcha" i]',
    '#captcha',
    '[data-testid="checkpoint_title"]',
  ].join(', '),

  // Page header & metadata
  pageHeading: 'h1',
  groupIndicators: [
    '[data-ffa-page-type="group"]',
    '[aria-label*="Group" i][role="navigation"]',
    '[aria-label*="Nhóm" i][role="navigation"]',
  ].join(', '),
  profileIndicators: ['[data-ffa-page-type="profile"]'].join(', '),
  fanpageIndicators: [
    '[data-ffa-page-type="fanpage"]',
    '[aria-label="Follow" i]',
    '[aria-label="Following" i]',
    '[aria-label="Theo dõi" i]',
    '[aria-label="Đang theo dõi" i]',
    '[aria-label="Like" i][role="button"]',
    '[aria-label="Thích" i][role="button"]',
  ].join(', '),

  // Post sub-elements (Comet 2026 + legacy semantic fallbacks)
  postMessage:
    '[data-ad-rendering-role="story_message"], [data-ad-preview="message"], [data-ad-comet-preview="message"], [data-ffa-role="post-content"]',
  postTimestampLink:
    'a[href*="/posts/"], a[href*="pfbid"], a[href*="permalink.php"], a[href*="story_fbid="], a[href*="/photos/"], a[href*="/photo"], a[href*="/videos/"], a[href*="/reel/"], a[href*="/reels/"], time, abbr[data-utime], [data-ffa-role="post-timestamp"]',
  postAuthorLink:
    '[data-ad-rendering-role="profile_name"] a[href], h2 a[href], h3 a[href], h4 a[href], strong a[href], [data-ffa-role="post-author"]',
  postActionBar: '[data-ffa-role="post-actions"], [role="toolbar"]',
  likeButtonRole: '[data-ad-rendering-role="like_button"]',
  reactionButtons: '[role="button"], button',
  pinnedIndicators: '[data-ffa-pinned="true"], [aria-label*="Pinned" i], [aria-label*="Đã ghim" i]',
  videoElements: 'video, [data-ffa-media="video"]',
  photoElements: 'img[src]:not([aria-hidden="true"]), [data-ffa-media="photo"]',
} as const;

export const SPONSORED_LABELS = [
  'sponsored',
  'được tài trợ',
  'paid partnership',
  'quan hệ đối tác trả phí',
] as const;

export const SUGGESTED_LABELS = [
  'suggested for you',
  'gợi ý cho bạn',
  'reels and short videos',
  'people you may know',
] as const;

export const PINNED_TEXT_PATTERNS = [
  /\bpinned post\b/i,
  /\bpinned\b/i,
  /\bbài viết đã ghim\b/i,
  /\bđã ghim\b/i,
] as const;

export const RESTRICTION_TEXT_PATTERNS = [
  /security check/i,
  /confirm your identity/i,
  /temporarily blocked/i,
  /you'?re temporarily restricted/i,
  /kiểm tra bảo mật/i,
  /xác minh danh tính/i,
  /tạm thời bị chặn/i,
  /bạn tạm thời bị hạn chế/i,
  /captcha/i,
] as const;

export const PAGE_UNAVAILABLE_PATTERNS = [
  /this content isn't available right now/i,
  /this page isn't available/i,
  /nội dung này hiện không hiển thị/i,
  /trang này hiện không hiển thị/i,
] as const;
