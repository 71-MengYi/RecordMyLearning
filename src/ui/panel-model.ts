import { diffArrays } from "diff";
import { buildLinePatch, sumStats } from "../core/diff";
import { normalizeText } from "../core/hash";
import { segmentStats } from "../core/pending";
import {
  displayNameFromPath,
  formatAutoSchedule,
  resolvePeriodicPath,
  type TargetResolution
} from "../core/paths";
import { computePercentages, renderRatioBar, type Percentages } from "../core/render";
import type {
  CommitResult,
  ConflictKind,
  DiffStats,
  PendingNote,
  PendingSegment
} from "../core/types";
import type { LedgerSettings } from "../settings-model";

/**
 * Pure view-model helpers for the record panel.
 *
 * This module is imported by Vitest, so it must never import Obsidian at runtime.
 * It only reads snapshots supplied by the host; previews never write files, clear
 * pending data, or call AI/network services.
 */

// ---------------------------------------------------------------------------
// Host-facing view data types
// ---------------------------------------------------------------------------

export interface RecordPanelAutoInfo {
  enabled: boolean;
  hours: number | null;
  nextDue: number | null;
  /** Optional host explanation, used as the chip tooltip/detail. */
  text?: string;
}

export interface RecordPanelAutoChipView {
  label: string;
  detail: string;
  enabled: boolean;
}

/**
 * Flat conflict snapshot for the panel. The host adapts its modal/conflict
 * state to this shape; `pendingPaths` lists the local notes that are preserved.
 */
export interface RecordPanelConflictInfo {
  targetPath: string;
  message: string;
  pendingPaths: string[];
  kind?: ConflictKind;
  at?: number;
  pendingCount?: number;
  pendingCharacters?: number;
}

export type RecordPanelTargetInfo = TargetResolution;

export type RecordPanelAction =
  | "record-all"
  | "record-note"
  | "resolve-merge"
  | "resolve-copy"
  | "auto-record"
  | "conflict"
  | "nothing"
  | "error";

/**
 * Session-local description of the latest operation, shown in the persistent
 * "上次记录 / 上次操作" card. `ok: false` must never be rendered as a success.
 */
export interface RecordPanelOperationResult {
  ok: boolean;
  action: RecordPanelAction;
  /** Epoch milliseconds of the operation (commit time when successful). */
  time: number;
  notesCommitted: number;
  characters: number;
  writePath?: string;
  targetPath?: string;
  createdTarget?: boolean;
  resolution?: "normal" | "merge" | "copy";
  aiFallbackCount?: number;
  aiUsedCount?: number;
  skippedTargetNotes?: string[];
  message?: string;
  /** Conflict-copy path when it differs from (or is) the written path. */
  copyPath?: string;
  /** Optional line index forwarded to openRecordNote. */
  line?: number;
  /** Optional source paths that were part of this operation. */
  sourcePaths?: string[];
}

// ---------------------------------------------------------------------------
// Pending cards
// ---------------------------------------------------------------------------

export type RecordPanelBadgeKind =
  | "deleted"
  | "sealed"
  | "multi"
  | "multi-sealed"
  | "contains-sealed";

export interface RecordPanelBadge {
  kind: RecordPanelBadgeKind;
  label: string;
}

export interface RecordPanelSegmentModel {
  /** 1-based index among effective (net-changed) segments. */
  index: number;
  id: string;
  stats: DiffStats;
  sealed: boolean;
  sealedAt?: number;
  stepCount: number;
  lastStepAt: number;
  segment: PendingSegment;
}

export interface RecordPanelCard {
  path: string;
  title: string;
  /** Directory portion of the path, empty for root-level notes. */
  parentPath: string;
  /** Aggregated net stats across all effective segments. */
  stats: DiffStats;
  percentages: Percentages;
  /** Controlled HTML produced by renderRatioBar() from numeric stats only. */
  ratioBarHtml: string;
  updatedAt: number;
  relativeTime: string;
  absoluteTime: string;
  deleted: boolean;
  badges: RecordPanelBadge[];
  segments: RecordPanelSegmentModel[];
  stepCount: number;
}

export interface RecordPanelCardSummary {
  noteCount: number;
  netCharacters: number;
}

