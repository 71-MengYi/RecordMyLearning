import { describe, expect, it } from "vitest";
import {
  RECORD_ITEM_CLASS,
  buildRecordClassNames,
  buildRecordDataAttributes,
  buildRecordViewMeta,
  findRecordSourceLines,
  planRecordListMapping,
  type RecordViewMeta
} from "../src/core/reading-model";

const FULL_BAR =
  '<span class="ncl-ratio-bar" role="img" aria-label="改写 0.0%，新增 100.0%，删除 0.0%"><span class="ncl-ratio-seg ncl-ratio-added" style="width:100.0%"></span></span>';
const RATIO_FULL = `🟨0.0% 🟩100.0% 🟥0.0% ${FULL_BAR}`;
const STATS_6 = "改 6 字（+6 / -0 / ~0）";
const LEGACY_FULL = `- 09:41 [[项目/计划|计划]] · ${STATS_6} · ${RATIO_FULL} · AI 总结：补充了新的说明段落。 %% ncl:abc:0 %%`;
const PLAIN_BARE = "- 11:22 [[欢迎笔记]] · 补充了新的说明段落。 %% ncl:abc123:0 %%";

function metaOf(line: string): RecordViewMeta {
  const meta = buildRecordViewMeta(line);
  if (!meta) throw new Error(`expected a recorded line: ${line}`);
  return meta;
}

