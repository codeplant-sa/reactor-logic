import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { onRequestPost } from "../functions/api/copilot";
import type { BudgetDatabase } from "../src/game/copilotBudget";
import { buildCopilotSnapshot, requestCopilot } from "../src/game/copilotClient";
import { createGameState } from "../src/game/mission";
import { ROBOTS } from "../src/game/robots";

const initial = createGameState(ROBOTS[0], 1);
const hint = { mode: "hint", snapshot: buildCopilotSnapshot(initial) };

const makeRequest = (body: unknown, key: string = crypto.randomUUID(), account = "student") =>
  new Request("https://game.invalid/api/copilot", {
    method: "POST",
    headers: account ? { Authorization: `Bearer ${account}`, "Idempotency-Key": key } : {},
    body: JSON.stringify(body)
  });

// Exercise the real migration and conditional reservation SQL without a live database.
function fixture(t: TestContext) {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync("migrations/0001_copilot.sql", "utf8"));
  t.after(() => sqlite.close());
  const db: BudgetDatabase = {
    prepare(sql) {
      const statement = sqlite.prepare(sql);
      let args: (string | number | null)[] = [];
      return {
        bind(...values) { args = values; return this; },
        async first<T>() { return (statement.get(...args) ?? null) as T | null; },
        async run() { return statement.run(...args); }
      };
    }
  };
  const calls: { path: string; id: string | null; body?: Record<string, unknown> }[] = [];
  const mock = {
    calls,
    modelCalls: 0,
    credits: 100_000,
    expired: false,
    unavailable: false,
    mismatchedReceipt: false,
    result: {
      usage: { prompt_tokens: 30, completion_tokens: 11 },
      response: { summary: "Look ahead." }
    } as unknown
  };
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const headers = new Headers(init.headers);
    const path = new URL(url).pathname;
    calls.push({ path: url, id: headers.get("Idempotency-Key"),
      body: init.body ? JSON.parse(String(init.body)) : undefined });
    const aiCredits = [{ isActive: true, remainingTokens: mock.credits, usedTokens: 0,
      totalTokens: mock.credits, expiresAt: mock.expired ? 1 : Date.now() + 100000 }];
    if (path === "/api/profile/player") {
      return Response.json({ user: { id: headers.get("Authorization")?.slice(7) }, aiCredits });
    }
    if (mock.unavailable) return new Response(null, { status: 503 });
    const event = { ...calls.at(-1)?.body, id: headers.get("Idempotency-Key"),
      userId: mock.mismatchedReceipt ? "someone-else" : headers.get("Authorization")?.slice(7) };
    return Response.json({ event, aiCredits });
  });
  const env = {
    AI: { async run() { mock.modelCalls++; return mock.result; } },
    COPILOT_DAILY_LIMIT: "10",
    COPILOT_BUDGET: db
  };
  return { env, mock, sqlite };
}

test("Solve preserves every canonical line and never invokes a paid model", async t => {
  const { env, mock } = fixture(t);
  const state = createGameState(ROBOTS[0], 11, "test-0");
  const snapshot = buildCopilotSnapshot(state);
  const expected = snapshot.shortestPath.advancedPseudoCode.split("\n");
  assert.ok(expected.length > 80);
  assert.match(expected.at(-1)!, /^call /);
  for (const session of [{}, { authToken: "test", remainingTokens: 0 },
    { authToken: "test", remainingTokens: 100_000 }]) {
    const local = await requestCopilot(state, "solve", undefined, session);
    assert.deepEqual(local.codeGuidance, expected);
  }
  for (const bindings of [env, {}]) {
    const response = await onRequestPost({ request: makeRequest({ mode: "solve", snapshot }), env: bindings });
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).codeGuidance, expected);
  }
  assert.equal(mock.calls.length, 0);
  assert.equal(mock.modelCalls, 0);
});

test("Client falls back on offline, static host and malformed tutor responses", async t => {
  const seen: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    seen.push(url);
    if (seen.length === 1) throw new Error("offline");
    if (seen.length === 2) return new Response("<html>");
    return Response.json({ summary: "Unexpected format" });
  });
  for (let i = 0; i < 3; i++) {
    const answer = await requestCopilot(initial, "hint", "Where first?", {
      authToken: "offline", remainingTokens: 1
    });
    assert.equal(answer.hints[0].title, "Local solver");
  }
  assert.deepEqual(seen, Array(3).fill("/api/copilot"));
  const blocked = buildCopilotSnapshot({ ...initial, position: { x: 6, y: 1 } });
  assert.equal(blocked.robot.aheadTileMemory, null);
});

test("Reject incomplete, malformed and oversize contexts before calling the model", async t => {
  const { env, mock } = fixture(t);
  for (const replacement of [{}, { ...hint.snapshot, program: {} },
    { ...hint.snapshot, robot: { ...hint.snapshot.robot, facing: 42 } },
    { ...hint.snapshot, shortestPath: { ...hint.snapshot.shortestPath, path: [null] } },
    { ...hint.snapshot, shortestPath: { ...hint.snapshot.shortestPath, commands: [null] } },
    { ...hint.snapshot, shortestPath: { ...hint.snapshot.shortestPath, waypoints: [{}] } }]) {
    const request = makeRequest({ ...hint, snapshot: replacement });
    assert.equal((await onRequestPost({ request, env })).status, 400);
  }
  const request = makeRequest({ ...hint, question: "☀".repeat(25000) });
  assert.equal((await onRequestPost({ request, env })).status, 413);
  assert.equal(mock.calls.length, 0);
  assert.equal(mock.modelCalls, 0);
});

