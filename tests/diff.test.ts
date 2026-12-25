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
});
