import { moment as obsidianMoment } from "obsidian";

type MomentLike = {
  format(format: string): string;
};

// Obsidian exposes the callable moment.js function at runtime, while its type
// declaration is the module namespace (`typeof Moment`). Cast to the callable
// shape we actually use.
const createMoment = obsidianMoment as unknown as (input?: number | Date) => MomentLike;

/** Formats a timestamp using Obsidian's bundled moment.js instance. */
export function formatTime(timestamp: number, format: string): string {
  return createMoment(timestamp).format(format);
}
