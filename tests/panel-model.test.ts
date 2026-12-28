import { describe, expect, it } from "vitest";
import { computePercentages, renderRatioBar } from "../src/core/render";
import type {
  CommitResult,
  DiffStats,
  PendingNote,
  PendingSegment
} from "../src/core/types";
import {
  DIFF_PREVIEW_TRUNCATED_NOTICE,
  buildDiffPreview,
  buildPanelCards,
  describeAutoRecord,
  describePanelResult,
  formatLocalDate,
  formatRelativeTime,
  formatResultTime,
  pickLatestPanelResult,
  resolvePanelTarget,
  resultFromCommit,
  summarizePanelCards,
  type RecordPanelOperationResult
} from "../src/ui/panel-model";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function makeSegment(
  id: string,
  baseText: string,
  headText: string,
  at: number,
  options: { steps?: number; sealed?: boolean; sealedAt?: number } = {}
): PendingSegment {
  const count = options.steps ?? (baseText === headText ? 0 : 1);
  const stats: DiffStats = { added: 1, removed: 0, modified: 0, total: 1 };
  const segment: PendingSegment = {
    id,
    baseText,
    headText,
    steps: Array.from({ length: count }, (_, index) => ({
      id: `s${index + 1}`,
      at: at + index,
      stats: { ...stats }
    })),
    nextStepSeq: count + 1
  };
  if (options.sealed) {
    segment.sealed = true;
    segment.sealedAt = options.sealedAt ?? at + count;
  }
  return segment;
}

function makePending(
  sourcePath: string,
  segments: PendingSegment[],
  updatedAt: number,
  deleted = false
): PendingNote {
  const note: PendingNote = { schemaVersion: 1, sourcePath, segments, updatedAt };
  if (deleted) note.deleted = true;
  return note;
}

interface SuccessOverrides {
  targetPath?: string;
  writePath?: string;
  commitId?: string;
  createdAt?: number;
  notesCommitted?: string[];
  stats?: DiffStats;
  totalSteps?: number;
  createdTarget?: boolean;
  resolution?: "normal" | "merge" | "copy";
  aiFallbackCount?: number;
  aiUsedCount?: number;
  skippedTargetNotes?: string[];
}

function makeSuccess(overrides: SuccessOverrides = {}): Extract<CommitResult, { ok: true }> {
  const targetPath = overrides.targetPath ?? "变更记录/2026/2026-12/2026-12-25.md";
  return {
    ok: true,
    targetPath,
    writePath: overrides.writePath ?? targetPath,
    commitId: overrides.commitId ?? "commit-1",
    createdAt: overrides.createdAt ?? 1_700_000_000_000,
    notesCommitted: overrides.notesCommitted ?? ["学习笔记/欢迎.md", "学习笔记/第二篇.md"],
    stats: overrides.stats ?? { added: 30, removed: 2, modified: 4, total: 36 },
    totalSteps: overrides.totalSteps ?? 3,
    createdTarget: overrides.createdTarget ?? false,
    resolution: overrides.resolution ?? "normal",
    aiFallbackCount: overrides.aiFallbackCount ?? 0,
    aiUsedCount: overrides.aiUsedCount ?? 0,
    skippedTargetNotes: overrides.skippedTargetNotes ?? []
  };
}

