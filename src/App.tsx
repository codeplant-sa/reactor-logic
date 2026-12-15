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
import GameScene, { type CameraViewMode } from "./components/GameScene";
import HUD from "./components/HUD";
import MiniMap from "./components/MiniMap";
import MissionBriefing from "./components/MissionBriefing";
import ProgramEditor from "./components/ProgramEditor";
import Preloader from "./components/Preloader";
import RobotSelect from "./components/RobotSelect";
import type { CliCommand } from "./components/CommandTerminal";
import { canRetryProfile, clearLaunch, connectPlayer, type PlayerConnection } from "./lib/codeplant";
import { createRoundRecorder } from "./lib/rounds";
import { createSaveStore, missionDraft } from "./lib/saves";
import { advance, emptyExecution, nextRewardKey, queueCli } from "./game/attempt";
import { chooseStartFacing, createGameState } from "./game/mission";
import { requestCopilot } from "./game/copilotClient";
import {
  useMusicUnavailable,
  isBackgroundMusicMuted,
  playIntroMusic,
  playBackgroundMusic,
  setBackgroundMusicMuted,
  stopIntroMusic,
  stopBackgroundMusic
} from "./game/audio";
import { countBlocks } from "./game/blocks";
import type { CopilotMode, CopilotResponse } from "./game/copilot";
import { isBlockedAhead } from "./game/interpreter";
import {
  HISTORICAL_FACTS,
  getNextHistoricalFact,
  type HistoricalFact
} from "./game/historicalFacts";
import { preloadGameAssets, PreloadProgress } from "./game/preloadAssets";
import { buildTrainingProgram, getNextPosition, positionKey, samePosition } from "./game/mazeGenerator";
import { calculateScore } from "./game/scoring";
import type { GameState, ProgramBlock, RobotConfig } from "./game/types";
import { getRobotById } from "./game/robots";
import {
  summarizeAICredits,
  type CodeplantAICreditSummary
} from "./sdk";

const GITHUB_REPO_URL = "https://github.com/codeplant-sa/reactor-logic";
const TRAINING_LEVEL_COUNT = 3;
const FIRST_GENERATED_LEVEL = TRAINING_LEVEL_COUNT + 1;
const VICTORY_SUMMARY_DELAY_MS = 1800;
const LEVEL_TRANSITION_DELAY_MS = 1450;
const RUN_STEP_INTERVAL_MS = 100;
const COPILOT_FLOAT_STORAGE_KEY = "reactor-logic.copilot-float";
const COPILOT_FLOAT_MARGIN = 12;
const COPILOT_FLOAT_WIDTH = 390;
const COPILOT_FLOAT_DEFAULT_HEIGHT = 340;
const COPILOT_FLOAT_MIN_VISIBLE_HEIGHT = 160;
const PINNED_MINIMAP_STORAGE_KEY = "reactor-logic.pinned-minimap";
const PINNED_MINIMAP_MARGIN = 10;
const FINAL_BOSS_FACT_TARGET = HISTORICAL_FACTS.length;
const CODEPLANT_PROFILE_SYNC_DELAY_MS = 900;

interface CopilotFloatState {
  x: number;
  y: number;
  pinned: boolean;
}

interface OverlayPosition {
  x: number;
  y: number;
}

type MissionTrayTabId =
  | "briefing"
  | "intel"
  | "code"
  | "tools";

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

