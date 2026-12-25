import { describe, expect, it } from "vitest";
import { renderCommitBlock, renderMergedRecordLine } from "../src/core/render";
import { buildCommitPlan, createPendingFromLocalChange, type IdFactory } from "../src/core/pending";
import {
  aggregateRecordGroup,
  applyRecordGroupMerges,
  isMergeMarkerId,
  parseRecordFile,
  parseRecordLine
} from "../src/core/record-merge";
import type { PendingNote, SummaryReason, SummarySource } from "../src/core/types";

const ids: IdFactory = (() => {
  let counter = 0;
  return (prefix, at) => `${prefix}-${at}-${++counter}`;
})();

function pending(path: string, before: string, after: string, at: number): PendingNote {
  const note = createPendingFromLocalChange(path, before, after, at, ids);
  if (!note) throw new Error("expected change");
  return note;
}

function realLine(path: string, before: string, after: string, at: number, summary?: string): string {
  const note = pending(path, before, after, at);
  const plan = buildCommitPlan([note], "记录/2026-12-25.md", at);
  if (summary) {
    plan.notes[0]!.blocks[0]!.summary = {
      key: "k",
      source: "ai",
      text: summary,
      generatedAt: at
    };
  }
  return renderCommitBlock({ plan, style: { showWordCount: true, showRatioBar: true } });
}

function at(hour: number, minute: number): number {
  return new Date(2026, 11, 25, hour, minute, 0).getTime();
}

