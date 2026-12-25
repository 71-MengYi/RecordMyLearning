import { diffStats, emptyStats, sumStats } from "./diff";
import { hashText, normalizeText } from "./hash";
import type {
  CommitBlockPlan,
  CommitNotePlan,
  CommitPlan,
  DiffStats,
  PendingNote,
  PendingSegment,
  StepRecord
} from "./types";
import { displayNameFromPath } from "./paths";

export type RandomFn = () => number;
export type IdFactory = (prefix: string, at: number) => string;

export function defaultIdFactory(random: RandomFn = Math.random): IdFactory {
  return (prefix, at) => {
    const randomPart = Math.floor(random() * 36 ** 6)
      .toString(36)
      .padStart(6, "0");
    return `${prefix}-${at.toString(36)}-${randomPart}`;
  };
}

export function createSegment(
  baseText: string,
  at: number,
  idFactory: IdFactory
): PendingSegment {
  const normalized = normalizeText(baseText);
  return {
    id: idFactory("seg", at),
    baseText: normalized,
    headText: normalized,
    steps: [],
    nextStepSeq: 1
  };
}

export function cloneSegment(segment: PendingSegment): PendingSegment {
  const copy: PendingSegment = {
    id: segment.id,
    baseText: segment.baseText,
    headText: segment.headText,
    steps: segment.steps.map((step) => ({ ...step, stats: { ...step.stats } })),
    nextStepSeq: segment.nextStepSeq
  };
  if (segment.sealed) copy.sealed = true;
  if (segment.sealedAt !== undefined) copy.sealedAt = segment.sealedAt;
  if (segment.summary) copy.summary = { ...segment.summary };
  return copy;
}

export function clonePendingNote(note: PendingNote): PendingNote {
  const copy: PendingNote = {
    schemaVersion: 1,
    sourcePath: note.sourcePath,
    segments: note.segments.map(cloneSegment),
    updatedAt: note.updatedAt
  };
  if (note.deleted) copy.deleted = true;
  return copy;
}

export function makeStep(id: string, at: number, stats: DiffStats): StepRecord {
  return { id, at, stats: { ...stats } };
}

/** Creates a pending note from the first locally observed change of a clean note. */
export function createPendingFromLocalChange(
  sourcePath: string,
  baselineText: string,
  newText: string,
  at: number,
  idFactory: IdFactory,
  deleted = false
): PendingNote | null {
  const segment = createSegment(baselineText, at, idFactory);
  const stats = diffStats(segment.headText, newText);
  if (stats.total === 0) return null;
  segment.headText = normalizeText(newText);
  segment.steps.push(makeStep("s1", at, stats));
  segment.nextStepSeq = 2;
  const note: PendingNote = {
    schemaVersion: 1,
    sourcePath,
    segments: [segment],
    updatedAt: at
  };
  if (deleted) note.deleted = true;
  return note;
}

export interface CaptureOptions {
  at: number;
  external: boolean;
  idFactory: IdFactory;
}

export interface CaptureResult {
  note: PendingNote | null;
  changed: boolean;
}

/**
 * Applies a newly observed note body to a pending note.
 *
 * - Local edits append a step to the active segment and update its head.
 * - An external/sync overwrite seals the active segment (so already-captured
 *   local changes survive) and starts a fresh baseline from the synced body.
 */
export function applyCaptureToPending(
  pending: PendingNote,
  newText: string,
  options: CaptureOptions
): CaptureResult {
  const next = clonePendingNote(pending);
  const content = normalizeText(newText);
  const active = next.segments[next.segments.length - 1];
  if (!active) return { note: null, changed: true };
  if (content === active.headText) return { note: pending, changed: false };

  if (options.external) {
    if (active.steps.length > 0) {
      active.sealed = true;
      active.sealedAt = options.at;
      const fresh = createSegment(content, options.at, options.idFactory);
      next.segments.push(fresh);
    } else {
      // A clean active segment after an earlier sealed local snapshot: simply
      // move the baseline to the externally synced content.
      active.baseText = content;
      active.headText = content;
      active.nextStepSeq = 1;
      delete active.summary;
    }
    next.updatedAt = options.at;
    return { note: hasPendingChanges(next) ? next : null, changed: true };
  }

  const stats = diffStats(active.headText, content);
  if (stats.total === 0) return { note: pending, changed: false };
  active.steps.push(makeStep(`s${active.nextStepSeq}`, options.at, stats));
  active.nextStepSeq += 1;
  active.headText = content;
  delete active.summary;
  next.updatedAt = options.at;
  return { note: next, changed: true };
}

