import type { LedgerSettings } from "../settings-model";
import { linkTargetFromPath } from "./paths";
import { parseDayHeading } from "./monthly-note";
import type { RecordStoreDocument, StoredRecord } from "./record-store";
import {
  normalizeRecordGroupKey,
  parseRecordFile,
  type ParsedRecordFile,
  type ParsedRecordLine,
  type RecordFileLine,
  type RecordGroup
} from "./record-merge";

export const HISTORY_RANGE_MODES = ["week", "month", "year", "all"] as const;
export type HistoryRangeMode = (typeof HISTORY_RANGE_MODES)[number];
export type RecordPeriodKind = "month" | "unknown";

export const HISTORY_WEEKDAY_LABELS = ["一", "二", "三", "四", "五", "六", "日"] as const;
export const DEFAULT_TIMELINE_BATCH_SIZE = 30;

export interface RecordPeriodInfo {
  kind: RecordPeriodKind;
  dateKnown: boolean;
  isConflictCopy: boolean;
  fileName: string;
  baseName: string;
  /** Local-time inclusive start; null for unknown / conflict-copy files. */
  start: Date | null;
  /** Local-time exclusive end; null for unknown / conflict-copy files. */
  endExclusive: Date | null;
  /** Always null for monthly files; day keys live on each parsed record. */
  dateKey: string | null;
  year: number | null;
  month: number | null;
  day: number | null;
  weekday: number | null;
  weekYear: number | null;
  week: number | null;
  quarter: number | null;
  label: string;
}

export interface RawRecordFile {
  path: string;
  raw: string;
  mtime?: number;
  size?: number;
}

export interface ParsedHistoryFile {
  path: string;
  raw: string;
  mtime?: number;
  size?: number;
  isMarkdown: boolean;
  /** True for compressed JSON sync store entries. */
  isStore?: boolean;
  fileName: string;
  period: RecordPeriodInfo;
  parsed: ParsedRecordFile;
  recordLines: ParsedRecordLine[];
  recordCount: number;
}

export interface HistoryFileInputLike {
  path: string;
  raw?: string;
  mtime?: number;
  size?: number;
  period?: RecordPeriodInfo;
  parsed?: ParsedRecordFile;
  recordLines?: ParsedRecordLine[];
  recordCount?: number;
  isMarkdown?: boolean;
  isStore?: boolean;
  fileName?: string;
}

export type RecordStatusFilter = "deleted" | "merged" | "sealed";

export interface RecordHistoryFilters {
  statuses: RecordStatusFilter[];
  sourceNoteKey: string | null;
  search: string;
  dayKey: string | null;
}

export const DEFAULT_RECORD_HISTORY_FILTERS: Readonly<RecordHistoryFilters> = {
  statuses: [],
  sourceNoteKey: null,
  search: "",
  dayKey: null
};

export const ALL_RECORD_STATUSES: readonly RecordStatusFilter[] = ["deleted", "merged", "sealed"];

export interface RecordTimelineItem {
  id: string;
  targetPath: string;
  fileName: string;
  lineIndex: number;
  record: ParsedRecordLine;
  /** Persisted record id in the compressed monthly store, or null for legacy Markdown. */
  storedRecordId: string | null;
  periodInfo: RecordPeriodInfo;
  /** The `## YYYY-MM-DD` day block this record belongs to. */
  dateKey: string | null;
  isMerged: boolean;
  normalizedSourceKey: string;
  sourceDisplayName: string;
  /** Lower-cased literal search corpus for this item. */
  searchText: string;
}

export interface RecordTimelineGroup {
  groupKey: string;
  targetPath: string;
  fileName: string;
  /** Day block key (`YYYY-MM-DD`) represented by this group. */
  dayKey?: string | null;
  displayLabel: string;
  dateKnown: boolean;
  isConflictCopy: boolean;
  periodInfo: RecordPeriodInfo;
  records: RecordTimelineItem[];
  /** Total number of records in this group after filtering (even when the display slice is partial). */
  recordCount: number;
  /** Number of records from this group actually included in the display slice. */
  shownCount: number;
}

export interface RecordHistoryStats {
  recordCount: number;
  noteCount: number;
  netCharacters: number;
  missingStatsCount: number;
  deletedCount: number;
  sealedCount: number;
  mergedCount: number;
}

export interface RecordSourceRank {
  key: string;
  displayName: string;
  target: string;
  count: number;
}

export interface TimelineDisplaySlice {
  groups: RecordTimelineGroup[];
  items: RecordTimelineItem[];
  shownCount: number;
  totalCount: number;
  hasMore: boolean;
  remainingCount: number;
}

export interface RecordTimelineOptions {
  settings?: Pick<LedgerSettings, "destinationRoot">;
  /** Explicit root override; when both root and settings are absent files are not root-filtered. */
  root?: string;
  mode: HistoryRangeMode;
  anchor: Date;
  today: Date;
  filters?: Partial<RecordHistoryFilters> | null;
  limit?: number;
}

export interface RecordTimelineModel {
  mode: HistoryRangeMode;
  anchor: Date;
  today: Date;
  range: HistoryRange;
  rangeLabel: string;
  filters: RecordHistoryFilters;
  hasActiveFilters: boolean;
  activityCounts: Map<string, number>;
  activityTotals: { total: number; activeDays: number };
  groups: RecordTimelineGroup[];
  items: RecordTimelineItem[];
  /** Unfiltered timeline items in the selected range (used by AI review motto). */
  scopeItems: RecordTimelineItem[];
  visibleGroups: RecordTimelineGroup[];
  visibleItems: RecordTimelineItem[];
  stats: RecordHistoryStats;
  /** Unfiltered stats for the selected range. */
  scopeStats: RecordHistoryStats;
  shownCount: number;
  totalFilteredCount: number;
  hasMore: boolean;
  remainingCount: number;
  sourceRanking: RecordSourceRank[];
  selectedSource: RecordSourceRank | null;
  rootRecordCount: number;
  scopeCount: number;
  scopeDayRecordCount: number;
  scopeNonDayRecordCount: number;
  hasNonDayRecordFiles: boolean;
  scopeDayFilesWithRecords: number;
  filesInRootWithRecords: number;
  unknownDateFileCount: number;
  conflictCopyFileCount: number;
  unrecognizedAndCopyFileCount: number;
  scopeUnknownOrCopyRecordCount: number;
}

