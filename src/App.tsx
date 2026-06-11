import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  Archive,
  BookOpen,
  Camera,
  Bot,
  Code2,
  Github,
  Info,
  LogOut,
  Map as MapIcon,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Shuffle,
  SkipForward,
  Volume2,
  VolumeX,
  Wrench,
  X,
  type LucideIcon
} from "lucide-react";
import AiCopilot from "./components/AiCopilot";
import CodePreview from "./components/CodePreview";
import FinalBossMiniGame from "./components/FinalBossMiniGame";
import GameScene, { CameraViewMode } from "./components/GameScene";
import HUD from "./components/HUD";
import MiniMap from "./components/MiniMap";
import MissionBriefing from "./components/MissionBriefing";
import ProgramEditor from "./components/ProgramEditor";
import Preloader from "./components/Preloader";
import RobotSelect from "./components/RobotSelect";
import type { CliCommand } from "./components/CommandTerminal";
import { getCodeplantClient, type CodeplantClient } from "./lib/codeplant";
import {
  isBackgroundMusicMuted,
  playIntroMusic,
  playBackgroundMusic,
  setBackgroundMusicMuted,
  stopIntroMusic,
  stopBackgroundMusic
} from "./game/audio";
import {
  blockDefinitions,
  CONDITION_OPTIONS,
  countBlocks,
  createBlock,
  programToPseudoCode
} from "./game/blocks";
import type {
  CopilotMode,
  CopilotProgramBlock,
  CopilotResponse,
  CopilotSnapshot
} from "./game/copilot";
import { executeNextInstruction, createExecutionRuntime } from "./game/interpreter";
import {
  HISTORICAL_FACTS,
  getNextHistoricalFact,
  type HistoricalFact
} from "./game/historicalFacts";
import { preloadGameAssets, PreloadProgress } from "./game/preloadAssets";
import { planShortestPath } from "./game/routePlanner";
import {
  buildTrainingProgram,
  generateMaze,
  getNextPosition,
  isWall,
  positionKey,
  samePosition
} from "./game/mazeGenerator";
import { calculateScore } from "./game/scoring";
import {
  ChildSlot,
  Direction,
  ExecutionRuntime,
  GameState,
  ProgramBlock,
  RobotConfig
} from "./game/types";
import { getRobotById } from "./game/robots";
import {
  CodeplantGameSdkApiError,
  createCodeplantIdempotencyKey,
  summarizeAICredits,
  type CodeplantAICreditSummary
} from "./sdk";

const GITHUB_REPO_URL = "https://github.com/codeplant-sa/reactor-logic";
const START_FACING_PREFERENCE: Direction[] = ["east", "south", "north", "west"];
const TRAINING_LEVEL_COUNT = 3;
const FIRST_GENERATED_LEVEL = TRAINING_LEVEL_COUNT + 1;
const VICTORY_SUMMARY_DELAY_MS = 1800;
const LEVEL_TRANSITION_DELAY_MS = 1450;
const MISSION_DURATION_SECONDS = 15 * 60;
const RUN_STEP_INTERVAL_MS = 100;
const TRAINING_COMPLETE_STORAGE_KEY = "reactor-logic.training-complete";
const TRAINING_DISABLED_STORAGE_KEY = "reactor-logic.training-disabled";
const HISTORICAL_ARCHIVE_STORAGE_KEY = "reactor-logic.historical-archive";
const FINAL_BOSS_COMPLETE_STORAGE_KEY = "reactor-logic.final-boss-complete";
const ACTIVE_MISSION_STORAGE_KEY = "reactor-logic.active-mission";
const SAVED_PROGRAM_STORAGE_PREFIX = "reactor-logic.saved-program";
const SAVED_PROGRAM_STORAGE_VERSION = 1;
const COPILOT_FLOAT_STORAGE_KEY = "reactor-logic.copilot-float";
const COPILOT_FLOAT_MARGIN = 12;
const COPILOT_FLOAT_WIDTH = 390;
const COPILOT_FLOAT_DEFAULT_HEIGHT = 340;
const COPILOT_FLOAT_MIN_VISIBLE_HEIGHT = 160;
const PINNED_MINIMAP_STORAGE_KEY = "reactor-logic.pinned-minimap";
const PINNED_MINIMAP_MARGIN = 10;
const FINAL_BOSS_FACT_TARGET = 25;
const CODEPLANT_PROFILE_SYNC_DELAY_MS = 900;
const CODEPLANT_ROUND_CHECKPOINT_ACTION_INTERVAL = 5;

interface CopilotFloatState {
  x: number;
  y: number;
  pinned: boolean;
}

interface OverlayPosition {
  x: number;
  y: number;
}

interface HistoricalHotspotMonitor {
  gameKey: string;
  sealedIds: Set<string>;
}

interface HistoricalPauseState {
  gameKey: string;
  resumeAfterDismiss: boolean;
}

interface ActiveCodeplantRound {
  gameKey: string;
  status: "starting" | "started" | "ending" | "ended";
  roundId?: string;
  promise?: Promise<string | undefined>;
}

interface CodeplantRoundCheckpoint {
  gameKey: string;
  actionsUsed: number;
  sealedCount: number;
}

interface StoredMissionDescriptor {
  robotId: string;
  level: number;
  seed: string;
}

interface RestoredMission {
  robot: RobotConfig;
  game: GameState;
  level: number;
  seedDraft: string;
}

type MissionTrayTabId =
  | "briefing"
  | "intel"
  | "code"
  | "tools";

type ExecutionMode = "program" | "cli";
type FinalBossMode = "campaign" | "playtest";

interface MissionTrayTab {
  id: MissionTrayTabId;
  label: string;
  Icon: LucideIcon;
}

const MISSION_TRAY_TABS: MissionTrayTab[] = [
  { id: "briefing", label: "Briefing", Icon: BookOpen },
  { id: "intel", label: "Sensors", Icon: Activity },
  { id: "code", label: "Code", Icon: Code2 },
  { id: "tools", label: "Tools", Icon: Wrench }
];

const DEFAULT_PINNED_MINIMAP_POSITION: OverlayPosition = { x: 24, y: 24 };

const readPinnedMinimapPosition = (): OverlayPosition => {
  try {
    const raw = window.localStorage.getItem(PINNED_MINIMAP_STORAGE_KEY);
    if (!raw) return DEFAULT_PINNED_MINIMAP_POSITION;

    const parsed = JSON.parse(raw) as Partial<OverlayPosition>;
    const x = parsed.x;
    const y = parsed.y;
    if (typeof x !== "number" || typeof y !== "number") {
      return DEFAULT_PINNED_MINIMAP_POSITION;
    }

    return { x, y };
  } catch {
    return DEFAULT_PINNED_MINIMAP_POSITION;
  }
};

const writePinnedMinimapPosition = (position: OverlayPosition) => {
  try {
    window.localStorage.setItem(
      PINNED_MINIMAP_STORAGE_KEY,
      JSON.stringify({
        x: Math.round(position.x),
        y: Math.round(position.y)
      })
    );
  } catch {
    // Local storage can be unavailable in private browsing or locked-down embeds.
  }
};

const getCopilotPanelWidth = (): number => {
  if (typeof window === "undefined") return COPILOT_FLOAT_WIDTH;
  return Math.min(
    COPILOT_FLOAT_WIDTH,
    Math.max(0, window.innerWidth - COPILOT_FLOAT_MARGIN * 2)
  );
};

const getDefaultCopilotFloatState = (): CopilotFloatState => {
  if (typeof window === "undefined") {
    return { x: COPILOT_FLOAT_MARGIN, y: 220, pinned: false };
  }

  const estimatedHeight = Math.min(
    COPILOT_FLOAT_DEFAULT_HEIGHT,
    Math.max(COPILOT_FLOAT_MIN_VISIBLE_HEIGHT, window.innerHeight * 0.62)
  );

  return {
    x: COPILOT_FLOAT_MARGIN,
    y: Math.max(
      COPILOT_FLOAT_MARGIN,
      window.innerHeight - estimatedHeight - 64
    ),
    pinned: false
  };
};

const clampCopilotFloatState = (
  state: CopilotFloatState
): CopilotFloatState => {
  if (typeof window === "undefined") return state;

  const panelWidth = getCopilotPanelWidth();
  const maxX = Math.max(
    COPILOT_FLOAT_MARGIN,
    window.innerWidth - panelWidth - COPILOT_FLOAT_MARGIN
  );
  const maxY = Math.max(
    COPILOT_FLOAT_MARGIN,
    window.innerHeight - COPILOT_FLOAT_MIN_VISIBLE_HEIGHT - COPILOT_FLOAT_MARGIN
  );

  return {
    ...state,
    x: Math.min(Math.max(state.x, COPILOT_FLOAT_MARGIN), maxX),
    y: Math.min(Math.max(state.y, COPILOT_FLOAT_MARGIN), maxY)
  };
};

const getCopilotPanelMaxHeight = (y: number): number => {
  if (typeof window === "undefined") return 540;

  return Math.min(
    540,
    Math.max(
      COPILOT_FLOAT_MIN_VISIBLE_HEIGHT,
      window.innerHeight - y - COPILOT_FLOAT_MARGIN
    ),
    Math.max(COPILOT_FLOAT_MIN_VISIBLE_HEIGHT, window.innerHeight * 0.72)
  );
};

const readCopilotFloatState = (): CopilotFloatState => {
  const fallback = getDefaultCopilotFloatState();

  try {
    const raw = window.localStorage.getItem(COPILOT_FLOAT_STORAGE_KEY);
    if (!raw) return fallback;

    const parsed = JSON.parse(raw) as Partial<CopilotFloatState>;
    const x = parsed.x;
    const y = parsed.y;
    if (typeof x !== "number" || typeof y !== "number") {
      return fallback;
    }

    return clampCopilotFloatState({
      x,
      y,
      pinned: parsed.pinned === true
    });
  } catch {
    return fallback;
  }
};

const writeCopilotFloatState = (state: CopilotFloatState) => {
  try {
    window.localStorage.setItem(
      COPILOT_FLOAT_STORAGE_KEY,
      JSON.stringify({
        x: Math.round(state.x),
        y: Math.round(state.y),
        pinned: state.pinned
      })
    );
  } catch {
    // Local storage can be unavailable in private browsing or locked-down embeds.
  }
};

