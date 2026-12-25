import type { LedgerSettings } from "../settings-model";
import {
  normalizeRecordGroupKey,
  parseRecordFile,
  type ParsedRecordFile,
  type ParsedRecordLine
} from "./record-merge";

export const HISTORY_RANGE_MODES = ["week", "month", "year", "all"] as const;
export type HistoryRangeMode = (typeof HISTORY_RANGE_MODES)[number];
export type RecordPeriodKind = "day" | "week" | "month" | "quarter" | "year" | "unknown";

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
  /** Present only for day-grain `YYYY-MM-DD` files. */
  dateKey: string | null;
  /** Calendar year; for week files this is the ISO week-year. */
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
  fileName?: string;
}

export type SummarySourceFilter = "all" | "ai" | "local-fallback";
export type RecordStatusFilter = "deleted" | "merged" | "sealed";

export interface RecordHistoryFilters {
  summarySource: SummarySourceFilter;
  statuses: RecordStatusFilter[];
  sourceNoteKey: string | null;
  search: string;
  dayKey: string | null;
}

export const DEFAULT_RECORD_HISTORY_FILTERS: Readonly<RecordHistoryFilters> = {
  summarySource: "all",
  statuses: [],
  sourceNoteKey: null,
  search: "",
  dayKey: null
};

export const ALL_RECORD_STATUSES: readonly RecordStatusFilter[] = ["deleted", "merged", "sealed"];
export const ALL_SUMMARY_SOURCE_FILTERS: readonly SummarySourceFilter[] = [
  "all",
  "ai",
  "local-fallback"
];