function pad2(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

function isValidTimestamp(timestamp: number): boolean {
  return typeof timestamp === "number" && Number.isFinite(timestamp) && !Number.isNaN(new Date(timestamp).getTime());
}

/** Local calendar date, e.g. `2026-12-25`. */
export function formatLocalDate(timestamp: number): string {
  if (!isValidTimestamp(timestamp)) return "时间未知";
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/** Local date and time with minute precision, e.g. `2026-12-25 11:22`. */
export function formatAbsoluteTime(timestamp: number): string {
  if (!isValidTimestamp(timestamp)) return "时间未知";
  const date = new Date(timestamp);
  return `${formatLocalDate(timestamp)} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

/** Compact relative time for pending cards; `now` is injectable for tests. */
export function formatRelativeTime(timestamp: number, now: number): string {
  if (!isValidTimestamp(timestamp) || !Number.isFinite(now)) return "时间未知";
  const diff = now - timestamp;
  if (diff < 60_000) return "刚刚";
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} 天前`;
  return formatLocalDate(timestamp);
}

/** Clock time for a same-day result, date-qualified for older results. */
export function formatResultTime(timestamp: number, now: number): string {
  if (!isValidTimestamp(timestamp)) return "时间未知";
  const date = new Date(timestamp);
  const clock = `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  if (isValidTimestamp(now)) {
    const current = new Date(now);
    const sameDay =
      date.getFullYear() === current.getFullYear() &&
      date.getMonth() === current.getMonth() &&
      date.getDate() === current.getDate();
    if (sameDay) return clock;
    if (date.getFullYear() === current.getFullYear()) {
      return `${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${clock}`;
    }
  }
  return `${formatLocalDate(timestamp)} ${clock}`;
}

function badgesForNote(
  deleted: boolean,
  effectiveCount: number,
  sealedCount: number
): RecordPanelBadge[] {
  const badges: RecordPanelBadge[] = [];
  if (deleted) badges.push({ kind: "deleted", label: "已删除" });
  const multi = effectiveCount > 1;
  if (multi && sealedCount === effectiveCount) {
    badges.push({ kind: "multi-sealed", label: "多段快照" });
  } else if (multi && sealedCount > 0) {
    badges.push({ kind: "multi", label: `多段 · ${effectiveCount} 段` });
    badges.push({ kind: "contains-sealed", label: "含同步前快照" });
  } else if (sealedCount > 0) {
    badges.push({ kind: "sealed", label: "同步前快照" });
  } else if (multi) {
    badges.push({ kind: "multi", label: `多段 · ${effectiveCount} 段` });
  }
  return badges;
}

/**
 * Converts pending snapshots into cards sorted by most recently updated first.
 * Segments without captured steps or without a net base→head change are not
 * recordable blocks and are omitted, matching the commit planner's semantics.
 */
export function buildPanelCards(notes: readonly PendingNote[], now: number): RecordPanelCard[] {
  const cards: RecordPanelCard[] = [];

  for (const note of notes) {
    const segments: RecordPanelSegmentModel[] = [];
    for (const segment of note.segments) {
      if (segment.steps.length === 0) continue;
      const stats = segmentStats(segment);
      if (stats.total <= 0) continue;
      const lastStep = segment.steps[segment.steps.length - 1];
      const model: RecordPanelSegmentModel = {
        index: segments.length + 1,
        id: segment.id,
        stats,
        sealed: Boolean(segment.sealed),
        stepCount: segment.steps.length,
        lastStepAt: lastStep?.at ?? note.updatedAt,
        segment
      };
      if (segment.sealedAt !== undefined) model.sealedAt = segment.sealedAt;
      segments.push(model);
    }
    if (segments.length === 0) continue;

    const stats = sumStats(segments.map((item) => item.stats));
    if (stats.total <= 0) continue;
    const percentages = computePercentages(stats);
    const path = note.sourcePath;
    const title = displayNameFromPath(path) || "未命名笔记";
    const slash = path.lastIndexOf("/");
    const parentPath = slash >= 0 ? path.slice(0, slash) : "";
    const deleted = Boolean(note.deleted);
    const sealedCount = segments.filter((item) => item.sealed).length;
    const stepCount = segments.reduce((total, item) => total + item.stepCount, 0);

    cards.push({
      path,
      title,
      parentPath,
      stats,
      percentages,
      ratioBarHtml: renderRatioBar(stats, percentages),
      updatedAt: note.updatedAt,
      relativeTime: formatRelativeTime(note.updatedAt, now),
      absoluteTime: formatAbsoluteTime(note.updatedAt),
      deleted,
      badges: badgesForNote(deleted, segments.length, sealedCount),
      segments,
      stepCount
    });
  }

  cards.sort((a, b) => {
    const delta = b.updatedAt - a.updatedAt;
    return delta !== 0 ? delta : a.path.localeCompare(b.path);
  });
  return cards;
}

export function summarizePanelCards(cards: readonly RecordPanelCard[]): RecordPanelCardSummary {
  let netCharacters = 0;
  for (const card of cards) netCharacters += card.stats.total;
  return { noteCount: cards.length, netCharacters };
}

// ---------------------------------------------------------------------------
// Target and auto-record summaries
// ---------------------------------------------------------------------------

export function resolvePanelTarget(
  settings: Pick<LedgerSettings, "destinationRoot">,
  now: number,
  override?: RecordPanelTargetInfo
): RecordPanelTargetInfo {
  return override ?? resolvePeriodicPath(settings, now);
}

function formatHours(hours: number): string {
  if (Number.isInteger(hours)) return String(hours);
  return String(Number(hours.toFixed(3)));
}

/** Short, quiet status for the top chip plus the longer host explanation. */
export function describeAutoRecord(info: RecordPanelAutoInfo, now: number): RecordPanelAutoChipView {
  const hostText = info.text?.trim();
  if (!info.enabled) {
    return {
      label: "自动记录：关闭",
      detail: hostText || "自动记录已关闭，只有手动记录才会写入当月月记的当天标题下。",
      enabled: false
    };
  }
  if (typeof info.nextDue === "number" && Number.isFinite(info.nextDue)) {
    const label =
      info.nextDue <= now ? "自动记录 · 即将进行" : `自动记录 · ${formatAutoSchedule(info.nextDue, now)}`;
    const detail =
      hostText || `自动记录已开启，下次预计 ${formatAbsoluteTime(info.nextDue)}。`;
    return { label, detail, enabled: true };
  }
  if (typeof info.hours === "number" && Number.isFinite(info.hours) && info.hours > 0) {
    return {
      label: `自动记录 · 每 ${formatHours(info.hours)} 小时`,
      detail: hostText || `每 ${formatHours(info.hours)} 小时自动记录一次；等待排程。`,
      enabled: true
    };
  }
  return {
    label: "自动记录 · 待排程",
    detail: hostText || "自动记录已开启，正在等待排程。",
    enabled: true
  };
}

// ---------------------------------------------------------------------------
// Safe, bounded line-level diff preview
// ---------------------------------------------------------------------------

export interface DiffPreviewLimits {
  /** Maximum rendered lines, including hunk headers. */
  maxLines: number;
  /** Maximum characters across rendered line text (+1 per line). */
  maxChars: number;
  /** Maximum characters in a single rendered line before clipping. */
  maxLineChars: number;
  /** Inputs larger than this use the bounded line fallback instead of buildLinePatch. */
  maxInputChars: number;
  /** Inputs with more lines than this also use the bounded line fallback. */
  maxInputLines: number;
  context: number;
  fallbackTimeoutMs: number;
  fallbackMaxEditLength: number;
}

export const DEFAULT_DIFF_PREVIEW_LIMITS: Readonly<DiffPreviewLimits> = Object.freeze({
  maxLines: 80,
  maxChars: 9000,
  maxLineChars: 320,
  maxInputChars: 120_000,
  maxInputLines: 1000,
  context: 2,
  fallbackTimeoutMs: 100,
  fallbackMaxEditLength: 6000
});

export const DIFF_PREVIEW_TRUNCATED_NOTICE = "已截断，打开笔记看全文。";

export type DiffPreviewLineKind = "add" | "remove" | "context" | "hunk";

export interface DiffPreviewLine {
  kind: DiffPreviewLineKind;
  text: string;
}

export type DiffPreviewMode = "standard" | "bounded-large" | "none";

export interface DiffPreview {
  mode: DiffPreviewMode;
  lines: DiffPreviewLine[];
  truncated: boolean;
  /** True when the large-input fallback was used instead of the full builder. */
  degraded: boolean;
  omittedLineCount: number;
  notice: string | null;
}

function resolveLimits(input: Partial<DiffPreviewLimits> = {}): DiffPreviewLimits {
  return {
    maxLines: Math.max(1, Math.floor(input.maxLines ?? DEFAULT_DIFF_PREVIEW_LIMITS.maxLines)),
    maxChars: Math.max(1, Math.floor(input.maxChars ?? DEFAULT_DIFF_PREVIEW_LIMITS.maxChars)),
    maxLineChars: Math.max(2, Math.floor(input.maxLineChars ?? DEFAULT_DIFF_PREVIEW_LIMITS.maxLineChars)),
    maxInputChars: Math.max(1, Math.floor(input.maxInputChars ?? DEFAULT_DIFF_PREVIEW_LIMITS.maxInputChars)),
    maxInputLines: Math.max(1, Math.floor(input.maxInputLines ?? DEFAULT_DIFF_PREVIEW_LIMITS.maxInputLines)),
    context: Math.max(0, Math.floor(input.context ?? DEFAULT_DIFF_PREVIEW_LIMITS.context)),
    fallbackTimeoutMs: Math.max(
      1,
      Math.floor(input.fallbackTimeoutMs ?? DEFAULT_DIFF_PREVIEW_LIMITS.fallbackTimeoutMs)
    ),
    fallbackMaxEditLength: Math.max(
      1,
      Math.floor(input.fallbackMaxEditLength ?? DEFAULT_DIFF_PREVIEW_LIMITS.fallbackMaxEditLength)
    )
  };
}

function clipText(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  if (maxLength <= 1) return "…";
  const chars = Array.from(text);
  if (chars.length <= maxLength) return text;
  return `${chars.slice(0, maxLength - 1).join("")}…`;
}

function countLines(text: string): number {
  if (text === "") return 0;
  let lines = 1;
  for (let index = 0; index < text.length; index += 1) {
    if (text.charCodeAt(index) === 10) lines += 1;
  }
  return lines;
}

class PreviewCollector {
  private readonly lines: DiffPreviewLine[] = [];
  private usedChars = 0;
  private full = false;
  private truncated = false;
  private omittedLineCount = 0;

  constructor(private readonly limits: DiffPreviewLimits) {}

  push(kind: DiffPreviewLineKind, rawText: string): void {
    if (this.full) {
      this.omittedLineCount += 1;
      this.truncated = true;
      return;
    }
    if (this.lines.length >= this.limits.maxLines) {
      this.full = true;
      this.truncated = true;
      this.omittedLineCount += 1;
      return;
    }

    let text = rawText;
    if (text.length > this.limits.maxLineChars) {
      const clipped = clipText(text, this.limits.maxLineChars);
      if (clipped !== text) {
        text = clipped;
        this.truncated = true;
      }
    }
    const cost = text.length + 1;
    if (this.usedChars + cost > this.limits.maxChars) {
      if (this.lines.length === 0) {
        const room = Math.max(1, this.limits.maxChars - 1);
        const clipped = clipText(text, room);
        this.lines.push({ kind, text: clipped });
        this.usedChars += clipped.length;
      }
      this.truncated = true;
      this.full = true;
      this.omittedLineCount += 1;
      return;
    }

    this.lines.push({ kind, text });
    this.usedChars += cost;
  }

  result(mode: DiffPreviewMode, degraded: boolean, notice: string | null): DiffPreview {
    return {
      mode,
      lines: this.lines,
      truncated: this.truncated || this.omittedLineCount > 0,
      degraded,
      omittedLineCount: this.omittedLineCount,
      notice
    };
  }
}

function emptyPreview(): DiffPreview {
  return {
    mode: "none",
    lines: [],
    truncated: false,
    degraded: false,
    omittedLineCount: 0,
    notice: "没有可预览的行级变化。"
  };
}

function feedStandardPatch(
  before: string,
  after: string,
  limits: DiffPreviewLimits
): DiffPreview | null {
  let hunks: ReturnType<typeof buildLinePatch>;
  try {
    hunks = buildLinePatch(before, after, limits.context);
  } catch {
    return null;
  }
  if (hunks.length === 0) return emptyPreview();

  const collector = new PreviewCollector(limits);
  for (const hunk of hunks) {
    collector.push("hunk", hunk.header);
    for (const line of hunk.lines) {
      const marker = line.charAt(0);
      if (marker === "+") collector.push("add", line.slice(1));
      else if (marker === "-") collector.push("remove", line.slice(1));
      else if (marker === " ") collector.push("context", line.slice(1));
      else collector.push("context", line);
    }
  }
  const preview = collector.result("standard", false, null);
  if (preview.truncated) preview.notice = DIFF_PREVIEW_TRUNCATED_NOTICE;
  return preview;
}

function isChange(change: { added?: boolean; removed?: boolean }): boolean {
  return Boolean(change.added || change.removed);
}

function pushContextLines(
  collector: PreviewCollector,
  value: readonly string[],
  prevChange: boolean,
  nextChange: boolean,
  context: number
): void {
  if (context <= 0 || (!prevChange && !nextChange)) return;
  if (prevChange && nextChange) {
    if (value.length <= context * 2) {
      for (const line of value) collector.push("context", line);
    } else {
      for (const line of value.slice(0, context)) collector.push("context", line);
      for (const line of value.slice(value.length - context)) collector.push("context", line);
    }
  } else if (prevChange) {
    for (const line of value.slice(0, context)) collector.push("context", line);
  } else {
    for (const line of value.slice(value.length - context)) collector.push("context", line);
  }
}

function omittedLargePreview(beforeMidLength: number, afterMidLength: number): DiffPreview {
  return {
    mode: "bounded-large",
    lines: [],
    truncated: true,
    degraded: true,
    omittedLineCount: beforeMidLength + afterMidLength,
    notice: "文件较大，已省略逐行预览；已截断，打开笔记看全文。"
  };
}

function splitPreviewLines(text: string): string[] {
  if (text === "") return [];
  // Match buildLinePatch(): presence of the final EOF newline is not a line
  // of its own, so a trailing-newline-only change never rewrites a kept line.
  const withoutFinalNewline = text.endsWith("\n") ? text.slice(0, -1) : text;
  return withoutFinalNewline.split("\n");
}

/**
 * Large-file fallback: trim common leading/trailing lines, then run a bounded
 * line-level diff on the remaining middle only. It never runs the full builder
 * on oversize inputs and gives up cleanly when the edit distance is too large.
 */
function buildLargePreview(before: string, after: string, limits: DiffPreviewLimits): DiffPreview {
  const beforeLines = splitPreviewLines(before);
  const afterLines = splitPreviewLines(after);

  let prefix = 0;
  const maxPrefix = Math.min(beforeLines.length, afterLines.length);
  while (prefix < maxPrefix && beforeLines[prefix] === afterLines[prefix]) prefix += 1;

  let suffix = 0;
  const maxSuffix = Math.min(beforeLines.length - prefix, afterLines.length - prefix);
  while (
    suffix < maxSuffix &&
    beforeLines[beforeLines.length - 1 - suffix] === afterLines[afterLines.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const beforeMid = beforeLines.slice(prefix, beforeLines.length - suffix);
  const afterMid = afterLines.slice(prefix, afterLines.length - suffix);
  if (beforeMid.length === 0 && afterMid.length === 0) return emptyPreview();

  let changes: Array<{ value: string[]; added?: boolean; removed?: boolean }> | undefined;
  try {
    changes = diffArrays(beforeMid, afterMid, {
      timeout: limits.fallbackTimeoutMs,
      maxEditLength: limits.fallbackMaxEditLength
    });
  } catch {
    changes = undefined;
  }
  if (!changes) return omittedLargePreview(beforeMid.length, afterMid.length);

  const collector = new PreviewCollector(limits);
  for (let index = 0; index < changes.length; index += 1) {
    const change = changes[index];
    if (!change) continue;
    if (change.added) {
      for (const line of change.value) collector.push("add", line);
    } else if (change.removed) {
      for (const line of change.value) collector.push("remove", line);
    } else {
      const prevChange = index > 0 && changes[index - 1] ? isChange(changes[index - 1]!) : false;
      const nextChange =
        index < changes.length - 1 && changes[index + 1] ? isChange(changes[index + 1]!) : false;
      pushContextLines(collector, change.value, prevChange, nextChange, limits.context);
    }
  }

  const preview = collector.result("bounded-large", true, null);
  if (preview.lines.length === 0) return omittedLargePreview(beforeMid.length, afterMid.length);
  preview.notice = preview.truncated
    ? "文件较大，仅显示部分行级变化；已截断，打开笔记看全文。"
    : "文件较大，已使用快速行级预览；打开笔记查看全文。";
  return preview;
}

/**
 * Builds a read-only DOM-safe line preview from base/head text. Standard-sized
 * inputs use buildLinePatch(); oversize inputs switch to a bounded fallback.
 * Line text is returned verbatim for rendering with textContent, never HTML.
 */
export function buildDiffPreview(
  baseText: string,
  headText: string,
  inputLimits: Partial<DiffPreviewLimits> = {}
): DiffPreview {
  const limits = resolveLimits(inputLimits);
  const before = normalizeText(baseText);
  const after = normalizeText(headText);
  if (before === after) return emptyPreview();

  if (
    before.length <= limits.maxInputChars &&
    after.length <= limits.maxInputChars &&
    countLines(before) <= limits.maxInputLines &&
    countLines(after) <= limits.maxInputLines
  ) {
    const standard = feedStandardPatch(before, after, limits);
    if (standard) return standard;
  }
  return buildLargePreview(before, after, limits);
}

// ---------------------------------------------------------------------------
// Operation results
// ---------------------------------------------------------------------------

export interface ResultFromCommitOptions {
  /** Epoch ms used for non-success results (success uses the commit time). */
  at?: number;
  /** Attempted action for a successful normal commit. */
  action?: "record-all" | "record-note" | "auto-record";
}

/** Maps the core CommitResult into the panel's persistent operation result. */
export function resultFromCommit(
  result: CommitResult,
  options: ResultFromCommitOptions = {}
): RecordPanelOperationResult {
  const at = options.at ?? Date.now();
  if (result.ok) {
    const action: RecordPanelAction =
      result.resolution === "merge"
        ? "resolve-merge"
        : result.resolution === "copy"
          ? "resolve-copy"
          : options.action ?? "record-all";
    const mapped: RecordPanelOperationResult = {
      ok: true,
      action,
      time: result.createdAt,
      notesCommitted: result.notesCommitted.length,
      characters: result.stats.total,
      writePath: result.writePath,
      targetPath: result.targetPath,
      createdTarget: result.createdTarget,
      resolution: result.resolution,
      aiFallbackCount: result.aiFallbackCount,
      aiUsedCount: result.aiUsedCount,
      skippedTargetNotes: [...result.skippedTargetNotes],
      sourcePaths: [...result.notesCommitted]
    };
    if (result.resolution === "copy") mapped.copyPath = result.writePath;
    return mapped;
  }
  if (result.reason === "nothing") {
    return {
      ok: false,
      action: "nothing",
      time: at,
      notesCommitted: 0,
      characters: 0,
      message: result.message
    };
  }
  if (result.reason === "conflict") {
    const mapped: RecordPanelOperationResult = {
      ok: false,
      action: "conflict",
      time: at,
      notesCommitted: 0,
      characters: 0,
      message: result.message
    };
    if (result.conflict?.targetPath) mapped.targetPath = result.conflict.targetPath;
    if (result.skippedTargetNotes?.length) {
      mapped.skippedTargetNotes = [...result.skippedTargetNotes];
    }
    return mapped;
  }
  const mapped: RecordPanelOperationResult = {
    ok: false,
    action: "error",
    time: at,
    notesCommitted: 0,
    characters: 0,
    message: result.message
  };
  if (result.skippedTargetNotes?.length) mapped.skippedTargetNotes = [...result.skippedTargetNotes];
  return mapped;
}

export interface RecordPanelResultLink {
  label: string;
  path: string;
}

export interface RecordPanelResultView {
  tone: "success" | "warning" | "danger" | "neutral";
  kicker: "上次记录" | "上次操作";
  heading: string;
  metaText: string;
  timeText: string;
  detail: string | null;
  writeLabel: string | null;
  writePath: string | null;
  badges: string[];
  skippedText: string | null;
  open: RecordPanelResultLink | null;
  secondaryOpen: RecordPanelResultLink | null;
  showConflictAction: boolean;
}

function skippedTargetText(result: RecordPanelOperationResult): string | null {
  const skipped = result.skippedTargetNotes ?? [];
  if (skipped.length === 0) return null;
  return `已跳过目标笔记自身：${skipped.join("、")}`;
}

/**
 * Derives all copy and link targets for the latest-result card. Failures and
 * conflicts are explicitly rendered as such and never receive a success tone.
 */
export function describePanelResult(
  result: RecordPanelOperationResult,
  now: number
): RecordPanelResultView {
  const timeText = formatResultTime(result.time, now);
  const skippedText = skippedTargetText(result);

  if (result.ok) {
    const isCopy = result.resolution === "copy" || result.action === "resolve-copy";
    let heading = "已记录";
    if (isCopy) heading = "已另存冲突副本";
    else if (result.resolution === "merge" || result.action === "resolve-merge") heading = "已合并记录";
    else if (result.createdTarget) heading = "已创建周期笔记并记录";
    else if (result.action === "auto-record") heading = "自动记录完成";
    else if (result.action === "record-note") heading = "已记录这篇笔记";

    const used = Math.max(0, result.aiUsedCount ?? 0);
    const fallback = Math.max(0, result.aiFallbackCount ?? 0);
    const badges: string[] = [];
    if (used > 0) badges.push(`AI 使用 ${used} 次`);
    if (fallback > 0) badges.push(`本地回退 ${fallback} 次`);
    if (used === 0 && fallback === 0) badges.push("未使用 AI");

    const primaryPath = isCopy ? result.copyPath ?? result.writePath : result.writePath;
    let open: RecordPanelResultLink | null = null;
    if (primaryPath) {
      open = { label: isCopy ? "打开副本笔记" : "打开记录笔记", path: primaryPath };
    }
    let secondaryOpen: RecordPanelResultLink | null = null;
    if (!isCopy && result.copyPath && result.copyPath !== result.writePath) {
      secondaryOpen = { label: "打开副本笔记", path: result.copyPath };
    }

    return {
      tone: "success",
      kicker: "上次记录",
      heading,
      metaText: `${result.notesCommitted} 篇 · ${result.characters} 字`,
      timeText,
      detail: result.message?.trim() || null,
      writeLabel: primaryPath ? (isCopy ? "副本" : "写入") : null,
      writePath: primaryPath ?? null,
      badges,
      skippedText,
      open,
      secondaryOpen,
      showConflictAction: false
    };
  }

  if (result.action === "conflict") {
    return {
      tone: "warning",
      kicker: "上次操作",
      heading: "没有写入：记录笔记有了新改动",
      metaText: "",
      timeText,
      detail: result.message?.trim() || "待记录变更仍已保留，请先处理冲突。",
      writeLabel: null,
      writePath: null,
      badges: [],
      skippedText,
      open: null,
      secondaryOpen: null,
      showConflictAction: true
    };
  }

  if (result.action === "nothing") {
    return {
      tone: "neutral",
      kicker: "上次操作",
      heading: "没有可记录的内容",
      metaText: "",
      timeText,
      detail: result.message?.trim() || "当前没有待记录的变更。",
      writeLabel: null,
      writePath: null,
      badges: [],
      skippedText,
      open: null,
      secondaryOpen: null,
      showConflictAction: false
    };
  }

  const partial = result.notesCommitted > 0;
  const writablePath = partial && result.writePath ? result.writePath : null;
  return {
    tone: partial ? "warning" : "danger",
    kicker: "上次操作",
    heading: partial ? "部分记录未完成" : "没有写入",
    metaText: partial ? `${result.notesCommitted} 篇 · ${result.characters} 字` : "",
    timeText,
    detail:
      result.message?.trim() || "记录未完成，待记录变更仍已保留，请稍后重试。",
    writeLabel: writablePath ? "写入" : null,
    writePath: writablePath,
    badges: [],
    skippedText,
    open: writablePath ? { label: "打开记录笔记", path: writablePath } : null,
    secondaryOpen: null,
    showConflictAction: false
  };
}

/** Chooses the freshest of the host's session result and a local fallback. */
export function pickLatestPanelResult(
  hostResult: RecordPanelOperationResult | null | undefined,
  localResult: RecordPanelOperationResult | null | undefined
): RecordPanelOperationResult | null {
  if (!hostResult) return localResult ?? null;
  if (!localResult) return hostResult;
  return hostResult.time >= localResult.time ? hostResult : localResult;
}
