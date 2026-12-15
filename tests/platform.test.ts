import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { createGameState } from "../src/game/mission";
import { ROBOTS } from "../src/game/robots";
import { CODEPLANT_DEFAULT_API_BASE_URL, CODEPLANT_GAME_ID, connectPlayer, parseLaunch, type PlayerConnection } from "../src/lib/codeplant";
import { createRoundRecorder } from "../src/lib/rounds";
import { createSaveStore, missionDraft } from "../src/lib/saves";
import type { CodeplantGameSdk } from "../src/sdk";

const session = {
  apiBaseUrl: CODEPLANT_DEFAULT_API_BASE_URL, gameId: CODEPLANT_GAME_ID,
  userId: "student", authToken: "test-session"
};
const draft = missionDraft(createGameState(ROBOTS[2], 6, "test-1", [
  { type: "turnLeft", id: "test", params: {} }
]));

class StorageStub {
  getItem(key: string) { return Object.hasOwn(this, key) ? Reflect.get(this, key) : null; }
  setItem(key: string, value: string) { Reflect.set(this, key, value); }
  removeItem(key: string) { Reflect.deleteProperty(this, key); }
}

beforeEach(() => {
  const location = { href: "https://reactor.codeplant.co.za/?codeplant_sdk_key=test&mode=teacher" };
  const history = { replaceState(_: unknown, __: string, path: string) {
    location.href = new URL(path, location.href).href;
  } };
  Object.assign(globalThis, { window: {
    location, history, localStorage: new StorageStub(), sessionStorage: new StorageStub()
  } });
});

function player(userId: string, state: unknown = {}, update = async (_: unknown) => {}) {
  return {
    userId, getAuthToken: () => "test-session", sdk: { updateGameProfile: update },
    profile: { game: { gameId: CODEPLANT_GAME_ID, state } }
  } as unknown as PlayerConnection;
}

test("only the supported game, platform and live session can be resumed", async t => {
  assert.ok(parseLaunch(session));
  assert.equal(parseLaunch({ ...session, expiresAt: Date.now() - 1 }), null);
  assert.equal(parseLaunch({ ...session, gameId: "another-game" }), null);
  assert.equal(parseLaunch({ ...session, apiBaseUrl: "https://example.org" }), null);
  const fetch = t.mock.method(globalThis, "fetch", async () => { throw new Error("unexpected call"); });
  window.location.href += "&codeplant_game_id=another-game";
  await assert.rejects(connectPlayer(), /Invalid launch/);
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(window.location.href, "https://reactor.codeplant.co.za/?mode=teacher");
  window.localStorage.setItem("token", "unrelated");
  assert.equal(await connectPlayer(), null);
  assert.equal(fetch.mock.callCount(), 0);
});

test("a delayed profile restores the remote draft without a default or duplicate write", async t => {
  const methods: string[] = [];
  const read = Promise.withResolvers<void>();
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    methods.push(init.method ?? "GET");
    if (url.includes("/launch/")) return Response.json({ sdk: session });
    assert.equal(new Headers(init.headers).get("Authorization"), "Bearer test-session");
    await read.promise;
    return Response.json({ user: { id: session.userId }, aiCredits: [],
      game: { gameId: session.gameId, state: { activeMission: draft, trainingComplete: true } } });
  });
  const connecting = connectPlayer();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(methods, ["GET", "GET"]);
  read.resolve();
  const connection = await connecting;
  assert.ok(connection);
  const store = createSaveStore(connection);
  assert.deepEqual(store.initial.activeMission, draft);
  assert.equal(store.save({ ...store.initial, activeMission: draft }), false);
  await store.flush();
  assert.deepEqual(methods, ["GET", "GET"]);
});

test("profile errors and mismatched users never start a write", async t => {
  const request = t.mock.method(globalThis, "fetch", async (url: string) => {
    if (url.includes("/launch/")) return Response.json({ sdk: session });
    return Response.json({ user: { id: "wrong-player" }, game: null, aiCredits: [] });
  });
  await assert.rejects(connectPlayer(), /Unexpected player/);
  assert.equal(request.mock.callCount(), 2);
  window.location.href += "&codeplant_sdk_key=second";
  request.mock.mockImplementation(async (url: string) => url.includes("/launch/")
    ? Response.json({ sdk: session }) : new Response("", { status: 503 }));
  await assert.rejects(connectPlayer(), /503/);
  assert.equal(request.mock.callCount(), 4);
});

