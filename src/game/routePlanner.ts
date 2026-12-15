import type {
  CopilotRouteCommand,
  CopilotRouteWaypoint,
  CopilotShortestPath
} from "./copilot";
import { planMissionRoute, routeCostsForRobot } from "./mazeSolver";
import { actionCost, SEAL_RECOVERY_TICKS } from "./interpreter";
import type { GameState, Position } from "./types";

const commandLabel: Record<CopilotRouteCommand["action"], string> = {
  moveForward: "move_forward",
  turnLeft: "turn_left",
  turnRight: "turn_right",
  deployFoam: "deploy_foam"
};

const commandsToPseudoCode = (commands: CopilotRouteCommand[]): string =>
  commands
    .map((command) => {
      const name = commandLabel[command.action];
      if (command.action === "moveForward" && (command.count ?? 1) > 1) {
        return `repeat ${command.count}:\n    ${name}()`;
      }
      return `${name}()`;
    })
    .join("\n");

const commandToAdvancedPseudoLines = (
  command: CopilotRouteCommand
): string[] => {
  if (command.action === "deployFoam") {
    return ["call seal_if_present()"];
  }

  const name = commandLabel[command.action];
  if (command.action === "moveForward" && (command.count ?? 1) > 1) {
    return [`repeat ${command.count}:`, `    ${name}()`];
  }

  return [`${name}()`];
};

const commandsToAdvancedPseudoCode = (
  commands: CopilotRouteCommand[],
  hotspotsToSeal: number
): string => {
  if (commands.length === 0) {
    return hotspotsToSeal > 0
      ? "def seal_if_present():\n    if on_hotspot():\n        deploy_foam()\n\nwhile hotspots_left > 0:\n    call seal_if_present()"
      : "# Robot is already at extraction.";
  }

  const routeLines = commands.flatMap(commandToAdvancedPseudoLines);
  const routeBody = routeLines.map((line) => `    ${line}`);

  if (hotspotsToSeal > 0) {
    return [
      "def seal_if_present():",
      "    if on_hotspot():",
      "        deploy_foam()",
      "",
      "def run_least_cost_route():",
      ...routeBody,
      "",
      "call run_least_cost_route()"
    ].join("\n");
  }

  return [
    "def run_least_cost_route():",
    ...routeBody,
    "",
    "call run_least_cost_route()"
  ].join("\n");
};

const buildWaypoints = (
  path: Position[],
  commands: CopilotRouteCommand[],
  extraction: Position
): CopilotRouteWaypoint[] => {
  const waypoints: CopilotRouteWaypoint[] = [];
  let pathIndex = 0;

  commands.forEach((command) => {
    if (command.action === "moveForward") {
      pathIndex += command.count ?? 1;
    }

    if (command.action === "deployFoam" && command.position) {
      waypoints.push({
        kind: "hotspot",
        id: command.hotspotId,
        position: command.position,
        pathIndex
      });
    }
  });

  waypoints.push({
    kind: "extraction",
    position: extraction,
    pathIndex: Math.max(0, path.length - 1)
  });

  return waypoints;
};

export const planShortestPath = (state: GameState): CopilotShortestPath => {
  const hotspots = state.hotspots.filter((hotspot) => !hotspot.sealed);
  const foamRequired = hotspots.length;
  const base = {
    totalTiles: 0,
    hotspotsToSeal: hotspots.length,
    foamRequired,
    foamAvailable: state.foamCharges,
    foamSufficient: state.foamCharges >= foamRequired,
    path: [],
    moveDirections: [],
    waypoints: [],
    commands: [],
    pseudoCode: "",
    advancedPseudoCode: ""
  };

  if (state.foamCharges < foamRequired) {
    return {
      ...base,
      available: false,
      reason: "Not enough foam charges remain to seal every unsealed hotspot."
    };
  }

  const route = planMissionRoute({
    maze: state.maze,
    position: state.position,
    facing: state.facing,
    hotspots,
    foamCharges: state.foamCharges,
    costs: routeCostsForRobot(state.robot)
  });

  if (!route.available) {
    return {
      ...base,
      available: false,
      reason: route.reason
    };
  }

  // A partially played mission may run out of ticks before its next seal.
  let ticks = state.meltdownTicks;
  for (const command of route.commands) {
    const cost = actionCost(state.robot, command.action) * (command.count ?? 1);
    if (ticks < cost) {
      return {
        ...base,
        available: false,
        reason: "The least-cost route exceeds the remaining reactor budget. Reset the robot to try again."
      };
    }
    ticks -= cost;
    if (command.action === "deployFoam") {
      ticks = Math.min(state.meltdownLimit, ticks + SEAL_RECOVERY_TICKS);
    }
  }

  return {
    ...base,
    available: true,
    totalTiles: Math.max(0, route.path.length - 1),
    path: route.path,
    moveDirections: route.moveDirections,
    waypoints: buildWaypoints(route.path, route.commands, state.maze.extraction),
    commands: route.commands,
    pseudoCode: commandsToPseudoCode(route.commands),
    advancedPseudoCode: commandsToAdvancedPseudoCode(route.commands, hotspots.length)
  };
};
