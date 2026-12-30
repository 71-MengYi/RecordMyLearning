import { sumStats } from "./diff";
import { detectEol } from "./render";
import type { DiffStats } from "./types";

export type RecordSummaryKind = "ai" | "local-fallback" | "local-merge";

export interface ParsedRecordSummary {
  kind: RecordSummaryKind;
  /** Exact label before the colon, e.g. `AI 总结` or `本地合并（未配置 AI）`. */
  label: string;
  reason?: string;
  text: string;
}

export interface ParsedRecordLine {
  lineIndex: number;
  /** Set by monthly history parsing to the enclosing `## YYYY-MM-DD` day block. */
  dayKey?: string;
  /** Persisted record id when this line came from a compressed monthly store. */
  storedId?: string;
  timeStart: string;
  timeEnd: string;
  linkTarget: string;
  alias?: string;
  deleted: boolean;
  sealed: boolean;
  /**
   * True when the line was produced by the merge command. Merge markers use
   * the reserved `merge-` id prefix; ordinary commit markers are hashes.
   */
  merged: boolean;
  stats?: DiffStats;
  summary?: ParsedRecordSummary;
  markerId: string;
  markerIndex: number;
}

export interface RecordFileLine {
  index: number;
  /** Original bytes of the line, including its EOL. */
  raw: string;
  /** Line content without the EOL. */
  text: string;
  eol: string;
  record?: ParsedRecordLine;
}

export interface RecordGroup {
  /** Normalized link target path (no `.md`, forward slashes). */
  key: string;
  records: ParsedRecordLine[];
}

export interface ParsedRecordFile {
  lines: RecordFileLine[];
  groups: RecordGroup[];
  groupsByKey: Map<string, RecordGroup>;
  recordLines: ParsedRecordLine[];
}

export interface DistinctRecordSummary {
  time: string;
  label: string;
  kind: RecordSummaryKind;
  reason?: string;
  text: string;
}

export interface GroupAggregate {
  recordCount: number;
  timeStart: string;
  timeEnd: string;
  timeLabel: string;
  linkTarget: string;
  alias?: string;
  deletedAll: boolean;
  sealedMode: "none" | "some" | "all";
  stats?: DiffStats;
  distinctSummaries: DistinctRecordSummary[];
}

export interface MergeTransformResult {
  content: string;
  originalRecordLines: number;
  /** Number of record lines that participated in a merged group. */
  mergedSourceLines: number;
  mergedGroups: number;
  removedLines: number;
  resultRecordLines: number;
}

const TIME_PREFIX_RE = /^- (\d{2}:\d{2})(?:–(\d{2}:\d{2}))? (.*)$/;
const TRAILING_MARKER_RE = /^(.*) (%% ncl:([A-Za-z0-9_-]+):(\d+) %%)$/;
const SUBJECT_RE =
  /^(?:~~\[\[([^\]|]+)(?:\|([^\]]+))?\]\]~~|\[\[([^\]|]+)(?:\|([^\]]+))?\]\])((?:（[^）]*）)*)(.*)$/;
const SUBJECT_FLAG_RE = /（[^）]*）/g;
const KNOWN_SUBJECT_FLAGS = new Set(["（已删除）", "（同步前快照）", "（含同步前快照）"]);
const STATS_SEGMENT_RE = /^改 (\d+) 字（\+(\d+) \/ -(\d+) \/ ~(\d+)）\s*$/;
const RATIO_SEGMENT_RE =
  /^🟨\s*\d+(?:\.\d+)?%\s+🟩\s*\d+(?:\.\d+)?%\s+🟥\s*\d+(?:\.\d+)?%(?:\s+<span\b[\s\S]*)?\s*$/;
/** Labels emitted by older versions and by local (non-AI) summary paths. */
const LEGACY_SUMMARY_RE =
  /^(.*?) · (AI 总结|本地回退（[^）]*）|本地合并（[^）]*）)：([\s\S]*)$/;
const LOCAL_LABEL_RE = /^(本地回退（[^）]*）|本地合并（[^）]*）)：([\s\S]*)$/;
const STATS_RE = /(?:^| · )改 (\d+) 字（\+(\d+) \/ -(\d+) \/ ~(\d+)）/;
const AI_SUMMARY_LABEL = "AI 总结";
const LOCAL_FALLBACK_PREFIX = "本地回退（";
const LOCAL_MERGE_PREFIX = "本地合并（";
const MERGE_MARKER_PREFIX = "merge-";