describe("parseRecordLine", () => {
  it("parses a normal generated line with stats, ratio bar, AI summary and inline marker", () => {
    const text = realLine("欢迎笔记.md", "开头", "开头，补充了说明。", at(9, 12), "补充了说明。");
    // New lines carry the AI summary as plain prose; the old prefix is gone (D4).
    expect(text).not.toContain("AI 总结");
    expect(text).toContain(" · 补充了说明。 %% ncl:");
    const parsed = parseRecordLine(text, 7);
    expect(parsed).not.toBeNull();
    expect(parsed).toMatchObject({
      lineIndex: 7,
      timeStart: "09:12",
      timeEnd: "09:12",
      linkTarget: "欢迎笔记",
      deleted: false,
      sealed: false,
      merged: false,
      summary: { kind: "ai", label: "AI 总结", text: "补充了说明。" }
    });
    expect(parsed?.alias).toBeUndefined();
    expect(parsed?.markerId).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(parsed?.markerIndex).toBe(0);
    expect(parsed?.stats).toEqual({ added: 7, removed: 0, modified: 0, total: 7 });
  });

  it("parses aliases, local fallback, local merge labels, and ranged times", () => {
    const fallback = "- 09:20 [[项目/计划|计划]] · 改 6 字（+4 / -1 / ~1） · 🟨0.0% 🟩80.0% 🟥20.0% <span class=\"ncl-ratio-bar\"></span> · 本地回退（未配置 AI）：补充内容。 %% ncl:abc123:0 %%";
    expect(parseRecordLine(fallback)).toMatchObject({
      timeStart: "09:20",
      timeEnd: "09:20",
      linkTarget: "项目/计划",
      alias: "计划",
      merged: false,
      stats: { added: 4, removed: 1, modified: 1, total: 6 },
      summary: { kind: "local-fallback", label: "本地回退（未配置 AI）", reason: "未配置 AI", text: "补充内容。" }
    });

    const merged = "- 09:12–18:40 [[欢迎笔记]] · 改 14 字（+12 / -2 / ~0） · 🟨0.0% 🟩85.7% 🟥14.3% <span class=\"ncl-ratio-bar\"></span> · 本地合并（调用失败）：摘要一；摘要二。 %% ncl:merge-abc:0 %%";
    expect(parseRecordLine(merged)).toMatchObject({
      timeStart: "09:12",
      timeEnd: "18:40",
      linkTarget: "欢迎笔记",
      merged: true,
      stats: { added: 12, removed: 2, modified: 0, total: 14 },
      summary: {
        kind: "local-merge",
        label: "本地合并（调用失败）",
        reason: "调用失败",
        text: "摘要一；摘要二。"
      },
      markerId: "merge-abc",
      markerIndex: 0
    });
  });

  it("parses deleted and sealed flags, including mixed-snapshot merged tags", () => {
    const deleted = parseRecordLine(
      "- 10:00 ~~[[旧笔记]]~~（已删除）（同步前快照） · 改 4 字（+0 / -4 / ~0） %% ncl:a:1 %%"
    );
    expect(deleted).toMatchObject({ deleted: true, sealed: true, merged: false, linkTarget: "旧笔记" });
    expect(deleted?.stats).toEqual({ added: 0, removed: 4, modified: 0, total: 4 });

    const mixed = parseRecordLine(
      "- 10:00 [[欢迎笔记]]（含同步前快照） · 改 4 字（+4 / -0 / ~0） %% ncl:a:2 %%"
    );
    expect(mixed).toMatchObject({ deleted: false, sealed: true });

    const ordinaryDeleted = parseRecordLine(
      "- 10:00 ~~[[旧笔记]]~~（已删除） · 改 2 字（+0 / -2 / ~0） %% ncl:a:3 %%"
    );
    expect(ordinaryDeleted).toMatchObject({ deleted: true, sealed: false });
  });

  it("keeps summary text containing middle dots and colons intact", () => {
    const parsed = parseRecordLine(
      "- 10:00 [[A]] · AI 总结：推进 A · 修复 B：完成。 %% ncl:abc:0 %%"
    );
    expect(parsed?.summary?.text).toBe("推进 A · 修复 B：完成。");
    expect(parsed?.stats).toBeUndefined();
    expect(parsed?.summary?.label).toBe("AI 总结");

    const modern = parseRecordLine("- 10:00 [[A]] · 推进 A · 修复 B：完成。 %% ncl:abc:0 %%");
    expect(modern?.summary).toEqual({ kind: "ai", label: "AI 总结", text: "推进 A · 修复 B：完成。" });
    expect(modern?.merged).toBe(false);
  });

  it("recognises new-format AI summaries across every style combination", () => {
    const full =
      '- 11:22 [[欢迎笔记]] · 改 28 字（+24 / -2 / ~2） · 🟨7.2% 🟩85.7% 🟥7.1% <span class="ncl-ratio-bar" role="img" aria-label="改写 7.2%，新增 85.7%，删除 7.1%"><span class="ncl-ratio-seg ncl-ratio-modified" style="width:7.2%"></span><span class="ncl-ratio-seg ncl-ratio-added" style="width:85.7%"></span><span class="ncl-ratio-seg ncl-ratio-removed" style="width:7.1%"></span></span> · 补充了新的说明段落。 %% ncl:abc123:0 %%';
    expect(parseRecordLine(full)).toMatchObject({
      timeStart: "11:22",
      timeEnd: "11:22",
      linkTarget: "欢迎笔记",
      stats: { added: 24, removed: 2, modified: 2, total: 28 },
      merged: false,
      summary: { kind: "ai", label: "AI 总结", text: "补充了新的说明段落。" }
    });
    // The same line as written by v1.2.0 (legacy prefix before the prose).
    const legacyFull = full.replace(" · 补充了新的说明段落。", " · AI 总结：补充了新的说明段落。");
    expect(parseRecordLine(legacyFull)).toMatchObject({
      stats: { added: 24, removed: 2, modified: 2, total: 28 },
      merged: false,
      summary: { kind: "ai", label: "AI 总结", text: "补充了新的说明段落。" }
    });

    const statsOnly = parseRecordLine(
      "- 11:22 [[欢迎笔记]] · 改 28 字（+24 / -2 / ~2） · 补充了新的说明段落。 %% ncl:abc123:0 %%"
    );
    expect(statsOnly?.stats).toEqual({ added: 24, removed: 2, modified: 2, total: 28 });
    expect(statsOnly?.summary).toEqual({ kind: "ai", label: "AI 总结", text: "补充了新的说明段落。" });

    const ratioOnly = parseRecordLine(
      '- 11:22 [[欢迎笔记]] · 🟨0.0% 🟩100.0% 🟥0.0% <span class="ncl-ratio-bar"></span> · 补充了新的说明段落。 %% ncl:abc123:0 %%'
    );
    expect(ratioOnly?.stats).toBeUndefined();
    expect(ratioOnly?.summary).toEqual({ kind: "ai", label: "AI 总结", text: "补充了新的说明段落。" });

    const minimal = parseRecordLine("- 11:22 [[欢迎笔记]] · 补充了新的说明段落。 %% ncl:abc123:0 %%");
    expect(minimal?.stats).toBeUndefined();
    expect(minimal?.summary).toEqual({ kind: "ai", label: "AI 总结", text: "补充了新的说明段落。" });
    expect(minimal?.merged).toBe(false);
  });

  it("parses legacy prefixed and new unprefixed AI summaries into identical metadata", () => {
    const legacy = parseRecordLine(
      "- 10:00 [[A]] · 改 4 字（+4 / -0 / ~0） · AI 总结：补全了说明（已验证）：含冒号。 %% ncl:old1:0 %%"
    );
    const modern = parseRecordLine(
      "- 10:00 [[A]] · 改 4 字（+4 / -0 / ~0） · 补全了说明（已验证）：含冒号。 %% ncl:new1:0 %%"
    );
    expect(legacy?.summary).toEqual({ kind: "ai", label: "AI 总结", text: "补全了说明（已验证）：含冒号。" });
    expect(modern?.summary).toEqual(legacy?.summary);
    expect(modern?.stats).toEqual(legacy?.stats);
    expect(legacy?.merged).toBe(false);
    expect(modern?.merged).toBe(false);

    const legacyNoStats = parseRecordLine(
      "- 10:00 [[A]] · AI 总结：推进 A · 修复 B：完成（含括号）。 %% ncl:old2:0 %%"
    );
    const modernNoStats = parseRecordLine(
      "- 10:00 [[A]] · 推进 A · 修复 B：完成（含括号）。 %% ncl:new2:0 %%"
    );
    expect(legacyNoStats?.stats).toBeUndefined();
    expect(legacyNoStats?.summary).toEqual({
      kind: "ai",
      label: "AI 总结",
      text: "推进 A · 修复 B：完成（含括号）。"
    });
    expect(modernNoStats?.summary).toEqual(legacyNoStats?.summary);
  });

  it("keeps every local fallback reason and local merge label intact", () => {
    const cases = ["未配置 AI", "调用失败", "空响应"];
    for (const reasonLabel of cases) {
      const line = `- 10:00 [[A]] · 本地回退（${reasonLabel}）：本地摘要（含括号）：完成。 %% ncl:fb:0 %%`;
      expect(parseRecordLine(line)?.summary).toEqual({
        kind: "local-fallback",
        label: `本地回退（${reasonLabel}）`,
        reason: reasonLabel,
        text: "本地摘要（含括号）：完成。"
      });
    }
    expect(
      parseRecordLine(
        "- 10:00 [[A]] · 改 4 字（+4 / -0 / ~0） · 本地回退（空响应）：本地摘要。 %% ncl:fb2:0 %%"
      )
    ).toMatchObject({
      stats: { added: 4, removed: 0, modified: 0, total: 4 },
      merged: false,
      summary: {
        kind: "local-fallback",
        label: "本地回退（空响应）",
        reason: "空响应",
        text: "本地摘要。"
      }
    });
    expect(
      parseRecordLine(
        "- 09:12–10:10 [[A|别名]] · 本地合并（未配置 AI）：合并了 2 条摘要。 %% ncl:merge-xyz:0 %%"
      )
    ).toMatchObject({
      timeStart: "09:12",
      timeEnd: "10:10",
      alias: "别名",
      merged: true,
      summary: {
        kind: "local-merge",
        label: "本地合并（未配置 AI）",
        reason: "未配置 AI",
        text: "合并了 2 条摘要。"
      }
    });
    // Prose that merely begins with similar words is a new-format AI summary.
    expect(
      parseRecordLine("- 10:00 [[A]] · 本地化方案（已验证）：继续说明。 %% ncl:ai:0 %%")?.summary
    ).toEqual({
      kind: "ai",
      label: "AI 总结",
      text: "本地化方案（已验证）：继续说明。"
    });
  });

  it("marks merged lines from the reserved merge- marker id only", () => {
    expect(isMergeMarkerId("merge-abc123")).toBe(true);
    expect(isMergeMarkerId("abc123")).toBe(false);
    expect(parseRecordLine("- 10:00 [[A]] · 改 1 字（+1 / -0 / ~0） %% ncl:abc123:0 %%")?.merged).toBe(false);
    expect(
      parseRecordLine("- 10:00 [[A]] · 改 1 字（+1 / -0 / ~0） %% ncl:merge-abc123:0 %%")?.merged
    ).toBe(true);
    expect(
      parseRecordLine(
        "- 10:00 [[A]] · 改 1 字（+1 / -0 / ~0） · 合并后的摘要。 %% ncl:merge-abc123:0 %%"
      )
    ).toMatchObject({
      merged: true,
      markerId: "merge-abc123",
      markerIndex: 0,
      summary: { kind: "ai", label: "AI 总结", text: "合并后的摘要。" }
    });
    expect(
      parseRecordLine("- 10:00 [[A]] · 本地合并（未配置 AI）：摘要。 %% ncl:merge-mkq9x-1:0 %%")
    ).toMatchObject({ merged: true, markerId: "merge-mkq9x-1", markerIndex: 0 });
    // An ordinary hash marker never implies a merge, even with a new AI summary.
    expect(
      parseRecordLine(
        "- 10:00 [[A]] · 改 1 字（+1 / -0 / ~0） · 新格式摘要。 %% ncl:a1b2c3d4e5f6:0 %%"
      )
    ).toMatchObject({ merged: false, summary: { kind: "ai", text: "新格式摘要。" } });
  });

  it("accepts trailing spaces after the marker and rejects malformed or foreign lines", () => {
    const ok = "- 10:00 [[A]] · 改 1 字（+1 / -0 / ~0） %% ncl:abc:0 %%   ";
    expect(parseRecordLine(ok)?.stats?.total).toBe(1);
    // Stats whose total does not match the breakdown are ignored rather than trusted.
    const badStats = parseRecordLine(
      "- 10:00 [[A]] · 改 99 字（+1 / -0 / ~0） · AI 总结：正常。 %% ncl:abc:0 %%"
    );
    expect(badStats?.stats).toBeUndefined();
    expect(badStats?.summary?.text).toBe("正常。");

    const foreign = [
      "# 标题",
      "普通日记文字 [[A]]",
      "- 10:00 [[A]] · 改 1 字（+1 / -0 / ~0）",
      "- 10:00 [[A]] · 改 1 字（+1 / -0 / ~0） <!-- ncl:commit:abc:start -->",
      "> 10:00 [[A]] · 改 1 字（+1 / -0 / ~0） %% ncl:abc:0 %%",
      "- 10:00 [[A]] -- 改 1 字（+1 / -0 / ~0） %% ncl:abc:0 %%",
      // Labelled summaries with an empty body are malformed, not new-format prose.
      "- 10:00 [[A]] · 改 1 字（+1 / -0 / ~0） · AI 总结： %% ncl:abc:0 %%",
      "- 10:00 [[A]] · 本地回退（未配置 AI）： %% ncl:abc:0 %%",
      // Invalid clock values, unknown subject flags and broken strikethrough.
      "- 25:00 [[A]] · 改 1 字（+1 / -0 / ~0） %% ncl:abc:0 %%",
      "- 10:60 [[A]] · 改 1 字（+1 / -0 / ~0） %% ncl:abc:0 %%",
      "- 10:00 [[A]]（手写备注） · 改 1 字（+1 / -0 / ~0） %% ncl:abc:0 %%",
      "- 10:00 ~~[[A]] · 改 1 字（+1 / -0 / ~0） %% ncl:abc:0 %%",
      // Missing separator, missing marker, malformed marker, plain handwritten notes.
      "- 10:00 [[A]] 没有分隔符 · 摘要 %% ncl:abc:0 %%",
      "- 10:00 [[A]] · 新格式摘要没有行尾标记",
      "- 10:00 [[A]] · 改 1 字（+1 / -0 / ~0） %% ncl:abc %%",
      "- 10:00 [[A]] · 改 1 字（+1 / -0 / ~0） %% ncl:abc:-1 %%",
      "- 10:00 完成了今日复习。",
      "- 10:00 [[A]]"
    ];
    for (const line of foreign) expect(parseRecordLine(line)).toBeNull();

    // A trailing separator with nothing after it carries no summary.
    expect(
      parseRecordLine("- 10:00 [[A]] · 改 1 字（+1 / -0 / ~0） ·  %% ncl:abc:0 %%")
    ).toMatchObject({ stats: { added: 1, removed: 0, modified: 0, total: 1 } });
    expect(
      parseRecordLine("- 10:00 [[A]] · 改 1 字（+1 / -0 / ~0） ·  %% ncl:abc:0 %%")?.summary
    ).toBeUndefined();
  });
});

