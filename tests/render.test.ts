import { describe, expect, it } from "vitest";
import { diffStats } from "../src/core/diff";
import { formatDateTime } from "../src/core/paths";
import {
  applyCaptureToPending,
  buildCommitPlan,
  createPendingFromLocalChange,
  type IdFactory
} from "../src/core/pending";
import {
  commitLineMarker,
  composeAppendPayload,
  composeConflictCopyContent,
  composeNewTargetContent,
  computePercentages,
  detectEol,
  hasCommitLines,
  renderCommitBlock,
  renderCommitLines,
  renderRatioBar,
  wikilinkForNote
} from "../src/core/render";
import type { PendingNote, SummaryReason, SummaryRecord } from "../src/core/types";

const ids: IdFactory = (() => {
  let counter = 0;
  return (prefix, at) => `${prefix}-${at}-${++counter}`;
})();

function pending(
  path: string,
  before: string,
  after: string,
  at = new Date(2026, 11, 25, 9, 41).getTime()
): PendingNote {
  const note = createPendingFromLocalChange(path, before, after, at, ids);
  if (!note) throw new Error("expected change");
  return note;
}

describe("ratio percentages and bar", () => {
  it("rounds to one decimal and always sums to 100.0", () => {
    const stats = { added: 20, removed: 8, modified: 7, total: 35 };
    const p = computePercentages(stats);
    expect(p).toEqual({ modified: 20, added: 57.1, removed: 22.9 });
    expect(Math.round((p.modified + p.added + p.removed) * 10)).toBe(1000);
    expect(computePercentages({ added: 1, removed: 1, modified: 1, total: 3 })).toEqual({
      modified: 33.4,
      added: 33.3,
      removed: 33.3
    });
    expect(computePercentages({ added: 0, removed: 0, modified: 1, total: 1 })).toEqual({
      modified: 100,
      added: 0,
      removed: 0
    });
  });

  it("renders yellow, green, red segments in that order with accessible labels", () => {
    const stats = { added: 50, removed: 25, modified: 25, total: 100 };
    const html = renderRatioBar(stats);
    expect(html).toContain('role="img"');
    expect(html).toContain("改写 25.0%，新增 50.0%，删除 25.0%");
    expect(html.indexOf("ncl-ratio-modified")).toBeLessThan(html.indexOf("ncl-ratio-added"));
    expect(html.indexOf("ncl-ratio-added")).toBeLessThan(html.indexOf("ncl-ratio-removed"));
    expect(html).toContain("width:25.0%");
    expect(html).toContain("width:50.0%");
    expect(renderRatioBar({ added: 0, removed: 0, modified: 2, total: 2 })).not.toContain("ncl-ratio-added");
  });
});