function isValidClock(value: string): boolean {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return false;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  return hours >= 0 && hours <= 23 && minutes >= 0 && minutes <= 59;
}

function statsFromMatch(match: RegExpMatchArray): DiffStats | undefined {
  const added = Number(match[2]);
  const removed = Number(match[3]);
  const modified = Number(match[4]);
  const total = Number(match[1]);
  if (
    Number.isInteger(added) &&
    Number.isInteger(removed) &&
    Number.isInteger(modified) &&
    Number.isInteger(total) &&
    total === added + removed + modified
  ) {
    return { added, removed, modified, total };
  }
  return undefined;
}

function parseSubjectFlags(flags: string): { deleted: boolean; sealed: boolean } | null {
  const tokens: string[] = flags.match(SUBJECT_FLAG_RE) ?? [];
  if (tokens.join("") !== flags) return null;
  for (const token of tokens) {
    if (!KNOWN_SUBJECT_FLAGS.has(token)) return null;
  }
  return {
    deleted: tokens.includes("（已删除）"),
    sealed: tokens.includes("（同步前快照）") || tokens.includes("（含同步前快照）")
  };
}

export function normalizeRecordGroupKey(target: string): string {
  return target.trim().replace(/\\/g, "/").replace(/\.md$/i, "");
}

export function splitLinesKeepEol(raw: string): Array<{ raw: string; text: string; eol: string }> {
  const lines: Array<{ raw: string; text: string; eol: string }> = [];
  let start = 0;
  while (start < raw.length) {
    let cursor = start;
    while (cursor < raw.length && raw[cursor] !== "\n" && raw[cursor] !== "\r") {
      cursor += 1;
    }
    const text = raw.slice(start, cursor);
    let eol = "";
    if (cursor < raw.length) {
      if (raw[cursor] === "\r" && raw[cursor + 1] === "\n") {
        eol = "\r\n";
        cursor += 2;
      } else {
        eol = raw[cursor] === "\r" ? "\r" : "\n";
        cursor += 1;
      }
    }
    lines.push({ raw: raw.slice(start, cursor), text, eol });
    start = cursor;
  }
  return lines;
}

function parseSummary(label: string, rawText: string): ParsedRecordSummary | undefined {
  const text = rawText.trim();
  if (!text) return undefined;
  if (label === AI_SUMMARY_LABEL) {
    return { kind: "ai", label: AI_SUMMARY_LABEL, text };
  }
  if (label.startsWith(LOCAL_FALLBACK_PREFIX) && label.endsWith("）")) {
    return {
      kind: "local-fallback",
      label,
      reason: label.slice(LOCAL_FALLBACK_PREFIX.length, -1),
      text
    };
  }
  if (label.startsWith(LOCAL_MERGE_PREFIX) && label.endsWith("）")) {
    return {
      kind: "local-merge",
      label,
      reason: label.slice(LOCAL_MERGE_PREFIX.length, -1),
      text
    };
  }
  return undefined;
}

/** True when a trailing NCL marker id belongs to a merge-generated record. */
export function isMergeMarkerId(markerId: string): boolean {
  return markerId.startsWith(MERGE_MARKER_PREFIX);
}

/**
 * Parses one plugin-generated record line. Arbitrary user prose, headings and
 * malformed/legacy lines return null so the merge command leaves them intact.
 *
 * Structure (D4): `- HH:mm[–HH:mm] [[source|alias]][flags] [ · stats] [ · ratio]
 * [ · summary] %% ncl:<id>:<index> %%`. The summary tail is classified as:
 * - `本地回退（…）：…` / `本地合并（…）：…` → local summary with label intact;
 * - legacy `AI 总结：…` → AI summary (prefix stripped from `text`);
 * - any other non-empty tail → new-format AI summary written without a prefix.
 * Stats and ratio segments are consumed structurally first, so summaries may
 * contain ` · `, colons and parentheses. Lines that are not plugin records are
 * rejected conservatively: missing/invalid time, unknown subject flags,
 * missing marker, or a labelled summary with an empty body all return null.
 */