export interface RecordTimelineItem {
  id: string;
  targetPath: string;
  fileName: string;
  lineIndex: number;
  record: ParsedRecordLine;
  periodInfo: RecordPeriodInfo;
  /** Only day-grain files carry a date key; week/month/quarter/year/unknown files use null. */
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
  visibleGroups: RecordTimelineGroup[];
  visibleItems: RecordTimelineItem[];
  stats: RecordHistoryStats;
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

export function getISOWeekInfo(date: Date): { weekYear: number; week: number } {
  const target = startOfLocalDay(date);
  const dayIndex = weekdayIndexMonday(target);
  target.setDate(target.getDate() - dayIndex + 3);
  const weekYear = target.getFullYear();
  const firstThursday = new Date(weekYear, 0, 4);
  const firstDayIndex = weekdayIndexMonday(firstThursday);
  firstThursday.setDate(firstThursday.getDate() - firstDayIndex + 3);
  const week = 1 + Math.round((target.getTime() - firstThursday.getTime()) / 604_800_000);
  return { weekYear, week };
}

export function weeksInISOYear(year: number): number {
  const jan1Weekday = new Date(year, 0, 1).getDay();
  return jan1Weekday === 4 || (jan1Weekday === 3 && isLeapYear(year)) ? 53 : 52;
}

export function isoWeekStart(weekYear: number, week: number): Date {
  const jan4 = new Date(weekYear, 0, 4);
  const week1Monday = addLocalDays(jan4, -weekdayIndexMonday(jan4));
  return addLocalDays(week1Monday, (week - 1) * 7);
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

// ---------------------------------------------------------------------------
// File names, periods and ranges
// ---------------------------------------------------------------------------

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

export function isConflictCopyFileName(name: string): boolean {
  return name.includes(".冲突副本-") || name.includes(".sync-conflict-");
}

export function parseRecordPeriod(pathOrName: string): RecordPeriodInfo {
  const normalized = normalizeHistoryPath(pathOrName);
  const fileName = normalized.split("/").pop() ?? normalized;
  const baseName = fileName.replace(/\.md$/i, "");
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

  const dayMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(baseName);
  if (dayMatch) {
    const year = Number(dayMatch[1]);
    const month = Number(dayMatch[2]);
    const day = Number(dayMatch[3]);
    if (!isValidCivilDate(year, month, day)) return unknown();
    const start = new Date(year, month - 1, day);
    const weekday = weekdayIndexMonday(start);
    const dateKey = formatLocalDateKey(start);
    return {
      kind: "day",
      dateKnown: true,
      isConflictCopy: false,
      fileName,
      baseName,
      start,
      endExclusive: addLocalDays(start, 1),
      dateKey,
      year,
      month,
      day,
      weekday,
      weekYear: null,
      week: null,
      quarter: null,
      label: `${dateKey} · 周${HISTORY_WEEKDAY_LABELS[weekday]}`
    };
  }

  const weekMatch = /^(\d{4})-W(\d{2})$/.exec(baseName);
  if (weekMatch) {
    const weekYear = Number(weekMatch[1]);
    const week = Number(weekMatch[2]);
    if (!isValidCivilYear(weekYear) || week < 1 || week > weeksInISOYear(weekYear)) {
      return unknown();
    }
    const start = isoWeekStart(weekYear, week);
    return {
      kind: "week",
      dateKnown: true,
      isConflictCopy: false,
      fileName,
      baseName,
      start,
      endExclusive: addLocalDays(start, 7),
      dateKey: null,
      year: weekYear,
      month: null,
      day: null,
      weekday: null,
      weekYear,
      week,
      quarter: null,
      label: `${weekYear} 第 ${week} 周`
    };
  }

  const monthMatch = /^(\d{4})-(\d{2})$/.exec(baseName);
  if (monthMatch) {
    const year = Number(monthMatch[1]);
    const month = Number(monthMatch[2]);
    if (!isValidCivilYear(year) || month < 1 || month > 12) return unknown();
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

  const quarterMatch = /^(\d{4})-Q([1-4])$/.exec(baseName);
  if (quarterMatch) {
    const year = Number(quarterMatch[1]);
    const quarter = Number(quarterMatch[2]);
    if (!isValidCivilYear(year)) return unknown();
    return {
      kind: "quarter",
      dateKnown: true,
      isConflictCopy: false,
      fileName,
      baseName,
      start: new Date(year, (quarter - 1) * 3, 1),
      endExclusive: new Date(year, quarter * 3, 1),
      dateKey: null,
      year,
      month: null,
      day: null,
      weekday: null,
      weekYear: null,
      week: null,
      quarter,
      label: `${year} 年第 ${quarter} 季度`
    };
  }

  const yearMatch = /^(\d{4})$/.exec(baseName);
  if (yearMatch) {
    const year = Number(yearMatch[1]);
    if (!isValidCivilYear(year)) return unknown();
    return {
      kind: "year",
      dateKnown: true,
      isConflictCopy: false,
      fileName,
      baseName,
      start: new Date(year, 0, 1),
      endExclusive: new Date(year + 1, 0, 1),
      dateKey: null,
      year,
      month: null,
      day: null,
      weekday: null,
      weekYear: null,
      week: null,
      quarter: null,
      label: `${year} 年`
    };
  }

  return unknown();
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

export function parseHistoryFile(input: RawRecordFile): ParsedHistoryFile {
  const path = normalizeHistoryPath(input.path);
  const fileName = path.split("/").pop() ?? path;
  const period = parseRecordPeriod(path);
  const raw = typeof input.raw === "string" ? input.raw : "";
  const parsed = parseRecordFile(raw);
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
    if (!entry.isMarkdown) continue;
    if (entry.period.isConflictCopy || entry.period.kind !== "day") continue;
    const dateKey = entry.period.dateKey;
    if (!dateKey) continue;
    if (year !== undefined && entry.period.year !== year) continue;
    const count = entry.recordLines.length;
    if (count <= 0) continue;
    counts.set(dateKey, (counts.get(dateKey) ?? 0) + count);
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
  const summarySource: SummarySourceFilter =
    raw.summarySource === "ai" || raw.summarySource === "local-fallback"
      ? raw.summarySource
      : "all";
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
    summarySource,
    statuses,
    sourceNoteKey: sourceNoteKey || null,
    search,
    dayKey: dayRaw || null
  };
}

export function hasActiveHistoryFilters(filters: RecordHistoryFilters): boolean {
  return (
    filters.summarySource !== "all" ||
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
  if (filters.dayKey !== null) {
    if (item.periodInfo.kind !== "day" || item.periodInfo.isConflictCopy) return false;
    if (item.periodInfo.dateKey !== filters.dayKey) return false;
  }

  if (filters.summarySource !== "all") {
    const summary = item.record.summary;
    if (!hasValidSummary(item.record) || !summary) return false;
    if (filters.summarySource === "ai") {
      if (summary.kind !== "ai") return false;
    } else if (summary.kind !== "local-fallback" && summary.kind !== "local-merge") {
      return false;
    }
  }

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
    entry.fileName,
    entry.period.baseName,
    entry.period.label,
    entry.path
  ];
  return parts.join("\n").toLowerCase();
}

function compareScopeEntries(a: ParsedHistoryFile, b: ParsedHistoryFile): number {
  const aUnknown = a.period.kind === "unknown" || a.period.isConflictCopy;
  const bUnknown = b.period.kind === "unknown" || b.period.isConflictCopy;
  if (aUnknown && bUnknown) {
    const byName = a.fileName.localeCompare(b.fileName);
    return byName !== 0 ? byName : a.path.localeCompare(b.path);
  }
  if (aUnknown) return 1;
  if (bUnknown) return -1;
  const aStart = a.period.start?.getTime() ?? 0;
  const bStart = b.period.start?.getTime() ?? 0;
  if (aStart !== bStart) return bStart - aStart;
  return a.path.localeCompare(b.path);
}

function buildItemsForEntry(entry: ParsedHistoryFile): RecordTimelineItem[] {
  const items: RecordTimelineItem[] = [];
  for (let index = entry.recordLines.length - 1; index >= 0; index -= 1) {
    const record = entry.recordLines[index];
    if (!record) continue;
    const sourceDisplayName = normalizedSourceDisplayName(record);
    items.push({
      id: `${entry.path}|${record.lineIndex}`,
      targetPath: entry.path,
      fileName: entry.fileName,
      lineIndex: record.lineIndex,
      record,
      periodInfo: entry.period,
      dateKey: entry.period.dateKey,
      isMerged: isMergedRecord(record),
      normalizedSourceKey: normalizeRecordGroupKey(record.linkTarget),
      sourceDisplayName,
      searchText: buildSearchCorpus(entry, record, sourceDisplayName)
    });
  }
  return items;
}

function buildGroupFromEntry(entry: ParsedHistoryFile): RecordTimelineGroup {
  const records = buildItemsForEntry(entry);
  return {
    groupKey: entry.path,
    targetPath: entry.path,
    fileName: entry.fileName,
    displayLabel: entry.period.label,
    dateKnown: entry.period.dateKnown,
    isConflictCopy: entry.period.isConflictCopy,
    periodInfo: entry.period,
    records,
    recordCount: records.length,
    shownCount: records.length
  };
}

function regroupFiltered(
  groups: readonly RecordTimelineGroup[],
  items: readonly RecordTimelineItem[]
): RecordTimelineGroup[] {
  if (items.length === 0) return [];
  const byGroup = new Map<string, RecordTimelineItem[]>();
  for (const item of items) {
    const groupKey = item.targetPath;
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
    if (!entry.isMarkdown) return false;
    if (rootFilter === undefined) return true;
    if (rootFilter === null) return false;
    const path = normalizeHistoryPath(entry.path);
    return (
      path.length > rootFilter.length + 1 &&
      path.startsWith(`${rootFilter}/`)
    );
  });

  const activityCounts = buildActivityCounts(rootEntries);

  const scopeEntries = rootEntries
    .filter((entry) => entry.recordCount > 0 && periodMatchesRange(entry.period, mode, anchor))
    .sort(compareScopeEntries);

  const scopeGroups = scopeEntries.map(buildGroupFromEntry);
  const scopeItems = flattenTimeline(scopeGroups);

  const rankingBase = scopeItems.filter(
    (item) =>
      filters.dayKey === null ||
      (item.periodInfo.kind === "day" &&
        !item.periodInfo.isConflictCopy &&
        item.periodInfo.dateKey === filters.dayKey)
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

  const scopeDayRecordCount = scopeItems.filter(
    (item) => item.periodInfo.kind === "day" && !item.periodInfo.isConflictCopy
  ).length;
  const scopeNonDayRecordCount = scopeItems.filter(
    (item) =>
      item.periodInfo.dateKnown &&
      !item.periodInfo.isConflictCopy &&
      item.periodInfo.kind !== "day"
  ).length;
  const scopeDayFilesWithRecords = scopeEntries.filter(
    (entry) => entry.period.kind === "day" && !entry.period.isConflictCopy
  ).length;
  let unknownDateFileCount = 0;
  let conflictCopyFileCount = 0;
  let filesInRootWithRecords = 0;
  let rootRecordCount = 0;
  for (const entry of rootEntries) {
    rootRecordCount += entry.recordCount;
    if (entry.recordCount <= 0) continue;
    filesInRootWithRecords += 1;
    if (entry.period.kind === "unknown") {
      if (entry.period.isConflictCopy) conflictCopyFileCount += 1;
      else unknownDateFileCount += 1;
    }
  }
  const scopeUnknownOrCopyRecordCount = scopeItems.filter(
    (item) => item.periodInfo.kind === "unknown"
  ).length;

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
    visibleGroups: slice.groups,
    visibleItems: slice.items,
    stats,
    shownCount: slice.shownCount,
    totalFilteredCount: filteredItems.length,
    hasMore: slice.hasMore,
    remainingCount: slice.remainingCount,
    sourceRanking,
    selectedSource,
    rootRecordCount,
    scopeCount: scopeItems.length,
    scopeDayRecordCount,
    scopeNonDayRecordCount,
    hasNonDayRecordFiles: scopeNonDayRecordCount > 0,
    scopeDayFilesWithRecords,
    filesInRootWithRecords,
    unknownDateFileCount,
    conflictCopyFileCount,
    unrecognizedAndCopyFileCount: unknownDateFileCount + conflictCopyFileCount,
    scopeUnknownOrCopyRecordCount
  };
}