describe("one-line record rendering", () => {
  const at = new Date(2026, 11, 25, 9, 41, 0).getTime();
  const note = pending("项目/计划.md", "旧内容", "旧内容，新增说明。", at);
  const plan = buildCommitPlan([note], "变更记录/2026/2026-12/2026-12-25.md", at);

  it("renders exactly one compact line per changed note with optional styles and hidden inline marker", () => {
    const summary: SummaryRecord = {
      key: "k",
      source: "ai",
      text: "补充了新增说明。",
      model: "test-model",
      generatedAt: at
    };
    plan.notes[0]!.blocks[0]!.summary = summary;
    const lines = renderCommitLines({
      plan,
      style: { showWordCount: true, showRatioBar: true }
    });
    expect(lines).toHaveLength(1);
    const line = lines[0]!;
    expect(line).not.toContain("\n");
    expect(line).not.toContain("\r");
    expect(line.startsWith("- 09:41 [[项目/计划|计划]] · 改 6 字（+6 / -0 / ~0） · 🟨0.0% 🟩100.0% 🟥0.0% ")).toBe(true);
    expect(line).toContain('class="ncl-ratio-bar"');
    // D4: successful AI summaries are written as plain prose after the existing separator.
    expect(line).toContain(` · 补充了新增说明。 ${commitLineMarker(plan.commitId, 0)}`);
    expect(line).not.toContain("AI 总结");
    expect(line.endsWith(` ${commitLineMarker(plan.commitId, 0)}`)).toBe(true);
    expect(line).not.toContain("**");
    expect(line).not.toContain("> [!");
    expect(line).not.toContain("### ");
    expect(renderCommitBlock({ plan, style: { showWordCount: true, showRatioBar: true } })).toBe(line);
  });

  it("writes successful AI summaries as plain prose in every style combination (D4)", () => {
    const marker = commitLineMarker(plan.commitId, 0);
    plan.notes[0]!.blocks[0]!.summary = {
      key: "k",
      source: "ai",
      text: "补充了新增说明。",
      model: "test-model",
      generatedAt: at
    };
    const full = renderCommitBlock({ plan, style: { showWordCount: true, showRatioBar: true } });
    expect(full.startsWith("- 09:41 [[项目/计划|计划]] · 改 6 字（+6 / -0 / ~0） · 🟨0.0% 🟩100.0% 🟥0.0% ")).toBe(true);
    expect(full.endsWith(` · 补充了新增说明。 ${marker}`)).toBe(true);
    expect(full).not.toContain("AI 总结");

    const wordOnly = renderCommitBlock({ plan, style: { showWordCount: true, showRatioBar: false } });
    expect(wordOnly).toBe(
      `- 09:41 [[项目/计划|计划]] · 改 6 字（+6 / -0 / ~0） · 补充了新增说明。 ${marker}`
    );
    expect(wordOnly).not.toContain("AI 总结");

    const ratioOnly = renderCommitBlock({ plan, style: { showWordCount: false, showRatioBar: true } });
    expect(ratioOnly.startsWith("- 09:41 [[项目/计划|计划]] · 🟨0.0% 🟩100.0% 🟥0.0% ")).toBe(true);
    expect(ratioOnly.endsWith(` · 补充了新增说明。 ${marker}`)).toBe(true);
    expect(ratioOnly).not.toContain("改 6 字");
    expect(ratioOnly).not.toContain("AI 总结");

    const minimal = renderCommitBlock({ plan, style: { showWordCount: false, showRatioBar: false } });
    expect(minimal).toBe(`- 09:41 [[项目/计划|计划]] · 补充了新增说明。 ${marker}`);
    expect(minimal).not.toContain("AI 总结");
    expect(minimal).not.toContain("改 6 字");
    expect(minimal).not.toContain("ncl-ratio-bar");
  });

  it("keeps AI summary prose containing separators, colons and parentheses intact", () => {
    const text = "推进 A · 修复 B：完成（已验证）。";
    const marker = commitLineMarker(plan.commitId, 0);
    plan.notes[0]!.blocks[0]!.summary = {
      key: "k",
      source: "ai",
      text,
      generatedAt: at
    };
    const line = renderCommitBlock({ plan, style: { showWordCount: true, showRatioBar: false } });
    expect(line).toBe(`- 09:41 [[项目/计划|计划]] · 改 6 字（+6 / -0 / ~0） · ${text} ${marker}`);
    expect(line).not.toContain("AI 总结");
  });

  it("keeps explicit local labels for every fallback reason and never emits the AI prefix", () => {
    const cases: Array<[SummaryReason, string]> = [
      ["unconfigured", "本地回退（未配置 AI）："],
      ["failed", "本地回退（调用失败）："],
      ["empty-response", "本地回退（空响应）："]
    ];
    const marker = commitLineMarker(plan.commitId, 0);
    for (const [reason, label] of cases) {
      plan.notes[0]!.blocks[0]!.summary = {
        key: "k",
        source: "local",
        text: "本地摘要正文。",
        reason,
        generatedAt: at
      };
      const minimal = renderCommitBlock({ plan, style: { showWordCount: false, showRatioBar: false } });
      expect(minimal).toBe(`- 09:41 [[项目/计划|计划]] · ${label}本地摘要正文。 ${marker}`);
      expect(minimal).not.toContain("AI 总结");
      const styled = renderCommitBlock({ plan, style: { showWordCount: true, showRatioBar: true } });
      expect(styled).toContain(` · ${label}本地摘要正文。 ${marker}`);
      expect(styled).toContain(" · 改 6 字（+6 / -0 / ~0） · 🟨0.0% 🟩100.0% 🟥0.0% ");
      expect(styled).not.toContain("AI 总结");
    }
  });

  it("omits empty AI summaries entirely and leaves no-summary lines unchanged", () => {
    const marker = commitLineMarker(plan.commitId, 0);
    plan.notes[0]!.blocks[0]!.summary = { key: "k", source: "ai", text: "", generatedAt: at };
    expect(
      renderCommitBlock({ plan, style: { showWordCount: true, showRatioBar: false } })
    ).toBe(`- 09:41 [[项目/计划|计划]] · 改 6 字（+6 / -0 / ~0） ${marker}`);

    plan.notes[0]!.blocks[0]!.summary = { key: "k", source: "ai", text: "   ", generatedAt: at };
    expect(
      renderCommitBlock({ plan, style: { showWordCount: false, showRatioBar: false } })
    ).toBe(`- 09:41 [[项目/计划|计划]] ${marker}`);

    delete plan.notes[0]!.blocks[0]!.summary;
    const noSummary = renderCommitBlock({ plan, style: { showWordCount: true, showRatioBar: true } });
    expect(noSummary.startsWith("- 09:41 [[项目/计划|计划]] · 改 6 字（+6 / -0 / ~0） · 🟨0.0% 🟩100.0% 🟥0.0% ")).toBe(true);
    expect(noSummary.endsWith(`</span></span> ${marker}`)).toBe(true);
    expect(noSummary).not.toContain("AI 总结");
  });

  it("omits switched-off styles and marks local fallback summaries honestly", () => {
    plan.notes[0]!.blocks[0]!.summary = {
      key: "k",
      source: "local",
      text: "本地回退摘要。",
      reason: "unconfigured",
      generatedAt: at
    };
    const minimal = renderCommitBlock({
      plan,
      style: { showWordCount: false, showRatioBar: false }
    });
    expect(minimal).toContain("本地回退（未配置 AI）：本地回退摘要。");
    expect(minimal).not.toContain("改 6 字");
    expect(minimal).not.toContain("ncl-ratio-bar");
    expect(minimal).not.toContain("AI 总结：");
    expect(minimal).not.toContain("\n");

    delete plan.notes[0]!.blocks[0]!.summary;
    const bare = renderCommitBlock({
      plan,
      style: { showWordCount: false, showRatioBar: false }
    });
    expect(bare).toBe(`- 09:41 [[项目/计划|计划]] ${commitLineMarker(plan.commitId, 0)}`);
  });

  it("keeps sealed local snapshots as separate retained one-line records", () => {
    let state = pending("日记.md", "原本一句话。", "原本一句话，本地补充。", at);
    state = applyCaptureToPending(state, "设备 B 覆盖后的内容。", {
      at: at + 60_000,
      external: true,
      idFactory: ids
    }).note!;
    state = applyCaptureToPending(state, "设备 B 覆盖后的内容。本地追加。", {
      at: at + 120_000,
      external: false,
      idFactory: ids
    }).note!;
    const multiPlan = buildCommitPlan([state], "变更记录/2026-12-25.md", at + 180_000);
    const lines = renderCommitLines({
      plan: multiPlan,
      style: { showWordCount: true, showRatioBar: true }
    });
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("[[日记]]（同步前快照）");
    expect(lines[0]).not.toContain("\n");
    expect(lines[1]).not.toContain("（同步前快照）");
    expect(lines[0]!.endsWith(commitLineMarker(multiPlan.commitId, 0))).toBe(true);
    expect(lines[1]!.endsWith(commitLineMarker(multiPlan.commitId, 1))).toBe(true);
  });

  it("renders one line per changed note when a commit contains multiple notes", () => {
    const second = pending("笔记本/第二篇.md", "hello", "hello world", at);
    const multiPlan = buildCommitPlan(
      [note, second],
      "变更记录/2026/2026-12/2026-12-25.md",
      at
    );
    const lines = renderCommitLines({
      plan: multiPlan,
      style: { showWordCount: true, showRatioBar: false }
    });
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("[[项目/计划|计划]]");
    expect(lines[1]).toContain("[[笔记本/第二篇|第二篇]]");
    expect(lines.every((line) => !line.includes("\n"))).toBe(true);
    expect(lines[1]).toContain("改 6 字（+6 / -0 / ~0）");
    expect(multiPlan.notes).toHaveLength(2);
  });

  it("renders deleted notes compactly", () => {
    const deleted = pending("笔记/稍后删除.md", "四字内容", "", at);
    deleted.deleted = true;
    const deletedPlan = buildCommitPlan([deleted], "变更记录/2026-12-25.md", at);
    const line = renderCommitBlock({
      plan: deletedPlan,
      style: { showWordCount: true, showRatioBar: false }
    });
    expect(line).toContain("~~[[笔记/稍后删除|稍后删除]]~~（已删除）");
    expect(line).toContain("改 4 字（+0 / -4 / ~0）");
    expect(line).not.toContain("\n");
  });
});