describe("rendering and parsing round-trip (D4)", () => {
  const styles = [
    { showWordCount: true, showRatioBar: true },
    { showWordCount: true, showRatioBar: false },
    { showWordCount: false, showRatioBar: true },
    { showWordCount: false, showRatioBar: false }
  ];

  it("reads back every rendered style combination for AI and local summaries", () => {
    const note = pending("欢迎笔记.md", "开头", "开头，补充了说明。", at(9, 12));
    const plan = buildCommitPlan([note], "记录/2026-12-25.md", at(9, 12));
    const cases: Array<{
      source: SummarySource;
      text: string;
      renderedReason?: SummaryReason;
      parsedReason?: string;
      kind: "ai" | "local-fallback";
      label: string;
    }> = [
      {
        source: "ai",
        text: "补充了说明（含括号）：推进 A · 修复 B。",
        kind: "ai",
        label: "AI 总结"
      },
      {
        source: "local",
        text: "本地摘要正文。",
        renderedReason: "unconfigured",
        parsedReason: "未配置 AI",
        kind: "local-fallback",
        label: "本地回退（未配置 AI）"
      },
      {
        source: "local",
        text: "本地摘要正文。",
        renderedReason: "failed",
        parsedReason: "调用失败",
        kind: "local-fallback",
        label: "本地回退（调用失败）"
      },
      {
        source: "local",
        text: "本地摘要正文。",
        renderedReason: "empty-response",
        parsedReason: "空响应",
        kind: "local-fallback",
        label: "本地回退（空响应）"
      }
    ];
    for (const style of styles) {
      for (const item of cases) {
        plan.notes[0]!.blocks[0]!.summary = {
          key: "k",
          source: item.source,
          text: item.text,
          ...(item.renderedReason ? { reason: item.renderedReason } : {}),
          generatedAt: at(9, 12)
        };
        const line = renderCommitBlock({ plan, style });
        expect(line).not.toContain("AI 总结");
        expect(line).not.toContain("\n");
        const parsed = parseRecordLine(line);
        expect(parsed).not.toBeNull();
        expect(parsed?.merged).toBe(false);
        expect(parsed?.summary).toEqual({
          kind: item.kind,
          label: item.label,
          ...(item.parsedReason ? { reason: item.parsedReason } : {}),
          text: item.text
        });
        if (style.showWordCount) {
          expect(parsed?.stats).toEqual({ added: 7, removed: 0, modified: 0, total: 7 });
        } else {
          expect(parsed?.stats).toBeUndefined();
        }
        if (item.source === "ai") {
          expect(line).toContain(` · ${item.text} %% ncl:`);
        } else {
          expect(line).toContain(` · ${item.label}：${item.text} %% ncl:`);
        }
      }
      delete plan.notes[0]!.blocks[0]!.summary;
      const bare = renderCommitBlock({ plan, style });
      const parsedBare = parseRecordLine(bare);
      expect(parsedBare).not.toBeNull();
      expect(parsedBare?.summary).toBeUndefined();
      expect(parsedBare?.merged).toBe(false);
      if (style.showWordCount) {
        expect(parsedBare?.stats).toEqual({ added: 7, removed: 0, modified: 0, total: 7 });
      } else {
        expect(parsedBare?.stats).toBeUndefined();
      }
      expect(bare).not.toContain("AI 总结");
    }
  });

  it("reads back merged AI and local merge lines with merged metadata", () => {
    const style = { showWordCount: true, showRatioBar: true };
    const aiLine = renderMergedRecordLine({
      timeLabel: "09:12–18:40",
      linkTarget: "欢迎笔记",
      deletedAll: false,
      sealedMode: "none",
      stats: { added: 12, removed: 2, modified: 1, total: 15 },
      style,
      summary: { label: "AI 总结", text: "合并了开头与结尾。" },
      mergeId: "merge-xyz"
    });
    expect(aiLine).not.toContain("AI 总结");
    expect(parseRecordLine(aiLine)).toMatchObject({
      markerId: "merge-xyz",
      merged: true,
      stats: { added: 12, removed: 2, modified: 1, total: 15 },
      summary: { kind: "ai", label: "AI 总结", text: "合并了开头与结尾。" }
    });

    const localLine = renderMergedRecordLine({
      timeLabel: "09:12–18:40",
      linkTarget: "欢迎笔记",
      deletedAll: false,
      sealedMode: "none",
      stats: { added: 12, removed: 2, modified: 1, total: 15 },
      style,
      summary: { label: "本地合并（未配置 AI）", text: "合并了 2 条摘要。" },
      mergeId: "merge-local"
    });
    expect(localLine).not.toContain("AI 总结");
    expect(parseRecordLine(localLine)).toMatchObject({
      markerId: "merge-local",
      merged: true,
      summary: {
        kind: "local-merge",
        label: "本地合并（未配置 AI）",
        reason: "未配置 AI",
        text: "合并了 2 条摘要。"
      }
    });

    // A group that reuses a single local-fallback summary keeps its visible label.
    const reusedFallback = renderMergedRecordLine({
      timeLabel: "09:12–18:40",
      linkTarget: "欢迎笔记",
      deletedAll: false,
      sealedMode: "none",
      style: { showWordCount: false, showRatioBar: false },
      summary: { label: "本地回退（调用失败）", text: "本地摘要正文。" },
      mergeId: "merge-fb"
    });
    expect(reusedFallback).toBe(
      "- 09:12–18:40 [[欢迎笔记]] · 本地回退（调用失败）：本地摘要正文。 %% ncl:merge-fb:0 %%"
    );
    expect(reusedFallback).not.toContain("AI 总结");
    expect(parseRecordLine(reusedFallback)).toMatchObject({
      merged: true,
      summary: {
        kind: "local-fallback",
        label: "本地回退（调用失败）",
        reason: "调用失败",
        text: "本地摘要正文。"
      }
    });
  });
});