export function parseRecordLine(text: string, lineIndex = 0): ParsedRecordLine | null {
  const trimmedRight = text.replace(/[ \t]+$/, "");
  const timeMatch = trimmedRight.match(TIME_PREFIX_RE);
  if (!timeMatch) return null;
  const timeStart = timeMatch[1] as string;
  const timeEnd = (timeMatch[2] as string | undefined) ?? timeStart;
  if (!isValidClock(timeStart) || !isValidClock(timeEnd)) return null;
  const afterTime = timeMatch[3] as string;
  const markerMatch = afterTime.match(TRAILING_MARKER_RE);
  if (!markerMatch) return null;
  const body = markerMatch[1] as string;
  const markerId = markerMatch[3] as string;
  const markerIndex = Number(markerMatch[4]);
  if (!Number.isInteger(markerIndex) || markerIndex < 0) return null;

  const subjectMatch = body.match(SUBJECT_RE);
  if (!subjectMatch) return null;
  const linkTarget = ((subjectMatch[1] ?? subjectMatch[3]) as string).trim();
  const rawAlias = ((subjectMatch[2] ?? subjectMatch[4]) as string | undefined)?.trim();
  const flags = subjectMatch[5] as string;
  const remainder = subjectMatch[6] as string;
  if (!linkTarget) return null;
  if (remainder !== "" && !remainder.startsWith(" · ")) return null;
  const parsedFlags = parseSubjectFlags(flags);
  if (!parsedFlags) return null;

  let stats: DiffStats | undefined;
  let summary: ParsedRecordSummary | undefined;
  if (remainder !== "") {
    // Re-joining the remaining tokens with the exact same separator restores a
    // summary that itself contains ` · ` without losing anything.
    const tokens = remainder.slice(" · ".length).split(" · ");
    let cursor = 0;
    const firstToken = tokens[cursor];
    if (firstToken !== undefined && STATS_SEGMENT_RE.test(firstToken)) {
      stats = statsFromMatch(firstToken.match(STATS_SEGMENT_RE) as RegExpMatchArray);
      cursor += 1;
    }
    const ratioToken = tokens[cursor];
    if (ratioToken !== undefined && RATIO_SEGMENT_RE.test(ratioToken)) {
      cursor += 1;
    }
    const tail = tokens.slice(cursor).join(" · ");
    if (tail.trim()) {
      if (tail.startsWith(`${AI_SUMMARY_LABEL}：`)) {
        // Legacy successful AI summary: internal kind stays AI and the old label
        // is not part of the text.
        const parsedSummary = parseSummary(AI_SUMMARY_LABEL, tail.slice(AI_SUMMARY_LABEL.length + 1));
        if (!parsedSummary) return null;
        summary = parsedSummary;
      } else {
        const localMatch = LOCAL_LABEL_RE.exec(tail);
        if (localMatch) {
          const parsedSummary = parseSummary(localMatch[1] as string, localMatch[2] as string);
          if (!parsedSummary) return null;
          summary = parsedSummary;
        } else {
          const legacyMatch = LEGACY_SUMMARY_RE.exec(tail);
          if (legacyMatch) {
            // Unknown prefix text before an explicit historical label: keep the
            // old tolerant behaviour and recover stats from the prefix if any.
            const parsedSummary = parseSummary(legacyMatch[2] as string, legacyMatch[3] as string);
            if (!parsedSummary) return null;
            summary = parsedSummary;
            if (!stats) {
              const legacyStats = (legacyMatch[1] as string).match(STATS_RE);
              if (legacyStats) stats = statsFromMatch(legacyStats);
            }
          } else {
            // New format: successful AI summaries are plain prose right after
            // the stats/ratio segments (or right after the source link).
            summary = { kind: "ai", label: AI_SUMMARY_LABEL, text: tail.trim() };
          }
        }
      }
    }
  }

  const parsed: ParsedRecordLine = {
    lineIndex,
    timeStart,
    timeEnd,
    linkTarget,
    deleted: parsedFlags.deleted,
    sealed: parsedFlags.sealed,
    merged: isMergeMarkerId(markerId),
    markerId,
    markerIndex
  };
  if (rawAlias) parsed.alias = rawAlias;
  if (stats) parsed.stats = stats;
  if (summary) parsed.summary = summary;
  return parsed;
}

