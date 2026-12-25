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
  getWeekStart,
  hasActiveHistoryFilters,
  initialBatchCount,
  isConflictCopyFileName,
  isMarkdownInRecordRoot,
  isMergedRecord,
  isMonthlyRecordInRoot,
  isMonthlyRecordFileName,
  matchesHistoryFilters,
  normalizeHistoryFilters,
  normalizeHistoryRoot,
  normalizeHistoryPath,
  parseHistoryDayHeading,
  parseHistoryFile,
  parseRecordPeriod,
  periodMatchesRange,
  pickDefaultMonthAnchor,
  sliceTimelineForDisplay,
  stepHistoryAnchor,
  type HistoryFileInputLike,
  type ParsedHistoryFile,
  type RecordHistoryFilters,
  type RecordTimelineItem
} from "../src/core/record-history";

const ROOT = "变更记录";
const TODAY = new Date(2026, 11, 25, 14, 30, 0);

function raw(path: string, lines: string[] | string): HistoryFileInputLike {
  return { path, raw: Array.isArray(lines) ? lines.join("\n") : lines };
}

function inRoot(name: string, lines: string[]): HistoryFileInputLike {
  return raw(`${ROOT}/${name}`, lines);
}

function rec(time: string, target: string, markerId: string, markerIndex = 0): string {
  return `- ${time} [[${target}]] %% ncl:${markerId}:${markerIndex} %%`;
}

function monthlyFile(
  name: string,
  days: Array<[string, string[]]>,
  eol = "\n"
): HistoryFileInputLike {
  const lines: string[] = [];
  days.forEach(([day, records], index) => {
    if (index > 0) lines.push("");
    lines.push(`## ${day}`, "", ...records);
  });
  return { path: `${ROOT}/${name}`, raw: lines.join(eol) + eol };
}