describe("parseRecordFile and group aggregation", () => {
  it("groups by source note in first-occurrence order and ignores user prose", () => {
    const lineA1 = realLine("A.md", "a", "ab", at(9, 0));
    const lineB1 = realLine("B.md", "b", "bc", at(9, 5));
    const lineA2 = "- 10:00 [[A|别名A]] · 改 2 字（+2 / -0 / ~0） %% ncl:abc:1 %%";
    const raw = `# 日记\n\n${lineA1}\n手写段落\n\n${lineB1}\n${lineA2}\n尾注`;
    const parsed = parseRecordFile(raw);
    expect(parsed.recordLines).toHaveLength(3);
    expect(parsed.groups.map((group) => group.key)).toEqual(["A", "B"]);
    expect(parsed.groups[0]?.records).toHaveLength(2);
    expect(parsed.groups[1]?.records).toHaveLength(1);
    expect(parsed.groups[0]?.records[1]?.alias).toBe("别名A");
    expect(parsed.groupsByKey.get("A")?.records[0]?.lineIndex).toBe(2);
    expect(parsed.lines[1]?.raw).toBe("\n");
    expect(parsed.lines[3]?.raw).toBe("手写段落\n");
  });

  it("aggregates stats, time range, flags, and distinct summaries in order", () => {
    const line1 = "- 09:12 [[欢迎笔记|欢迎]] · 改 10 字（+8 / -2 / ~0） · AI 总结：补充了开头。 %% ncl:a:0 %%";
    const line2 = "- 11:30 [[欢迎笔记|欢迎]]（同步前快照） · 改 4 字（+4 / -0 / ~0） · AI 总结：补充了开头。 %% ncl:b:0 %%";
    const line3 = "- 18:40 [[欢迎笔记]] · 改 5 字（+3 / -0 / ~2） · 本地回退（未配置 AI）：补充了结尾。 %% ncl:c:0 %%";
    const parsed = parseRecordFile(`${line1}\n${line2}\n${line3}\n`);
    const aggregate = aggregateRecordGroup(parsed.groups[0]!);
    expect(aggregate.timeStart).toBe("09:12");
    expect(aggregate.timeEnd).toBe("18:40");
    expect(aggregate.timeLabel).toBe("09:12–18:40");
    expect(aggregate.stats).toEqual({ added: 15, removed: 2, modified: 2, total: 19 });
    expect(aggregate.deletedAll).toBe(false);
    expect(aggregate.sealedMode).toBe("some");
    expect(aggregate.alias).toBe("欢迎");
    expect(aggregate.distinctSummaries).toEqual([
      { time: "09:12", label: "AI 总结", kind: "ai", text: "补充了开头。" },
      { time: "18:40", label: "本地回退（未配置 AI）", kind: "local-fallback", reason: "未配置 AI", text: "补充了结尾。" }
    ]);
  });

  it("omits aggregate stats if any member lacks parseable stats, and tracks all-deleted/all-sealed", () => {
    const line1 = "- 09:12 [[A]] · 改 10 字（+8 / -2 / ~0） %% ncl:a:0 %%";
    const line2 = "- 11:30 [[A]] · AI 总结：没有字数的旧记录。 %% ncl:b:0 %%";
    const parsed = parseRecordFile(`${line1}\n${line2}\n`);
    const aggregate = aggregateRecordGroup(parsed.groups[0]!);
    expect(aggregate.stats).toBeUndefined();
    expect(aggregate.timeLabel).toBe("09:12–11:30");

    const deletedSealed = parseRecordFile(
      [
        "- 10:00 ~~[[旧笔记]]~~（已删除）（同步前快照） · 改 2 字（+0 / -2 / ~0） %% ncl:a:0 %%",
        "- 10:05 ~~[[旧笔记]]~~（已删除） · 改 3 字（+0 / -3 / ~0） %% ncl:b:0 %%"
      ].join("\n")
    );
    const agg2 = aggregateRecordGroup(deletedSealed.groups[0]!);
    expect(agg2.deletedAll).toBe(true);
    expect(agg2.sealedMode).toBe("some");
    expect(agg2.timeLabel).toBe("10:00–10:05");
  });
});

