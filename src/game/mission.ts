import { countBlocks } from "./blocks";
import { chooseStartFacing } from "./grid";
import { generateMaze } from "./mazeGenerator";
import type { GameState, ProgramBlock, RobotConfig } from "./types";

export { chooseStartFacing };

export const createGameState = (
  robot: RobotConfig,
  level: number,
  seed?: string,
  program: ProgramBlock[] = []
): GameState => {
  const maze = generateMaze(level, seed, robot);
  const hotspots = maze.hotspots.map((hotspot) => ({ ...hotspot, sealed: false }));
  const meltdownLimit = maze.meltdownTicks + robot.extraMeltdownTicks;
  const plantRadiation = hotspots.reduce(
    (total, hotspot) => total + hotspot.radiationValue,
    maze.baseRadiation
  );
  const missionLog = [
    `Level ${level} ready. Seal ${hotspots.length} hotspot${hotspots.length === 1 ? "" : "s"}, then reach extraction.`
  ];
  if (maze.trainingGuide) {
    missionLog.unshift(`Training mode: ${maze.trainingGuide.focus}.`);
  }

  return {
    level,
    seed: maze.seed,
    maze,
    robot,
    position: maze.start,
    facing: chooseStartFacing(maze),
    program,
    variables: { counter: 0 },
    memory: {},
    hotspots,
    foamCharges: maze.initialFoam + robot.extraFoamCharges,
    meltdownTicks: meltdownLimit,
    meltdownLimit,
    plantRadiation,
    radiationReduced: 0,
    actionsUsed: 0,
    blocksUsed: countBlocks(program),
    lastMoveHitWall: false,
    pathTrace: [maze.start],
    missionLog,
    executionStatus: "idle"
  };
};
