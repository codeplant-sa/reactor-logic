import { blockDefinitions, normalizeRepeatCount } from "../game/blocks";
import { HISTORICAL_FACTS } from "../game/historicalFacts";
import { ROBOTS } from "../game/robots";
import type { GameState, ProgramBlock } from "../game/types";
import type { PlayerConnection } from "./codeplant";

export interface MissionDraft {
  robotId: string;
  level: number;
  seed: string;
  program: ProgramBlock[];
}

export interface Progress {
  trainingComplete: boolean;
  trainingDisabled: boolean;
  finalBossComplete: boolean;
  finalBossUnlocked: boolean;
  unlockedHistoricalFactIds: number[];
  rewardedHotspots: string[];
  activeMission: MissionDraft | null;
  highScore: number;
}

const record = (x: unknown): x is Record<string, unknown> =>
  x !== null && typeof x === "object" && !Array.isArray(x);

function parseProgram(raw: unknown, depth = 0): ProgramBlock[] {
  if (!Array.isArray(raw) || depth > 64) return [];
  const blocks: ProgramBlock[] = [];
  for (const item of raw) {
    if (!record(item)) continue;
    const { type, id } = item;
    if (typeof id !== "string" || !id || typeof type !== "string" ||
        !Object.prototype.hasOwnProperty.call(blockDefinitions, type)) continue;
    const params: ProgramBlock["params"] = {};
    if (record(item.params)) {
      for (const [key, value] of Object.entries(item.params)) {
        if (typeof value === "boolean" || typeof value === "string" ||
            (typeof value === "number" && Number.isFinite(value))) params[key] = value;
      }
    }
    if (type === "repeat") params.count = normalizeRepeatCount(params.count);
    const block: ProgramBlock = { type, id, params };
    const slots = blockDefinitions[type].childSlots;
    if (slots) {
      block.children = {};
      for (const slot of slots) {
        block.children[slot] = parseProgram(record(item.children) ? item.children[slot] : [], depth + 1);
      }
    }
    blocks.push(block);
  }
  return blocks;
}

function parseDraft(value: unknown): MissionDraft | null {
  if (!record(value)) return null;
  const { robotId, level, seed, program } = value;
  if (typeof robotId !== "string" || !ROBOTS.some(robot => robot.id === robotId) ||
      typeof level !== "number" || !Number.isSafeInteger(level) || level < 1 ||
      typeof seed !== "string" || !seed.trim() || !Array.isArray(program)) return null;
  return { robotId, level, seed, program: parseProgram(program) };
}

function parseProgress(value: unknown): Progress {
  const data = record(value) ? value : {};
  const facts = new Set(Array.isArray(data.unlockedHistoricalFactIds) ? data.unlockedHistoricalFactIds : []);
  const rewards = Array.isArray(data.rewardedHotspots)
    ? data.rewardedHotspots.filter((v): v is string => typeof v === "string") : [];
  return {
    trainingComplete: data.trainingComplete === true,
    trainingDisabled: data.trainingDisabled === true,
    finalBossComplete: data.finalBossComplete === true,
    finalBossUnlocked: data.finalBossUnlocked === true || data.finalBossComplete === true,
    unlockedHistoricalFactIds: HISTORICAL_FACTS.filter(f => facts.has(f.id)).map(f => f.id),
    rewardedHotspots: [...new Set(rewards)],
    activeMission: parseDraft(data.activeMission),
    highScore: typeof data.highScore === "number" && Number.isFinite(data.highScore) ? data.highScore : 0
  };
}

export const missionDraft = (game: GameState, program: ProgramBlock[] = game.program): MissionDraft => ({
  robotId: game.robot.id, level: game.level, seed: game.seed, program
});

function draftKey(m: Omit<MissionDraft, "program">) {
  // A seed pasted into a length-limited input can end in half a surrogate pair.
  let encoded: string;
  try { encoded = encodeURIComponent(m.seed); }
  catch { encoded = JSON.stringify(m.seed); }
  return "saved-program.v1." + m.robotId + "." + m.level + "." + encoded;
}

function read(key: string): unknown {
  try { return JSON.parse(window.localStorage.getItem(key) ?? "null"); }
  catch { return null; }
}

function write(key: string, value: unknown) {
  try { window.localStorage.setItem(key, JSON.stringify(value)); }
  catch { /* A private browser may have no local storage. */ }
}

