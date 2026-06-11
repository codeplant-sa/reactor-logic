import type {
  AICreditBalance,
  AIUsageEvent,
  AIUsageResponse,
  AITokenUsageSummary,
  GameProfileResponse,
  PlayerGameProfile,
  PlayerProfile,
  PlayerProfileResponse,
  PlayerRound,
  PlayerRoundStatus,
  PublicUserProfile,
  RecordAIUsageInput,
  RecordAIUsageResponse,
  RoundResponse,
  RoundsResponse,
  StartRoundInput,
  UpdateGameProfileInput,
  UpdatePlayerProfileInput,
  UpdateRoundInput,
} from "../types/playerProfile";

type QueryValue = string | number | boolean | undefined | null;
type QueryParams = Record<string, QueryValue>;
type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
type MaybePromise<T> = T | Promise<T>;

export type CodeplantAuthTokenProvider = () => MaybePromise<string | null | undefined>;
export type CodeplantHeadersProvider = HeadersInit | (() => MaybePromise<HeadersInit>);

export interface CodeplantGameSdkOptions {
  apiBaseUrl?: string;
  gameId?: string;
  userId?: string;
  getAuthToken?: CodeplantAuthTokenProvider;
  headers?: CodeplantHeadersProvider;
  fetch?: FetchLike;
}

export interface CodeplantSdkRequestOptions {
  userId?: string;
  idempotencyKey?: string;
}

export type CodeplantUpdateGameProfileInput = UpdateGameProfileInput & {
  gameId?: string;
};

export type CodeplantStartRoundInput = Omit<StartRoundInput, "gameId"> & {
  gameId?: string;
};

export type CodeplantRoundCompletionInput = Omit<UpdateRoundInput, "status"> & {
  status?: PlayerRoundStatus;
};

export interface CodeplantAIUsageSource {
  inputTokens?: number;
  input_tokens?: number;
  promptTokens?: number;
  prompt_tokens?: number;
  outputTokens?: number;
  output_tokens?: number;
  completionTokens?: number;
  completion_tokens?: number;
  totalTokens?: number;
  total_tokens?: number;
  tokens?: number;
  cachedTokens?: number;
  cached_tokens?: number;
  reasoningTokens?: number;
  reasoning_tokens?: number;
  prompt_tokens_details?: Record<string, unknown>;
  completion_tokens_details?: Record<string, unknown>;
  [key: string]: unknown;
}

export type CodeplantRecordAIUsageInput = Omit<RecordAIUsageInput, "gameId"> & {
  gameId?: string;
  usage?: CodeplantAIUsageSource;
};

export type CodeplantRecordOpenAIUsageContext = Omit<
  CodeplantRecordAIUsageInput,
  | "usage"
  | "inputTokens"
  | "outputTokens"
  | "promptTokens"
  | "completionTokens"
  | "totalTokens"
  | "cachedTokens"
  | "reasoningTokens"
>;

export interface CodeplantRoundFilters {
  userId?: string;
  gameId?: string;
  status?: PlayerRoundStatus;
  limit?: number;
}

export interface CodeplantAIUsageFilters {
  userId?: string;
  gameId?: string;
  roundId?: string;
  limit?: number;
}

export interface CodeplantAICreditSummary {
  activeCredits: number;
  totalTokens: number;
  usedTokens: number;
  remainingTokens: number;
  balances: AICreditBalance[];
}

export type CodeplantProfileChangeEvent =
  | {
      type: "player";
      user: PublicUserProfile;
      player: PlayerProfile;
      aiCredits: AICreditBalance[];
      response: PlayerProfileResponse;
    }
  | {
      type: "game";
      game: PlayerGameProfile | null;
      player?: PlayerProfile;
      aiCredits: AICreditBalance[];
      response: GameProfileResponse;
    }
  | {
      type: "round";
      round: PlayerRound;
      game?: PlayerGameProfile;
      aiCredits: AICreditBalance[];
      response: RoundResponse;
    }
  | {
      type: "ai-usage";
      duplicate: boolean;
      event: AIUsageEvent;
      game: PlayerGameProfile;
      round?: PlayerRound;
      aiUsage?: AITokenUsageSummary;
      aiCredits: AICreditBalance[];
      response: RecordAIUsageResponse;
    };