describe("buildRecordViewMeta: legacy, D4 and local summaries", () => {
  it("recognises a full legacy record with old AI prefix, stats and the real ratio-bar HTML", () => {
    const meta = metaOf(LEGACY_FULL);
    expect(meta).toMatchObject({
      timeStart: "09:41",
      timeEnd: "09:41",
      timeLabel: "09:41",
      deleted: false,
      sealed: false,
      snapshotMode: "none",
      merged: false,
      kind: "ai",
      summaryFormat: "ai-legacy",
      hasStats: true,
      hasRatio: true,
      markerId: "abc",
      markerIndex: 0
    });
  });

  it("recognises the D4 unlabelled AI summary and keeps middle dots/colons inside it", () => {
    const line = `- 11:22 [[欢迎笔记]] · ${STATS_6} · ${RATIO_FULL} · 推进 A · 修复 B：完成（已验证）。 %% ncl:abc123:0 %%`;
    const meta = metaOf(line);
    expect(meta).toMatchObject({
      timeLabel: "11:22",
      kind: "ai",
      summaryFormat: "ai-plain",
      hasStats: true,
      hasRatio: true,
      markerId: "abc123",
      markerIndex: 0
    });
  });

  it("recognises a new unlabelled AI summary when stats and ratio are both switched off", () => {
    expect(metaOf(PLAIN_BARE)).toMatchObject({
      kind: "ai",
      summaryFormat: "ai-plain",
      hasStats: false,
      hasRatio: false,
      deleted: false,
      sealed: false,
      merged: false
    });
  });

  it("recognises a legacy prefixed AI summary without stats or ratio", () => {
    const line = "- 10:00 [[A]] · AI 总结：推进 A · 修复 B：完成。 %% ncl:abc:0 %%";
    expect(metaOf(line)).toMatchObject({
      kind: "ai",
      summaryFormat: "ai-legacy",
      hasStats: false,
      hasRatio: false
    });
  });

  it("marks local fallback with each reason as local-fallback, never as AI", () => {
    for (const reason of ["未配置 AI", "空响应", "调用失败"]) {
      const line = `- 09:20 [[项目/计划|计划]] · ${STATS_6} · 本地回退（${reason}）：补充内容。 %% ncl:abc123:0 %%`;
      expect(metaOf(line)).toMatchObject({
        kind: "local-fallback",
        summaryFormat: "local-fallback",
        hasStats: true,
        hasRatio: false,
        merged: false
      });
    }
  });

  it("recognises a merged local-merge line with ranged time and stub bar HTML", () => {
    const line =
      '- 09:12–18:40 [[欢迎笔记]] · 改 14 字（+12 / -2 / ~0） · 🟨0.0% 🟩85.7% 🟥14.3% <span class="ncl-ratio-bar"></span> · 本地合并（调用失败）：摘要一；摘要二。 %% ncl:merge-abc:0 %%';
    expect(metaOf(line)).toMatchObject({
      timeStart: "09:12",
      timeEnd: "18:40",
      timeLabel: "09:12–18:40",
      merged: true,
      kind: "local-merge",
      summaryFormat: "local-merge",
      hasStats: true,
      hasRatio: true,
      deleted: false,
      sealed: false
    });
  });

  it("recognises an AI-merged D4 line by its ranged time and merge- marker", () => {
    const line =
      "- 09:12–18:40 [[欢迎笔记]] · 改 14 字（+12 / -2 / ~0） · 合并后的新摘要。 %% ncl:merge-xyz:0 %%";
    expect(metaOf(line)).toMatchObject({
      timeLabel: "09:12–18:40",
      merged: true,
      kind: "ai",
      summaryFormat: "ai-plain",
      hasStats: true,
      hasRatio: false
    });
  });

  it("supports local fallback when only the ratio bar is enabled (no stats)", () => {
    const line =
      '- 09:20 [[项目/计划|计划]] · 🟨0.0% 🟩80.0% 🟥20.0% <span class="ncl-ratio-bar"></span> · 本地回退（未配置 AI）：补充内容。 %% ncl:abc123:0 %%';
    expect(metaOf(line)).toMatchObject({
      kind: "local-fallback",
      summaryFormat: "local-fallback",
      hasStats: false,
      hasRatio: true
    });
  });

  it("supports stats only, zero-total bars and trailing whitespace after the marker", () => {
    expect(metaOf("- 09:41 [[A]] · 改 2 字（+2 / -0 / ~0） %% ncl:abc:0 %%")).toMatchObject({
      kind: "none",
      summaryFormat: "none",
      hasStats: true,
      hasRatio: false
    });
    const zeroBar =
      '- 09:41 [[A]] · 🟨0.0% 🟩0.0% 🟥0.0% <span class="ncl-ratio-bar" role="img" aria-label="改写 0.0%，新增 0.0%，删除 0.0%"></span> %% ncl:abc:0 %%';
    expect(metaOf(zeroBar)).toMatchObject({ hasStats: false, hasRatio: true });
    expect(metaOf("- 10:00 [[A]] · 改 1 字（+1 / -0 / ~0） %% ncl:abc:0 %%   ")).toMatchObject({
      kind: "none",
      markerIndex: 0
    });
  });

  it("accepts a three-segment ratio bar and parses the summary after it", () => {
    const bar =
      '<span class="ncl-ratio-bar" role="img" aria-label="改写 7.2%，新增 85.7%，删除 7.1%"><span class="ncl-ratio-seg ncl-ratio-modified" style="width:7.2%"></span><span class="ncl-ratio-seg ncl-ratio-added" style="width:85.7%"></span><span class="ncl-ratio-seg ncl-ratio-removed" style="width:7.1%"></span></span>';
    const line = `- 11:22 [[第二篇]] · 改 28 字（+24 / -2 / ~2） · 🟨7.2% 🟩85.7% 🟥7.1% ${bar} · 补充说明。 %% ncl:abc:0 %%`;
    expect(metaOf(line)).toMatchObject({
      hasStats: true,
      hasRatio: true,
      kind: "ai",
      summaryFormat: "ai-plain"
    });
  });

  it("accepts a bare record with alias and no stats, ratio or summary", () => {
    expect(metaOf("- 09:41 [[项目/计划|计划]] %% ncl:abc:9 %%")).toMatchObject({
      kind: "none",
      summaryFormat: "none",
      hasStats: false,
      hasRatio: false,
      deleted: false,
      sealed: false,
      merged: false,
      markerId: "abc",
      markerIndex: 9
    });
  });
});

