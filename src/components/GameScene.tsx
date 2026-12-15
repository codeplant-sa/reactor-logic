import { Component, lazy, Suspense } from "react";
import type { GameState } from "../game/types";
import MiniMap from "./MiniMap";

export type CameraViewMode = "overhead" | "robot";

export interface GameSceneProps {
  state: GameState;
  viewMode: CameraViewMode;
}

interface SceneBoundaryProps extends GameSceneProps {
  onMapOnlyChange?: (mapOnly: boolean) => void;
}

// Keep the simulation and editor mounted if WebGL setup, rendering or a
// texture request fails. A lost context outside React also needs this path.
export default class GameScene extends Component<SceneBoundaryProps, { mapOnly: boolean }> {
  state = { mapOnly: false };
  private canvas: HTMLCanvasElement | null = null;
  private Scene = lazy(() => import("./ThreeScene"));

  static getDerivedStateFromError() {
    return { mapOnly: true };
  }

  componentDidMount() {
    this.props.onMapOnlyChange?.(!this.canvas);
  }

  componentDidCatch() {
    this.props.onMapOnlyChange?.(true);
  }

  private useMap = () => {
    this.props.onMapOnlyChange?.(true);
    this.setState({ mapOnly: true });
  };

  private setCanvas = (node: HTMLCanvasElement | null) => {
    this.canvas?.removeEventListener("webglcontextlost", this.useMap);
    this.canvas = node;
    this.canvas?.addEventListener("webglcontextlost", this.useMap);
    if (node) this.props.onMapOnlyChange?.(false);
  };

  private retry = () => {
    // A rejected lazy import also needs a new promise.
    this.Scene = lazy(async () => {
      const scene = await import("./ThreeScene");
      scene.clearTextureCache();
      return scene;
    });
    this.setState({ mapOnly: false });
  };

  render() {
    const { state, viewMode } = this.props;
    const { mapOnly } = this.state;
    const map = (
      <section className="scene-shell map-only" aria-label="2D playfield">
        <div className="map-only-actions">
          <span role="status">{mapOnly ? "3D unavailable. Map active." : "Loading 3D…"}</span>
          {mapOnly && <button type="button" onClick={this.retry}>Retry 3D</button>}
        </div>
        <MiniMap state={state} />
        <span>
          {state.robot.callSign} facing {state.facing} at {state.position.x}, {state.position.y}
        </span>
      </section>
    );
    if (mapOnly) return map;
    return (
      <Suspense fallback={map}>
        <this.Scene state={state} viewMode={viewMode} canvasRef={this.setCanvas} />
      </Suspense>
    );
  }
}
