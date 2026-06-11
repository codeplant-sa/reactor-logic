import React, { useEffect, useRef, useState } from "react";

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

const isControlKey = (key: string): boolean =>
  key === "ArrowUp" ||
  key === "ArrowDown" ||
  key === "ArrowLeft" ||
  key === "ArrowRight" ||
  key === " ";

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
  const gameRef = useRef<BossGameState>(createInitialState());
  const keysRef = useRef<Set<string>>(new Set());
  const animationRef = useRef<number | null>(null);
  const lastFrameRef = useRef<number | null>(null);
  const lastShotRef = useRef(0);
  const nextIdRef = useRef(1);
  const victoryAnnouncedRef = useRef(false);

  useEffect(() => {
    arenaRef.current?.focus();
  }, []);

  useEffect(() => {
    if (phase !== "playing") {
      return undefined;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (!isControlKey(event.key)) return;
      event.preventDefault();
      keysRef.current.add(event.key);
    };

    const handleKeyUp = (event: KeyboardEvent) => {
      if (!isControlKey(event.key)) return;
      event.preventDefault();
      keysRef.current.delete(event.key);
    };

    const clearKeys = () => {
      keysRef.current.clear();
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("blur", clearKeys);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
      window.removeEventListener("blur", clearKeys);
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

      let dx = 0;
      let dy = 0;
      if (keysRef.current.has("ArrowLeft")) dx -= 1;
      if (keysRef.current.has("ArrowRight")) dx += 1;
      if (keysRef.current.has("ArrowUp")) dy -= 1;
      if (keysRef.current.has("ArrowDown")) dy += 1;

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
        keysRef.current.has(" ") &&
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
    window.setTimeout(() => arenaRef.current?.focus(), 0);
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
        aria-label="Final radioactive Godzilla battle"
      >
        <div className="final-boss-topbar">
          <div>
            <span>Final containment</span>
            <strong>
              {playtest
                ? "Radioactive Godzilla playtest"
                : "Radioactive Godzilla breach"}
            </strong>
          </div>
          {phase === "won" || playtest ? (
            <button type="button" onClick={onClose}>
              {phase === "won" ? "Continue" : "Close"}
            </button>
          ) : null}
        </div>

        <div
          className="final-boss-arena"
          ref={arenaRef}
          tabIndex={0}
          aria-label="Overhead radioactive Godzilla arena"
        >
          <svg viewBox={`0 0 ${ARENA_WIDTH} ${ARENA_HEIGHT}`} role="img">
            <defs>
              <radialGradient id="kaiju-body" cx="48%" cy="42%" r="64%">
                <stop offset="0%" stopColor="#c8ffd8" />
                <stop offset="44%" stopColor="#31c48d" />
                <stop offset="100%" stopColor="#14532d" />
              </radialGradient>
              <linearGradient id="kaiju-breath" x1="0%" x2="0%" y1="0%" y2="100%">
                <stop offset="0%" stopColor="#d9fff2" stopOpacity="0.88" />
                <stop offset="54%" stopColor="#4fd1c5" stopOpacity="0.42" />
                <stop offset="100%" stopColor="#4fd1c5" stopOpacity="0" />
              </linearGradient>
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
            <g
              className="kaiju-boss"
              transform={`translate(${snapshot.boss.x} ${snapshot.boss.y})`}
            >
              <path
                className="kaiju-tail"
                d="M -48 30 C -112 54 -142 104 -198 86 C -142 70 -120 28 -62 8"
              />
              <ellipse className="kaiju-shadow" cx="2" cy="28" rx="78" ry="52" />
              <path
                className="kaiju-breath"
                d="M -18 62 C -8 122 8 122 18 62 L 68 258 C 34 278 -34 278 -68 258 Z"
              />
              <ellipse className="kaiju-body" cx="0" cy="18" rx="54" ry="66" />
              <path
                className="kaiju-spines"
                d="M -10 -52 L 4 -88 L 16 -48 L 31 -76 L 34 -32 L 62 -45 L 47 -11"
              />
              <path
                className="kaiju-arm left"
                d="M -42 0 C -82 6 -94 40 -70 56 C -54 40 -46 28 -30 20"
              />
              <path
                className="kaiju-arm right"
                d="M 42 0 C 82 6 94 40 70 56 C 54 40 46 28 30 20"
              />
              <ellipse className="kaiju-head" cx="0" cy="-40" rx="39" ry="34" />
              <path className="kaiju-jaw" d="M -24 -26 C -8 -10 8 -10 24 -26" />
              <circle className="kaiju-eye" cx="-14" cy="-48" r="4" />
              <circle className="kaiju-eye" cx="14" cy="-48" r="4" />
              <path
                className="kaiju-claw left"
                d="M -77 54 L -90 68 M -66 58 L -73 74 M -55 58 L -56 73"
              />
              <path
                className="kaiju-claw right"
                d="M 77 54 L 90 68 M 66 58 L 73 74 M 55 58 L 56 73"
              />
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
                      ? "Playtest simulation"
                      : `${archiveCount}/${requiredCount} records synchronized`}
                  </span>
                  <h2>Radioactive Godzilla sighted</h2>
                  <p>
                    {playtest
                      ? "Run the final encounter directly without changing archive progress or clearing the campaign."
                      : "The completed archive has exposed the final reactor threat. Drive through the yard and foam Godzilla's surge before the last mission report can transmit."}
                  </p>
                  <div className="final-boss-controls" aria-hidden>
                    <i>↑</i>
                    <i>←</i>
                    <i>↓</i>
                    <i>→</i>
                    <b />
                  </div>
                  <button type="button" onClick={startRun}>
                    Engage core
                  </button>
                </>
              ) : null}
              {phase === "lost" ? (
                <>
                  <span>Containment failed</span>
                  <h2>Godzilla broke containment</h2>
                  <p>
                    The reactor yard is still unstable. Re-enter the overhead
                    arena and keep rapid pressure on the radioactive target.
                  </p>
                  <button type="button" onClick={startRun}>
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
                      ? "The final boss run is working. Campaign completion was not changed."
                      : "Twenty-five records are sealed, the archive is complete, and radioactive Godzilla has been neutralized."}
                  </p>
                  <button type="button" onClick={onClose}>
                    Continue
                  </button>
                </>
              ) : null}
            </div>
          ) : null}
        </div>

        <div className="final-boss-hud" aria-live="polite">
          <div>
            <span>Godzilla</span>
            <meter min={0} max={100} value={bossHealthPercent} />
            <strong>{bossHealthPercent}%</strong>
          </div>
          <div>
            <span>Integrity</span>
            <meter min={0} max={100} value={integrityPercent} />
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