describe("buildRecordViewMeta: deleted, sealed and merged flags", () => {
  it("recognises deleted records with and without a sealed snapshot", () => {
    const deleted = metaOf(
      "- 10:00 ~~[[旧笔记]]~~（已删除） · 改 4 字（+0 / -4 / ~0） %% ncl:a:1 %%"
    );
    expect(deleted).toMatchObject({
      deleted: true,
      sealed: false,
      snapshotMode: "none",
      merged: false,
      kind: "none",
      hasStats: true,
      hasRatio: false
    });
    const deletedSealed = metaOf(
      "- 10:00 ~~[[旧笔记]]~~（已删除）（同步前快照） · 改 4 字（+0 / -4 / ~0） %% ncl:a:2 %%"
    );
    expect(deletedSealed).toMatchObject({
      deleted: true,
      sealed: true,
      snapshotMode: "all",
      merged: false
    });
  });

  it("recognises live sealed snapshots and merged mixed snapshots", () => {
    const sealed = metaOf(
      "- 10:00 [[欢迎笔记]]（同步前快照） · 改 4 字（+4 / -0 / ~0） %% ncl:a:3 %%"
    );
    expect(sealed).toMatchObject({
      deleted: false,
      sealed: true,
      snapshotMode: "all",
      merged: false
    });
    const mixed = metaOf(
      "- 10:00 [[欢迎笔记]]（含同步前快照） · 改 4 字（+4 / -0 / ~0） %% ncl:merge-x:0 %%"
    );
    expect(mixed).toMatchObject({
      deleted: false,
      sealed: true,
      snapshotMode: "some",
      merged: true
    });
  });

  it("recognises a deleted merged snapshot with a plain D4 summary", () => {
    const line =
      "- 09:12–18:40 ~~[[旧笔记]]~~（已删除）（含同步前快照） · 改 4 字（+0 / -4 / ~0） · 删除了旧笔记。 %% ncl:merge-2:0 %%";
    expect(metaOf(line)).toMatchObject({
      timeLabel: "09:12–18:40",
      deleted: true,
      sealed: true,
      snapshotMode: "some",
      merged: true,
      kind: "ai",
      summaryFormat: "ai-plain",
      hasStats: true,
      hasRatio: false
    });
  });
});

describe("buildRecordViewMeta: malformed and foreign lines", () => {
  const invalidLines = [
    "",
    "# 标题",
    "普通日记文字 [[A]] %% ncl:abc:0 %%",
    "- 09:41 [[A]]",
    "- 09:41 [[A]] · 改 1 字（+1 / -0 / ~0）",
    "- 09:41 [[A]] · 改 1 字（+1 / -0 / ~0） <!-- ncl:commit:abc:start -->",
    "> - 09:41 [[A]] %% ncl:abc:0 %%",
    "  - 09:41 [[A]] %% ncl:abc:0 %%",
    "* 09:41 [[A]] %% ncl:abc:0 %%",
    "- 9:41 [[A]] %% ncl:abc:0 %%",
    "- 24:00 [[A]] %% ncl:abc:0 %%",
    "- 09:60 [[A]] %% ncl:abc:0 %%",
    "- 09:41 A %% ncl:abc:0 %%",
    "- 09:41 [[]] %% ncl:abc:0 %%",
    "- 09:41 [[A|]] %% ncl:abc:0 %%",
    "- 09:41 [[A]] 多余文字 %% ncl:abc:0 %%",
    "- 09:41 [[A]]（其他状态） %% ncl:abc:0 %%",
    "- 09:41 ~~[[A]]~~ %% ncl:abc:0 %%",
    "- 09:41 [[A]]（已删除） %% ncl:abc:0 %%",
    "- 09:41 [[A]]（含同步前快照） %% ncl:abc:0 %%",
    "- 09:41 [[A]] · 改 99 字（+1 / -0 / ~0） %% ncl:abc:0 %%",
    "- 09:41 [[A]] · 改 1 字(+1 / -0 / ~0) %% ncl:abc:0 %%",
    "- 09:41 [[A]] · 改 1 字（+1 / -0 / ~0）额外 %% ncl:abc:0 %%",
    "- 09:41 [[A]] · 改 1 字（+1 / -0 / ~0） ·  %% ncl:abc:0 %%",
    '- 09:41 [[A]] · 🟨0.0% 🟩100.0% 🟥0.0% <span class="ncl-ratio-bar"><span class="ncl-ratio-seg ncl-ratio-added" style="width:100.0%"> %% ncl:abc:0 %%',
    "- 09:41 [[A]] · 🟨0.0% 🟩 🟥0.0% %% ncl:abc:0 %%",
    "- 09:41 [[A]] · AI 总结： %% ncl:abc:0 %%",
    "- 09:41 [[A]] · 本地回退（未配置 AI）： %% ncl:abc:0 %%",
    "- 09:41 [[A]] · 本地回退：摘要 %% ncl:abc:0 %%",
    "- 09:41 [[A]] · 本地合并（未配置 AI）：合并摘要 %% ncl:abc:0 %%",
    "- 09:41 [[A]] %% ncl:bad id:0 %%",
    "- 09:41 [[A]] %% ncl:abc:99999999999999999999 %%",
    "- 09:41 [[A]] %% ncl:abc:0 %%\n- 09:42 [[B]] %% ncl:abc:1 %%"
  ];

  it("returns null for damaged, ambiguous, blockquoted, indented or multi-line input", () => {
    for (const line of invalidLines) {
      expect(buildRecordViewMeta(line), JSON.stringify(line)).toBeNull();
    }
  });
});