export interface HistoryRange {
  mode: HistoryRangeMode;
  start: Date | null;
  endExclusive: Date | null;
  label: string;
}

export type ActivityLevel = 0 | 1 | 2 | 3 | 4;

export interface ActivityCell {
  dateKey: string | null;
  /** 0 = Monday ... 6 = Sunday. For padding cells this is the column index. */
  weekday: number;
  dayOfMonth: number | null;
  year: number | null;
  /** 1-12. */
  month: number | null;
  count: number;
  level: ActivityLevel;
  isToday: boolean;
  isPadding: boolean;
}

export interface WeekActivity {
  startKey: string;
  endKey: string;
  label: string;
  days: ActivityCell[];
  cells: ActivityCell[];
  total: number;
  activeDays: number;
  max: number;
}

export interface MonthActivity {
  year: number;
  month: number;
  label: string;
  rows: number;
  leadingPadding: number;
  trailingPadding: number;
  cells: ActivityCell[];
  weeks: ActivityCell[][];
  days: ActivityCell[];
  total: number;
  activeDays: number;
  /** Normalisation denominator used for the cell levels. */
  max: number;
}

export interface YearActivity {
  year: number;
  label: string;
  months: MonthActivity[];
  total: number;
  activeDays: number;
  max: number;
}

// ---------------------------------------------------------------------------
// Local-time date helpers
// ---------------------------------------------------------------------------

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function daysInLocalMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

export function formatLocalDateKey(date: Date): string {
  const year = String(date.getFullYear()).padStart(4, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function startOfLocalDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

export function addLocalDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

/** 0 = Monday ... 6 = Sunday. */
export function weekdayIndexMonday(date: Date): number {
  return (date.getDay() + 6) % 7;
}

export function getWeekStart(date: Date): Date {
  const start = startOfLocalDay(date);
  return addLocalDays(start, -weekdayIndexMonday(start));
}

function isValidCivilYear(year: number): boolean {
  return Number.isInteger(year) && year >= 1000 && year <= 9999;
}

function isValidCivilDate(year: number, month: number, day: number): boolean {
  if (!isValidCivilYear(year) || month < 1 || month > 12 || day < 1) return false;
  if (day > daysInLocalMonth(year, month)) return false;
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

const DAY_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Parses a `YYYY-MM-DD` key as a local civil date (midnight); invalid keys return null. */
function parseLocalDayKey(dayKey: string): Date | null {
  const match = DAY_KEY_RE.exec(dayKey);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!isValidCivilDate(year, month, day)) return null;
  return new Date(year, month - 1, day);
}

// ---------------------------------------------------------------------------
// File names, periods and ranges
// ---------------------------------------------------------------------------

/** Fixed monthly record file directly inside the record root: `YYYY-MM.md`. */
export const MONTHLY_RECORD_FILE_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])\.md$/;
export const MONTHLY_RECORD_STORE_PATTERN =
  /^(\d{4})-(0[1-9]|1[0-2])\.ncl\.json\.gz$/;

export function parseMonthlyRecordFileName(
  fileName: string
): { year: number; month: number } | null {
  const match =
    MONTHLY_RECORD_FILE_PATTERN.exec(fileName) ??
    MONTHLY_RECORD_STORE_PATTERN.exec(fileName);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (!isValidCivilYear(year) || month < 1 || month > 12) return null;
  return { year, month };
}

export function isMonthlyRecordFileName(fileName: string): boolean {
  return parseMonthlyRecordFileName(fileName) !== null;
}

export function isMarkdownPath(path: string): boolean {
  return /\.md$/i.test(path.trim());
}

export function normalizeHistoryPath(input: string): string {
  return input
    .replace(/\\/g, "/")
    .trim()
    .replace(/\/{2,}/g, "/")
    .replace(/^\.\//, "")
    .replace(/^\/+|\/+$/g, "");
}

export function normalizeHistoryRoot(input: string): string | null {
  if (typeof input !== "string") return null;
  const normalized = normalizeHistoryPath(input);
  if (!normalized) return null;
  if (/^[a-zA-Z]:/.test(normalized)) return null;
  const segments = normalized.split("/");
  if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) {
    return null;
  }
  return normalized;
}

export function isMarkdownInRecordRoot(path: string, root: string): boolean {
  if (!isMarkdownPath(path)) return false;
  const normalizedRoot = normalizeHistoryRoot(root);
  if (!normalizedRoot) return false;
  const normalizedPath = normalizeHistoryPath(path);
  return (
    normalizedPath.length > normalizedRoot.length + 1 &&
    normalizedPath.startsWith(`${normalizedRoot}/`)
  );
}

/**
 * True only for a supported monthly record file that sits directly inside the
 * record root (`<root>/YYYY-MM.md`). Legacy period files, nested files and
 * conflict copies are ignored by the history model and must not be read.
 */
export function isMonthlyRecordInRoot(path: string, root: string): boolean {
  const normalizedRoot = normalizeHistoryRoot(root);
  if (!normalizedRoot) return false;
  const normalizedPath = normalizeHistoryPath(path);
  const slash = normalizedPath.lastIndexOf("/");
  const fileName = slash >= 0 ? normalizedPath.slice(slash + 1) : normalizedPath;
  if (!isMonthlyRecordFileName(fileName)) return false;
  return normalizedPath === `${normalizedRoot}/${fileName}`;
}