function monthlyBody(day: string, markerId: string): string {
  return `## ${day}\n\n${rec("09:00", "A", markerId)}\n`;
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

function fixedItem(
  partial: Partial<RecordTimelineItem> & { record: RecordTimelineItem["record"] }
): RecordTimelineItem {
  const period = parseRecordPeriod(`${ROOT}/2026-12.md`);
  return {
    id: "x",
    targetPath: `${ROOT}/2026-12.md`,
    fileName: "2026-12.md",
    lineIndex: 0,
    periodInfo: period,
    dateKey: "2026-12-25",
    isMerged: false,
    normalizedSourceKey: "A",
    sourceDisplayName: "A",
    searchText: "",
    ...partial
  };
}

describe("月度文件与周期识别", () => {
  it("仅 YYYY-MM.md 识别为 month，其余旧格式、副本与未知名称一律 unknown", () => {
    const month = parseRecordPeriod("变更记录/2026-12.md");
    expect(month).toMatchObject({
      kind: "month",
      dateKnown: true,
      isConflictCopy: false,
      fileName: "2026-12.md",
      baseName: "2026-12",
      dateKey: null,
      year: 2026,
      month: 12,
      day: null,
      weekday: null,
      weekYear: null,
      week: null,
      quarter: null,
      label: "2026 年 12 月"
    });
    expect(formatLocalDateKey(month.start as Date)).toBe("2026-12-01");
    expect(formatLocalDateKey(month.endExclusive as Date)).toBe("2027-01-01");
    expect(month.start?.getHours()).toBe(0);
    expect(parseRecordPeriod("2026-12.md")).toMatchObject({ kind: "month", year: 2026, month: 12 });
    expect(parseRecordPeriod(" 变更记录\\2026-01.md ")).toMatchObject({
      kind: "month",
      year: 2026,
      month: 1,
      label: "2026 年 1 月"
    });
    const nested = parseRecordPeriod("变更记录/归档/2026-02.md");
    expect(nested).toMatchObject({ kind: "month", fileName: "2026-02.md", year: 2026, month: 2 });

    for (const name of [
      "2026-12-25.md",
      "2026-W52.md",
      "2026-W53.md",
      "2024-02-29.md",
      "2026-Q4.md",
      "2026-Q0.md",
      "2026.md",
      "周记.md",
      "2026-13.md",
      "2026-00.md",
      "2026-2.md",
      "2026-12.MD",
      "2026-12.markdown",
      "2026-12.md.bak",
      "2026-12-25 星期五.md",
      "2026年12月.md",
      "0000-01.md"
    ]) {
      const info = parseRecordPeriod(`变更记录/${name}`);
      expect(info.kind, name).toBe("unknown");
      expect(info.dateKnown, name).toBe(false);
      expect(info.start, name).toBeNull();
      expect(info.endExclusive, name).toBeNull();
      expect(info.dateKey, name).toBeNull();
      expect(info.year, name).toBeNull();
      expect(info.month, name).toBeNull();
      expect(info.label, name).toBe(name.replace(/\.md$/i, ""));
    }
  });

  it("插件冲突副本与 Sync 冲突文件视为副本且未知，月份副本也不识别", () => {
    const names = [
      "2026-12-25.冲突副本-20261225-090000.md",
      "2026-12-25.sync-conflict-20261225-090000.md",
      "2026-12.md.冲突副本-20261225-090000.md",
      "2026-12.冲突副本-20261225-090000.md",
      "2026-12.sync-conflict-abc.md",
      "周记.冲突副本-1.md"
    ];
    for (const name of names) {
      expect(isConflictCopyFileName(name), name).toBe(true);
      const info = parseRecordPeriod(name);
      expect(info.kind, name).toBe("unknown");
      expect(info.isConflictCopy, name).toBe(true);
      expect(info.dateKnown, name).toBe(false);
      expect(info.dateKey, name).toBeNull();
    }
    expect(isConflictCopyFileName("2026-12.md")).toBe(false);
    expect(parseRecordPeriod("2026-12.md").isConflictCopy).toBe(false);
    expect(parseRecordPeriod("2026-12.md.冲突副本-20261225-090000.md").label).toBe(
      "2026-12.md.冲突副本-20261225-090000"
    );
  });

  it("根目录限定：只接受直接位于根目录下的 YYYY-MM.md", () => {
    expect(isMonthlyRecordFileName("2026-12.md")).toBe(true);
    expect(isMonthlyRecordFileName("2024-02.md")).toBe(true);
    for (const name of [
      "2026-00.md",
      "2026-13.md",
      "2026-2.md",
      "2026-12.MD",
      "2026-12-25.md",
      "2026-12.md.bak",
      "2026-12.冲突副本-1.md",
      "0000-01.md"
    ]) {
      expect(isMonthlyRecordFileName(name), name).toBe(false);
    }

    expect(isMonthlyRecordInRoot(`${ROOT}/2026-12.md`, ROOT)).toBe(true);
    expect(isMonthlyRecordInRoot(` ${ROOT}//2026-12.md `, ` ${ROOT}/ `)).toBe(true);
    expect(isMonthlyRecordInRoot("归档/记录/2026-12.md", "归档\\记录/")).toBe(true);
    expect(isMonthlyRecordInRoot(`${ROOT}/2026/12/2026-12.md`, ROOT)).toBe(false);
    expect(isMonthlyRecordInRoot(`${ROOT}/归档/2026-12.md`, ROOT)).toBe(false);
    expect(isMonthlyRecordInRoot(`${ROOT}/2026-12.md`, `${ROOT}-备份`)).toBe(false);
    expect(isMonthlyRecordInRoot("其他/2026-12.md", ROOT)).toBe(false);
    expect(isMonthlyRecordInRoot(`${ROOT}/2026-12-25.md`, ROOT)).toBe(false);
    expect(isMonthlyRecordInRoot(`${ROOT}/2026-W52.md`, ROOT)).toBe(false);
    expect(isMonthlyRecordInRoot(`${ROOT}/2026-12.md.冲突副本-1.md`, ROOT)).toBe(false);
    expect(isMonthlyRecordInRoot(`${ROOT}/2026-12.md`, "")).toBe(false);
    expect(isMonthlyRecordInRoot(`${ROOT}/2026-12.md`, "../非法")).toBe(false);

    expect(normalizeHistoryPath(" 变更记录\\子目录//2026-12.md ")).toBe(
      "变更记录/子目录/2026-12.md"
    );
    expect(normalizeHistoryRoot("  变更记录\\子目录/  ")).toBe("变更记录/子目录");
    expect(normalizeHistoryRoot("")).toBeNull();
    expect(normalizeHistoryRoot("   ")).toBeNull();
    expect(normalizeHistoryRoot("../非法")).toBeNull();
    expect(normalizeHistoryRoot("a/../b")).toBeNull();
    expect(normalizeHistoryRoot("C:/记录")).toBeNull();
    expect(isMarkdownInRecordRoot(`${ROOT}/a.md`, `${ROOT}/`)).toBe(true);
    expect(isMarkdownInRecordRoot(`${ROOT}/a.md`, `${ROOT}2`)).toBe(false);
    expect(isMarkdownInRecordRoot(`${ROOT}/a.txt`, ROOT)).toBe(false);
  });

  it("每日标题语法：仅精确的 ## YYYY-MM-DD（允许 BOM、尾随空白与合法闰日）", () => {
    expect(parseHistoryDayHeading("## 2026-12-25")).toBe("2026-12-25");
    expect(parseHistoryDayHeading("## 2026-12-25   ")).toBe("2026-12-25");
    expect(parseHistoryDayHeading("##\t2026-02-28\t ")).toBe("2026-02-28");
    expect(parseHistoryDayHeading("\uFEFF## 2024-02-29")).toBe("2024-02-29");
    expect(parseHistoryDayHeading("##  2026-01-05")).toBe("2026-01-05");
    for (const line of [
      "## 2026-13-01",
      "## 2026-00-10",
      "## 2026-12-00",
      "## 2026-12-32",
      "## 2026-02-30",
      "## 2025-02-29",
      "## 2026-12-25 补记",
      "## 2026-12-25-extra",
      "### 2026-12-25",
      "# 2026-12-25",
      "##2026-12-25",
      " ## 2026-12-25",
      "  ## 2026-12-25",
      "## 2026/12/25",
      "## 2026-12-25 <!-- 注释 -->",
      "## 0000-01-01",
      "- 09:00 [[A]] %% ncl:a:0 %%"
    ]) {
      expect(parseHistoryDayHeading(line), line).toBeNull();
    }
  });
});

describe("月记解析：每日标题、记录归属与原始行号", () => {
  it("按每日标题解析记录：BOM/CRLF/尾随空白/手写/损坏行/跨月标题/其他标题均正确处理", () => {
    const lines = [
      "\uFEFF## 2026-12-25   ",
      "",
      "- 09:41 [[笔记/A|A]] · 改 10 字（+10 / -0 / ~0） %% ncl:c1:0 %%",
      "手写段落",
      "- 09:42 损坏行没有标记",
      "- 09:43 [[笔记/B]] · AI 总结：总结文本。 %% ncl:c1:1 %%",
      "## 2026-11-30",
      "- 09:44 [[旧]] %% ncl:bad:0 %%",
      "",
      "## 2026-12-24",
      "- 09:05 ~~[[笔记/C]]~~（已删除） %% ncl:c2:0 %%   ",
      "- 09:06 损坏行",
      "## 备注",
      "- 10:00 [[不应归属]] %% ncl:x:1 %%",
      "",
      "## 2026-12-23   ",
      "- 09:15 [[笔记/D]]（同步前快照） %% ncl:c3:0 %%",
      "## 2026-12-23 补记",
      "- 09:16 [[不应归属]] %% ncl:x:2 %%",
      "## 2026-12-22",
      "- 09:00 [[笔记/E]] %% ncl:c4:0 %%",
      "### 2026-12-21",
      "- 09:01 [[不应归属]] %% ncl:x:3 %%",
      "## 2026-02-30",
      "- 09:02 [[不应归属]] %% ncl:x:4 %%",
      "## 2026-12-22",
      "- 09:10 [[笔记/F]] %% ncl:c4:1 %%",
      "- 09:20 [[笔记/G]] %% ncl:c4:2 %%"
    ];
    const rawText = lines.join("\r\n");
    const entry = parseHistoryFile({
      path: `${ROOT}/2026-12.md`,
      mtime: 123,
      size: 456,
      raw: rawText
    });

    expect(entry.path).toBe(`${ROOT}/2026-12.md`);
    expect(entry.fileName).toBe("2026-12.md");
    expect(entry.isMarkdown).toBe(true);
    expect(entry.mtime).toBe(123);
    expect(entry.size).toBe(456);
    expect(entry.raw).toBe(rawText);
    expect(entry.period).toMatchObject({ kind: "month", year: 2026, month: 12 });
    expect(entry.parsed.lines).toHaveLength(lines.length);
    expect(entry.recordCount).toBe(7);
    expect(entry.recordLines).toEqual(entry.parsed.recordLines);
    expect(entry.parsed.recordLines).toBe(entry.recordLines);
    expect(entry.recordLines.map((record) => record.lineIndex)).toEqual([
      2, 5, 10, 16, 20, 26, 27
    ]);
    expect(entry.recordLines.map((record) => record.dayKey)).toEqual([
      "2026-12-25",
      "2026-12-25",
      "2026-12-24",
      "2026-12-23",
      "2026-12-22",
      "2026-12-22",
      "2026-12-22"
    ]);
    expect(entry.recordLines.map((record) => record.markerId)).toEqual([
      "c1",
      "c1",
      "c2",
      "c3",
      "c4",
      "c4",
      "c4"
    ]);

    const first = entry.recordLines[0];
    expect(first).toMatchObject({
      lineIndex: 2,
      dayKey: "2026-12-25",
      timeStart: "09:41",
      linkTarget: "笔记/A",
      alias: "A",
      markerIndex: 0
    });
    expect(first?.stats?.total).toBe(10);
    expect(entry.recordLines[1]?.summary).toMatchObject({ kind: "ai", text: "总结文本。" });
    expect(entry.recordLines[2]).toMatchObject({ lineIndex: 10, deleted: true, dayKey: "2026-12-24" });
    expect(entry.recordLines[3]).toMatchObject({ lineIndex: 16, sealed: true, dayKey: "2026-12-23" });
    expect(entry.recordLines[6]).toMatchObject({ lineIndex: 27, dayKey: "2026-12-22" });

    // Only lines inside a valid day block keep a parsed record.
    for (const index of [0, 1, 3, 4, 6, 7, 8, 9, 11, 12, 13, 14, 15, 17, 18, 19, 21, 22, 23, 24, 25]) {
      expect(entry.parsed.lines[index]?.record, `line ${index}`).toBeUndefined();
    }
    expect(entry.parsed.lines[2]?.record?.dayKey).toBe("2026-12-25");
    expect(entry.parsed.lines[2]?.text).toBe(lines[2]);
    expect(entry.parsed.lines[2]?.eol).toBe("\r\n");
    expect(entry.parsed.lines[27]?.eol).toBe("");
    expect(entry.parsed.groups).toHaveLength(7);
    expect(entry.parsed.groupsByKey.get("笔记/A")?.records.map((record) => record.lineIndex)).toEqual([2]);
    expect(entry.parsed.groupsByKey.get("笔记/C")?.records).toHaveLength(1);
  });

  it("标题之前的记录、无有效标题的区块与跨月标题下的记录全部忽略", () => {
    const before = parseHistoryFile({
      path: `${ROOT}/2026-12.md`,
      raw: [
        "- 09:00 [[Pre]] %% ncl:p:0 %%",
        "手写开头",
        "## 2026-12-25",
        "- 09:10 [[Post]] %% ncl:p:1 %%"
      ].join("\n")
    });
    expect(before.recordLines.map((record) => [record.lineIndex, record.linkTarget, record.dayKey])).toEqual([
      [3, "Post", "2026-12-25"]
    ]);

    const noHeading = parseHistoryFile({
      path: `${ROOT}/2026-12.md`,
      raw: [
        "- 09:00 [[A]] %% ncl:a:0 %%",
        "## 2026-12-01（非标准标题）",
        "- 09:10 [[B]] %% ncl:b:0 %%",
        "### 2026-12-02",
        "- 09:20 [[C]] %% ncl:c:0 %%"
      ].join("\n")
    });
    expect(noHeading.recordLines).toEqual([]);
    expect(noHeading.recordCount).toBe(0);
    expect(noHeading.parsed.lines.every((line) => line.record === undefined)).toBe(true);

    const crossMonth = parseHistoryFile({
      path: `${ROOT}/2026-12.md`,
      raw: [
        "## 2027-01-01",
        "- 09:00 [[Next]] %% ncl:n:0 %%",
        "## 2026-11-30",
        "- 09:10 [[Prev]] %% ncl:v:0 %%",
        "## 2026-12-01",
        "- 09:20 [[Ok]] %% ncl:o:0 %%"
      ].join("\n")
    });
    expect(crossMonth.recordLines.map((record) => [record.lineIndex, record.linkTarget, record.dayKey])).toEqual([
      [5, "Ok", "2026-12-01"]
    ]);
  });

  it("旧日/周/月/季/年文件、冲突副本与未知文件名不产生带日期记录（结构仍兼容）", () => {
    const body = "## 2026-12-25\n\n- 09:00 [[A]] · 改 2 字（+2 / -0 / ~0） %% ncl:a:0 %%\n";
    for (const name of [
      "2026-12-25.md",
      "2026-W52.md",
      "2026-Q4.md",
      "2026.md",
      "随手记.md",
      "2026-12.md.冲突副本-20261225-090000.md",
      "2026-12.sync-conflict-abc.md"
    ]) {
      const entry = parseHistoryFile({ path: `${ROOT}/${name}`, raw: body });
      expect(entry.period.kind, name).toBe("unknown");
      expect(entry.recordLines, name).toEqual([]);
      expect(entry.recordCount, name).toBe(0);
      expect(entry.parsed.lines.every((line) => line.record === undefined), name).toBe(true);
      expect(entry.raw, name).toBe(body);
    }
    const conflict = parseHistoryFile({
      path: `${ROOT}/2026-12.md.冲突副本-20261225-090000.md`,
      raw: body
    });
    expect(conflict.period.isConflictCopy).toBe(true);
    expect(conflict.period.label).toBe("2026-12.md.冲突副本-20261225-090000");
  });

  it("纯 LF、无末尾换行、重复日期标题与不同 EOL 都能准确保留行号", () => {
    const lf = parseHistoryFile({
      path: `${ROOT}/2026-12.md`,
      raw: "## 2026-12-25\n\n- 09:00 [[A]] %% ncl:a:0 %%\n\n## 2026-12-24\n- 08:00 [[B]] %% ncl:b:0 %%"
    });
    expect(lf.recordLines.map((record) => [record.lineIndex, record.dayKey])).toEqual([
      [2, "2026-12-25"],
      [5, "2026-12-24"]
    ]);

    const cr = parseHistoryFile({
      path: `${ROOT}/2026-12.md`,
      raw: "## 2026-12-25\r\r- 09:00 [[A]] %% ncl:a:0 %%\r## 2026-12-24\r- 09:10 [[B]] %% ncl:b:0 %%"
    });
    expect(cr.recordLines.map((record) => [record.lineIndex, record.dayKey])).toEqual([
      [2, "2026-12-25"],
      [4, "2026-12-24"]
    ]);

    const duplicated = parseHistoryFile({
      path: `${ROOT}/2026-12.md`,
      raw: [
        "## 2026-12-25",
        "- 09:00 [[A]] %% ncl:a:0 %%",
        "## 2026-12-24",
        "- 10:00 [[B]] %% ncl:b:0 %%",
        "## 2026-12-25",
        "- 11:00 [[C]] %% ncl:c:0 %%"
      ].join("\n")
    });
    expect(duplicated.recordLines.map((record) => [record.lineIndex, record.dayKey, record.markerId])).toEqual([
      [1, "2026-12-25", "a"],
      [3, "2026-12-24", "b"],
      [5, "2026-12-25", "c"]
    ]);
  });
});

describe("活跃计数、默认月份与日历纯函数", () => {
  it("buildActivityCounts 按每条记录的 dayKey 计数，同一天求和，忽略旧文件/副本/非 Markdown，可按年过滤", () => {
    const files: HistoryFileInputLike[] = [
      monthlyFile("2026-12.md", [
        ["2026-12-24", [rec("09:00", "A", "c1")]],
        ["2026-12-25", [rec("09:00", "A", "c2"), rec("09:10", "B", "c3")]],
        ["2026-12-25", [rec("10:00", "C", "c4")]]
      ]),
      monthlyFile("2026-11.md", [
        ["2026-11-05", [rec("09:00", "A", "c5"), rec("09:10", "A", "c6")]]
      ]),
      raw(`${ROOT}/2026-12-25.md`, [`## 2026-12-25`, "", rec("09:00", "A", "oldDay")].join("\n")),
      raw(`${ROOT}/2026-12.md.冲突副本-1.md`, [`## 2026-12-25`, "", rec("09:00", "A", "copy")].join("\n")),
      raw(`${ROOT}/2026-12.txt`, [`## 2026-12-25`, "", rec("09:00", "A", "txt")].join("\n"))
    ];
    const counts = buildActivityCounts(files);
    expect([...counts.entries()].sort()).toEqual([
      ["2026-11-05", 2],
      ["2026-12-24", 1],
      ["2026-12-25", 3]
    ]);
    expect([...buildActivityCounts(files, 2026).entries()].sort()).toEqual([
      ["2026-11-05", 2],
      ["2026-12-24", 1],
      ["2026-12-25", 3]
    ]);
    expect(buildActivityCounts(files, 2025).size).toBe(0);
    expect(buildActivityCounts(files, 2027).size).toBe(0);
  });

  it("默认月份定位：当前月有记录保持当前月，否则取最近有记录的过去月份", () => {
    const emptyCurrent = monthlyFile("2026-12.md", [["2026-12-25", []]]);
    const files = [
      monthlyFile("2026-10.md", [["2026-10-03", [rec("09:00", "A", "a0")]]]),
      monthlyFile("2026-11.md", [["2026-11-05", [rec("09:00", "A", "a1")]]]),
      monthlyFile("2027-01.md", [["2027-01-02", [rec("09:00", "A", "a2")]]]),
      emptyCurrent,
      raw(`${ROOT}/2026-12-20.md`, [`## 2026-12-20`, "", rec("09:00", "A", "legacyDay")].join("\n"))
    ];
    expect(pickDefaultMonthAnchor(files, new Date(2026, 11, 25))).toEqual(new Date(2026, 10, 1));
    const withCurrent = [
      ...files,
      monthlyFile("2026-12.md", [["2026-12-25", [rec("09:00", "A", "a4")]]])
    ];
    expect(pickDefaultMonthAnchor(withCurrent, new Date(2026, 11, 25))).toEqual(new Date(2026, 11, 1));
    expect(pickDefaultMonthAnchor([emptyCurrent], new Date(2026, 11, 25))).toEqual(new Date(2026, 11, 1));
    expect(pickDefaultMonthAnchor(new Map([["2026-11-05", 1]]), new Date(2026, 11, 25))).toEqual(
      new Date(2026, 10, 1)
    );
    const futureOnly = [monthlyFile("2027-02.md", [["2027-02-01", [rec("09:00", "A", "f")]]])];
    expect(pickDefaultMonthAnchor(futureOnly, new Date(2026, 11, 25))).toEqual(new Date(2027, 1, 1));
  });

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
    expect(activityLevel(5, 5)).toBe(4);
    expect(activityLevel(9, 10)).toBe(4);
    expect(activityLevel(10, 5)).toBe(4);
  });

  it("周视图固定周一至周日 7 天，跨年周覆盖 12-28 至 01-03", () => {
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

    const crossYear = buildWeekActivity(
      new Date(2026, 11, 31),
      new Map([
        ["2026-12-31", 2],
        ["2027-01-01", 5],
        ["2027-01-03", 1]
      ]),
      new Date(2027, 0, 1, 9, 0)
    );
    expect(crossYear.startKey).toBe("2026-12-28");
    expect(crossYear.endKey).toBe("2027-01-03");
    expect(crossYear.days.map((day) => day.dateKey)).toEqual([
      "2026-12-28",
      "2026-12-29",
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
      "2027-01-02",
      "2027-01-03"
    ]);
    expect(crossYear.days[4]).toMatchObject({ year: 2027, month: 1, level: 4, isToday: true });
    expect(crossYear.days[3]?.level).toBe(2);
    expect(crossYear.total).toBe(8);
    expect(crossYear.activeDays).toBe(3);
  });

  it("月视图：2026-12 为 5 行 35 格；闰年 2 月与 4 行 2 月正确", () => {
    const counts = new Map<string, number>([
      ["2026-12-01", 1],
      ["2026-12-25", 3],
      ["2026-12-31", 2],
      ["2027-01-01", 99]
    ]);
    const month = buildMonthActivity(2026, 12, counts, TODAY);
    expect(month).toMatchObject({
      year: 2026,
      month: 12,
      label: "2026 年 12 月",
      leadingPadding: 1,
      rows: 5,
      trailingPadding: 3,
      total: 6,
      activeDays: 3,
      max: 3
    });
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
      count: 1,
      level: 2
    });
    expect(month.cells[31]).toMatchObject({
      dateKey: "2026-12-31",
      weekday: 3,
      count: 2,
      level: 3,
      isPadding: false
    });
    for (const index of [32, 33, 34]) {
      expect(month.cells[index]).toMatchObject({ isPadding: true, count: 0, level: 0 });
    }
    for (let index = 0; index < month.cells.length; index += 1) {
      expect(month.cells[index]?.weekday).toBe(index % 7);
    }
    expect(month.days.find((day) => day.dateKey === "2026-12-25")).toMatchObject({
      count: 3,
      level: 4,
      isToday: true,
      dayOfMonth: 25,
      weekday: 4
    });

    const leap = buildMonthActivity(2024, 2, new Map([["2024-02-29", 1]]), new Date(2024, 1, 29));
    expect(leap).toMatchObject({ leadingPadding: 3, rows: 5, trailingPadding: 3, total: 1, activeDays: 1 });
    expect(leap.days).toHaveLength(29);
    expect(leap.days[28]).toMatchObject({ dateKey: "2024-02-29", dayOfMonth: 29, weekday: 3, level: 4 });

    const nonLeap = buildMonthActivity(2026, 2, new Map(), TODAY);
    expect(nonLeap).toMatchObject({ leadingPadding: 6, rows: 5, trailingPadding: 1, total: 0, max: 0 });
    expect(nonLeap.days).toHaveLength(28);
    expect(nonLeap.days[27]?.dateKey).toBe("2026-02-28");
    expect(nonLeap.cells.every((cell) => cell.level === 0)).toBe(true);

    const fourRows = buildMonthActivity(2021, 2, new Map(), TODAY);
    expect(fourRows).toMatchObject({ leadingPadding: 0, rows: 4, trailingPadding: 0, total: 0, max: 0 });
    expect(fourRows.cells).toHaveLength(28);
    expect(fourRows.days[0]).toMatchObject({ dateKey: "2021-02-01", weekday: 0 });
  });

  it("年视图固定 12 个迷你月历，年度汇总并只按全年最大值分档", () => {
    const counts = new Map<string, number>([
      ["2026-01-01", 1],
      ["2026-06-15", 5],
      ["2026-12-25", 10],
      ["2025-12-25", 999],
      ["2027-01-01", 999]
    ]);
    const year = buildYearActivity(2026, counts, TODAY);
    expect(year).toMatchObject({ year: 2026, label: "2026 年", total: 16, activeDays: 3, max: 10 });
    expect(year.months.map((month) => month.month)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(year.months[0]?.label).toBe("2026 年 1 月");
    expect(year.months[11]?.label).toBe("2026 年 12 月");
    expect(year.months.every((month) => month.cells.length % 7 === 0)).toBe(true);
    expect(year.months.every((month) => month.weeks.every((week) => week.length === 7))).toBe(true);
    expect(year.months[0]?.days[0]).toMatchObject({
      dateKey: "2026-01-01",
      count: 1,
      level: 1,
      isToday: false
    });
    expect(year.months[5]?.days.find((day) => day.dateKey === "2026-06-15")?.level).toBe(2);
    expect(year.months[11]?.days.find((day) => day.dateKey === "2026-12-25")).toMatchObject({
      count: 10,
      level: 4,
      isToday: true
    });
  });

  it("周期范围与活跃步进：周/月/年/全部，月份周期与范围相交判定", () => {
    expect(getWeekStart(new Date(2026, 11, 27, 23, 59))).toEqual(new Date(2026, 11, 21));
    expect(getWeekStart(new Date(2026, 11, 21)).getDate()).toBe(21);
    expect(getWeekStart(new Date(2026, 11, 28)).getDate()).toBe(28);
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
    expect(createHistoryRange("all", new Date(2026, 11, 25))).toMatchObject({
      label: "全部时间",
      start: null,
      endExclusive: null
    });

    const dec = parseRecordPeriod(`${ROOT}/2026-12.md`);
    const jan = parseRecordPeriod(`${ROOT}/2027-01.md`);
    expect(periodMatchesRange(dec, "all", new Date(2027, 5, 1))).toBe(true);
    expect(periodMatchesRange(dec, "week", new Date(2026, 11, 25))).toBe(true);
    expect(periodMatchesRange(dec, "week", new Date(2027, 0, 4))).toBe(false);
    expect(periodMatchesRange(dec, "month", new Date(2026, 11, 15))).toBe(true);
    expect(periodMatchesRange(dec, "month", new Date(2027, 0, 15))).toBe(false);
    expect(periodMatchesRange(dec, "year", new Date(2026, 5, 1))).toBe(true);
    expect(periodMatchesRange(dec, "year", new Date(2027, 5, 1))).toBe(false);
    expect(periodMatchesRange(jan, "year", new Date(2026, 5, 1))).toBe(false);
    expect(periodMatchesRange(jan, "week", new Date(2026, 11, 31))).toBe(true);
    expect(periodMatchesRange(jan, "year", new Date(2027, 5, 1))).toBe(true);
    expect(periodMatchesRange(parseRecordPeriod(`${ROOT}/2026-12-25.md`), "all", TODAY)).toBe(true);
    expect(periodMatchesRange(parseRecordPeriod(`${ROOT}/2026-12-25.md`), "week", TODAY)).toBe(false);
  });
});

