export interface ImageValidationResult {
  valid: boolean;
  imageUrl: string | null;
  reason: string;
}

const DISALLOWED_HOST_PATTERNS: ReadonlyArray<RegExp> = [
  /encrypted-tbn\d*\.gstatic\.com/i,
  /images\.google\./i,
  /bing\.com\/th/i,
  /googleusercontent\.com\/.*thumbnail/i,
  /^data:/i,
];

const HTML_PAGE_EXTENSIONS = /\.(html?|php|aspx?|jsp)(\?.*)?$/i;

/**
 * Validates that a candidate portrait URL is:
 * - HTTPS only
 * - Not a search-result thumbnail or data URL
 * - Not obviously an HTML web page
 * - Actually serves an `image/*` content-type (when `verifyRemote` is true)
 */
export async function validatePlayerImageUrl(
  candidateUrl: string | null | undefined,
  options: { verifyRemote?: boolean; timeoutMs?: number } = {}
): Promise<ImageValidationResult> {
  if (!candidateUrl || !candidateUrl.trim()) {
    return { valid: false, imageUrl: null, reason: 'missing_url' };
  }

  const trimmed = candidateUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, imageUrl: null, reason: 'invalid_url' };
  }

  if (parsed.protocol !== 'https:') {
    return { valid: false, imageUrl: null, reason: 'non_https_url' };
  }

  if (DISALLOWED_HOST_PATTERNS.some((pattern) => pattern.test(trimmed))) {
    return { valid: false, imageUrl: null, reason: 'disallowed_thumbnail_source' };
  }

  if (HTML_PAGE_EXTENSIONS.test(parsed.pathname)) {
    return { valid: false, imageUrl: null, reason: 'webpage_not_image' };
  }

  if (options.verifyRemote === false) {
    return { valid: true, imageUrl: trimmed, reason: 'syntax_valid' };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? 5000);

  try {
    const res = await fetch(trimmed, {
      method: 'HEAD',
      redirect: 'follow',
      signal: controller.signal,
    });

    if (!res.ok) {
      return { valid: false, imageUrl: null, reason: `http_${res.status}` };
    }

    const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
    if (!contentType.startsWith('image/')) {
      return { valid: false, imageUrl: null, reason: 'non_image_content_type' };
    }

    return { valid: true, imageUrl: trimmed, reason: 'verified_image_header' };
  } catch {
    return { valid: false, imageUrl: null, reason: 'fetch_failed' };
  } finally {
    clearTimeout(timeout);
  }
}