test("No paid inference for guest, disabled, expired, zero or insufficient budget", async t => {
  const { env, mock } = fixture(t);
  for (const bindings of [{ ...env, AI: undefined }, { ...env, COPILOT_BUDGET: undefined },
    { ...env, COPILOT_DAILY_LIMIT: "0" }, { ...env, COPILOT_DAILY_LIMIT: undefined }]) {
    const response = await onRequestPost({ request: makeRequest(hint), env: bindings });
    assert.equal((await response.json()).hints[0].title, "Local solver");
  }
  await onRequestPost({ request: makeRequest(hint, "", ""), env });
  assert.equal(mock.calls.length, 0);
  for (const credits of [0, 10, 100000]) {
    mock.expired = credits === 100000;
    mock.credits = credits;
    await onRequestPost({ request: makeRequest(hint), env });
  }
  assert.equal(mock.modelCalls, 0);
  assert.equal(mock.calls.length, 3);
});

test("Charge malformed model output once and enforce the global UTC limit", async t => {
  const { env, mock } = fixture(t);
  env.COPILOT_DAILY_LIMIT = "1";
  mock.result = { usage: { input_tokens: 42, output_tokens: 17 }, response: "bad JSON" };
  let background: Promise<unknown> | undefined;
  const response = await onRequestPost({ request: makeRequest(hint), env, waitUntil(p) { background = p; } });
  assert.ok(background);
  await background;
  assert.equal((await response.json()).hints[0].title, "Local solver");
  assert.equal(mock.calls[0].path, "https://codeplant.co.za/api/profile/player");
  assert.equal(mock.calls[1].path, "https://codeplant.co.za/api/profile/ai-usage");
  assert.equal(mock.calls[1].id, mock.calls[1].body?.eventId);
  assert.equal(mock.calls[1].body?.totalTokens, 59);
  await onRequestPost({ request: makeRequest(hint, crypto.randomUUID(), "other"), env });
  assert.equal(mock.modelCalls, 1);
});

test("Concurrent requests and replayed IDs cannot spend twice", async t => {
  const { env, mock } = fixture(t);
  const key = crypto.randomUUID();
  const answers = await Promise.all([key, key, key].map(async id => {
    const response = await onRequestPost({ request: makeRequest(hint, id), env });
    return (await response.json()).summary;
  }));
  assert.equal(answers.filter(summary => summary === "Look ahead.").length, 1);
  await onRequestPost({ request: makeRequest(hint, key), env });
  assert.equal(mock.modelCalls, 1);
  assert.equal(mock.calls.filter(call => call.id).length, 1);
});

test("Retry an unsettled usage event without rerunning inference", async t => {
  const { env, mock, sqlite } = fixture(t);
  mock.unavailable = true;
  const response = await onRequestPost({ request: makeRequest(hint), env });
  assert.equal((await response.json()).hints[0].title, "Local solver");
  assert.equal(sqlite.prepare("SELECT status FROM copilot_calls").get()?.status, "report");
  mock.unavailable = false;
  await onRequestPost({ request: makeRequest(hint), env });
  assert.equal(mock.modelCalls, 1);
  assert.equal(mock.calls[1].id, mock.calls[3].id);
  assert.equal(sqlite.prepare("SELECT status FROM copilot_calls").get()?.status, "settled");
});

test("Missing usage leaves an unresolved reservation and prevents additional inference", async t => {
  const { env, mock, sqlite } = fixture(t);
  mock.result = { response: { summary: "Unmetered", usage: { total_tokens: 10 } } };
  await onRequestPost({ request: makeRequest(hint), env });
  await onRequestPost({ request: makeRequest(hint), env });
  assert.equal(mock.modelCalls, 1);
  assert.equal(mock.calls.filter(call => call.id).length, 0);
  assert.equal(sqlite.prepare("SELECT status FROM copilot_calls").get()?.status, "unknown");
});

test("Mismatched usage receipt does not unlock the next call", async t => {
  const { env, mock, sqlite } = fixture(t);
  mock.mismatchedReceipt = true;
  await onRequestPost({ request: makeRequest(hint), env });
  await onRequestPost({ request: makeRequest(hint), env });
  assert.equal(mock.modelCalls, 1);
  assert.equal(mock.calls[1].id, mock.calls[3].id);
  assert.equal(sqlite.prepare("SELECT status FROM copilot_calls").get()?.status, "report");
});

test("An AI outage still offers local guidance and consumes a daily slot", async t => {
  const { env, mock, sqlite } = fixture(t);
  env.COPILOT_DAILY_LIMIT = "1";
  env.AI.run = async () => { mock.modelCalls++; throw new Error("provider unavailable"); };
  const response = await onRequestPost({ request: makeRequest(hint), env });
  assert.equal((await response.json()).hints[0].title, "Local solver");
  assert.equal(sqlite.prepare("SELECT status FROM copilot_calls").get()?.status, "failed");
  await onRequestPost({ request: makeRequest(hint, crypto.randomUUID(), "other"), env });
  assert.equal(mock.modelCalls, 1);
  assert.equal(mock.calls.filter(call => call.id).length, 0);
});