const readTeacherMode = (): boolean => {
  try {
    return new URLSearchParams(window.location.search).get("mode") === "teacher";
  } catch {
    return false;
  }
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

function useDialogFocus(visible: boolean) {
  React.useLayoutEffect(() => {
    if (!visible) return;
    const dialog = document.querySelector<HTMLElement>(".game-layout [role=dialog]");
    const overlay = dialog?.parentElement;
    if (!dialog || !overlay?.parentElement) return;
    const previous = document.activeElement;
    const background = Array.from(overlay.parentElement.children).filter(
      (el): el is HTMLElement => el instanceof HTMLElement && !el.inert && el !== overlay
    );
    background.forEach(el => { el.inert = true; });
    dialog.querySelector<HTMLElement>(".primary-action, .historical-record-footer button, .final-boss-arena")?.focus();
    return () => {
      background.forEach(el => { el.inert = false; });
      if (previous instanceof HTMLElement && previous.isConnected && previous !== document.body) previous.focus();
      if (document.activeElement === document.body || dialog.contains(document.activeElement)) {
        document.querySelector<HTMLElement>(".tray-toggle")?.focus();
      }
    };
  }, [visible]);
}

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
          <dt>Ticks left</dt>
          <dd>{score.meltdownTicksRemaining}</dd>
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
    return (
      <section className="tray-panel">
        <h3>Sensor hints</h3>
        <p>Deploy Sora Mapper to see live sensor readings. All robots can use condition blocks.</p>
      </section>
    );
  }

  const next = getNextPosition(state.position, state.facing);
  const onHotspot = state.hotspots.some(
    (hotspot) => !hotspot.sealed && samePosition(hotspot.position, state.position)
  );
  const hotspotAhead = state.hotspots.some(
    (hotspot) => !hotspot.sealed && samePosition(hotspot.position, next)
  );
  const wallAhead = isBlockedAhead(state);
  const currentMemory = formatTileMemory(getTileMemoryCount(state, state.position));
  const aheadMemory = wallAhead
    ? "blocked"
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
            <dt>Ticks left</dt>
            <dd>{score.meltdownTicksRemaining}</dd>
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
  const [connection, setConnection] = useState<PlayerConnection | null>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    // A question may contain identifying information. Retire the old shared draft.
    try { window.localStorage.removeItem("reactor-logic.copilot-question"); } catch { /* private mode */ }
    void connectPlayer().then(setConnection).catch(() => setFailed(true));
  }, []);
  if (connection !== undefined) return <Game connection={connection} />;
  if (failed) {
    return (
      <main className="preloader-screen">
        <section className="preloader-panel" role="alert">
          <h1>Unable to load your profile</h1>
          <p>Your saved game has not been changed. Relaunch from Codeplant to reconnect.</p>
          {canRetryProfile() && <button type="button" onClick={() => window.location.reload()}>Retry profile</button>}
          <button type="button" onClick={() => { clearLaunch(); setConnection(null); }}>Play as guest</button>
        </section>
      </main>
    );
  }
  return <main className="preloader-screen" role="status">Opening mission…</main>;
}