describe("findRecordSourceLines", () => {
  it("classifies every physical line and keeps record offsets stable in mixed content", () => {
    const section = [
      "# 日记",
      "",
      LEGACY_FULL,
      "- 手写列表项",
      "普通段落",
      "- 10:00 [[B]] · 改 1 字（+1 / -0 / ~0） %% ncl:abc:1 %%",
      "- 损坏的记录 · 改 99 字（+1 / -0 / ~0） %% ncl:abc:2 %%",
      ""
    ].join("\n");
    const lines = findRecordSourceLines(section);
    expect(lines).toHaveLength(8);
    expect(lines.map((line) => line.kind)).toEqual([
      "other",
      "other",
      "record",
      "other",
      "other",
      "record",
      "other",
      "other"
    ]);
    expect(lines[2]).toMatchObject({ lineOffset: 2, text: LEGACY_FULL, kind: "record" });
    expect(lines[2]?.meta?.summaryFormat).toBe("ai-legacy");
    expect(lines[5]).toMatchObject({
      lineOffset: 5,
      text: "- 10:00 [[B]] · 改 1 字（+1 / -0 / ~0） %% ncl:abc:1 %%",
      kind: "record"
    });
    expect(lines[5]?.meta?.markerId).toBe("abc");
    expect(lines[6]?.meta).toBeNull();
    expect(lines[0]?.meta).toBeNull();
  });

  it("handles CRLF, a leading BOM and a trailing newline without shifting offsets", () => {
    const section = `\uFEFF${LEGACY_FULL}\r\n\r\n- 09:42 [[B]] %% ncl:abc:1 %%\r\n`;
    const lines = findRecordSourceLines(section);
    expect(lines.map((line) => [line.lineOffset, line.kind])).toEqual([
      [0, "record"],
      [1, "other"],
      [2, "record"],
      [3, "other"]
    ]);
    expect(lines[0]?.text).toBe(LEGACY_FULL);
    expect(lines[2]?.meta?.timeLabel).toBe("09:42");
  });

  it("treats record-like lines inside backtick or tilde fences as ordinary lines", () => {
    const fenced = [
      "```md",
      LEGACY_FULL,
      "```",
      "~~~",
      "- 09:42 [[B]] %% ncl:abc:1 %%",
      "~~~",
      "- 09:43 [[C]] %% ncl:abc:2 %%"
    ].join("\n");
    const lines = findRecordSourceLines(fenced);
    expect(lines.map((line) => line.kind)).toEqual([
      "other",
      "other",
      "other",
      "other",
      "other",
      "other",
      "record"
    ]);
    expect(lines[6]?.meta?.timeLabel).toBe("09:43");
  });
});