test("legacy saves belong to guests and clearing one player leaves the others intact", () => {
  const storage = window.localStorage;
  storage.setItem("reactor-logic.active-mission", JSON.stringify(draft));
  storage.setItem("reactor-logic.saved-program.v1.sora-mapper.6.test-1", JSON.stringify({ program: draft.program }));
  const guest = createSaveStore(null);
  assert.deepEqual(guest.initial.activeMission, draft);
  const first = createSaveStore(player("one"));
  assert.equal(first.initial.activeMission, null);
  first.save({ ...first.initial, trainingComplete: true, activeMission: draft });
  const second = createSaveStore(player("two"));
  assert.equal(second.initial.trainingComplete, false);
  assert.deepEqual(second.programFor(createGameState(ROBOTS[2], 6, draft.seed)), []);
  second.clearDevice();
  assert.deepEqual(createSaveStore(player("one")).initial.activeMission, draft);
  assert.deepEqual(createSaveStore(null).initial.activeMission, draft);
  guest.clearDevice();
  assert.equal(createSaveStore(null).initial.activeMission, null);
});

test("a failed save survives reload and retries once while a newer remote save wins", async () => {
  const store = createSaveStore(player("one", {}, async () => { throw new Error("offline"); }));
  store.save({ ...store.initial, activeMission: draft });
  await assert.rejects(store.flush(), /offline/);
  const writes: unknown[] = [];
  const restored = createSaveStore(player("one", {}, async body => { writes.push(body); }));
  assert.deepEqual(restored.initial.activeMission, draft);
  await Promise.all([restored.flush(), restored.flush()]);
  assert.equal(writes.length, 1);
  restored.save({ ...restored.initial, highScore: 20 });
  const remote = createSaveStore(player("one", { savedAt: Date.now() + 500, highScore: 50, activeMission: null }));
  assert.equal(remote.initial.highScore, 50);
  assert.equal(remote.initial.activeMission, null);
});

test("edits during an in-flight save are serialized and the last draft stays current", async () => {
  const writes: unknown[] = [];
  const first = Promise.withResolvers<void>();
  const store = createSaveStore(player("one", {}, async body => {
    writes.push(body);
    if (writes.length === 1) await first.promise;
  }));
  store.save({ ...store.initial, activeMission: draft });
  const saving = store.flush();
  await new Promise(resolve => setImmediate(resolve));
  store.save({ ...store.initial, highScore: 41 });
  const latest = store.flush();
  assert.equal(writes.length, 1);
  first.resolve();
  await Promise.all([saving, latest]);
  assert.equal(writes.length, 2);
  assert.equal(window.localStorage.getItem("reactor-logic.v2.player:one.progress")?.includes('"highScore":41'), true);
  assert.equal(store.save({ ...store.initial, highScore: 41 }), false);
});

test("same-seed retry finishes even while the first attempt is still opening", async () => {
  const ids: string[] = [];
  const events: string[] = [];
  const first = Promise.withResolvers<void>();
  const api = {
    async startRound({ roundId }: { roundId: string }) {
      ids.push(roundId);
      if (ids.length === 1) await first.promise;
      return { round: { id: roundId } };
    },
    async updateRound(id: string) { events.push("update " + id); },
    async abandonRound(id: string) { events.push("abandon " + id); },
    async finishRound(id: string) { events.push("finish " + id); }
  } as unknown as CodeplantGameSdk;
  const recorder = createRoundRecorder(api, () => assert.fail("round write failed"));
  const game = createGameState(ROBOTS[0], 1);
  recorder.start(game, "step");
  void recorder.observe({ ...game, actionsUsed: 1 });
  const close = recorder.abandon(game, "reset");
  recorder.start(game, "run");
  await recorder.observe({ ...game, actionsUsed: 1 });
  await recorder.observe({ ...game, executionStatus: "success" });
  await recorder.observe({ ...game, executionStatus: "success" });
  assert.equal(new Set(ids).size, 2);
  assert.deepEqual(events, ["update " + ids[1], "finish " + ids[1]]);
  first.resolve();
  await close;
  assert.deepEqual(events.slice(2), ["update " + ids[0], "abandon " + ids[0]]);
});

test("a newer tab supersedes an older debounce and late acknowledgements", async () => {
  const saving = Promise.withResolvers<void>();
  const writes: unknown[] = [];
  const identity = player("same-user", {}, async body => {
    writes.push(body);
    await saving.promise;
  });
  const older = createSaveStore(identity);
  const newer = createSaveStore(identity);
  older.save({ ...older.initial, highScore: 1 });
  newer.save({ ...newer.initial, highScore: 2 });
  await older.flush();
  assert.equal(writes.length, 0);
  const pending = newer.flush();
  await new Promise(resolve => setImmediate(resolve));
  older.save({ ...older.initial, highScore: 3 });
  saving.resolve();
  await pending;
  assert.equal(writes.length, 1);
  assert.equal(createSaveStore(identity).initial.highScore, 3);
});
