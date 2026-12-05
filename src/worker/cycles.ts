// Shortest definition cycles: 高 → 低 → 高, sorry → regret → sorry.
// Nodes are words; there is an edge from w to every dictionary word in w's definition.

import type { Token } from "./segment.ts";

export interface Graph {
  definitionTokens(id: number): Token[];
  hasDefinition(id: number): boolean;
}

export const MAX_CYCLE_DEPTH = 8;

/**
 * Breadth-first search from `start` for the shortest walk back to `start`.
 * Returns the nodes along the way, starting and ending with `start`, or null if
 * nothing comes back within `maxDepth` steps.
 *
 * `node` maps a token to the place it stands for. Chinese uses the token
 * itself; English maps "Sorry", "sorry" and "sorrier" to one entry, and a node
 * must be a token that reads as that entry.
 */
export function shortestCycle(
  graph: Graph,
  start: number,
  maxDepth = MAX_CYCLE_DEPTH,
  node: (id: number) => number = (id) => id,
): number[] | null {
  if (!graph.hasDefinition(start)) return null;
  const parent = new Map<number, number>();
  parent.set(start, -1);
  let frontier = [start];
  for (let depth = 1; depth <= maxDepth && frontier.length > 0; depth++) {
    const next: number[] = [];
    for (const u of frontier) {
      for (const t of graph.definitionTokens(u)) {
        if (typeof t !== "number" || !graph.hasDefinition(t)) continue;
        const v = node(t);
        if (v === start) {
          const path = [start];
          for (let w = u; w !== -1; w = parent.get(w) ?? -1) path.push(w);
          return path.reverse();
        }
        if (!parent.has(v)) {
          parent.set(v, u);
          next.push(v);
        }
      }
    }
    frontier = next;
  }
  return null;
}