export function hasPendingChanges(note: PendingNote): boolean {
  return note.segments.some((segment) => segment.steps.length > 0);
}

export function segmentStats(segment: PendingSegment): DiffStats {
  return diffStats(segment.baseText, segment.headText);
}

/** Net pending stats: only segments' base→head diffs, not intermediate churn. */
export function pendingNoteStats(note: PendingNote): DiffStats {
  return sumStats(
    note.segments
      .filter((segment) => segment.steps.length > 0)
      .map((segment) => segmentStats(segment))
  );
}

export function pendingStepCount(note: PendingNote): number {
  return note.segments.reduce((total, segment) => total + segment.steps.length, 0);
}

export function latestHeadText(note: PendingNote): string {
  return note.segments[note.segments.length - 1]?.headText ?? "";
}

export function summaryCacheKey(
  segment: PendingSegment,
  aiBaseUrl: string,
  aiModel: string
): string {
  return [
    hashText(segment.baseText),
    hashText(segment.headText),
    aiBaseUrl.trim(),
    aiModel.trim()
  ].join("|");
}

/**
 * Builds the immutable description of one commit. Only segments with a
 * non-zero net diff become record blocks; notes whose net change is zero are
 * skipped (the ledger clears their pending churn separately).
 */
export function buildCommitPlan(
  pendingNotes: readonly PendingNote[],
  targetPath: string,
  commitAt: number
): CommitPlan {
  const notes: CommitNotePlan[] = [];
  const entryKeys: string[] = [];
  const allBlockStats: DiffStats[] = [];
  let totalSteps = 0;

  for (const note of pendingNotes) {
    const blocks: CommitBlockPlan[] = [];
    for (const segment of note.segments) {
      if (segment.steps.length === 0) continue;
      const stats = segmentStats(segment);
      if (stats.total === 0) continue;
      const firstStep = segment.steps[0];
      const lastStep = segment.steps[segment.steps.length - 1];
      if (!firstStep || !lastStep) continue;
      const block: CommitBlockPlan = {
        sourcePath: note.sourcePath,
        displayName: displayNameFromPath(note.sourcePath),
        segment,
        stats,
        stepCount: segment.steps.length,
        firstStepAt: firstStep.at,
        lastStepAt: lastStep.at,
        deleted: Boolean(note.deleted)
      };
      if (segment.summary) block.summary = segment.summary;
      blocks.push(block);
      allBlockStats.push(stats);
      totalSteps += segment.steps.length;
      entryKeys.push(
        `${note.sourcePath}\u0000${segment.id}\u0000${segment.steps.map((step) => step.id).join(",")}`
      );
    }
    if (blocks.length === 0) continue;
    notes.push({
      sourcePath: note.sourcePath,
      displayName: displayNameFromPath(note.sourcePath),
      blocks,
      stats: sumStats(blocks.map((block) => block.stats)),
      deleted: Boolean(note.deleted),
      latestHeadText: latestHeadText(note),
      latestAt: note.updatedAt
    });
  }

  const stats = allBlockStats.length ? sumStats(allBlockStats) : emptyStats();
  const commitId = entryKeys.length
    ? hashText(entryKeys.slice().sort().join("\u0001")).slice(0, 14)
    : "";
  return {
    commitId,
    createdAt: commitAt,
    targetPath,
    notes,
    stats,
    totalSteps,
    entryKeys
  };
}
