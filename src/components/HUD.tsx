import React from "react";
import { Timer } from "lucide-react";
import { GameState } from "../game/types";

interface HUDProps {
  state: GameState;
  controls?: React.ReactNode;
  bottomLeading?: React.ReactNode;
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

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

const formatTime = (seconds: number): string => {
  const safeSeconds = Math.max(0, Math.ceil(seconds));
  const minutes = Math.floor(safeSeconds / 60);
  const remainingSeconds = safeSeconds % 60;
  return `${minutes}:${remainingSeconds.toString().padStart(2, "0")}`;
};

export default function HUD({ state, controls, bottomLeading }: HUDProps) {
  const missionTitle = state.maze.trainingGuide
    ? `Training L${state.level}: ${state.maze.trainingGuide.focus}`
    : "Reactor Logic: Foam Run";
  const meltdownLimit = Math.max(1, state.meltdownLimit);
  const dangerRatio = clamp(
    1 - state.meltdownTicks / meltdownLimit,
    0,
    1
  );
  const gaugeRatio = 0.5 + dangerRatio * 0.5;
  const dangerPercent = Math.round(gaugeRatio * 100);
  const dangerBand =
    gaugeRatio >= 0.82
      ? "red"
      : gaugeRatio >= 0.62
        ? "orange"
        : gaugeRatio >= 0.36
          ? "blue"
          : "green";
  const gaugeStyle = {
    "--danger-progress": `${dangerPercent}%`
  } as React.CSSProperties;

  return (
    <>
      <header className="top-hud">
        <div className="mission-title">
          <span>{missionTitle}</span>
          <StatusPill state={state} />
        </div>
        {controls ? <div className="header-controls">{controls}</div> : null}
      </header>
      <div className="bottom-hud" aria-label="Reactor timer">
        <div className="hud-grid">
          {bottomLeading}
          <section
            className={`reactor-gauge ${dangerBand}`}
            style={gaugeStyle}
            aria-label={`Explosion timer ${formatTime(state.meltdownTicks)} remaining`}
          >
            <div className="reactor-gauge-header">
              <span>
                <Timer size={15} />
                Reactor gauge
              </span>
              <strong>{formatTime(state.meltdownTicks)}</strong>
            </div>
            <div className="reactor-gauge-track" aria-hidden>
              <i />
            </div>
          </section>
        </div>
      </div>
    </>
  );
}