const legacyKeys = ["active-mission", "training-complete", "training-disabled", "historical-archive", "final-boss-complete"];
function legacyGuestProgress(): Progress {
  const [active, trainingComplete, trainingDisabled, unlockedHistoricalFactIds, finalBossComplete] =
    legacyKeys.map(key => read("reactor-logic." + key));
  const activeMission = record(active) ? parseDraft({ ...active, program: [] }) : null;
  if (activeMission) activeMission.program = getDraft("reactor-logic.", activeMission);
  return parseProgress({ activeMission, trainingComplete, trainingDisabled, unlockedHistoricalFactIds, finalBossComplete });
}

function getDraft(prefix: string, draft: Omit<MissionDraft, "program">): ProgramBlock[] {
  const data = read(prefix + draftKey(draft));
  return parseProgram(record(data) ? data.program : data);
}

function achievements(progress: Progress): string[] {
  const result = progress.unlockedHistoricalFactIds.map(id => "historical-record-" + id);
  if (progress.trainingComplete) result.push("training-complete");
  if (progress.finalBossComplete) result.push("final-boss-complete");
  if (progress.unlockedHistoricalFactIds.length >= HISTORICAL_FACTS.length) result.push("historical-archive-complete");
  return result;
}

export function createSaveStore(connection: PlayerConnection | null) {
  const prefix = "reactor-logic.v2." + (connection ? "player:" + encodeURIComponent(connection.userId) : "guest") + ".";
  const key = prefix + "progress";
  const cached = read(key);
  const local = record(cached) ? cached : null;
  const remote = connection?.profile.game;
  const cloud = record(remote?.state) ? remote.state : null;
  const cloudTime = typeof cloud?.savedAt === "number" ? cloud.savedAt : remote?.updatedAt ?? 0;
  const localTime = typeof local?.savedAt === "number" ? local.savedAt : 0;
  const pending = !!connection && local?.pending === true && localTime > cloudTime;
  const source = pending ? local : cloud ?? local;
  const initial = !source && !connection ? legacyGuestProgress() : parseProgress(source);
  initial.highScore = Math.max(initial.highScore, remote?.highScore ?? 0);
  let previous = JSON.stringify(initial);
  let savedAt = Math.max(localTime, cloudTime);
  let revision = 0;
  let queue = Promise.resolve();
  let needsSync = pending;

  function latestTimestamp() {
    const current = read(key);
    return record(current) && typeof current.savedAt === "number" ? current.savedAt : 0;
  }

  // Persist only a validated draft. The runtime always restarts on a fresh board.
  function cache(progress: Progress) {
    write(key, { ...progress, savedAt, pending: needsSync });
    const active = progress.activeMission;
    if (active) write(prefix + draftKey(active), active.program);
  }
  cache(initial);

  return {
    initial,
    programFor(state: GameState) {
      const draft = missionDraft(state);
      if (!connection && read(prefix + draftKey(draft)) === null) return getDraft("reactor-logic.", draft);
      return getDraft(prefix, draft);
    },
    save(progress: Progress) {
      const serialized = JSON.stringify(progress);
      if (serialized !== previous) {
        previous = serialized;
        savedAt = Math.max(Date.now(), savedAt + 1, latestTimestamp() + 1);
        revision++;
        needsSync = !!connection;
        cache(progress);
      }
      return needsSync;
    },
    flush() {
      const version = revision;
      queue = queue.then(async () => {
        if (!connection || !needsSync || version !== revision) return;
        // A newer edit in another tab supersedes our pending debounce.
        if (latestTimestamp() > savedAt) {
          needsSync = false;
          return;
        }
        if (!connection.getAuthToken()) throw new Error("Session expired.");
        const progress = JSON.parse(previous) as Progress;
        const active = progress.activeMission;
        await connection.sdk.updateGameProfile({
          state: { ...progress, savedAt, version: 2 },
          metadata: {
            lastLevel: active?.level, lastSeed: active?.seed, lastRobotId: active?.robotId,
            historicalRecordsUnlocked: progress.unlockedHistoricalFactIds.length
          },
          achievements: achievements(progress),
          highScore: progress.highScore || undefined
        });
        if (version === revision) {
          needsSync = false;
          if (latestTimestamp() <= savedAt) cache(progress);
        }
      });
      const current = queue;
      queue = current.catch(() => undefined);
      return current;
    },
    clearDevice() {
      revision++;
      needsSync = false;
      try {
        for (const k of Object.keys(window.localStorage)) {
          if (k.startsWith(prefix) || (!connection && (k.startsWith("reactor-logic.saved-program.") ||
              legacyKeys.includes(k.slice("reactor-logic.".length)) && k.startsWith("reactor-logic.")))) {
            window.localStorage.removeItem(k);
          }
        }
      } catch { /* storage disabled */ }
    }
  };
}
