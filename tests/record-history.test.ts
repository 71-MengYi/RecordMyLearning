import { describe, expect, it } from "vitest";
import {
  DEFAULT_TIMELINE_BATCH_SIZE,
  activityLevel,
  buildActivityCounts,
  buildMonthActivity,
  buildRecordTimeline,
  buildSourceRanking,
  buildWeekActivity,
  buildYearActivity,
  createHistoryRange,
  flattenTimeline,
  formatLocalDateKey,
  getISOWeekInfo,
  getWeekStart,
  hasActiveHistoryFilters,
  initialBatchCount,
  isConflictCopyFileName,
  isMarkdownInRecordRoot,
  isMergedRecord,
  matchesHistoryFilters,
  normalizeHistoryFilters,
  normalizeHistoryRoot,
  parseHistoryFile,
  parseRecordPeriod,
  pickDefaultMonthAnchor,
  sliceTimelineForDisplay,
  stepHistoryAnchor,
  weeksInISOYear,
  type HistoryFileInputLike,
  type RecordHistoryFilters,
  type RecordTimelineItem
} from "../src/core/record-history";

const ROOT = "变更记录";
const TODAY = new Date(2026, 11, 25, 14, 30, 0);

function raw(path: string, lines: string[]): HistoryFileInputLike {
  return { path, raw: lines.join("\n") };
}

function inRoot(name: string, lines: string[]): HistoryFileInputLike {
  return raw(`${ROOT}/${name}`, lines);
}

function line(body: string): string[] {
  return [body];
}

function timeline(
  files: HistoryFileInputLike[],
  overrides: Partial<Parameters<typeof buildRecordTimeline>[1]> = {}
) {
  return buildRecordTimeline(files, {
    root: ROOT,
    mode: "all",
    anchor: TODAY,
    today: TODAY,
    ...overrides
  });
}

function filters(partial: Partial<RecordHistoryFilters>): RecordHistoryFilters {
  return normalizeHistoryFilters(partial);
}

function fixedItem(partial: Partial<RecordTimelineItem> & { record: RecordTimelineItem["record"] }): RecordTimelineItem {
  const period = parseRecordPeriod(`${ROOT}/2026-12-25.md`);
  return {
    id: "x",
    targetPath: `${ROOT}/2026-12-25.md`,
    fileName: "2026-12-25.md",
    lineIndex: 0,
    periodInfo: period,
    dateKey: period.dateKey,
    isMerged: false,
    normalizedSourceKey: "A",
    sourceDisplayName: "A",
    searchText: "",
    ...partial
  };
}