const readTrainingComplete = (): boolean => {
  try {
    return window.localStorage.getItem(TRAINING_COMPLETE_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
};

const writeTrainingComplete = () => {
  try {
    window.localStorage.setItem(TRAINING_COMPLETE_STORAGE_KEY, "true");
  } catch {
    // Local storage can be unavailable in private browsing or locked-down embeds.
  }
};

const readTrainingDisabled = (): boolean => {
  try {
    return window.localStorage.getItem(TRAINING_DISABLED_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
};

const writeTrainingDisabled = (disabled: boolean) => {
  try {
    window.localStorage.setItem(
      TRAINING_DISABLED_STORAGE_KEY,
      disabled ? "true" : "false"
    );
  } catch {
    // Local storage can be unavailable in private browsing or locked-down embeds.
  }
};

const sortFactIdsByUnlockOrder = (factIds: number[]): number[] => {
  const order = new Map(
    HISTORICAL_FACTS.map((fact) => [fact.id, fact.unlockOrder])
  );
  return [...factIds].sort((left, right) => {
    const leftOrder = order.get(left) ?? Number.MAX_SAFE_INTEGER;
    const rightOrder = order.get(right) ?? Number.MAX_SAFE_INTEGER;
    return leftOrder - rightOrder;
  });
};

const readUnlockedHistoricalFactIds = (): number[] => {
  try {
    const raw = window.localStorage.getItem(HISTORICAL_ARCHIVE_STORAGE_KEY);
    if (!raw) return [];

    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];

    const validFactIds = new Set(HISTORICAL_FACTS.map((fact) => fact.id));
    const cleaned = parsed.filter(
      (factId): factId is number =>
        typeof factId === "number" &&
        Number.isInteger(factId) &&
        validFactIds.has(factId)
    );

    return sortFactIdsByUnlockOrder([...new Set(cleaned)]);
  } catch {
    return [];
  }
};

const writeUnlockedHistoricalFactIds = (factIds: number[]) => {
  try {
    window.localStorage.setItem(
      HISTORICAL_ARCHIVE_STORAGE_KEY,
      JSON.stringify(sortFactIdsByUnlockOrder(factIds))
    );
  } catch {
    // Local storage can be unavailable in private browsing or locked-down embeds.
  }
};

const readFinalBossComplete = (): boolean => {
  try {
    return window.localStorage.getItem(FINAL_BOSS_COMPLETE_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
};

const readTeacherMode = (): boolean => {
  try {
    return new URLSearchParams(window.location.search).get("mode") === "teacher";
  } catch {
    return false;
  }
};

const writeFinalBossComplete = () => {
  try {
    window.localStorage.setItem(FINAL_BOSS_COMPLETE_STORAGE_KEY, "true");
  } catch {
    // Local storage can be unavailable in private browsing or locked-down embeds.
  }
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const getMissionDescriptor = (state: GameState): StoredMissionDescriptor => ({
  robotId: state.robot.id,
  level: state.level,
  seed: state.seed
});

const getSavedProgramStorageKey = ({
  robotId,
  level,
  seed
}: StoredMissionDescriptor): string =>
  `${SAVED_PROGRAM_STORAGE_PREFIX}.v${SAVED_PROGRAM_STORAGE_VERSION}.${robotId}.${level}.${encodeURIComponent(seed)}`;

const readActiveMissionDescriptor = (): StoredMissionDescriptor | null => {
  try {
    const raw = window.localStorage.getItem(ACTIVE_MISSION_STORAGE_KEY);
    if (!raw) return null;

    const parsed = JSON.parse(raw);
    if (!isRecord(parsed)) return null;

    const { robotId, level, seed } = parsed;
    if (
      typeof robotId !== "string" ||
      typeof seed !== "string" ||
      typeof level !== "number" ||
      !Number.isInteger(level) ||
      level < 1
    ) {
      return null;
    }

    return { robotId, level, seed };
  } catch {
    return null;
  }
};

const writeActiveMissionDescriptor = (descriptor: StoredMissionDescriptor) => {
  try {
    window.localStorage.setItem(
      ACTIVE_MISSION_STORAGE_KEY,
      JSON.stringify(descriptor)
    );
  } catch {
    // Local storage can be unavailable in private browsing or locked-down embeds.
  }
};

const clearActiveMissionDescriptor = () => {
  try {
    window.localStorage.removeItem(ACTIVE_MISSION_STORAGE_KEY);
  } catch {
    // Local storage can be unavailable in private browsing or locked-down embeds.
  }
};

const sanitizeProgramParams = (
  value: unknown
): ProgramBlock["params"] => {
  if (!isRecord(value)) return {};

  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, string | number | boolean] => {
        const [, paramValue] = entry;
        return (
          typeof paramValue === "string" ||
          typeof paramValue === "boolean" ||
          (typeof paramValue === "number" && Number.isFinite(paramValue))
        );
      }
    )
  );
};

const sanitizeProgramBlock = (value: unknown): ProgramBlock | null => {
  if (!isRecord(value)) return null;

  const { id, type } = value;
  if (
    typeof id !== "string" ||
    id.length === 0 ||
    typeof type !== "string" ||
    !blockDefinitions[type]
  ) {
    return null;
  }

  const definition = blockDefinitions[type];
  const params = sanitizeProgramParams(value.params);
  const children = isRecord(value.children) ? value.children : undefined;
  const sanitizedChildren: ProgramBlock["children"] = {};

  definition.childSlots?.forEach((slot: ChildSlot) => {
    const rawChildren = children?.[slot];
    if (!Array.isArray(rawChildren)) return;

    sanitizedChildren[slot] = rawChildren
      .map(sanitizeProgramBlock)
      .filter((block): block is ProgramBlock => Boolean(block));
  });

  return {
    id,
    type,
    params,
    children:
      Object.keys(sanitizedChildren).length > 0
        ? sanitizedChildren
        : undefined
  };
};

const readSavedProgram = (
  descriptor: StoredMissionDescriptor
): ProgramBlock[] | null => {
  try {
    const raw = window.localStorage.getItem(
      getSavedProgramStorageKey(descriptor)
    );
    if (!raw) return null;

    const parsed = JSON.parse(raw);
    const rawProgram = Array.isArray(parsed)
      ? parsed
      : isRecord(parsed) && Array.isArray(parsed.program)
        ? parsed.program
        : null;
    if (!rawProgram) return null;

    return rawProgram
      .map(sanitizeProgramBlock)
      .filter((block): block is ProgramBlock => Boolean(block));
  } catch {
    return null;
  }
};

const writeSavedProgram = (
  descriptor: StoredMissionDescriptor,
  program: ProgramBlock[]
) => {
  try {
    const storageKey = getSavedProgramStorageKey(descriptor);
    if (program.length === 0) {
      window.localStorage.removeItem(storageKey);
      return;
    }

    window.localStorage.setItem(
      storageKey,
      JSON.stringify({
        version: SAVED_PROGRAM_STORAGE_VERSION,
        updatedAt: Date.now(),
        program
      })
    );
  } catch {
    // Local storage can be unavailable in private browsing or locked-down embeds.
  }
};

const writeSavedProgramForState = (state: GameState) => {
  const descriptor = getMissionDescriptor(state);
  writeActiveMissionDescriptor(descriptor);
  writeSavedProgram(descriptor, state.program);
};

const getHistoricalGameKey = (state: GameState): string =>
  `${state.level}:${state.seed}`;

const getCodeplantRoundGameKey = (state: GameState): string =>
  `${state.robot.id}:${state.level}:${state.seed}`;

const isTerminalExecutionStatus = (
  status: GameState["executionStatus"]
): boolean => status === "success" || status === "failed";

const getSealedHotspotCount = (state: GameState): number =>
  state.hotspots.filter((hotspot) => hotspot.sealed).length;

const getCodeplantRoundState = (state: GameState): Record<string, unknown> => ({
  level: state.level,
  seed: state.seed,
  robotId: state.robot.id,
  robotCallSign: state.robot.callSign,
  position: state.position,
  facing: state.facing,
  executionStatus: state.executionStatus,
  actionsUsed: state.actionsUsed,
  blocksUsed: state.blocksUsed,
  sealedHotspots: getSealedHotspotCount(state),
  totalHotspots: state.hotspots.length,
  foamCharges: state.foamCharges,
  meltdownTicks: state.meltdownTicks,
  meltdownLimit: state.meltdownLimit,
  radiationReduced: Math.round(state.radiationReduced),
  failureReason: state.failureReason,
  score: state.score
    ? {
        totalScore: state.score.totalScore,
        stars: state.score.stars
      }
    : undefined
});

const buildCodeplantAchievements = ({
  trainingComplete,
  finalBossComplete,
  unlockedHistoricalFactIds
}: {
  trainingComplete: boolean;
  finalBossComplete: boolean;
  unlockedHistoricalFactIds: number[];
}): string[] => {
  const achievements = new Set<string>();

  if (trainingComplete) achievements.add("training-complete");
  if (finalBossComplete) achievements.add("final-boss-complete");
  if (unlockedHistoricalFactIds.length >= FINAL_BOSS_FACT_TARGET) {
    achievements.add("historical-archive-complete");
  }
  unlockedHistoricalFactIds.forEach((factId) =>
    achievements.add(`historical-record-${factId}`)
  );

  return [...achievements];
};

const formatAiTokenCount = (tokens: number): string => {
  if (tokens >= 1_000_000) {
    return `${(tokens / 1_000_000).toFixed(1)}M`;
  }
  if (tokens >= 1_000) {
    return `${Math.round(tokens / 100) / 10}k`;
  }
  return `${tokens}`;
};

const getSealedHotspotIds = (state: GameState): Set<string> =>
  new Set(
    state.hotspots
      .filter((hotspot) => hotspot.sealed)
      .map((hotspot) => hotspot.id)
  );

const getStartingLevel = (): number =>
  readTrainingComplete() || readTrainingDisabled() ? FIRST_GENERATED_LEVEL : 1;

const chooseStartFacing = (maze: GameState["maze"]): Direction =>
  START_FACING_PREFERENCE.find(
    (direction) => !isWall(maze, getNextPosition(maze.start, direction))
  ) ?? "east";

const failFromExplosionTimer = (state: GameState): GameState => ({
  ...state,
  meltdownTicks: 0,
  executionStatus: "failed",
  failureReason: "Reactor gauge reached explosion threshold.",
  activeBlockId: undefined,
  missionLog: [
    "Explosion threshold reached. Mission failed.",
    ...state.missionLog
  ].slice(0, 12)
});

const formatMissionTime = (seconds: number): string => {
  const safeSeconds = Math.max(0, Math.ceil(seconds));
  const minutes = Math.floor(safeSeconds / 60);
  const remainingSeconds = safeSeconds % 60;
  return `${minutes}:${remainingSeconds.toString().padStart(2, "0")}`;
};

const createGameState = (
  robot: RobotConfig,
  level: number,
  seed?: string,
  program: ProgramBlock[] = []
): GameState => {
  const maze = generateMaze(level, seed);
  const startFacing = chooseStartFacing(maze);
  const hotspots = maze.hotspots.map((hotspot) => ({ ...hotspot, sealed: false }));
  const foamCharges = maze.initialFoam + robot.extraFoamCharges;
  const meltdownLimit = MISSION_DURATION_SECONDS;
  const meltdownTicks = meltdownLimit;
  const plantRadiation =
    maze.baseRadiation +
    hotspots.reduce((total, hotspot) => total + hotspot.radiationValue, 0);

  const missionLog = [
    `Level ${level} ready. Seal ${hotspots.length} hotspots, then reach extraction.`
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
    facing: startFacing,
    program,
    variables: { counter: 0 },
    memory: {},
    hotspots,
    foamCharges,
    meltdownTicks,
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

const applyProgramToGameState = (
  state: GameState,
  program: ProgramBlock[]
): GameState => ({
  ...state,
  program,
  blocksUsed: countBlocks(program)
});

const cliActionToBlockType = (action: CliCommand["action"]): string => {
  switch (action) {
    case "forward":
      return "moveForward";
    case "left":
      return "turnLeft";
    case "right":
      return "turnRight";
    case "foam":
      return "deployFoam";
    default:
      return "moveForward";
  }
};

const createCliExecutionBlocks = (commands: CliCommand[]): ProgramBlock[] =>
  commands.flatMap((command) =>
    Array.from({ length: command.repeat }, () =>
      createBlock(cliActionToBlockType(command.action))
    )
  );

const formatCliStepCount = (count: number): string =>
  `${count} CLI ${count === 1 ? "step" : "steps"}`;

const restoreSavedProgram = (state: GameState): GameState => {
  const savedProgram = readSavedProgram(getMissionDescriptor(state));
  return savedProgram === null
    ? state
    : applyProgramToGameState(state, savedProgram);
};

const createRestoredActiveMission = (): RestoredMission | null => {
  const descriptor = readActiveMissionDescriptor();
  if (!descriptor) return null;

  try {
    const robot = getRobotById(descriptor.robotId);
    const program = readSavedProgram(descriptor) ?? [];
    const game = createGameState(
      robot,
      descriptor.level,
      descriptor.seed,
      program
    );

    return {
      robot,
      game,
      level: game.level,
      seedDraft: game.seed
    };
  } catch {
    clearActiveMissionDescriptor();
    return null;
  }
};

function ScorePanel({ state }: { state: GameState }) {
  if (!state.score && state.executionStatus !== "failed") {
    return null;
  }

  if (state.executionStatus === "failed") {
    return (
      <section className="result-panel failed">
        <h2>Mission incomplete</h2>
        <p>{state.failureReason}</p>
      </section>
    );
  }

  const score = state.score ?? calculateScore(state);

  return (
    <section className="result-panel success">
      <h2>Mission complete</h2>
      <div className="score-total">
        <strong>{score.totalScore}</strong>
        <span>Stars: {score.stars} / 5</span>
      </div>
      <dl className="score-grid">
        <div>
          <dt>Hotspots sealed</dt>
          <dd>{state.hotspots.length}/{state.hotspots.length}</dd>
        </div>
        <div>
          <dt>Radiation reduced</dt>
          <dd>{score.radiationReduced}</dd>
        </div>
        <div>
          <dt>Actions used vs par</dt>
          <dd>{score.actionsUsed} / {score.parActions}</dd>
        </div>
        <div>
          <dt>Blocks used</dt>
          <dd>{score.blocksUsed}</dd>
        </div>
        <div>
          <dt>Time left</dt>
          <dd>{formatMissionTime(score.meltdownTicksRemaining)}</dd>
        </div>
      </dl>
    </section>
  );
}

const getTileMemoryCount = (
  state: GameState,
  position: { x: number; y: number }
): number => Math.min(2, Math.max(0, state.memory[positionKey(position)] ?? 0));

const formatTileMemory = (count: number): string => {
  if (count <= 0) return "unmarked";
  return count === 1 ? "once" : "twice";
};

function SensorPanel({ state }: { state: GameState }) {
  if (!state.robot.sensorHints) {
    return null;
  }

  const next = getNextPosition(state.position, state.facing);
  const onHotspot = state.hotspots.some(
    (hotspot) => !hotspot.sealed && samePosition(hotspot.position, state.position)
  );
  const hotspotAhead = state.hotspots.some(
    (hotspot) => !hotspot.sealed && samePosition(hotspot.position, next)
  );
  const wallAhead = isWall(state.maze, next);
  const currentMemory = formatTileMemory(getTileMemoryCount(state, state.position));
  const aheadMemory = wallAhead
    ? "wall"
    : formatTileMemory(getTileMemoryCount(state, next));

  return (
    <section className="sensor-panel">
      <div className="panel-heading">
        <span>Sora Sensor Hints</span>
        <small>Read-only values</small>
      </div>
      <dl>
        <div>
          <dt>wall_ahead()</dt>
          <dd>{wallAhead ? "true" : "false"}</dd>
        </div>
        <div>
          <dt>bumped_wall()</dt>
          <dd>{state.lastMoveHitWall ? "true" : "false"}</dd>
        </div>
        <div>
          <dt>on_hotspot()</dt>
          <dd>{onHotspot ? "true" : "false"}</dd>
        </div>
        <div>
          <dt>hotspot_ahead()</dt>
          <dd>{hotspotAhead ? "true" : "false"}</dd>
        </div>
        <div>
          <dt>counter</dt>
          <dd>{state.variables.counter}</dd>
        </div>
        <div>
          <dt>current tile memory</dt>
          <dd>{currentMemory}</dd>
        </div>
        <div>
          <dt>ahead tile memory</dt>
          <dd>{aheadMemory}</dd>
        </div>
      </dl>
    </section>
  );
}

function TrainingPanel({ state }: { state: GameState }) {
  const guide = state.maze.trainingGuide;
  if (!guide) {
    return null;
  }

  return (
    <section className="training-panel">
      <div className="panel-heading">
        <span>{guide.title}</span>
        <small>{guide.focus}</small>
      </div>
      <p>{guide.summary}</p>
      <ul>
        {guide.concepts.map((concept) => (
          <li key={concept}>{concept}</li>
        ))}
      </ul>
    </section>
  );
}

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

const buildCopilotSnapshot = (state: GameState): CopilotSnapshot => ({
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
    aheadTileMemory: isWall(state.maze, getNextPosition(state.position, state.facing))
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

const readCopilotError = (payload: unknown): string | undefined => {
  if (
    typeof payload === "object" &&
    payload !== null &&
    !Array.isArray(payload) &&
    "error" in payload &&
    typeof payload.error === "string"
  ) {
    return payload.error;
  }
  return undefined;
};

function MissionSummaryModal({
  state,
  onContinue,
  onQuit,
  transitioning = false
}: {
  state: GameState;
  onContinue: () => void;
  onQuit: () => void;
  transitioning?: boolean;
}) {
  if (state.executionStatus !== "success") {
    return null;
  }

  const score = state.score ?? calculateScore(state);
  const tilesMoved = Math.max(0, state.pathTrace.length - 1);
  const sealed = state.hotspots.filter((hotspot) => hotspot.sealed).length;

  return (
    <div className="mission-summary-overlay" role="presentation">
      <section
        className="mission-summary-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="mission-summary-title"
      >
        <div className="summary-header">
          <div>
            <span>Level {state.level} complete</span>
            <h2 id="mission-summary-title">Mission Summary</h2>
          </div>
          <div className="summary-score">
            <strong>{score.totalScore}</strong>
            <span>{score.stars} / 5 stars</span>
          </div>
        </div>
        <dl className="summary-grid">
          <div>
            <dt>Tiles moved</dt>
            <dd>{tilesMoved}</dd>
          </div>
          <div>
            <dt>Actions used</dt>
            <dd>{score.actionsUsed} / {score.parActions}</dd>
          </div>
          <div>
            <dt>Hotspots sealed</dt>
            <dd>{sealed} / {state.hotspots.length}</dd>
          </div>
          <div>
            <dt>Radiation reduced</dt>
            <dd>{score.radiationReduced}</dd>
          </div>
          <div>
            <dt>Foam remaining</dt>
            <dd>{score.foamRemaining}</dd>
          </div>
          <div>
            <dt>Blocks used</dt>
            <dd>{score.blocksUsed}</dd>
          </div>
          <div>
            <dt>Time left</dt>
            <dd>{formatMissionTime(score.meltdownTicksRemaining)}</dd>
          </div>
        </dl>
        <div className="summary-actions">
          <button
            type="button"
            className="secondary-action"
            disabled={transitioning}
            onClick={onQuit}
          >
            Quit
          </button>
          <button
            type="button"
            className="primary-action"
            disabled={transitioning}
            onClick={onContinue}
          >
            {transitioning ? "Loading" : "Continue"}
          </button>
        </div>
      </section>
    </div>
  );
}

function HistoricalRecordModal({
  fact,
  onDismiss
}: {
  fact: HistoricalFact;
  onDismiss: () => void;
}) {
  return (
    <div className="historical-record-overlay" role="presentation">
      <section
        className={`historical-record-card ${fact.category}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`historical-record-title-${fact.id}`}
      >
        <div className="historical-record-topline">
          <span>Historical record unlocked</span>
          <button type="button" title="Dismiss record" onClick={onDismiss}>
            <X size={15} />
          </button>
        </div>
        <div className="historical-timeline-marker">
          <span>{fact.year}</span>
          <i aria-hidden />
          <strong>{fact.timestamp}</strong>
        </div>
        <h2 id={`historical-record-title-${fact.id}`}>{fact.title}</h2>
        <p className="historical-record-text">{fact.shortText}</p>
        {fact.detailedText ? (
          <p className="historical-record-detail">{fact.detailedText}</p>
        ) : null}
        <div className="historical-record-footer">
          <span>New Historical Record Added</span>
          <button type="button" onClick={onDismiss}>
            Continue
          </button>
        </div>
      </section>
    </div>
  );
}

function HistoricalArchivePanel({
  unlockedFactIds
}: {
  unlockedFactIds: number[];
}) {
  const unlockedFacts = new Set(unlockedFactIds);

  return (
    <section className="historical-archive tray-panel">
      <div className="historical-archive-heading">
        <span>
          <Archive size={15} />
          Historical Archive
        </span>
        <small>
          {unlockedFacts.size}/{HISTORICAL_FACTS.length}
        </small>
      </div>
      <ol className="historical-archive-list">
        {HISTORICAL_FACTS.map((fact) => {
          const unlocked = unlockedFacts.has(fact.id);
          return (
            <li
              key={fact.id}
              className={unlocked ? "unlocked" : "locked"}
              data-category={fact.category}
            >
              <div className="archive-record-heading">
                <span>{unlocked ? fact.title : `Record ${fact.unlockOrder}`}</span>
                <small>{unlocked ? fact.timestamp : "Locked"}</small>
              </div>
              <p>
                {unlocked
                  ? fact.detailedText ?? fact.shortText
                  : "Neutralize another hotspot to unlock this record."}
              </p>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function GitHubLink() {
  return (
    <a
      className="github-link"
      href={GITHUB_REPO_URL}
      target="_blank"
      rel="noreferrer"
      aria-label="Open project on GitHub"
    >
      <Github size={18} />
    </a>
  );
}

function CodePlantCorner() {
  return (
    <a
      className="codeplant-corner"
      href="https://codeplant.co.za"
      target="_blank"
      rel="noreferrer"
      aria-label="Visit CodePlant"
    >
      <span className="codeplant-logo" aria-hidden />
    </a>
  );
}

export default function App() {
  const [teacherMode] = useState(readTeacherMode);
  const [initialMission] = useState<RestoredMission | null>(
    createRestoredActiveMission
  );
  const [selectedRobot, setSelectedRobot] = useState<RobotConfig | null>(
    () => initialMission?.robot ?? null
  );
  const [game, setGame] = useState<GameState | null>(
    () => initialMission?.game ?? null
  );
  const [trainingComplete, setTrainingComplete] = useState(readTrainingComplete);
  const [trainingDisabled, setTrainingDisabled] = useState(readTrainingDisabled);
  const [assetsReady, setAssetsReady] = useState(false);
  const [briefingEntered, setBriefingEntered] = useState(false);
  const [preloadProgress, setPreloadProgress] = useState<PreloadProgress>({
    loaded: 0,
    total: 4,
    label: "Starting asset check"
  });
  const [preloadError, setPreloadError] = useState<string | undefined>();
  const [level, setLevel] = useState(
    () => initialMission?.level ?? getStartingLevel()
  );
  const [seedDraft, setSeedDraft] = useState(
    () => initialMission?.seedDraft ?? ""
  );
  const [trayOpen, setTrayOpen] = useState(false);
  const [copilotOpen, setCopilotOpen] = useState(false);
  const [copilotFloat, setCopilotFloat] = useState(readCopilotFloatState);
  const [pinnedMinimapPosition, setPinnedMinimapPosition] = useState(
    readPinnedMinimapPosition
  );
  const [activeTrayTab, setActiveTrayTab] =
    useState<MissionTrayTabId>("briefing");
  const [unlockedHistoricalFactIds, setUnlockedHistoricalFactIds] = useState(
    readUnlockedHistoricalFactIds
  );
  const [activeHistoricalFact, setActiveHistoricalFact] =
    useState<HistoricalFact | null>(null);
  const [showMissionSummary, setShowMissionSummary] = useState(false);
  const [finalBossComplete, setFinalBossComplete] = useState(
    readFinalBossComplete
  );
  const [finalBossMode, setFinalBossMode] = useState<FinalBossMode | null>(null);
  const [levelTransitionLabel, setLevelTransitionLabel] = useState<string | null>(
    null
  );
  const [mapPinned, setMapPinned] = useState(true);
  const [cameraViewMode, setCameraViewMode] = useState<CameraViewMode>("robot");
  const [musicMuted, setMusicMuted] = useState(isBackgroundMusicMuted());
  const [aiCreditSummary, setAiCreditSummary] =
    useState<CodeplantAICreditSummary | null>(null);
  const codeplantClientRef = useRef<CodeplantClient | null>(null);
  const codeplantRoundRef = useRef<ActiveCodeplantRound | null>(null);
  const codeplantHighScoreRef = useRef<number | undefined>();
  const codeplantProfileSyncTimerRef = useRef<number | null>(null);
  const codeplantCheckpointRef = useRef<CodeplantRoundCheckpoint | null>(null);
  const runtimeRef = useRef<ExecutionRuntime | null>(null);
  const cliQueueRef = useRef<ProgramBlock[]>([]);
  const executionModeRef = useRef<ExecutionMode | null>(null);
  const levelTransitionTimerRef = useRef<number | null>(null);
  const historicalPauseRef = useRef<HistoricalPauseState | null>(null);
  const historicalHotspotMonitorRef =
    useRef<HistoricalHotspotMonitor | null>(null);
  const playfieldRef = useRef<HTMLElement | null>(null);
  const pinnedMinimapRef = useRef<HTMLDivElement | null>(null);
  const pinnedMinimapDragRef = useRef<{
    pointerId: number;
    offsetX: number;
    offsetY: number;
  } | null>(null);
  const copilotPanelRef = useRef<HTMLElement | null>(null);
  const copilotDragRef = useRef<{
    pointerId: number;
    offsetX: number;
    offsetY: number;
  } | null>(null);
  const finalBossUnlocked =
    unlockedHistoricalFactIds.length >= FINAL_BOSS_FACT_TARGET;

  const getCodeplant = useCallback(async (): Promise<CodeplantClient> => {
    if (codeplantClientRef.current) {
      return codeplantClientRef.current;
    }

    const client = await getCodeplantClient();
    codeplantClientRef.current = client;
    return client;
  }, []);

  const updateCodeplantCredits = useCallback(
    (aiCredits: Parameters<typeof summarizeAICredits>[0]) => {
      setAiCreditSummary(summarizeAICredits(aiCredits));
    },
    []
  );

  const buildCodeplantProfileState = useCallback(
    (state: GameState | null = game): Record<string, unknown> => ({
      version: 1,
      trainingComplete,
      trainingDisabled,
      finalBossComplete,
      unlockedHistoricalFactIds,
      activeMission: state
        ? {
            ...getMissionDescriptor(state),
            executionStatus: state.executionStatus,
            program: state.program,
            score: state.score?.totalScore
          }
        : null
    }),
    [
      finalBossComplete,
      game,
      trainingComplete,
      trainingDisabled,
      unlockedHistoricalFactIds
    ]
  );

  const syncCodeplantGameProfile = useCallback(
    async (state: GameState | null = game) => {
      const client = await getCodeplant();
      if (!client.getAuthToken()) {
        return;
      }

      const score =
        state?.executionStatus === "success"
          ? (state.score ?? calculateScore(state)).totalScore
          : undefined;
      const currentHighScore = codeplantHighScoreRef.current ?? 0;
      const highScore =
        score !== undefined && score > currentHighScore ? score : undefined;
      const response = await client.sdk.updateGameProfile({
        state: buildCodeplantProfileState(state),
        metadata: {
          lastLevel: state?.level,
          lastSeed: state?.seed,
          lastRobotId: state?.robot.id,
          historicalRecordsUnlocked: unlockedHistoricalFactIds.length
        },
        achievements: buildCodeplantAchievements({
          trainingComplete,
          finalBossComplete,
          unlockedHistoricalFactIds
        }),
        highScore
      });

      if (response.game?.highScore !== undefined) {
        codeplantHighScoreRef.current = response.game.highScore;
      }
      updateCodeplantCredits(response.aiCredits);
    },
    [
      buildCodeplantProfileState,
      finalBossComplete,
      game,
      getCodeplant,
      trainingComplete,
      unlockedHistoricalFactIds,
      updateCodeplantCredits
    ]
  );

  const startCodeplantRound = useCallback(
    (state: GameState, trigger: string): Promise<string | undefined> => {
      const gameKey = getCodeplantRoundGameKey(state);
      const activeRound = codeplantRoundRef.current;
      if (
        activeRound &&
        activeRound.gameKey === gameKey &&
        activeRound.status !== "ended"
      ) {
        return activeRound.promise ?? Promise.resolve(activeRound.roundId);
      }

      const promise = (async () => {
        try {
          const client = await getCodeplant();
          if (!client.getAuthToken()) {
            codeplantRoundRef.current = {
              gameKey,
              status: "started",
              promise: Promise.resolve(undefined)
            };
            return undefined;
          }

          const response = await client.sdk.startRound({
            metadata: {
              level: state.level,
              seed: state.seed,
              robotId: state.robot.id,
              trigger
            },
            state: getCodeplantRoundState(state)
          });
          const current = codeplantRoundRef.current;
          if (current?.gameKey === gameKey) {
            current.roundId = response.round.id;
            current.status = "started";
          }
          updateCodeplantCredits(response.aiCredits);
          return response.round.id;
        } catch (error) {
          console.warn("Codeplant startRound failed", error);
          const current = codeplantRoundRef.current;
          if (current?.gameKey === gameKey) {
            current.status = "started";
          }
          return undefined;
        }
      })();

      codeplantRoundRef.current = {
        gameKey,
        status: "starting",
        promise
      };
      return promise;
    },
    [getCodeplant, updateCodeplantCredits]
  );

  const checkpointCodeplantRound = useCallback(
    (state: GameState) => {
      const gameKey = getCodeplantRoundGameKey(state);
      const activeRound = codeplantRoundRef.current;
      if (
        !activeRound ||
        activeRound.gameKey !== gameKey ||
        activeRound.status === "ending" ||
        activeRound.status === "ended"
      ) {
        return;
      }

      void (async () => {
        try {
          const roundId = activeRound.roundId ?? (await activeRound.promise);
          if (!roundId) return;

          const client = await getCodeplant();
          if (!client.getAuthToken()) return;

          const response = await client.sdk.updateRound(roundId, {
            state: getCodeplantRoundState(state)
          });
          updateCodeplantCredits(response.aiCredits);
        } catch (error) {
          console.warn("Codeplant updateRound checkpoint failed", error);
        }
      })();
    },
    [getCodeplant, updateCodeplantCredits]
  );

  const finishCodeplantRound = useCallback(
    (state: GameState) => {
      const gameKey = getCodeplantRoundGameKey(state);
      const activeRound = codeplantRoundRef.current;
      if (
        !activeRound ||
        activeRound.gameKey !== gameKey ||
        activeRound.status === "ending" ||
        activeRound.status === "ended"
      ) {
        return;
      }

      activeRound.status = "ending";
      void (async () => {
        try {
          const roundId = activeRound.roundId ?? (await activeRound.promise);
          if (!roundId) {
            activeRound.status = "ended";
            return;
          }

          const client = await getCodeplant();
          if (!client.getAuthToken()) {
            activeRound.status = "ended";
            return;
          }

          const score = state.score ?? calculateScore(state);
          const input = {
            score: score.totalScore,
            result:
              state.executionStatus === "success"
                ? "success"
                : state.failureReason ?? "failed",
            metadata: {
              level: state.level,
              seed: state.seed,
              robotId: state.robot.id,
              stars: score.stars
            },
            state: getCodeplantRoundState(state)
          };
          const response =
            state.executionStatus === "success"
              ? await client.sdk.finishRound(roundId, input)
              : await client.sdk.failRound(roundId, input);
          updateCodeplantCredits(response.aiCredits);
          activeRound.status = "ended";
          await syncCodeplantGameProfile(state);
        } catch (error) {
          activeRound.status = "ended";
          console.warn("Codeplant finishRound failed", error);
        }
      })();
    },
    [getCodeplant, syncCodeplantGameProfile, updateCodeplantCredits]
  );

  const abandonCodeplantRound = useCallback(
    (state: GameState | null, reason: string) => {
      if (!state) return;

      const gameKey = getCodeplantRoundGameKey(state);
      const activeRound = codeplantRoundRef.current;
      if (
        !activeRound ||
        activeRound.gameKey !== gameKey ||
        activeRound.status === "ending" ||
        activeRound.status === "ended"
      ) {
        return;
      }

      activeRound.status = "ending";
      void (async () => {
        try {
          const roundId = activeRound.roundId ?? (await activeRound.promise);
          if (!roundId) {
            activeRound.status = "ended";
            return;
          }

          const client = await getCodeplant();
          if (!client.getAuthToken()) {
            activeRound.status = "ended";
            return;
          }

          const response = await client.sdk.abandonRound(roundId, {
            result: reason,
            metadata: {
              level: state.level,
              seed: state.seed,
              robotId: state.robot.id
            },
            state: getCodeplantRoundState(state)
          });
          updateCodeplantCredits(response.aiCredits);
        } catch (error) {
          console.warn("Codeplant abandonRound failed", error);
        } finally {
          activeRound.status = "ended";
        }
      })();
    },
    [getCodeplant, updateCodeplantCredits]
  );

  const resetRuntime = () => {
    runtimeRef.current = null;
    cliQueueRef.current = [];
    executionModeRef.current = null;
  };

  const clearLevelTransitionTimer = () => {
    if (levelTransitionTimerRef.current !== null) {
      window.clearTimeout(levelTransitionTimerRef.current);
      levelTransitionTimerRef.current = null;
    }
  };

  const clearHistoricalRecordOverlay = () => {
    historicalPauseRef.current = null;
    setActiveHistoricalFact(null);
  };

  useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | undefined;

    void getCodeplant()
      .then(async (client) => {
        if (!active) return;

        unsubscribe = client.sdk.onProfileChange((event) => {
          if (!active) return;
          updateCodeplantCredits(event.aiCredits);
          if ("game" in event && event.game?.highScore !== undefined) {
            codeplantHighScoreRef.current = event.game.highScore;
          }
        });

        if (!client.getAuthToken()) {
          return;
        }

        const response = await client.sdk.getGameProfile();
        if (!active) return;

        updateCodeplantCredits(response.aiCredits);
        if (response.game?.highScore !== undefined) {
          codeplantHighScoreRef.current = response.game.highScore;
        }

        const profileState = response.game?.state;
        if (!isRecord(profileState)) {
          return;
        }

        if (profileState.trainingComplete === true) {
          writeTrainingComplete();
          setTrainingComplete(true);
        }

        if (typeof profileState.trainingDisabled === "boolean") {
          writeTrainingDisabled(profileState.trainingDisabled);
          setTrainingDisabled(profileState.trainingDisabled);
        }

        if (profileState.finalBossComplete === true) {
          writeFinalBossComplete();
          setFinalBossComplete(true);
        }

        if (Array.isArray(profileState.unlockedHistoricalFactIds)) {
          const profileFactIds = profileState.unlockedHistoricalFactIds.filter(
            (factId): factId is number =>
              typeof factId === "number" && Number.isInteger(factId)
          );
          if (profileFactIds.length > 0) {
            setUnlockedHistoricalFactIds((previous) => {
              const merged = sortFactIdsByUnlockOrder([
                ...new Set([...previous, ...profileFactIds])
              ]);
              writeUnlockedHistoricalFactIds(merged);
              return merged;
            });
          }
        }
      })
      .catch((error) => {
        console.warn("Codeplant profile hydration failed", error);
      });

    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [getCodeplant, updateCodeplantCredits]);

  const skipTrainingLevels = trainingComplete || trainingDisabled;

  const updateTrainingDisabled = (disabled: boolean) => {
    writeTrainingDisabled(disabled);
    setTrainingDisabled(disabled);
  };

  const dismissHistoricalFact = useCallback(() => {
    setActiveHistoricalFact(null);

    const pauseState = historicalPauseRef.current;
    historicalPauseRef.current = null;

    if (!pauseState?.resumeAfterDismiss) {
      return;
    }

    setGame((previous) =>
      previous &&
      getHistoricalGameKey(previous) === pauseState.gameKey &&
      previous.executionStatus === "paused"
        ? { ...previous, executionStatus: "running" }
        : previous
    );
  }, []);

  const showHistoricalFact = useCallback(
    (
      fact: HistoricalFact,
      resumeAfterDismiss: boolean,
      gameKey: string
    ) => {
      historicalPauseRef.current = { gameKey, resumeAfterDismiss };
      setActiveHistoricalFact(fact);
    },
    []
  );

  const completeFinalBoss = useCallback(() => {
    setShowMissionSummary(false);
    if (finalBossMode === "playtest") {
      setGame((previous) =>
        previous
          ? {
              ...previous,
              executionStatus: "paused",
              missionLog: [
                "Final boss playtest cleared.",
                ...previous.missionLog
              ].slice(0, 12)
            }
          : previous
      );
      return;
    }

    writeFinalBossComplete();
    setFinalBossComplete(true);
    setGame((previous) =>
      previous
        ? {
            ...previous,
            executionStatus: "paused",
            missionLog: [
              "Radioactive Godzilla contained. Reactor Logic cleared.",
              ...previous.missionLog
            ].slice(0, 12)
          }
        : previous
    );
  }, [finalBossMode]);

  const closeFinalBoss = useCallback(() => {
    setFinalBossMode(null);
  }, []);

  const openFinalBossPlaytest = useCallback(() => {
    if (!teacherMode) return;

    setFinalBossMode("playtest");
    setShowMissionSummary(false);
    setCameraViewMode("overhead");
    setTrayOpen(false);
    setCopilotOpen(false);
    setGame((previous) =>
      previous && previous.executionStatus === "running"
        ? { ...previous, executionStatus: "paused" }
        : previous
    );
  }, [teacherMode]);

  useEffect(() => {
    let active = true;

    preloadGameAssets((progress) => {
      if (active) {
        setPreloadProgress(progress);
      }
    })
      .then(() => {
        if (active) {
          setAssetsReady(true);
        }
      })
      .catch((error: unknown) => {
        if (active) {
          setPreloadError(
            error instanceof Error ? error.message : "Unable to load game assets."
          );
        }
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(
    () => () => {
      clearLevelTransitionTimer();
      if (codeplantProfileSyncTimerRef.current !== null) {
        window.clearTimeout(codeplantProfileSyncTimerRef.current);
        codeplantProfileSyncTimerRef.current = null;
      }
    },
    []
  );

  useEffect(() => {
    if (codeplantProfileSyncTimerRef.current !== null) {
      window.clearTimeout(codeplantProfileSyncTimerRef.current);
    }

    codeplantProfileSyncTimerRef.current = window.setTimeout(() => {
      codeplantProfileSyncTimerRef.current = null;
      void syncCodeplantGameProfile().catch((error) => {
        console.warn("Codeplant updateGameProfile failed", error);
      });
    }, CODEPLANT_PROFILE_SYNC_DELAY_MS);

    return () => {
      if (codeplantProfileSyncTimerRef.current !== null) {
        window.clearTimeout(codeplantProfileSyncTimerRef.current);
        codeplantProfileSyncTimerRef.current = null;
      }
    };
  }, [
    finalBossComplete,
    game?.executionStatus,
    game?.level,
    game?.program,
    game?.robot.id,
    game?.seed,
    syncCodeplantGameProfile,
    trainingComplete,
    trainingDisabled,
    unlockedHistoricalFactIds
  ]);

  useEffect(() => {
    if (!game) return;
    writeSavedProgramForState(game);
  }, [game?.program, game?.robot.id, game?.level, game?.seed]);

  useEffect(() => {
    if (!game) {
      codeplantCheckpointRef.current = null;
      return;
    }

    if (isTerminalExecutionStatus(game.executionStatus)) {
      finishCodeplantRound(game);
      return;
    }

    if (game.executionStatus === "idle" || game.actionsUsed <= 0) {
      return;
    }

    const gameKey = getCodeplantRoundGameKey(game);
    const sealedCount = getSealedHotspotCount(game);
    const previousCheckpoint = codeplantCheckpointRef.current;
    const shouldCheckpoint =
      !previousCheckpoint ||
      previousCheckpoint.gameKey !== gameKey ||
      sealedCount !== previousCheckpoint.sealedCount ||
      game.actionsUsed - previousCheckpoint.actionsUsed >=
        CODEPLANT_ROUND_CHECKPOINT_ACTION_INTERVAL;

    if (!shouldCheckpoint) {
      return;
    }

    codeplantCheckpointRef.current = {
      gameKey,
      actionsUsed: game.actionsUsed,
      sealedCount
    };
    checkpointCodeplantRound(game);
  }, [
    checkpointCodeplantRound,
    finishCodeplantRound,
    game?.actionsUsed,
    game?.executionStatus,
    game?.foamCharges,
    game?.level,
    game?.radiationReduced,
    game?.robot.id,
    game?.seed,
    game?.hotspots
  ]);

  const beginMission = (robot: RobotConfig, nextLevel = level, seed?: string) => {
    if (game && !isTerminalExecutionStatus(game.executionStatus)) {
      abandonCodeplantRound(game, "mission-replaced");
    }
    clearLevelTransitionTimer();
    clearHistoricalRecordOverlay();
    setLevelTransitionLabel(null);
    setShowMissionSummary(false);
    resetRuntime();
    const created = restoreSavedProgram(createGameState(robot, nextLevel, seed));
    stopIntroMusic();
    setSelectedRobot(robot);
    setLevel(created.level);
    setSeedDraft(created.seed);
    setGame(created);
    setBackgroundMusicMuted(musicMuted);
    if (!musicMuted) {
      playBackgroundMusic();
    }
  };

  const enterBriefing = () => {
    setBriefingEntered(true);
    setBackgroundMusicMuted(musicMuted);
    if (!musicMuted && game) {
      stopIntroMusic();
      playBackgroundMusic();
    } else if (!musicMuted) {
      playIntroMusic();
    }
  };

  const toggleMusic = () => {
    const nextMuted = !musicMuted;
    setMusicMuted(nextMuted);
    setBackgroundMusicMuted(nextMuted);
    if (!nextMuted && game) {
      playBackgroundMusic();
    }
  };

  const executeStep = useCallback((nextStatus: GameState["executionStatus"]) => {
    if (game && !isTerminalExecutionStatus(game.executionStatus)) {
      void startCodeplantRound(
        game,
        nextStatus === "running" ? "run-step" : "manual-step"
      );
    }

    const queuedCliBlock = cliQueueRef.current[0];
    const shouldExecuteCli =
      Boolean(queuedCliBlock) ||
      (executionModeRef.current === "cli" &&
        game?.executionStatus === "running");

    if (shouldExecuteCli) {
      if (!queuedCliBlock) {
        executionModeRef.current = null;
        setGame((previous) =>
          previous && previous.executionStatus === "running"
            ? { ...previous, executionStatus: "idle", activeBlockId: undefined }
            : previous
        );
        return;
      }

      setGame((previous) => {
        if (!previous) return previous;
        if (previous.executionStatus === "failed" || previous.executionStatus === "success") {
          cliQueueRef.current = [];
          executionModeRef.current = null;
          return previous;
        }

        const remainingCliBlocks = cliQueueRef.current.slice(1);
        const result = executeNextInstruction(
          {
            ...previous,
            executionStatus: "running",
            activeBlockId: undefined
          },
          createExecutionRuntime([queuedCliBlock])
        );
        let nextState = result.state;
        cliQueueRef.current =
          nextState.executionStatus === "failed" ||
          nextState.executionStatus === "success"
            ? []
            : remainingCliBlocks;
        executionModeRef.current =
          nextState.executionStatus === "failed" ||
          nextState.executionStatus === "success"
            ? null
            : cliQueueRef.current.length > 0 || nextStatus === "running"
              ? "cli"
              : null;

        if (
          nextState.executionStatus !== "failed" &&
          nextState.executionStatus !== "success"
        ) {
          nextState = {
            ...nextState,
            executionStatus:
              cliQueueRef.current.length > 0 ? nextStatus : "idle",
            activeBlockId:
              cliQueueRef.current.length > 0 ? nextState.activeBlockId : undefined
          };
        }
        if (nextState.executionStatus === "success") {
          nextState = { ...nextState, score: calculateScore(nextState) };
        }
        return nextState;
      });
      return;
    }

    setGame((previous) => {
      if (!previous) return previous;
      if (previous.executionStatus === "failed" || previous.executionStatus === "success") {
        return previous;
      }
      executionModeRef.current = "program";
      const runtime =
        runtimeRef.current ?? createExecutionRuntime(previous.program);
      const result = executeNextInstruction(
        {
          ...previous,
          executionStatus: previous.executionStatus === "idle" ? "running" : previous.executionStatus
        },
        runtime
      );
      runtimeRef.current = result.runtime;
      let nextState = result.state;
      if (
        nextState.executionStatus !== "failed" &&
        nextState.executionStatus !== "success"
      ) {
        nextState = { ...nextState, executionStatus: nextStatus };
      }
      if (nextState.executionStatus === "success") {
        nextState = { ...nextState, score: calculateScore(nextState) };
      }
      return nextState;
    });
  }, [
    game?.executionStatus,
    game?.level,
    game?.robot.id,
    game?.seed,
    startCodeplantRound
  ]);

  useEffect(() => {
    if (game?.executionStatus !== "running") {
      return undefined;
    }

    const timer = window.setInterval(
      () => executeStep("running"),
      RUN_STEP_INTERVAL_MS
    );
    return () => window.clearInterval(timer);
  }, [executeStep, game?.executionStatus]);

  useEffect(() => {
    if (
      !game ||
      game.executionStatus === "failed" ||
      game.executionStatus === "success"
    ) {
      return undefined;
    }

    const timer = window.setInterval(() => {
      setGame((previous) => {
        if (
          !previous ||
          previous.executionStatus === "failed" ||
          previous.executionStatus === "success"
        ) {
          return previous;
        }

        const meltdownTicks = Math.max(0, previous.meltdownTicks - 1);
        if (meltdownTicks <= 0) {
          return failFromExplosionTimer(previous);
        }

        return {
          ...previous,
          meltdownTicks
        };
      });
    }, 1000);

    return () => window.clearInterval(timer);
  }, [game?.executionStatus, game?.level, game?.seed]);

  useEffect(() => {
    if (!game) {
      historicalHotspotMonitorRef.current = null;
      return;
    }

    const gameKey = getHistoricalGameKey(game);
    const sealedIds = getSealedHotspotIds(game);
    const previous = historicalHotspotMonitorRef.current;

    if (
      !previous ||
      previous.gameKey !== gameKey ||
      sealedIds.size < previous.sealedIds.size
    ) {
      historicalHotspotMonitorRef.current = { gameKey, sealedIds };
      return;
    }

    const hasNewlySealedHotspot = [...sealedIds].some(
      (hotspotId) => !previous.sealedIds.has(hotspotId)
    );
    historicalHotspotMonitorRef.current = { gameKey, sealedIds };

    if (activeHistoricalFact || !hasNewlySealedHotspot) {
      return;
    }

    const nextFact = getNextHistoricalFact(unlockedHistoricalFactIds);
    if (!nextFact) {
      return;
    }

    const resumeAfterDismiss = game.executionStatus === "running";
    const archiveMessage = `Historical record unlocked: ${nextFact.title}.`;
    const nextUnlockedFactIds = sortFactIdsByUnlockOrder([
      ...unlockedHistoricalFactIds,
      nextFact.id
    ]);

    setUnlockedHistoricalFactIds(nextUnlockedFactIds);
    writeUnlockedHistoricalFactIds(nextUnlockedFactIds);
    setGame((previousState) => {
      if (!previousState || getHistoricalGameKey(previousState) !== gameKey) {
        return previousState;
      }

      return {
        ...previousState,
        executionStatus:
          previousState.executionStatus === "running"
            ? "paused"
            : previousState.executionStatus,
        missionLog: [archiveMessage, ...previousState.missionLog].slice(0, 12)
      };
    });
    showHistoricalFact(nextFact, resumeAfterDismiss, gameKey);
  }, [
    activeHistoricalFact,
    game,
    showHistoricalFact,
    unlockedHistoricalFactIds
  ]);

  useEffect(() => {
    if (
      !game ||
      !finalBossUnlocked ||
      finalBossComplete ||
      activeHistoricalFact ||
      finalBossMode
    ) {
      return;
    }

    setFinalBossMode("campaign");
    setShowMissionSummary(false);
    setCameraViewMode("overhead");
    setTrayOpen(false);
    setCopilotOpen(false);
    setGame((previous) =>
      previous && previous.executionStatus === "running"
        ? { ...previous, executionStatus: "paused" }
        : previous
    );
  }, [
    activeHistoricalFact,
    finalBossComplete,
    finalBossMode,
    finalBossUnlocked,
    game?.executionStatus
  ]);

  useEffect(() => {
    if (
      !trainingComplete &&
      game?.executionStatus === "success" &&
      game.level === TRAINING_LEVEL_COUNT
    ) {
      writeTrainingComplete();
      setTrainingComplete(true);
    }
  }, [game?.executionStatus, game?.level, trainingComplete]);

  useEffect(() => {
    if (game?.executionStatus !== "success") {
      setShowMissionSummary(false);
      return undefined;
    }

    setShowMissionSummary(false);
    const timer = window.setTimeout(() => {
      setShowMissionSummary(true);
    }, VICTORY_SUMMARY_DELAY_MS);

    return () => window.clearTimeout(timer);
  }, [game?.executionStatus, game?.level, game?.seed]);

  const handleProgramChange = (program: ProgramBlock[]) => {
    resetRuntime();
    setGame((previous) =>
      previous
        ? {
            ...previous,
            program,
            blocksUsed: countBlocks(program),
            executionStatus:
              previous.executionStatus === "running" ? "paused" : previous.executionStatus,
            activeBlockId: undefined
          }
        : previous
    );
  };

  const handleCliCommand = (commands: CliCommand[]): string[] => {
    if (!game) {
      return ["No active mission."];
    }

    if (game.executionStatus === "running") {
      return ["Pause the running program before using CLI."];
    }

    if (game.executionStatus === "failed" || game.executionStatus === "success") {
      return ["Mission ended. Reset robot to continue."];
    }

    if (cliQueueRef.current.length > 0) {
      return [
        "CLI batch is paused. Press Run to continue or reset robot before entering more commands."
      ];
    }

    resetRuntime();
    cliQueueRef.current = createCliExecutionBlocks(commands);
    executionModeRef.current = "cli";
    void startCodeplantRound(game, "cli");
    setGame((previous) =>
      previous
        ? {
            ...previous,
            executionStatus: "running",
            activeBlockId: undefined
          }
        : previous
    );
    return [
      `Queued ${formatCliStepCount(cliQueueRef.current.length)}. Executing one step at a time.`
    ];
  };

  const resetRobot = (programOverride?: ProgramBlock[]) => {
    if (!game) return;
    if (!isTerminalExecutionStatus(game.executionStatus)) {
      abandonCodeplantRound(game, "robot-reset");
    }
    clearLevelTransitionTimer();
    clearHistoricalRecordOverlay();
    setLevelTransitionLabel(null);
    setShowMissionSummary(false);
    resetRuntime();
    const program = programOverride ?? game.program;
    const reset = createGameState(game.robot, game.level, game.seed, program);
    setGame(reset);
    setSeedDraft(reset.seed);
  };

  const resetLevel = () => {
    if (!game) return;
    if (!isTerminalExecutionStatus(game.executionStatus)) {
      abandonCodeplantRound(game, "level-reset");
    }
    clearLevelTransitionTimer();
    clearHistoricalRecordOverlay();
    setLevelTransitionLabel(null);
    setShowMissionSummary(false);
    resetRuntime();
    const reset = createGameState(game.robot, game.level, game.seed, []);
    setGame(reset);
    setSeedDraft(reset.seed);
  };

  const quitMission = () => {
    if (game && !isTerminalExecutionStatus(game.executionStatus)) {
      abandonCodeplantRound(game, "mission-quit");
    }
    clearLevelTransitionTimer();
    clearHistoricalRecordOverlay();
    clearActiveMissionDescriptor();
    setLevelTransitionLabel(null);
    setShowMissionSummary(false);
    setSelectedRobot(null);
    setGame(null);
    setTrayOpen(false);
    stopBackgroundMusic();
    if (!musicMuted) {
      playIntroMusic();
    }
    resetRuntime();
  };

  const newLevel = () => {
    if (
      !selectedRobot ||
      levelTransitionLabel ||
      levelTransitionTimerRef.current !== null
    ) {
      return;
    }
    const nextLevel =
      skipTrainingLevels && level < FIRST_GENERATED_LEVEL
        ? FIRST_GENERATED_LEVEL
        : level + 1;
    if (game && !isTerminalExecutionStatus(game.executionStatus)) {
      abandonCodeplantRound(game, "new-level");
    }
    resetRuntime();
    clearHistoricalRecordOverlay();
    setShowMissionSummary(false);
    setLevelTransitionLabel(`Loading level ${nextLevel}`);
    clearLevelTransitionTimer();
    levelTransitionTimerRef.current = window.setTimeout(() => {
      const created = restoreSavedProgram(
        createGameState(selectedRobot, nextLevel)
      );
      resetRuntime();
      setLevel(created.level);
      setGame(created);
      setSeedDraft(created.seed);
      setLevelTransitionLabel(null);
      levelTransitionTimerRef.current = null;
    }, LEVEL_TRANSITION_DELAY_MS);
  };

  const loadSeed = () => {
    if (!selectedRobot) return;
    const targetLevel =
      skipTrainingLevels && level < FIRST_GENERATED_LEVEL
        ? FIRST_GENERATED_LEVEL
        : level;
    beginMission(selectedRobot, targetLevel, seedDraft);
  };

  const loadTrainingProgram = () => {
    if (!game) return;
    const program = buildTrainingProgram(
      game.maze,
      chooseStartFacing(game.maze),
      game.robot
    );
    const guide = game.maze.trainingGuide;
    const trainingMessage = guide
      ? `${guide.referenceLabel.replace(/^Load /, "")} loaded into the command list.`
      : "Generic sweep algorithm loaded into the command list.";
    resetRuntime();
    setGame((previous) =>
      previous
        ? {
            ...previous,
            program,
            blocksUsed: countBlocks(program),
            executionStatus:
              previous.executionStatus === "running" ? "paused" : previous.executionStatus,
            activeBlockId: undefined,
            missionLog: [
              trainingMessage,
              ...previous.missionLog
            ].slice(0, 12)
          }
        : previous
    );
  };

  const askCopilot = useCallback(
    async (
      mode: CopilotMode,
      question?: string
    ): Promise<CopilotResponse> => {
      if (!game) {
        throw new Error("No active mission.");
      }

      if (aiCreditSummary && aiCreditSummary.remainingTokens <= 0) {
        throw new Error("Out of AI credits.");
      }

      const aiUsageEventKey = createCodeplantIdempotencyKey("copilot");
      const response = await fetch("/api/copilot", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          mode,
          question,
          snapshot: buildCopilotSnapshot(game)
        })
      });

      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        payload = undefined;
      }

      if (!response.ok) {
        throw new Error(
          readCopilotError(payload) ??
            `Copilot request failed (${response.status} ${response.statusText}).`
        );
      }

      const copilotResponse = payload as CopilotResponse;
      if (copilotResponse.aiUsage) {
        try {
          const client = await getCodeplant();
          if (client.getAuthToken()) {
            const activeRound = codeplantRoundRef.current;
            const roundId =
              activeRound?.gameKey === getCodeplantRoundGameKey(game)
                ? activeRound.roundId ?? (await activeRound.promise)
                : undefined;
            const usageResponse = await client.sdk.recordAIUsage(
              {
                roundId,
                operation: `copilot:${mode}`,
                model: copilotResponse.aiUsage.model,
                usage: copilotResponse.aiUsage,
                metadata: {
                  mode,
                  level: game.level,
                  seed: game.seed,
                  robotId: game.robot.id,
                  questionAsked: Boolean(question?.trim())
                }
              },
              { idempotencyKey: aiUsageEventKey }
            );
            updateCodeplantCredits(usageResponse.aiCredits);
          }
        } catch (error) {
          if (
            error instanceof CodeplantGameSdkApiError &&
            error.status === 402
          ) {
            throw new Error("Out of AI credits.");
          }
          console.warn("Codeplant AI usage tracking failed", error);
        }
      }

      return copilotResponse;
    },
    [aiCreditSummary, game, getCodeplant, updateCodeplantCredits]
  );

  const updateCopilotPinned = useCallback((pinned: boolean) => {
    setCopilotFloat((previous) => {
      const next = clampCopilotFloatState({ ...previous, pinned });
      writeCopilotFloatState(next);
      return next;
    });
  }, []);

  const beginCopilotDrag = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0 || copilotFloat.pinned) return;

      const panel = copilotPanelRef.current;
      if (!panel) return;

      const rect = panel.getBoundingClientRect();
      copilotDragRef.current = {
        pointerId: event.pointerId,
        offsetX: event.clientX - rect.left,
        offsetY: event.clientY - rect.top
      };
      event.currentTarget.setPointerCapture(event.pointerId);
      event.preventDefault();
    },
    [copilotFloat.pinned]
  );

  const moveCopilotDrag = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const drag = copilotDragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;

      const nextX = event.clientX - drag.offsetX;
      const nextY = event.clientY - drag.offsetY;
      setCopilotFloat((previous) =>
        clampCopilotFloatState({ ...previous, x: nextX, y: nextY })
      );
      event.preventDefault();
    },
    []
  );

  const finishCopilotDrag = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const drag = copilotDragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;

      copilotDragRef.current = null;
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }

      setCopilotFloat((previous) => {
        const next = clampCopilotFloatState(previous);
        writeCopilotFloatState(next);
        return next;
      });
    },
    []
  );

  const nudgeCopilot = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (copilotFloat.pinned) return;

      const step = event.shiftKey ? 32 : 12;
      const movement: Record<string, [number, number]> = {
        ArrowUp: [0, -step],
        ArrowDown: [0, step],
        ArrowLeft: [-step, 0],
        ArrowRight: [step, 0]
      };
      const delta = movement[event.key];
      if (!delta) return;

      event.preventDefault();
      setCopilotFloat((previous) => {
        const next = clampCopilotFloatState({
          ...previous,
          x: previous.x + delta[0],
          y: previous.y + delta[1]
        });
        writeCopilotFloatState(next);
        return next;
      });
    },
    [copilotFloat.pinned]
  );

  const clampPinnedMinimapPosition = useCallback(
    (position: OverlayPosition): OverlayPosition => {
      const playfield = playfieldRef.current;
      if (!playfield) return position;

      const minimap = pinnedMinimapRef.current;
      const minimapWidth = minimap?.offsetWidth ?? 248;
      const minimapHeight = minimap?.offsetHeight ?? 248;
      const maxX = Math.max(
        PINNED_MINIMAP_MARGIN,
        playfield.clientWidth - minimapWidth - PINNED_MINIMAP_MARGIN
      );
      const maxY = Math.max(
        PINNED_MINIMAP_MARGIN,
        playfield.clientHeight - minimapHeight - PINNED_MINIMAP_MARGIN
      );

      return {
        x: Math.min(Math.max(position.x, PINNED_MINIMAP_MARGIN), maxX),
        y: Math.min(Math.max(position.y, PINNED_MINIMAP_MARGIN), maxY)
      };
    },
    []
  );

  const beginPinnedMinimapDrag = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;

      const minimap = pinnedMinimapRef.current;
      if (!minimap) return;

      const rect = minimap.getBoundingClientRect();
      pinnedMinimapDragRef.current = {
        pointerId: event.pointerId,
        offsetX: event.clientX - rect.left,
        offsetY: event.clientY - rect.top
      };
      event.currentTarget.setPointerCapture(event.pointerId);
      event.preventDefault();
      event.stopPropagation();
    },
    []
  );

  const movePinnedMinimapDrag = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const drag = pinnedMinimapDragRef.current;
      const playfield = playfieldRef.current;
      if (!drag || drag.pointerId !== event.pointerId || !playfield) return;

      const playfieldRect = playfield.getBoundingClientRect();
      setPinnedMinimapPosition((previous) =>
        clampPinnedMinimapPosition({
          ...previous,
          x: event.clientX - playfieldRect.left - drag.offsetX,
          y: event.clientY - playfieldRect.top - drag.offsetY
        })
      );
      event.preventDefault();
      event.stopPropagation();
    },
    [clampPinnedMinimapPosition]
  );

  const finishPinnedMinimapDrag = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const drag = pinnedMinimapDragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;

      pinnedMinimapDragRef.current = null;
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }

      setPinnedMinimapPosition((previous) => {
        const next = clampPinnedMinimapPosition(previous);
        writePinnedMinimapPosition(next);
        return next;
      });
      event.stopPropagation();
    },
    [clampPinnedMinimapPosition]
  );

  const nudgePinnedMinimap = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      const step = event.shiftKey ? 32 : 12;
      const movement: Record<string, [number, number]> = {
        ArrowUp: [0, -step],
        ArrowDown: [0, step],
        ArrowLeft: [-step, 0],
        ArrowRight: [step, 0]
      };
      const delta = movement[event.key];
      if (!delta) return;

      event.preventDefault();
      event.stopPropagation();
      setPinnedMinimapPosition((previous) => {
        const next = clampPinnedMinimapPosition({
          x: previous.x + delta[0],
          y: previous.y + delta[1]
        });
        writePinnedMinimapPosition(next);
        return next;
      });
    },
    [clampPinnedMinimapPosition]
  );

  useEffect(() => {
    const handleResize = () => {
      setCopilotFloat((previous) => {
        const next = clampCopilotFloatState(previous);
        writeCopilotFloatState(next);
        return next;
      });
      setPinnedMinimapPosition((previous) => {
        const next = clampPinnedMinimapPosition(previous);
        writePinnedMinimapPosition(next);
        return next;
      });
    };

    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, [clampPinnedMinimapPosition]);

  useEffect(() => {
    if (!mapPinned) return undefined;

    const frame = window.requestAnimationFrame(() => {
      setPinnedMinimapPosition((previous) => {
        const next = clampPinnedMinimapPosition(previous);
        writePinnedMinimapPosition(next);
        return next;
      });
    });

    return () => window.cancelAnimationFrame(frame);
  }, [clampPinnedMinimapPosition, mapPinned]);

  useEffect(() => {
    if (!copilotOpen) return;

    setCopilotFloat((previous) => {
      const next = clampCopilotFloatState(previous);
      writeCopilotFloatState(next);
      return next;
    });
  }, [copilotOpen]);

  const hasQueuedCliCommands = cliQueueRef.current.length > 0;
  const canRun = Boolean(
    game &&
      (game.program.length > 0 || hasQueuedCliCommands) &&
      game.executionStatus !== "failed" &&
      game.executionStatus !== "success"
  );

  const runProgram = () => {
    if (!game || !canRun || game.executionStatus === "running") return;
    void startCodeplantRound(
      game,
      cliQueueRef.current.length > 0 ? "cli-run" : "program-run"
    );
    if (cliQueueRef.current.length > 0) {
      executionModeRef.current = "cli";
      setGame((previous) =>
        previous ? { ...previous, executionStatus: "running" } : previous
      );
      return;
    }
    executionModeRef.current = "program";
    if (!runtimeRef.current) {
      runtimeRef.current = createExecutionRuntime(game.program);
    }
    setGame((previous) =>
      previous ? { ...previous, executionStatus: "running" } : previous
    );
  };

  const copilotPanelHeight = Math.round(
    getCopilotPanelMaxHeight(copilotFloat.y)
  );
  const copilotDrawerStyle: React.CSSProperties & {
    "--copilot-panel-height": string;
  } = {
    left: Math.round(copilotFloat.x),
    top: Math.round(copilotFloat.y),
    "--copilot-panel-height": `${copilotPanelHeight}px`
  };

  if (!assetsReady || !briefingEntered) {
    return (
      <Preloader
        loaded={preloadProgress.loaded}
        total={preloadProgress.total}
        label={preloadProgress.label}
        ready={assetsReady}
        error={preloadError}
        onEnter={enterBriefing}
        repoLink={<GitHubLink />}
        brandLink={<CodePlantCorner />}
      />
    );
  }

  if (!selectedRobot || !game) {
    return (
      <main className="landing-screen">
        <GitHubLink />
        <section className="landing-title-lockup" aria-label="Game title">
          <h1>Reactor Logic</h1>
        </section>
        <CodePlantCorner />
        <div className="landing-inner">
          <MissionBriefing />
          <RobotSelect
            onSelect={(robot) =>
              beginMission(
                robot,
                skipTrainingLevels ? FIRST_GENERATED_LEVEL : 1
              )
            }
          />
        </div>
      </main>
    );
  }

  const activeTrayTabConfig =
    MISSION_TRAY_TABS.find((tab) => tab.id === activeTrayTab) ??
    MISSION_TRAY_TABS[0];
  const activeTrayPanelId = `mission-tray-panel-${activeTrayTab}`;
  const activeTrayTabId = `mission-tray-tab-${activeTrayTab}`;
  const missionTrayContent = (() => {
    switch (activeTrayTab) {
      case "briefing":
        return (
          <>
            <MissionBriefing compact />
            <HistoricalArchivePanel
              unlockedFactIds={unlockedHistoricalFactIds}
            />
            <TrainingPanel state={game} />
            <ScorePanel state={game} />
          </>
        );
      case "intel":
        return <SensorPanel state={game} />;
      case "code":
        return <CodePreview program={game.program} />;
      case "tools":
        return (
          <section className="tray-panel">
            <div className="panel-heading">
              <span>Level Tools</span>
              <small>Replay and level options</small>
            </div>
            <div className="tray-actions">
              <button type="button" onClick={resetLevel}>
                <RefreshCw size={15} />
                Reset level
              </button>
              <button
                type="button"
                disabled={Boolean(levelTransitionLabel)}
                onClick={newLevel}
              >
                <Shuffle size={15} />
                New level
              </button>
            </div>
            {teacherMode ? (
              <div className="final-boss-playtest-card">
                <div>
                  <span>Final boss</span>
                  <strong>Radioactive Godzilla</strong>
                </div>
                <button type="button" onClick={openFinalBossPlaytest}>
                  <Activity size={15} />
                  Playtest final boss
                </button>
              </div>
            ) : null}
            <label className="training-skip-setting tray-setting">
              <input
                type="checkbox"
                checked={trainingDisabled}
                onChange={(event) =>
                  updateTrainingDisabled(event.currentTarget.checked)
                }
              />
              <span>Disable training levels (1-3)</span>
            </label>
            <div className="seed-row tray-seed-row">
              <label>
                Seed
                <input
                  value={seedDraft}
                  onChange={(event) => setSeedDraft(event.target.value)}
                />
              </label>
              <button type="button" onClick={loadSeed}>
                Load
              </button>
              <button
                type="button"
                title="Quit to robot selection"
                onClick={quitMission}
              >
                <LogOut size={15} />
                Quit mission
              </button>
            </div>
          </section>
        );
    }
  })();

  return (
    <main className="game-layout">
      <HUD
        state={game}
        bottomLeading={
          <button
            type="button"
            className={`hud-copilot-toggle ${copilotOpen ? "active" : ""}`}
            aria-pressed={copilotOpen}
            aria-expanded={copilotOpen}
            aria-controls="ai-copilot-drawer"
            title="Toggle AI Copilot"
            onClick={() => setCopilotOpen((open) => !open)}
          >
            <Bot size={15} />
            <span>Copilot</span>
          </button>
        }
        controls={
          <>
            <button
              type="button"
              disabled={!canRun || game.executionStatus === "running"}
              onClick={runProgram}
            >
              <Play size={15} />
              Run
            </button>
            <button
              type="button"
              disabled={!canRun || game.executionStatus === "running"}
              onClick={() => executeStep("paused")}
            >
              <SkipForward size={15} />
              Step
            </button>
            <button
              type="button"
              disabled={game.executionStatus !== "running"}
              onClick={() =>
                setGame((previous) =>
                  previous ? { ...previous, executionStatus: "paused" } : previous
                )
              }
            >
              <Pause size={15} />
              Pause
            </button>
            <button type="button" onClick={() => resetRobot()}>
              <RotateCcw size={15} />
              Reset robot
            </button>
            <button
              type="button"
              title="Quit to robot selection"
              onClick={quitMission}
            >
              <LogOut size={15} />
              Quit
            </button>
            <button
              type="button"
              className={`audio-toggle ${!musicMuted ? "active" : ""}`}
              aria-pressed={!musicMuted}
              onClick={toggleMusic}
            >
              {musicMuted ? <VolumeX size={15} /> : <Volume2 size={15} />}
              {musicMuted ? "Muted" : "Music"}
            </button>
            <button
              type="button"
              className={`map-pin-toggle ${mapPinned ? "active" : ""}`}
              aria-pressed={mapPinned}
              onClick={() => setMapPinned((pinned) => !pinned)}
            >
              <MapIcon size={15} />
              {mapPinned ? "Hide map" : "Pin map"}
            </button>
            <button
              type="button"
              className={`view-toggle ${cameraViewMode === "robot" ? "active" : ""}`}
              aria-pressed={cameraViewMode === "robot"}
              onClick={() =>
                setCameraViewMode((mode) => (mode === "overhead" ? "robot" : "overhead"))
              }
            >
              <Camera size={15} />
              {cameraViewMode === "robot" ? "Robot cam" : "Overhead"}
            </button>
            <button
              type="button"
              className={`tray-toggle ${trayOpen ? "active" : ""}`}
              aria-expanded={trayOpen}
              aria-controls="mission-tray"
              onClick={() => setTrayOpen((open) => !open)}
            >
              <Info size={15} />
              Mission tray
            </button>
          </>
        }
      />
      <section className="playfield-zone" ref={playfieldRef}>
        <GameScene state={game} viewMode={cameraViewMode} />
        {mapPinned ? (
          <div
            ref={pinnedMinimapRef}
            className="pinned-minimap"
            style={{
              left: Math.round(pinnedMinimapPosition.x),
              top: Math.round(pinnedMinimapPosition.y)
            }}
            role="group"
            aria-label="Pinned draggable minimap"
            tabIndex={0}
            title="Drag minimap"
            onKeyDown={nudgePinnedMinimap}
          >
            <MiniMap
              state={game}
              compact
              dragHandleProps={{
                "aria-label": "Drag minimap",
                onPointerDown: beginPinnedMinimapDrag,
                onPointerMove: movePinnedMinimapDrag,
                onPointerUp: finishPinnedMinimapDrag,
                onPointerCancel: finishPinnedMinimapDrag,
                title: "Drag minimap"
              }}
            />
          </div>
        ) : null}
      </section>
      <aside
        id="mission-tray"
        className={`mission-tray ${trayOpen ? "open" : ""}`}
        aria-hidden={!trayOpen}
      >
        {trayOpen ? (
          <>
            <div className="tray-header">
              <div>
                <strong>Mission Tray</strong>
                <span>{activeTrayTabConfig.label}</span>
              </div>
              <button
                type="button"
                title="Close tray"
                onClick={() => setTrayOpen(false)}
              >
                <X size={16} />
              </button>
            </div>
            <div className="tray-body">
              <nav
                className="tray-tabs"
                role="tablist"
                aria-label="Mission tray sections"
              >
                {MISSION_TRAY_TABS.map(({ id, label, Icon }) => {
                  const selected = activeTrayTab === id;
                  return (
                    <button
                      key={id}
                      id={`mission-tray-tab-${id}`}
                      type="button"
                      role="tab"
                      className={selected ? "active" : ""}
                      aria-selected={selected}
                      aria-controls={`mission-tray-panel-${id}`}
                      title={label}
                      onClick={() => setActiveTrayTab(id)}
                    >
                      <Icon size={16} />
                      <span>{label}</span>
                    </button>
                  );
                })}
              </nav>
              <div
                id={activeTrayPanelId}
                className="tray-scroll"
                role="tabpanel"
                aria-labelledby={activeTrayTabId}
              >
                {missionTrayContent}
              </div>
            </div>
          </>
        ) : null}
      </aside>
      <aside
        id="ai-copilot-drawer"
        ref={copilotPanelRef}
        className={`copilot-drawer ${copilotOpen ? "open" : ""} ${
          copilotFloat.pinned ? "pinned" : ""
        }`}
        style={copilotDrawerStyle}
        aria-hidden={!copilotOpen}
      >
        <AiCopilot
          disabled={
            game.executionStatus === "running" ||
            aiCreditSummary?.remainingTokens === 0
          }
          pinned={copilotFloat.pinned}
          statusLabel={
            aiCreditSummary
              ? `${formatAiTokenCount(aiCreditSummary.remainingTokens)} AI tokens`
              : undefined
          }
          onPinnedChange={updateCopilotPinned}
          onAsk={askCopilot}
          onClose={() => setCopilotOpen(false)}
          dragHandleProps={{
            onPointerDown: beginCopilotDrag,
            onPointerMove: moveCopilotDrag,
            onPointerUp: finishCopilotDrag,
            onPointerCancel: finishCopilotDrag,
            onKeyDown: nudgeCopilot,
            tabIndex: copilotFloat.pinned ? -1 : 0,
            "aria-label": copilotFloat.pinned
              ? "AI Copilot position pinned"
              : "Drag AI Copilot"
          }}
        />
      </aside>
      <aside className="side-panel">
        <ProgramEditor
          program={game.program}
          activeBlockId={game.activeBlockId}
          onProgramChange={handleProgramChange}
          onCliCommand={handleCliCommand}
          onLoadTrainingProgram={loadTrainingProgram}
          onClearProgram={() => handleProgramChange([])}
        />
      </aside>
      {activeHistoricalFact ? (
        <HistoricalRecordModal
          fact={activeHistoricalFact}
          onDismiss={dismissHistoricalFact}
        />
      ) : null}
      {finalBossMode ? (
        <FinalBossMiniGame
          archiveCount={
            finalBossMode === "playtest"
              ? FINAL_BOSS_FACT_TARGET
              : unlockedHistoricalFactIds.length
          }
          requiredCount={FINAL_BOSS_FACT_TARGET}
          playtest={finalBossMode === "playtest"}
          onVictory={completeFinalBoss}
          onClose={closeFinalBoss}
        />
      ) : null}
      <div
        className={`level-transition-overlay ${
          levelTransitionLabel ? "active" : ""
        }`}
        aria-hidden={!levelTransitionLabel}
      >
        <div className="level-transition-panel" role="status" aria-live="polite">
          <span>System handoff</span>
          <strong>{levelTransitionLabel ?? "Loading level"}</strong>
          <div className="level-loading-bars" aria-hidden>
            <i />
            <i />
            <i />
          </div>
        </div>
      </div>
      {showMissionSummary ? (
        <MissionSummaryModal
          state={game}
          onContinue={newLevel}
          onQuit={quitMission}
          transitioning={Boolean(levelTransitionLabel)}
        />
      ) : null}
    </main>
  );
}