describe("buildPanelCards", () => {
  it("returns no cards for an empty pending snapshot", () => {
    const cards = buildPanelCards([], 1_700_000_000_000);
    expect(cards).toEqual([]);
    expect(summarizePanelCards(cards)).toEqual({ noteCount: 0, netCharacters: 0 });
  });

  it("sorts by updatedAt descending, filters non-recordable notes, and truncates visible titles", () => {
    const now = 10_000_000;
    const clean = makePending("学习笔记/干净.md", [makeSegment("seg-a", "same", "same", now - 100)], now - 100);
    const churnOnly = makePending(
      "学习笔记/回旋.md",
      [makeSegment("seg-b", "a", "b", now - 200, { steps: 2 })],
      now - 200
    );
    // Simulate a segment whose captured steps net back to the same base/head.
    const churnSegment = churnOnly.segments[0]!;
    churnSegment.headText = churnSegment.baseText;
    const older = makePending(
      "学习笔记/旧笔记.md",
      [makeSegment("seg-c", "abc", "ab", now - 5 * MINUTE)],
      now - 5 * MINUTE
    );
    const newer = makePending(
      "学习笔记/欢迎笔记.md",
      [makeSegment("seg-d", "", "hello", now - 20_000)],
      now - 20_000
    );
    const root = makePending("根目录笔记.md", [makeSegment("seg-e", "x", "xy", now - HOUR)], now - HOUR);

    const cards = buildPanelCards([clean, churnOnly, older, newer, root], now);
    expect(cards.map((card) => card.path)).toEqual([
      "学习笔记/欢迎笔记.md",
      "学习笔记/旧笔记.md",
      "根目录笔记.md"
    ]);
    expect(summarizePanelCards(cards)).toEqual({ noteCount: 3, netCharacters: 5 + 1 + 1 });
    expect(cards[0]).toMatchObject({
      title: "欢迎笔记",
      parentPath: "学习笔记",
      relativeTime: "刚刚",
      path: "学习笔记/欢迎笔记.md"
    });
    expect(cards[1]!.relativeTime).toBe("5 分钟前");
    expect(cards[1]!.stats).toEqual({ added: 0, removed: 1, modified: 0, total: 1 });
    expect(cards[2]).toMatchObject({ title: "根目录笔记", parentPath: "" });
  });

  it("uses the existing stats/percentage/ratio-bar semantics and keeps source data intact", () => {
    const note = makePending(
      "学习笔记/欢迎.md",
      [
        makeSegment(
          "seg-1",
          "记录修改时，尽量只保留结论。",
          "记录修改时，保留变更内容与上下文，方便回顾。",
          5_000
        )
      ],
      5_000
    );
    const beforeSnapshot = JSON.stringify(note);
    const [card] = buildPanelCards([note], 10_000);
    expect(card).toBeDefined();
    expect(JSON.stringify(note)).toBe(beforeSnapshot);
    expect(card!.stats.total).toBeGreaterThan(0);
    expect(card!.stats.total).toBe(card!.stats.added + card!.stats.removed + card!.stats.modified);
    expect(card!.percentages).toEqual(computePercentages(card!.stats));
    const totalPercent = card!.percentages.added + card!.percentages.removed + card!.percentages.modified;
    expect(totalPercent).toBeCloseTo(100, 6);
    expect(card!.ratioBarHtml).toBe(renderRatioBar(card!.stats, card!.percentages));
    expect(card!.ratioBarHtml).toContain('role="img"');
    expect(card!.ratioBarHtml).toContain("改写 ");
    expect(card!.segments).toHaveLength(1);
    expect(card!.segments[0]!.index).toBe(1);
  });

  it("merges multiple effective segments into one card with combined stats and a multi badge", () => {
    const note = makePending(
      "学习笔记/多段.md",
      [
        makeSegment("seg-1", "a", "ab", 1_000, { steps: 2 }),
        makeSegment("seg-clean", "clean", "clean", 1_100),
        makeSegment("seg-2", "x", "xy", 2_000, { steps: 3 })
      ],
      2_000
    );
    const [card] = buildPanelCards([note], 5_000);
    expect(card).toBeDefined();
    expect(card!.segments).toHaveLength(2);
    expect(card!.segments.map((segment) => segment.id)).toEqual(["seg-1", "seg-2"]);
    expect(card!.segments.map((segment) => segment.index)).toEqual([1, 2]);
    expect(card!.segments.map((segment) => segment.stepCount)).toEqual([2, 3]);
    expect(card!.stepCount).toBe(5);
    expect(card!.stats).toEqual({ added: 2, removed: 0, modified: 0, total: 2 });
    expect(card!.badges).toEqual([{ kind: "multi", label: "多段 · 2 段" }]);
    expect(card!.segments[0]!.segment.baseText).toBe("a");
  });

  it("labels a single sealed snapshot and all-sealed multi-segment snapshots", () => {
    const single = makePending(
      "同步前/单段.md",
      [makeSegment("seg-1", "old", "new", 1_000, { sealed: true, sealedAt: 2_000 })],
      2_000
    );
    const allSealed = makePending(
      "同步前/多段.md",
      [
        makeSegment("seg-1", "a", "ab", 1_000, { sealed: true }),
        makeSegment("seg-2", "c", "cd", 2_000, { sealed: true })
      ],
      2_000
    );
    const [singleCard] = buildPanelCards([single], 5_000);
    expect(singleCard!.badges).toEqual([{ kind: "sealed", label: "同步前快照" }]);
    expect(singleCard!.segments[0]!.sealed).toBe(true);
    expect(singleCard!.segments[0]!.sealedAt).toBe(2_000);

    const [multiCard] = buildPanelCards([allSealed], 5_000);
    expect(multiCard!.badges).toEqual([{ kind: "multi-sealed", label: "多段快照" }]);
  });

  it("labels mixed sealed/active segments with multi + contains-sealed badges", () => {
    const mixed = makePending(
      "同步前/混合.md",
      [
        makeSegment("seg-1", "a", "ab", 1_000, { sealed: true }),
        makeSegment("seg-2", "c", "cd", 2_000)
      ],
      2_000
    );
    const [card] = buildPanelCards([mixed], 5_000);
    expect(card!.badges.map((badge) => badge.kind)).toEqual(["multi", "contains-sealed"]);
    expect(card!.badges.map((badge) => badge.label)).toEqual(["多段 · 2 段", "含同步前快照"]);
  });

  it("keeps deleted and sealed badges on a deleted pre-sync note", () => {
    const deleted = makePending(
      "学习笔记/旧版读书笔记.md",
      [makeSegment("seg-1", "旧版内容", "", 1_000, { sealed: true })],
      1_000,
      true
    );
    const [card] = buildPanelCards([deleted], 5_000);
    expect(card!.deleted).toBe(true);
    expect(card!.badges.map((badge) => badge.kind)).toEqual(["deleted", "sealed"]);
    expect(card!.badges.map((badge) => badge.label)).toEqual(["已删除", "同步前快照"]);
    const preview = buildDiffPreview(card!.segments[0]!.segment.baseText, card!.segments[0]!.segment.headText);
    expect(preview.lines.filter((line) => line.kind === "remove").map((line) => line.text)).toEqual(["旧版内容"]);
  });
});

