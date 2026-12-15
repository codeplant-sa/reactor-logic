import { useEffect, useRef, useState, type PointerEvent } from "react";

type BossPhase = "briefing" | "playing" | "won" | "lost";

interface FinalBossMiniGameProps {
  archiveCount: number;
  requiredCount: number;
  playtest?: boolean;
  onVictory: () => void;
  onClose: () => void;
}

interface Vector {
  x: number;
  y: number;
}

interface Projectile extends Vector {
  id: number;
  vx: number;
  vy: number;
  radius: number;
}

interface Hazard extends Projectile {
  spin: number;
}

interface Spark extends Vector {
  id: number;
  ttl: number;
}

interface BossGameState {
  player: Vector;
  boss: Vector;
  bossHealth: number;
  integrity: number;
  time: number;
  score: number;
  shots: Projectile[];
  hazards: Hazard[];
  sparks: Spark[];
  spawnTimer: number;
  bossBurstTimer: number;
}

const ARENA_WIDTH = 960;
const ARENA_HEIGHT = 600;
const PLAYER_RADIUS = 18;
const BOSS_RADIUS = 58;
const PLAYER_SPEED = 430;
const SHOT_SPEED = 760;
const SHOT_COOLDOWN_MS = 72;
const BOSS_MAX_HEALTH = 320;
const PLAYER_MAX_INTEGRITY = 100;

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

const distance = (a: Vector, b: Vector): number =>
  Math.hypot(a.x - b.x, a.y - b.y);

const createInitialState = (): BossGameState => ({
  player: { x: ARENA_WIDTH / 2, y: ARENA_HEIGHT - 68 },
  boss: { x: ARENA_WIDTH / 2, y: 98 },
  bossHealth: BOSS_MAX_HEALTH,
  integrity: PLAYER_MAX_INTEGRITY,
  time: 0,
  score: 0,
  shots: [],
  hazards: [],
  sparks: [],
  spawnTimer: 0,
  bossBurstTimer: 0
});

const gameControls = [
  { key: "ArrowUp", label: "Move up", text: "↑" },
  { key: "ArrowLeft", label: "Move left", text: "←" },
  { key: "ArrowDown", label: "Move down", text: "↓" },
  { key: "ArrowRight", label: "Move right", text: "→" },
  { key: " ", label: "Fire foam", text: "Foam" }
];

// The four ducts fit inside the same 58-unit circle as the collision test.
// Only the outer group translates when the drone crosses the yard.
const surgeDrone = (
  <g className="surge-drone">
    <ellipse cy="21" rx="49" ry="35" fill="#01070e" opacity="0.56" />
    <path d="M-34 -24 34 24 M34 -24 -34 24" stroke="#17232e" strokeWidth="19" />
    <path d="M-34 -24 34 24 M34 -24 -34 24" stroke="#8da5b5" strokeWidth="13" />
    {[-34, 34].flatMap((x) => [-24, 24].map((y) => (
      <g key={`${x},${y}`} transform={`translate(${x} ${y})`}>
        <circle r="15" fill="#0b1824" stroke="url(#drone-alloy)" strokeWidth="3" />
        <circle r="12" fill="none" stroke="#4fd1c5" strokeWidth="2" />
        <g className="drone-impeller" style={{ animationDirection: x * y > 0 ? "reverse" : "normal" }}>
          {[0, 90, 180, 270].map((angle) => (
            <path key={angle} transform={`rotate(${angle})`} d="M0 0 -1 -10 Q7 -10 6 -6 L2 0Z" />
          ))}
        </g>
        <circle r="3.5" fill="#fff" stroke="#304458" strokeWidth="1.5" />
      </g>
    )))}
    <path
      className="drone-shell"
      d="M-13 -51 H13 L20 -43 V-25 L29 -10 V10 L19 25 V42 L9 52 H-9 L-19 42 V25 L-29 10 V-10 L-20 -25 V-43Z"
    />
    <path d="M-9 -46 H9 L15 -39 V-27 H-15 V-39Z" fill="#162432" />
    <path d="M-9 -39 H9 M-9 -33 H9" stroke="#80a2b6" strokeWidth="3" />
    <path d="M-14 25 H14 V39 L6 47 H-6 L-14 39Z" fill="#122132" />
    <path d="M-11 28 0 33 11 28 M-11 36 0 41 11 36" fill="none" stroke="#ffbe3b" strokeWidth="4" />
    <circle r="26" fill="#0d1721" stroke="#9daebd" strokeWidth="2" />
    <circle r="22" fill="none" stroke="#ffae36" strokeWidth="4" strokeDasharray="18 5" />
    <circle className="drone-core" r="17" />
    <path d="M2 -13 -9 2 H-2 L-5 13 9 -3 H2 L6 -13Z" fill="#482413" />
  </g>
);

