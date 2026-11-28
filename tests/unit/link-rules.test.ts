import { describe, expect, it } from 'vitest';
import {
  analyzeLinkBatch,
  extractLinksFromFileContent,
  isAllowedFacebookHostname,
  normalizeFacebookUrl,
} from '@/domain/rules/link-rules';
import { ErrorCode, LinkClassification } from '@/domain/enums';

describe('Link Rules (Validation, Normalization, Classification & Deduplication)', () => {
  it('allows only legitimate Facebook hostnames and rejects spoofed domains', () => {
    expect(isAllowedFacebookHostname('www.facebook.com')).toBe(true);
    expect(isAllowedFacebookHostname('facebook.com')).toBe(true);
    expect(isAllowedFacebookHostname('m.facebook.com')).toBe(true);
    expect(isAllowedFacebookHostname('web.facebook.com')).toBe(true);

    expect(isAllowedFacebookHostname('facebook.com.evil.example')).toBe(false);
    expect(isAllowedFacebookHostname('evil-facebook.com')).toBe(false);
    expect(isAllowedFacebookHostname('phishing.net')).toBe(false);
  });

  it('strips tracking params while preserving post identity params', () => {
    const res = normalizeFacebookUrl(
      'https://m.facebook.com/permalink.php?story_fbid=12345&id=67890&fbclid=IwAR123&utm_source=x&__cft__[0]=abc',
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.normalizedUrl).toBe(
        'https://www.facebook.com/permalink.php?id=67890&story_fbid=12345',
      );
    }
  });

  it('classifies Fanpage, Fanpage ID, Post, Photo, Video, Reel, Share and rejects Groups', () => {
    const input = [
      'https://www.facebook.com/techvietnam/',
      'https://www.facebook.com/profile.php?id=1000888999',
      'https://www.facebook.com/techvietnam/posts/99887766?fbclid=xyz',
      'https://www.facebook.com/photo.php?fbid=554433',
      'https://www.facebook.com/techvietnam/videos/776655',
      'https://www.facebook.com/reel/443322',
      'https://www.facebook.com/share/p/1AbCdEfG',
      'https://www.facebook.com/groups/somegroup',
      'https://facebook.com.attacker.io/techvietnam',
    ].join('\n');

    const batch = analyzeLinkBatch(input);
    expect(batch.entries).toHaveLength(9);

    expect(batch.entries[0]?.classification).toBe(LinkClassification.FANPAGE_URL);
    expect(batch.entries[0]?.isValid).toBe(true);

    expect(batch.entries[1]?.classification).toBe(LinkClassification.FANPAGE_ID_URL);
    expect(batch.entries[1]?.needsVerification).toBe(true);

    expect(batch.entries[2]?.classification).toBe(LinkClassification.POST_URL);
    expect(batch.entries[2]?.extractedPostId).toBe('99887766');

    expect(batch.entries[3]?.classification).toBe(LinkClassification.PHOTO_POST_URL);
    expect(batch.entries[4]?.classification).toBe(LinkClassification.VIDEO_POST_URL);
    expect(batch.entries[5]?.classification).toBe(LinkClassification.REEL_URL);
    expect(batch.entries[6]?.classification).toBe(LinkClassification.SHARE_URL);
    expect(batch.entries[6]?.needsVerification).toBe(true);

    expect(batch.entries[7]?.classification).toBe(LinkClassification.UNSUPPORTED);
    expect(batch.entries[7]?.isValid).toBe(false);
    expect(batch.entries[7]?.errorCode).toBe(ErrorCode.UNSUPPORTED_PAGE_TYPE);

    expect(batch.entries[8]?.classification).toBe(LinkClassification.INVALID);
    expect(batch.entries[8]?.isValid).toBe(false);
    expect(batch.entries[8]?.errorCode).toBe(ErrorCode.INVALID_URL);
  });

  it('detects duplicate URLs across mobile/web/trailing-slash/tracking-param variants', () => {
    const input = [
      '  https://www.facebook.com/pageA/  ',
      '',
      'https://m.facebook.com/pageA?fbclid=TRACKING',
      'https://web.facebook.com/pageA?utm_medium=social',
      'https://www.facebook.com/pageB',
    ].join('\n');

    const batch = analyzeLinkBatch(input);
    expect(batch.validEntries).toHaveLength(2);
    expect(batch.duplicateEntries).toHaveLength(2);
    expect(batch.invalidEntries).toHaveLength(0);
  });

  it('marks unknown multi-segment Facebook paths as UNKNOWN_NEEDS_REVIEW instead of valid', () => {
    const batch = analyzeLinkBatch('https://www.facebook.com/pageA/unknown/nested/path/123');
    expect(batch.validEntries).toHaveLength(0);
    expect(batch.entries[0]?.classification).toBe(LinkClassification.UNKNOWN_NEEDS_REVIEW);
    expect(batch.entries[0]?.needsVerification).toBe(true);
  });

  it('extracts links from TXT and CSV files cleanly', () => {
    const txt = '# comment\nhttps://www.facebook.com/page1\n\nhttps://www.facebook.com/page2\n';
    expect(extractLinksFromFileContent(txt, 'links.txt')).toEqual([
      'https://www.facebook.com/page1',
      'https://www.facebook.com/page2',
    ]);

    const csv = '\uFEFFName,URL\n"Page One","https://www.facebook.com/page1"\n"Page Two",https://www.facebook.com/page2\n';
    expect(extractLinksFromFileContent(csv, 'pages.csv')).toEqual([
      'https://www.facebook.com/page1',
      'https://www.facebook.com/page2',
    ]);
  });
});
