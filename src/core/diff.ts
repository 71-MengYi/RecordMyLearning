import { diffArrays, structuredPatch } from "diff";
import type { DiffStats } from "./types";
import { normalizeText } from "./hash";

export const EMPTY_STATS: DiffStats = Object.freeze({
  added: 0,
  removed: 0,
  modified: 0,
  total: 0
});

export function emptyStats(): DiffStats {
  return { added: 0, removed: 0, modified: 0, total: 0 };
}

export function sumStats(items: readonly DiffStats[]): DiffStats {
  const total: DiffStats = emptyStats();
  for (const item of items) {
    total.added += item.added;
    total.removed += item.removed;
    total.modified += item.modified;
  }
  total.total = total.added + total.removed + total.modified;
  return total;
}

interface CharChange {
  value: string[];
  added?: boolean;
  removed?: boolean;
}

function statsFromChanges(changes: readonly CharChange[]): DiffStats {
  const stats = emptyStats();
  let pendingDeleted = 0;
  let pendingInserted = 0;

  const flush = (): void => {
    if (pendingDeleted === 0 && pendingInserted === 0) return;
    const modified = Math.min(pendingDeleted, pendingInserted);
    stats.modified += modified;
    stats.removed += pendingDeleted - modified;
    stats.added += pendingInserted - modified;
    pendingDeleted = 0;
    pendingInserted = 0;
  };

  for (const change of changes) {
    if (change.added) {
      pendingInserted += change.value.length;
    } else if (change.removed) {
      pendingDeleted += change.value.length;
    } else {
      flush();
    }
  }
  flush();
  stats.total = stats.added + stats.removed + stats.modified;
  return stats;
}

/**
 * Character-level diff statistics (Unicode code points; whitespace and Markdown
 * syntax count). Newlines are normalized first. A contiguous replacement block
 * pairs removed and inserted characters: paired characters count once as
 * `modified`, leftovers count as `added` or `removed`.
 */