describe("日期与周期识别", () => {
  it("识别日、ISO 周、月、季、年文件名及其本地时间范围与标签", () => {
    const day = parseRecordPeriod("变更记录/2026-12-25.md");
    expect(day).toMatchObject({
      kind: "day",
      dateKnown: true,
      isConflictCopy: false,
      fileName: "2026-12-25.md",
      baseName: "2026-12-25",
      dateKey: "2026-12-25",
      year: 2026,
      month: 12,
      day: 25,
      weekday: 4,
      label: "2026-12-25 · 周五"
    });
    expect(formatLocalDateKey(day.start as Date)).toBe("2026-12-25");
    expect(day.start?.getHours()).toBe(0);
    expect(formatLocalDateKey(day.endExclusive as Date)).toBe("2026-12-26");

    const week = parseRecordPeriod("变更记录/2026-W52.md");
    expect(week).toMatchObject({
      kind: "week",
      dateKnown: true,
      weekYear: 2026,
      week: 52,
      label: "2026 第 52 周",
      dateKey: null
    });
    expect(formatLocalDateKey(week.start as Date)).toBe("2026-12-21");
    expect(formatLocalDateKey(week.endExclusive as Date)).toBe("2026-12-28");
    expect(week.start?.getDay()).toBe(1);

    const month = parseRecordPeriod("2026-12.md");
    expect(month).toMatchObject({ kind: "month", year: 2026, month: 12, label: "2026 年 12 月" });
    expect(formatLocalDateKey(month.start as Date)).toBe("2026-12-01");
    expect(formatLocalDateKey(month.endExclusive as Date)).toBe("2027-01-01");

    const quarter = parseRecordPeriod("2026-Q4.md");
    expect(quarter).toMatchObject({ kind: "quarter", quarter: 4, label: "2026 年第 4 季度" });
    expect(formatLocalDateKey(quarter.start as Date)).toBe("2026-10-01");
    expect(formatLocalDateKey(quarter.endExclusive as Date)).toBe("2027-01-01");

    const year = parseRecordPeriod("2026.md");
    expect(year).toMatchObject({ kind: "year", year: 2026, label: "2026 年" });
    expect(formatLocalDateKey(year.start as Date)).toBe("2026-01-01");
    expect(formatLocalDateKey(year.endExclusive as Date)).toBe("2027-01-01");
  });

  it("其它文件名与不存在的日期均为 unknown", () => {
    for (const name of [
      "周记.md",
      "2026-13.md",
      "2026-00.md",
      "2026-02-30.md",
      "2023-02-29.md",
      "2026-W54.md",
      "2026-W00.md",
      "2025-W53.md",
      "2026-Q5.md",
      "2026-Q0.md",
      "2026-12-25 星期五.md",
      "2026-12-25-extra.md",
      "2026年12月.md"
    ]) {
      const info = parseRecordPeriod(`变更记录/${name}`);
      expect(info.kind, name).toBe("unknown");
      expect(info.dateKnown, name).toBe(false);
      expect(info.start, name).toBeNull();
      expect(info.endExclusive, name).toBeNull();
      expect(info.dateKey, name).toBeNull();
    }
  });

  it("闰日合法，2026-W53 合法（2026 有 53 个 ISO 周）", () => {
    const leapDay = parseRecordPeriod("2024-02-29.md");
    expect(leapDay).toMatchObject({ kind: "day", dateKey: "2024-02-29", weekday: 3, label: "2024-02-29 · 周四" });
    expect(leapDay.start?.getFullYear()).toBe(2024);
    expect(leapDay.start?.getMonth()).toBe(1);
    expect(leapDay.start?.getDate()).toBe(29);

    const w53 = parseRecordPeriod("2026-W53.md");
    expect(w53).toMatchObject({ kind: "week", weekYear: 2026, week: 53, dateKnown: true });
    expect(formatLocalDateKey(w53.start as Date)).toBe("2026-12-28");
    expect(formatLocalDateKey(w53.endExclusive as Date)).toBe("2027-01-04");
    expect(weeksInISOYear(2026)).toBe(53);
    expect(weeksInISOYear(2025)).toBe(52);
    expect(weeksInISOYear(2020)).toBe(53);
    expect(weeksInISOYear(2021)).toBe(52);
  });

  it("插件冲突副本与 Sync 冲突文件视为副本且日期未知", () => {
    const names = [
      "2026-12-25.冲突副本-20261225-090000.md",
      "2026-12-25.sync-conflict-20261225-090000.md",
      "周记.冲突副本-1.md",
      "2026-W52.sync-conflict-abc.md",
      "变更记录/2026-12.md.冲突副本-20261201-000000.md"
    ];
    for (const name of names) {
      expect(isConflictCopyFileName(name), name).toBe(true);
      const info = parseRecordPeriod(name);
      expect(info.kind, name).toBe("unknown");
      expect(info.isConflictCopy, name).toBe(true);
      expect(info.dateKnown, name).toBe(false);
      expect(info.dateKey, name).toBeNull();
    }
    expect(isConflictCopyFileName("2026-12-25.md")).toBe(false);
    expect(parseRecordPeriod("2026-12-25.md").isConflictCopy).toBe(false);
    const copy = parseRecordPeriod("2026-12-25.冲突副本-20261225-090000.md");
    expect(copy.label).toBe("2026-12-25.冲突副本-20261225-090000");
  });

  it("ISO 周跨年：2025-12-29 属 2026-W01，2027-01-01 属 2026-W53", () => {
    expect(getISOWeekInfo(new Date(2025, 11, 29))).toEqual({ weekYear: 2026, week: 1 });
    expect(getISOWeekInfo(new Date(2026, 0, 1))).toEqual({ weekYear: 2026, week: 1 });
    expect(getISOWeekInfo(new Date(2026, 11, 31))).toEqual({ weekYear: 2026, week: 53 });
    expect(getISOWeekInfo(new Date(2027, 0, 1))).toEqual({ weekYear: 2026, week: 53 });
    expect(getISOWeekInfo(new Date(2027, 0, 4))).toEqual({ weekYear: 2027, week: 1 });
    expect(getWeekStart(new Date(2026, 11, 27, 23, 59))).toEqual(new Date(2026, 11, 21));
    expect(getWeekStart(new Date(2026, 11, 21)).getDate()).toBe(21);
    expect(getWeekStart(new Date(2026, 11, 28)).getDate()).toBe(28);
  });

  it("周期范围与文件覆盖区间相交判定（跨年周 / 季 / 年）", () => {
    const w53 = parseRecordPeriod("2026-W53.md");
    const day25 = parseRecordPeriod("2026-12-25.md");
    const month12 = parseRecordPeriod("2026-12.md");
    const q4 = parseRecordPeriod("2026-Q4.md");
    const year2026 = parseRecordPeriod("2026.md");

    expect(timeline([raw(`${ROOT}/2026-W53.md`, line("- 09:00 [[A]] %% ncl:a:0 %%"))], { mode: "week", anchor: new Date(2027, 0, 1) }).groups).toHaveLength(1);
    expect(timeline([raw(`${ROOT}/2026-W53.md`, line("- 09:00 [[A]] %% ncl:a:0 %%"))], { mode: "month", anchor: new Date(2027, 0, 15) }).groups).toHaveLength(1);
    expect(timeline([raw(`${ROOT}/2026-W53.md`, line("- 09:00 [[A]] %% ncl:a:0 %%"))], { mode: "year", anchor: new Date(2027, 5, 1) }).groups).toHaveLength(1);
    expect(timeline([raw(`${ROOT}/2026-W53.md`, line("- 09:00 [[A]] %% ncl:a:0 %%"))], { mode: "month", anchor: new Date(2027, 1, 1) }).groups).toHaveLength(0);
    expect(timeline([raw(`${ROOT}/2026-W53.md`, line("- 09:00 [[A]] %% ncl:a:0 %%"))], { mode: "week", anchor: new Date(2027, 0, 11) }).groups).toHaveLength(0);

    const scopeFiles = [
      inRoot("2026-12-25.md", line("- 09:00 [[A]] %% ncl:a:0 %%")),
      inRoot("2026-W52.md", line("- 09:00 [[A]] %% ncl:a:1 %%")),
      inRoot("2026-12.md", line("- 09:00 [[A]] %% ncl:a:2 %%")),
      inRoot("2026-Q4.md", line("- 09:00 [[A]] %% ncl:a:3 %%")),
      inRoot("2026.md", line("- 09:00 [[A]] %% ncl:a:4 %%")),
      inRoot("2027.md", line("- 09:00 [[A]] %% ncl:a:5 %%")),
      inRoot("周记.md", line("- 09:00 [[A]] %% ncl:a:6 %%")),
      inRoot("2026-12-25.冲突副本-1.md", line("- 09:00 [[A]] %% ncl:a:7 %%")),
      inRoot("2026-12-25.sync-conflict-1.md", line("- 09:00 [[A]] %% ncl:a:8 %%")),
      raw("其他目录/2026-12-25.md", line("- 09:00 [[A]] %% ncl:a:9 %%"))
    ];
    const week = timeline(scopeFiles, { mode: "week", anchor: new Date(2026, 11, 25) });
    expect(week.groups.map((g) => g.fileName)).toEqual([
      "2026-12-25.md",
      "2026-W52.md",
      "2026-12.md",
      "2026-Q4.md",
      "2026.md"
    ]);
    const month = timeline(scopeFiles, { mode: "month", anchor: new Date(2026, 11, 10) });
    expect(month.groups.map((g) => g.fileName)).toEqual([
      "2026-12-25.md",
      "2026-W52.md",
      "2026-12.md",
      "2026-Q4.md",
      "2026.md"
    ]);
    const year = timeline(scopeFiles, { mode: "year", anchor: new Date(2026, 5, 1) });
    expect(year.groups.map((g) => g.fileName)).toEqual([
      "2026-12-25.md",
      "2026-W52.md",
      "2026-12.md",
      "2026-Q4.md",
      "2026.md"
    ]);
    const all = timeline(scopeFiles);
    expect(all.groups).toHaveLength(9);
    expect(all.groups.some((g) => g.isConflictCopy)).toBe(true);
    expect(all.groups.some((g) => g.displayLabel === "周记")).toBe(true);

    expect(timeline([raw(`${ROOT}/2026-12-25.md`, line("- 09:00 [[A]] %% ncl:a:0 %%"))], { mode: "week", anchor: new Date(2026, 11, 24) }).groups).toHaveLength(1);
    expect(timeline([raw(`${ROOT}/2026-12-25.md`, line("- 09:00 [[A]] %% ncl:a:0 %%"))], { mode: "week", anchor: new Date(2026, 11, 28) }).groups).toHaveLength(0);
    expect(timeline([raw(`${ROOT}/2026-12-25.md`, line("- 09:00 [[A]] %% ncl:a:0 %%"))], { mode: "month", anchor: new Date(2027, 0, 1) }).groups).toHaveLength(0);
    expect(day25.kind).toBe("day");
    expect(month12.kind).toBe("month");
    expect(q4.kind).toBe("quarter");
    expect(year2026.kind).toBe("year");
    expect(w53.kind).toBe("week");
  });

  it("周期导航步进：周一步进、自然月不回溢出、自然年", () => {
    expect(stepHistoryAnchor("week", new Date(2026, 11, 25), 1)).toEqual(new Date(2026, 11, 28));
    expect(stepHistoryAnchor("week", new Date(2026, 11, 25), -1)).toEqual(new Date(2026, 11, 14));
    expect(stepHistoryAnchor("week", new Date(2026, 11, 27), 0)).toEqual(new Date(2026, 11, 21));
    expect(stepHistoryAnchor("month", new Date(2026, 0, 31), 1)).toEqual(new Date(2026, 1, 1));
    expect(stepHistoryAnchor("month", new Date(2026, 11, 31), 1)).toEqual(new Date(2027, 0, 1));
    expect(stepHistoryAnchor("month", new Date(2026, 0, 1), -1)).toEqual(new Date(2025, 11, 1));
    expect(stepHistoryAnchor("year", new Date(2026, 5, 15), 1)).toEqual(new Date(2027, 0, 1));
    expect(stepHistoryAnchor("year", new Date(2026, 5, 15), -1)).toEqual(new Date(2025, 0, 1));

    expect(createHistoryRange("week", new Date(2026, 11, 25))).toMatchObject({
      label: "2026-12-21 – 2026-12-27"
    });
    expect(createHistoryRange("month", new Date(2026, 11, 25)).label).toBe("2026 年 12 月");
    expect(createHistoryRange("year", new Date(2026, 11, 25)).label).toBe("2026 年");
    expect(createHistoryRange("all", new Date(2026, 11, 25)).label).toBe("全部时间");
    expect(createHistoryRange("all", new Date(2026, 11, 25)).start).toBeNull();
  });

  it("默认月份定位：当前月为空时取最近有按日记录的过去月份", () => {
    const files = [
      inRoot("2026-10-03.md", line("- 09:00 [[A]] %% ncl:a:0 %%")),
      inRoot("2026-11-05.md", line("- 09:00 [[A]] %% ncl:a:1 %%")),
      inRoot("2027-01-02.md", line("- 09:00 [[A]] %% ncl:a:2 %%")),
      inRoot("2026-12.md", line("- 09:00 [[A]] %% ncl:a:3 %%"))
    ];
    expect(pickDefaultMonthAnchor(files, new Date(2026, 11, 25))).toEqual(new Date(2026, 10, 1));
    const withCurrent = [
      ...files,
      inRoot("2026-12-25.md", line("- 09:00 [[A]] %% ncl:a:4 %%"))
    ];
    expect(pickDefaultMonthAnchor(withCurrent, new Date(2026, 11, 25))).toEqual(new Date(2026, 11, 1));
    expect(pickDefaultMonthAnchor([inRoot("2026-12.md", line("- 09:00 [[A]] %% ncl:a:5 %%"))], new Date(2026, 11, 25))).toEqual(new Date(2026, 11, 1));
  });
});

