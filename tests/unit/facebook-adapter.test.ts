import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { FacebookAdapter } from '@/adapters/facebook';
import { ErrorCode, PostStatus, ReactionType, ScanCoverage } from '@/domain/enums';
import { buildDateRangeConfig } from '@/domain/rules/date-rules';
import { classifyDiscoveredPost } from '@/domain/rules/post-status-rules';

function loadFixture(name: string): Document {
  const html = fs.readFileSync(path.resolve(process.cwd(), 'tests', 'fixtures', name), 'utf-8');
  const parser = new DOMParser();
  return parser.parseFromString(html, 'text/html');
}

describe('FacebookAdapter on VI & EN Synthetic DOM Fixtures', () => {
  const adapter = new FacebookAdapter();
  const dateRange = buildDateRangeConfig('2026-11-01', '2026-11-28', 'Asia/Ho_Chi_Minh');
  const refNow = new Date('2026-11-28T05:00:00.000Z');

  it('correctly scans Vietnamese Fanpage fixture, filters ads/comments/other pages and classifies all 5 valid posts', () => {
    const doc = loadFixture('facebook-fanpage-vi.html');

    const session = adapter.detectSession(doc, 'https://www.facebook.com/techvietnam');
    expect(session.isAuthenticated).toBe(true);
    expect(session.hasPlatformRestriction).toBe(false);

    const page = adapter.detectPage(doc, 'https://www.facebook.com/techvietnam');
    expect(page.isSupportedFanpage).toBe(true);
    expect(page.pageName).toBe('Tech Vietnam Official');
    expect(page.facebookPageId).toBe('1000888999');

    const scan = adapter.scanVisiblePosts(
      doc,
      {
        canonicalUrl: 'https://www.facebook.com/techvietnam',
        pageSlug: 'techvietnam',
        facebookPageId: '1000888999',
        pageName: 'Tech Vietnam Official',
      },
      refNow,
      'Asia/Ho_Chi_Minh',
    );

    // 5 posts belonging to Tech Vietnam Official (ad + other fanpage + comment article excluded)
    expect(scan.posts).toHaveLength(5);
    expect(scan.scanCoverage).toBe(ScanCoverage.OBSERVED_ONLY);

    const classified = scan.posts.map((raw) =>
      classifyDiscoveredPost({
        raw,
        fanpageId: 'fp_vi',
        fanpageName: 'Tech Vietnam Official',
        dateRange,
        referenceNowUtc: refNow,
      }),
    );

    const byId = new Map(classified.map((p) => [p.facebookPostId, p]));

    // 1. Pinned old post -> OUT_OF_DATE_RANGE (did NOT stop scanning subsequent posts!)
    expect(byId.get('post_pinned_old')?.isPinned).toBe(true);
    expect(byId.get('post_pinned_old')?.status).toBe(PostStatus.OUT_OF_DATE_RANGE);

    // 2. Pinned post in range -> PENDING_REVIEW
    expect(byId.get('post_pinned_in')?.isPinned).toBe(true);
    expect(byId.get('post_pinned_in')?.status).toBe(PostStatus.PENDING_REVIEW);

    // 3. Unreacted post with 125 likes count AND a liked comment -> MUST still detect NONE -> PENDING_REVIEW
    expect(byId.get('post_unreacted_1')?.reaction).toBe(ReactionType.NONE);
    expect(byId.get('post_unreacted_1')?.status).toBe(PostStatus.PENDING_REVIEW);

    // 4. Already liked -> ALREADY_LIKED
    expect(byId.get('post_already_liked')?.reaction).toBe(ReactionType.LIKE);
    expect(byId.get('post_already_liked')?.status).toBe(PostStatus.ALREADY_LIKED);

    // 5. Already Love -> ALREADY_REACTED (preserves Love)
    expect(byId.get('post_already_love')?.reaction).toBe(ReactionType.LOVE);
    expect(byId.get('post_already_love')?.status).toBe(PostStatus.ALREADY_REACTED);
  });

  it('correctly scans English Fanpage fixture including Haha reaction & shared post outer date', () => {
    const doc = loadFixture('facebook-fanpage-en.html');

    const scan = adapter.scanVisiblePosts(
      doc,
      {
        canonicalUrl: 'https://www.facebook.com/opensourcedaily',
        pageSlug: 'opensourcedaily',
        facebookPageId: '2000111222',
        pageName: 'Open Source Daily',
      },
      refNow,
      'Asia/Ho_Chi_Minh',
    );

    // 3 posts (Sponsored excluded)
    expect(scan.posts).toHaveLength(3);
    expect(scan.scanCoverage).toBe(ScanCoverage.VERIFIED_COMPLETE);

    const classified = scan.posts.map((raw) =>
      classifyDiscoveredPost({
        raw,
        fanpageId: 'fp_en',
        fanpageName: 'Open Source Daily',
        dateRange,
        referenceNowUtc: refNow,
      }),
    );

    const byId = new Map(classified.map((p) => [p.facebookPostId, p]));
    expect(byId.get('en_post_1')?.reaction).toBe(ReactionType.NONE);
    expect(byId.get('en_post_1')?.status).toBe(PostStatus.PENDING_REVIEW);

    expect(byId.get('en_post_haha')?.reaction).toBe(ReactionType.HAHA);
    expect(byId.get('en_post_haha')?.status).toBe(PostStatus.ALREADY_REACTED);

    // Shared post uses November 19, 2026 (outer post), NOT January 5, 2024 (origin post)
    expect(byId.get('en_post_share')?.publishedAt?.startsWith('2026-11-19')).toBe(true);
    expect(byId.get('en_post_share')?.status).toBe(PostStatus.PENDING_REVIEW);
  });

  it('verifies pre-check & confirmed single-post Like and protects already reacted posts', async () => {
    const doc = loadFixture('facebook-fanpage-vi.html');

    // Already Love -> preCheck blocks interaction
    const preLove = adapter.preCheckPostInteraction(doc, { facebookPostId: 'post_already_love' });
    expect(preLove.found).toBe(true);
    expect(preLove.reaction).toBe(ReactionType.LOVE);
    expect(preLove.canInteract).toBe(false);

    // Already Liked -> preCheck blocks interaction (never unlikes)
    const preLiked = adapter.preCheckPostInteraction(doc, { facebookPostId: 'post_already_liked' });
    expect(preLiked.canInteract).toBe(false);
    expect(preLiked.reaction).toBe(ReactionType.LIKE);

    // Unreacted post -> attach simulated Facebook React click handler on post-level Like button
    const likeBtn = doc.querySelector<HTMLElement>(
      'article[data-ffa-post-id="post_unreacted_1"] [data-ffa-role="post-actions"] button[aria-label="Thích"]',
    )!;
    likeBtn.addEventListener('click', () => {
      likeBtn.setAttribute('aria-pressed', 'true');
      likeBtn.setAttribute('aria-label', 'Bỏ thích');
    });

    // confirmPostLike clicks button and verifies actual LIKE state
    const exec = await adapter.confirmPostLike(doc, { facebookPostId: 'post_unreacted_1' }, 10);
    expect(exec.verified).toBe(true);
    expect(exec.verifiedReaction).toBe(ReactionType.LIKE);
  });

  it('detects login required, platform restriction/CAPTCHA, and unsupported group/profile pages', () => {
    const parser = new DOMParser();

    const loginDoc = parser.parseFromString(
      '<html><body><form action="/login"><input name="email" type="text" /><input name="pass" type="password" /></form></body></html>',
      'text/html',
    );
    expect(adapter.detectSession(loginDoc, 'https://www.facebook.com/login').errorCode).toBe(
      ErrorCode.FACEBOOK_LOGIN_REQUIRED,
    );

    const captchaDoc = parser.parseFromString(
      '<html><body><div data-ffa-restriction="true">Security Check Required - CAPTCHA</div></body></html>',
      'text/html',
    );
    const restriction = adapter.detectSession(captchaDoc, 'https://www.facebook.com/checkpoint/');
    expect(restriction.hasPlatformRestriction).toBe(true);
    expect(restriction.errorCode).toBe(ErrorCode.PLATFORM_RESTRICTION);

    const groupDoc = parser.parseFromString(
      '<html><body><div role="main" data-ffa-page-type="group"><h1>Some Group</h1></div></body></html>',
      'text/html',
    );
    expect(adapter.detectPage(groupDoc, 'https://www.facebook.com/groups/123').errorCode).toBe(
      ErrorCode.UNSUPPORTED_PAGE_TYPE,
    );
  });
});