describe("time and status helpers", () => {
  it("formats relative card times with an injectable now", () => {
    const now = new Date(2026, 11, 25, 12, 0, 0).getTime();
    expect(formatRelativeTime(now - 20_000, now)).toBe("刚刚");
    expect(formatRelativeTime(now + 30_000, now)).toBe("刚刚");
    expect(formatRelativeTime(now - 5 * MINUTE, now)).toBe("5 分钟前");
    expect(formatRelativeTime(now - 2 * HOUR, now)).toBe("2 小时前");
    expect(formatRelativeTime(now - 3 * DAY, now)).toBe("3 天前");
    expect(formatRelativeTime(now - 8 * DAY, now)).toBe(formatLocalDate(now - 8 * DAY));
    expect(formatRelativeTime(Number.NaN, now)).toBe("时间未知");
  });

  it("formats same-day, cross-day and cross-year result times", () => {
    const now = new Date(2026, 11, 25, 12, 0, 0).getTime();
    expect(formatResultTime(new Date(2026, 11, 25, 11, 22).getTime(), now)).toBe("11:22");
    expect(formatResultTime(new Date(2026, 11, 24, 23, 5).getTime(), now)).toBe("12-24 23:05");
    expect(formatResultTime(new Date(2025, 11, 31, 10, 5).getTime(), now)).toBe(
      "2025-12-31 10:05"
    );
    expect(formatResultTime(Number.NaN, now)).toBe("时间未知");
  });

  it("derives concise auto-record chip states from host info", () => {
    const now = 1_700_000_000_000;
    const off = describeAutoRecord(
      { enabled: false, hours: null, nextDue: null, text: "自动记录已关闭（默认）。" },
      now
    );
    expect(off).toEqual({
      label: "自动记录：关闭",
      detail: "自动记录已关闭（默认）。",
      enabled: false
    });

    const later = describeAutoRecord(
      { enabled: true, hours: 2, nextDue: now + 2 * HOUR, text: "每 2 小时自动记录一次。" },
      now
    );
    expect(later.label).toBe("自动记录 · 约 2 小时后");
    expect(later.detail).toBe("每 2 小时自动记录一次。");
    expect(later.enabled).toBe(true);

    const due = describeAutoRecord({ enabled: true, hours: 2, nextDue: now - 1000 }, now);
    expect(due.label).toBe("自动记录 · 即将进行");
    expect(due.detail).toContain("下次预计");

    const waiting = describeAutoRecord({ enabled: true, hours: 0.5, nextDue: null }, now);
    expect(waiting.label).toBe("自动记录 · 每 0.5 小时");
    expect(waiting.detail).toContain("等待排程");

    const fallbackWaiting = describeAutoRecord({ enabled: true, hours: null, nextDue: null }, now);
    expect(fallbackWaiting.label).toBe("自动记录 · 待排程");
  });

  it("resolves the fixed monthly path with now, honors host overrides, and surfaces config errors", () => {
    const now = new Date(2026, 11, 25, 9, 30, 0).getTime();
    const settings = { destinationRoot: "变更记录" };
    const resolved = resolvePanelTarget(settings, now);
    expect(resolved).toMatchObject({
      ok: true,
      path: "变更记录/2026-12.md",
      relativeLabel: "2026-12",
      basename: "2026-12"
    });

    const nextMonth = resolvePanelTarget(settings, new Date(2027, 0, 1, 0, 5, 0).getTime());
    expect(nextMonth).toMatchObject({ ok: true, path: "变更记录/2027-01.md" });

    const override = {
      ok: true as const,
      path: "自定义/目标.md",
      relativeLabel: "目标",
      basename: "目标"
    };
    expect(resolvePanelTarget(settings, now, override)).toEqual(override);

    const invalid = resolvePanelTarget({ destinationRoot: "" }, now);
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) expect(invalid.error).toContain("记录根目录不能为空");

    const illegal = resolvePanelTarget({ destinationRoot: "../外部" }, now);
    expect(illegal.ok).toBe(false);
    if (!illegal.ok) expect(illegal.error).toContain("不能包含 . 或 ..");

    const systemDir = resolvePanelTarget({ destinationRoot: ".obsidian/记录" }, now);
    expect(systemDir.ok).toBe(false);
    if (!systemDir.ok) expect(systemDir.error).toContain("系统目录");
  });
});

