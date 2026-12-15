import { createCodeplantGameSdk, type CodeplantGameSdk } from "../sdk";
import type { GameProfileResponse } from "../types/playerProfile";

export const CODEPLANT_GAME_ID = "reactor-logic-foam-run";
export const CODEPLANT_DEFAULT_API_BASE_URL = "https://codeplant.co.za";
const SESSION_KEY = "reactor-logic.codeplant-launch-session";
const LAUNCH_FIELDS = ["codeplant_sdk_key", "codeplant_api_base", "codeplant_game_id", "codeplant_environment"];

interface LaunchSession {
  apiBaseUrl: string;
  gameId: string;
  authToken: string;
  userId?: string;
  expiresAt?: number;
}

export interface PlayerConnection {
  sdk: CodeplantGameSdk;
  profile: GameProfileResponse;
  userId: string;
  getAuthToken: () => string | null;
}

function trustedBase(value: unknown) {
  return typeof value === "string" &&
    value.replace(/\/+$/, "") === CODEPLANT_DEFAULT_API_BASE_URL;
}

export function parseLaunch(value: unknown): LaunchSession | null {
  if (!value || typeof value !== "object") return null;
  const { apiBaseUrl, gameId, authToken, userId, expiresAt } = value as Partial<LaunchSession>;
  if (!trustedBase(apiBaseUrl) || gameId !== CODEPLANT_GAME_ID ||
      typeof authToken !== "string" || !authToken.trim() ||
      (expiresAt !== undefined && (!Number.isFinite(expiresAt) || expiresAt <= Date.now()))) {
    return null;
  }
  return {
    apiBaseUrl: CODEPLANT_DEFAULT_API_BASE_URL, gameId, authToken, expiresAt,
    userId: typeof userId === "string" ? userId : undefined
  };
}

export function clearLaunch() {
  try { window.sessionStorage.removeItem(SESSION_KEY); } catch { /* storage disabled */ }
}

export function canRetryProfile() {
  try { return !!parseLaunch(JSON.parse(window.sessionStorage.getItem(SESSION_KEY) ?? "null")); }
  catch { return false; }
}

async function readLaunch(): Promise<LaunchSession | null> {
  const url = new URL(window.location.href);
  const key = url.searchParams.get("codeplant_sdk_key");
  const origin = url.searchParams.get("codeplant_api_base");
  const game = url.searchParams.get("codeplant_game_id");
  const launching = LAUNCH_FIELDS.some(field => url.searchParams.has(field));
  if (!launching) {
    // Only a reload resumes the current player. A new link starts a guest session.
    const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    if (navigation?.type !== "reload") {
      clearLaunch();
      return null;
    }
    try {
      const stored = parseLaunch(JSON.parse(window.sessionStorage.getItem(SESSION_KEY) ?? "null"));
      if (!stored) clearLaunch();
      return stored;
    } catch {
      clearLaunch();
      return null;
    }
  }
  clearLaunch();
  LAUNCH_FIELDS.forEach(field => url.searchParams.delete(field));
  window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  if (!key || (origin !== null && !trustedBase(origin)) ||
      (game !== null && game !== CODEPLANT_GAME_ID)) {
    throw new Error("Invalid launch settings.");
  }
  const response = await fetch(
    CODEPLANT_DEFAULT_API_BASE_URL + "/api/environments/launch/" + encodeURIComponent(key),
    { redirect: "error", referrerPolicy: "no-referrer", cache: "no-store", signal: AbortSignal.timeout(8000) }
  );
  if (!response.ok) throw new Error("Launch unavailable.");
  const session = parseLaunch((await response.json())?.sdk);
  if (!session) throw new Error("Invalid launch response.");
  try { window.sessionStorage.setItem(SESSION_KEY, JSON.stringify(session)); } catch { /* in-memory only */ }
  return session;
}

export async function connectPlayer(): Promise<PlayerConnection | null> {
  const launch = await readLaunch();
  if (!launch) return null;
  const getAuthToken = () => launch.expiresAt !== undefined && launch.expiresAt <= Date.now()
    ? null : launch.authToken;
  const sdk = createCodeplantGameSdk({
    apiBaseUrl: CODEPLANT_DEFAULT_API_BASE_URL,
    gameId: CODEPLANT_GAME_ID,
    getAuthToken,
    fetch: (input, init) => {
      if (!getAuthToken()) throw new Error("Session expired.");
      return fetch(input, {
        ...init, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(10000)
      });
    }
  });
  // Use the authenticated response as the authority for the local save namespace.
  const profile = await sdk.getGameProfile();
  const userId = profile.user?.id ?? (await sdk.getPlayerProfile()).user.id;
  if (!userId || typeof userId !== "string" || !Array.isArray(profile.aiCredits) ||
      (launch.userId && userId !== launch.userId) ||
      (profile.game !== null && profile.game?.gameId !== CODEPLANT_GAME_ID)) {
    clearLaunch();
    throw new Error("Unexpected player or game.");
  }
  return { sdk, profile, userId, getAuthToken };
}