export function parseRecordFile(raw: string): ParsedRecordFile {
  const rawLines = splitLinesKeepEol(raw);
  const lines: RecordFileLine[] = rawLines.map((line, index) => {
    const record = parseRecordLine(line.text, index);
    return record ? { ...line, index, record } : { ...line, index };
  });
  const groups: RecordGroup[] = [];
  const groupsByKey = new Map<string, RecordGroup>();
  const recordLines: ParsedRecordLine[] = [];
  for (const line of lines) {
    const record = line.record;
    if (!record) continue;
    recordLines.push(record);
    const key = normalizeRecordGroupKey(record.linkTarget);
    let group = groupsByKey.get(key);
    if (!group) {
      group = { key, records: [] };
      groupsByKey.set(key, group);
      groups.push(group);
    }
    group.records.push(record);
  }
  return { lines, groups, groupsByKey, recordLines };
}

export function aggregateRecordGroup(group: RecordGroup): GroupAggregate {
  const records = group.records;
  const first = records[0];
  const last = records[records.length - 1];
  if (!first || !last) {
    throw new Error("Cannot aggregate an empty record group");
  }
  const timeStart = first.timeStart;
  const timeEnd = last.timeEnd;
  const timeLabel = timeStart === timeEnd ? timeStart : `${timeStart}–${timeEnd}`;
  const stats = records.every((record) => record.stats)
    ? sumStats(records.map((record) => record.stats as DiffStats))
    : undefined;
  const alias = records.find((record) => record.alias)?.alias;
  const sealedCount = records.filter((record) => record.sealed).length;
  const sealedMode: "none" | "some" | "all" =
    sealedCount === 0 ? "none" : sealedCount === records.length ? "all" : "some";
  const seen = new Set<string>();
  const distinctSummaries: DistinctRecordSummary[] = [];
  for (const record of records) {
    if (!record.summary) continue;
    const text = record.summary.text.trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    const time =
      record.timeStart === record.timeEnd
        ? record.timeStart
        : `${record.timeStart}–${record.timeEnd}`;
    const item: DistinctRecordSummary = {
      time,
      label: record.summary.label,
      kind: record.summary.kind,
      text
    };
    if (record.summary.reason) item.reason = record.summary.reason;
    distinctSummaries.push(item);
  }
  const aggregate: GroupAggregate = {
    recordCount: records.length,
    timeStart,
    timeEnd,
    timeLabel,
    linkTarget: first.linkTarget,
    deletedAll: records.every((record) => record.deleted),
    sealedMode,
    distinctSummaries
  };
  if (alias) aggregate.alias = alias;
  if (stats) aggregate.stats = stats;
  return aggregate;
}

/**
 * Replaces each mergeable group's first record line with its replacement and
 * removes the group's other record lines. Every other line — including user
 * prose, blank lines, trailing newline state, and singleton record lines — is
 * emitted byte-for-byte from the original input.
 */
export function applyRecordGroupMerges(
  raw: string,
  replacements: ReadonlyMap<string, string>
): MergeTransformResult {
  const parsed = parseRecordFile(raw);
  const firstLineByKey = new Map<string, number>();
  let mergedSourceLines = 0;
  for (const group of parsed.groups) {
    if (group.records.length < 2 || !replacements.has(group.key)) continue;
    const first = group.records[0];
    if (!first) continue;
    firstLineByKey.set(group.key, first.lineIndex);
    mergedSourceLines += group.records.length;
  }
  const mergedGroups = firstLineByKey.size;
  const removedLines = mergedSourceLines - mergedGroups;
  if (mergedGroups === 0) {
    return {
      content: raw,
      originalRecordLines: parsed.recordLines.length,
      mergedSourceLines: 0,
      mergedGroups: 0,
      removedLines: 0,
      resultRecordLines: parsed.recordLines.length
    };
  }
  const fallbackEol = detectEol(raw) || "\n";
  const output: string[] = [];
  for (const line of parsed.lines) {
    const record = line.record;
    if (record) {
      const key = normalizeRecordGroupKey(record.linkTarget);
      const firstLine = firstLineByKey.get(key);
      if (firstLine !== undefined) {
        if (line.index === firstLine) {
          const replacement = replacements.get(key) as string;
          output.push(`${replacement.replace(/[\r\n]+$/, "")}${line.eol || fallbackEol}`);
        }
        continue;
      }
    }
    output.push(line.raw);
  }
  return {
    content: output.join(""),
    originalRecordLines: parsed.recordLines.length,
    mergedSourceLines,
    mergedGroups,
    removedLines,
    resultRecordLines: parsed.recordLines.length - removedLines
  };
}
