import type { Direction, Hotspot, Maze, Position, RobotConfig } from "./types";

export type RouteAction =
  | "moveForward"
  | "turnLeft"
  | "turnRight"
  | "deployFoam";

export interface RouteCommand {
  action: RouteAction;
  count?: number;
  position?: Position;
  hotspotId?: string;
}

export interface RouteCosts {
  moveCost: number;
  turnCost: number;
  deployCost: number;
}

export interface MissionRouteRequest {
  maze: Maze;
  position: Position;
  facing: Direction;
  hotspots: Hotspot[];
  foamCharges: number;
  costs: RouteCosts;
}

export interface MissionRoutePlan {
  available: boolean;
  reason?: string;
  cost: number;
  path: Position[];
  moveDirections: Direction[];
  commands: RouteCommand[];
}

type SearchNode = {
  position: Position;
  facing: Direction;
  mask: number;
  cost: number;
};

type ParentStep = {
  previousKey: string | null;
  command?: RouteCommand;
};

const directionOrder: Direction[] = ["north", "east", "south", "west"];

const directionVectors: Record<Direction, Position> = {
  north: { x: 0, y: -1 },
  east: { x: 1, y: 0 },
  south: { x: 0, y: 1 },
  west: { x: -1, y: 0 }
};

export const DEFAULT_ROUTE_COSTS: RouteCosts = {
  moveCost: 1,
  turnCost: 1,
  deployCost: 1
};

export const routeCostsForRobot = (robot: RobotConfig): RouteCosts => ({
  moveCost: robot.moveCost,
  turnCost: robot.turnCost,
  deployCost: robot.deployCost
});

const positionKey = (position: Position): string => `${position.x},${position.y}`;

const samePosition = (left: Position, right: Position): boolean =>
  left.x === right.x && left.y === right.y;

const getNextPosition = (position: Position, direction: Direction): Position => ({
  x: position.x + directionVectors[direction].x,
  y: position.y + directionVectors[direction].y
});

const isWall = (maze: Maze, position: Position): boolean =>
  position.x < 0 ||
  position.y < 0 ||
  position.x >= maze.width ||
  position.y >= maze.height ||
  maze.cells[position.y][position.x].wall;

const turnLeft = (direction: Direction): Direction =>
  directionOrder[(directionOrder.indexOf(direction) + 3) % directionOrder.length];

const turnRight = (direction: Direction): Direction =>
  directionOrder[(directionOrder.indexOf(direction) + 1) % directionOrder.length];

const directionBetween = (from: Position, to: Position): Direction => {
  if (to.x > from.x) return "east";
  if (to.x < from.x) return "west";
  if (to.y > from.y) return "south";
  return "north";
};

const stateKey = (node: Pick<SearchNode, "position" | "facing" | "mask">): string =>
  `${node.position.x},${node.position.y}|${node.facing}|${node.mask}`;

class PriorityQueue<T extends { cost: number }> {
  private items: T[] = [];

  get size(): number {
    return this.items.length;
  }

  push(item: T) {
    this.items.push(item);
    this.bubbleUp(this.items.length - 1);
  }

  pop(): T | undefined {
    const first = this.items[0];
    const last = this.items.pop();
    if (!first || !last) {
      return first;
    }

    if (this.items.length > 0) {
      this.items[0] = last;
      this.sinkDown(0);
    }

    return first;
  }

  private bubbleUp(index: number) {
    const item = this.items[index];
    let cursor = index;

    while (cursor > 0) {
      const parentIndex = Math.floor((cursor - 1) / 2);
      const parent = this.items[parentIndex];
      if (parent.cost <= item.cost) {
        break;
      }
      this.items[cursor] = parent;
      cursor = parentIndex;
    }

    this.items[cursor] = item;
  }

  private sinkDown(index: number) {
    const item = this.items[index];
    let cursor = index;

    while (true) {
      const leftIndex = cursor * 2 + 1;
      const rightIndex = leftIndex + 1;
      let swapIndex: number | null = null;

      if (
        leftIndex < this.items.length &&
        this.items[leftIndex].cost < item.cost
      ) {
        swapIndex = leftIndex;
      }

      if (
        rightIndex < this.items.length &&
        this.items[rightIndex].cost <
          (swapIndex === null ? item.cost : this.items[leftIndex].cost)
      ) {
        swapIndex = rightIndex;
      }

      if (swapIndex === null) {
        break;
      }

      this.items[cursor] = this.items[swapIndex];
      cursor = swapIndex;
    }

    this.items[cursor] = item;
  }
}

const reconstructCommands = (
  endKey: string,
  parents: Map<string, ParentStep>
): RouteCommand[] => {
  const commands: RouteCommand[] = [];
  let cursor: string | null = endKey;

  while (cursor) {
    const parent = parents.get(cursor);
    if (!parent) {
      break;
    }
    if (parent.command) {
      commands.push(parent.command);
    }
    cursor = parent.previousKey;
  }

  return commands.reverse();
};

