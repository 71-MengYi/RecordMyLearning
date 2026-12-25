import { describe, expect, it } from "vitest";
import {
  computeNextAutoDue,
  isExcludedBySettings,
  resolveConflictCopyPath,
  resolvePeriodicPath,
  templatePreview,
  validateDestinationRoot,
  validatePathTemplate
} from "../src/core/paths";
import { DEFAULT_SETTINGS, normalizeSettings, parseAutoCommitHours, parseExcludedFoldersText } from "../src/settings-model";

function at(year: number, month: number, day: number, hour = 9, minute = 41): number {
  return new Date(year, month - 1, day, hour, minute, 0).getTime();
}

describe("periodic path templates", () => {
  const base = { destinationRoot: "变更记录", pathTemplate: "YYYY/YYYY-MM/YYYY-MM-DD" };

  it("resolves daily nested paths", () => {
    const result = resolvePeriodicPath(base, at(2026, 12, 25));
    expect(result).toEqual({
      ok: true,
      path: "变更记录/2026/2026-12/2026-12-25.md",
      relativeLabel: "2026/2026-12/2026-12-25",
      basename: "2026-12-25"
    });
  });

  it("supports month, quarter, ISO week and year templates", () => {
    const stamp = at(2026, 12, 25);
    expect(resolvePeriodicPath({ destinationRoot: "日志", pathTemplate: "YYYY/YYYY-MM" }, stamp)).toMatchObject({
      ok: true,
      path: "日志/2026/2026-12.md"
    });
    expect(resolvePeriodicPath({ destinationRoot: "日志", pathTemplate: "YYYY/[Q]Q" }, stamp)).toMatchObject({
      ok: true,
      path: "日志/2026/Q4.md"
    });
    expect(resolvePeriodicPath({ destinationRoot: "日志", pathTemplate: "GGGG-[W]WW" }, stamp)).toMatchObject({
      ok: true,
      path: "日志/2026-W52.md"
    });
    expect(resolvePeriodicPath({ destinationRoot: "日志", pathTemplate: "YYYY" }, stamp)).toMatchObject({
      ok: true,
      path: "日志/2026.md"
    });
    expect(resolvePeriodicPath({ destinationRoot: "日志", pathTemplate: "YYYY-MM-DD" }, stamp)).toMatchObject({
      ok: true,
      path: "日志/2026-12-25.md"
    });
  });

  it("strips a trailing .md and extra slashes", () => {
    const result = resolvePeriodicPath(
      { destinationRoot: "/记录/", pathTemplate: "/YYYY/MM//DD.md/" },
      at(2026, 12, 25)
    );
    expect(result).toMatchObject({ ok: true, path: "记录/2026/12/25.md" });
  });

  it("rejects unsafe or invalid paths", () => {
    expect(validateDestinationRoot("")).toContain("不能为空");
    expect(validateDestinationRoot("../外面")).toContain("..");
    expect(resolvePeriodicPath({ destinationRoot: "../x", pathTemplate: "YYYY" }, at(2026, 1, 1)).ok).toBe(false);
    expect(validatePathTemplate("YYYY/../../x")).toContain("..");
    expect(validatePathTemplate("YYYY-MM-DD HH:mm")).toContain("不支持");
    expect(validatePathTemplate("[.obsidian]/YYYY")).toContain("系统目录");
    expect(resolvePeriodicPath({ destinationRoot: "记录", pathTemplate: "YYYY/[Q" }, at(2026, 1, 1)).ok).toBe(false);
  });

  it("previews future destinations and conflict copy names", () => {
    const rows = templatePreview({ destinationRoot: "记录", pathTemplate: "YYYY-MM-DD" }, at(2026, 12, 25));
    expect(rows.map((row) => row.path)).toEqual([
      "记录/2026-12-25.md",
      "记录/2026-12-26.md",
      "记录/2027-01-26.md"
    ]);
    expect(resolveConflictCopyPath("变更记录/2026/2026-12-25.md", at(2026, 12, 25, 10, 2))).toBe(
      "变更记录/2026/2026-12-25.冲突副本-20261225-100200.md"
    );
  });
});

describe("settings and exclusions", () => {
  it("normalizes legacy/invalid settings safely", () => {
    const settings = normalizeSettings({
      destinationRoot: " 记录 ",
      autoCommitHours: -2,
      showAiSummary: "yes",
      aiTimeoutSec: 999,
      excludedFolders: "模板/\n草稿，模板"
    });
    expect(settings.destinationRoot).toBe("记录");
    expect(settings.autoCommitHours).toBeNull();
    expect(settings.showAiSummary).toBe(DEFAULT_SETTINGS.showAiSummary);
    expect(settings.aiTimeoutSec).toBe(120);
    expect(settings.excludedFolders).toEqual(["模板", "草稿"]);
    expect(parseExcludedFoldersText(" a/b \n\n c ")).toEqual(["a/b", "c"]);
  });

  it("parses manually entered hour intervals", () => {
    expect(parseAutoCommitHours("")).toEqual({ value: null });
    expect(parseAutoCommitHours("0")).toEqual({ value: null });
    expect(parseAutoCommitHours("2")).toEqual({ value: 2 });
    expect(parseAutoCommitHours("0.5")).toEqual({ value: 0.5 });
    expect(parseAutoCommitHours("abc").error).toBeTruthy();
    expect(parseAutoCommitHours("1000").error).toBeTruthy();
    expect(parseAutoCommitHours("-1").error).toBeTruthy();
  });

  it("excludes destination, explicit folders and Obsidian system dirs", () => {
    const settings = { ...DEFAULT_SETTINGS, destinationRoot: "变更记录", excludedFolders: ["模板", "归档/旧"] };
    expect(isExcludedBySettings("变更记录/2026/2026-12-25.md", settings)).toBe(true);
    expect(isExcludedBySettings("模板/日记.md", settings)).toBe(true);
    expect(isExcludedBySettings("归档/旧/a.md", settings)).toBe(true);
    expect(isExcludedBySettings("归档/新/a.md", settings)).toBe(false);
    expect(isExcludedBySettings(".obsidian/plugins/a.md", settings)).toBe(true);
    expect(isExcludedBySettings("普通笔记.md", settings)).toBe(false);
  });

  it("computes next auto due from last run", () => {
    const now = 1_000_000;
    expect(computeNextAutoDue(undefined, null, now)).toBeNull();
    expect(computeNextAutoDue(undefined, 2, now)).toBe(now + 7_200_000);
    expect(computeNextAutoDue(now - 10_000, 2, now)).toBe(now - 10_000 + 7_200_000);
  });
});
