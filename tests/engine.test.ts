import assert from "node:assert/strict";
import test from "node:test";
import { advance, emptyExecution, nextRewardKey, queueCli } from "../src/game/attempt";
import { countBlocks, createBlock, normalizeRepeatCount, programToPseudoCode } from "../src/game/blocks";
import {
  createExecutionRuntime,
  evaluateCondition,
  executeNextInstruction,
  isBlockedAhead
} from "../src/game/interpreter";
import { buildTrainingProgram } from "../src/game/mazeGenerator";
import { createGameState } from "../src/game/mission";
import { ROBOTS } from "../src/game/robots";
import { planShortestPath } from "../src/game/routePlanner";
import { calculateScore } from "../src/game/scoring";
import type { ConditionType, GameState, ProgramBlock } from "../src/game/types";

const [kumo, tancho, sora] = ROBOTS;
const step = (state: GameState, action: string) =>
  executeNextInstruction(
    { ...state, executionStatus: "running" },
    createExecutionRuntime([createBlock(action)])
  ).state;

function run(initial: GameState, program: ProgramBlock[]): GameState {
  let state: GameState = {
    ...initial, program, blocksUsed: countBlocks(program), executionStatus: "running"
  };
  let runtime = createExecutionRuntime(program);
  while (state.executionStatus === "running") {
    ({ state, runtime } = executeNextInstruction(state, runtime));
  }
  return state;
}

function verifyExample(initial: GameState) {
  const { maze, facing, robot } = initial;
  const label = `${robot.callSign} L${initial.level} ${maze.seed}`;
  const example = buildTrainingProgram(maze, facing, robot);
  const result = run(initial, example);
  assert.equal(result.executionStatus, "success", `${label} ${result.failureReason}`);
  assert.ok(result.hotspots.every(hotspot => hotspot.sealed), label);
  assert.deepEqual(result.position, maze.extraction, label);
  assert.equal(result.actionsUsed, maze.parActions, label);
  assert.equal(result.blocksUsed, maze.parBlocks, label);
  assert.equal(calculateScore(result).stars, 5, label);

  const route = planShortestPath(initial);
  assert.ok(route.available, label);
  const commands = route.commands.flatMap(({ action, count }) =>
    Array.from({ length: count ?? 1 }, () => createBlock(action))
  );
  const replay = run(initial, commands);
  assert.equal(replay.executionStatus, "success", label);
  assert.deepEqual(replay.pathTrace, route.path, label);
  assert.deepEqual(result.pathTrace, replay.pathTrace, label);
  assert.equal(replay.meltdownTicks, result.meltdownTicks, label);
  return result;
}

test("all nine robot and training combinations earn five stars at par", () => {
  for (const robot of ROBOTS) {
    for (const level of [1, 2, 3]) {
      const result = verifyExample(createGameState(robot, level));
      assert.equal(calculateScore({ ...result, meltdownTicks: 1 }).stars, 4);
    }
  }
});

for (const [level, size] of [[4, 100], [8, 20], [11, 20]]) {
  test(`level ${level} examples and solver finish all ${size} review seeds`, () => {
    for (let index = 0; index < size; index++) {
      verifyExample(createGameState(kumo, level, `test-${index}`));
    }
  });
}

test("the previously looping example and large mazes work for every robot", () => {
  for (const robot of ROBOTS) {
    verifyExample(createGameState(robot, 4, "test"));
    verifyExample(createGameState(robot, 11, "test-0"));
  }
});

test("live play, planning and sensors agree about a locked extraction gate", () => {
  let state = createGameState(kumo, 1);
  for (let move = 0; move < 5; move++) state = step(state, "moveForward");
  const sense = (condition: ConditionType) =>
    evaluateCondition(state, { ...createBlock("if"), params: { condition } });
  assert.equal(isBlockedAhead(state), true);
  assert.equal(sense("wall_ahead"), true);
  assert.equal(sense("ahead_tile_unmarked"), false);
  const blocked = step(state, "moveForward");
  assert.equal(blocked.lastMoveHitWall, true);
  assert.deepEqual(blocked.position, state.position);
  assert.equal(blocked.meltdownTicks, state.meltdownTicks - 1);
  state = { ...blocked, hotspots: blocked.hotspots.map(h => ({ ...h, sealed: true })) };
  assert.equal(isBlockedAhead(state), false);
  assert.equal(sense("wall_ahead"), false);
  assert.equal(sense("ahead_tile_unmarked"), true);
  assert.equal(step({ ...state, meltdownTicks: 1 }, "moveForward").executionStatus, "success");
});

