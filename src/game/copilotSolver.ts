import type { CopilotRequest, CopilotResponse, CopilotRouteCommand } from "./copilot";

const labels: Record<CopilotRouteCommand["action"], string> = {
  moveForward: "Move Forward",
  turnLeft: "Turn Left",
  turnRight: "Turn Right",
  deployFoam: "Deploy Foam"
};

const formatCommand = (command: CopilotRouteCommand) =>
  labels[command.action] + (command.count && command.count > 1 ? ` × ${command.count}` : "");

/** Shared by the browser and the Pages Function when live tutoring is unavailable. */
export const buildSolverResponse = ({ mode, snapshot }: CopilotRequest): CopilotResponse => {
  const route = snapshot.shortestPath;
  const source = {
    title: "Local solver",
    detail: mode === "solve" || mode === "shortest_path"
      ? "This route minimizes the robot’s action costs from its current position and direction."
      : "Live tutoring is unavailable. These steps use the map and robot state only."
  };
  if (!route.available) {
    return {
      summary: route.reason ?? "This robot cannot reach extraction with the remaining resources.",
      riskLevel: "high",
      hints: [source],
      nextSteps: ["Reset the robot and plan a route that seals each hotspot before extraction."],
      codeGuidance: [],
      suggestedBlocks: []
    };
  }

  const blocks = new Set<string>(route.commands.map(command => command.action));
  if (route.commands.some(command => (command.count ?? 0) > 1)) blocks.add("repeat");
  const first = route.commands[0];
  const routeSteps = route.waypoints.map(({ kind, id, position, pathIndex }) => {
    const action = kind === "hotspot" ? `Seal ${id ?? "hotspot"}` : "Reach extraction";
    return `${action} at (${position.x}, ${position.y}) after ${pathIndex} moves.`;
  });

  if (mode === "solve" || mode === "shortest_path") {
    if (mode === "solve" && first) {
      blocks.add("defineProcedure");
      blocks.add("callProcedure");
      if (route.hotspotsToSeal) blocks.add("if");
    }
    return {
      summary: `The least-cost route covers ${route.totalTiles} tiles and seals ${route.hotspotsToSeal} hotspot${route.hotspotsToSeal === 1 ? "" : "s"} before extraction.`,
      riskLevel: "low",
      hints: [source],
      nextSteps: routeSteps,
      codeGuidance: mode === "solve"
        ? route.advancedPseudoCode.split("\n")
        : route.commands.map(formatCommand),
      suggestedBlocks: [...blocks]
    };
  }

  return {
    summary: first ? `Try ${formatCommand(first)} next.` : "The robot is already at extraction.",
    riskLevel: "low",
    hints: [source],
    nextSteps: routeSteps.slice(0, 1),
    codeGuidance: [],
    suggestedBlocks: first ? [first.action] : []
  };
};

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const strings = (value: unknown) =>
  Array.isArray(value) && value.every(item => typeof item === "string");

export const isCopilotResponse = (value: unknown): value is CopilotResponse =>
  isRecord(value) && typeof value.summary === "string" &&
  ["low", "medium", "high"].includes(String(value.riskLevel)) &&
  Array.isArray(value.hints) && value.hints.every(hint =>
    isRecord(hint) && typeof hint.title === "string" && typeof hint.detail === "string"
  ) &&
  strings(value.nextSteps) && strings(value.codeGuidance) && strings(value.suggestedBlocks) &&
  (value.aiCredits === undefined || (
    Array.isArray(value.aiCredits) && value.aiCredits.every(credit =>
      isRecord(credit) && typeof credit.isActive === "boolean" &&
      Number.isSafeInteger(credit.remainingTokens) && Number.isSafeInteger(credit.usedTokens) &&
      Number.isSafeInteger(credit.totalTokens)
    )
  ));