function Game({ connection }: { connection: PlayerConnection | null }) {
  const [teacherMode] = useState(readTeacherMode);
  const [saves] = useState(() => createSaveStore(connection));
  const { initial } = saves;
  const [syncError, setSyncError] = useState(false);
  const [rounds] = useState(() => createRoundRecorder(connection?.sdk, () => setSyncError(true)));
  const [game, setGame] = useState<GameState | null>(() => {
    const saved = initial.activeMission;
    return saved ? createGameState(getRobotById(saved.robotId), saved.level, saved.seed, saved.program) : null;
  });
  const selectedRobot = game?.robot;
  const [trainingComplete, setTrainingComplete] = useState(initial.trainingComplete);
  const [trainingDisabled, setTrainingDisabled] = useState(initial.trainingDisabled);
  const [savedDraft, setSavedDraft] = useState<ProgramBlock[] | null>(null);
  const [highScore, setHighScore] = useState(initial.highScore);
  const [assetsReady, setAssetsReady] = useState(false);
  const [briefingEntered, setBriefingEntered] = useState(false);
  const [preloadProgress, setPreloadProgress] = useState<PreloadProgress>({
    loaded: 0,
    total: 2,
    label: "Starting asset check"
  });
  const [preloadError, setPreloadError] = useState<string | undefined>();
  const level = game?.level ?? (trainingComplete || trainingDisabled ? FIRST_GENERATED_LEVEL : 1);
  const [seedDraft, setSeedDraft] = useState(() => game?.seed ?? "");
  const [trayOpen, setTrayOpen] = useState(false);
  const [copilotOpen, setCopilotOpen] = useState(false);
  const [copilotFloat, setCopilotFloat] = useState(readCopilotFloatState);
  const [pinnedMinimapPosition, setPinnedMinimapPosition] = useState(
    readPinnedMinimapPosition
  );
  const [activeTrayTab, setActiveTrayTab] =
    useState<MissionTrayTabId>("briefing");
  const [unlockedHistoricalFactIds, setUnlockedHistoricalFactIds] = useState(
    initial.unlockedHistoricalFactIds
  );
  const [rewardedHotspots, setRewardedHotspots] = useState(initial.rewardedHotspots);
  const [activeHistoricalFact, setActiveHistoricalFact] =
    useState<HistoricalFact | null>(null);
  const [showMissionSummary, setShowMissionSummary] = useState(false);
  const [finalBossComplete, setFinalBossComplete] = useState(initial.finalBossComplete);
  const [finalBossUnlocked, setFinalBossUnlocked] = useState(initial.finalBossUnlocked);
  const [mapOnly, setMapOnly] = useState(false);
  const [finalBossMode, setFinalBossMode] = useState<FinalBossMode | null>(null);
  const [levelTransitionLabel, setLevelTransitionLabel] = useState<string | null>(
    null
  );
  const [mapPinned, setMapPinned] = useState(true);
  const [cameraViewMode, setCameraViewMode] = useState<CameraViewMode>("robot");
  const [musicMuted, setMusicMuted] = useState(isBackgroundMusicMuted());
  const musicUnavailable = useMusicUnavailable();
  const [aiCreditSummary, setAiCreditSummary] = useState<CodeplantAICreditSummary | null>(
    () => connection ? summarizeAICredits(connection.profile.aiCredits) : null
  );
  const execution = useRef(emptyExecution());
  const levelTransitionTimerRef = useRef<number | null>(null);
  const resumeAfterRecord = useRef(false);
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
  useDialogFocus(Boolean(activeHistoricalFact || finalBossMode || showMissionSummary));

  const updateCodeplantCredits = useCallback(
    (credits: Parameters<typeof summarizeAICredits>[0]) => setAiCreditSummary(summarizeAICredits(credits)),
    []
  );

  useEffect(() => connection?.sdk.onProfileChange(event => updateCodeplantCredits(event.aiCredits)),
    [connection, updateCodeplantCredits]);

  const resetRuntime = () => { execution.current = emptyExecution(); };

  const clearLevelTransitionTimer = () => {
    if (levelTransitionTimerRef.current !== null) {
      window.clearTimeout(levelTransitionTimerRef.current);
      levelTransitionTimerRef.current = null;
    }
  };

  const clearHistoricalRecordOverlay = () => {
    resumeAfterRecord.current = false;
    setActiveHistoricalFact(null);
  };

  const skipTrainingLevels = trainingComplete || trainingDisabled;

  const dismissHistoricalFact = () => {
    const resume = resumeAfterRecord.current;
    clearHistoricalRecordOverlay();
    if (resume && game?.executionStatus === "paused") setGame({ ...game, executionStatus: "running" });
  };

  const completeFinalBoss = useCallback(() => {
    if (finalBossMode === "campaign") setFinalBossComplete(true);
  }, [finalBossMode]);

  const openFinalBoss = useCallback((mode: FinalBossMode) => {
    setShowMissionSummary(false);
    setFinalBossMode(mode);
    setTrayOpen(false);
    setCopilotOpen(false);
    setGame(previous => previous?.executionStatus === "running"
      ? { ...previous, executionStatus: "paused" } : previous);
  }, []);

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

  const programToSave = savedDraft ?? game?.program;
  const progress = useMemo(() => ({
    trainingComplete, trainingDisabled, finalBossComplete, finalBossUnlocked,
    unlockedHistoricalFactIds, rewardedHotspots,
    activeMission: game ? missionDraft(game, programToSave) : null,
    highScore
  }), [game?.level, game?.robot.id, game?.seed, programToSave, trainingComplete,
    trainingDisabled, finalBossComplete, finalBossUnlocked, unlockedHistoricalFactIds,
    rewardedHotspots, highScore]);

  const syncProfile = useCallback(() => {
    void saves.flush().then(() => setSyncError(false)).catch(() => setSyncError(true));
  }, [saves]);

  useEffect(() => {
    if (!saves.save(progress)) return;
    const timer = window.setTimeout(syncProfile, CODEPLANT_PROFILE_SYNC_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [saves, progress, syncProfile]);

  useEffect(() => {
    window.addEventListener("online", syncProfile);
    window.addEventListener("pagehide", syncProfile);
    return () => {
      clearLevelTransitionTimer();
      window.removeEventListener("online", syncProfile);
      window.removeEventListener("pagehide", syncProfile);
    };
  }, [syncProfile]);

  const beginMission = (robot: RobotConfig, nextLevel = level, seed?: string) => {
    void rounds.abandon(game, "mission-replaced");
    clearLevelTransitionTimer();
    clearHistoricalRecordOverlay();
    setLevelTransitionLabel(null);
    setShowMissionSummary(false);
    setSavedDraft(null);
    resetRuntime();
    const created = createGameState(robot, nextLevel, seed);
    created.program = saves.programFor(created);
    created.blocksUsed = countBlocks(created.program);
    stopIntroMusic();
    setSeedDraft(created.seed);
    setGame(created);
    setBackgroundMusicMuted(musicMuted);
    if (!musicMuted) playBackgroundMusic();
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
    const nextMuted = musicUnavailable ? false : !musicMuted;
    setMusicMuted(nextMuted);
    setBackgroundMusicMuted(nextMuted);
    if (!nextMuted && game) {
      playBackgroundMusic();
    }
  };

  const executeStep = useCallback((singleStep: boolean) => {
    if (!game || levelTransitionLabel || game.executionStatus === "failed" || game.executionStatus === "success") return;
    if (singleStep) rounds.start(game, "manual-step");
    const next = advance(game, execution.current, singleStep);
    execution.current = next.execution;
    setGame(next.game);
    void rounds.observe(next.game);
  }, [game, rounds, levelTransitionLabel]);

  useEffect(() => {
    if (game?.executionStatus !== "running" || activeHistoricalFact || finalBossMode || levelTransitionLabel) return;
    const timer = window.setTimeout(() => executeStep(false), RUN_STEP_INTERVAL_MS);
    return () => window.clearTimeout(timer);
  }, [executeStep, game?.executionStatus, activeHistoricalFact, finalBossMode, levelTransitionLabel]);

  useEffect(() => {
    if (!game || activeHistoricalFact) return;
    const key = nextRewardKey(game, rewardedHotspots);
    const fact = getNextHistoricalFact(unlockedHistoricalFactIds);
    if (!key || !fact) return;
    setRewardedHotspots(previous => [...previous, key]);
    setUnlockedHistoricalFactIds(previous => [...previous, fact.id]);
    resumeAfterRecord.current = game.executionStatus === "running";
    setGame({
      ...game,
      executionStatus: resumeAfterRecord.current ? "paused" : game.executionStatus,
      missionLog: ["Historical record unlocked: " + fact.title, ...game.missionLog].slice(0, 12)
    });
    setActiveHistoricalFact(fact);
  }, [game, rewardedHotspots, activeHistoricalFact, unlockedHistoricalFactIds]);

  useEffect(() => {
    if (game?.executionStatus !== "success" || activeHistoricalFact || finalBossMode || levelTransitionLabel) {
      setShowMissionSummary(false);
      return;
    }
    if (game.level === TRAINING_LEVEL_COUNT) setTrainingComplete(true);
    setHighScore(previous => Math.max(previous, game.score?.totalScore ?? 0));
    if (unlockedHistoricalFactIds.length >= FINAL_BOSS_FACT_TARGET && !finalBossUnlocked && !finalBossComplete) {
      setFinalBossUnlocked(true);
      openFinalBoss("campaign");
      return;
    }
    const timer = window.setTimeout(() => setShowMissionSummary(true), VICTORY_SUMMARY_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [game?.executionStatus, game?.level, game?.score, activeHistoricalFact,
    unlockedHistoricalFactIds.length, finalBossUnlocked, finalBossComplete, finalBossMode,
    levelTransitionLabel, openFinalBoss]);

  const handleProgramChange = (program: ProgramBlock[]) => {
    if (!game || levelTransitionLabel) return;
    execution.current = { ...execution.current, runtime: undefined, queue: [] };
    setGame({
      ...game, program, blocksUsed: countBlocks(program),
      executionStatus: game.executionStatus === "running" ? "paused" : game.executionStatus,
      activeBlockId: undefined
    });
  };

  const handleCliCommand = (commands: CliCommand[]): string[] => {
    if (!game || levelTransitionLabel) return ["No active mission."];
    if (game.executionStatus === "running") return ["Pause the running program before using CLI."];
    if (game.executionStatus === "failed" || game.executionStatus === "success") {
      return ["Mission ended. Reset robot to continue."];
    }
    if (execution.current.queue.length) return ["CLI batch paused. Press Run to continue or reset robot."];
    execution.current = queueCli(execution.current, commands);
    rounds.start(game, "cli");
    setGame({ ...game, executionStatus: "running", activeBlockId: undefined });
    const count = execution.current.queue.length;
    return ["Queued " + count + " CLI step" + (count === 1 ? "" : "s") + "."];
  };

  const resetRobot = (programOverride?: ProgramBlock[]) => {
    if (!game) return;
    void rounds.abandon(game, "robot-reset");
    clearLevelTransitionTimer();
    clearHistoricalRecordOverlay();
    setLevelTransitionLabel(null);
    setShowMissionSummary(false);
    resetRuntime();
    const reset = createGameState(game.robot, game.level, game.seed, programOverride ?? game.program);
    setGame(reset);
    setSeedDraft(reset.seed);
  };

  const resetLevel = () => {
    setSavedDraft(null);
    resetRobot(savedDraft ?? []);
  };

  const quitMission = () => {
    void rounds.abandon(game, "mission-quit");
    clearLevelTransitionTimer();
    clearHistoricalRecordOverlay();
    setLevelTransitionLabel(null);
    setShowMissionSummary(false);
    setSavedDraft(null);
    setGame(null);
    setTrayOpen(false);
    setCopilotOpen(false);
    stopBackgroundMusic();
    if (!musicMuted) playIntroMusic();
    resetRuntime();
  };

  const newLevel = () => {
    if (!game || levelTransitionTimerRef.current !== null) return;
    const nextLevel = skipTrainingLevels && level < FIRST_GENERATED_LEVEL
      ? FIRST_GENERATED_LEVEL : level + 1;
    void rounds.abandon(game, "new-level");
    if (game.executionStatus === "running") setGame({ ...game, executionStatus: "paused" });
    resetRuntime();
    clearHistoricalRecordOverlay();
    setShowMissionSummary(false);
    setTrayOpen(false);
    setCopilotOpen(false);
    setLevelTransitionLabel("Loading level " + nextLevel);
    levelTransitionTimerRef.current = window.setTimeout(() => {
      beginMission(game.robot, nextLevel);
    }, LEVEL_TRANSITION_DELAY_MS);
  };

  const loadSeed = () => {
    if (!selectedRobot) return;
    const targetLevel = skipTrainingLevels && level < FIRST_GENERATED_LEVEL ? FIRST_GENERATED_LEVEL : level;
    beginMission(selectedRobot, targetLevel, seedDraft);
    setTrayOpen(false);
  };

  const loadTrainingProgram = () => {
    if (!game || levelTransitionLabel) return;
    const program = buildTrainingProgram(game.maze, chooseStartFacing(game.maze), game.robot);
    setSavedDraft(game.program);
    resetRobot(program);
  };

  const restoreDraft = () => {
    if (!savedDraft) return;
    resetRobot(savedDraft);
    setSavedDraft(null);
  };

  const askCopilot = useCallback(async (
    mode: CopilotMode, question?: string
  ): Promise<CopilotResponse> => {
    if (!game) throw new Error("No active mission.");
    return requestCopilot(game, mode, question, {
      authToken: connection?.getAuthToken(),
      remainingTokens: aiCreditSummary?.remainingTokens,
      onCredits: updateCodeplantCredits
    });
  }, [game, connection, aiCreditSummary, updateCodeplantCredits]);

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

  const canRun = Boolean(
    game && !levelTransitionLabel && (game.program.length > 0 || execution.current.queue.length > 0) &&
    game.executionStatus !== "failed" && game.executionStatus !== "success"
  );

  const runProgram = () => {
    if (!game || !canRun || game.executionStatus === "running") return;
    rounds.start(game, execution.current.queue.length ? "cli-run" : "program-run");
    setGame({ ...game, executionStatus: "running" });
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
            {finalBossUnlocked && !finalBossComplete && (
              <div className="final-boss-playtest-card">
                <strong>Archive complete</strong>
                <button type="button" onClick={() => openFinalBoss("campaign")}>Enter finale</button>
              </div>
            )}
            {finalBossComplete && <p>Final containment complete. Campaign cleared.</p>}
            <div className="tray-actions">
              <span role="status">
                {connection ? (syncError ? "Sync unavailable. Draft saved on this device." : "Connected to Codeplant") : "Guest · saved on this device"}
              </span>
              {syncError && <button type="button" onClick={syncProfile}>Retry sync</button>}
              <button type="button" onClick={() => {
                if (!window.confirm("Clear this player's local drafts and progress on this device? Cloud saves will be kept.")) return;
                void rounds.abandon(game, "clear-device");
                saves.clearDevice();
                clearLaunch();
                window.location.reload();
              }}>Clear local saves</button>
            </div>
            {teacherMode ? (
              <div className="final-boss-playtest-card">
                <div>
                  <span>Final boss</span>
                  <strong>Surge Drone</strong>
                </div>
                <button type="button" onClick={() => openFinalBoss("playtest")}>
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
                  setTrainingDisabled(event.currentTarget.checked)
                }
              />
              <span>Disable training levels (1-3)</span>
            </label>
            <div className="seed-row tray-seed-row">
              <label>
                Seed
                <input
                  maxLength={128}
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
              onClick={() => executeStep(true)}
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
              className={`audio-toggle ${!musicUnavailable && !musicMuted ? "active" : ""}`}
              aria-pressed={!musicUnavailable && !musicMuted}
              onClick={toggleMusic}
            >
              {musicMuted || musicUnavailable ? <VolumeX size={15} /> : <Volume2 size={15} />}
              {musicUnavailable ? "Retry music" : musicMuted ? "Muted" : "Music"}
            </button>
            {!mapOnly && <>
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
            </>}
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
        <GameScene state={game} viewMode={cameraViewMode} onMapOnlyChange={setMapOnly} />
        {!mapOnly && mapPinned ? (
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
          key={JSON.stringify([game.level, game.seed, game.robot.id])}
          open={copilotOpen}
          disabled={game.executionStatus === "running"}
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
          onRestoreDraft={savedDraft ? restoreDraft : undefined}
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
          onClose={() => setFinalBossMode(null)}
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