export type CodeplantProfileChangeListener = (event: CodeplantProfileChangeEvent) => void;

type JsonRequestOptions = {
  method?: "GET" | "POST" | "PUT" | "PATCH";
  query?: QueryParams;
  body?: unknown;
  userId?: string;
  idempotencyKey?: string;
};

type NormalizedUsage = {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  cachedTokens?: number;
  reasoningTokens?: number;
};

export class CodeplantGameSdkApiError extends Error {
  status: number;
  details: unknown;

  constructor(status: number, message: string, details: unknown) {
    super(message);
    this.name = "CodeplantGameSdkApiError";
    this.status = status;
    this.details = details;
  }
}

export class CodeplantGameSdk {
  private readonly apiBaseUrl?: string;
  private readonly defaultGameId?: string;
  private readonly defaultUserId?: string;
  private readonly getAuthToken: CodeplantAuthTokenProvider;
  private readonly headers?: CodeplantHeadersProvider;
  private readonly fetchImpl?: FetchLike;
  private readonly listeners = new Set<CodeplantProfileChangeListener>();

  constructor(options: CodeplantGameSdkOptions = {}) {
    this.apiBaseUrl = options.apiBaseUrl?.replace(/\/+$/, "");
    this.defaultGameId = options.gameId;
    this.defaultUserId = options.userId;
    this.getAuthToken = options.getAuthToken || getCodeplantStoredAuthToken;
    this.headers = options.headers;
    this.fetchImpl = options.fetch;
  }