describe("buildDiffPreview", () => {
  it("returns structured hunk/add/remove/context lines for ordinary edits", () => {
    const preview = buildDiffPreview(
      "第一行\n旧句子\n第三行",
      "第一行\n新句子\n第三行\n第四行"
    );
    expect(preview.mode).toBe("standard");
    expect(preview.degraded).toBe(false);
    expect(preview.truncated).toBe(false);
    expect(preview.notice).toBeNull();
    expect(preview.lines.some((line) => line.kind === "hunk" && line.text.startsWith("@@"))).toBe(true);
    expect(preview.lines.filter((line) => line.kind === "remove").map((line) => line.text)).toContain("旧句子");
    const added = preview.lines.filter((line) => line.kind === "add").map((line) => line.text);
    expect(added).toContain("新句子");
    expect(added).toContain("第四行");
    expect(preview.lines.filter((line) => line.kind === "context").map((line) => line.text)).toContain("第一行");
    for (const line of preview.lines) {
      if (line.kind === "hunk") continue;
      expect(line.text.startsWith("+")).toBe(false);
      expect(line.text.startsWith("-")).toBe(false);
    }
  });

  it("shows only surrounding headings as removed when the kept body line lacks an EOF newline", () => {
    const preview = buildDiffPreview("# 标题A\n\n正文B\n\n# 标题C\n", "正文B");
    expect(preview.mode).toBe("standard");
    expect(preview.lines.filter((line) => line.kind === "remove").map((line) => line.text)).toEqual(
      ["# 标题A", "", "", "# 标题C"]
    );
    expect(preview.lines.filter((line) => line.kind === "add")).toEqual([]);
    expect(
      preview.lines.filter((line) => line.kind === "context").map((line) => line.text)
    ).toContain("正文B");
    expect(preview.lines.some((line) => /no newline/i.test(line.text))).toBe(false);
  });

  it("keeps a multi-line kept body intact when the deleted trailing heading has no newline", () => {
    const preview = buildDiffPreview(
      "## 标题A\n正文B第一行\n正文B第二行\n## 标题C",
      "正文B第一行\n正文B第二行"
    );
    expect(preview.mode).toBe("standard");
    expect(preview.lines.filter((line) => line.kind === "remove").map((line) => line.text)).toEqual(
      ["## 标题A", "## 标题C"]
    );
    expect(preview.lines.filter((line) => line.kind === "add")).toEqual([]);
    expect(
      preview.lines.filter((line) => line.kind === "context").map((line) => line.text)
    ).toEqual(["正文B第一行", "正文B第二行"]);
  });

  it("keeps the same heading/body alignment in the bounded large-input preview", () => {
    const preview = buildDiffPreview("# 标题A\n\n正文B\n\n# 标题C\n", "正文B", {
      maxInputChars: 5,
      fallbackTimeoutMs: 5000
    });
    expect(preview.mode).toBe("bounded-large");
    expect(preview.lines.filter((line) => line.kind === "remove").map((line) => line.text)).toEqual(
      ["# 标题A", "", "", "# 标题C"]
    );
    expect(preview.lines.some((line) => line.kind === "add")).toBe(false);
    expect(
      preview.lines.some((line) => line.kind === "context" && line.text === "正文B")
    ).toBe(true);
  });

  it("treats a pure EOF-newline change as no line-level preview while keeping text stats separate", () => {
    const preview = buildDiffPreview("正文B\n", "正文B");
    expect(preview.mode).toBe("none");
    expect(preview.lines).toEqual([]);
  });

  it("treats equal text and CRLF/LF-only differences as empty previews", () => {
    const equal = buildDiffPreview("相同内容", "相同内容");
    expect(equal).toMatchObject({ mode: "none", lines: [], truncated: false, degraded: false });
    expect(equal.notice).toBe("没有可预览的行级变化。");
    const eolOnly = buildDiffPreview("第一行\r\n第二行", "第一行\n第二行");
    expect(eolOnly.mode).toBe("none");
    expect(eolOnly.lines).toEqual([]);
  });

  it("renders a deleted note as removals and handles an empty deleted note", () => {
    const preview = buildDiffPreview("第一行\n第二行", "");
    expect(preview.mode).toBe("standard");
    expect(preview.lines.filter((line) => line.kind === "remove").map((line) => line.text)).toEqual([
      "第一行",
      "第二行"
    ]);
    expect(buildDiffPreview("", "").mode).toBe("none");
  });

  it("truncates long diffs by line count and includes the explicit full-text notice", () => {
    const beforeLines = Array.from({ length: 80 }, (_, index) => `旧内容-${index}`);
    const afterLines = Array.from({ length: 80 }, (_, index) => `新内容-${index}`);
    const preview = buildDiffPreview(beforeLines.join("\n"), afterLines.join("\n"), {
      maxLines: 12,
      maxChars: 5000,
      context: 1
    });
    expect(preview.mode).toBe("standard");
    expect(preview.lines.length).toBeLessThanOrEqual(12);
    expect(preview.truncated).toBe(true);
    expect(preview.omittedLineCount).toBeGreaterThan(0);
    expect(preview.notice).toContain(DIFF_PREVIEW_TRUNCATED_NOTICE);
    expect(preview.notice).toContain("已截断，打开笔记看全文");
  });

  it("truncates by total characters and clips an overlong single line", () => {
    const preview = buildDiffPreview("a".repeat(2000), "b".repeat(2000), {
      maxLines: 10,
      maxChars: 60,
      maxLineChars: 30,
      maxInputChars: 5000
    });
    expect(preview.truncated).toBe(true);
    expect(preview.omittedLineCount).toBeGreaterThan(0);
    expect(preview.notice).toBe(DIFF_PREVIEW_TRUNCATED_NOTICE);
    expect(preview.lines.length).toBeGreaterThan(0);
    for (const line of preview.lines) expect(line.text.length).toBeLessThanOrEqual(30);
    const totalChars = preview.lines.reduce((sum, line) => sum + line.text.length + 1, 0);
    expect(totalChars).toBeLessThanOrEqual(60);
    expect(preview.lines.some((line) => line.text.endsWith("…"))).toBe(true);
  });

  it("uses a bounded, degraded line preview for inputs above the large-file threshold", () => {
    const baseLines = Array.from({ length: 6500 }, (_, index) => `第 ${index} 行：${"内容".repeat(5)}`);
    const headLines = baseLines.slice();
    headLines[headLines.length - 1] = "最后一行已经改写";
    const base = baseLines.join("\n");
    const head = headLines.join("\n");
    expect(base.length).toBeGreaterThan(120_000);
    const preview = buildDiffPreview(base, head);
    expect(preview.mode).toBe("bounded-large");
    expect(preview.degraded).toBe(true);
    expect(preview.lines.some((line) => line.kind === "remove")).toBe(true);
    expect(
      preview.lines.some((line) => line.kind === "add" && line.text === "最后一行已经改写")
    ).toBe(true);
    expect(preview.notice).toContain("打开笔记");
  });

  it("routes very line-heavy notes to the bounded fallback even when character count is small", () => {
    const baseLines = Array.from({ length: 1200 }, (_, index) => `line-${index % 97}`);
    const headLines = baseLines.slice();
    headLines[100] = "这一行被改写";
    const base = baseLines.join("\n");
    const head = headLines.join("\n");
    expect(base.length).toBeLessThan(120_000);
    const preview = buildDiffPreview(base, head);
    expect(preview.mode).toBe("bounded-large");
    expect(preview.degraded).toBe(true);
    expect(preview.lines.some((line) => line.kind === "remove" && line.text === "line-3")).toBe(true);
    expect(preview.lines.some((line) => line.kind === "add" && line.text === "这一行被改写")).toBe(true);
    expect(preview.notice).toContain("打开笔记");
  });

  it("gives up cleanly when a large fallback exceeds its edit-distance budget", () => {
    const base = "a\n".repeat(100);
    const head = "b\n".repeat(100);
    const preview = buildDiffPreview(base, head, {
      maxInputChars: 10,
      fallbackMaxEditLength: 1,
      fallbackTimeoutMs: 1000,
      maxLines: 5
    });
    expect(preview.mode).toBe("bounded-large");
    expect(preview.degraded).toBe(true);
    expect(preview.lines).toEqual([]);
    expect(preview.truncated).toBe(true);
    expect(preview.notice).toContain("已省略逐行预览");
    expect(preview.notice).toContain("已截断，打开笔记看全文");
  });

  it("marks a large fallback as truncated when changed lines exceed the preview budget", () => {
    const before = Array.from({ length: 20 }, (_, index) => `旧行-${index}`).join("\n");
    const after = Array.from({ length: 20 }, (_, index) => `新行-${index}`).join("\n");
    const preview = buildDiffPreview(before, after, {
      maxInputChars: 20,
      maxLines: 6,
      maxChars: 500,
      context: 1
    });
    expect(preview.mode).toBe("bounded-large");
    expect(preview.degraded).toBe(true);
    expect(preview.truncated).toBe(true);
    expect(preview.lines.length).toBeLessThanOrEqual(6);
    expect(preview.notice).toContain("已截断，打开笔记看全文");
  });
});