describe("applyRecordGroupMerges", () => {
  const replacementA = "- 09:00–10:00 [[A|别名A]] · 改 3 字（+3 / -0 / ~0） · 合并摘要。 %% ncl:merge-1:0 %%";

  it("replaces the first group line in place, removes the rest, and preserves all other bytes", () => {
    const raw = [
      "# 日记\r\n",
      "\r\n",
      "- 09:00 [[A]] · 改 1 字（+1 / -0 / ~0） %% ncl:a:0 %%\r\n",
      "手写段落\r\n",
      "- 09:30 [[B]] · 改 2 字（+2 / -0 / ~0） %% ncl:b:0 %%\r\n",
      "- 10:00 [[A|别名A]] · 改 2 字（+2 / -0 / ~0） %% ncl:a:1 %%\r\n",
      "\r\n",
      "尾注"
    ].join("");
    const result = applyRecordGroupMerges(raw, new Map([["A", replacementA]]));
    const expected = [
      "# 日记\r\n",
      "\r\n",
      `${replacementA}\r\n`,
      "手写段落\r\n",
      "- 09:30 [[B]] · 改 2 字（+2 / -0 / ~0） %% ncl:b:0 %%\r\n",
      "\r\n",
      "尾注"
    ].join("");
    expect(result.content).toBe(expected);
    expect(result).toMatchObject({
      originalRecordLines: 3,
      mergedSourceLines: 2,
      mergedGroups: 1,
      removedLines: 1,
      resultRecordLines: 2
    });
  });

  it("keeps singleton rows, LF endings, and a missing trailing newline untouched when the last record is removed", () => {
    const raw = [
      "开头\n",
      "- 09:00 [[A]] · 改 1 字（+1 / -0 / ~0） %% ncl:a:0 %%\n",
      "手写\n",
      "- 10:00 [[A]] · 改 2 字（+2 / -0 / ~0） %% ncl:a:1 %%"
    ].join("");
    const result = applyRecordGroupMerges(raw, new Map([["A", replacementA]]));
    expect(result.content).toBe(`开头\n${replacementA}\n手写\n`);
    expect(result.content.endsWith("尾注")).toBe(false);
    expect(result.resultRecordLines).toBe(1);
  });

  it("returns the exact original input when there are no mergeable replacements", () => {
    const raw = "- 09:00 [[A]] · 改 1 字（+1 / -0 / ~0） %% ncl:a:0 %%\r\n手写\r\n";
    const result = applyRecordGroupMerges(raw, new Map([["A", replacementA]]));
    expect(result.content).toBe(raw);
    expect(result).toMatchObject({ mergedGroups: 0, mergedSourceLines: 0, removedLines: 0, resultRecordLines: 1 });
  });

  it("allows a previously merged line to be merged again with later records", () => {
    const mergedFirst =
      "- 09:00–10:00 [[A]] · 改 3 字（+3 / -0 / ~0） · AI 总结：第一段变化。 %% ncl:merge-old:0 %%";
    const later = "- 11:00 [[A]] · 改 2 字（+2 / -0 / ~0） · AI 总结：第二段变化。 %% ncl:new:0 %%";
    const parsed = parseRecordFile(`${mergedFirst}\n${later}\n`);
    expect(parsed.recordLines.map((record) => record.merged)).toEqual([true, false]);
    const aggregate = aggregateRecordGroup(parsed.groups[0]!);
    expect(aggregate.timeLabel).toBe("09:00–11:00");
    expect(aggregate.stats).toEqual({ added: 5, removed: 0, modified: 0, total: 5 });
    expect(aggregate.distinctSummaries.map((item) => item.text)).toEqual([
      "第一段变化。",
      "第二段变化。"
    ]);
  });
});