export default function FinalBossMiniGame({
  archiveCount,
  requiredCount,
  playtest = false,
  onVictory,
  onClose
}: FinalBossMiniGameProps) {
  const [phase, setPhase] = useState<BossPhase>("briefing");
  const [snapshot, setSnapshot] = useState<BossGameState>(createInitialState);
  const arenaRef = useRef<HTMLDivElement | null>(null);
  const actionRef = useRef<HTMLButtonElement | null>(null);
  const gameRef = useRef<BossGameState>(createInitialState());
  const keysRef = useRef<Set<string>>(new Set());
  const pointersRef = useRef(new Map<number, string>());
  const tapsRef = useRef(new Set<string>());
  const animationRef = useRef<number | null>(null);
  const lastFrameRef = useRef<number | null>(null);
  const lastShotRef = useRef(0);
  const nextIdRef = useRef(1);
  const victoryAnnouncedRef = useRef(false);

  useEffect(() => {
    if (phase === "playing") {
      arenaRef.current?.focus({ preventScroll: true });
    } else {
      actionRef.current?.focus();
    }
  }, [phase]);

  const holdControl = (event: PointerEvent<HTMLButtonElement>, key: string) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    pointersRef.current.set(event.pointerId, key);
    tapsRef.current.add(key);
    arenaRef.current?.focus({ preventScroll: true });
  };

  const releaseControl = (event: PointerEvent<HTMLButtonElement>) => {
    pointersRef.current.delete(event.pointerId);
  };

  useEffect(() => {
    if (phase !== "playing") {
      return undefined;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.altKey || event.metaKey || event.ctrlKey ||
        (event.target instanceof HTMLButtonElement && event.key === " ") ||
        !gameControls.some(({ key }) => key === event.key)
      ) return;
      event.preventDefault();
      keysRef.current.add(event.key);
      tapsRef.current.add(event.key);
    };

    const handleKeyUp = (event: KeyboardEvent) => {
      keysRef.current.delete(event.key);
    };

    const clearKeys = () => {
      keysRef.current.clear();
      pointersRef.current.clear();
      tapsRef.current.clear();
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("blur", clearKeys);
    document.addEventListener("visibilitychange", clearKeys);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
      window.removeEventListener("blur", clearKeys);
      document.removeEventListener("visibilitychange", clearKeys);
      clearKeys();
    };
  }, [phase]);

  useEffect(() => {
    if (phase !== "playing") {
      if (animationRef.current !== null) {
        window.cancelAnimationFrame(animationRef.current);
        animationRef.current = null;
      }
      lastFrameRef.current = null;
      return undefined;
    }

    const tick = (now: number) => {
      const previous = lastFrameRef.current ?? now;
      const dt = Math.min(0.032, (now - previous) / 1000);
      lastFrameRef.current = now;

      const next = gameRef.current;
      next.time += dt;

      // Keep short taps for one frame, even if both events preceded this tick.
      const controls = tapsRef.current;
      keysRef.current.forEach((key) => controls.add(key));
      pointersRef.current.forEach((key) => controls.add(key));
      let dx = 0;
      let dy = 0;
      if (controls.has("ArrowLeft")) dx -= 1;
      if (controls.has("ArrowRight")) dx += 1;
      if (controls.has("ArrowUp")) dy -= 1;
      if (controls.has("ArrowDown")) dy += 1;

      if (dx !== 0 || dy !== 0) {
        const length = Math.hypot(dx, dy);
        next.player.x = clamp(
          next.player.x + (dx / length) * PLAYER_SPEED * dt,
          PLAYER_RADIUS + 10,
          ARENA_WIDTH - PLAYER_RADIUS - 10
        );
        next.player.y = clamp(
          next.player.y + (dy / length) * PLAYER_SPEED * dt,
          ARENA_HEIGHT * 0.36,
          ARENA_HEIGHT - PLAYER_RADIUS - 10
        );
      }

      if (
        controls.has(" ") &&
        now - lastShotRef.current >= SHOT_COOLDOWN_MS
      ) {
        lastShotRef.current = now;
        next.shots.push({
          id: nextIdRef.current++,
          x: next.player.x,
          y: next.player.y - PLAYER_RADIUS,
          vx: Math.sin(next.time * 16) * 18,
          vy: -SHOT_SPEED,
          radius: 5
        });
      }

      controls.clear();
      next.boss.x = ARENA_WIDTH / 2 + Math.sin(next.time * 1.65) * 260;
      next.boss.y = 92 + Math.sin(next.time * 2.4) * 14;

      next.spawnTimer -= dt;
      if (next.spawnTimer <= 0) {
        const side = Math.sin(next.time * 3.2) > 0 ? -1 : 1;
        next.hazards.push({
          id: nextIdRef.current++,
          x: next.boss.x + side * (BOSS_RADIUS - 8),
          y: next.boss.y + 22,
          vx: side * (90 + Math.random() * 60),
          vy: 150 + Math.random() * 100,
          radius: 13,
          spin: Math.random() * Math.PI * 2
        });
        next.spawnTimer = Math.max(0.16, 0.42 - next.time * 0.004);
      }

      next.bossBurstTimer -= dt;
      if (next.bossBurstTimer <= 0) {
        const angle = Math.atan2(
          next.player.y - next.boss.y,
          next.player.x - next.boss.x
        );
        [-0.28, 0, 0.28].forEach((spread) => {
          next.hazards.push({
            id: nextIdRef.current++,
            x: next.boss.x,
            y: next.boss.y + BOSS_RADIUS * 0.45,
            vx: Math.cos(angle + spread) * 230,
            vy: Math.sin(angle + spread) * 230,
            radius: 9,
            spin: next.time
          });
        });
        next.bossBurstTimer = 0.82;
      }

      next.shots = next.shots
        .map((shot) => ({
          ...shot,
          x: shot.x + shot.vx * dt,
          y: shot.y + shot.vy * dt
        }))
        .filter((shot) => shot.y > -20);

      next.hazards = next.hazards
        .map((hazard) => ({
          ...hazard,
          x: hazard.x + hazard.vx * dt,
          y: hazard.y + hazard.vy * dt,
          spin: hazard.spin + dt * 8
        }))
        .filter(
          (hazard) =>
            hazard.y < ARENA_HEIGHT + 40 &&
            hazard.x > -50 &&
            hazard.x < ARENA_WIDTH + 50
        );

      const remainingShots: Projectile[] = [];
      next.shots.forEach((shot) => {
        let consumed = false;
        if (distance(shot, next.boss) <= BOSS_RADIUS + shot.radius) {
          next.bossHealth = Math.max(0, next.bossHealth - 6);
          next.score += 25;
          next.sparks.push({
            id: nextIdRef.current++,
            x: shot.x,
            y: shot.y,
            ttl: 0.26
          });
          consumed = true;
        }

        if (!consumed) {
          next.hazards = next.hazards.filter((hazard) => {
            if (distance(shot, hazard) <= shot.radius + hazard.radius) {
              next.score += 12;
              next.sparks.push({
                id: nextIdRef.current++,
                x: hazard.x,
                y: hazard.y,
                ttl: 0.2
              });
              consumed = true;
              return false;
            }
            return true;
          });
        }

        if (!consumed) {
          remainingShots.push(shot);
        }
      });
      next.shots = remainingShots;

      next.hazards = next.hazards.filter((hazard) => {
        if (distance(hazard, next.player) <= hazard.radius + PLAYER_RADIUS) {
          next.integrity = Math.max(0, next.integrity - 11);
          next.sparks.push({
            id: nextIdRef.current++,
            x: next.player.x,
            y: next.player.y,
            ttl: 0.28
          });
          return false;
        }
        return true;
      });

      next.sparks = next.sparks
        .map((spark) => ({ ...spark, ttl: spark.ttl - dt }))
        .filter((spark) => spark.ttl > 0);

      setSnapshot({
        ...next,
        player: { ...next.player },
        boss: { ...next.boss },
        shots: [...next.shots],
        hazards: [...next.hazards],
        sparks: [...next.sparks]
      });

      if (next.bossHealth <= 0) {
        if (!victoryAnnouncedRef.current) {
          victoryAnnouncedRef.current = true;
          onVictory();
        }
        setPhase("won");
        return;
      }

      if (next.integrity <= 0) {
        setPhase("lost");
        return;
      }

      animationRef.current = window.requestAnimationFrame(tick);
    };

    animationRef.current = window.requestAnimationFrame(tick);
    return () => {
      if (animationRef.current !== null) {
        window.cancelAnimationFrame(animationRef.current);
        animationRef.current = null;
      }
    };
  }, [onVictory, phase]);

  const startRun = () => {
    gameRef.current = createInitialState();
    setSnapshot(gameRef.current);
    keysRef.current.clear();
    victoryAnnouncedRef.current = false;
    lastShotRef.current = 0;
    lastFrameRef.current = null;
    setPhase("playing");
  };

  const bossHealthPercent = Math.round(
    (snapshot.bossHealth / BOSS_MAX_HEALTH) * 100
  );
  const integrityPercent = Math.round(
    (snapshot.integrity / PLAYER_MAX_INTEGRITY) * 100
  );

  return (
    <div className="final-boss-overlay" role="presentation">
      <section
        className={`final-boss-shell ${phase}`}
        role="dialog"
        aria-modal="true"
        aria-label="Surge Drone containment"
      >
        <div className="final-boss-topbar">
          <div>
            <span>Final containment</span>
            <strong>
              {playtest
                ? "Surge Drone playtest"
                : "Surge Drone malfunction"}
            </strong>
          </div>
          <button type="button" onClick={onClose}>
            {playtest ? "Close" : "Return to maze"}
          </button>
        </div>

        <div
          className="final-boss-arena"
          ref={arenaRef}
          tabIndex={phase === "playing" ? 0 : -1}
          aria-label="Reactor yard"
        >
          <svg viewBox={`0 0 ${ARENA_WIDTH} ${ARENA_HEIGHT}`} role="img">
            <title>Surge Drone above the rover in the reactor yard</title>
            <defs>
              <linearGradient id="drone-alloy" x2="0" y2="1">
                <stop stopColor="#e2f2ff" />
                <stop offset="0.46" stopColor="#84a3b5" />
                <stop offset="1" stopColor="#374e63" />
              </linearGradient>
              <linearGradient id="drone-armor" x2="0" y2="1">
                <stop stopColor="#fff2ac" />
                <stop offset="0.28" stopColor="#ffc344" />
                <stop offset="1" stopColor="#d45b20" />
              </linearGradient>
              <radialGradient id="drone-heat">
                <stop stopColor="#ffffef" />
                <stop offset="0.48" stopColor="#ffdd67" />
                <stop offset="1" stopColor="#f65425" />
              </radialGradient>
              <radialGradient id="player-core" cx="50%" cy="45%" r="62%">
                <stop offset="0%" stopColor="#e0ffff" />
                <stop offset="50%" stopColor="#22d3ee" />
                <stop offset="100%" stopColor="#0f766e" />
              </radialGradient>
            </defs>
            <rect width={ARENA_WIDTH} height={ARENA_HEIGHT} rx="18" />
            {Array.from({ length: 17 }, (_item, index) => (
              <line
                key={`v-${index}`}
                x1={index * 60}
                x2={index * 60}
                y1="0"
                y2={ARENA_HEIGHT}
                className="arena-grid-line"
              />
            ))}
            {Array.from({ length: 11 }, (_item, index) => (
              <line
                key={`h-${index}`}
                x1="0"
                x2={ARENA_WIDTH}
                y1={index * 60}
                y2={index * 60}
                className="arena-grid-line"
              />
            ))}
            <circle
              className="boss-danger-ring"
              cx={snapshot.boss.x}
              cy={snapshot.boss.y}
              r={BOSS_RADIUS + 24 + Math.sin(snapshot.time * 9) * 5}
            />
            <g transform={`translate(${snapshot.boss.x} ${snapshot.boss.y})`}>
              {surgeDrone}
            </g>
            {snapshot.shots.map((shot) => (
              <circle
                key={shot.id}
                className="player-shot"
                cx={shot.x}
                cy={shot.y}
                r={shot.radius}
              />
            ))}
            {snapshot.hazards.map((hazard) => (
              <g
                key={hazard.id}
                transform={`translate(${hazard.x} ${hazard.y}) rotate(${hazard.spin * 50})`}
              >
                <circle className="hazard-core" r={hazard.radius} />
                <path
                  className="hazard-cross"
                  d={`M ${-hazard.radius - 5} 0 H ${hazard.radius + 5} M 0 ${
                    -hazard.radius - 5
                  } V ${hazard.radius + 5}`}
                />
              </g>
            ))}
            {snapshot.sparks.map((spark) => (
              <circle
                key={spark.id}
                className="impact-spark"
                cx={spark.x}
                cy={spark.y}
                r={Math.max(3, spark.ttl * 54)}
              />
            ))}
            <g transform={`translate(${snapshot.player.x} ${snapshot.player.y})`}>
              <circle className="player-shield" r={PLAYER_RADIUS + 13} />
              <path className="player-rover" d="M 0 -24 L 24 18 L 0 9 L -24 18 Z" />
              <circle className="player-core" r="10" />
            </g>
          </svg>

          {phase !== "playing" ? (
            <div className="final-boss-panel">
              {phase === "briefing" ? (
                <>
                  <span>
                    {playtest
                      ? "Practice only · progress unchanged"
                      : `${archiveCount}/${requiredCount} records synchronized`}
                  </span>
                  <h2>Cool the Surge Drone</h2>
                  <p>
                    A faulty containment drone is overheating above the reactor yard.
                    Dodge the orange bursts and spray the drone with foam until its heat reaches zero.
                  </p>
                  <p>Use the arrow keys to move and hold Space to fire. On touchscreens, hold a direction and Foam together.</p>
                  <button ref={actionRef} type="button" onClick={startRun}>
                    Engage core
                  </button>
                </>
              ) : null}
              {phase === "lost" ? (
                <>
                  <span>Containment failed</span>
                  <h2>Rover offline</h2>
                  <p>
                    The Surge Drone is still overheating. Keep moving sideways
                    and use foam to intercept the orange bursts.
                  </p>
                  <button ref={actionRef} type="button" onClick={startRun}>
                    Retry battle
                  </button>
                </>
              ) : null}
              {phase === "won" ? (
                <>
                  <span>Containment complete</span>
                  <h2>{playtest ? "Playtest cleared" : "Reactor Logic cleared"}</h2>
                  <p>
                    {playtest
                      ? "You cooled the Surge Drone. Your campaign progress is unchanged."
                      : "The Surge Drone has cooled down. The reactor yard is stable and all 25 records are archived."}
                  </p>
                  <button ref={actionRef} type="button" onClick={onClose}>
                    Continue
                  </button>
                </>
              ) : null}
            </div>
          ) : null}
        </div>

        {phase === "playing" && (
          <div className="final-boss-controls" role="group" aria-label="Battle controls">
            {gameControls.map(({ key, label, text }) => (
              <button
                key={key}
                type="button"
                aria-label={label}
                data-control={key === " " ? "foam" : key}
                onPointerDown={(event) => holdControl(event, key)}
                onPointerUp={releaseControl}
                onPointerCancel={releaseControl}
                onLostPointerCapture={releaseControl}
                onContextMenu={(event) => event.preventDefault()}
                onClick={(event) => {
                  if (event.detail === 0) tapsRef.current.add(key);
                }}
              >
                {text}
              </button>
            ))}
          </div>
        )}
        <div className="final-boss-hud">
          <div>
            <span>Heat</span>
            <meter aria-label="Surge Drone heat" min={0} max={100} value={bossHealthPercent} />
            <strong>{bossHealthPercent}%</strong>
          </div>
          <div>
            <span>Integrity</span>
            <meter aria-label="Robot integrity" min={0} max={100} value={integrityPercent} />
            <strong>{integrityPercent}%</strong>
          </div>
          <div>
            <span>Score</span>
            <strong>{snapshot.score}</strong>
          </div>
        </div>
      </section>
    </div>
  );
}