describe("line markers and incremental target composition", () => {
  const line0 =
    "- 09:41 [[欢迎笔记]] · 改 6 字（+6 / -0 / ~0） %% ncl:abc:0 %%";
  const line1 =
    "- 09:41 [[第二篇]] · 改 2 字（+2 / -0 / ~0） %% ncl:abc:1 %%";

  it("checks all inline markers for idempotence and read-back verification", () => {
    const raw = `${line0}\n${line1}\n`;
    expect(hasCommitLines(raw, "abc", 2)).toBe(true);
    expect(hasCommitLines(raw.replace(/\r\n/g, "\n"), "abc", 2)).toBe(true);
    expect(hasCommitLines(`${line0}\n`, "abc", 2)).toBe(false);
    expect(hasCommitLines(raw, "abc", 3)).toBe(false);
    expect(hasCommitLines(raw, "other", 1)).toBe(false);
    expect(hasCommitLines("", "", 0)).toBe(false);
    // Markers sit on the record line itself; there are no separate marker lines.
    expect(raw.trimEnd().split("\n")).toHaveLength(2);
    expect(commitLineMarker("abc", 1)).toBe("%% ncl:abc:1 %%");
  });

  it("composes a new compact target note without headings or blank lines", () => {
    const content = composeNewTargetContent([line0, line1]);
    expect(content).toBe(`${line0}\n${line1}\n`);
    expect(content).not.toContain("# ");
    expect(content.split("\n").filter((line) => line === "")).toHaveLength(1); // trailing only
    expect(composeNewTargetContent([])).toBe("");
  });

  it("only produces appended bytes for existing targets, without modifying old content or adding blank lines", () => {
    const existing = "# 我的日记\n\n今天很充实。\n";
    const payload = composeAppendPayload(existing, [line0, line1]);
    expect(payload).toBe(`${line0}\n${line1}\n`);
    expect(existing + payload).toBe(`# 我的日记\n\n今天很充实。\n${line0}\n${line1}\n`);
    expect(composeAppendPayload("没有换行", [line0])).toBe(`\n${line0}\n`);
    expect(composeAppendPayload("已有空行\n\n", [line0])).toBe(`${line0}\n`);
    expect(composeAppendPayload("", [line0])).toBe(`${line0}\n`);
    expect(composeAppendPayload(existing, [])).toBe("");
  });

  it("uses the existing note's dominant EOL for appended lines and preserves legacy CRLF", () => {
    const existing = "# 我的日记\r\n\r\n今天很充实。\r\n";
    expect(detectEol(existing)).toBe("\r\n");
    const payload = composeAppendPayload(existing, [line0, line1]);
    expect(payload).toBe(`${line0}\r\n${line1}\r\n`);
    expect(payload.replace(/\r\n/g, "")).not.toContain("\n");
    expect(existing + payload).toContain(`${line0}\r\n`);
    expect(detectEol("# 普通\n内容\n")).toBe("\n");
  });

  it("composes a concise conflict copy with the original target reference", () => {
    const stamp = 1_800_000_000_000;
    const copy = composeConflictCopyContent("变更记录/2026-12-25.md", stamp, [line0, line1]);
    expect(copy.startsWith("# Record My Learning · 冲突副本\n")).toBe(true);
    expect(copy).toContain("> 原目标：[[变更记录/2026-12-25|2026-12-25]] · 另存于 ");
    expect(copy).toContain(`${line0}\n${line1}\n`);
    expect(copy.split("\n").filter((line) => line.startsWith("- "))).toHaveLength(2);
    // Three-argument legacy callers keep the old output without a day heading.
    expect(copy).not.toContain("## ");
    expect(copy).toBe(
      [
        "# Record My Learning · 冲突副本",
        `> 原目标：[[变更记录/2026-12-25|2026-12-25]] · 另存于 ${formatDateTime(stamp)}`,
        "",
        line0,
        line1,
        ""
      ].join("\n")
    );
  });

  it("adds the day heading to conflict copies for monthly notes when dayKey is provided", () => {
    const stamp = 1_800_000_000_000;
    const copy = composeConflictCopyContent(
      "变更记录/2026-12.md",
      stamp,
      [line0, line1],
      "2026-12-25"
    );
    expect(copy.startsWith("# Record My Learning · 冲突副本\n")).toBe(true);
    expect(copy).toContain("> 原目标：[[变更记录/2026-12|2026-12]] · 另存于 ");
    expect(copy).toBe(
      [
        "# Record My Learning · 冲突副本",
        `> 原目标：[[变更记录/2026-12|2026-12]] · 另存于 ${formatDateTime(stamp)}`,
        "",
        "## 2026-12-25",
        "",
        line0,
        line1,
        ""
      ].join("\n")
    );
    expect(copy.split("\n").filter((line) => line.startsWith("- "))).toHaveLength(2);
  });
});

describe("diff stats sanity for note fixture", () => {
  it("counts the documented fixture accurately", () => {
    expect(diffStats("旧内容", "旧内容，新增说明。").added).toBe(6);
  });
});

describe("wikilinks for tracked non-Markdown files", () => {
  it("keeps non-Markdown extensions in the link target while using a clean alias", () => {
    expect(wikilinkForNote("笔记/计划.md")).toBe("[[笔记/计划|计划]]");
    expect(wikilinkForNote("画板/项目.canvas")).toBe("[[画板/项目.canvas|项目]]");
    expect(wikilinkForNote("附件/说明.txt")).toBe("[[附件/说明.txt|说明]]");
    expect(wikilinkForNote("目录/README")).toBe("[[目录/README|README]]");
  });
});
