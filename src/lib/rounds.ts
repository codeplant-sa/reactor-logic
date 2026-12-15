import type { GameState } from "../game/types";
import { calculateScore } from "../game/scoring";
import { createCodeplantIdempotencyKey, type CodeplantGameSdk } from "../sdk";

const snapshot = (game: GameState) => ({
  level: game.level, seed: game.seed, robotId: game.robot.id, robotCallSign: game.robot.callSign,
  position: game.position, facing: game.facing, executionStatus: game.executionStatus,
  actionsUsed: game.actionsUsed, blocksUsed: game.blocksUsed,
  sealedHotspots: game.hotspots.filter(h => h.sealed).length, totalHotspots: game.hotspots.length,
  foamCharges: game.foamCharges, meltdownTicks: game.meltdownTicks, meltdownLimit: game.meltdownLimit,
  radiationReduced: Math.round(game.radiationReduced), failureReason: game.failureReason,
  score: game.score && { totalScore: game.score.totalScore, stars: game.score.stars }
});

interface Attempt {
  id: Promise<string | undefined>;
  tail: Promise<void>;
  actions: number;
  seals: number;
}

type RoundApi = Pick<CodeplantGameSdk, "startRound" | "updateRound" | "finishRound" | "failRound" | "abandonRound">;

export function createRoundRecorder(api: RoundApi | undefined, onError: () => void) {
  let active: Attempt | undefined;
  const enqueue = (attempt: Attempt, save: (id: string) => Promise<unknown>) => {
    attempt.tail = attempt.tail.then(async () => {
      const id = await attempt.id;
      if (id) await save(id);
    }).catch(onError);
    return attempt.tail;
  };
  return {
    start(game: GameState, trigger: string) {
      if (!api || active) return;
      const id = api.startRound({
        roundId: createCodeplantIdempotencyKey("reactor"),
        metadata: { level: game.level, seed: game.seed, robotId: game.robot.id, trigger },
        state: snapshot(game)
      }).then(response => response.round.id).catch(() => { onError(); return undefined; });
      active = { id, tail: Promise.resolve(), actions: 0, seals: 0 };
    },
    observe(game: GameState) {
      const attempt = active;
      if (!api || !attempt) return;
      const state = snapshot(game);
      if (game.executionStatus === "success" || game.executionStatus === "failed") {
        // Detach before any network wait. A retry must never reuse this attempt.
        active = undefined;
        const score = game.score ?? calculateScore(game);
        const success = game.executionStatus === "success";
        const result = {
          score: score.totalScore,
          result: success ? "success" : game.failureReason ?? "failed",
          metadata: { level: game.level, seed: game.seed, robotId: game.robot.id, stars: score.stars },
          state
        };
        return enqueue(attempt, id => success ? api.finishRound(id, result) : api.failRound(id, result));
      }
      if (!game.actionsUsed || (attempt.actions && state.sealedHotspots === attempt.seals &&
          game.actionsUsed - attempt.actions < 5)) return;
      attempt.actions = game.actionsUsed;
      attempt.seals = state.sealedHotspots;
      return enqueue(attempt, id => api.updateRound(id, { state }));
    },
    abandon(game: GameState | null, reason: string) {
      const attempt = active;
      active = undefined;
      if (!api || !attempt || !game) return;
      return enqueue(attempt, id => api.abandonRound(id, { result: reason, state: snapshot(game) }));
    }
  };
}