describe("时间线：按记录日期过滤、按日分组与排序", () => {
  const dec = monthlyFile("2026-12.md", [
    ["2026-12-20", [rec("09:00", "A", "m1220")]],
    ["2026-11-30", [rec("09:00", "A", "mCrossMonth")]],
    ["2026-12-24", [rec("09:10", "A", "m1224")]],
    ["2026-12-25", [rec("09:00", "A", "m1225a", 0), rec("10:00", "B|B", "m1225b", 1)]],
    ["2026-12-31", [rec("11:00", "A", "m1231")]]
  ]);
  const nov = monthlyFile("2026-11.md", [
    ["2026-11-28", [rec("09:00", "C", "n1128")]],
    ["2026-11-29", [rec("09:10", "C", "n1129")]]
  ]);
  const jan = monthlyFile("2027-01.md", [
    ["2027-01-01", [rec("09:00", "D", "j0101")]],
    ["2027-01-02", [rec("09:10", "D", "j0102")]]
  ]);
  const feb = monthlyFile("2027-02.md", [["2027-02-01", [rec("09:00", "E", "f0201")]]]);
  const files = [dec, nov, jan, feb];

  it("跨年周按每条记录日期筛选两个月份文件，不整月纳入；月/年/全部同理", () => {
    const week = timeline(files, { mode: "week", anchor: new Date(2026, 11, 31) });
    expect(week.rangeLabel).toBe("2026-12-28 – 2027-01-03");
    expect(week.groups.map((group) => group.dayKey)).toEqual([
      "2027-01-02",
      "2027-01-01",
      "2026-12-31"
    ]);
    expect(week.items.map((item) => item.record.markerId)).toEqual(["j0102", "j0101", "m1231"]);
    expect(week.stats.recordCount).toBe(3);
    expect(week.scopeCount).toBe(3);
    expect(week.scopeDayRecordCount).toBe(3);
    expect(week.scopeDayFilesWithRecords).toBe(2);
    expect(week.filesInRootWithRecords).toBe(4);
    expect(week.rootRecordCount).toBe(10);
    expect(week.activityTotals).toEqual({ total: 3, activeDays: 3 });

    const weekBefore = timeline(files, { mode: "week", anchor: new Date(2026, 11, 25) });
    expect(weekBefore.groups.map((group) => group.dayKey)).toEqual(["2026-12-25", "2026-12-24"]);
    expect(weekBefore.items.map((item) => item.record.markerId)).toEqual([
      "m1225b",
      "m1225a",
      "m1224"
    ]);
    expect(weekBefore.activityTotals).toEqual({ total: 3, activeDays: 2 });

    const month = timeline(files, { mode: "month", anchor: new Date(2026, 11, 15) });
    expect(month.groups.map((group) => group.dayKey)).toEqual([
      "2026-12-31",
      "2026-12-25",
      "2026-12-24",
      "2026-12-20"
    ]);
    expect(month.items.map((item) => item.record.markerId)).toEqual([
      "m1231",
      "m1225b",
      "m1225a",
      "m1224",
      "m1220"
    ]);
    expect(month.scopeCount).toBe(5);
    expect(month.scopeDayFilesWithRecords).toBe(1);
    expect(month.rootRecordCount).toBe(10);
    expect(month.activityTotals).toEqual({ total: 5, activeDays: 4 });

    const year = timeline(files, { mode: "year", anchor: new Date(2026, 5, 1) });
    expect(year.groups.map((group) => group.dayKey)).toEqual([
      "2026-12-31",
      "2026-12-25",
      "2026-12-24",
      "2026-12-20",
      "2026-11-29",
      "2026-11-28"
    ]);
    expect(year.items.map((item) => item.record.markerId)).toEqual([
      "m1231",
      "m1225b",
      "m1225a",
      "m1224",
      "m1220",
      "n1129",
      "n1128"
    ]);
    expect(year.scopeCount).toBe(7);
    expect(year.scopeDayFilesWithRecords).toBe(2);
    expect(year.activityTotals).toEqual({ total: 7, activeDays: 6 });

    const all = timeline(files, { mode: "all", anchor: new Date(2026, 5, 1) });
    expect(all.groups.map((group) => group.dayKey)).toEqual([
      "2027-02-01",
      "2027-01-02",
      "2027-01-01",
      "2026-12-31",
      "2026-12-25",
      "2026-12-24",
      "2026-12-20",
      "2026-11-29",
      "2026-11-28"
    ]);
    expect(all.items.map((item) => item.record.markerId)).toEqual([
      "f0201",
      "j0102",
      "j0101",
      "m1231",
      "m1225b",
      "m1225a",
      "m1224",
      "m1220",
      "n1129",
      "n1128"
    ]);
    expect(all.scopeCount).toBe(10);
    expect(all.filesInRootWithRecords).toBe(4);
    expect(all.scopeDayFilesWithRecords).toBe(4);
    expect(all.activityTotals).toEqual({ total: 10, activeDays: 9 });

    const janMonth = timeline(files, { mode: "month", anchor: new Date(2027, 0, 15) });
    expect(janMonth.items.map((item) => item.record.markerId)).toEqual(["j0102", "j0101"]);
    expect(janMonth.activityTotals).toEqual({ total: 2, activeDays: 2 });
    const year2027 = timeline(files, { mode: "year", anchor: new Date(2027, 5, 1) });
    expect(year2027.items.map((item) => item.record.markerId)).toEqual(["f0201", "j0102", "j0101"]);
    expect(year2027.activityTotals).toEqual({ total: 3, activeDays: 3 });
  });

  it("日期区块分组：每个日期一组、最新在前、组内行号倒序；id/lineIndex/dayKey/periodInfo 精确", () => {
    const text = [
      "## 2026-12-25",
      "",
      "- 09:00 [[A]] · 改 10 字（+8 / -2 / ~0） · AI 总结：第一段。 %% ncl:s1:0 %%",
      "手写段落",
      "- 10:00–11:00 [[A]] · 改 5 字（+5 / -0 / ~0） · 本地回退（调用失败）：回退。 %% ncl:s2:0 %%",
      "## 2026-12-24",
      "",
      "- 08:00 [[B]] · AI 总结：昨天。 %% ncl:s3:0 %%",
      "## 2026-12-25",
      "",
      "- 12:00 [[A]] · 改 3 字（+3 / -0 / ~0） · 新的摘要正文。 %% ncl:s4:0 %%"
    ].join("\n");
    const files = [inRoot("2026-12.md", [text])];
    // raw() joins array entries with "\n"; pass the full text as one entry keeps line indexes exact.
    const model = timeline(files);
    expect(model.groups.map((group) => group.displayLabel)).toEqual([
      "2026-12-25 · 周五",
      "2026-12-24 · 周四"
    ]);
    expect(model.groups.map((group) => group.groupKey)).toEqual([
      `${ROOT}/2026-12.md#2026-12-25`,
      `${ROOT}/2026-12.md#2026-12-24`
    ]);
    expect(model.groups.map((group) => group.dayKey)).toEqual(["2026-12-25", "2026-12-24"]);
    expect(model.groups.map((group) => group.recordCount)).toEqual([3, 1]);
    expect(model.groups.map((group) => group.shownCount)).toEqual([3, 1]);

    const first = model.groups[0];
    expect(first).toMatchObject({
      targetPath: `${ROOT}/2026-12.md`,
      fileName: "2026-12.md",
      dateKnown: true,
      isConflictCopy: false
    });
    expect(first?.periodInfo.kind).toBe("month");
    expect(first?.periodInfo.label).toBe("2026 年 12 月");
    expect(first?.records.map((item) => item.lineIndex)).toEqual([10, 4, 2]);
    expect(first?.records.map((item) => item.id)).toEqual([
      `${ROOT}/2026-12.md|10`,
      `${ROOT}/2026-12.md|4`,
      `${ROOT}/2026-12.md|2`
    ]);
    expect(first?.records.map((item) => item.record.markerId)).toEqual(["s4", "s2", "s1"]);
    expect(first?.records.map((item) => item.dateKey)).toEqual([
      "2026-12-25",
      "2026-12-25",
      "2026-12-25"
    ]);
    expect(first?.records.map((item) => item.record.dayKey)).toEqual([
      "2026-12-25",
      "2026-12-25",
      "2026-12-25"
    ]);
    expect(first?.records.every((item) => item.targetPath === `${ROOT}/2026-12.md`)).toBe(true);
    expect(first?.records.every((item) => item.fileName === "2026-12.md")).toBe(true);
    expect(first?.records[0]?.record.summary).toMatchObject({ kind: "ai", text: "新的摘要正文。" });
    expect(first?.records[1]?.record.summary).toMatchObject({
      kind: "local-fallback",
      text: "回退。"
    });
    expect(first?.records[1]?.record.timeEnd).toBe("11:00");
    expect(first?.records[2]?.record.summary).toMatchObject({ kind: "ai", text: "第一段。" });

    const second = model.groups[1];
    expect(second?.records.map((item) => item.lineIndex)).toEqual([7]);
    expect(second?.records[0]).toMatchObject({
      id: `${ROOT}/2026-12.md|7`,
      dateKey: "2026-12-24",
      fileName: "2026-12.md"
    });
    expect(second?.records[0]?.record.dayKey).toBe("2026-12-24");

    expect(model.items).toEqual(flattenTimeline(model.groups));
    expect(model.items.map((item) => item.id)).toEqual([
      `${ROOT}/2026-12.md|10`,
      `${ROOT}/2026-12.md|4`,
      `${ROOT}/2026-12.md|2`,
      `${ROOT}/2026-12.md|7`
    ]);
    expect(model.visibleItems).toEqual(model.items);
    expect(model.stats).toEqual({
      recordCount: 4,
      noteCount: 2,
      netCharacters: 18,
      missingStatsCount: 1,
      deletedCount: 0,
      sealedCount: 0,
      mergedCount: 0
    });
    expect(model.scopeDayFilesWithRecords).toBe(1);
    expect(model.filesInRootWithRecords).toBe(1);
    expect(model.scopeNonDayRecordCount).toBe(0);
    expect(model.hasNonDayRecordFiles).toBe(false);
    expect(model.unknownDateFileCount).toBe(0);
    expect(model.conflictCopyFileCount).toBe(0);
    expect(model.unrecognizedAndCopyFileCount).toBe(0);
    expect(model.scopeUnknownOrCopyRecordCount).toBe(0);
  });
});

