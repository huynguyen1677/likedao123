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

    const twoStepDoc = parser.parseFromString('<html><body><div>Facebook</div></body></html>', 'text/html');
    expect(
      adapter.detectSession(
        twoStepDoc,
        'https://www.facebook.com/two_step_verification/authentication/?flow=pre_authentication',
      ).errorCode,
    ).toBe(ErrorCode.PLATFORM_RESTRICTION);
  });

  it('handles real Facebook Comet 2026 DOM (empty skeletons, Like: N people counters, aria-label=null Like button, Reel links & progressive scroll)', async () => {
    const parser = new DOMParser();
    const cometDoc = parser.parseFromString(
      `<!doctype html>
      <html>
        <body>
          <header data-ffa-session="authenticated"><button aria-label="Account">Acc</button></header>
          <div role="main">
            <h1>Trường CĐ Đại Việt Sài Gòn</h1>
            <div id="feed">
              <div role="article" aria-posinset="1">
                <a href="/stories/102059008697693/abc" role="link">Active</a>
                <a href="https://www.facebook.com/truongcddaivietsaigon?__cft__[0]=xyz" role="link">Trường CĐ Đại Việt Sài Gòn</a>
                <span id="_r_1e_">Friday 27 November 2026 at 09:52</span>
                <a href="https://www.facebook.com/reel/1735369374827671/?__cft__[0]=xyz" aria-label="22h" aria-labelledby="_r_1e_" role="link">22h</a>
                <div data-ad-rendering-role="story_message">CHÚC MỪNG TÁC PHẨM ĐẠT GIẢI NHẤT CUỘC THI!</div>
                <div role="button" aria-label="Like: 3 people"></div>
                <div role="button" aria-label="Love: 1 person"></div>
                <div role="button">Like</div>
              </div>
              <!-- Two empty Comet skeleton placeholders -->
              <div role="article"></div>
              <div role="article"></div>
            </div>
          </div>
        </body>
      </html>`,
      'text/html',
    );

    const scan1 = adapter.scanVisiblePosts(
      cometDoc,
      {
        canonicalUrl: 'https://www.facebook.com/truongcddaivietsaigon',
        pageSlug: 'truongcddaivietsaigon',
        pageName: 'Trường CĐ Đại Việt Sài Gòn',
      },
      refNow,
      'Asia/Ho_Chi_Minh',
    );

    // Must find the 1 real post, skip 2 empty skeletons, NOT confuse "Love: 1 person" with user's Love reaction
    expect(scan1.posts).toHaveLength(1);
    expect(scan1.posts[0]?.facebookPostId).toBe('1735369374827671');
    expect(scan1.posts[0]?.reaction).toBe(ReactionType.NONE);
    expect(scan1.posts[0]?.isoTimestamp).toBe('2026-11-27T02:52:00.000Z');

    // Verify progressive scroll accumulates lazy-loaded posts even when earlier posts are virtualized out
    let scrollCount = 0;
    const mockWindow = {
      innerHeight: 800,
      scrollBy: () => {
        scrollCount++;
        const feed = cometDoc.getElementById('feed')!;
        if (scrollCount === 1) {
          // Simulate Comet virtualizing post 1 out and hydrating post 2
          feed.innerHTML = `
            <div role="article" aria-posinset="2">
              <a href="https://www.facebook.com/truongcddaivietsaigon" role="link">Trường CĐ Đại Việt Sài Gòn</a>
              <a href="https://www.facebook.com/truongcddaivietsaigon/posts/pfbid02second" role="link">25 tháng 11, 2026</a>
              <div data-ad-rendering-role="story_message">Bài viết số 2 tải sau khi cuộn.</div>
              <div role="button">Thích</div>
            </div>
          `;
        } else if (scrollCount === 2) {
          feed.setAttribute('data-ffa-end-of-feed', 'true');
        }
      },
      scrollTo: () => {},
    } as unknown as Window;

    const scrollScan = await adapter.scanWithProgressiveScroll(
      cometDoc,
      mockWindow,
      {
        canonicalUrl: 'https://www.facebook.com/truongcddaivietsaigon',
        pageSlug: 'truongcddaivietsaigon',
        pageName: 'Trường CĐ Đại Việt Sài Gòn',
      },
      {
        timezone: 'Asia/Ho_Chi_Minh',
        startUtc: dateRange.startUtc,
        endUtc: dateRange.endUtc,
        referenceNowUtc: refNow,
        maxScrollSteps: 5,
        scrollDelayMs: 5,
        initialWaitMs: 50,
      },
    );

    // Must retain BOTH post 1 (from before virtualization) AND post 2 (from after scroll)!
    expect(scrollScan.posts).toHaveLength(2);
    expect(scrollScan.posts.map((p) => p.facebookPostId)).toEqual([
      '1735369374827671',
      'pfbid02second',
    ]);
  });

  it('locates and confirms Like on standalone Reel / permalink pages without [role="article"] and handles async React updates', async () => {
    const parser = new DOMParser();
    const reelDoc = parser.parseFromString(
      `<!doctype html>
      <html>
        <body>
          <div role="main">
            <h1>Reel Player</h1>
            <div role="button">Thích</div>
            <div aria-label="Bình luận của User B" data-ffa-role="comment">
              <div role="button" aria-label="Thích" aria-pressed="true">Thích</div>
            </div>
          </div>
        </body>
      </html>`,
      'text/html',
    );
    const reelLikeBtn = reelDoc.querySelector<HTMLElement>('[role="main"] > [role="button"]')!;
    reelLikeBtn.addEventListener('click', () => {
      // Simulate async React commit after click (~30ms)
      setTimeout(() => {
        reelLikeBtn.setAttribute('aria-label', 'Bỏ thích');
        reelLikeBtn.setAttribute('aria-pressed', 'true');
      }, 30);
    });

    const query = {
      facebookPostId: '1735369374827671',
      canonicalUrl: 'https://www.facebook.com/reel/1735369374827671',
      currentUrl: 'https://www.facebook.com/reel/1735369374827671/',
    };

    const pre = await adapter.preCheckPostInteractionAsync(reelDoc, query, 100);
    expect(pre.found).toBe(true);
    expect(pre.canInteract).toBe(true);
    expect(pre.reaction).toBe(ReactionType.NONE);

    const res = await adapter.confirmPostLike(reelDoc, query, 500, 100);
    expect(res.verified).toBe(true);
    expect(res.verifiedReaction).toBe(ReactionType.LIKE);
  });

  it('ignores top-navbar <h1>Thông báo</h1> and reaction-summary [role="toolbar"] so Vietnamese logged-in Comet posts detect NONE/LOVE instead of UNKNOWN', () => {
    const parser = new DOMParser();
    const viLoggedInDoc = parser.parseFromString(
      `<!doctype html>
      <html lang="vi">
        <head><title>Trường CĐ Đại Việt Sài Gòn | Ho Chi Minh City | Facebook</title></head>
        <body>
          <div role="banner">
            <h1>Thông báo</h1>
            <button aria-label="Tài khoản">Acc</button>
          </div>
          <div role="main">
            <h1>Trường CĐ Đại Việt Sài Gòn</h1>
            <div role="article" aria-posinset="1">
              <a href="https://www.facebook.com/truongcddaivietsaigon" role="link">Trường CĐ Đại Việt Sài Gòn</a>
              <a href="https://www.facebook.com/truongcddaivietsaigon/posts/pfbid0test1" role="link">27 tháng 11, 2026 lúc 09:52</a>
              <div data-ad-rendering-role="story_message">Bài viết thực tế có toolbar tóm tắt cảm xúc ở trên.</div>
              <!-- Reaction-summary toolbar that previously trapped querySelector('[role="toolbar"]') -->
              <div role="toolbar" aria-label="Xem ai đã bày tỏ cảm xúc">
                <div role="button" aria-label="Thích: 12 người"></div>
                <div role="button" aria-label="Yêu thích: 3 người"></div>
              </div>
              <!-- Real action bar below -->
              <div>
                <div role="button">Thích</div>
                <div role="button">Bình luận</div>
                <div role="button">Chia sẻ</div>
              </div>
            </div>
            <div role="article" aria-posinset="2">
              <a href="https://www.facebook.com/truongcddaivietsaigon" role="link">Trường CĐ Đại Việt Sài Gòn</a>
              <a href="https://www.facebook.com/truongcddaivietsaigon/posts/pfbid0test2" role="link">26 tháng 11, 2026 lúc 10:31</a>
              <div data-ad-rendering-role="story_message">Bài viết đã thả Yêu thích trên Facebook tiếng Việt.</div>
              <div role="toolbar" aria-label="Xem ai đã bày tỏ cảm xúc">
                <div role="button" aria-label="Yêu thích: 5 người"></div>
              </div>
              <div>
                <div role="button">Yêu thích</div>
                <div role="button">Bình luận</div>
                <div role="button">Chia sẻ</div>
              </div>
            </div>
          </div>
        </body>
      </html>`,
      'text/html',
    );

    const page = adapter.detectPage(viLoggedInDoc, 'https://www.facebook.com/truongcddaivietsaigon');
    expect(page.isSupportedFanpage).toBe(true);
    expect(page.pageName).toBe('Trường CĐ Đại Việt Sài Gòn');

    const scan = adapter.scanVisiblePosts(
      viLoggedInDoc,
      {
        canonicalUrl: 'https://www.facebook.com/truongcddaivietsaigon',
        pageSlug: 'truongcddaivietsaigon',
        pageName: page.pageName,
      },
      refNow,
      'Asia/Ho_Chi_Minh',
    );

    expect(scan.posts).toHaveLength(2);
    expect(scan.posts[0]?.reaction).toBe(ReactionType.NONE);
    expect(scan.posts[1]?.reaction).toBe(ReactionType.LOVE);

    const classified = scan.posts.map((raw) =>
      classifyDiscoveredPost({
        raw,
        fanpageId: 'fp_dv',
        fanpageName: page.pageName!,
        dateRange,
        referenceNowUtc: refNow,
      }),
    );
    expect(classified[0]?.status).toBe(PostStatus.PENDING_REVIEW);
    expect(classified[1]?.status).toBe(PostStatus.ALREADY_REACTED);
  });

  it('matches exact 2026 logged-in Vietnamese Comet DOM: aria-posinset without role=article, "Bày tỏ cảm xúc Thích..." button with numeric text, H2 page name, and set=pcb post ID', async () => {
    const parser = new DOMParser();
    const doc = parser.parseFromString(
      `<!doctype html>
      <html lang="vi">
        <head><title>(1) Facebook</title></head>
        <body>
          <div><h1>Thông báo</h1></div>
          <div role="main">
            <h2>Chi tiết</h2>
            <h2>Liên kết</h2>
            <h2>Bài viết</h2>
            <h2>Trường CĐ Đại Việt Sài Gòn</h2>

            <div aria-posinset="1">
              <div data-ad-rendering-role="profile_name">
                <a href="https://www.facebook.com/truongcddaivietsaigon?__cft__[0]=abc">Trường CĐ Đại Việt Sài Gòn</a>
              </div>
              <a href="https://www.facebook.com/photo/?fbid=1473261651577415&set=pcb.1473263894910524">27 tháng 11, 2026 lúc 09:52</a>
              <div data-ad-rendering-role="story_message">CHÀO MỪNG NGÀY VĂN HÓA VIỆT NAM 24/11 TẠI ĐẠI VIỆT SÀI GÒN!</div>
              <div role="button" aria-label="Bày tỏ cảm xúc Thích về bài viết của Trường CĐ Đại Việt Sài Gòn">
                <span data-ad-rendering-role="like_button">4</span>
              </div>
              <div role="button" aria-label="Bình luận về bài viết của Trường CĐ Đại Việt Sài Gòn, 2 bình luận">2</div>
              <div role="button" aria-label="Chia sẻ bài viết của Trường CĐ Đại Việt Sài Gòn"></div>
              <div role="button" aria-label="Thích: 3 người"></div>
              <div role="button" aria-label="Yêu thích: 1 người"></div>
            </div>

            <div aria-posinset="2">
              <div data-ad-rendering-role="profile_name">
                <a href="https://www.facebook.com/truongcddaivietsaigon?__cft__[0]=xyz">Trường CĐ Đại Việt Sài Gòn</a>
              </div>
              <a href="https://www.facebook.com/truongcddaivietsaigon/posts/pfbid0alreadyLove">26 tháng 11, 2026</a>
              <div data-ad-rendering-role="story_message">Bài viết đã thả cảm xúc Yêu thích.</div>
              <div role="button" aria-label="Gỡ cảm xúc Yêu thích về bài viết của Trường CĐ Đại Việt Sài Gòn">
                <span data-ad-rendering-role="like_button">10</span>
              </div>
            </div>
          </div>
        </body>
      </html>`,
      'text/html',
    );

    // Page name must resolve to "Trường CĐ Đại Việt Sài Gòn", NOT "Thông báo" or "(1) Facebook"
    const page = adapter.detectPage(doc, 'https://www.facebook.com/truongcddaivietsaigon');
    expect(page.isSupportedFanpage).toBe(true);
    expect(page.pageName).toBe('Trường CĐ Đại Việt Sài Gòn');

    const scan = adapter.scanVisiblePosts(
      doc,
      {
        canonicalUrl: 'https://www.facebook.com/truongcddaivietsaigon',
        pageSlug: 'truongcddaivietsaigon',
        pageName: page.pageName,
      },
      refNow,
      'Asia/Ho_Chi_Minh',
    );

    expect(scan.posts).toHaveLength(2);
    // Post 1: extracted pcb post ID + detected NONE (not UNKNOWN, not confused by "Yêu thích: 1 người")
    expect(scan.posts[0]?.facebookPostId).toBe('1473263894910524');
    expect(scan.posts[0]?.canonicalUrl).toBe(
      'https://www.facebook.com/truongcddaivietsaigon/posts/1473263894910524',
    );
    expect(scan.posts[0]?.reaction).toBe(ReactionType.NONE);

    // Post 2: detected LOVE ("Gỡ cảm xúc Yêu thích...") -> protected ALREADY_REACTED
    expect(scan.posts[1]?.reaction).toBe(ReactionType.LOVE);

    // Clicking Post 1's Like button updates aria-label -> verified LIKED
    const btn1 = doc.querySelector<HTMLElement>(
      '[aria-posinset="1"] [role="button"][aria-label*="Bày tỏ cảm xúc Thích"]',
    )!;
    btn1.addEventListener('click', () => {
      btn1.setAttribute(
        'aria-label',
        'Gỡ cảm xúc Thích về bài viết của Trường CĐ Đại Việt Sài Gòn',
      );
      btn1.querySelector('[data-ad-rendering-role="like_button"]')!.textContent = '5';
    });

    const likeResult = await adapter.confirmPostLike(
      doc,
      {
        facebookPostId: '1473263894910524',
        canonicalUrl: 'https://www.facebook.com/truongcddaivietsaigon/posts/1473263894910524',
        contentPreview: 'CHÀO MỪNG NGÀY VĂN HÓA VIỆT NAM 24/11 TẠI ĐẠI VIỆT SÀI GÒN!',
      },
      200,
      50,
    );
    expect(likeResult.verified).toBe(true);
    expect(likeResult.verifiedReaction).toBe(ReactionType.LIKE);
  });

  it('likes eligible posts (including permalink-less posts) in-place during scroll while preserving LOVE and out-of-range posts, and handles Photo Viewer sidebar DOM', async () => {
    const parser = new DOMParser();

    // 1. In-place auto-like during scroll before virtualization
    const feedDoc = parser.parseFromString(
      `<!doctype html>
      <html lang="vi">
        <body>
          <header data-ffa-session="authenticated"><button aria-label="Tài khoản">Acc</button></header>
          <div role="main">
            <div id="feed" data-ffa-end-of-feed="true">
              <!-- Post A: no permalink URL, in date range, unreacted -> MUST be liked in-place! -->
              <div aria-posinset="1">
                <div data-ad-rendering-role="profile_name">
                  <a href="https://www.facebook.com/truongcddaivietsaigon">Trường CĐ Đại Việt Sài Gòn</a>
                </div>
                <a href="?__cft__[0]=deferred">26 tháng 11, 2026 lúc 10:31</a>
                <div data-ad-rendering-role="story_message">Bài viết không có permalink sẵn trên feed.</div>
                <div role="button" aria-label="Bày tỏ cảm xúc Thích về bài viết của Trường CĐ Đại Việt Sài Gòn">
                  <span data-ad-rendering-role="like_button">7</span>
                </div>
              </div>
              <!-- Post B: already LOVE -> MUST NOT be clicked! -->
              <div aria-posinset="2">
                <div data-ad-rendering-role="profile_name">
                  <a href="https://www.facebook.com/truongcddaivietsaigon">Trường CĐ Đại Việt Sài Gòn</a>
                </div>
                <a href="https://www.facebook.com/truongcddaivietsaigon/posts/p_love_safe">25 tháng 11, 2026</a>
                <div data-ad-rendering-role="story_message">Bài đã thả Yêu thích cần giữ nguyên.</div>
                <div role="button" aria-label="Gỡ cảm xúc Yêu thích về bài viết của Trường CĐ Đại Việt Sài Gòn">
                  <span data-ad-rendering-role="like_button">12</span>
                </div>
              </div>
              <!-- Post C: out of date range -> MUST NOT be clicked! -->
              <div aria-posinset="3">
                <div data-ad-rendering-role="profile_name">
                  <a href="https://www.facebook.com/truongcddaivietsaigon">Trường CĐ Đại Việt Sài Gòn</a>
                </div>
                <a href="https://www.facebook.com/truongcddaivietsaigon/posts/p_old_skip">10 tháng 1, 2026</a>
                <div data-ad-rendering-role="story_message">Bài viết cũ ngoài khoảng thời gian.</div>
                <div role="button" aria-label="Bày tỏ cảm xúc Thích về bài viết của Trường CĐ Đại Việt Sài Gòn">
                  <span data-ad-rendering-role="like_button">2</span>
                </div>
              </div>
            </div>
          </div>
        </body>
      </html>`,
      'text/html',
    );

    const btnA = feedDoc.querySelector<HTMLElement>('[aria-posinset="1"] [role="button"]')!;
    btnA.addEventListener('click', () => {
      btnA.setAttribute('aria-label', 'Gỡ cảm xúc Thích về bài viết của Trường CĐ Đại Việt Sài Gòn');
    });

    let loveClicked = false;
    const btnB = feedDoc.querySelector<HTMLElement>('[aria-posinset="2"] [role="button"]')!;
    btnB.addEventListener('click', () => {
      loveClicked = true;
    });

    let oldClicked = false;
    const btnC = feedDoc.querySelector<HTMLElement>('[aria-posinset="3"] [role="button"]')!;
    btnC.addEventListener('click', () => {
      oldClicked = true;
    });

    const mockWin = { innerHeight: 800, scrollBy: () => {}, scrollTo: () => {} } as unknown as Window;
    const scanRes = await adapter.scanWithProgressiveScroll(
      feedDoc,
      mockWin,
      {
        canonicalUrl: 'https://www.facebook.com/truongcddaivietsaigon',
        pageSlug: 'truongcddaivietsaigon',
        pageName: 'Trường CĐ Đại Việt Sài Gòn',
      },
      {
        timezone: 'Asia/Ho_Chi_Minh',
        startUtc: dateRange.startUtc,
        endUtc: dateRange.endUtc,
        referenceNowUtc: refNow,
        autoLikeInPlace: true,
        actionDelayMs: 0,
        verifyLikeTimeoutMs: 50,
        initialWaitMs: 50,
        maxScrollSteps: 2,
        scrollDelayMs: 5,
      },
    );

    expect(loveClicked).toBe(false);
    expect(oldClicked).toBe(false);
    expect(scanRes.posts).toHaveLength(3);

    const classified = scanRes.posts.map((raw) =>
      classifyDiscoveredPost({
        raw,
        fanpageId: 'fp_dv',
        fanpageName: 'Trường CĐ Đại Việt Sài Gòn',
        dateRange,
        referenceNowUtc: refNow,
      }),
    );
    expect(classified[0]?.status).toBe(PostStatus.LIKED);
    expect(classified[0]?.previousReaction).toBe(ReactionType.NONE);
    expect(classified[0]?.reaction).toBe(ReactionType.LIKE);
    expect(classified[1]?.status).toBe(PostStatus.ALREADY_REACTED);
    expect(classified[2]?.status).toBe(PostStatus.OUT_OF_DATE_RANGE);

    // 2. Standalone Photo Viewer DOM (like_button in right sidebar outside [role="main"], [role="article"] are comments)
    const photoDoc = parser.parseFromString(
      `<!doctype html>
      <html lang="vi">
        <body>
          <header data-ffa-session="authenticated"><button aria-label="Tài khoản">Acc</button></header>
          <div role="main"><img src="https://scontent.example/photo.jpg" /></div>
          <div id="photo-sidebar">
            <div role="button" aria-label="Bày tỏ cảm xúc Thích về bài viết của Trường CĐ Đại Việt Sài Gòn">
              <span data-ad-rendering-role="like_button">9</span>
            </div>
            <div role="article">
              <div role="button" aria-label="Ẩn hoặc báo cáo bình luận này"></div>
              <div role="button" aria-label="Thích">Thích</div>
            </div>
          </div>
        </body>
      </html>`,
      'text/html',
    );

    const photoLikeBtn = photoDoc.querySelector<HTMLElement>('#photo-sidebar > [role="button"]')!;
    photoLikeBtn.addEventListener('click', () => {
      photoLikeBtn.setAttribute('aria-label', 'Gỡ cảm xúc Thích về bài viết của Trường CĐ Đại Việt Sài Gòn');
    });

    const photoRes = await adapter.confirmPostLike(
      photoDoc,
      {
        facebookPostId: '1474079881495592',
        canonicalUrl: 'https://www.facebook.com/photo?fbid=1474079881495592&set=a.415655000671424',
        currentUrl: 'https://www.facebook.com/photo?fbid=1474079881495592&set=a.415655000671424',
      },
      200,
      50,
    );
    expect(photoRes.verified).toBe(true);
    expect(photoRes.verifiedReaction).toBe(ReactionType.LIKE);
  });
});
