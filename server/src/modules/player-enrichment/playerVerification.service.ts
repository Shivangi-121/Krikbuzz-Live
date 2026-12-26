import type {
  EnrichmentVerificationStatus,
  GroundingCitation,
  ResearchedCaptainPayload,
} from './playerEnrichment.types';

const RELIABLE_DOMAIN_PATTERNS: ReadonlyArray<RegExp> = [
  /icc-cricket\.com$/i,
  /cricket\.com\.au$/i,
  /ecb\.co\.uk$/i,
  /cricket\.co\.za$/i,
  /nzc\.nz$/i,
  /bcci\.tv$/i,
  /srilankacricket\.lk$/i,
  /pcb\.com\.pk$/i,
  /espncricinfo\.com$/i,
  /cricbuzz\.com$/i,
  /wisden\.com$/i,
  /sportmonks\.com$/i,
  /wikimedia\.org$/i,
  /wikipedia\.org$/i,
];

function extractHost(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

export function isReliableCricketSource(url: string): boolean {
  const host = extractHost(url);
  if (!host) return false;
  return RELIABLE_DOMAIN_PATTERNS.some((pattern) => pattern.test(host));
}

export interface VerificationOutcome {
  status: EnrichmentVerificationStatus;
  reasons: string[];
  reliableSources: GroundingCitation[];
}

/**
 * Strictly verifies a researched captain payload before caching or displaying it.
 * Never trusts an ungrounded LLM response blindly.
 */
export function verifyCaptainResearch(
  payload: ResearchedCaptainPayload,
  validatedImageUrl: string | null
): VerificationOutcome {
  const reasons: string[] = [];

  if (!payload.fullName || payload.fullName.trim().length < 3) {
    return {
      status: 'UNAVAILABLE',
      reasons: ['missing_captain_name'],
      reliableSources: [],
    };
  }

  const allSources = payload.sources ?? [];
  const reliableSources = allSources.filter((s) => isReliableCricketSource(s.url));
  const uniqueHosts = new Set(
    reliableSources.map((s) => extractHost(s.url)).filter((h): h is string => Boolean(h))
  );

  if (uniqueHosts.size >= 2) {
    reasons.push('multiple_independent_reliable_sources');
  } else if (uniqueHosts.size === 1) {
    reasons.push('single_reliable_source');
  } else if (allSources.length > 0) {
    reasons.push('unrecognized_sources_only');
  } else {
    reasons.push('no_grounding_citations');
  }

  if (payload.designation !== 'UNKNOWN') {
    reasons.push(`designation_${payload.designation.toLowerCase()}`);
  }

  if (validatedImageUrl) {
    reasons.push('verified_image_url');
  } else {
    reasons.push('no_verified_image');
  }

  let status: EnrichmentVerificationStatus;
  if (uniqueHosts.size >= 2) {
    status = 'VERIFIED';
  } else if (uniqueHosts.size === 1) {
    status = 'PARTIAL';
  } else {
    status = 'UNVERIFIED';
  }

  return {
    status,
    reasons,
    reliableSources: reliableSources.length > 0 ? reliableSources : allSources,
  };
}
