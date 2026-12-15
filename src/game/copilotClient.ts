import { blockDefinitions, CONDITION_OPTIONS, programToPseudoCode } from "./blocks";
import { isBlockedAhead } from "./interpreter";
import { getNextPosition, positionKey, samePosition } from "./mazeGenerator";
import { planShortestPath } from "./routePlanner";
import { buildSolverResponse, isCopilotResponse } from "./copilotSolver";
import type {
  CopilotMode, CopilotProgramBlock, CopilotRequest, CopilotResponse, CopilotSnapshot
} from "./copilot";
import type { GameState, Position, ProgramBlock } from "./types";
import type { AICreditBalance } from "../types/playerProfile";

const getTileMemoryCount = (state: GameState, position: Position) =>
  Math.min(2, Math.max(0, state.memory[positionKey(position)] ?? 0));

const COPILOT_MAZE_LEGEND: Record<string, string> = {
  "#": "wall",
  ".": "open floor",
  S: "start",
  E: "extraction",
  H: "unsealed hotspot",
  X: "sealed hotspot",
  R: "robot"
};

const compactProgramBlock = (block: ProgramBlock): CopilotProgramBlock => ({
  type: block.type,
  params: block.params,
  children: block.children
    ? Object.fromEntries(
        Object.entries(block.children).map(([slot, blocks]) => [
          slot,
          (blocks ?? []).map(compactProgramBlock)
        ])
      )
    : undefined
});

const buildCopilotMazeRows = (state: GameState): string[] => {
  const hotspotsByPosition = new Map(
    state.hotspots.map((hotspot) => [
      `${hotspot.position.x},${hotspot.position.y}`,
      hotspot
    ])
  );

  return state.maze.cells.map((row) =>
    row
      .map((cell) => {
        const position = { x: cell.x, y: cell.y };
        const hotspot = hotspotsByPosition.get(`${cell.x},${cell.y}`);

        if (samePosition(state.position, position)) return "R";
        if (samePosition(state.maze.start, position)) return "S";
        if (samePosition(state.maze.extraction, position)) return "E";
        if (hotspot) return hotspot.sealed ? "X" : "H";
        return cell.wall ? "#" : ".";
      })
      .join("")
  );
};

export const buildCopilotSnapshot = (state: GameState): CopilotSnapshot => ({
  level: state.level,
  seed: state.seed,
  trainingFocus: state.maze.trainingGuide?.focus,
  robot: {
    name: state.robot.name,
    callSign: state.robot.callSign,
    position: state.position,
    facing: state.facing,
    foamCharges: state.foamCharges,
    meltdownTicks: state.meltdownTicks,
    meltdownLimit: state.meltdownLimit,
    lastMoveHitWall: state.lastMoveHitWall,
    currentTileMemory: getTileMemoryCount(state, state.position),
    aheadTileMemory: isBlockedAhead(state)
      ? null
      : getTileMemoryCount(state, getNextPosition(state.position, state.facing))
  },
  mission: {
    start: state.maze.start,
    extraction: state.maze.extraction,
    hotspots: state.hotspots.map((hotspot) => ({
      id: hotspot.id,
      position: hotspot.position,
      sealed: hotspot.sealed,
      radiationValue: hotspot.radiationValue
    })),
    plantRadiation: state.plantRadiation,
    radiationReduced: state.radiationReduced,
    actionsUsed: state.actionsUsed,
    blocksUsed: state.blocksUsed
  },
  maze: {
    width: state.maze.width,
    height: state.maze.height,
    legend: COPILOT_MAZE_LEGEND,
    rows: buildCopilotMazeRows(state)
  },
  program: {
    pseudoCode: programToPseudoCode(state.program),
    blocks: state.program.map(compactProgramBlock)
  },
  shortestPath: planShortestPath(state),
  availableBlocks: Object.values(blockDefinitions).map((definition) => ({
    type: definition.type,
    label: definition.label,
    description: definition.description,
    category: definition.category
  })),
  availableConditions: CONDITION_OPTIONS.map((condition) => ({
    type: condition.type,
    label: condition.label,
    help: condition.help
  }))
});

interface CopilotSession {
  authToken?: string | null;
  remainingTokens?: number;
  onCredits?: (credits: AICreditBalance[]) => void;
}

/** Routes are computed from the live mission and never require a network call. */
export const requestCopilot = async (
  game: GameState,
  mode: CopilotMode,
  question?: string,
  { authToken, remainingTokens, onCredits }: CopilotSession = {}
): Promise<CopilotResponse> => {
  const request: CopilotRequest = { mode, question, snapshot: buildCopilotSnapshot(game) };
  const fallback = buildSolverResponse(request);
  if (
    mode === "solve" || mode === "shortest_path" ||
    !authToken || !remainingTokens || remainingTokens <= 0
  ) return fallback;

  try {
    const response = await fetch("/api/copilot", {
      method: "POST",
      credentials: "omit",
      mode: "same-origin",
      redirect: "error",
      headers: {
        "Content-Type": "application/json",
        Authorization: authToken.startsWith("Bearer ") ? authToken : `Bearer ${authToken}`,
        "Idempotency-Key": crypto.randomUUID()
      },
      body: JSON.stringify(request),
      signal: AbortSignal.timeout(30_000)
    });
    if (!response.ok) return fallback;
    const data: unknown = await response.json();
    if (!isCopilotResponse(data)) return fallback;
    if (data.aiCredits) onCredits?.(data.aiCredits);
    return data;
  } catch {
    return fallback;
  }
};