describe("mixed old/new summary aggregation and merging", () => {
  const oldAi =
    "- 09:12 [[欢迎笔记]] · 改 10 字（+8 / -2 / ~0） · AI 总结：补充了开头。 %% ncl:a:0 %%";
  const newAiDup =
    "- 11:30 [[欢迎笔记|欢迎]]（同步前快照） · 改 4 字（+4 / -0 / ~0） · 补充了开头。 %% ncl:b:0 %%";
  const newAi =
    "- 12:00 [[欢迎笔记]] · 改 3 字（+3 / -0 / ~0） · 补充了结尾（含括号）：已完成 · 复核。 %% ncl:c:0 %%";
  const oldMerged =
    "- 12:30 [[欢迎笔记]] · 改 3 字（+3 / -0 / ~0） · AI 总结：合并了前两段。 %% ncl:merge-old:0 %%";
  const local =
    "- 18:40 [[欢迎笔记]] · 改 5 字（+3 / -0 / ~2） · 本地回退（未配置 AI）：补充了结尾。 %% ncl:d:0 %%";
  const raw = [oldAi, newAiDup, newAi, oldMerged, local].join("\n");

  it("aggregates mixed groups from parsed kinds and texts rather than string prefixes", () => {
    const parsed = parseRecordFile(raw);
    expect(parsed.recordLines.map((record) => record.merged)).toEqual([false, false, false, true, false]);
    expect(parsed.recordLines.map((record) => record.summary?.kind)).toEqual([
      "ai",
      "ai",
      "ai",
      "ai",
      "local-fallback"
    ]);
    const aggregate = aggregateRecordGroup(parsed.groups[0]!);
    expect(aggregate.recordCount).toBe(5);
    expect(aggregate.timeLabel).toBe("09:12–18:40");
    expect(aggregate.alias).toBe("欢迎");
    expect(aggregate.sealedMode).toBe("some");
    expect(aggregate.deletedAll).toBe(false);
    expect(aggregate.stats).toEqual({ added: 21, removed: 2, modified: 2, total: 25 });
    expect(aggregate.distinctSummaries).toEqual([
      { time: "09:12", label: "AI 总结", kind: "ai", text: "补充了开头。" },
      { time: "12:00", label: "AI 总结", kind: "ai", text: "补充了结尾（含括号）：已完成 · 复核。" },
      { time: "12:30", label: "AI 总结", kind: "ai", text: "合并了前两段。" },
      {
        time: "18:40",
        label: "本地回退（未配置 AI）",
        kind: "local-fallback",
        reason: "未配置 AI",
        text: "补充了结尾。"
      }
    ]);
    // The new-format AI summary is deduplicated against the legacy one by text.
    expect(aggregate.distinctSummaries.filter((item) => item.text === "补充了开头。")).toHaveLength(1);
  });

  it("writes a D4 replacement for a mixed group and preserves every other byte", () => {
    const source = [
      "# 日记\r\n",
      "手写内容逐字节保留\r\n",
      `${oldAi}\r\n`,
      `${newAiDup}\r\n`,
      "手写备注\r\n",
      `${newAi}\r\n`,
      `${oldMerged}\r\n`,
      `${local}\r\n`,
      "尾注"
    ].join("");
    const parsed = parseRecordFile(source);
    const aggregate = aggregateRecordGroup(parsed.groups[0]!);
    const replacement = renderMergedRecordLine({
      timeLabel: aggregate.timeLabel,
      linkTarget: aggregate.linkTarget,
      ...(aggregate.alias ? { alias: aggregate.alias } : {}),
      deletedAll: aggregate.deletedAll,
      sealedMode: aggregate.sealedMode,
      ...(aggregate.stats ? { stats: aggregate.stats } : {}),
      style: { showWordCount: true, showRatioBar: false },
      summary: { label: "AI 总结", text: "合并了 5 条记录的变化。" },
      mergeId: "merge-mixed"
    });
    expect(replacement).toBe(
      "- 09:12–18:40 [[欢迎笔记|欢迎]]（含同步前快照） · 改 25 字（+21 / -2 / ~2） · 合并了 5 条记录的变化。 %% ncl:merge-mixed:0 %%"
    );
    expect(replacement).not.toContain("AI 总结");

    const result = applyRecordGroupMerges(source, new Map([["欢迎笔记", replacement]]));
    expect(result.content).toBe(
      ["# 日记\r\n", "手写内容逐字节保留\r\n", `${replacement}\r\n`, "手写备注\r\n", "尾注"].join("")
    );
    expect(result).toMatchObject({
      originalRecordLines: 5,
      mergedSourceLines: 5,
      mergedGroups: 1,
      removedLines: 4,
      resultRecordLines: 1
    });
    expect(result.content).not.toContain("AI 总结");
    expect(parseRecordLine(replacement)).toMatchObject({
      merged: true,
      sealed: true,
      alias: "欢迎",
      summary: { kind: "ai", label: "AI 总结", text: "合并了 5 条记录的变化。" }
    });
  });
});

