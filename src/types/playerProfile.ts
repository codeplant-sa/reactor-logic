export type PlayerRoundStatus = "started" | "completed" | "abandoned" | "failed";

export interface AITokenUsageSummary {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  requests: number;
}

export interface AIUsageEvent {
  id: string;
  userId: string;
  gameId: string;
  roundId?: string;
  tokenId?: string;
  operation?: string;
  model?: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  cachedTokens?: number;
  reasoningTokens?: number;
  createdAt: number;
  metadata?: Record<string, unknown>;
}

export interface PlayerRound {
  id: string;
  gameId: string;
  status: PlayerRoundStatus;
  startedAt: number;
  updatedAt: number;
  endedAt?: number;
  durationMs?: number;
  score?: number;
  result?: string;
  aiUsage: AITokenUsageSummary;
  aiUsageEventIds: string[];
  metadata?: Record<string, unknown>;
  state?: Record<string, unknown>;
}

export interface PlayerGameProfile {
  gameId: string;
  createdAt: number;
  updatedAt: number;
  lastPlayedAt: number;
  roundsStarted: number;
  roundsCompleted: number;
  highScore?: number;
  aiUsage: AITokenUsageSummary;
  state?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
  achievements?: string[];
}

export interface PlayerProfile {
  version: number;
  createdAt: number;
  updatedAt: number;
  displayName?: string;
  avatarUrl?: string;
  metadata?: Record<string, unknown>;
  aiUsage: AITokenUsageSummary;
  games: Record<string, PlayerGameProfile>;
  rounds: Record<string, PlayerRound>;
  recentAIUsageEvents: AIUsageEvent[];
}

export interface AICreditBalance {
  tokenId: string;
  name: string;
  totalTokens: number;
  usedTokens: number;
  remainingTokens: number;
  expiresAt: number;
  isActive: boolean;
}

export interface PublicUserProfile {
  id: string;
  email?: string;
  name?: string;
  picture?: string;
  createdAt?: number;
  lastLogin?: number;
  player?: PlayerProfile;
  tokens?: Array<Record<string, unknown>>;
  [key: string]: unknown;
}

export interface PlayerProfileResponse {
  user: PublicUserProfile;
  player: PlayerProfile;
  aiCredits: AICreditBalance[];
}

export interface GameProfileResponse {
  user?: PublicUserProfile;
  player?: PlayerProfile;
  game: PlayerGameProfile | null;
  aiCredits: AICreditBalance[];
}

export interface RoundsResponse {
  rounds: PlayerRound[];
  aiCredits: AICreditBalance[];
}

export interface RoundResponse {
  user?: PublicUserProfile;
  round: PlayerRound;
  game?: PlayerGameProfile;
  aiCredits: AICreditBalance[];
}

export interface AIUsageResponse {
  aiUsage: AITokenUsageSummary;
  game?: PlayerGameProfile | null;
  round?: PlayerRound | null;
  events: AIUsageEvent[];
  aiCredits: AICreditBalance[];
}

export interface RecordAIUsageResponse {
  user: PublicUserProfile;
  duplicate: boolean;
  event: AIUsageEvent;
  game: PlayerGameProfile;
  round?: PlayerRound;
  aiUsage?: AITokenUsageSummary;
  aiCredits: AICreditBalance[];
}

export interface UpdatePlayerProfileInput {
  displayName?: string;
  avatarUrl?: string;
  metadata?: Record<string, unknown>;
}

export interface UpdateGameProfileInput {
  state?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
  achievements?: string[];
  highScore?: number;
}

export interface StartRoundInput {
  gameId: string;
  roundId?: string;
  status?: PlayerRoundStatus;
  startedAt?: number;
  endedAt?: number;
  score?: number;
  result?: string;
  metadata?: Record<string, unknown>;
  state?: Record<string, unknown>;
}

export type UpdateRoundInput = Partial<Omit<StartRoundInput, "gameId" | "roundId">>;

export interface RecordAIUsageInput {
  gameId: string;
  roundId?: string;
  eventId?: string;
  tokenId?: string;
  operation?: string;
  model?: string;
  inputTokens?: number;
  outputTokens?: number;
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  cachedTokens?: number;
  reasoningTokens?: number;
  metadata?: Record<string, unknown>;
}
