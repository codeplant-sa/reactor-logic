import { createCodeplantGameSdk, type CodeplantGameSdk } from "../sdk";

export const CODEPLANT_GAME_ID = "reactor-logic-foam-run";
export const CODEPLANT_DEFAULT_API_BASE_URL = "https://codeplant.co.za";

const LAUNCH_SESSION_STORAGE_KEY = "reactor-logic.codeplant-launch-session";
const CODEPLANT_QUERY_PARAMS = [
  "codeplant_sdk_key",
  "codeplant_api_base",
  "codeplant_game_id",
  "codeplant_environment"
];

interface CodeplantLaunchSession {
  apiBaseUrl: string;
  gameId: string;
  authToken: string;
  userId?: string;
  userEmail?: string;
  environmentSlug?: string;
  expiresAt?: number;
}

interface CodeplantLaunchExchangeResponse {
  sdk?: Partial<CodeplantLaunchSession>;
}

export interface CodeplantClient {
  sdk: CodeplantGameSdk;
  gameId: string;
  apiBaseUrl: string;
  launchedFromPlatform: boolean;
  getAuthToken: () => string | null;
}

let clientPromise: Promise<CodeplantClient> | null = null;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const normalizeBaseUrl = (value: string | null | undefined): string =>
  (value || CODEPLANT_DEFAULT_API_BASE_URL).replace(/\/+$/, "");

const readStoredToken = (): string | null => {
  try {
    return (
      window.localStorage.getItem("auth_token") ||
      window.localStorage.getItem("token")
    );
  } catch {
    return null;
  }
};

const readLaunchSession = (): CodeplantLaunchSession | null => {
  try {
    const raw = window.sessionStorage.getItem(LAUNCH_SESSION_STORAGE_KEY);
    if (!raw) return null;

    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return null;

    const { apiBaseUrl, gameId, authToken, expiresAt } = parsed;
    if (
      typeof apiBaseUrl !== "string" ||
      typeof gameId !== "string" ||
      typeof authToken !== "string" ||
      !authToken
    ) {
      return null;
    }

    if (typeof expiresAt === "number" && expiresAt <= Date.now()) {
      window.sessionStorage.removeItem(LAUNCH_SESSION_STORAGE_KEY);
      return null;
    }

    return {
      apiBaseUrl: normalizeBaseUrl(apiBaseUrl),
      gameId,
      authToken,
      userId: typeof parsed.userId === "string" ? parsed.userId : undefined,
      userEmail:
        typeof parsed.userEmail === "string" ? parsed.userEmail : undefined,
      environmentSlug:
        typeof parsed.environmentSlug === "string"
          ? parsed.environmentSlug
          : undefined,
      expiresAt: typeof expiresAt === "number" ? expiresAt : undefined
    };
  } catch {
    return null;
  }
};

const writeLaunchSession = (session: CodeplantLaunchSession): void => {
  try {
    window.sessionStorage.setItem(
      LAUNCH_SESSION_STORAGE_KEY,
      JSON.stringify(session)
    );
  } catch {
    // Session storage can be unavailable in locked-down embeds.
  }
};

const clearCodeplantLaunchParams = (): void => {
  try {
    const url = new URL(window.location.href);
    let changed = false;

    CODEPLANT_QUERY_PARAMS.forEach((key) => {
      if (url.searchParams.has(key)) {
        url.searchParams.delete(key);
        changed = true;
      }
    });

    if (changed) {
      window.history.replaceState(
        window.history.state,
        document.title,
        `${url.pathname}${url.search}${url.hash}`
      );
    }
  } catch {
    // URL cleanup is cosmetic; SDK initialization should continue without it.
  }
};

const exchangeLaunchKey = async (
  apiBaseUrl: string,
  launchKey: string
): Promise<CodeplantLaunchSession> => {
  const response = await fetch(
    `${apiBaseUrl}/api/environments/launch/${encodeURIComponent(launchKey)}`
  );
  const payload = (await response.json().catch(() => ({}))) as
    | CodeplantLaunchExchangeResponse
    | Record<string, unknown>;

  if (!response.ok) {
    const message =
      isRecord(payload) && typeof payload.error === "string"
        ? payload.error
        : "Could not initialize Codeplant SDK launch session.";
    throw new Error(message);
  }

  const sdk = isRecord(payload) && isRecord(payload.sdk) ? payload.sdk : {};
  if (
    typeof sdk.apiBaseUrl !== "string" ||
    typeof sdk.gameId !== "string" ||
    typeof sdk.authToken !== "string"
  ) {
    throw new Error("Codeplant SDK launch response was incomplete.");
  }

  return {
    apiBaseUrl: normalizeBaseUrl(sdk.apiBaseUrl),
    gameId: sdk.gameId,
    authToken: sdk.authToken,
    userId: typeof sdk.userId === "string" ? sdk.userId : undefined,
    userEmail: typeof sdk.userEmail === "string" ? sdk.userEmail : undefined,
    environmentSlug:
      typeof sdk.environmentSlug === "string"
        ? sdk.environmentSlug
        : undefined,
    expiresAt: typeof sdk.expiresAt === "number" ? sdk.expiresAt : undefined
  };
};

export const getCodeplantClient = async (): Promise<CodeplantClient> => {
  if (clientPromise) {
    return clientPromise;
  }

  clientPromise = (async () => {
    const params = new URLSearchParams(window.location.search);
    const launchKey = params.get("codeplant_sdk_key");
    const queryApiBaseUrl = normalizeBaseUrl(params.get("codeplant_api_base"));
    const queryGameId = params.get("codeplant_game_id") || CODEPLANT_GAME_ID;
    let launchSession = readLaunchSession();
    let launchedFromPlatform = Boolean(launchSession);

    if (launchKey) {
      try {
        launchSession = await exchangeLaunchKey(queryApiBaseUrl, launchKey);
        writeLaunchSession(launchSession);
        launchedFromPlatform = true;
        clearCodeplantLaunchParams();
      } catch (error) {
        console.warn("Codeplant launch exchange failed", error);
      }
    }

    const apiBaseUrl = normalizeBaseUrl(
      launchSession?.apiBaseUrl || queryApiBaseUrl
    );
    const gameId = launchSession?.gameId || queryGameId;
    const getAuthToken = () => launchSession?.authToken || readStoredToken();
    const sdk = createCodeplantGameSdk({
      apiBaseUrl,
      gameId,
      userId: launchSession?.userId,
      getAuthToken
    });

    return {
      sdk,
      gameId,
      apiBaseUrl,
      launchedFromPlatform,
      getAuthToken
    };
  })();

  return clientPromise;
};
