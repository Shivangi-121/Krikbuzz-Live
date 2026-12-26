export type CaptainDesignationType = 'PERMANENT' | 'MATCH_SPECIFIC' | 'STAND_IN' | 'UNKNOWN';

export type EnrichmentVerificationStatus = 'VERIFIED' | 'PARTIAL' | 'UNVERIFIED' | 'UNAVAILABLE';

export interface GroundingCitation {
  title: string;
  url: string;
}

export interface ResearchedCaptainPayload {
  fullName: string | null;
  designation: CaptainDesignationType;
  playingRole: string | null;
  battingStyle: string | null;
  bowlingStyle: string | null;
  profileSummary: string | null;
  profileSourceUrl: string | null;
  imageUrl: string | null;
  imageSourceUrl: string | null;
  evidenceSummary: string | null;
  sources: GroundingCitation[];
}

export interface EnrichedTeamCaptain {
  teamId: string;
  teamName: string;
  captain: {
    playerId: string;
    name: string;
    designation: CaptainDesignationType;
    playingRole: string | null;
    battingStyle: string | null;
    bowlingStyle: string | null;
    profileSummary: string | null;
    imageUrl: string | null;
    imageSourceUrl: string | null;
  } | null;
  verificationStatus: EnrichmentVerificationStatus;
  confidenceReasons: string[];
  sources: GroundingCitation[];
  lastVerifiedAt: string;
}

export interface MatchPlayerEnrichmentDTO {
  matchId: string;
  title: string;
  provider: 'groq_browser_search' | 'gemini_google_search';
  model: string | null;
  searchGroundingUsed: boolean;
  teams: EnrichedTeamCaptain[];
  cached: boolean;
  expiresAt: string;
  lastVerifiedAt: string;
}