describe("筛选、搜索、统计与来源排行", () => {
  it("摘要来源：AI 仅匹配有效 AI 摘要（含 D4 无前缀正文），本地回退包含 local-fallback 与 local-merge", () => {
    const files = [
      monthlyFile("2026-12.md", [
        [
          "2026-12-25",
          [
            "- 09:00 [[A]] · AI 总结：AI 摘要。 %% ncl:a:0 %%",
            "- 10:00 [[A]] · 本地回退（未配置 AI）：回退摘要。 %% ncl:b:0 %%",
            "- 11:00 [[A]] · 本地合并（调用失败）：本地合并摘要。 %% ncl:merge-c:0 %%",
            "- 12:00 [[A]] · 改 3 字（+3 / -0 / ~0） %% ncl:d:0 %%",
            "- 13:00 [[A]] · 改 5 字（+5 / -0 / ~0） · 直接成文的新摘要，含 · 分隔与：冒号。 %% ncl:new-ai:0 %%"
          ]
        ]
      ])
    ];
    const all = timeline(files);
    expect(all.stats.recordCount).toBe(5);
    expect(all.stats).toMatchObject({
      noteCount: 1,
      netCharacters: 8,
      missingStatsCount: 3,
      deletedCount: 0,
      sealedCount: 0,
      mergedCount: 1
    });
    expect(all.hasActiveFilters).toBe(false);

    const ai = timeline(files, { filters: { summarySource: "ai" } });
    expect(ai.items.map((item) => item.record.markerId)).toEqual(["new-ai", "a"]);
    expect(ai.items.map((item) => item.record.summary?.kind)).toEqual(["ai", "ai"]);
    expect(ai.items[0]?.record.summary).toMatchObject({
      kind: "ai",
      text: "直接成文的新摘要，含 · 分隔与：冒号。"
    });
    expect(ai.items[0]?.record.summary?.label).not.toContain("本地回退");
    expect(ai.items[0]?.record.stats?.total).toBe(5);
    expect(ai.items[1]?.record.summary).toMatchObject({ kind: "ai", text: "AI 摘要。" });
    expect(ai.hasActiveFilters).toBe(true);

    const local = timeline(files, { filters: { summarySource: "local-fallback" } });
    expect(local.items.map((item) => item.record.markerId)).toEqual(["merge-c", "b"]);
    expect(local.items.map((item) => item.record.summary?.kind)).toEqual(["local-merge", "local-fallback"]);
    expect(local.items[0]?.record.summary?.text).toBe("本地合并摘要。");
    expect(local.items[1]?.record.summary?.text).toBe("回退摘要。");
    expect(local.totalFilteredCount).toBe(2);
    expect(local.stats.recordCount).toBe(2);
  });

  it("状态多选组内 OR：已删除 / 合并 / 同步前快照，合并标记按 merge- 前缀或 merged 字段判定", () => {
    const files = [
      monthlyFile("2026-12.md", [
        [
          "2026-12-25",
          [
            "- 08:00 ~~[[A]]~~（已删除） %% ncl:deleted:0 %%",
            "- 09:00 [[A]] %% ncl:merge-abc:0 %%",
            "- 10:00 [[A]]（同步前快照） %% ncl:sealed:0 %%",
            "- 11:00 [[A]] %% ncl:plain:0 %%",
            "- 12:00 ~~[[A]]~~（已删除）（同步前快照） %% ncl:both:0 %%"
          ]
        ]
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
    expect(merged(["deleted", "merged", "sealed"])).toMatchObject({ totalFilteredCount: 4, shownCount: 4 });
    expect(merged([]).items).toHaveLength(5);
    expect(timeline(files).stats.mergedCount).toBe(1);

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
    const syntheticMerged = {
      ...synthetic,
      isMerged: true,
      record: { ...synthetic.record, merged: true } as never
    };
    expect(matchesHistoryFilters(syntheticMerged, filters({ statuses: ["merged"] }))).toBe(true);
    expect(matchesHistoryFilters(syntheticMerged, filters({ statuses: ["deleted"] }))).toBe(false);
  });

  it("摘要来源、状态、来源笔记、搜索与指定日期组合为 AND", () => {
    const files = [
      monthlyFile("2026-12.md", [
        [
          "2026-12-24",
          ["- 09:00 [[Folder/Alpha]]（同步前快照） · AI 总结：复盘昨天。 %% ncl:e:0 %%"]
        ],
        [
          "2026-12-25",
          [
            "- 09:00 [[Folder/Alpha|Alpha]]（同步前快照） · AI 总结：复盘 ReAct 循环。 %% ncl:a:0 %%",
            "- 10:00 [[Folder/Alpha|Alpha]]（同步前快照） · 本地回退（调用失败）：复盘失败。 %% ncl:b:0 %%",
            "- 11:00 [[Folder/Beta]] · AI 总结：复盘另一篇。 %% ncl:c:0 %%",
            "- 12:00 ~~[[Folder/Alpha]]~~（已删除） · AI 总结：复盘删除。 %% ncl:d:0 %%"
          ]
        ]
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
    expect(combined.groups.map((group) => group.dayKey)).toEqual(["2026-12-25"]);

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
        filters: {
          summarySource: "ai",
          statuses: ["deleted", "sealed"],
          sourceNoteKey: "Folder/Alpha",
          search: "复盘"
        }
      }).items.map((item) => item.record.markerId)
    ).toEqual(["d", "a", "e"]);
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

  it("搜索为 trim 后大小写不敏感字面子串，覆盖别名、链接路径、摘要正文、日期与月记文件名", () => {
    const files = [
      monthlyFile("2026-12.md", [
        [
          "2026-12-24",
          ["- 11:00 [[Folder/Gamma]] · AI 总结：复盘。 %% ncl:c:0 %%"]
        ],
        [
          "2026-12-25",
          [
            "- 09:00 [[Folder/Notes|Alpha 标题]] · AI 总结：学习 ReAct 循环与正则 [a-z]+ 字面量。 %% ncl:a:0 %%",
            "- 10:00 [[Folder/Beta]] · AI 总结：普通记录。 %% ncl:b:0 %%"
          ]
        ]
      ])
    ];
    const search = (query: string) =>
      timeline(files, { filters: { search: query } }).items.map((item) => item.record.markerId);
    expect(search(" ALPHA ")).toEqual(["a"]);
    expect(search("alpha 标题")).toEqual(["a"]);
    expect(search("folder/notes")).toEqual(["a"]);
    expect(search("REACT")).toEqual(["a"]);
    expect(search("复盘")).toEqual(["c"]);
    expect(search("2026-12.md")).toEqual(["b", "a", "c"]);
    expect(search("2026-12-24")).toEqual(["c"]);
    expect(search("[a-z]+")).toEqual(["a"]);
    expect(search("^a.*")).toEqual([]);
    expect(search("不存在的查询")).toEqual([]);
    expect(search("   ")).toHaveLength(3);
    expect(timeline(files, { filters: { search: "  ALPHA " } }).hasActiveFilters).toBe(true);
    expect(timeline(files, { filters: { search: "   " } }).hasActiveFilters).toBe(false);
  });

  it("指定日期筛选按记录 dayKey 匹配（月记内下钻），范围外或跨月同号不匹配", () => {
    const files = [
      monthlyFile("2026-12.md", [
        ["2026-12-24", [rec("09:00", "A", "d24")]],
        ["2026-12-25", [rec("09:00", "A", "d25a"), rec("10:00", "A", "d25b")]]
      ]),
      monthlyFile("2026-11.md", [["2026-11-25", [rec("09:00", "A", "n25")]]])
    ];
    const day = timeline(files, {
      mode: "month",
      anchor: new Date(2026, 11, 1),
      filters: { dayKey: "2026-12-25" }
    });
    expect(day.items.map((item) => item.record.markerId)).toEqual(["d25b", "d25a"]);
    expect(day.groups.map((group) => group.fileName)).toEqual(["2026-12.md"]);
    expect(day.groups.map((group) => group.dayKey)).toEqual(["2026-12-25"]);
    expect(day.hasActiveFilters).toBe(true);
    expect(day.stats.recordCount).toBe(2);
    expect(day.items.every((item) => item.dateKey === "2026-12-25")).toBe(true);
    expect(day.items.every((item) => item.periodInfo.kind === "month")).toBe(true);
    expect(matchesHistoryFilters(day.items[0] as RecordTimelineItem, filters({ dayKey: "2026-12-25" }))).toBe(true);
    expect(matchesHistoryFilters(day.items[0] as RecordTimelineItem, filters({ dayKey: "2026-12-24" }))).toBe(false);

    const empty = timeline(files, {
      mode: "month",
      anchor: new Date(2026, 11, 1),
      filters: { dayKey: "2026-12-23" }
    });
    expect(empty.items).toHaveLength(0);
    expect(empty.groups).toEqual([]);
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
    const otherMonth = timeline(files, {
      mode: "month",
      anchor: new Date(2026, 10, 1),
      filters: { dayKey: "2026-12-25" }
    });
    expect(otherMonth.items).toHaveLength(0);
    const weekOutside = timeline(files, {
      mode: "week",
      anchor: new Date(2026, 11, 28),
      filters: { dayKey: "2026-12-25" }
    });
    expect(weekOutside.items).toHaveLength(0);
    const weekInside = timeline(files, {
      mode: "week",
      anchor: new Date(2026, 11, 25),
      filters: { dayKey: "2026-12-25" }
    });
    expect(weekInside.items.map((item) => item.record.markerId)).toEqual(["d25b", "d25a"]);
  });

  it("来源排行按规范化 linkTarget 聚合、前 5 计数、受范围日期与 dayKey 约束但不受其他筛选影响", () => {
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
      monthlyFile("2026-12.md", [
        ["2026-12-24", ["- 09:00 [[Note/H]] %% ncl:h:1 %%"]],
        ["2026-12-25", bodies]
      ]),
      monthlyFile("2026-11.md", [["2026-11-05", ["- 09:00 [[Note/I]] %% ncl:i1:0 %%"] ]])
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

    const allTime = timeline(files, { mode: "all", anchor: new Date(2026, 11, 25) });
    expect(allTime.items.map((item) => item.record.markerId)).toContain("i1");
    expect(allTime.scopeCount).toBe(14);
  });

  it("纯函数 buildSourceRanking：按计数降序、键名升序、首个别名优先，无条目返回空列表", () => {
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
      [mk("A"), mk("B.md", "B 别名"), mk("B.md"), mk("C"), mk("D"), mk("E"), mk("F")],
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
});

describe("分页、根目录过滤、兼容字段与空态", () => {
  it("首屏分批：默认最多 30 条，按日期分组前缀截断，可继续加载剩余，组内显示计数准确", () => {
    const mkLines = (prefix: string, count: number) =>
      Array.from(
        { length: count },
        (_, index) => `- 09:${String(index).padStart(2, "0")} [[A]] %% ncl:${prefix}${index}:0 %%`
      );
    const files = [
      monthlyFile("2026-12.md", [
        ["2026-12-27", mkLines("d27-", 12)],
        ["2026-12-26", mkLines("d26-", 15)],
        ["2026-12-25", mkLines("d25-", 8)]
      ])
    ];
    expect(DEFAULT_TIMELINE_BATCH_SIZE).toBe(30);
    const model = timeline(files);
    expect(model.groups.map((group) => group.dayKey)).toEqual([
      "2026-12-27",
      "2026-12-26",
      "2026-12-25"
    ]);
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
    expect(flat[26]?.record.markerId).toBe("d26-0");
    expect(flat[27]?.record.markerId).toBe("d25-7");
    expect(flat[34]?.record.markerId).toBe("d25-0");

    expect(initialBatchCount(model.groups, 30)).toBe(30);
    expect(initialBatchCount(model.groups, 40)).toBe(35);
    const allSlice = sliceTimelineForDisplay(model.groups, 100);
    expect(allSlice).toMatchObject({ shownCount: 35, totalCount: 35, hasMore: false, remainingCount: 0 });
    expect(allSlice.groups.map((group) => group.shownCount)).toEqual([12, 15, 8]);
    expect(allSlice.items).toHaveLength(35);

    const nextBatch = sliceTimelineForDisplay(model.groups, 60);
    expect(nextBatch).toMatchObject({ shownCount: 35, hasMore: false, remainingCount: 0 });

    const exactBoundary = sliceTimelineForDisplay(model.groups, 27);
    expect(exactBoundary.shownCount).toBe(27);
    expect(exactBoundary.groups.map((group) => group.shownCount)).toEqual([12, 15]);
    expect(exactBoundary.hasMore).toBe(true);
    expect(exactBoundary.remainingCount).toBe(8);

    const none = sliceTimelineForDisplay(model.groups, 0);
    expect(none).toMatchObject({
      shownCount: 0,
      totalCount: 35,
      hasMore: true,
      remainingCount: 35,
      groups: [],
      items: []
    });

    const limited = timeline(files, { limit: 5 });
    expect(limited.shownCount).toBe(5);
    expect(limited.visibleGroups.map((group) => group.shownCount)).toEqual([5]);
    expect(limited.visibleGroups.map((group) => group.recordCount)).toEqual([12]);
    expect(limited.hasMore).toBe(true);
    expect(limited.remainingCount).toBe(30);
  });

  it("根目录过滤：仅根直属月记参与；旧格式/副本/嵌套/未知全部忽略且不计入未知统计", () => {
    const files = [
      raw(`${ROOT}/2026-12.md`, monthlyBody("2026-12-25", "m12")),
      raw(`${ROOT}/2026-11.md`, monthlyBody("2026-11-05", "m11")),
      raw(`${ROOT}/2026-12-25.md`, monthlyBody("2026-12-25", "oldDay")),
      raw(`${ROOT}/2026-W52.md`, monthlyBody("2026-12-25", "oldWeek")),
      raw(`${ROOT}/2026-Q4.md`, monthlyBody("2026-12-25", "oldQuarter")),
      raw(`${ROOT}/2026.md`, monthlyBody("2026-12-25", "oldYear")),
      raw(`${ROOT}/2026-12.md.冲突副本-20261225-090000.md`, monthlyBody("2026-12-25", "copy1")),
      raw(`${ROOT}/2026-12.md.sync-conflict-abc.md`, monthlyBody("2026-12-25", "copy2")),
      raw(`${ROOT}/随手记.md`, monthlyBody("2026-12-25", "unknown")),
      raw(`${ROOT}/2026-12.MD`, monthlyBody("2026-12-25", "upperExt")),
      raw(`${ROOT}/归档/2026-12.md`, monthlyBody("2026-12-25", "nested1")),
      raw(`${ROOT}/2026/12/2026-12.md`, monthlyBody("2026-12-25", "nested2")),
      raw(`${ROOT}-备份/2026-12.md`, monthlyBody("2026-12-25", "sibling")),
      raw("其他/2026-12.md", monthlyBody("2026-12-25", "other")),
      raw(`${ROOT}/2026-12.txt`, monthlyBody("2026-12-25", "txt"))
    ];
    const model = timeline(files, { root: " 变更记录/ " });
    expect(model.items.map((item) => item.record.markerId)).toEqual(["m12", "m11"]);
    expect(model.groups.map((group) => group.fileName)).toEqual(["2026-12.md", "2026-11.md"]);
    expect(model.groups.map((group) => group.dayKey)).toEqual(["2026-12-25", "2026-11-05"]);
    expect([...model.activityCounts.entries()].sort()).toEqual([
      ["2026-11-05", 1],
      ["2026-12-25", 1]
    ]);
    expect(model.rootRecordCount).toBe(2);
    expect(model.scopeCount).toBe(2);
    expect(model.scopeDayRecordCount).toBe(2);
    expect(model.scopeNonDayRecordCount).toBe(0);
    expect(model.scopeDayFilesWithRecords).toBe(2);
    expect(model.filesInRootWithRecords).toBe(2);
    expect(model.hasNonDayRecordFiles).toBe(false);
    expect(model.unknownDateFileCount).toBe(0);
    expect(model.conflictCopyFileCount).toBe(0);
    expect(model.unrecognizedAndCopyFileCount).toBe(0);
    expect(model.scopeUnknownOrCopyRecordCount).toBe(0);

    const viaSettings = timeline(files, {
      root: undefined,
      settings: { destinationRoot: "变更记录" }
    });
    expect(viaSettings.items.map((item) => item.record.markerId)).toEqual(["m12", "m11"]);
    expect(viaSettings.scopeCount).toBe(2);

    for (const badRoot of ["", "   ", "../非法"]) {
      const empty = timeline(files, { root: badRoot });
      expect(empty.groups, badRoot).toEqual([]);
      expect(empty.items, badRoot).toEqual([]);
      expect(empty.activityCounts.size, badRoot).toBe(0);
      expect(empty.scopeCount, badRoot).toBe(0);
      expect(empty.rootRecordCount, badRoot).toBe(0);
      expect(empty.filesInRootWithRecords, badRoot).toBe(0);
      expect(empty.sourceRanking, badRoot).toEqual([]);
    }

    const unfiltered = buildRecordTimeline(
      [
        raw("任意目录/2026-12.md", monthlyBody("2026-12-25", "anywhere")),
        raw("任意目录/2026-12-25.md", monthlyBody("2026-12-25", "legacyDay")),
        raw("任意目录/2026-W52.md", monthlyBody("2026-12-25", "legacyWeek")),
        raw("任意目录/2026.md", monthlyBody("2026-12-25", "legacyYear")),
        raw("任意目录/2026-12.md.冲突副本-1.md", monthlyBody("2026-12-25", "legacyCopy"))
      ],
      { mode: "all", anchor: TODAY, today: TODAY }
    );
    expect(unfiltered.items.map((item) => item.record.markerId)).toEqual(["anywhere"]);
    expect(unfiltered.rootRecordCount).toBe(1);
    expect(unfiltered.filesInRootWithRecords).toBe(1);
    expect(unfiltered.scopeDayFilesWithRecords).toBe(1);
  });

  it("已解析文件可直接传入 buildRecordTimeline 与 buildActivityCounts，避免重复解析并保持记录对象一致", () => {
    const decFile = monthlyFile("2026-12.md", [
      [
        "2026-12-24",
        ["- 09:00 [[A]] · 改 4 字（+4 / -0 / ~0） · AI 总结：直接成文。 %% ncl:a:0 %%"]
      ],
      ["2026-12-25", ["- 10:00 [[B]] %% ncl:b:0 %%"]]
    ]);
    const novFile = monthlyFile("2026-11.md", [
      ["2026-11-05", ["- 11:00 [[C]] %% ncl:c:0 %%"]]
    ]);
    const decEntry: ParsedHistoryFile = parseHistoryFile({
      path: decFile.path,
      raw: decFile.raw ?? "",
      mtime: 100,
      size: 200
    });
    const novEntry: ParsedHistoryFile = parseHistoryFile({
      path: novFile.path,
      raw: novFile.raw ?? "",
      mtime: 101,
      size: 20
    });
    const entries = [decEntry, novEntry];
    expect(decEntry.recordCount).toBe(2);
    expect(novEntry.recordCount).toBe(1);
    expect([...buildActivityCounts(entries).entries()].sort()).toEqual([
      ["2026-11-05", 1],
      ["2026-12-24", 1],
      ["2026-12-25", 1]
    ]);
    expect([...buildActivityCounts(entries, 2026).entries()].sort()).toEqual([
      ["2026-11-05", 1],
      ["2026-12-24", 1],
      ["2026-12-25", 1]
    ]);
    expect(buildActivityCounts(entries, 2025).size).toBe(0);

    const model = timeline(entries, { mode: "month", anchor: new Date(2026, 11, 1) });
    expect(model.stats).toMatchObject({
      recordCount: 2,
      noteCount: 2,
      netCharacters: 4,
      missingStatsCount: 1
    });
    expect(model.groups.map((group) => group.dayKey)).toEqual(["2026-12-25", "2026-12-24"]);
    expect(model.groups.map((group) => group.fileName)).toEqual(["2026-12.md", "2026-12.md"]);
    expect(model.activityTotals).toEqual({ total: 2, activeDays: 2 });
    expect(model.scopeNonDayRecordCount).toBe(0);
    expect(model.scopeDayFilesWithRecords).toBe(1);
    expect(decEntry.recordLines).toContain(model.items[0]?.record);
    expect(decEntry.recordLines).toContain(model.items[1]?.record);

    const all = timeline(entries);
    expect(all.items.map((item) => item.record.markerId)).toEqual(["b", "a", "c"]);
    expect(all.stats.recordCount).toBe(3);
    expect(all.filesInRootWithRecords).toBe(2);
  });

  it("空记录月记、仅有标题/手写内容与空输入：结构可用、无伪造数据", () => {
    const handwritten = timeline([
      inRoot("2026-12.md", ["# 只有手写内容", "普通段落", "## 2026-12-25", "", "手写内容"])
    ]);
    expect(handwritten.groups).toEqual([]);
    expect(handwritten.items).toEqual([]);
    expect(handwritten.visibleGroups).toEqual([]);
    expect(handwritten.stats.recordCount).toBe(0);
    expect(handwritten.activityCounts.size).toBe(0);
    expect(handwritten.activityTotals).toEqual({ total: 0, activeDays: 0 });
    expect(handwritten.rootRecordCount).toBe(0);
    expect(handwritten.scopeCount).toBe(0);
    expect(handwritten.scopeDayRecordCount).toBe(0);
    expect(handwritten.scopeDayFilesWithRecords).toBe(0);
    expect(handwritten.filesInRootWithRecords).toBe(0);
    expect(handwritten.hasNonDayRecordFiles).toBe(false);
    expect(handwritten.scopeNonDayRecordCount).toBe(0);
    expect(handwritten.unknownDateFileCount).toBe(0);
    expect(handwritten.conflictCopyFileCount).toBe(0);
    expect(handwritten.unrecognizedAndCopyFileCount).toBe(0);
    expect(handwritten.scopeUnknownOrCopyRecordCount).toBe(0);

    const headingOnly = timeline([inRoot("2026-12.md", ["## 2026-12-25", ""])]);
    expect(headingOnly.groups).toEqual([]);
    expect(headingOnly.rootRecordCount).toBe(0);
    expect(headingOnly.activityTotals).toEqual({ total: 0, activeDays: 0 });

    const legacyOnly = timeline([
      inRoot("2026-12-25.md", [`## 2026-12-25`, "", rec("09:00", "A", "old")]),
      inRoot("周记.md", [`## 2026-12-25`, "", rec("09:00", "A", "unknown")]),
      inRoot("2026-12.md.冲突副本-1.md", [`## 2026-12-25`, "", rec("09:00", "A", "copy")])
    ]);
    expect(legacyOnly.groups).toEqual([]);
    expect(legacyOnly.rootRecordCount).toBe(0);
    expect(legacyOnly.filesInRootWithRecords).toBe(0);
    expect(legacyOnly.scopeCount).toBe(0);

    const noFiles = timeline([]);
    expect(noFiles.totalFilteredCount).toBe(0);
    expect(noFiles.visibleGroups).toEqual([]);
    expect(noFiles.visibleItems).toEqual([]);
    expect(noFiles.sourceRanking).toEqual([]);
    expect(noFiles.selectedSource).toBeNull();
    expect(noFiles.hasMore).toBe(false);
    expect(noFiles.rangeLabel).toBe("全部时间");
    expect(noFiles.rootRecordCount).toBe(0);
    expect(noFiles.groups).toEqual([]);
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
    expect(hasActiveHistoryFilters(filters({ summarySource: "local-fallback" }))).toBe(true);
    expect(hasActiveHistoryFilters(filters({ statuses: ["merged"] }))).toBe(true);
    expect(hasActiveHistoryFilters(filters({ sourceNoteKey: "A" }))).toBe(true);
    expect(hasActiveHistoryFilters(filters({ search: "x" }))).toBe(true);
    expect(hasActiveHistoryFilters(filters({ search: "   " }))).toBe(false);
    expect(hasActiveHistoryFilters(filters({ dayKey: "2026-12-25" }))).toBe(true);
  });

  it("周/月/年活跃图合计与范围记录数使用同一时间范围切片，筛选不改变活跃计数", () => {
    const files = [
      monthlyFile("2026-12.md", [
        ["2026-12-18", [rec("09:00", "A", "a3")]],
        ["2026-12-24", [rec("09:00", "A", "a2")]],
        ["2026-12-25", [rec("09:00", "A", "a0"), rec("09:10", "A", "a1")]],
        ["2026-12-31", [rec("09:00", "A", "a4")]]
      ]),
      monthlyFile("2026-11.md", [["2026-11-01", [rec("09:00", "A", "a5")]]]),
      monthlyFile("2027-01.md", [["2027-01-01", [rec("09:00", "A", "a6")]]])
    ];
    const week = timeline(files, { mode: "week", anchor: new Date(2026, 11, 25) });
    expect(week.activityTotals).toEqual({ total: 3, activeDays: 2 });
    expect(week.scopeDayRecordCount).toBe(3);
    expect(week.scopeNonDayRecordCount).toBe(0);
    expect(week.hasNonDayRecordFiles).toBe(false);
    expect(week.scopeCount).toBe(3);
    expect(week.scopeDayFilesWithRecords).toBe(1);
    expect(week.filesInRootWithRecords).toBe(3);
    expect(week.rootRecordCount).toBe(7);
    expect(week.activityCounts.get("2026-12-18")).toBe(1);
    expect(week.activityCounts.get("2026-12-31")).toBe(1);

    const month = timeline(files, { mode: "month", anchor: new Date(2026, 11, 25) });
    expect(month.activityTotals).toEqual({ total: 5, activeDays: 4 });
    expect(month.scopeCount).toBe(5);
    expect(month.scopeNonDayRecordCount).toBe(0);

    const year = timeline(files, { mode: "year", anchor: new Date(2026, 11, 25) });
    expect(year.activityTotals).toEqual({ total: 6, activeDays: 5 });
    expect(year.scopeCount).toBe(6);
    expect(year.scopeDayFilesWithRecords).toBe(2);
    expect(year.scopeNonDayRecordCount).toBe(0);

    const all = timeline(files);
    expect(all.activityTotals).toEqual({ total: 7, activeDays: 6 });
    expect(all.scopeCount).toBe(7);
    expect(all.scopeDayFilesWithRecords).toBe(3);

    const filtered = timeline(files, {
      mode: "month",
      anchor: new Date(2026, 11, 1),
      filters: { summarySource: "ai", search: "不存在", dayKey: "2026-12-25" }
    });
    expect(filtered.items).toHaveLength(0);
    expect(filtered.activityTotals).toEqual({ total: 5, activeDays: 4 });
    expect(filtered.activityCounts.get("2026-12-25")).toBe(2);
    expect(filtered.scopeCount).toBe(5);
  });
});
