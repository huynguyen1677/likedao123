import type { FacebookPost } from '../entities';

/**
 * Computes deduplication key strictly following BR-05:
 * 1. Priority: facebookPostId
 * 2. Fallback: canonicalUrl
 * NEVER uses contentPreview as unique identifier.
 */
export function getPostDeduplicationKey(
  post: Pick<FacebookPost, 'facebookPostId' | 'canonicalUrl' | 'fanpageId'>,
): string | null {
  if (post.facebookPostId && post.facebookPostId.trim().length > 0) {
    return `fbid:${post.facebookPostId.trim()}`;
  }
  if (post.canonicalUrl && post.canonicalUrl.trim().length > 0) {
    return `url:${post.canonicalUrl.trim().toLowerCase()}`;
  }
  return null;
}

export function mergeUniquePosts(
  existingPosts: FacebookPost[],
  incomingPosts: FacebookPost[],
): {
  merged: FacebookPost[];
  added: FacebookPost[];
  duplicateCount: number;
} {
  const seenKeys = new Set<string>();
  const seenIds = new Set<string>();

  for (const post of existingPosts) {
    seenIds.add(post.id);
    const key = getPostDeduplicationKey(post);
    if (key) seenKeys.add(key);
  }

  const added: FacebookPost[] = [];
  let duplicateCount = 0;

  for (const candidate of incomingPosts) {
    if (seenIds.has(candidate.id)) {
      duplicateCount++;
      continue;
    }
    const key = getPostDeduplicationKey(candidate);
    if (key && seenKeys.has(key)) {
      duplicateCount++;
      continue;
    }
    if (key) seenKeys.add(key);
    seenIds.add(candidate.id);
    added.push(candidate);
  }

  return {
    merged: [...existingPosts, ...added],
    added,
    duplicateCount,
  };
}
