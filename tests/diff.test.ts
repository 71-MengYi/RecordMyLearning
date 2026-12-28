import { describe, expect, it } from "vitest";
import {
  buildLinePatch,
  buildPatchPreview,
  diffStats,
  firstChangedLine,
  formatPatch,
  sumStats
} from "../src/core/diff";

describe("diffStats", () => {
  it("returns zero stats for identical text and CRLF-only differences", () => {
    expect(diffStats("abc", "abc")).toEqual({ added: 0, removed: 0, modified: 0, total: 0 });
    expect(diffStats("第一行\r\n第二行", "第一行\n第二行")).toEqual({
      added: 0,
      removed: 0,
      modified: 0,
      total: 0
    });
  });

  it("counts pure insertions as added characters", () => {
    expect(diffStats("abc", "abXc")).toEqual({ added: 1, removed: 0, modified: 0, total: 1 });
    expect(diffStats("", "新增内容")).toEqual({ added: 4, removed: 0, modified: 0, total: 4 });
  });

  it("counts pure deletions as removed characters", () => {
    expect(diffStats("abXc", "abc")).toEqual({ added: 0, removed: 1, modified: 0, total: 1 });
    expect(diffStats("全部删除", "")).toEqual({ added: 0, removed: 4, modified: 0, total: 4 });
  });

  it("pairs replacements inside a hunk as modified characters", () => {
    expect(diffStats("hello", "hallo")).toEqual({ added: 0, removed: 0, modified: 1, total: 1 });
    expect(diffStats("abc", "xyz")).toEqual({ added: 0, removed: 0, modified: 3, total: 3 });
    expect(diffStats("abc", "wxyz")).toEqual({ added: 1, removed: 0, modified: 3, total: 4 });
    expect(diffStats("wxyz", "abc")).toEqual({ added: 0, removed: 1, modified: 3, total: 4 });
  });

  it("handles Chinese text, markup, newlines and emoji code points", () => {
    expect(diffStats("今天天气很好", "明天天气不错")).toEqual({
      added: 0,
      removed: 0,
      modified: 3,
      total: 3
    });
    expect(diffStats("hello world", "hello brave new world").added).toBe(10);
    expect(diffStats("a\nb\nc", "a\nB\nc")).toEqual({
      added: 0,
      removed: 0,
      modified: 1,
      total: 1
    });
    expect(diffStats("😀", "😀😃")).toEqual({ added: 1, removed: 0, modified: 0, total: 1 });
    expect(diffStats("😀", "😃")).toEqual({ added: 0, removed: 0, modified: 1, total: 1 });
  });

  it("counts deleting surrounding headings as removals only and never re-adds the kept body", () => {
    const before = "# 标题A\n\n正文B\n\n# 标题C\n";
    const removed = Array.from(before).length - Array.from("正文B").length;
    expect(diffStats(before, "正文B")).toEqual({
      added: 0,
      removed,
      modified: 0,
      total: removed
    });

    // Repeated heading words must not pull the kept body's characters into a heading.
    const repeated = "# 学习目标\n\n学习目标：掌握 diff 对齐\n\n## 总结\n";
    const kept = "学习目标：掌握 diff 对齐";
    const repeatedRemoved = Array.from(repeated).length - Array.from(kept).length;
    expect(diffStats(repeated, kept)).toEqual({
      added: 0,
      removed: repeatedRemoved,
      modified: 0,
      total: repeatedRemoved
    });
  });

  it("sums stats including totals", () => {
    expect(
      sumStats([
        { added: 1, removed: 2, modified: 3, total: 6 },
        { added: 4, removed: 0, modified: 2, total: 6 }
      ])
    ).toEqual({ added: 5, removed: 2, modified: 5, total: 12 });
  });
});

describe("line patch", () => {
  const before = "# 标题\n\n第一段\n旧句子\n结尾\n";
  const after = "# 标题\n\n第一段\n新句子\n新增一行\n结尾\n";

  it("builds unified patch hunks from line differences", () => {
    const hunks = buildLinePatch(before, after, 1);
    expect(hunks.length).toBe(1);
    const text = formatPatch(hunks);
    expect(text).toContain("@@");
    expect(text).toContain("-旧句子");
    expect(text).toContain("+新句子");
    expect(text).toContain("+新增一行");
    expect(text).toContain(" 第一段");
    expect(buildLinePatch("same", "same")).toEqual([]);
  });

  it("returns compact previews and truncates large patches", () => {
    const preview = buildPatchPreview(before, after, { context: 0 });
    expect(preview.hunks).toBe(1);
    expect(preview.truncated).toBe(false);
    const truncated = buildPatchPreview(before, after, { maxLines: 2, context: 0 });
    expect(truncated.truncated).toBe(true);
    expect(truncated.text).toContain("已截断");
    expect(firstChangedLine(before, after, 20)).toContain("旧句子");
  });

  it("keeps the surviving body as context when only surrounding headings are deleted", () => {
    const before = "# 标题A\n\n正文B\n\n# 标题C\n";
    const lines = buildLinePatch(before, "正文B").flatMap((hunk) => hunk.lines);
    expect(lines).toEqual(["-# 标题A", "-", " 正文B", "-", "-# 标题C"]);
    expect(lines.some((line) => line.startsWith("-") && line.includes("正文B"))).toBe(false);
    expect(lines.some((line) => line.startsWith("+") && line.includes("正文B"))).toBe(false);
  });

  it("keeps the last body line as context when EOF newline presence differs", () => {
    const before = "## 标题A\n正文B第一行\n正文B第二行\n## 标题C";
    const after = "正文B第一行\n正文B第二行";
    const lines = buildLinePatch(before, after).flatMap((hunk) => hunk.lines);
    expect(lines).toEqual([
      "-## 标题A",
      " 正文B第一行",
      " 正文B第二行",
      "-## 标题C"
    ]);

    const withTrailingNewline = "# 标题A\n\n正文B\n\n# 标题C\n";
    const withoutTrailingNewline = "正文B";
    expect(
      buildLinePatch(withTrailingNewline, withoutTrailingNewline).flatMap((hunk) => hunk.lines)
    ).toEqual(["-# 标题A", "-", " 正文B", "-", "-# 标题C"]);

    // A pure EOF-newline change is not a line-level content change.
    expect(buildLinePatch("abc\n", "abc")).toEqual([]);
    expect(buildLinePatch("abc", "abc\n")).toEqual([]);
    expect(buildPatchPreview("abc\n", "abc").text).toBe("");
  });

  it("passes the correct context diff to the AI summary prompt", () => {
    const before = "# 标题A\n\n正文B\n\n# 标题C\n";
    const preview = buildPatchPreview(before, "正文B", { context: 1 });
    expect(preview.text).toContain("-# 标题A");
    expect(preview.text).toContain(" 正文B");
    expect(preview.text).toContain("-# 标题C");
    expect(preview.text).not.toContain("-正文B");
    expect(preview.text).not.toContain("+正文B");
    expect(preview.text).not.toContain("No newline at end of file");
  });
});
