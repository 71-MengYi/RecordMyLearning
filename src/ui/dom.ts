interface CrossWindowNode {
  instanceOf<T>(type: new () => T): boolean;
}

/**
 * Cross-window safe type guard. Obsidian's Node#instanceOf handles pop-out
 * windows on older app versions where native `instanceof` does not match
 * nodes created by another window; plain `instanceof` is the fallback for
 * test environments.
 */
export function isInstanceOf<T>(value: unknown, type: new () => T): value is T {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Partial<CrossWindowNode>;
  if (typeof candidate.instanceOf === "function") {
    return candidate.instanceOf(type);
  }
  return value instanceof type;
}