describe("planRecordListMapping: conservative all-or-nothing strategy", () => {
  it("maps a single rendered item to the single record line", () => {
    const single = "- 09:41 [[欢迎笔记]] %% ncl:single:0 %%";
    const mapping = planRecordListMapping(single, 1);
    expect(mapping).toHaveLength(1);
    expect(mapping?.[0]).toMatchObject({
      itemIndex: 0,
      lineOffset: 0,
      meta: { timeLabel: "09:41", kind: "none", merged: false }
    });
  });

  it("maps multiple rendered items in order across CRLF, blank lines and ordinary prose", () => {
    const section = [
      "# 2026-12-25",
      "",
      "手写说明段落，不是列表。",
      "",
      LEGACY_FULL,
      "- 09:50 [[B]] · 补充 B 的摘要。 %% ncl:abc:1 %%",
      "",
      "- 09:55 ~~[[C]]~~（已删除） %% ncl:merge-xyz:0 %%"
    ].join("\r\n");
    const mapping = planRecordListMapping(section, 3);
    expect(mapping?.map((item) => [item.itemIndex, item.lineOffset, item.meta.kind, item.meta.merged])).toEqual([
      [0, 4, "ai", false],
      [1, 5, "ai", false],
      [2, 7, "none", true]
    ]);
    expect(mapping?.[0]?.meta.summaryFormat).toBe("ai-legacy");
    expect(mapping?.[1]?.meta.summaryFormat).toBe("ai-plain");
    expect(mapping?.[2]?.meta.deleted).toBe(true);
  });

  it("returns null whenever the rendered list-item count differs from the record count", () => {
    const section = [LEGACY_FULL, "- 09:50 [[B]] %% ncl:abc:1 %%"].join("\n");
    expect(planRecordListMapping(section, 1)).toBeNull();
    expect(planRecordListMapping(section, 2)).not.toBeNull();
    expect(planRecordListMapping(section, 3)).toBeNull();
    expect(planRecordListMapping(section, 0)).toBeNull();
    expect(planRecordListMapping(section, -1)).toBeNull();
    expect(planRecordListMapping(section, 1.5)).toBeNull();
    expect(planRecordListMapping("", 1)).toBeNull();
    expect(planRecordListMapping("# 标题\n\n普通段落。\n\n- 普通列表项", 1)).toBeNull();
  });

  it("rejects a section mixing handwritten list items with records, even if counts happen to match", () => {
    const mixed = ["- 手写列表项", LEGACY_FULL, "- 09:42 [[B]] %% ncl:abc:1 %%"].join("\n");
    expect(planRecordListMapping(mixed, 3)).toBeNull();
    // Two valid records, but the section's list-item count is three; a DOM
    // count of two must not be trusted as an alignment.
    expect(planRecordListMapping(mixed, 2)).toBeNull();
    expect(planRecordListMapping(mixed, 1)).toBeNull();

    const handwrittenAfter = [LEGACY_FULL, "- 普通列表"].join("\n");
    expect(planRecordListMapping(handwrittenAfter, 1)).toBeNull();
  });

  it("rejects task lists, ordered lists, nested lists and blockquotes", () => {
    expect(planRecordListMapping(["- [ ] 待办", LEGACY_FULL].join("\n"), 2)).toBeNull();
    expect(planRecordListMapping(["1. 手写", "- 09:42 [[B]] %% ncl:abc:1 %%"].join("\n"), 1)).toBeNull();
    expect(planRecordListMapping([LEGACY_FULL, "  - 子项"].join("\n"), 1)).toBeNull();
    expect(planRecordListMapping(["> - 引用列表", LEGACY_FULL].join("\n"), 1)).toBeNull();
    expect(
      planRecordListMapping("> - 09:41 [[A]] %% ncl:abc:0 %%\n> - 09:42 [[B]] %% ncl:abc:1 %%", 2)
    ).toBeNull();
  });

  it("rejects sections containing a damaged record, a misplaced marker, HTML or footnote lists", () => {
    const damaged = [LEGACY_FULL, "- 09:42 [[B]] · 改 99 字（+1 / -0 / ~0） %% ncl:abc:1 %%"].join("\n");
    expect(planRecordListMapping(damaged, 2)).toBeNull();
    expect(planRecordListMapping(damaged, 1)).toBeNull();

    const strayMarker = ["09:41 [[A]] %% ncl:abc:0 %%", LEGACY_FULL].join("\n");
    expect(planRecordListMapping(strayMarker, 1)).toBeNull();

    const htmlList = [LEGACY_FULL, "<ul><li>手写</li></ul>"].join("\n");
    expect(planRecordListMapping(htmlList, 1)).toBeNull();

    const footnote = [LEGACY_FULL, "[^1]: 脚注内容"].join("\n");
    expect(planRecordListMapping(footnote, 1)).toBeNull();

    const indented = [`  ${LEGACY_FULL}`, LEGACY_FULL].join("\n");
    expect(planRecordListMapping(indented, 1)).toBeNull();
  });

  it("rejects a section containing a code fence, even when a valid record follows it", () => {
    const fenced = ["```", LEGACY_FULL, "```", "- 09:42 [[B]] %% ncl:abc:1 %%"].join("\n");
    expect(planRecordListMapping(fenced, 1)).toBeNull();
    expect(planRecordListMapping(fenced, 2)).toBeNull();
  });
});

