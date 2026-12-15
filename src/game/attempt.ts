import { countBlocks, createBlock } from "./blocks";
import { createExecutionRuntime, executeNextInstruction } from "./interpreter";
import { calculateScore } from "./scoring";
import type { GameState, ProgramBlock, ExecutionRuntime } from "./types";
import type { CliCommand } from "../components/CommandTerminal";

export interface Execution {
  runtime?: ExecutionRuntime;
  queue: ProgramBlock[];
  cliBlocks: number;
  visualBlocks: number;
}
export const emptyExecution = (): Execution => ({ queue: [], cliBlocks: 0, visualBlocks: 0 });

const commands = {
  forward: "moveForward", left: "turnLeft", right: "turnRight", foam: "deployFoam"
};

export function queueCli(execution: Execution, batch: CliCommand[]): Execution {
  return {
    ...execution,
    runtime: undefined,
    queue: batch.flatMap(({ action, repeat }) =>
      Array.from({ length: repeat }, () => createBlock(commands[action])))
  };
}

export function advance(game: GameState, execution: Execution, singleStep: boolean) {
  if (game.executionStatus === "success" || game.executionStatus === "failed") return { game, execution };
  const [command, ...queue] = execution.queue;
  const runtime = command ? createExecutionRuntime([command])
    : execution.runtime ?? createExecutionRuntime(game.program);
  const cliBlocks = execution.cliBlocks + (command ? 1 : 0);
  const visualBlocks = !command && !execution.runtime
    ? execution.visualBlocks + countBlocks(game.program) : execution.visualBlocks;
  const result = executeNextInstruction({
    ...game, executionStatus: "running", blocksUsed: cliBlocks + visualBlocks
  }, runtime);
  const state = result.state;
  const terminal = state.executionStatus === "success" || state.executionStatus === "failed";
  const finishedBatch = command && !queue.length;
  if (!terminal) {
    state.executionStatus = finishedBatch ? "idle" : singleStep ? "paused" : "running";
    if (finishedBatch) state.activeBlockId = undefined;
  } else if (state.executionStatus === "success") {
    state.score = calculateScore(state);
  }
  return {
    game: state,
    execution: { runtime: command ? undefined : result.runtime, queue: terminal ? [] : queue, cliBlocks, visualBlocks }
  };
}

export function nextRewardKey(game: GameState, rewarded: string[]) {
  // A seal belongs to a mission layout, even after changing robots or reloading.
  for (const hotspot of game.hotspots) {
    if (!hotspot.sealed) continue;
    const key = JSON.stringify([game.level, game.seed, hotspot.id]);
    if (!rewarded.includes(key)) return key;
  }
  return undefined;
}