export function isConflictCopyFileName(name: string): boolean {
  return name.includes(".冲突副本-") || name.includes(".sync-conflict-");
}

export function parseRecordPeriod(pathOrName: string): RecordPeriodInfo {
  const normalized = normalizeHistoryPath(pathOrName);
  const fileName = normalized.split("/").pop() ?? normalized;
  const baseName = fileName
    .replace(/\.ncl\.json\.gz$/i, "")
    .replace(/\.md$/i, "");
  const isConflictCopy = isConflictCopyFileName(fileName);
  const unknown = (): RecordPeriodInfo => ({
    kind: "unknown",
    dateKnown: false,
    isConflictCopy,
    fileName,
    baseName,
    start: null,
    endExclusive: null,
    dateKey: null,
    year: null,
    month: null,
    day: null,
    weekday: null,
    weekYear: null,
    week: null,
    quarter: null,
    label: baseName
  });
  if (isConflictCopy) return unknown();

  const monthly = parseMonthlyRecordFileName(fileName);
  if (!monthly) return unknown();
  const { year, month } = monthly;
  return {
    kind: "month",
    dateKnown: true,
    isConflictCopy: false,
    fileName,
    baseName,
    start: new Date(year, month - 1, 1),
    endExclusive: new Date(year, month, 1),
    dateKey: null,
    year,
    month,
    day: null,
    weekday: null,
    weekYear: null,
    week: null,
    quarter: null,
    label: `${year} 年 ${month} 月`
  };
}

export function createHistoryRange(mode: HistoryRangeMode, anchor: Date): HistoryRange {
  if (mode === "week") {
    const start = getWeekStart(anchor);
    return {
      mode,
      start,
      endExclusive: addLocalDays(start, 7),
      label: `${formatLocalDateKey(start)} – ${formatLocalDateKey(addLocalDays(start, 6))}`
    };
  }
  if (mode === "month") {
    const year = anchor.getFullYear();
    const month = anchor.getMonth() + 1;
    return {
      mode,
      start: new Date(year, month - 1, 1),
      endExclusive: new Date(year, month, 1),
      label: `${year} 年 ${month} 月`
    };
  }
  if (mode === "year") {
    const year = anchor.getFullYear();
    return {
      mode,
      start: new Date(year, 0, 1),
      endExclusive: new Date(year + 1, 0, 1),
      label: `${year} 年`
    };
  }
  return { mode: "all", start: null, endExclusive: null, label: "全部时间" };
}

export function stepHistoryAnchor(mode: HistoryRangeMode, anchor: Date, delta: number): Date {
  if (mode === "week") return addLocalDays(getWeekStart(anchor), delta * 7);
  if (mode === "month") {
    return new Date(anchor.getFullYear(), anchor.getMonth() + delta, 1);
  }
  if (mode === "year") return new Date(anchor.getFullYear() + delta, 0, 1);
  return startOfLocalDay(anchor);
}

export function isRangeIntersecting(range: HistoryRange, period: RecordPeriodInfo): boolean {
  if (range.start === null || range.endExclusive === null) return true;
  if (period.start === null || period.endExclusive === null) return false;
  return range.start.getTime() < period.endExclusive.getTime() &&
    period.start.getTime() < range.endExclusive.getTime();
}

export function periodMatchesRange(
  period: RecordPeriodInfo,
  mode: HistoryRangeMode,
  anchor: Date
): boolean {
  if (mode === "all") return true;
  if (!period.dateKnown || period.isConflictCopy) return false;
  return isRangeIntersecting(createHistoryRange(mode, anchor), period);
}

// ---------------------------------------------------------------------------
// Parsing and activity counts
// ---------------------------------------------------------------------------

const HISTORY_ATX_HEADING_RE = /^\uFEFF?#{1,6}(?:\s+|$)/;

/**
 * Parses a day heading line using the shared fixed `## YYYY-MM-DD` grammar
 * from `monthly-note` (leading BOM and loose trailing whitespace accepted;
 * trailing annotations, other heading levels, leading indentation or invalid
 * civil dates are rejected).
 */
export function parseHistoryDayHeading(line: string): string | null {
  return parseDayHeading(line);
}

function isAtxHeading(line: string): boolean {
  return HISTORY_ATX_HEADING_RE.test(line);
}

function monthPrefixOf(period: RecordPeriodInfo): string | null {
  if (period.kind !== "month" || !period.dateKnown || period.isConflictCopy) return null;
  if (period.year === null || period.month === null) return null;
  return `${String(period.year).padStart(4, "0")}-${String(period.month).padStart(2, "0")}`;
}