describe("活跃记录日历与强度", () => {
  it("强度分档边界：max=0 全 0，v>0 时 ceil(v/max*4) 并截断在 1–4", () => {
    expect(activityLevel(0, 0)).toBe(0);
    expect(activityLevel(5, 0)).toBe(0);
    expect(activityLevel(0, 10)).toBe(0);
    expect(activityLevel(1, 1)).toBe(4);
    expect(activityLevel(1, 4)).toBe(1);
    expect(activityLevel(2, 4)).toBe(2);
    expect(activityLevel(3, 4)).toBe(3);
    expect(activityLevel(4, 4)).toBe(4);
    expect(activityLevel(1, 5)).toBe(1);
    expect(activityLevel(2, 5)).toBe(2);
    expect(activityLevel(3, 5)).toBe(3);
    expect(activityLevel(4, 5)).toBe(4);
    expect(activityLevel(5, 5)).toBe(4);
    expect(activityLevel(9, 10)).toBe(4);
    expect(activityLevel(10, 5)).toBe(4);
  });

  it("周视图固定周一至周日 7 天，包含计数、强度、今天与合计", () => {
    const counts = new Map<string, number>([
      ["2026-12-20", 99],
      ["2026-12-21", 1],
      ["2026-12-22", 2],
      ["2026-12-25", 4],
      ["2026-12-27", 3],
      ["2026-12-28", 50]
    ]);
    const week = buildWeekActivity(new Date(2026, 11, 25), counts, TODAY);
    expect(week.startKey).toBe("2026-12-21");
    expect(week.endKey).toBe("2026-12-27");
    expect(week.label).toBe("2026-12-21 – 2026-12-27");
    expect(week.days).toHaveLength(7);
    expect(week.days.map((day) => day.dateKey)).toEqual([
      "2026-12-21",
      "2026-12-22",
      "2026-12-23",
      "2026-12-24",
      "2026-12-25",
      "2026-12-26",
      "2026-12-27"
    ]);
    expect(week.days.map((day) => day.weekday)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(week.days.map((day) => day.dayOfMonth)).toEqual([21, 22, 23, 24, 25, 26, 27]);
    expect(week.days.map((day) => day.count)).toEqual([1, 2, 0, 0, 4, 0, 3]);
    expect(week.days.map((day) => day.level)).toEqual([1, 2, 0, 0, 4, 0, 3]);
    expect(week.days.map((day) => day.isToday)).toEqual([false, false, false, false, true, false, false]);
    expect(week.days.every((day) => !day.isPadding)).toBe(true);
    expect(week.total).toBe(10);
    expect(week.activeDays).toBe(4);
    expect(week.max).toBe(4);

    const emptyWeek = buildWeekActivity(new Date(2026, 11, 25), new Map(), TODAY);
    expect(emptyWeek.days).toHaveLength(7);
    expect(emptyWeek.days.every((day) => day.level === 0 && day.count === 0)).toBe(true);
    expect(emptyWeek.total).toBe(0);
    expect(emptyWeek.activeDays).toBe(0);
  });

  it("跨年周：2026-12-28 所在周覆盖 2026-12-28 至 2027-01-03", () => {
    const counts = new Map<string, number>([
      ["2026-12-31", 2],
      ["2027-01-01", 5],
      ["2027-01-03", 1]
    ]);
    const week = buildWeekActivity(new Date(2026, 11, 31), counts, new Date(2027, 0, 1, 9, 0));
    expect(week.startKey).toBe("2026-12-28");
    expect(week.endKey).toBe("2027-01-03");
    expect(week.days.map((day) => day.dateKey)).toEqual([
      "2026-12-28",
      "2026-12-29",
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
      "2027-01-02",
      "2027-01-03"
    ]);
    expect(week.days[4]?.isToday).toBe(true);
    expect(week.days[4]?.year).toBe(2027);
    expect(week.days[4]?.month).toBe(1);
    expect(week.days[4]?.level).toBe(4);
    expect(week.days[3]?.level).toBe(2);
    expect(week.total).toBe(8);
    expect(week.activeDays).toBe(3);
  });

  it("月视图 2026-12：1 日为周二，7 列周一为首列，5 行 35 格，31 天加首尾补位", () => {
    const counts = new Map<string, number>([
      ["2026-12-01", 1],
      ["2026-12-25", 3],
      ["2026-12-31", 2],
      ["2027-01-01", 99]
    ]);
    const month = buildMonthActivity(2026, 12, counts, TODAY);
    expect(month.year).toBe(2026);
    expect(month.month).toBe(12);
    expect(month.label).toBe("2026 年 12 月");
    expect(month.leadingPadding).toBe(1);
    expect(month.rows).toBe(5);
    expect(month.trailingPadding).toBe(3);
    expect(month.cells).toHaveLength(35);
    expect(month.weeks).toHaveLength(5);
    expect(month.weeks.every((week) => week.length === 7)).toBe(true);
    expect(month.days).toHaveLength(31);
    expect(month.cells[0]).toMatchObject({
      isPadding: true,
      dateKey: null,
      dayOfMonth: null,
      count: 0,
      level: 0,
      weekday: 0
    });
    expect(month.cells[1]).toMatchObject({
      isPadding: false,
      dateKey: "2026-12-01",
      dayOfMonth: 1,
      weekday: 1,
      count: 1
    });
    expect(month.cells[2]?.dateKey).toBe("2026-12-02");
    expect(month.cells[2]?.weekday).toBe(2);
    expect(month.cells[31]?.dateKey).toBe("2026-12-31");
    expect(month.cells[31]?.weekday).toBe(3);
    expect(month.cells[31]?.isPadding).toBe(false);
    for (const index of [32, 33, 34]) {
      expect(month.cells[index]?.isPadding).toBe(true);
      expect(month.cells[index]?.count).toBe(0);
      expect(month.cells[index]?.level).toBe(0);
    }
    for (let index = 0; index < month.cells.length; index += 1) {
      expect(month.cells[index]?.weekday).toBe(index % 7);
    }
    const dec25 = month.days.find((day) => day.dateKey === "2026-12-25");
    expect(dec25).toMatchObject({ count: 3, level: 4, isToday: true, dayOfMonth: 25, weekday: 4 });
    expect(month.total).toBe(6);
    expect(month.activeDays).toBe(3);
    expect(month.max).toBe(3);
    expect(month.cells[1]?.level).toBe(2);
    expect(month.cells[31]?.level).toBe(3);
  });

  it("闰年 2024-02 显示 29 天；2026-02 与 2021-02 的行数正确", () => {
    const leap = buildMonthActivity(2024, 2, new Map([["2024-02-29", 1]]), new Date(2024, 1, 29));
    expect(leap.leadingPadding).toBe(3);
    expect(leap.days).toHaveLength(29);
    expect(leap.rows).toBe(5);
    expect(leap.trailingPadding).toBe(3);
    expect(leap.cells).toHaveLength(35);
    expect(leap.days[28]).toMatchObject({ dateKey: "2024-02-29", dayOfMonth: 29, weekday: 3, level: 4 });
    expect(leap.total).toBe(1);
    expect(leap.activeDays).toBe(1);

    const nonLeap = buildMonthActivity(2026, 2, new Map(), TODAY);
    expect(nonLeap.days).toHaveLength(28);
    expect(nonLeap.leadingPadding).toBe(6);
    expect(nonLeap.rows).toBe(5);
    expect(nonLeap.trailingPadding).toBe(1);
    expect(nonLeap.days[27]?.dateKey).toBe("2026-02-28");
    expect(nonLeap.weeks.every((week) => week.length === 7)).toBe(true);

    const fourRows = buildMonthActivity(2021, 2, new Map(), TODAY);
    expect(fourRows.leadingPadding).toBe(0);
    expect(fourRows.rows).toBe(4);
    expect(fourRows.trailingPadding).toBe(0);
    expect(fourRows.cells).toHaveLength(28);
    expect(fourRows.days[0]?.dateKey).toBe("2021-02-01");
    expect(fourRows.days[0]?.weekday).toBe(0);
    expect(fourRows.max).toBe(0);
    expect(fourRows.cells.every((cell) => cell.level === 0)).toBe(true);
  });

  it("年视图固定 12 个迷你月历，年度汇总并按全年最大值分档", () => {
    const counts = new Map<string, number>([
      ["2026-01-01", 1],
      ["2026-06-15", 5],
      ["2026-12-25", 10],
      ["2025-12-25", 999],
      ["2027-01-01", 999]
    ]);
    const year = buildYearActivity(2026, counts, TODAY);
    expect(year.year).toBe(2026);
    expect(year.label).toBe("2026 年");
    expect(year.months).toHaveLength(12);
    expect(year.months.map((month) => month.month)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(year.months[0]?.label).toBe("2026 年 1 月");
    expect(year.months[11]?.label).toBe("2026 年 12 月");
    expect(year.months.every((month) => month.cells.length % 7 === 0)).toBe(true);
    expect(year.months.every((month) => month.weeks.every((week) => week.length === 7))).toBe(true);
    expect(year.months[1]?.days).toHaveLength(28);
    expect(year.months[11]?.days).toHaveLength(31);
    expect(year.total).toBe(16);
    expect(year.activeDays).toBe(3);
    expect(year.max).toBe(10);
    expect(year.months[0]?.max).toBe(10);
    expect(year.months[0]?.days[0]).toMatchObject({ dateKey: "2026-01-01", count: 1, level: 1, isToday: false });
    expect(year.months[5]?.days.find((day) => day.dateKey === "2026-06-15")?.level).toBe(2);
    expect(year.months[11]?.days.find((day) => day.dateKey === "2026-12-25")).toMatchObject({
      count: 10,
      level: 4,
      isToday: true
    });
  });

  it("活跃日计数仅统计非副本的日粒度 Markdown，同一天多文件求和，周期文件不计", () => {
    const files: HistoryFileInputLike[] = [
      raw(`${ROOT}/2026/2026-12/2026-12-25.md`, [
        "- 09:00 [[A]] · 改 10 字（+8 / -2 / ~0） %% ncl:a:0 %%",
        "# 手写标题",
        "- 09:10 [[B]] · 改 1 字（+1 / -0 / ~0） %% ncl:a:1 %%"
      ]),
      raw(`${ROOT}/备份/2026-12-25.md`, [
        "- 10:00 [[A]] %% ncl:b:0 %%",
        "手写段落",
        "- 10:10 [[A]] %% ncl:b:1 %%",
        "- 10:20 [[A]] %% ncl:b:2 %%"
      ]),
      raw(`${ROOT}/2026-12-24.md`, ["- 09:00 [[A]] %% ncl:c:0 %%"]),
      inRoot("2026-12.md", ["- 09:00 [[A]] %% ncl:d:0 %%", "- 09:10 [[A]] %% ncl:d:1 %%"]),
      inRoot("2026-W52.md", ["- 09:00 [[A]] %% ncl:e:0 %%"]),
      inRoot("2026-12-25.冲突副本-1.md", ["- 09:00 [[A]] %% ncl:f:0 %%"]),
      inRoot("2026-12-25.sync-conflict-1.md", ["- 09:00 [[A]] %% ncl:g:0 %%"]),
      inRoot("周记.md", ["- 09:00 [[A]] %% ncl:h:0 %%"]),
      raw(`${ROOT}/2026-12-25.txt`, ["- 09:00 [[A]] %% ncl:i:0 %%"])
    ];
    const counts = buildActivityCounts(files);
    expect([...counts.entries()].sort()).toEqual([
      ["2026-12-24", 1],
      ["2026-12-25", 5]
    ]);
    expect([...buildActivityCounts(files, 2026).entries()].sort()).toEqual([
      ["2026-12-24", 1],
      ["2026-12-25", 5]
    ]);
    expect(buildActivityCounts(files, 2025).size).toBe(0);

    const model = timeline(files, { mode: "month", anchor: new Date(2026, 11, 1) });
    expect(model.activityCounts.get("2026-12-25")).toBe(5);
    expect(model.activityTotals).toEqual({ total: 6, activeDays: 2 });
    const filtered = timeline(files, {
      mode: "month",
      anchor: new Date(2026, 11, 1),
      filters: { summarySource: "ai", search: "不存在", dayKey: "2026-12-25" }
    });
    expect(filtered.activityCounts.get("2026-12-25")).toBe(5);
    expect(filtered.activityTotals).toEqual({ total: 6, activeDays: 2 });
  });
});

describe("时间线分组、排序与统计", () => {
  it("文件按周期起点降序、unknown/副本最后；文件内按原行逆序且合并行原位保持", () => {
    const day25 = inRoot("2026-12-25.md", [
      "- 09:00 [[A]] · AI 总结：最早一条。 %% ncl:s1:0 %%",
      "## 手写标题不计入",
      "- 10:00–11:00 [[A]] · 改 7 字（+7 / -0 / ~0） · 本地合并（调用失败）：合并。 %% ncl:merge-1:0 %%",
      "普通段落也不计入",
      "- 12:00 ~~[[B]]~~（已删除） · 改 2 字（+0 / -2 / ~0） %% ncl:s2:0 %%"
    ]);
    const files = [
      inRoot("2026.md", ["- 08:00 [[A]] %% ncl:y:0 %%"]),
      inRoot("2026-12.md", ["- 08:00 [[A]] %% ncl:m:0 %%"]),
      inRoot("2026-W52.md", ["- 08:00 [[A]] %% ncl:w:0 %%"]),
      inRoot("2026-12-24.md", ["- 08:00 [[A]] %% ncl:d24:0 %%"]),
      day25,
      inRoot("周记.md", ["- 08:00 [[A]] %% ncl:u:0 %%"]),
      inRoot("2026-12-25.冲突副本-20261225-090000.md", ["- 08:00 [[A]] %% ncl:c:0 %%"])
    ];
    const model = timeline(files);
    const labels = model.groups.map((group) => group.displayLabel);
    expect(labels.slice(0, 4)).toEqual([
      "2026-12-25 · 周五",
      "2026-12-24 · 周四",
      "2026 第 52 周",
      "2026 年 12 月"
    ]);
    expect(labels[4]).toBe("2026 年");
    expect(new Set(labels.slice(5))).toEqual(
      new Set(["2026-12-25.冲突副本-20261225-090000", "周记"])
    );
    expect(model.groups[0]?.targetPath).toBe(`${ROOT}/2026-12-25.md`);
    expect(model.groups[0]?.recordCount).toBe(3);
    expect(model.groups[0]?.isConflictCopy).toBe(false);
    expect(model.groups[0]?.dateKnown).toBe(true);
    const day25Group = model.groups[0];
    expect(day25Group?.records.map((item) => item.lineIndex)).toEqual([4, 2, 0]);
    expect(day25Group?.records.map((item) => item.record.timeStart)).toEqual(["12:00", "10:00", "09:00"]);
    expect(day25Group?.records[1]?.isMerged).toBe(true);
    expect(day25Group?.records[1]?.record.timeEnd).toBe("11:00");
    expect(day25Group?.records[0]?.record.deleted).toBe(true);
    expect(day25Group?.records[2]?.record.summary?.text).toBe("最早一条。");
    expect(day25Group?.records.every((item) => item.targetPath === `${ROOT}/2026-12-25.md`)).toBe(true);

    const copyGroup = model.groups.find((group) => group.isConflictCopy);
    expect(copyGroup).toMatchObject({
      displayLabel: "2026-12-25.冲突副本-20261225-090000",
      dateKnown: false,
      recordCount: 1
    });
    expect(copyGroup?.periodInfo.kind).toBe("unknown");
    expect(model.scopeUnknownOrCopyRecordCount).toBe(2);
    expect(model.unknownDateFileCount).toBe(1);
    expect(model.conflictCopyFileCount).toBe(1);
    expect(model.rootRecordCount).toBe(9);
    expect(flattenTimeline(model.groups)).toHaveLength(9);
  });

  it("统计口径：合并行计 1、来源链接规范化去重、净字数仅累加有 stats 的行并记录缺统计数", () => {
    const files = [
      inRoot("2026-12-25.md", [
        "- 09:00 [[A]] · 改 10 字（+8 / -2 / ~0） · AI 总结：第一段。 %% ncl:s1:0 %%",
        "- 10:00 [[项目/计划|计划]]（同步前快照） · 改 5 字（+5 / -0 / ~0） · AI 总结：第二段。 %% ncl:s2:0 %%",
        "- 11:00 [[A]] · 改 3 字（+3 / -0 / ~0） · 本地回退（未配置 AI）：回退。 %% ncl:s3:0 %%",
        "- 11:30 [[手写]] 不是记录"
      ]),
      inRoot("2026-12-24.md", [
        "- 08:00 ~~[[B]]~~（已删除） · 改 7 字（+0 / -7 / ~0） %% ncl:s4:0 %%",
        "- 09:00–10:00 [[项目/计划.md]] · 改 2 字（+2 / -0 / ~0） · 本地合并（调用失败）：合并。 %% ncl:merge-xyz:0 %%",
        "- 11:00 [[C]] · AI 总结：没有统计。 %% ncl:s5:0 %%",
        "手写段落不应被解析"
      ])
    ];
    const model = timeline(files);
    expect(model.stats).toEqual({
      recordCount: 6,
      noteCount: 4,
      netCharacters: 27,
      missingStatsCount: 1,
      deletedCount: 1,
      sealedCount: 1,
      mergedCount: 1
    });
    expect(model.rootRecordCount).toBe(6);
    expect(model.groups).toHaveLength(2);
    expect(model.groups[0]?.recordCount).toBe(3);
    expect(model.groups[1]?.recordCount).toBe(3);
  });

  it("摘要来源单选：AI 仅匹配有效 AI 摘要；本地回退包含 local-fallback 与 local-merge；无摘要仅全部可见", () => {
    const files = [
      inRoot("2026-12-25.md", [
        "- 09:00 [[A]] · AI 总结：AI 摘要。 %% ncl:a:0 %%",
        "- 10:00 [[A]] · 本地回退（未配置 AI）：回退摘要。 %% ncl:b:0 %%",
        "- 11:00 [[A]] · 本地合并（调用失败）：本地合并摘要。 %% ncl:merge-c:0 %%",
        "- 12:00 [[A]] · 改 3 字（+3 / -0 / ~0） %% ncl:d:0 %%"
      ])
    ];
    const all = timeline(files);
    expect(all.stats.recordCount).toBe(4);
    const ai = timeline(files, { filters: { summarySource: "ai" } });
    expect(ai.items.map((item) => item.record.markerId)).toEqual(["a"]);
    expect(ai.items[0]?.record.summary?.kind).toBe("ai");
    const local = timeline(files, { filters: { summarySource: "local-fallback" } });
    expect(local.items.map((item) => item.record.markerId)).toEqual(["merge-c", "b"]);
    expect(local.items.map((item) => item.record.summary?.kind).sort()).toEqual(["local-fallback", "local-merge"]);
    expect(local.totalFilteredCount).toBe(2);
    expect(ai.hasActiveFilters).toBe(true);
    expect(all.hasActiveFilters).toBe(false);
  });

  it("兼容 D4 新无前缀 AI 摘要：按 ai 来源筛选，正文原样供视图直接呈现", () => {
    const files = [
      inRoot("2026-12-25.md", [
        "- 09:00 [[A]] · 改 5 字（+5 / -0 / ~0） · 直接成文的新摘要，含 · 分隔与：冒号。 %% ncl:new-ai:0 %%",
        "- 10:00 [[A]] · 本地回退（调用失败）：仍带明确标签。 %% ncl:fallback:0 %%"
      ])
    ];
    const ai = timeline(files, { filters: { summarySource: "ai" } });
    expect(ai.items).toHaveLength(1);
    expect(ai.items[0]?.record.summary).toMatchObject({
      kind: "ai",
      text: "直接成文的新摘要，含 · 分隔与：冒号。"
    });
    expect(ai.items[0]?.record.stats?.total).toBe(5);
    expect(ai.items[0]?.record.summary?.label).not.toContain("本地回退");
    const local = timeline(files, { filters: { summarySource: "local-fallback" } });
    expect(local.items.map((item) => item.record.markerId)).toEqual(["fallback"]);
    expect(local.items[0]?.record.summary?.text).toBe("仍带明确标签。");
    expect(timeline(files).stats).toMatchObject({
      recordCount: 2,
      noteCount: 1,
      netCharacters: 5,
      missingStatsCount: 1
    });
  });

  it("状态多选组内 OR：已删除 / 合并 / 同步前快照", () => {
    const files = [
      inRoot("2026-12-25.md", [
        "- 08:00 ~~[[A]]~~（已删除） %% ncl:deleted:0 %%",
        "- 09:00 [[A]] %% ncl:merge-abc:0 %%",
        "- 10:00 [[A]]（同步前快照） %% ncl:sealed:0 %%",
        "- 11:00 [[A]] %% ncl:plain:0 %%",
        "- 12:00 ~~[[A]]~~（已删除）（同步前快照） %% ncl:both:0 %%"
      ])
    ];
    const merged = (ids: string[]) => timeline(files, { filters: { statuses: ids as never } });
    expect(merged(["deleted"]).items.map((item) => item.record.markerId)).toEqual(["both", "deleted"]);
    expect(merged(["merged"]).items.map((item) => item.record.markerId)).toEqual(["merge-abc"]);
    expect(merged(["sealed"]).items.map((item) => item.record.markerId)).toEqual(["both", "sealed"]);
    expect(merged(["deleted", "merged"]).items.map((item) => item.record.markerId)).toEqual([
      "both",
      "merge-abc",
      "deleted"
    ]);
    expect(merged(["deleted", "merged", "sealed"])).toMatchObject({ totalFilteredCount: 4 });
    expect(merged([]).items).toHaveLength(5);

    const synthetic = fixedItem({
      record: {
        lineIndex: 0,
        timeStart: "09:00",
        timeEnd: "09:00",
        linkTarget: "A",
        deleted: false,
        sealed: false,
        merged: false,
        markerId: "custom-id",
        markerIndex: 0
      }
    });
    expect(isMergedRecord(synthetic.record)).toBe(false);
    expect(isMergedRecord({ ...synthetic.record, markerId: "whatever", merged: true } as never)).toBe(true);
    const syntheticMerged = { ...synthetic, isMerged: true, record: { ...synthetic.record, merged: true } as never };
    expect(
      matchesHistoryFilters(syntheticMerged, filters({ statuses: ["merged"] }))
    ).toBe(true);
  });

  it("摘要来源、状态、来源笔记、搜索与指定日期组合为 AND", () => {
    const files = [
      inRoot("2026-12-25.md", [
        "- 09:00 [[Folder/Alpha|Alpha]]（同步前快照） · AI 总结：复盘 ReAct 循环。 %% ncl:a:0 %%",
        "- 10:00 [[Folder/Alpha|Alpha]]（同步前快照） · 本地回退（调用失败）：复盘失败。 %% ncl:b:0 %%",
        "- 11:00 [[Folder/Beta]] · AI 总结：复盘另一篇。 %% ncl:c:0 %%",
        "- 12:00 ~~[[Folder/Alpha]]~~（已删除） · AI 总结：复盘删除。 %% ncl:d:0 %%"
      ]),
      inRoot("2026-12-24.md", [
        "- 09:00 [[Folder/Alpha]]（同步前快照） · AI 总结：复盘昨天。 %% ncl:e:0 %%"
      ])
    ];
    const combined = timeline(files, {
      filters: {
        summarySource: "ai",
        statuses: ["deleted", "sealed"],
        sourceNoteKey: "Folder/Alpha.md",
        search: "  react  ",
        dayKey: "2026-12-25"
      }
    });
    expect(combined.items.map((item) => item.record.markerId)).toEqual(["a"]);
    expect(combined.stats.recordCount).toBe(1);
    expect(combined.filters.sourceNoteKey).toBe("Folder/Alpha");
    // Removing any single condition broadens the intersection.
    expect(
      timeline(files, {
        filters: {
          summarySource: "ai",
          statuses: ["deleted", "sealed"],
          sourceNoteKey: "Folder/Alpha",
          search: "复盘",
          dayKey: "2026-12-25"
        }
      }).items.map((item) => item.record.markerId)
    ).toEqual(["d", "a"]);
    expect(
      timeline(files, {
        filters: { statuses: ["sealed"], sourceNoteKey: "Folder/Alpha", search: "复盘" }
      }).items.map((item) => item.record.markerId)
    ).toEqual(["b", "a", "e"]);
    expect(
      timeline(files, {
        filters: { statuses: ["deleted"], summarySource: "ai", search: "复盘" }
      }).items.map((item) => item.record.markerId)
    ).toEqual(["d"]);
    expect(
      timeline(files, {
        filters: { summarySource: "local-fallback", statuses: ["deleted"] }
      }).totalFilteredCount
    ).toBe(0);
  });

  it("搜索为 trim 后大小写不敏感字面子串，覆盖别名、链接路径、摘要正文与记录文件名，不解析正则", () => {
    const files = [
      inRoot("2026-12-25.md", [
        "- 09:00 [[Folder/Notes|Alpha 标题]] · AI 总结：学习 ReAct 循环与正则 [a-z]+ 字面量。 %% ncl:a:0 %%",
        "- 10:00 [[Folder/Beta]] · AI 总结：普通记录。 %% ncl:b:0 %%"
      ]),
      inRoot("复盘清单.md", ["- 11:00 [[Folder/Gamma]] · AI 总结：自定义文件里的记录。 %% ncl:c:0 %%"]),
      inRoot("2026-12-25.冲突副本-1.md", ["- 12:00 [[Folder/Gamma]] · AI 总结：副本里的复盘。 %% ncl:d:0 %%"])
    ];
    const search = (query: string) =>
      timeline(files, { filters: { search: query } }).items.map((item) => item.record.markerId);
    expect(search(" ALPHA ")).toEqual(["a"]);
    expect(search("alpha 标题")).toEqual(["a"]);
    expect(search("folder/notes")).toEqual(["a"]);
    expect(search("REACT")).toEqual(["a"]);
    expect(search("复盘").sort()).toEqual(["c", "d"]);
    expect(search("2026-12-25.md")).toEqual(["b", "a"]);
    expect(search("复盘清单.md")).toEqual(["c"]);
    expect(search("[a-z]+")).toEqual(["a"]);
    expect(search("^a.*")).toEqual([]);
    expect(search("不存在的查询")).toEqual([]);
    expect(search("   ")).toHaveLength(4);
    expect(timeline(files, { filters: { search: "  ALPHA " } }).hasActiveFilters).toBe(true);
    expect(timeline(files, { filters: { search: "   " } }).hasActiveFilters).toBe(false);
  });

  it("指定日期只匹配该日期的日文件记录，不匹配覆盖该日的周/月文件", () => {
    const files = [
      inRoot("2026-12-25.md", [
        "- 09:00 [[A]] %% ncl:d25a:0 %%",
        "- 10:00 [[A]] %% ncl:d25b:0 %%"
      ]),
      inRoot("2026-12-24.md", ["- 09:00 [[A]] %% ncl:d24:0 %%"]),
      inRoot("2026-W52.md", ["- 09:00 [[A]] %% ncl:w52:0 %%"]),
      inRoot("2026-12.md", ["- 09:00 [[A]] %% ncl:m12:0 %%"])
    ];
    const day = timeline(files, { mode: "month", anchor: new Date(2026, 11, 1), filters: { dayKey: "2026-12-25" } });
    expect(day.items.map((item) => item.record.markerId)).toEqual(["d25b", "d25a"]);
    expect(day.groups.map((group) => group.fileName)).toEqual(["2026-12-25.md"]);
    expect(day.hasActiveFilters).toBe(true);
    expect(day.stats.recordCount).toBe(2);
    const empty = timeline(files, { mode: "month", anchor: new Date(2026, 11, 1), filters: { dayKey: "2026-12-23" } });
    expect(empty.items).toHaveLength(0);
    expect(empty.stats).toEqual({
      recordCount: 0,
      noteCount: 0,
      netCharacters: 0,
      missingStatsCount: 0,
      deletedCount: 0,
      sealedCount: 0,
      mergedCount: 0
    });
    const allDay = timeline(files, { filters: { dayKey: "2026-12-25" } });
    expect(allDay.items.map((item) => item.record.markerId)).toEqual(["d25b", "d25a"]);
    const outside = timeline(files, { mode: "week", anchor: new Date(2026, 11, 28), filters: { dayKey: "2026-12-25" } });
    expect(outside.items).toHaveLength(0);
  });

  it("来源排行按规范化 linkTarget 聚合、前 5 计数、按指定日期可见记录统计且不受其他筛选影响", () => {
    const bodies = [
      "- 09:00 [[Note/A|A1]] · AI 总结：第一条 %% ncl:a0:0 %%",
      "- 09:01 [[Note/A]] · 本地回退（未配置 AI）：第二条 %% ncl:a1:0 %%",
      "- 09:02 ~~[[Note/A]]~~（已删除） %% ncl:a2:0 %%",
      "- 09:03 [[Note/B]] %% ncl:b:0 %%",
      "- 09:04 [[Note/B]] %% ncl:b:1 %%",
      "- 09:05 [[Note/B]] %% ncl:b:2 %%",
      "- 09:06 [[Note/C]] %% ncl:c:0 %%",
      "- 09:07 [[Note/D]] %% ncl:d:0 %%",
      "- 09:08 [[Note/D]] %% ncl:d:1 %%",
      "- 09:09 [[Note/E]] %% ncl:e:0 %%",
      "- 09:10 [[Note/F]] %% ncl:f:0 %%",
      "- 09:11 [[Note/G]] %% ncl:g:0 %%"
    ];
    const files = [
      inRoot("2026-12-25.md", bodies),
      inRoot("2026-12-24.md", ["- 09:00 [[Note/H]] %% ncl:h:1 %%"]),
      inRoot("2026-W52.md", ["- 09:00 [[Note/I]] %% ncl:i:1 %%"])
    ];
    const model = timeline(files, { mode: "week", anchor: new Date(2026, 11, 25) });
    expect(model.sourceRanking).toHaveLength(5);
    expect(model.sourceRanking.map((rank) => [rank.key, rank.count])).toEqual([
      ["Note/A", 3],
      ["Note/B", 3],
      ["Note/D", 2],
      ["Note/C", 1],
      ["Note/E", 1]
    ]);
    expect(model.sourceRanking[0]).toMatchObject({ displayName: "A1", target: "Note/A" });

    const filtered = timeline(files, {
      mode: "week",
      anchor: new Date(2026, 11, 25),
      filters: {
        summarySource: "local-fallback",
        statuses: ["deleted"],
        search: "绝对不匹配",
        sourceNoteKey: "Note/G"
      }
    });
    expect(filtered.sourceRanking).toEqual(model.sourceRanking);
    expect(filtered.selectedSource).toMatchObject({ key: "Note/G", count: 1 });
    expect(filtered.items).toHaveLength(0);
    expect(filtered.selectedSource?.key).toBe("Note/G");

    const dayScoped = timeline(files, {
      mode: "week",
      anchor: new Date(2026, 11, 25),
      filters: { dayKey: "2026-12-24" }
    });
    expect(dayScoped.sourceRanking.map((rank) => [rank.key, rank.count])).toEqual([["Note/H", 1]]);

    const selectedInTop = timeline(files, {
      mode: "week",
      anchor: new Date(2026, 11, 25),
      filters: { sourceNoteKey: "Note/A" }
    });
    expect(selectedInTop.sourceRanking).toEqual(model.sourceRanking);
    expect(selectedInTop.selectedSource).toMatchObject({ key: "Note/A", count: 3 });
    expect(selectedInTop.items.map((item) => item.record.markerId)).toEqual(["a2", "a1", "a0"]);
  });

  it("纯函数 buildSourceRanking 与无条目时返回空列表", () => {
    const mk = (target: string, alias?: string): RecordTimelineItem =>
      fixedItem({
        normalizedSourceKey: target.replace(/\.md$/, ""),
        record: {
          lineIndex: 0,
          timeStart: "09:00",
          timeEnd: "09:00",
          linkTarget: target,
          ...(alias ? { alias } : {}),
          deleted: false,
          sealed: false,
          merged: false,
          markerId: "x",
          markerIndex: 0
        }
      });
    const ranks = buildSourceRanking(
      [
        mk("A"),
        mk("B.md", "B 别名"),
        mk("B.md"),
        mk("C"),
        mk("D"),
        mk("E"),
        mk("F")
      ],
      5
    );
    expect(ranks.map((rank) => [rank.key, rank.displayName, rank.count])).toEqual([
      ["B", "B 别名", 2],
      ["A", "A", 1],
      ["C", "C", 1],
      ["D", "D", 1],
      ["E", "E", 1]
    ]);
    expect(buildSourceRanking([], 5)).toEqual([]);
  });

  it("首屏分批：默认最多 30 条，按前缀截断到文件边界内，可继续加载剩余", () => {
    const mkLines = (prefix: string, count: number) =>
      Array.from({ length: count }, (_, index) => `- 09:${String(index).padStart(2, "0")} [[A]] %% ncl:${prefix}${index}:0 %%`);
    const files = [
      inRoot("2026-12-27.md", mkLines("d27-", 12)),
      inRoot("2026-12-26.md", mkLines("d26-", 15)),
      inRoot("2026-12-25.md", mkLines("d25-", 8))
    ];
    expect(DEFAULT_TIMELINE_BATCH_SIZE).toBe(30);
    const model = timeline(files);
    expect(model.totalFilteredCount).toBe(35);
    expect(model.shownCount).toBe(30);
    expect(model.hasMore).toBe(true);
    expect(model.remainingCount).toBe(5);
    expect(model.visibleGroups.map((group) => group.shownCount)).toEqual([12, 15, 3]);
    expect(model.visibleGroups.map((group) => group.recordCount)).toEqual([12, 15, 8]);
    expect(model.visibleItems).toHaveLength(30);
    const flat = flattenTimeline(model.groups);
    expect(model.visibleItems.map((item) => item.id)).toEqual(flat.slice(0, 30).map((item) => item.id));
    expect(flat).toHaveLength(35);
    expect(flat[0]?.record.markerId).toBe("d27-11");
    expect(flat[11]?.record.markerId).toBe("d27-0");
    expect(flat[12]?.record.markerId).toBe("d26-14");

    expect(initialBatchCount(model.groups, 30)).toBe(30);
    expect(initialBatchCount(model.groups, 40)).toBe(35);
    const allSlice = sliceTimelineForDisplay(model.groups, 100);
    expect(allSlice.shownCount).toBe(35);
    expect(allSlice.hasMore).toBe(false);
    expect(allSlice.remainingCount).toBe(0);
    expect(allSlice.groups.map((group) => group.shownCount)).toEqual([12, 15, 8]);

    const nextBatch = sliceTimelineForDisplay(model.groups, 60);
    expect(nextBatch.shownCount).toBe(35);
    expect(nextBatch.hasMore).toBe(false);

    const exactBoundary = sliceTimelineForDisplay(model.groups, 27);
    expect(exactBoundary.shownCount).toBe(27);
    expect(exactBoundary.groups.map((group) => group.shownCount)).toEqual([12, 15]);
    expect(exactBoundary.hasMore).toBe(true);
    expect(exactBoundary.remainingCount).toBe(8);

    const none = sliceTimelineForDisplay(model.groups, 0);
    expect(none).toMatchObject({ shownCount: 0, totalCount: 35, hasMore: true, remainingCount: 35, groups: [] });

    const limited = timeline(files, { limit: 5 });
    expect(limited.shownCount).toBe(5);
    expect(limited.visibleGroups.map((group) => group.shownCount)).toEqual([5]);
    expect(limited.hasMore).toBe(true);
  });

  it("记录根目录过滤：规范化斜杠、嵌套目录生效，空/非法根目录全部跳过，未提供根时由调用方限制", () => {
    const files = [
      inRoot("2026/12/2026-12-25.md", ["- 09:00 [[A]] %% ncl:a:0 %%"]),
      raw("变更记录/2026/12/2026-12-25.sync-conflict-1.md", ["- 09:00 [[A]] %% ncl:b:0 %%"]),
      raw("变更记录-备份/2026-12-25.md", ["- 09:00 [[A]] %% ncl:c:0 %%"]),
      raw("变更记录/说明.txt", ["- 09:00 [[A]] %% ncl:d:0 %%"]),
      raw("其他/2026-12-25.md", ["- 09:00 [[A]] %% ncl:e:0 %%"])
    ];
    expect(normalizeHistoryRoot("  变更记录\\子目录/  ")).toBe("变更记录/子目录");
    expect(normalizeHistoryRoot("")).toBeNull();
    expect(normalizeHistoryRoot("   ")).toBeNull();
    expect(normalizeHistoryRoot("../非法")).toBeNull();
    expect(normalizeHistoryRoot("a/../b")).toBeNull();
    expect(isMarkdownInRecordRoot("变更记录/a.md", "变更记录/")).toBe(true);
    expect(isMarkdownInRecordRoot("变更记录/a.md", "变更记录2")).toBe(false);
    expect(isMarkdownInRecordRoot("变更记录/a.txt", "变更记录")).toBe(false);

    const model = timeline(files, { root: " 变更记录/ " });
    expect(model.groups.map((group) => group.fileName)).toEqual([
      "2026-12-25.md",
      "2026-12-25.sync-conflict-1.md"
    ]);
    expect(model.rootRecordCount).toBe(2);
    const viaSettings = timeline(files, { root: undefined, settings: { destinationRoot: "变更记录" } });
    expect(viaSettings.rootRecordCount).toBe(2);
    expect(timeline(files, { root: "" }).groups).toHaveLength(0);
    expect(timeline(files, { root: "" }).activityCounts.size).toBe(0);
    expect(timeline(files, { root: "../非法" }).groups).toHaveLength(0);
    const unfiltered = buildRecordTimeline(files, { mode: "all", anchor: TODAY, today: TODAY });
    expect(unfiltered.groups).toHaveLength(4);
    expect(unfiltered.groups.map((group) => group.fileName)).toContain("2026-12-25.md");
    expect(unfiltered.groups.every((group) => !group.fileName.endsWith(".txt"))).toBe(true);
  });

  it("非按日模板：周期文件正常进入范围时间线与概览，但活跃图计数为 0 并可识别提示条件", () => {
    const files = [
      inRoot("2026-12.md", [
        "- 09:00 [[A]] · 改 10 字（+8 / -2 / ~0） · AI 总结：月记录一。 %% ncl:m:0 %%",
        "- 10:00 [[B]] · 改 5 字（+5 / -0 / ~0） %% ncl:m:1 %%"
      ]),
      inRoot("2026-W52.md", ["- 11:00 [[C]] · 改 2 字（+2 / -0 / ~0） %% ncl:w:0 %%"])
    ];
    const model = timeline(files, { mode: "month", anchor: new Date(2026, 11, 1) });
    expect(model.groups.map((group) => group.displayLabel)).toEqual(["2026 第 52 周", "2026 年 12 月"]);
    expect(model.stats.recordCount).toBe(3);
    expect(model.scopeCount).toBe(3);
    expect(model.scopeDayRecordCount).toBe(0);
    expect(model.scopeNonDayRecordCount).toBe(3);
    expect(model.hasNonDayRecordFiles).toBe(true);
    expect(model.activityTotals).toEqual({ total: 0, activeDays: 0 });
    expect(model.activityCounts.size).toBe(0);
    expect(model.scopeDayFilesWithRecords).toBe(0);
    expect(model.sourceRanking.map((rank) => rank.key)).toEqual(["A", "B", "C"]);

    const emptyRange = timeline([inRoot("2026-12.md", ["- 09:00 [[A]] %% ncl:m:0 %%"])], {
      mode: "month",
      anchor: new Date(2027, 0, 1)
    });
    expect(emptyRange.groups).toHaveLength(0);
    expect(emptyRange.scopeCount).toBe(0);
    expect(emptyRange.hasNonDayRecordFiles).toBe(false);
    expect(emptyRange.activityTotals).toEqual({ total: 0, activeDays: 0 });
  });

  it("全部范围说明所需数据：统计日期未识别/副本记录数、未知文件数，范围外不进入活跃图", () => {
    const files = [
      inRoot("2026-12-25.md", ["- 09:00 [[A]] %% ncl:d:0 %%", "- 09:05 [[A]] %% ncl:d:1 %%"]),
      inRoot("2026-12.md", ["- 09:00 [[A]] %% ncl:m:0 %%"]),
      inRoot("周记.md", ["- 09:00 [[A]] %% ncl:u:0 %%", "- 09:10 [[A]] %% ncl:u:1 %%", "- 09:20 [[A]] %% ncl:u:2 %%"]),
      inRoot("2026-12-25.冲突副本-1.md", ["- 09:00 [[A]] %% ncl:c:0 %%"])
    ];
    const all = timeline(files);
    expect(all.scopeCount).toBe(7);
    expect(all.scopeUnknownOrCopyRecordCount).toBe(4);
    expect(all.unknownDateFileCount).toBe(1);
    expect(all.conflictCopyFileCount).toBe(1);
    expect(all.unrecognizedAndCopyFileCount).toBe(2);
    expect(all.activityTotals).toEqual({ total: 2, activeDays: 1 });
    expect(all.scopeDayRecordCount).toBe(2);
    expect(all.scopeNonDayRecordCount).toBe(1);

    const week = timeline(files, { mode: "week", anchor: new Date(2026, 11, 25) });
    expect(week.scopeCount).toBe(3);
    expect(week.scopeUnknownOrCopyRecordCount).toBe(0);
    expect(week.scopeDayRecordCount).toBe(2);
    expect(week.scopeNonDayRecordCount).toBe(1);
    expect(week.unknownDateFileCount).toBe(1);
    expect(week.conflictCopyFileCount).toBe(1);
    expect(week.activityTotals).toEqual({ total: 2, activeDays: 1 });
  });

  it("解析文件入口复用 record-merge：任意 EOL、手写夹杂、损坏行均只取 recordLines", () => {
    const entry = parseHistoryFile({
      path: "变更记录/2026-12-25.md",
      mtime: 123,
      size: 456,
      raw: [
        "# 手写标题",
        "- 09:00 [[A]] · 改 4 字（+4 / -0 / ~0） %% ncl:a:0 %%",
        "- 09:10 损坏行没有标记",
        "> 引用行不是记录",
        "- 10:00 [[B]] · AI 总结：第二条。 %% ncl:b:0 %%",
        "- 11:00 [[C]] · 改 9 字（+1 / -0 / ~0） %% ncl:bad:0 %%   "
      ].join("\r\n")
    });
    expect(entry.path).toBe("变更记录/2026-12-25.md");
    expect(entry.fileName).toBe("2026-12-25.md");
    expect(entry.period.kind).toBe("day");
    expect(entry.mtime).toBe(123);
    expect(entry.size).toBe(456);
    expect(entry.recordLines.map((record) => record.lineIndex)).toEqual([1, 4, 5]);
    expect(entry.recordCount).toBe(3);
    expect(entry.recordLines[0]?.stats?.total).toBe(4);
    expect(entry.recordLines[2]?.stats).toBeUndefined();
    expect(entry.recordLines[1]?.summary?.text).toBe("第二条。");
  });

  it("已解析文件可直接传入 buildRecordTimeline 与 buildActivityCounts，避免重复解析", () => {
    const entries = [
      parseHistoryFile({
        path: `${ROOT}/2026-12-25.md`,
        raw: [
          "- 09:00 [[A]] · 改 4 字（+4 / -0 / ~0） · AI 总结：直接成文。 %% ncl:a:0 %%",
          "- 10:00 [[B]] %% ncl:b:0 %%"
        ].join("\n"),
        mtime: 100,
        size: 200
      }),
      parseHistoryFile({
        path: `${ROOT}/2026-12.md`,
        raw: "- 11:00 [[C]] %% ncl:c:0 %%",
        mtime: 101,
        size: 20
      })
    ];
    expect(entries[0]?.recordCount).toBe(2);
    expect([...buildActivityCounts(entries).entries()]).toEqual([["2026-12-25", 2]]);
    expect([...buildActivityCounts(entries, 2026).entries()]).toEqual([["2026-12-25", 2]]);
    expect(buildActivityCounts(entries, 2025).size).toBe(0);
    const model = timeline(entries, { mode: "month", anchor: new Date(2026, 11, 1) });
    expect(model.stats).toMatchObject({
      recordCount: 3,
      noteCount: 3,
      netCharacters: 4,
      missingStatsCount: 2
    });
    expect(model.groups.map((group) => group.fileName)).toEqual(["2026-12-25.md", "2026-12.md"]);
    expect(model.activityTotals).toEqual({ total: 2, activeDays: 1 });
    expect(model.scopeNonDayRecordCount).toBe(1);
  });

  it("空记录文件与空输入：结构可用、无伪造数据", () => {
    const empty = timeline([inRoot("2026-12-25.md", ["# 只有手写内容", "普通段落"])]);
    expect(empty.groups).toHaveLength(0);
    expect(empty.items).toHaveLength(0);
    expect(empty.stats.recordCount).toBe(0);
    expect(empty.activityTotals).toEqual({ total: 0, activeDays: 0 });
    expect(empty.rootRecordCount).toBe(0);
    expect(empty.filesInRootWithRecords).toBe(0);
    const noFiles = timeline([]);
    expect(noFiles.totalFilteredCount).toBe(0);
    expect(noFiles.visibleGroups).toEqual([]);
    expect(noFiles.sourceRanking).toEqual([]);
    expect(noFiles.selectedSource).toBeNull();
    expect(noFiles.hasMore).toBe(false);
    expect(noFiles.rangeLabel).toBe("全部时间");
  });

  it("筛选归一化与活跃判断覆盖所有维度", () => {
    expect(normalizeHistoryFilters()).toEqual({
      summarySource: "all",
      statuses: [],
      sourceNoteKey: null,
      search: "",
      dayKey: null
    });
    const normalized = normalizeHistoryFilters({
      summarySource: "invalid" as never,
      statuses: ["deleted", "deleted", "bogus" as never, "sealed"],
      sourceNoteKey: "  Folder/A.md ",
      search: "  x ",
      dayKey: " 2026-12-25 "
    });
    expect(normalized).toEqual({
      summarySource: "all",
      statuses: ["deleted", "sealed"],
      sourceNoteKey: "Folder/A",
      search: "  x ",
      dayKey: "2026-12-25"
    });
    expect(hasActiveHistoryFilters(filters({}))).toBe(false);
    expect(hasActiveHistoryFilters(filters({ summarySource: "ai" }))).toBe(true);
    expect(hasActiveHistoryFilters(filters({ statuses: ["deleted"] }))).toBe(true);
    expect(hasActiveHistoryFilters(filters({ sourceNoteKey: "A" }))).toBe(true);
    expect(hasActiveHistoryFilters(filters({ search: "x" }))).toBe(true);
    expect(hasActiveHistoryFilters(filters({ dayKey: "2026-12-25" }))).toBe(true);
  });

  it("周/月/年活跃图的合计与范围记录数使用同一时间范围切片", () => {
    const files = [
      inRoot("2026-12-25.md", ["- 09:00 [[A]] %% ncl:a:0 %%", "- 09:10 [[A]] %% ncl:a:1 %%"]),
      inRoot("2026-12-24.md", ["- 09:00 [[A]] %% ncl:a:2 %%"]),
      inRoot("2026-12-18.md", ["- 09:00 [[A]] %% ncl:a:3 %%"]),
      inRoot("2026-12.md", ["- 09:00 [[A]] %% ncl:a:4 %%"]),
      inRoot("2026-11-01.md", ["- 09:00 [[A]] %% ncl:a:5 %%"]),
      inRoot("2026-W52.md", ["- 09:00 [[A]] %% ncl:a:6 %%"])
    ];
    const week = timeline(files, { mode: "week", anchor: new Date(2026, 11, 25) });
    expect(week.activityTotals).toEqual({ total: 3, activeDays: 2 });
    expect(week.scopeDayRecordCount).toBe(3);
    expect(week.scopeNonDayRecordCount).toBe(2);
    expect(week.hasNonDayRecordFiles).toBe(true);
    const month = timeline(files, { mode: "month", anchor: new Date(2026, 11, 25) });
    expect(month.activityTotals).toEqual({ total: 4, activeDays: 3 });
    expect(month.scopeNonDayRecordCount).toBe(2);
    const year = timeline(files, { mode: "year", anchor: new Date(2026, 11, 25) });
    expect(year.activityTotals).toEqual({ total: 5, activeDays: 4 });
    expect(year.scopeNonDayRecordCount).toBe(2);
  });
});
