import type { ReactNode } from "react";
import { Gauge } from "lucide-react";
import { SEAL_RECOVERY_TICKS } from "../game/interpreter";
import { GameState } from "../game/types";

interface HUDProps {
  state: GameState;
  controls?: ReactNode;
  bottomLeading?: ReactNode;
}

const StatusPill = ({ state }: { state: GameState }) => {
  const label =
    state.executionStatus === "success"
      ? "Mission complete"
      : state.executionStatus === "failed"
        ? "Mission failed"
        : state.executionStatus;

  return <span className={`status-pill ${state.executionStatus}`}>{label}</span>;
};

export default function HUD({ state, controls, bottomLeading }: HUDProps) {
  const missionTitle = state.maze.trainingGuide
    ? `Training L${state.level}: ${state.maze.trainingGuide.focus}`
    : `Reactor Logic · Level ${state.level}`;
  const limit = Math.max(1, state.meltdownLimit);
  const remaining = Math.max(0, Math.min(state.meltdownTicks, limit));
  const fraction = remaining / limit;
  const band = fraction <= 0.15 ? "red" : fraction <= 0.35 ? "orange" : "green";
  const open = state.hotspots.filter((spot) => !spot.sealed).length;
  const message = state.failureReason ?? state.missionLog[0];

  return (
    <>
      <header className="top-hud">
        <div className="mission-title">
          <span>{missionTitle}</span>
          <StatusPill state={state} />
        </div>
        {controls ? <div className="header-controls">{controls}</div> : null}
        <p
          className={`mission-feedback ${state.executionStatus}`}
          aria-live={state.executionStatus === "running" ? "off" : "polite"}
          aria-atomic="true"
        >
          {message}
        </p>
      </header>
      <div className="bottom-hud">
        <div className="hud-grid">
          {bottomLeading}
          <section
            className={`reactor-gauge ${band}`}
            role="meter"
            aria-label="Action budget in ticks"
            aria-valuenow={remaining}
            aria-valuemin={0}
            aria-valuemax={limit}
            title={`Move ${state.robot.moveCost} · Turn ${state.robot.turnCost} · Deploy ${state.robot.deployCost} · Seal +${SEAL_RECOVERY_TICKS}`}
          >
            <span><Gauge size={15} aria-hidden /> Ticks</span>
            <div className="reactor-gauge-track" aria-hidden>
              <i style={{ width: `${fraction * 100}%` }} />
            </div>
            <strong>{remaining} / {limit}</strong>
          </section>
          <div className="mission-resources" role="group" aria-label="Mission stats">
            <span>Foam <strong>{state.foamCharges}</strong></span>
            <span>Unsealed <strong>{open}</strong></span>
            <span>Actions <strong>{state.actionsUsed}</strong></span>
          </div>
        </div>
      </div>
    </>
  );
}
