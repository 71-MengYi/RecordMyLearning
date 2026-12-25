/**
 * Pure helpers for the reading-view record enhancer.
 *
 * This module has no runtime Obsidian or parser imports. It performs a light,
 * structure-only recognition of plugin-generated record lines and a strictly
 * conservative source-to-list mapping. Whenever a line or a whole section is
 * not unambiguous, callers get `null` and leave the rendered DOM untouched.
 */

export type RecordKind = "ai" | "local-fallback" | "local-merge" | "none";

/** Distinguishes the legacy labelled AI summary from the D4 unlabelled form. */
export type RecordSummaryFormat =
  | "ai-legacy"
  | "ai-plain"
  | "local-fallback"
  | "local-merge"
  | "none";

export type RecordSnapshotMode = "none" | "some" | "all";

export interface RecordViewMeta {
  timeStart: string;
  timeEnd: string;
  /** Single time or a ranged time such as `09:12–18:40`. */
  timeLabel: string;
  deleted: boolean;
  sealed: boolean;
  snapshotMode: RecordSnapshotMode;
  /** True when the trailing marker id starts with `merge-`. */
  merged: boolean;
  /** Summary provenance normalised for data attributes. */
  kind: RecordKind;
  summaryFormat: RecordSummaryFormat;
  hasStats: boolean;
  hasRatio: boolean;
  markerId: string;
  markerIndex: number;
}

export interface RecordSourceLine {
  /** Zero-based physical line offset inside the supplied section text. */
  lineOffset: number;
  /** Exact source line without its line terminator. */
  text: string;
  kind: "record" | "other";
  /** Present exactly when kind is `record`. */
  meta: RecordViewMeta | null;
}

export interface RecordListMappingItem {
  /** Zero-based index among the rendered list items in document order. */
  itemIndex: number;
  /** Zero-based line offset inside the section text. */
  lineOffset: number;
  meta: RecordViewMeta;
}

export const RECORD_ITEM_CLASS = "ncl-record-item";

const SEPARATOR = " · ";
const DELETED_FLAG = "（已删除）";
const SNAPSHOT_ALL_FLAG = "（同步前快照）";
const SNAPSHOT_SOME_FLAG = "（含同步前快照）";
const AI_LEGACY_PREFIX = "AI 总结：";

/** Trailing marker, matching the shape emitted by `commitLineMarker`. */
const MARKER_RE = /^(.*) %% ncl:([A-Za-z0-9_-]+):(\d+) %%$/;
const TIME_RE = /^(\d{2}:\d{2})(?:–(\d{2}:\d{2}))? /;
const SUBJECT_RE = /^(~~)?\[\[([^\]|]+)(?:\|([^\]]+))?\]\](~~)?/;
const STATS_RE = /^改 (\d+) 字（\+(\d+) \/ -(\d+) \/ ~(\d+)）/;
const RATIO_RE =
  /^🟨(\d+(?:\.\d+)?)% 🟩(\d+(?:\.\d+)?)% 🟥(\d+(?:\.\d+)?)%(?: <span class="ncl-ratio-bar"[^>]*>(?:<span class="ncl-ratio-seg ncl-ratio-(?:modified|added|removed)" style="width:\d+(?:\.\d+)?%"><\/span>)*<\/span>)?/;
const LOCAL_FALLBACK_RE = /^本地回退（[^）]+）：(.+)$/;
const LOCAL_MERGE_RE = /^本地合并（[^）]+）：(.+)$/;

const FENCE_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const LIST_LINE_RE = /^ {0,3}(?:[-+*](?:[ \t]|$)|\d{1,9}[.)](?:[ \t]|$))/;
const BLOCKQUOTE_RE = /^ {0,3}>/;
const INDENTED_CODE_RE = /^(?: {4}|\t)/;
const HTML_BLOCK_RE = /^ {0,3}</;
const HTML_LIST_TAG_RE = /<(?:ul|ol|li)(?:\s|>|\/)/i;
const FOOTNOTE_DEF_RE = /^ {0,3}\[\^[^\]]+\]:/;
const THEMATIC_BREAK_RE = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;