describe("renderMergedRecordLine", () => {
  const style = { showWordCount: true, showRatioBar: true };

  it("renders a compact one-line merged record with stats, inline bar, summary and marker", () => {
    const line = renderMergedRecordLine({
      timeLabel: "09:12–18:40",
      linkTarget: "欢迎笔记",
      deletedAll: false,
      sealedMode: "none",
      stats: { added: 12, removed: 2, modified: 1, total: 15 },
      style,
      summary: { label: "AI 总结", text: "补充了开头与结尾。" },
      mergeId: "merge-1"
    });
    expect(line).not.toContain("\n");
    expect(line.startsWith("- 09:12–18:40 [[欢迎笔记]] · 改 15 字（+12 / -2 / ~1） · ")).toBe(true);
    expect(line).toContain("🟨6.7% 🟩80.0% 🟥13.3%");
    expect(line).toContain('class="ncl-ratio-bar"');
    // D4: successful AI merge summaries no longer carry the "AI 总结：" prefix.
    expect(line).toContain(" · 补充了开头与结尾。 %% ncl:merge-1:0 %%");
    expect(line).not.toContain("AI 总结");
    expect(parseRecordLine(line)).toMatchObject({
      timeStart: "09:12",
      timeEnd: "18:40",
      markerId: "merge-1",
      merged: true,
      summary: { kind: "ai", label: "AI 总结", text: "补充了开头与结尾。" },
      stats: { added: 12, removed: 2, modified: 1, total: 15 }
    });
  });

  it("respects style switches and handles deleted/sealed/missing stats", () => {
    expect(
      renderMergedRecordLine({
        timeLabel: "10:00",
        linkTarget: "旧笔记",
        deletedAll: true,
        sealedMode: "some",
        stats: { added: 0, removed: 4, modified: 0, total: 4 },
        style: { showWordCount: false, showRatioBar: true },
        summary: { label: "本地合并（未配置 AI）", text: "删除了旧笔记。" },
        mergeId: "merge-2"
      })
    ).toBe(
      "- 10:00 ~~[[旧笔记]]~~（已删除）（含同步前快照） · 🟨0.0% 🟩0.0% 🟥100.0% <span class=\"ncl-ratio-bar\" role=\"img\" aria-label=\"改写 0.0%，新增 0.0%，删除 100.0%\"><span class=\"ncl-ratio-seg ncl-ratio-removed\" style=\"width:100.0%\"></span></span> · 本地合并（未配置 AI）：删除了旧笔记。 %% ncl:merge-2:0 %%"
    );
    const bare = renderMergedRecordLine({
      timeLabel: "10:00",
      linkTarget: "A",
      alias: "别名",
      deletedAll: false,
      sealedMode: "all",
      style: { showWordCount: true, showRatioBar: true },
      mergeId: "merge-3"
    });
    expect(bare).toBe("- 10:00 [[A|别名]]（同步前快照） %% ncl:merge-3:0 %%");
    expect(parseRecordLine(bare)).toMatchObject({ sealed: true, alias: "别名", linkTarget: "A" });
  });

  it("writes AI merges without the old prefix while local sources keep their label (D4)", () => {
    const base = {
      timeLabel: "10:00",
      linkTarget: "A",
      deletedAll: false,
      sealedMode: "none" as const,
      style: { showWordCount: false, showRatioBar: false },
      mergeId: "merge-x"
    };
    const aiDefault = renderMergedRecordLine({
      ...base,
      summary: { label: "AI 总结", text: "  合并后的正文。  " }
    });
    expect(aiDefault).toBe("- 10:00 [[A]] · 合并后的正文。 %% ncl:merge-x:0 %%");
    expect(aiDefault).not.toContain("AI 总结");

    const aiExplicit = renderMergedRecordLine({
      ...base,
      summary: { label: "AI 总结", text: "显式来源。", source: "ai" }
    });
    expect(aiExplicit).toBe("- 10:00 [[A]] · 显式来源。 %% ncl:merge-x:0 %%");

    const aiCustomLabel = renderMergedRecordLine({
      ...base,
      summary: { label: "任意标签", text: "显式 AI。", source: "ai" }
    });
    expect(aiCustomLabel).toBe("- 10:00 [[A]] · 显式 AI。 %% ncl:merge-x:0 %%");

    const localExplicit = renderMergedRecordLine({
      ...base,
      summary: { label: "本地合并（空响应）", text: "本地合并正文。", source: "local" }
    });
    expect(localExplicit).toBe(
      "- 10:00 [[A]] · 本地合并（空响应）：本地合并正文。 %% ncl:merge-x:0 %%"
    );

    const keptLabel = renderMergedRecordLine({
      ...base,
      summary: { label: "自定义标签", text: "保留标签。", source: "local" }
    });
    expect(keptLabel).toBe("- 10:00 [[A]] · 自定义标签：保留标签。 %% ncl:merge-x:0 %%");

    const empty = renderMergedRecordLine({
      ...base,
      summary: { label: "AI 总结", text: "   " }
    });
    expect(empty).toBe("- 10:00 [[A]] %% ncl:merge-x:0 %%");
    expect(empty).not.toContain("AI 总结");
    expect(empty).not.toMatch(/ · /);
  });
});