const compressMoveCommands = (commands: RouteCommand[]): RouteCommand[] =>
  commands.reduce<RouteCommand[]>((result, command) => {
    const previous = result[result.length - 1];
    if (
      command.action === "moveForward" &&
      previous?.action === "moveForward" &&
      !previous.position &&
      !command.position
    ) {
      previous.count = (previous.count ?? 1) + (command.count ?? 1);
      return result;
    }

    result.push(command);
    return result;
  }, []);

const routeGeometryFromCommands = (
  start: Position,
  facing: Direction,
  commands: RouteCommand[]
): { path: Position[]; moveDirections: Direction[] } => {
  const path: Position[] = [start];
  const moveDirections: Direction[] = [];
  let current = start;
  let currentFacing = facing;

  commands.forEach((command) => {
    const count = command.count ?? 1;
    for (let index = 0; index < count; index += 1) {
      if (command.action === "turnLeft") {
        currentFacing = turnLeft(currentFacing);
      } else if (command.action === "turnRight") {
        currentFacing = turnRight(currentFacing);
      } else if (command.action === "moveForward") {
        const next = getNextPosition(current, currentFacing);
        moveDirections.push(directionBetween(current, next));
        path.push(next);
        current = next;
      }
    }
  });

  return { path, moveDirections };
};

export const planMissionRoute = ({
  maze,
  position,
  facing,
  hotspots,
  foamCharges,
  costs
}: MissionRouteRequest): MissionRoutePlan => {
  const unsealedHotspots = hotspots.filter((hotspot) => !hotspot.sealed);
  if (foamCharges < unsealedHotspots.length) {
    return {
      available: false,
      reason: "Not enough foam charges remain to seal every unsealed hotspot.",
      cost: Number.POSITIVE_INFINITY,
      path: [],
      moveDirections: [],
      commands: []
    };
  }

  const hotspotIndexes = new Map(
    unsealedHotspots.map((hotspot, index) => [positionKey(hotspot.position), index])
  );
  const hotspotByPosition = new Map(
    unsealedHotspots.map((hotspot) => [positionKey(hotspot.position), hotspot])
  );
  const allSealedMask = (1 << unsealedHotspots.length) - 1;
  const startNode: SearchNode = {
    position,
    facing,
    mask: 0,
    cost: 0
  };
  const startKey = stateKey(startNode);
  const frontier = new PriorityQueue<SearchNode>();
  const costsByKey = new Map<string, number>([[startKey, 0]]);
  const parents = new Map<string, ParentStep>([
    [startKey, { previousKey: null }]
  ]);

  frontier.push(startNode);

  while (frontier.size > 0) {
    const current = frontier.pop()!;
    const currentKey = stateKey(current);
    if (current.cost !== costsByKey.get(currentKey)) {
      continue;
    }

    if (
      current.mask === allSealedMask &&
      samePosition(current.position, maze.extraction)
    ) {
      const rawCommands = reconstructCommands(currentKey, parents);
      const commands = compressMoveCommands(rawCommands);
      const geometry = routeGeometryFromCommands(position, facing, commands);
      return {
        available: true,
        cost: current.cost,
        path: geometry.path,
        moveDirections: geometry.moveDirections,
        commands
      };
    }

    const push = (
      next: SearchNode,
      previousKey: string,
      command: RouteCommand
    ) => {
      const nextKey = stateKey(next);
      const previousCost = costsByKey.get(nextKey) ?? Number.POSITIVE_INFINITY;
      if (next.cost >= previousCost) {
        return;
      }

      costsByKey.set(nextKey, next.cost);
      parents.set(nextKey, {
        previousKey,
        command
      });
      frontier.push(next);
    };

    push(
      {
        ...current,
        facing: turnLeft(current.facing),
        cost: current.cost + costs.turnCost
      },
      currentKey,
      { action: "turnLeft" }
    );

    push(
      {
        ...current,
        facing: turnRight(current.facing),
        cost: current.cost + costs.turnCost
      },
      currentKey,
      { action: "turnRight" }
    );

    const target = getNextPosition(current.position, current.facing);
    if (
      !isWall(maze, target) &&
      !(samePosition(target, maze.extraction) && current.mask !== allSealedMask)
    ) {
      push(
        {
          ...current,
          position: target,
          cost: current.cost + costs.moveCost
        },
        currentKey,
        { action: "moveForward" }
      );
    }

    const hotspotIndex = hotspotIndexes.get(positionKey(current.position));
    if (hotspotIndex !== undefined && (current.mask & (1 << hotspotIndex)) === 0) {
      const hotspot = hotspotByPosition.get(positionKey(current.position));
      push(
        {
          ...current,
          mask: current.mask | (1 << hotspotIndex),
          cost: current.cost + costs.deployCost
        },
        currentKey,
        {
          action: "deployFoam",
          position: current.position,
          hotspotId: hotspot?.id
        }
      );
    }
  }

  return {
    available: false,
    reason: "No route reaches every unsealed hotspot and then extraction.",
    cost: Number.POSITIVE_INFINITY,
    path: [],
    moveDirections: [],
    commands: []
  };
};