  onProfileChange(listener: CodeplantProfileChangeListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getPlayerProfile(options: CodeplantSdkRequestOptions = {}): Promise<PlayerProfileResponse> {
    return this.request<PlayerProfileResponse>("/api/profile/player", {
      userId: options.userId,
    });
  }

  async updatePlayerProfile(
    input: UpdatePlayerProfileInput,
    options: CodeplantSdkRequestOptions = {},
  ): Promise<PlayerProfileResponse> {
    const response = await this.request<PlayerProfileResponse>("/api/profile/player", {
      method: "PATCH",
      userId: options.userId,
      body: input,
    });

    this.emitProfileChange({
      type: "player",
      user: response.user,
      player: response.player,
      aiCredits: response.aiCredits,
      response,
    });

    return response;
  }

  getGameProfile(gameId?: string, options: CodeplantSdkRequestOptions = {}): Promise<GameProfileResponse> {
    const resolvedGameId = this.resolveGameId(gameId);
    return this.request<GameProfileResponse>(`/api/profile/games/${encodeURIComponent(resolvedGameId)}`, {
      userId: options.userId,
    });
  }

  async updateGameProfile(
    input: CodeplantUpdateGameProfileInput,
    options: CodeplantSdkRequestOptions = {},
  ): Promise<GameProfileResponse> {
    const gameId = this.resolveGameId(input.gameId);
    const response = await this.request<GameProfileResponse>(`/api/profile/games/${encodeURIComponent(gameId)}`, {
      method: "PATCH",
      userId: options.userId,
      body: {
        state: input.state,
        metadata: input.metadata,
        achievements: input.achievements,
        highScore: input.highScore,
      },
    });

    this.emitProfileChange({
      type: "game",
      game: response.game,
      player: response.player,
      aiCredits: response.aiCredits,
      response,
    });

    return response;
  }

  listRounds(filters: CodeplantRoundFilters = {}): Promise<RoundsResponse> {
    return this.request<RoundsResponse>("/api/profile/rounds", {
      userId: filters.userId,
      query: {
        gameId: filters.gameId || this.defaultGameId,
        status: filters.status,
        limit: filters.limit,
      },
    });
  }

  async startRound(
    input: CodeplantStartRoundInput = {},
    options: CodeplantSdkRequestOptions = {},
  ): Promise<RoundResponse> {
    const gameId = this.resolveGameId(input.gameId);
    const response = await this.request<RoundResponse>("/api/profile/rounds", {
      method: "POST",
      userId: options.userId,
      body: {
        ...input,
        gameId,
      },
    });

    this.emitProfileChange({
      type: "round",
      round: response.round,
      game: response.game,
      aiCredits: response.aiCredits,
      response,
    });

    return response;
  }

  getRound(roundId: string, options: CodeplantSdkRequestOptions = {}): Promise<RoundResponse> {
    return this.request<RoundResponse>(`/api/profile/rounds/${encodeURIComponent(roundId)}`, {
      userId: options.userId,
    });
  }

  async updateRound(
    roundId: string,
    input: UpdateRoundInput,
    options: CodeplantSdkRequestOptions = {},
  ): Promise<RoundResponse> {
    const response = await this.request<RoundResponse>(`/api/profile/rounds/${encodeURIComponent(roundId)}`, {
      method: "PATCH",
      userId: options.userId,
      body: input,
    });

    this.emitProfileChange({
      type: "round",
      round: response.round,
      game: response.game,
      aiCredits: response.aiCredits,
      response,
    });

    return response;
  }

  finishRound(
    roundId: string,
    input: CodeplantRoundCompletionInput = {},
    options: CodeplantSdkRequestOptions = {},
  ): Promise<RoundResponse> {
    return this.updateRound(roundId, {
      ...input,
      status: input.status || "completed",
      endedAt: input.endedAt || Date.now(),
    }, options);
  }

  abandonRound(
    roundId: string,
    input: Omit<CodeplantRoundCompletionInput, "status"> = {},
    options: CodeplantSdkRequestOptions = {},
  ): Promise<RoundResponse> {
    return this.updateRound(roundId, {
      ...input,
      status: "abandoned",
      endedAt: input.endedAt || Date.now(),
    }, options);
  }

  failRound(
    roundId: string,
    input: Omit<CodeplantRoundCompletionInput, "status"> = {},
    options: CodeplantSdkRequestOptions = {},
  ): Promise<RoundResponse> {
    return this.updateRound(roundId, {
      ...input,
      status: "failed",
      endedAt: input.endedAt || Date.now(),
    }, options);
  }

  getAIUsage(filters: CodeplantAIUsageFilters = {}): Promise<AIUsageResponse> {
    return this.request<AIUsageResponse>("/api/profile/ai-usage", {
      userId: filters.userId,
      query: {
        gameId: filters.gameId || this.defaultGameId,
        roundId: filters.roundId,
        limit: filters.limit,
      },
    });
  }

  async recordAIUsage(
    input: CodeplantRecordAIUsageInput,
    options: CodeplantSdkRequestOptions = {},
  ): Promise<RecordAIUsageResponse> {
    const gameId = this.resolveGameId(input.gameId);
    const usage = normalizeUsage(input.usage || input);
    const eventId = input.eventId || options.idempotencyKey || createCodeplantIdempotencyKey("ai-usage");

    const body: RecordAIUsageInput = {
      gameId,
      roundId: input.roundId,
      eventId,
      tokenId: input.tokenId,
      operation: input.operation,
      model: input.model,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      totalTokens: usage.totalTokens,
      cachedTokens: usage.cachedTokens,
      reasoningTokens: usage.reasoningTokens,
      metadata: input.metadata,
    };

    const response = await this.request<RecordAIUsageResponse>("/api/profile/ai-usage", {
      method: "POST",
      userId: options.userId,
      idempotencyKey: eventId,
      body,
    });

    this.emitProfileChange({
      type: "ai-usage",
      duplicate: response.duplicate,
      event: response.event,
      game: response.game,
      round: response.round,
      aiUsage: response.aiUsage,
      aiCredits: response.aiCredits,
      response,
    });

    return response;
  }

  recordOpenAIUsage(
    usage: CodeplantAIUsageSource,
    context: CodeplantRecordOpenAIUsageContext = {},
    options: CodeplantSdkRequestOptions = {},
  ): Promise<RecordAIUsageResponse> {
    return this.recordAIUsage({
      ...context,
      usage,
    }, options);
  }

  async getAICreditSummary(options: CodeplantSdkRequestOptions = {}): Promise<CodeplantAICreditSummary> {
    const response = await this.getPlayerProfile(options);
    return summarizeAICredits(response.aiCredits);
  }

  async withRound<T>(
    input: CodeplantStartRoundInput,
    handler: (round: PlayerRound, sdk: CodeplantGameSdk) => MaybePromise<T>,
    finish?: CodeplantRoundCompletionInput | ((value: T) => CodeplantRoundCompletionInput),
    options: CodeplantSdkRequestOptions = {},
  ): Promise<{ value: T; round: PlayerRound; game?: PlayerGameProfile; aiCredits: AICreditBalance[] }> {
    const started = await this.startRound(input, options);

    try {
      const value = await handler(started.round, this);
      const completion = typeof finish === "function" ? finish(value) : finish;
      const completed = await this.finishRound(started.round.id, completion || {}, options);

      return {
        value,
        round: completed.round,
        game: completed.game,
        aiCredits: completed.aiCredits,
      };
    } catch (error) {
      await this.failRound(started.round.id, {}, options).catch(() => undefined);
      throw error;
    }
  }

  private resolveGameId(gameId?: string): string {
    const resolved = gameId || this.defaultGameId;
    if (!resolved) {
      throw new Error("Codeplant gameId is required. Pass it to createCodeplantGameSdk({ gameId }) or to this call.");
    }

    return resolved;
  }

  private async request<T>(path: string, options: JsonRequestOptions = {}): Promise<T> {
    const headers = new Headers();
    const configuredHeaders = await this.resolveHeaders();
    applyHeaders(headers, configuredHeaders);

    if (options.body !== undefined && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }

    const authToken = await this.getAuthToken();
    if (authToken) {
      headers.set("Authorization", authToken.startsWith("Bearer ") ? authToken : `Bearer ${authToken}`);
    }

    if (options.idempotencyKey) {
      headers.set("Idempotency-Key", options.idempotencyKey);
    }

    const response = await this.fetch(path, {
      method: options.method || "GET",
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      query: {
        ...options.query,
        id: options.userId || this.defaultUserId,
      },
    });

    const text = await response.text();
    const data = parseJson(text);

    if (!response.ok) {
      const message = isRecord(data) && typeof data.error === "string"
        ? data.error
        : `Codeplant profile request failed with ${response.status}`;
      throw new CodeplantGameSdkApiError(response.status, message, data);
    }

    return data as T;
  }

  private fetch(path: string, options: RequestInit & { query?: QueryParams }): Promise<Response> {
    const fetchImpl = this.fetchImpl || defaultFetch();
    const { query, ...init } = options;
    const url = this.buildUrl(path, query);

    return fetchImpl(url, init);
  }

  private buildUrl(path: string, query: QueryParams = {}): string {
    const baseUrl = this.apiBaseUrl || browserOrigin();
    if (!baseUrl) {
      throw new Error("Codeplant apiBaseUrl is required outside the browser.");
    }

    const url = new URL(path, baseUrl);
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null) {
        url.searchParams.set(key, String(value));
      }
    }