test("only robot actions spend budget and a seal can recover the last tick", () => {
  const scout = createGameState(kumo, 1);
  assert.equal(scout.meltdownLimit, createGameState(sora, 1).meltdownLimit + 10);
  const carrier = createGameState(tancho, 1);
  assert.equal(step(carrier, "moveForward").meltdownTicks, carrier.meltdownTicks - 2);
  assert.equal(step(carrier, "turnLeft").meltdownTicks, carrier.meltdownTicks - 1);
  assert.equal(step(carrier, "markTile").meltdownTicks, carrier.meltdownTicks);
  const low = { ...carrier, meltdownTicks: 1 };
  const exhausted = step(low, "moveForward");
  assert.equal(exhausted.executionStatus, "failed");
  assert.deepEqual(exhausted.position, carrier.position);
  assert.equal(step(low, "turnRight").executionStatus, "failed");
  assert.equal(planShortestPath(low).available, false);
  const sealed = step({ ...low, position: low.hotspots[0].position }, "deployFoam");
  assert.equal(sealed.meltdownTicks, 3);
  assert.equal(sealed.executionStatus, "running");
});

test("Tancho's two extra charges still count when wasted", () => {
  const initial = createGameState(tancho, 1);
  const example = buildTrainingProgram(initial.maze, initial.facing, tancho);
  for (const waste of [0, 1, 2]) {
    const wasted = Array.from({ length: waste }, () => createBlock("deployFoam"));
    const score = calculateScore(run(initial, [...wasted, ...example]));
    assert.equal(score.success, true);
    assert.equal(score.breakdown.foamUse, 90 - 45 * waste);
  }
});

test("CLI scoring counts actions across batches and ignores unused editor drafts", () => {
  const initial = createGameState(kumo, 4, "test");
  const actions = {
    moveForward: "forward", turnLeft: "left", turnRight: "right", deployFoam: "foam"
  } as const;
  const batch = planShortestPath(initial).commands.map(({ action, count }) => ({
    action: actions[action], repeat: count ?? 1
  }));
  const expected = batch.reduce((sum, command) => sum + command.repeat, 0);
  assert.equal(expected, 50);
  const play = (draft: ProgramBlock[]) => {
    let game = createGameState(kumo, 4, "test", draft);
    let execution = emptyExecution();
    for (let start = 0; start < batch.length; start += 12) {
      if (start > 0) assert.equal(game.executionStatus, "idle");
      execution = queueCli(execution, batch.slice(start, start + 12));
      while (execution.queue.length) {
        ({ game, execution } = advance(game, execution, false));
      }
    }
    assert.equal(game.executionStatus, "success");
    assert.equal(game.actionsUsed, expected);
    assert.equal(game.score?.blocksUsed, expected);
    return game.score;
  };
  const unused = buildTrainingProgram(initial.maze, initial.facing, kumo);
  assert.deepEqual(play(unused), play([]));
});

test("a seal earns one reward per mission and hotspot across resets and robot changes", () => {
  const sealFirst = (game: GameState) => {
    let execution = queueCli(emptyExecution(), [
      { action: "forward", repeat: 3 }, { action: "foam", repeat: 1 }
    ]);
    while (execution.queue.length) {
      ({ game, execution } = advance(game, execution, false));
    }
    return game;
  };
  const initial = createGameState(kumo, 1);
  assert.equal(nextRewardKey(initial, []), undefined);
  const first = nextRewardKey(sealFirst(initial), []);
  assert.ok(first);
  for (const robot of ROBOTS) {
    const replay = sealFirst(createGameState(robot, 1));
    assert.equal(nextRewardKey(replay, [first]), undefined);
  }

  const maze = createGameState(kumo, 4, "test");
  const completed = run(maze, buildTrainingProgram(maze.maze, maze.facing, kumo));
  const rewards = [first];
  for (const hotspot of completed.hotspots) {
    const key = nextRewardKey(completed, rewards);
    assert.ok(key, hotspot.id);
    assert.ok(!rewards.includes(key));
    rewards.push(key);
  }
  assert.equal(nextRewardKey(completed, rewards), undefined);
  const other = createGameState(kumo, 4, "another seed");
  const otherCompleted = run(other, buildTrainingProgram(other.maze, other.facing, kumo));
  assert.ok(nextRewardKey(otherCompleted, rewards));
});

test("repeat count is identical in the editor, preview and interpreter", () => {
  for (const [count, expected] of [[-3, 0], [0, 0], [1.5, 1], [99, 99], [100, 99], [NaN, 1]]) {
    const repeat = {
      ...createBlock("repeat"),
      params: { count },
      children: { body: [createBlock("increaseCounter")] }
    };
    assert.equal(normalizeRepeatCount(count), expected);
    assert.equal(programToPseudoCode([repeat]).split("\n")[0], `repeat ${expected}:`);
    assert.equal(run(createGameState(kumo, 1), [repeat]).variables.counter, expected);
  }
});