export function diffStats(oldText: string, newText: string): DiffStats {
  const before = normalizeText(oldText);
  const after = normalizeText(newText);
  if (before === after) return emptyStats();

  // Fast paths avoid invoking Myers for pure additions/removals.
  if (after.startsWith(before)) {
    const added = Array.from(after.slice(before.length)).length;
    return { added, removed: 0, modified: 0, total: added };
  }
  if (before.startsWith(after)) {
    const removed = Array.from(before.slice(after.length)).length;
    return { added: 0, removed, modified: 0, total: removed };
  }

  const beforeChars = Array.from(before);
  const afterChars = Array.from(after);

  let changes: CharChange[] | undefined;
  try {
    changes = diffArrays(beforeChars, afterChars, {
      timeout: 2500,
      maxEditLength: 50_000
    }) as CharChange[] | undefined;
  } catch {
    changes = undefined;
  }

  if (changes) return statsFromChanges(changes);

  // Extremely large and dissimilar inputs: trim common prefix/suffix, treat
  // the middle as one replaced block. This preserves a conservative estimate
  // without freezing Obsidian's UI thread for an unbounded Myers search.
  let prefix = 0;
  const maxPrefix = Math.min(beforeChars.length, afterChars.length);
  while (prefix < maxPrefix && beforeChars[prefix] === afterChars[prefix]) prefix += 1;
  let suffix = 0;
  const maxSuffix = Math.min(beforeChars.length - prefix, afterChars.length - prefix);
  while (
    suffix < maxSuffix &&
    beforeChars[beforeChars.length - 1 - suffix] === afterChars[afterChars.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  const deleted = beforeChars.length - prefix - suffix;
  const inserted = afterChars.length - prefix - suffix;
  const modified = Math.min(deleted, inserted);
  const stats: DiffStats = {
    added: inserted - modified,
    removed: deleted - modified,
    modified,
    total: 0
  };
  stats.total = stats.added + stats.removed + stats.modified;
  return stats;
}

export interface PatchHunk {
  header: string;
  lines: string[];
}

/**
 * Prepares text for line-level diffing. Besides CRLF normalization, every
 * non-empty text gets a trailing newline because jsdiff's line tokens include
 * their own "\n" terminator. Without this, the same unchanged line compares
 * unequal when it moves from the middle of the document to the end (or when
 * only the EOF newline changes): deleting adjacent headings after a body
 * paragraph would report that body line as removed and re-added.
 */
function normalizeForLineDiff(text: string): string {
  const normalized = normalizeText(text);
  return normalized === "" || normalized.endsWith("\n") ? normalized : `${normalized}\n`;
}

export function buildLinePatch(oldText: string, newText: string, context = 2): PatchHunk[] {
  const before = normalizeForLineDiff(oldText);
  const after = normalizeForLineDiff(newText);
  if (before === after) return [];
  const patch = structuredPatch("原版本", "当前版本", before, after, "", "", { context });
  return patch.hunks.map((hunk) => ({
    header: `@@ -${formatRange(hunk.oldStart, hunk.oldLines)} +${formatRange(hunk.newStart, hunk.newLines)} @@`,
    lines: hunk.lines.map((line) => line.replace(/\n$/, ""))
  }));
}

function formatRange(start: number, count: number): string {
  if (count === 1) return String(start);
  return `${start},${count}`;
}

export function formatPatch(patch: readonly PatchHunk[]): string {
  const lines: string[] = [];
  for (const hunk of patch) {
    lines.push(hunk.header, ...hunk.lines);
  }
  return lines.join("\n");
}

export interface PatchPreview {
  text: string;
  hunks: number;
  changedLines: number;
  truncated: boolean;
}

/**
 * Compact unified diff for notes and AI prompts. Long hunks are cut at
 * `maxLines` / `maxChars` while always returning valid, readable text.
 */
export function buildPatchPreview(
  oldText: string,
  newText: string,
  limits: { maxLines?: number; maxChars?: number; context?: number } = {}
): PatchPreview {
  const maxLines = limits.maxLines ?? 220;
  const maxChars = limits.maxChars ?? 18_000;
  const hunks = buildLinePatch(oldText, newText, limits.context ?? 2);
  const allLines: string[] = [];
  let changedLines = 0;
  for (const hunk of hunks) {
    allLines.push(hunk.header);
    for (const line of hunk.lines) {
      allLines.push(line);
      if (line.startsWith("+") || line.startsWith("-")) changedLines += 1;
    }
  }
  let truncated = false;
  let selected = allLines;
  if (selected.length > maxLines) {
    selected = selected.slice(0, maxLines);
    truncated = true;
  }
  let text = selected.join("\n");
  if (text.length > maxChars) {
    text = text.slice(0, maxChars);
    truncated = true;
  }
  if (truncated) {
    text += "\n…（diff 较长，已截断）";
  }
  return { text, hunks: hunks.length, changedLines, truncated };
}

/** First changed line preview, falling back to the first line. */
export function firstChangedLine(oldText: string, newText: string, maxLength = 36): string {
  const before = normalizeText(oldText);
  const after = normalizeText(newText);
  if (before === after) return "";
  const patch = buildLinePatch(before, after, 0);
  let candidate = "";
  for (const hunk of patch) {
    for (const line of hunk.lines) {
      if ((line.startsWith("+") || line.startsWith("-")) && line.length > 1) {
        const body = line.slice(1).trim();
        if (!body) continue;
        candidate = body;
        break;
      }
    }
    if (candidate) break;
  }
  if (!candidate) {
    const beforeLines = before.split("\n");
    const afterLines = after.split("\n");
    candidate =
      afterLines.find((line, index) => line !== beforeLines[index] && line.trim()) ??
      beforeLines.find((line, index) => line !== afterLines[index] && line.trim()) ??
      "";
  }
  const compact = candidate.replace(/\s+/g, " ").trim();
  if (compact.length <= maxLength) return compact;
  return `${compact.slice(0, Math.max(1, maxLength - 1))}…`;
}