    return this.apiBaseUrl ? url.toString() : `${url.pathname}${url.search}`;
  }

  private async resolveHeaders(): Promise<HeadersInit | undefined> {
    if (!this.headers) return undefined;
    return typeof this.headers === "function" ? this.headers() : this.headers;
  }

  private emitProfileChange(event: CodeplantProfileChangeEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch (error) {
        console.error("Codeplant profile change listener failed", error);
      }
    }
  }
}

export function createCodeplantGameSdk(options: CodeplantGameSdkOptions = {}): CodeplantGameSdk {
  return new CodeplantGameSdk(options);
}

export function getCodeplantStoredAuthToken(): string | null {
  try {
    if (typeof globalThis.localStorage === "undefined") return null;
    return globalThis.localStorage.getItem("auth_token") || globalThis.localStorage.getItem("token");
  } catch {
    return null;
  }
}

export function createCodeplantIdempotencyKey(prefix = "event"): string {
  const normalizedPrefix = prefix.trim() || "event";

  if (typeof globalThis.crypto?.randomUUID === "function") {
    return `${normalizedPrefix}:${globalThis.crypto.randomUUID()}`;
  }

  return `${normalizedPrefix}:${Date.now().toString(36)}:${Math.random().toString(36).slice(2)}`;
}