function buildFilteredParsedFile(
  base: ParsedRecordFile,
  datedRecords: ReadonlyMap<number, ParsedRecordLine>
): ParsedRecordFile {
  const lines: RecordFileLine[] = base.lines.map((line) => {
    const record = datedRecords.get(line.index);
    if (record) {
      return { index: line.index, raw: line.raw, text: line.text, eol: line.eol, record };
    }
    return { index: line.index, raw: line.raw, text: line.text, eol: line.eol };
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

export function parseHistoryFile(input: RawRecordFile): ParsedHistoryFile {
  const path = normalizeHistoryPath(input.path);
  const fileName = path.split("/").pop() ?? path;
  const period = parseRecordPeriod(path);
  const raw = typeof input.raw === "string" ? input.raw : "";
  const base = parseRecordFile(raw);
  const datedRecords = new Map<number, ParsedRecordLine>();
  const monthPrefix = monthPrefixOf(period);
  if (monthPrefix !== null) {
    let currentDayKey: string | null = null;
    for (const fileLine of base.lines) {
      const headingDay = parseHistoryDayHeading(fileLine.text);
      if (headingDay !== null) {
        // Only day headings belonging to the file's own month open a block;
        // headings for other months close the previous block.
        currentDayKey = headingDay.startsWith(`${monthPrefix}-`) ? headingDay : null;
        continue;
      }
      if (isAtxHeading(fileLine.text)) {
        currentDayKey = null;
        continue;
      }
      if (currentDayKey !== null && fileLine.record) {
        datedRecords.set(fileLine.index, { ...fileLine.record, dayKey: currentDayKey });
      }
    }
  }
  const parsed = buildFilteredParsedFile(base, datedRecords);
  const entry: ParsedHistoryFile = {
    path,
    raw,
    isMarkdown: isMarkdownPath(path),
    fileName,
    period,
    parsed,
    recordLines: parsed.recordLines,
    recordCount: parsed.recordLines.length
  };
  if (typeof input.mtime === "number") entry.mtime = input.mtime;
  if (typeof input.size === "number") entry.size = input.size;
  return entry;
}

function storedSummaryToParsed(
  record: StoredRecord
): ParsedRecordLine["summary"] {
  const summary = record.summary;
  if (!summary) return undefined;
  if (summary.source === "ai") {
    return { kind: "ai", label: "AI 总结", text: summary.text };
  }
  const label = summary.label || "本地回退";
  const localMerge = label.startsWith("本地合并");
  const reasonMatch = /^[^（]*（([^）]*)）/.exec(label);
  const parsed: NonNullable<ParsedRecordLine["summary"]> = {
    kind: localMerge ? "local-merge" : "local-fallback",
    label,
    text: summary.text
  };
  if (reasonMatch?.[1]) parsed.reason = reasonMatch[1];
  return parsed;
}

function storedRecordToParsed(record: StoredRecord, index: number): ParsedRecordLine {
  const linkTarget = linkTargetFromPath(record.sourcePath);
  const defaultName = displayNameFromLinkTarget(linkTarget);
  const parsed: ParsedRecordLine = {
    lineIndex: index,
    dayKey: record.dayKey,
    storedId: record.id,
    timeStart: record.timeStart,
    timeEnd: record.timeEnd,
    linkTarget,
    deleted: record.deleted,
    sealed: record.sealedMode !== "none",
    merged: record.merged || record.markerId.startsWith("merge-"),
    markerId: record.markerId,
    markerIndex: record.markerIndex
  };
  if (record.sourceName && record.sourceName !== defaultName) {
    parsed.alias = record.sourceName;
  }
  if (record.stats) parsed.stats = { ...record.stats };
  const summary = storedSummaryToParsed(record);
  if (summary) parsed.summary = summary;
  return parsed;
}

/** Builds the same history model view from a compressed monthly store. */
export function parseHistoryStore(
  path: string,
  doc: RecordStoreDocument
): ParsedHistoryFile {
  const normalizedPath = normalizeHistoryPath(path);
  const fileName = normalizedPath.split("/").pop() ?? normalizedPath;
  const period = parseRecordPeriod(normalizedPath);
  const recordLines = doc.records.map((record, index) =>
    storedRecordToParsed(record, index)
  );
  const groups: RecordGroup[] = [];
  const groupsByKey = new Map<string, RecordGroup>();
  for (const record of recordLines) {
    const key = normalizeRecordGroupKey(record.linkTarget);
    let group = groupsByKey.get(key);
    if (!group) {
      group = { key, records: [] };
      groupsByKey.set(key, group);
      groups.push(group);
    }
    group.records.push(record);
  }
  const parsed: ParsedRecordFile = {
    lines: [],
    groups,
    groupsByKey,
    recordLines
  };
  return {
    path: normalizedPath,
    raw: "",
    isMarkdown: false,
    isStore: true,
    fileName,
    period,
    parsed,
    recordLines,
    recordCount: recordLines.length
  };
}

function isParsedHistoryFile(value: HistoryFileInputLike): value is ParsedHistoryFile {
  return (
    Boolean(value.parsed) &&
    Boolean(value.period) &&
    Array.isArray(value.recordLines) &&
    typeof value.raw === "string" &&
    typeof value.recordCount === "number" &&
    typeof value.isMarkdown === "boolean"
  );
}

function ensureParsedHistoryFile(input: HistoryFileInputLike): ParsedHistoryFile {
  if (isParsedHistoryFile(input)) return input;
  return parseHistoryFile({
    path: input.path,
    raw: typeof input.raw === "string" ? input.raw : "",
    mtime: input.mtime,
    size: input.size
  });
}

export function buildActivityCounts(
  files: ReadonlyArray<HistoryFileInputLike>,
  year?: number
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const input of files) {
    const entry = ensureParsedHistoryFile(input);
    if (!entry.isMarkdown && entry.isStore !== true) continue;
    if (entry.period.kind !== "month" || entry.period.isConflictCopy) continue;
    for (const record of entry.recordLines) {
      const dayKey = record.dayKey;
      if (typeof dayKey !== "string") continue;
      const date = parseLocalDayKey(dayKey);
      if (!date) continue;
      if (year !== undefined && date.getFullYear() !== year) continue;
      counts.set(dayKey, (counts.get(dayKey) ?? 0) + 1);
    }
  }
  return counts;
}

// ---------------------------------------------------------------------------
// Calendar grids
// ---------------------------------------------------------------------------

export function activityLevel(value: number, max: number): ActivityLevel {
  if (!Number.isFinite(value) || !Number.isFinite(max) || value <= 0 || max <= 0) return 0;
  const level = Math.ceil((value / max) * 4);
  if (level <= 0) return 0;
  if (level >= 4) return 4;
  return level as ActivityLevel;
}

function safeCount(counts: ReadonlyMap<string, number>, key: string): number {
  const value = counts.get(key);
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

export function buildWeekActivity(
  anchor: Date,
  counts: ReadonlyMap<string, number>,
  today: Date
): WeekActivity {
  const start = getWeekStart(anchor);
  const todayKey = formatLocalDateKey(today);
  const rawDays: Array<{ date: Date; key: string; count: number }> = [];
  for (let index = 0; index < 7; index += 1) {
    const date = addLocalDays(start, index);
    const key = formatLocalDateKey(date);
    rawDays.push({ date, key, count: safeCount(counts, key) });
  }
  const max = rawDays.reduce((highest, day) => Math.max(highest, day.count), 0);
  const days: ActivityCell[] = rawDays.map((day, index) => ({
    dateKey: day.key,
    weekday: index,
    dayOfMonth: day.date.getDate(),
    year: day.date.getFullYear(),
    month: day.date.getMonth() + 1,
    count: day.count,
    level: activityLevel(day.count, max),
    isToday: day.key === todayKey,
    isPadding: false
  }));
  const endKey = formatLocalDateKey(addLocalDays(start, 6));
  const startKey = formatLocalDateKey(start);
  return {
    startKey,
    endKey,
    label: `${startKey} – ${endKey}`,
    days,
    cells: days,
    total: days.reduce((sum, day) => sum + day.count, 0),
    activeDays: days.filter((day) => day.count > 0).length,
    max
  };
}

function buildMonthGrid(
  year: number,
  month: number,
  counts: ReadonlyMap<string, number>,
  todayKey: string,
  max: number
): MonthActivity {
  const first = new Date(year, month - 1, 1);
  const leadingPadding = weekdayIndexMonday(first);
  const dayCount = daysInLocalMonth(year, month);
  const rows = Math.ceil((leadingPadding + dayCount) / 7);
  const trailingPadding = rows * 7 - leadingPadding - dayCount;
  const cells: ActivityCell[] = [];
  let total = 0;
  let activeDays = 0;
  for (let index = 0; index < rows * 7; index += 1) {
    const weekday = index % 7;
    const dayOfMonth = index - leadingPadding + 1;
    if (dayOfMonth < 1 || dayOfMonth > dayCount) {
      cells.push({
        dateKey: null,
        weekday,
        dayOfMonth: null,
        year: null,
        month: null,
        count: 0,
        level: 0,
        isToday: false,
        isPadding: true
      });
      continue;
    }
    const date = new Date(year, month - 1, dayOfMonth);
    const dateKey = formatLocalDateKey(date);
    const count = safeCount(counts, dateKey);
    total += count;
    if (count > 0) activeDays += 1;
    cells.push({
      dateKey,
      weekday,
      dayOfMonth,
      year,
      month,
      count,
      level: activityLevel(count, max),
      isToday: dateKey === todayKey,
      isPadding: false
    });
  }
  const weeks: ActivityCell[][] = [];
  for (let row = 0; row < rows; row += 1) {
    weeks.push(cells.slice(row * 7, row * 7 + 7));
  }
  return {
    year,
    month,
    label: `${year} 年 ${month} 月`,
    rows,
    leadingPadding,
    trailingPadding,
    cells,
    weeks,
    days: cells.filter((cell) => !cell.isPadding),
    total,
    activeDays,
    max
  };
}

export function buildMonthActivity(
  year: number,
  month: number,
  counts: ReadonlyMap<string, number>,
  today: Date
): MonthActivity {
  const todayKey = formatLocalDateKey(today);
  const dayCount = daysInLocalMonth(year, month);
  let max = 0;
  for (let day = 1; day <= dayCount; day += 1) {
    const key = formatLocalDateKey(new Date(year, month - 1, day));
    max = Math.max(max, safeCount(counts, key));
  }
  return buildMonthGrid(year, month, counts, todayKey, max);
}

export function buildYearActivity(
  year: number,
  counts: ReadonlyMap<string, number>,
  today: Date
): YearActivity {
  const todayKey = formatLocalDateKey(today);
  let max = 0;
  for (let month = 1; month <= 12; month += 1) {
    const dayCount = daysInLocalMonth(year, month);
    for (let day = 1; day <= dayCount; day += 1) {
      const key = formatLocalDateKey(new Date(year, month - 1, day));
      max = Math.max(max, safeCount(counts, key));
    }
  }
  const months: MonthActivity[] = [];
  for (let month = 1; month <= 12; month += 1) {
    months.push(buildMonthGrid(year, month, counts, todayKey, max));
  }
  return {
    year,
    label: `${year} 年`,
    months,
    total: months.reduce((sum, item) => sum + item.total, 0),
    activeDays: months.reduce((sum, item) => sum + item.activeDays, 0),
    max
  };
}

export function pickDefaultMonthAnchor(
  filesOrCounts: ReadonlyArray<HistoryFileInputLike> | ReadonlyMap<string, number>,
  today: Date
): Date {
  const counts: ReadonlyMap<string, number> = Array.isArray(filesOrCounts)
    ? buildActivityCounts(filesOrCounts as ReadonlyArray<HistoryFileInputLike>)
    : (filesOrCounts as ReadonlyMap<string, number>);
  const todayKey = formatLocalDateKey(today);
  const currentMonthKey = todayKey.slice(0, 7);
  const currentMonthPrefix = `${currentMonthKey}-`;
  for (const [key, value] of counts) {
    if (value > 0 && key.startsWith(currentMonthPrefix)) {
      return new Date(today.getFullYear(), today.getMonth(), 1);
    }
  }
  let latestKey: string | null = null;
  for (const [key, value] of counts) {
    if (value <= 0) continue;
    if (key > todayKey) continue;
    if (latestKey === null || key > latestKey) latestKey = key;
  }
  if (latestKey === null) {
    for (const [key, value] of counts) {
      if (value <= 0) continue;
      if (latestKey === null || key > latestKey) latestKey = key;
    }
  }
  if (latestKey) {
    const year = Number(latestKey.slice(0, 4));
    const month = Number(latestKey.slice(5, 7));
    if (Number.isInteger(year) && Number.isInteger(month) && month >= 1 && month <= 12) {
      return new Date(year, month - 1, 1);
    }
  }
  return new Date(today.getFullYear(), today.getMonth(), 1);
}

// ---------------------------------------------------------------------------
// Record helpers, filters, stats and source ranking
// ---------------------------------------------------------------------------

export function isMergedRecord(record: ParsedRecordLine): boolean {
  if (record.markerId.startsWith("merge-")) return true;
  return (record as ParsedRecordLine & { merged?: boolean }).merged === true;
}

export function displayNameFromLinkTarget(linkTarget: string): string {
  const key = normalizeRecordGroupKey(linkTarget);
  const last = key.split("/").pop() ?? key;
  return last || linkTarget;
}

export function normalizedSourceDisplayName(record: ParsedRecordLine): string {
  const alias = typeof record.alias === "string" ? record.alias.trim() : "";
  return alias || displayNameFromLinkTarget(record.linkTarget);
}

export function normalizeHistoryFilters(
  input?: Partial<RecordHistoryFilters> | null
): RecordHistoryFilters {
  const raw = input ?? {};
  const statusesRaw = Array.isArray(raw.statuses) ? raw.statuses : [];
  const statuses: RecordStatusFilter[] = [];
  for (const status of statusesRaw) {
    if (status === "deleted" || status === "merged" || status === "sealed") {
      if (!statuses.includes(status)) statuses.push(status);
    }
  }
  const sourceKeyRaw = typeof raw.sourceNoteKey === "string" ? raw.sourceNoteKey.trim() : "";
  const sourceNoteKey = sourceKeyRaw ? normalizeRecordGroupKey(sourceKeyRaw) : null;
  const search = typeof raw.search === "string" ? raw.search : "";
  const dayRaw = typeof raw.dayKey === "string" ? raw.dayKey.trim() : "";
  return {
    statuses,
    sourceNoteKey: sourceNoteKey || null,
    search,
    dayKey: dayRaw || null
  };
}

export function hasActiveHistoryFilters(filters: RecordHistoryFilters): boolean {
  return (
    filters.statuses.length > 0 ||
    filters.sourceNoteKey !== null ||
    filters.search.trim().length > 0 ||
    filters.dayKey !== null
  );
}

function hasValidSummary(record: ParsedRecordLine): boolean {
  const summary = record.summary;
  return Boolean(
    summary &&
      typeof summary.text === "string" &&
      summary.text.trim().length > 0 &&
      typeof summary.kind === "string"
  );
}

export function matchesHistoryFilters(
  item: RecordTimelineItem,
  filters: RecordHistoryFilters
): boolean {
  if (filters.dayKey !== null && item.dateKey !== filters.dayKey) return false;

  if (filters.statuses.length > 0) {
    const statusMatches = filters.statuses.some((status) => {
      if (status === "deleted") return item.record.deleted;
      if (status === "sealed") return item.record.sealed;
      return item.isMerged;
    });
    if (!statusMatches) return false;
  }

  if (filters.sourceNoteKey !== null) {
    if (item.normalizedSourceKey !== filters.sourceNoteKey) return false;
  }

  const query = filters.search.trim().toLowerCase();
  if (query && !item.searchText.includes(query)) return false;
  return true;
}

export function computeRecordStats(items: readonly RecordTimelineItem[]): RecordHistoryStats {
  const noteKeys = new Set<string>();
  let netCharacters = 0;
  let missingStatsCount = 0;
  let deletedCount = 0;
  let sealedCount = 0;
  let mergedCount = 0;
  for (const item of items) {
    const record = item.record;
    noteKeys.add(item.normalizedSourceKey);
    const stats = record.stats;
    if (stats && typeof stats.total === "number" && Number.isFinite(stats.total)) {
      netCharacters += stats.total;
    } else {
      missingStatsCount += 1;
    }
    if (record.deleted) deletedCount += 1;
    if (record.sealed) sealedCount += 1;
    if (item.isMerged) mergedCount += 1;
  }
  return {
    recordCount: items.length,
    noteCount: noteKeys.size,
    netCharacters,
    missingStatsCount,
    deletedCount,
    sealedCount,
    mergedCount
  };
}

export function buildSourceRanking(
  items: readonly RecordTimelineItem[],
  limit = 5
): RecordSourceRank[] {
  interface Accumulator {
    key: string;
    target: string;
    displayName: string;
    hasAlias: boolean;
    count: number;
  }
  const map = new Map<string, Accumulator>();
  for (const item of items) {
    const record = item.record;
    const key = item.normalizedSourceKey;
    const alias = typeof record.alias === "string" ? record.alias.trim() : "";
    let current = map.get(key);
    if (!current) {
      current = {
        key,
        target: record.linkTarget,
        displayName: alias || displayNameFromLinkTarget(record.linkTarget),
        hasAlias: Boolean(alias),
        count: 0
      };
      map.set(key, current);
    } else if (!current.hasAlias && alias) {
      current.displayName = alias;
      current.hasAlias = true;
    }
    current.count += 1;
  }
  const all = [...map.values()].sort(
    (a, b) => b.count - a.count || a.key.localeCompare(b.key)
  );
  const safeLimit = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 5;
  return all.slice(0, safeLimit).map(({ key, displayName, target, count }) => ({
    key,
    displayName,
    target,
    count
  }));
}

// ---------------------------------------------------------------------------
// Timeline construction and batching
// ---------------------------------------------------------------------------

export function flattenTimeline(groups: readonly RecordTimelineGroup[]): RecordTimelineItem[] {
  const items: RecordTimelineItem[] = [];
  for (const group of groups) {
    for (const item of group.records) items.push(item);
  }
  return items;
}

function normalizeLimit(limit: number | undefined): number {
  if (typeof limit !== "number" || !Number.isFinite(limit)) return DEFAULT_TIMELINE_BATCH_SIZE;
  return Math.max(0, Math.floor(limit));
}

export function initialBatchCount(
  groups: readonly RecordTimelineGroup[],
  limit = DEFAULT_TIMELINE_BATCH_SIZE
): number {
  const total = groups.reduce((sum, group) => sum + group.records.length, 0);
  return Math.min(total, normalizeLimit(limit));
}

export function sliceTimelineForDisplay(
  groups: readonly RecordTimelineGroup[],
  limit = DEFAULT_TIMELINE_BATCH_SIZE
): TimelineDisplaySlice {
  const budget = normalizeLimit(limit);
  const totalCount = groups.reduce((sum, group) => sum + group.records.length, 0);
  const selectedGroups: RecordTimelineGroup[] = [];
  const items: RecordTimelineItem[] = [];
  let remaining = budget;
  for (const group of groups) {
    if (remaining <= 0) break;
    if (group.records.length === 0) continue;
    const take = Math.min(group.records.length, remaining);
    const slice = group.records.slice(0, take);
    selectedGroups.push({
      ...group,
      records: slice,
      recordCount: group.recordCount,
      shownCount: slice.length
    });
    for (const item of slice) items.push(item);
    remaining -= take;
  }
  const shownCount = items.length;
  return {
    groups: selectedGroups,
    items,
    shownCount,
    totalCount,
    hasMore: shownCount < totalCount,
    remainingCount: Math.max(0, totalCount - shownCount)
  };
}

function buildSearchCorpus(
  entry: ParsedHistoryFile,
  record: ParsedRecordLine,
  sourceDisplayName: string
): string {
  const summaryText = hasValidSummary(record) ? (record.summary?.text ?? "") : "";
  const parts = [
    record.alias ?? "",
    record.linkTarget,
    normalizeRecordGroupKey(record.linkTarget),
    sourceDisplayName,
    summaryText,
    record.dayKey ?? "",
    entry.fileName,
    entry.period.baseName,
    entry.period.label,
    entry.path
  ];
  return parts.join("\n").toLowerCase();
}

function compareScopeEntries(a: ParsedHistoryFile, b: ParsedHistoryFile): number {
  const aStart = a.period.start?.getTime() ?? 0;
  const bStart = b.period.start?.getTime() ?? 0;
  if (aStart !== bStart) return bStart - aStart;
  return a.path.localeCompare(b.path);
}

function timelineGroupKey(targetPath: string, dayKey: string): string {
  return `${targetPath}#${dayKey}`;
}

function buildItemForRecord(
  entry: ParsedHistoryFile,
  record: ParsedRecordLine,
  dayKey: string
): RecordTimelineItem {
  const sourceDisplayName = normalizedSourceDisplayName(record);
  return {
    id: `${entry.path}|${record.lineIndex}`,
    targetPath: entry.path,
    fileName: entry.fileName,
    lineIndex: record.lineIndex,
    record,
    storedRecordId: record.storedId ?? null,
    periodInfo: entry.period,
    dateKey: dayKey,
    isMerged: isMergedRecord(record),
    normalizedSourceKey: normalizeRecordGroupKey(record.linkTarget),
    sourceDisplayName,
    searchText: buildSearchCorpus(entry, record, sourceDisplayName)
  };
}

function isDayKeyInRange(dayKey: string, range: HistoryRange): boolean {
  if (range.start === null || range.endExclusive === null) return true;
  const date = parseLocalDayKey(dayKey);
  if (!date) return false;
  const time = date.getTime();
  return time >= range.start.getTime() && time < range.endExclusive.getTime();
}

function compareDayKeysDesc(a: string, b: string): number {
  if (a === b) return 0;
  return a > b ? -1 : 1;
}

function buildDayGroupsForEntry(
  entry: ParsedHistoryFile,
  range: HistoryRange
): RecordTimelineGroup[] {
  const byDay = new Map<string, RecordTimelineItem[]>();
  for (const record of entry.recordLines) {
    const dayKey = record.dayKey;
    if (typeof dayKey !== "string") continue;
    if (!isDayKeyInRange(dayKey, range)) continue;
    if (parseLocalDayKey(dayKey) === null) continue;
    const item = buildItemForRecord(entry, record, dayKey);
    const bucket = byDay.get(dayKey);
    if (bucket) bucket.push(item);
    else byDay.set(dayKey, [item]);
  }
  const groups: RecordTimelineGroup[] = [];
  for (const [dayKey, records] of byDay) {
    records.sort((a, b) => b.lineIndex - a.lineIndex || a.id.localeCompare(b.id));
    const date = parseLocalDayKey(dayKey);
    const weekday = date ? weekdayIndexMonday(date) : 0;
    const weekdayLabel = HISTORY_WEEKDAY_LABELS[weekday] ?? "";
    groups.push({
      groupKey: timelineGroupKey(entry.path, dayKey),
      targetPath: entry.path,
      fileName: entry.fileName,
      dayKey,
      displayLabel: `${dayKey} · 周${weekdayLabel}`,
      dateKnown: true,
      isConflictCopy: false,
      periodInfo: entry.period,
      records,
      recordCount: records.length,
      shownCount: records.length
    });
  }
  return groups;
}

function regroupFiltered(
  groups: readonly RecordTimelineGroup[],
  items: readonly RecordTimelineItem[]
): RecordTimelineGroup[] {
  if (items.length === 0) return [];
  const byGroup = new Map<string, RecordTimelineItem[]>();
  for (const item of items) {
    const groupKey = timelineGroupKey(item.targetPath, item.dateKey ?? "");
    const bucket = byGroup.get(groupKey);
    if (bucket) bucket.push(item);
    else byGroup.set(groupKey, [item]);
  }
  const result: RecordTimelineGroup[] = [];
  for (const group of groups) {
    const matching = byGroup.get(group.groupKey);
    if (!matching || matching.length === 0) continue;
    result.push({
      ...group,
      records: matching,
      recordCount: matching.length,
      shownCount: matching.length
    });
  }
  return result;
}

export function buildRecordTimeline(
  files: ReadonlyArray<HistoryFileInputLike>,
  options: RecordTimelineOptions
): RecordTimelineModel {
  const mode = options.mode;
  const anchor = options.anchor;
  const today = options.today;
  const filters = normalizeHistoryFilters(options.filters ?? null);
  const range = createHistoryRange(mode, anchor);

  const rootSource =
    options.root !== undefined ? options.root : options.settings?.destinationRoot;
  let rootFilter: string | null | undefined;
  if (rootSource === undefined) {
    rootFilter = undefined;
  } else {
    rootFilter = normalizeHistoryRoot(rootSource);
  }

  const parsedFiles = files.map(ensureParsedHistoryFile);
  const rootEntries = parsedFiles.filter((entry) => {
    if (!entry.isMarkdown && entry.isStore !== true) return false;
    if (
      entry.period.kind !== "month" ||
      !entry.period.dateKnown ||
      entry.period.isConflictCopy
    ) {
      return false;
    }
    if (rootFilter === undefined) return true;
    if (rootFilter === null) return false;
    const path = normalizeHistoryPath(entry.path);
    return path === `${rootFilter}/${entry.fileName}`;
  });

  const activityCounts = buildActivityCounts(rootEntries);

  const scopeEntries = rootEntries
    .filter((entry) => entry.recordCount > 0 && periodMatchesRange(entry.period, mode, anchor))
    .sort(compareScopeEntries);

  const scopeGroups: RecordTimelineGroup[] = [];
  for (const entry of scopeEntries) {
    for (const group of buildDayGroupsForEntry(entry, range)) {
      scopeGroups.push(group);
    }
  }
  scopeGroups.sort(
    (a, b) =>
      compareDayKeysDesc(a.dayKey ?? "", b.dayKey ?? "") ||
      a.targetPath.localeCompare(b.targetPath)
  );
  const scopeItems = flattenTimeline(scopeGroups);

  const rankingBase = scopeItems.filter(
    (item) => filters.dayKey === null || item.dateKey === filters.dayKey
  );
  const sourceRanking = buildSourceRanking(rankingBase, 5);
  let selectedSource: RecordSourceRank | null = null;
  if (filters.sourceNoteKey !== null) {
    const found = sourceRanking.find((rank) => rank.key === filters.sourceNoteKey);
    if (found) {
      selectedSource = found;
    } else {
      const allRanking = buildSourceRanking(rankingBase, Number.MAX_SAFE_INTEGER);
      const anyRank = allRanking.find((rank) => rank.key === filters.sourceNoteKey);
      selectedSource = anyRank ?? {
        key: filters.sourceNoteKey,
        displayName: displayNameFromLinkTarget(filters.sourceNoteKey),
        target: filters.sourceNoteKey,
        count: 0
      };
    }
  }

  const filteredItems = scopeItems.filter((item) => matchesHistoryFilters(item, filters));
  const filteredGroups = regroupFiltered(scopeGroups, filteredItems);
  const scopeStats = computeRecordStats(scopeItems);
  const stats = computeRecordStats(filteredItems);
  const slice = sliceTimelineForDisplay(
    filteredGroups,
    options.limit ?? DEFAULT_TIMELINE_BATCH_SIZE
  );

  let activityTotals: { total: number; activeDays: number };
  if (mode === "week") {
    const week = buildWeekActivity(anchor, activityCounts, today);
    activityTotals = { total: week.total, activeDays: week.activeDays };
  } else if (mode === "month") {
    const month = buildMonthActivity(
      anchor.getFullYear(),
      anchor.getMonth() + 1,
      activityCounts,
      today
    );
    activityTotals = { total: month.total, activeDays: month.activeDays };
  } else if (mode === "year") {
    const year = buildYearActivity(anchor.getFullYear(), activityCounts, today);
    activityTotals = { total: year.total, activeDays: year.activeDays };
  } else {
    let total = 0;
    let activeDays = 0;
    for (const value of activityCounts.values()) {
      if (value > 0) {
        total += value;
        activeDays += 1;
      }
    }
    activityTotals = { total, activeDays };
  }

  const scopeDayRecordCount = scopeItems.length;
  const scopeDayFilesWithRecords = new Set(scopeItems.map((item) => item.targetPath)).size;
  let filesInRootWithRecords = 0;
  let rootRecordCount = 0;
  for (const entry of rootEntries) {
    rootRecordCount += entry.recordCount;
    if (entry.recordCount > 0) filesInRootWithRecords += 1;
  }

  return {
    mode,
    anchor,
    today,
    range,
    rangeLabel: range.label,
    filters,
    hasActiveFilters: hasActiveHistoryFilters(filters),
    activityCounts,
    activityTotals,
    groups: filteredGroups,
    items: filteredItems,
    scopeItems,
    visibleGroups: slice.groups,
    visibleItems: slice.items,
    stats,
    scopeStats,
    shownCount: slice.shownCount,
    totalFilteredCount: filteredItems.length,
    hasMore: slice.hasMore,
    remainingCount: slice.remainingCount,
    sourceRanking,
    selectedSource,
    rootRecordCount,
    scopeCount: scopeItems.length,
    scopeDayRecordCount,
    scopeNonDayRecordCount: 0,
    hasNonDayRecordFiles: false,
    scopeDayFilesWithRecords,
    filesInRootWithRecords,
    unknownDateFileCount: 0,
    conflictCopyFileCount: 0,
    unrecognizedAndCopyFileCount: 0,
    scopeUnknownOrCopyRecordCount: 0
  };
}
