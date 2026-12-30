import type { RecordStyleOptions } from "../settings-model";

export interface DiffStats {
  /** Characters inserted without a paired deleted character (green). */
  added: number;
  /** Characters removed without a paired inserted character (red). */
  removed: number;
  /** Characters replaced in place, counted once per paired character (yellow). */
  modified: number;
  /** added + removed + modified */
  total: number;
}

export interface StepRecord {
  id: string;
  at: number;
  stats: DiffStats;
}

export type SummarySource = "ai" | "local";
export type SummaryReason = "unconfigured" | "failed" | "empty-response";

export interface SummaryRecord {
  /** Cache key combining content hashes and AI endpoint/model. */
  key: string;
  source: SummarySource;
  text: string;
  model?: string;
  reason?: SummaryReason;
  generatedAt: number;
}

export interface PendingSegment {
  id: string;
  baseText: string;
  headText: string;
  steps: StepRecord[];
  nextStepSeq: number;
  sealed?: boolean;
  sealedAt?: number;
  summary?: SummaryRecord;
}

export interface PendingNote {
  schemaVersion: 1;
  sourcePath: string;
  segments: PendingSegment[];
  updatedAt: number;
  deleted?: boolean;
}

export interface TargetRecord {
  lastHash: string;
  lastCommitAt: number;
  lastCommitId?: string;
}

export interface RuntimeState {
  lastAutoCommitAt?: number;
}

/** Durable retry entry for updating source references inside sync stores. */
export interface RenamePatch {
  from: string;
  to: string;
  folder: boolean;
  at: number;
}

export interface CommitBlockPlan {
  sourcePath: string;
  displayName: string;
  segment: PendingSegment;
  stats: DiffStats;
  stepCount: number;
  firstStepAt: number;
  lastStepAt: number;
  deleted: boolean;
  summary?: SummaryRecord;
}

export interface CommitNotePlan {
  sourcePath: string;
  displayName: string;
  blocks: CommitBlockPlan[];
  stats: DiffStats;
  deleted: boolean;
  latestHeadText: string;
  latestAt: number;
}

export interface CommitPlan {
  commitId: string;
  createdAt: number;
  targetPath: string;
  notes: CommitNotePlan[];
  stats: DiffStats;
  totalSteps: number;
  entryKeys: string[];
}

export type ConflictKind =
  | "target-drift"
  | "target-missing"
  | "target-unstable"
  | "verify-failed"
  | "write-failed";

export interface CommitConflict {
  kind: ConflictKind;
  message: string;
  targetPath: string;
  expectedHash?: string;
  actualHash?: string;
  commitId?: string;
  at: number;
}

export interface CommitSuccess {
  ok: true;
  targetPath: string;
  writePath: string;
  commitId: string;
  createdAt: number;
  notesCommitted: string[];
  stats: DiffStats;
  totalSteps: number;
  createdTarget: boolean;
  resolution: "normal" | "merge" | "copy";
  aiFallbackCount: number;
  aiUsedCount: number;
  skippedTargetNotes: string[];
}

export interface CommitNothing {
  ok: false;
  reason: "nothing";
  clearedNotes: string[];
  message: string;
}

export interface CommitFailure {
  ok: false;
  reason: "conflict" | "error" | "invalid-config" | "busy";
  message: string;
  conflict?: CommitConflict;
  skippedTargetNotes?: string[];
}

export type CommitResult = CommitSuccess | CommitNothing | CommitFailure;

export interface CommitOptions {
  trigger: "manual" | "auto";
  /** Optional source-path filter. Omit to commit every pending note. */
  paths?: string[];
  /** Conflict resolution mode. `normal` performs optimistic conflict detection. */
  resolution?: "normal" | "merge" | "copy";
  /** Unsaved editor buffer of the active note, if any. Treated as local content. */
  editorOverride?: { path: string; content: string };
}

export interface RenderCommitInput {
  plan: CommitPlan;
  style: RecordStyleOptions;
  timezoneLabel?: string;
}
