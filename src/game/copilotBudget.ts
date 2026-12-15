// Pages-only module. Never store credentials, questions, or model output in D1.
import { CODEPLANT_DEFAULT_API_BASE_URL, CODEPLANT_GAME_ID } from "../lib/codeplant";
import { createCodeplantGameSdk, type CodeplantGameSdk } from "../sdk";
import type { RecordAIUsageInput } from "../types/playerProfile";
import type { CopilotMode } from "./copilot";

interface Statement {
  bind(...args: (string | number | null)[]): Statement;
  first<T>(): Promise<T | null>;
  run(): Promise<unknown>;
}

export interface BudgetDatabase {
  prepare(sql: string): Statement;
}

export interface ModelUsage {
  model: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  cachedTokens?: number;
  reasoningTokens?: number;
}

const digest = async (value: string) => {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
};

const finish = (db: BudgetDatabase, eventId: string, status: "failed" | "settled") =>
  db.prepare("UPDATE copilot_calls SET status = ?, finished_at = ?, usage_json = NULL WHERE event_id = ?")
    .bind(status, Date.now(), eventId).run();

const report = async (db: BudgetDatabase, sdk: CodeplantGameSdk, userId: string, usage: RecordAIUsageInput) => {
  // A network failure leaves a durable, retryable report with the same event ID.
  const receipt = await sdk.recordAIUsage(usage);
  if (!receipt.event?.id || receipt.event.userId !== userId ||
      receipt.event.gameId !== CODEPLANT_GAME_ID || receipt.event.totalTokens !== usage.totalTokens ||
      !Array.isArray(receipt.aiCredits)) {
    throw new Error("Missing or mismatched usage receipt");
  }
  await finish(db, usage.eventId!, "settled");
  return receipt.aiCredits;
};

export async function reserveCall(
  db: BudgetDatabase,
  request: Request,
  dailyLimit: number,
  tokenBudget: number,
  mode: CopilotMode
) {
  const authorization = request.headers.get("Authorization");
  const requestId = request.headers.get("Idempotency-Key");
  if (
    !authorization || !/^Bearer [^\s,]{1,8192}$/.test(authorization) ||
    !requestId || !/^[\w-]{16,96}$/.test(requestId) ||
    !Number.isSafeInteger(dailyLimit) || dailyLimit <= 0
  ) return null;

  const sdk = createCodeplantGameSdk({
    gameId: CODEPLANT_GAME_ID,
    apiBaseUrl: CODEPLANT_DEFAULT_API_BASE_URL,
    getAuthToken: () => authorization,
    fetch: (url, init) => fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(5000) })
  });

  const started = Date.now();
  const { user, aiCredits } = await sdk.getPlayerProfile();
  if (typeof user?.id !== "string" || !user.id || !Array.isArray(aiCredits)) return null;

  const account = await digest(user.id);
  const eventId = await digest(JSON.stringify([user.id, requestId]));
  const pending = await db.prepare(
    "SELECT usage_json FROM copilot_calls WHERE account = ? AND status = 'report'"
  ).bind(account).first<{ usage_json: string }>();
  if (pending) {
    await report(db, sdk, user.id, JSON.parse(pending.usage_json));
    return null; // The balance fetched above is now stale.
  }

  const balance = aiCredits.reduce((sum, credit) => {
    if (credit.isActive !== true || !Number.isSafeInteger(credit.expiresAt) ||
        (credit.expiresAt !== 0 && credit.expiresAt <= Date.now()) ||
        !Number.isSafeInteger(credit.remainingTokens) || credit.remainingTokens <= 0) return sum;
    return sum + credit.remainingTokens;
  }, 0);
  if (!Number.isSafeInteger(balance) || balance < tokenBudget) return null;

  // D1 serializes this check and insert. An overlapping profile read must never
  // reuse credits that were spent while that read was in flight.
  const day = new Date().toISOString().slice(0, 10);
  const claimed = await db.prepare(`
    INSERT OR IGNORE INTO copilot_calls (event_id, account, day, status)
    SELECT ?, ?, ?, 'running'
    WHERE (SELECT COUNT(*) FROM copilot_calls WHERE day = ?) < ?
      AND NOT EXISTS (
        SELECT 1 FROM copilot_calls WHERE account = ?
        AND (finished_at IS NULL OR finished_at >= ?)
      )
    RETURNING event_id
  `).bind(eventId, account, day, day, dailyLimit, account, started).first();
  if (!claimed) return null;

  return {
    failed: () => finish(db, eventId, "failed"),
    settle: async (usage: ModelUsage | undefined) => {
      if (!usage) {
        // Leave this account locked until an operator can reconcile unmetered work.
        await db.prepare("UPDATE copilot_calls SET status = 'unknown' WHERE event_id = ?")
          .bind(eventId).run();
        throw new Error("Model did not return token usage");
      }
      const input = { ...usage, gameId: CODEPLANT_GAME_ID, eventId, operation: `copilot:${mode}` };
      await db.prepare("UPDATE copilot_calls SET status = 'report', usage_json = ? WHERE event_id = ?")
        .bind(JSON.stringify(input), eventId).run();
      return report(db, sdk, user.id, input);
    }
  };
}