function isValidClockTime(value: string): boolean {
  const hour = Number(value.slice(0, 2));
  const minute = Number(value.slice(3, 5));
  return hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59;
}

/**
 * Returns `""` when there is nothing after the current part, otherwise the
 * text following a single ` · ` separator. `null` means the remainder is
 * malformed (for example a trailing separator with no content).
 */
function stripOptionalSeparator(rest: string): string | null {
  if (rest.length === 0) return "";
  if (!rest.startsWith(SEPARATOR) || rest.length === SEPARATOR.length) return null;
  return rest.slice(SEPARATOR.length);
}

/** Detects a damaged stats segment so it is not mistaken for a plain AI summary. */
function looksLikeStatsSegment(value: string): boolean {
  return /^改 \d+ 字(?=[（(\s]|$)/.test(value);
}

function isRatioLike(value: string): boolean {
  return value.startsWith("🟨") || value.startsWith("🟩") || value.startsWith("🟥");
}

/**
 * Lightweight recognition of one generated record source line.
 *
 * Supports legacy `AI 总结：` prefixes, the D4 unlabelled AI summary, local
 * fallback/merge labels, deleted/sealed flags, merged markers, ranged times,
 * stats and ratio segments in any combination, and lines without stats, ratio
 * or summary. Anything ambiguous or malformed returns `null`.
 */
export function buildRecordViewMeta(rawLine: string): RecordViewMeta | null {
  if (typeof rawLine !== "string" || rawLine.length === 0) return null;
  if (rawLine.includes("\n") || rawLine.includes("\r")) return null;

  const trimmedRight = rawLine.replace(/[ \t]+$/, "");
  const markerMatch = MARKER_RE.exec(trimmedRight);
  if (!markerMatch) return null;
  const body = markerMatch[1];
  const markerId = markerMatch[2];
  const markerIndexRaw = markerMatch[3];
  if (body === undefined || markerId === undefined || markerIndexRaw === undefined) return null;
  const markerIndex = Number(markerIndexRaw);
  if (!Number.isSafeInteger(markerIndex) || markerIndex < 0) return null;
  const merged = markerId.startsWith("merge-");

  if (!body.startsWith("- ")) return null;
  let rest = body.slice(2);

  const timeMatch = TIME_RE.exec(rest);
  if (!timeMatch) return null;
  const timeStart = timeMatch[1];
  const timeEnd = timeMatch[2] ?? timeStart;
  if (timeStart === undefined || timeEnd === undefined) return null;
  if (!isValidClockTime(timeStart) || !isValidClockTime(timeEnd)) return null;
  const hasRange = timeMatch[2] !== undefined;
  const timeLabel = hasRange ? `${timeStart}–${timeEnd}` : timeStart;
  rest = rest.slice(timeMatch[0].length);

  const subjectMatch = SUBJECT_RE.exec(rest);
  if (!subjectMatch) return null;
  const struckOpen = Boolean(subjectMatch[1]);
  const struckClose = Boolean(subjectMatch[4]);
  const linkTarget = (subjectMatch[2] ?? "").trim();
  if (!linkTarget || struckOpen !== struckClose) return null;
  rest = rest.slice(subjectMatch[0].length);

  let deletedFlag = false;
  let snapshotMode: RecordSnapshotMode = "none";
  if (rest.startsWith(DELETED_FLAG)) {
    deletedFlag = true;
    rest = rest.slice(DELETED_FLAG.length);
  }
  if (rest.startsWith(SNAPSHOT_ALL_FLAG)) {
    snapshotMode = "all";
    rest = rest.slice(SNAPSHOT_ALL_FLAG.length);
  } else if (rest.startsWith(SNAPSHOT_SOME_FLAG)) {
    // Only merged lines produce "（含同步前快照）".
    if (!merged) return null;
    snapshotMode = "some";
    rest = rest.slice(SNAPSHOT_SOME_FLAG.length);
  }
  if (deletedFlag !== struckOpen) return null;
  const deleted = deletedFlag;
  const sealed = snapshotMode !== "none";

  const afterSubject = stripOptionalSeparator(rest);
  if (afterSubject === null) return null;
  rest = afterSubject;

  let hasStats = false;
  const statsMatch = STATS_RE.exec(rest);
  if (statsMatch) {
    const total = Number(statsMatch[1]);
    const added = Number(statsMatch[2]);
    const removed = Number(statsMatch[3]);
    const modified = Number(statsMatch[4]);
    if (![total, added, removed, modified].every((value) => Number.isSafeInteger(value))) {
      return null;
    }
    if (total !== added + removed + modified) return null;
    hasStats = true;
    rest = rest.slice(statsMatch[0].length);
    const afterStats = stripOptionalSeparator(rest);
    if (afterStats === null) return null;
    rest = afterStats;
  } else if (looksLikeStatsSegment(rest)) {
    return null;
  }

  let hasRatio = false;
  if (isRatioLike(rest)) {
    const ratioMatch = RATIO_RE.exec(rest);
    if (!ratioMatch) return null;
    hasRatio = true;
    rest = rest.slice(ratioMatch[0].length);
    const afterRatio = stripOptionalSeparator(rest);
    if (afterRatio === null) return null;
    rest = afterRatio;
  }

  let summaryFormat: RecordSummaryFormat = "none";
  let kind: RecordKind = "none";
  if (rest.length > 0) {
    if (rest.trim().length === 0) return null;
    if (rest.startsWith(AI_LEGACY_PREFIX)) {
      const text = rest.slice(AI_LEGACY_PREFIX.length).trim();
      if (!text) return null;
      summaryFormat = "ai-legacy";
      kind = "ai";
    } else if (rest.startsWith("本地回退")) {
      const match = LOCAL_FALLBACK_RE.exec(rest);
      const text = match?.[1]?.trim() ?? "";
      if (!match || !text) return null;
      summaryFormat = "local-fallback";
      kind = "local-fallback";
    } else if (rest.startsWith("本地合并")) {
      if (!merged) return null;
      const match = LOCAL_MERGE_RE.exec(rest);
      const text = match?.[1]?.trim() ?? "";
      if (!match || !text) return null;
      summaryFormat = "local-merge";
      kind = "local-merge";
    } else {
      // D4: any remaining tail that is not a damaged stats/ratio segment is
      // the unlabelled summary of a successful AI record.
      if (looksLikeStatsSegment(rest) || isRatioLike(rest)) return null;
      summaryFormat = "ai-plain";
      kind = "ai";
    }
  }

  return {
    timeStart,
    timeEnd,
    timeLabel,
    deleted,
    sealed,
    snapshotMode,
    merged,
    kind,
    summaryFormat,
    hasStats,
    hasRatio,
    markerId,
    markerIndex
  };
}

/**
 * Classifies every physical source line in a section. Lines inside fenced code
 * blocks are always `other`; record candidates must start at column zero with
 * `- ` and end with a valid trailing NCL marker.
 */
export function findRecordSourceLines(sectionText: string): RecordSourceLine[] {
  if (typeof sectionText !== "string") return [];
  const text = sectionText.charCodeAt(0) === 0xfeff ? sectionText.slice(1) : sectionText;
  const sourceLines = text.split(/\r\n|\n|\r/);
  const result: RecordSourceLine[] = [];
  let fence: { char: "`" | "~"; length: number } | null = null;

  for (let lineOffset = 0; lineOffset < sourceLines.length; lineOffset += 1) {
    const raw = sourceLines[lineOffset] ?? "";
    const fenceMatch = FENCE_RE.exec(raw);
    if (fence) {
      if (fenceMatch) {
        const marker = fenceMatch[1] ?? "";
        const trailing = fenceMatch[2] ?? "";
        if (
          marker.charAt(0) === fence.char &&
          marker.length >= fence.length &&
          trailing.trim() === ""
        ) {
          fence = null;
        }
      }
      result.push({ lineOffset, text: raw, kind: "other", meta: null });
      continue;
    }
    if (fenceMatch) {
      const marker = fenceMatch[1] ?? "";
      const markerChar = marker.charAt(0) === "~" ? "~" : "`";
      fence = { char: markerChar, length: marker.length };
      result.push({ lineOffset, text: raw, kind: "other", meta: null });
      continue;
    }
    const meta = buildRecordViewMeta(raw);
    if (meta) {
      result.push({ lineOffset, text: raw, kind: "record", meta });
    } else {
      result.push({ lineOffset, text: raw, kind: "other", meta: null });
    }
  }
  return result;
}

/**
 * The mapping is safe only when no source construct in the section could add
 * list items we do not account for (handwritten/ordered/task/nested lists,
 * blockquotes/callouts, code fences or indented code, raw HTML, footnotes) and
 * no NCL marker lives outside a valid record. Ordinary headings/paragraphs do
 * not create list items and are allowed.
 */
function isMappingSafe(lines: readonly RecordSourceLine[]): boolean {
  for (const line of lines) {
    if (line.kind === "record") continue;
    const raw = line.text;
    if (raw.trim() === "") continue;
    if (raw.includes("%% ncl:")) return false;
    if (FENCE_RE.test(raw)) return false;
    if (BLOCKQUOTE_RE.test(raw)) return false;
    if (INDENTED_CODE_RE.test(raw)) return false;
    if (HTML_BLOCK_RE.test(raw)) return false;
    if (HTML_LIST_TAG_RE.test(raw)) return false;
    if (FOOTNOTE_DEF_RE.test(raw)) return false;
    if (THEMATIC_BREAK_RE.test(raw)) return false;
    if (LIST_LINE_RE.test(raw)) return false;
  }
  return true;
}

/**
 * Conservative, all-or-nothing mapping between rendered list items in
 * document order and recognised record source lines.
 *
 * Returns `null` unless:
 * - the section contains at least one valid record line;
 * - every list-like source line is one of those valid records (mixed
 *   handwritten lists, nested/ordered/task lists and damaged record lines make
 *   the whole section ineligible);
 * - the number of rendered items equals the number of record lines.
 *
 * With `renderedItemCount = N` and N valid records, item `i` maps to record
 * `i`. Callers must not partially apply a `null` result.
 */
export function planRecordListMapping(
  sectionText: string,
  renderedItemCount: number
): RecordListMappingItem[] | null {
  if (typeof sectionText !== "string" || !sectionText.includes("%% ncl:")) return null;
  if (!Number.isInteger(renderedItemCount) || renderedItemCount <= 0) return null;
  const lines = findRecordSourceLines(sectionText);
  if (!isMappingSafe(lines)) return null;
  const records = lines.filter(
    (line): line is RecordSourceLine & { kind: "record"; meta: RecordViewMeta } =>
      line.kind === "record" && line.meta !== null
  );
  if (records.length === 0 || records.length !== renderedItemCount) return null;
  return records.map((line, index) => ({
    itemIndex: index,
    lineOffset: line.lineOffset,
    meta: line.meta
  }));
}

/** CSS hooks applied to a reliably matched list item. */
export function buildRecordClassNames(meta: RecordViewMeta): string[] {
  const classes: string[] = [RECORD_ITEM_CLASS, `ncl-record-kind-${meta.kind}`];
  classes.push(meta.summaryFormat === "none" ? "ncl-record-no-summary" : "ncl-record-has-summary");
  classes.push(meta.hasStats ? "ncl-record-has-stats" : "ncl-record-no-stats");
  classes.push(meta.hasRatio ? "ncl-record-has-ratio" : "ncl-record-no-ratio");
  if (meta.deleted) classes.push("ncl-record-deleted");
  if (meta.sealed) classes.push("ncl-record-sealed");
  if (meta.merged) classes.push("ncl-record-merged");
  if (meta.snapshotMode === "some") classes.push("ncl-record-snapshot-some");
  return classes;
}

/** Presentation data attributes applied to a reliably matched list item. */
export function buildRecordDataAttributes(meta: RecordViewMeta): Record<string, string> {
  return {
    "data-ncl-kind": meta.kind,
    "data-ncl-summary-format": meta.summaryFormat,
    "data-ncl-deleted": String(meta.deleted),
    "data-ncl-sealed": String(meta.sealed),
    "data-ncl-merged": String(meta.merged),
    "data-ncl-snapshot": meta.snapshotMode,
    "data-ncl-has-stats": String(meta.hasStats),
    "data-ncl-has-ratio": String(meta.hasRatio),
    "data-ncl-time": meta.timeLabel
  };
}