describe("operation result mapping and presentation", () => {
  const now = new Date(2026, 11, 25, 12, 0, 0).getTime();

  it("maps a successful normal commit to a persistent, openable result", () => {
    const commit = makeSuccess({
      createdAt: new Date(2026, 11, 25, 11, 22).getTime(),
      createdTarget: true,
      aiUsedCount: 1,
      aiFallbackCount: 1,
      skippedTargetNotes: ["变更记录/2026-12-25.md"]
    });
    const mapped = resultFromCommit(commit, { action: "record-all", at: now });
    expect(mapped).toMatchObject({
      ok: true,
      action: "record-all",
      time: commit.createdAt,
      notesCommitted: 2,
      characters: 36,
      writePath: commit.writePath,
      createdTarget: true,
      resolution: "normal",
      aiUsedCount: 1,
      aiFallbackCount: 1
    });
    expect(mapped.sourcePaths).toEqual(commit.notesCommitted);

    const view = describePanelResult(mapped, now);
    expect(view.tone).toBe("success");
    expect(view.kicker).toBe("上次记录");
    expect(view.heading).toBe("已创建周期笔记并记录");
    expect(view.metaText).toBe("2 篇 · 36 字");
    expect(view.timeText).toBe("11:22");
    expect(view.writeLabel).toBe("写入");
    expect(view.writePath).toBe(commit.writePath);
    expect(view.badges).toEqual(["AI 使用 1 次", "本地回退 1 次"]);
    expect(view.open).toEqual({ label: "打开记录笔记", path: commit.writePath });
    expect(view.skippedText).toContain("变更记录/2026-12-25.md");
  });

  it("maps a single-note commit and records the no-AI badge honestly", () => {
    const mapped = resultFromCommit(makeSuccess({ notesCommitted: ["学习笔记/欢迎.md"] }), {
      action: "record-note"
    });
    expect(mapped.action).toBe("record-note");
    const view = describePanelResult(mapped, now);
    expect(view.heading).toBe("已记录这篇笔记");
    expect(view.badges).toEqual(["未使用 AI"]);
    expect(view.metaText).toBe("1 篇 · 36 字");
  });

  it("maps a conflict-copy resolution to a copy result with a copy-open link", () => {
    const targetPath = "变更记录/2026/2026-12/2026-12-25.md";
    const copyPath = "变更记录/2026/2026-12/2026-12-25.冲突副本-20261225-112200.md";
    const commit = makeSuccess({ targetPath, writePath: copyPath, resolution: "copy" });
    const mapped = resultFromCommit(commit, { action: "record-all", at: now });
    expect(mapped.action).toBe("resolve-copy");
    expect(mapped.copyPath).toBe(copyPath);
    expect(mapped.writePath).toBe(copyPath);
    const view = describePanelResult(mapped, now);
    expect(view.tone).toBe("success");
    expect(view.heading).toBe("已另存冲突副本");
    expect(view.writeLabel).toBe("副本");
    expect(view.writePath).toBe(copyPath);
    expect(view.open).toEqual({ label: "打开副本笔记", path: copyPath });
    expect(view.secondaryOpen).toBeNull();
  });

  it("exposes a secondary copy link when a merge-style result also reports a copy path", () => {
    const targetPath = "变更记录/2026.md";
    const copyPath = "变更记录/2026.冲突副本-1.md";
    const result: RecordPanelOperationResult = {
      ok: true,
      action: "resolve-merge",
      time: now - 1000,
      notesCommitted: 1,
      characters: 5,
      writePath: targetPath,
      copyPath,
      resolution: "merge"
    };
    const view = describePanelResult(result, now);
    expect(view.heading).toBe("已合并记录");
    expect(view.open).toEqual({ label: "打开记录笔记", path: targetPath });
    expect(view.secondaryOpen).toEqual({ label: "打开副本笔记", path: copyPath });
  });

  it("never presents a conflict, nothing, or error result as a success", () => {
    const conflictResult: CommitResult = {
      ok: false,
      reason: "conflict",
      message: "目标笔记自读取后已有新改动，本次未写入。",
      conflict: {
        kind: "target-drift",
        message: "目标笔记自读取后已有新改动。",
        targetPath: "变更记录/2026-12-25.md",
        at: now - 1000
      }
    };
    const mappedConflict = resultFromCommit(conflictResult, { at: now });
    expect(mappedConflict).toMatchObject({
      ok: false,
      action: "conflict",
      time: now,
      notesCommitted: 0,
      characters: 0,
      targetPath: "变更记录/2026-12-25.md"
    });
    expect(mappedConflict.writePath).toBeUndefined();
    const conflictView = describePanelResult(mappedConflict, now);
    expect(conflictView.tone).toBe("warning");
    expect(conflictView.kicker).toBe("上次操作");
    expect(conflictView.heading).toContain("没有写入");
    expect(conflictView.heading).toContain("新改动");
    expect(conflictView.detail).toBe(conflictResult.message);
    expect(conflictView.open).toBeNull();
    expect(conflictView.writePath).toBeNull();
    expect(conflictView.showConflictAction).toBe(true);

    const nothingResult: CommitResult = {
      ok: false,
      reason: "nothing",
      clearedNotes: [],
      message: "没有待记录的变更。"
    };
    const mappedNothing = resultFromCommit(nothingResult, { at: now });
    expect(mappedNothing.action).toBe("nothing");
    const nothingView = describePanelResult(mappedNothing, now);
    expect(nothingView.tone).toBe("neutral");
    expect(nothingView.heading).toBe("没有可记录的内容");
    expect(nothingView.open).toBeNull();

    const errorResult: CommitResult = {
      ok: false,
      reason: "error",
      message: "目标文件不可写。"
    };
    const mappedError = resultFromCommit(errorResult, { at: now });
    expect(mappedError.action).toBe("error");
    const errorView = describePanelResult(mappedError, now);
    expect(errorView.tone).toBe("danger");
    expect(errorView.heading).toBe("没有写入");
    expect(errorView.detail).toBe("目标文件不可写。");
    expect(errorView.showConflictAction).toBe(false);
    expect(errorView.open).toBeNull();

    const invalidConfig: CommitResult = {
      ok: false,
      reason: "invalid-config",
      message: "记录根目录不能为空。"
    };
    expect(describePanelResult(resultFromCommit(invalidConfig, { at: now }), now).tone).toBe("danger");
  });

  it("presents partial failures as warning/incomplete with only real write links", () => {
    const result: RecordPanelOperationResult = {
      ok: false,
      action: "error",
      time: now - 2 * MINUTE,
      notesCommitted: 1,
      characters: 9,
      writePath: "变更记录/2026-12-25.md",
      message: "其中 1 篇未能写入。"
    };
    const view = describePanelResult(result, now);
    expect(view.tone).toBe("warning");
    expect(view.kicker).toBe("上次操作");
    expect(view.heading).toBe("部分记录未完成");
    expect(view.metaText).toBe("1 篇 · 9 字");
    expect(view.writePath).toBe("变更记录/2026-12-25.md");
    expect(view.open).toEqual({ label: "打开记录笔记", path: "变更记录/2026-12-25.md" });
    expect(view.showConflictAction).toBe(false);
  });

  it("picks the freshest of host and local fallback results", () => {
    const older: RecordPanelOperationResult = {
      ok: false,
      action: "error",
      time: 100,
      notesCommitted: 0,
      characters: 0,
      message: "旧结果"
    };
    const newer: RecordPanelOperationResult = {
      ok: true,
      action: "record-all",
      time: 200,
      notesCommitted: 1,
      characters: 5,
      writePath: "a.md"
    };
    expect(pickLatestPanelResult(null, null)).toBeNull();
    expect(pickLatestPanelResult(older, null)).toBe(older);
    expect(pickLatestPanelResult(null, newer)).toBe(newer);
    expect(pickLatestPanelResult(older, newer)).toBe(newer);
    expect(pickLatestPanelResult(newer, older)).toBe(newer);
    expect(pickLatestPanelResult(newer, { ...older, time: 200 })).toBe(newer);
  });
});