export function summarizeAICredits(aiCredits: AICreditBalance[]): CodeplantAICreditSummary {
  return {
    activeCredits: aiCredits.filter((credit) => credit.isActive && credit.remainingTokens > 0).length,
    totalTokens: aiCredits.reduce((total, credit) => total + credit.totalTokens, 0),
    usedTokens: aiCredits.reduce((total, credit) => total + credit.usedTokens, 0),
    remainingTokens: aiCredits.reduce((total, credit) => total + credit.remainingTokens, 0),
    balances: aiCredits,
  };
}

function normalizeUsage(source: CodeplantAIUsageSource): NormalizedUsage {
  const inputTokens = usageNumber(source, ["inputTokens", "input_tokens", "promptTokens", "prompt_tokens"]) || 0;
  const outputTokens = usageNumber(source, ["outputTokens", "output_tokens", "completionTokens", "completion_tokens"]) || 0;
  const explicitTotalTokens = usageNumber(source, ["totalTokens", "total_tokens", "tokens"]);
  const promptDetails = isRecord(source.prompt_tokens_details) ? source.prompt_tokens_details : undefined;
  const completionDetails = isRecord(source.completion_tokens_details) ? source.completion_tokens_details : undefined;

  const totalTokens = Math.max(explicitTotalTokens || 0, inputTokens + outputTokens);
  if (totalTokens <= 0) {
    throw new Error("AI usage must include a positive token count.");
  }

  return {
    inputTokens,
    outputTokens,
    totalTokens,
    cachedTokens: usageNumber(source, ["cachedTokens", "cached_tokens"]) ||
      (promptDetails ? usageNumber(promptDetails, ["cachedTokens", "cached_tokens"]) : undefined),
    reasoningTokens: usageNumber(source, ["reasoningTokens", "reasoning_tokens"]) ||
      (completionDetails ? usageNumber(completionDetails, ["reasoningTokens", "reasoning_tokens"]) : undefined),
  };
}

function usageNumber(source: Record<string, unknown>, keys: string[]): number | undefined {
  for (const key of keys) {
    const value = source[key];
    if (typeof value === "number" && Number.isFinite(value)) {
      return Math.max(0, Math.round(value));
    }
  }

  return undefined;
}

function applyHeaders(target: Headers, source?: HeadersInit): void {
  if (!source) return;
  new Headers(source).forEach((value, key) => target.set(key, value));
}

function parseJson(text: string): unknown {
  if (!text) return null;

  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function defaultFetch(): FetchLike {
  if (typeof globalThis.fetch !== "function") {
    throw new Error("Codeplant SDK requires a fetch implementation.");
  }

  return globalThis.fetch.bind(globalThis);
}

function browserOrigin(): string {
  if (typeof globalThis.location === "undefined") return "";
  return globalThis.location.origin;
}
