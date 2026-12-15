import type { Direction, Maze, Position } from "./types";

export const directionOrder: Direction[] = ["north", "east", "south", "west"];

export const directionVectors: Record<Direction, Position> = {
  north: { x: 0, y: -1 },
  east: { x: 1, y: 0 },
  south: { x: 0, y: 1 },
  west: { x: -1, y: 0 }
};

export const positionKey = (position: Position): string =>
  `${position.x},${position.y}`;

export const samePosition = (a: Position, b: Position): boolean =>
  a.x === b.x && a.y === b.y;

export const getNextPosition = (
  position: Position,
  direction: Direction
): Position => ({
  x: position.x + directionVectors[direction].x,
  y: position.y + directionVectors[direction].y
});

export const turnLeft = (direction: Direction): Direction =>
  directionOrder[(directionOrder.indexOf(direction) + 3) % directionOrder.length];

export const turnRight = (direction: Direction): Direction =>
  directionOrder[(directionOrder.indexOf(direction) + 1) % directionOrder.length];

export const directionBetween = (from: Position, to: Position): Direction => {
  if (to.x > from.x) return "east";
  if (to.x < from.x) return "west";
  if (to.y > from.y) return "south";
  return "north";
};

export const isInside = (maze: Maze, position: Position): boolean =>
  position.x >= 0 &&
  position.y >= 0 &&
  position.x < maze.width &&
  position.y < maze.height;

export const isWall = (maze: Maze, position: Position): boolean => {
  if (!isInside(maze, position)) {
    return true;
  }
  return maze.cells[position.y][position.x].wall;
};

export const isBlocked = (maze: Maze, position: Position, gateLocked: boolean): boolean =>
  isWall(maze, position) || (gateLocked && samePosition(position, maze.extraction));

const startFacingPreference: Direction[] = ["east", "south", "north", "west"];

export const chooseStartFacing = (maze: Maze): Direction =>
  startFacingPreference.find(
    (direction) => !isBlocked(maze, getNextPosition(maze.start, direction), true)
  ) ?? "east";