describe("presentation helpers", () => {
  it("builds stable classes and data attributes for a mapped AI record", () => {
    const meta = metaOf(LEGACY_FULL);
    const classes = buildRecordClassNames(meta);
    expect(classes[0]).toBe(RECORD_ITEM_CLASS);
    expect(classes).toEqual(
      expect.arrayContaining([
        "ncl-record-item",
        "ncl-record-kind-ai",
        "ncl-record-has-summary",
        "ncl-record-has-stats",
        "ncl-record-has-ratio"
      ])
    );
    expect(classes).not.toContain("ncl-record-deleted");
    expect(classes).not.toContain("ncl-record-sealed");
    expect(classes).not.toContain("ncl-record-merged");
    expect(buildRecordDataAttributes(meta)).toEqual({
      "data-ncl-kind": "ai",
      "data-ncl-summary-format": "ai-legacy",
      "data-ncl-deleted": "false",
      "data-ncl-sealed": "false",
      "data-ncl-merged": "false",
      "data-ncl-snapshot": "none",
      "data-ncl-has-stats": "true",
      "data-ncl-has-ratio": "true",
      "data-ncl-time": "09:41"
    });
  });

  it("exposes deleted, sealed, merged and summary provenance to CSS", () => {
    const meta = metaOf(
      "- 09:12–18:40 ~~[[旧笔记]]~~（已删除）（含同步前快照） · 改 4 字（+0 / -4 / ~0） · 删除了旧笔记。 %% ncl:merge-2:0 %%"
    );
    const classes = buildRecordClassNames(meta);
    expect(classes).toEqual(
      expect.arrayContaining([
        "ncl-record-item",
        "ncl-record-kind-ai",
        "ncl-record-deleted",
        "ncl-record-sealed",
        "ncl-record-merged",
        "ncl-record-snapshot-some",
        "ncl-record-has-summary",
        "ncl-record-has-stats",
        "ncl-record-no-ratio"
      ])
    );
    expect(buildRecordDataAttributes(meta)).toEqual({
      "data-ncl-kind": "ai",
      "data-ncl-summary-format": "ai-plain",
      "data-ncl-deleted": "true",
      "data-ncl-sealed": "true",
      "data-ncl-merged": "true",
      "data-ncl-snapshot": "some",
      "data-ncl-has-stats": "true",
      "data-ncl-has-ratio": "false",
      "data-ncl-time": "09:12–18:40"
    });
  });

  it("uses neutral hooks for a bare record and local hooks for a fallback record", () => {
    const bare = metaOf("- 09:41 [[项目/计划|计划]] %% ncl:abc:9 %%");
    expect(buildRecordClassNames(bare)).toEqual(
      expect.arrayContaining([
        "ncl-record-item",
        "ncl-record-kind-none",
        "ncl-record-no-summary",
        "ncl-record-no-stats",
        "ncl-record-no-ratio"
      ])
    );
    const fallback = metaOf(
      "- 09:20 [[项目/计划|计划]] · 本地回退（空响应）：补充内容。 %% ncl:abc123:0 %%"
    );
    expect(buildRecordClassNames(fallback)).toEqual(
      expect.arrayContaining(["ncl-record-kind-local-fallback", "ncl-record-has-summary"])
    );
    expect(buildRecordDataAttributes(fallback)["data-ncl-kind"]).toBe("local-fallback");
  });
});
