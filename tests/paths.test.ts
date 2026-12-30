import { describe, expect, it } from "vitest";
import {
  MONTHLY_PERIOD_TEMPLATE,
  computeNextAutoDue,
  displayNameFromPath,
  isAutoExcludedPath,
  isExcludedBySettings,
  isPathExcludedBySettings,
  linkTargetFromPath,
  resolveConflictCopyPath,
  resolvePeriodicPath,
  validateDestinationRoot
} from "../src/core/paths";
import { DEFAULT_SETTINGS, normalizeSettings, parseAutoCommitHours, parseExcludedFoldersText } from "../src/settings-model";

function at(year: number, month: number, day: number, hour = 9, minute = 41): number {
  return new Date(year, month - 1, day, hour, minute, 0).getTime();
}

describe("fixed monthly periodic paths", () => {
  it("always resolves to root/YYYY-MM.ncl.json.gz directly under the destination root", () => {
    expect(MONTHLY_PERIOD_TEMPLATE).toBe("YYYY-MM");
    expect(resolvePeriodicPath({ destinationRoot: "变更记录" }, at(2026, 12, 25))).toEqual({
      ok: true,
      path: "变更记录/2026-12.ncl.json.gz",
      relativeLabel: "2026-12",
      basename: "2026-12"
    });
    expect(resolvePeriodicPath({ destinationRoot: "日志" }, at(2026, 12, 31, 23, 59))).toMatchObject({
      ok: true,
      path: "日志/2026-12.ncl.json.gz",
      relativeLabel: "2026-12",
      basename: "2026-12"
    });
  });

  it("rolls over to a new monthly file at local month boundaries", () => {
    expect(resolvePeriodicPath({ destinationRoot: "记录" }, at(2027, 1, 1, 0, 0))).toEqual({
      ok: true,
      path: "记录/2027-01.ncl.json.gz",
      relativeLabel: "2027-01",
      basename: "2027-01"
    });
    expect(resolvePeriodicPath({ destinationRoot: "记录" }, at(2024, 2, 29, 12, 0))).toMatchObject({
      ok: true,
      path: "记录/2024-02.ncl.json.gz"
    });
    expect(resolvePeriodicPath({ destinationRoot: "记录" }, at(2026, 6, 15, 12, 0))).toMatchObject({
      ok: true,
      path: "记录/2026-06.ncl.json.gz"
    });
  });

  it("normalizes slashes around the destination root", () => {
    const result = resolvePeriodicPath({ destinationRoot: "/记录/" }, at(2026, 12, 25));
    expect(result).toMatchObject({ ok: true, path: "记录/2026-12.ncl.json.gz" });
    expect(resolvePeriodicPath({ destinationRoot: " 记录//子目录 " }, at(2026, 12, 25))).toEqual({
      ok: true,
      path: "记录/子目录/2026-12.ncl.json.gz",
      relativeLabel: "2026-12",
      basename: "2026-12"
    });
  });

  it("rejects unsafe or invalid destination roots", () => {
    expect(validateDestinationRoot("")).toContain("不能为空");
    expect(validateDestinationRoot("../外面")).toContain("..");
    expect(validateDestinationRoot(".obsidian/记录", ".obsidian")).toContain("系统目录");
    expect(validateDestinationRoot("记录:a")).toContain("不支持");
    expect(resolvePeriodicPath({ destinationRoot: "" }, at(2026, 1, 1))).toMatchObject({
      ok: false
    });
    expect(resolvePeriodicPath({ destinationRoot: "../x" }, at(2026, 1, 1)).ok).toBe(false);
    expect(resolvePeriodicPath({ destinationRoot: "记录:a" }, at(2026, 1, 1)).ok).toBe(false);
  });

  it("derives conflict copy names and display names from monthly paths", () => {
    expect(
      resolveConflictCopyPath("变更记录/2026-12.md", at(2026, 12, 25, 10, 2))
    ).toBe("变更记录/2026-12.冲突副本-20261225-100200.md");
    expect(
      resolveConflictCopyPath("变更记录/2026-12.ncl.json.gz", at(2026, 12, 25, 10, 2))
    ).toBe("变更记录/2026-12.冲突副本-20261225-100200.ncl.json.gz");
    expect(displayNameFromPath("变更记录/2026-12.md")).toBe("2026-12");
    expect(displayNameFromPath("画板/项目.canvas")).toBe("项目");
    expect(displayNameFromPath("附件/图.PNG")).toBe("图");
    expect(displayNameFromPath("README")).toBe("README");
    expect(displayNameFromPath("目录/.gitignore")).toBe(".gitignore");
    expect(linkTargetFromPath("笔记/计划.md")).toBe("笔记/计划");
    expect(linkTargetFromPath("画板/项目.canvas")).toBe("画板/项目.canvas");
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
    expect(isExcludedBySettings("变更记录/2026-12.md", settings)).toBe(true);
    expect(isExcludedBySettings("模板/日记.md", settings)).toBe(true);
    expect(isExcludedBySettings("归档/旧/a.md", settings)).toBe(true);
    expect(isExcludedBySettings("归档/新/a.md", settings)).toBe(false);
    expect(isExcludedBySettings(".obsidian/plugins/a.md", settings, ".obsidian")).toBe(true);
    expect(isExcludedBySettings("普通笔记.md", settings)).toBe(false);
    expect(isAutoExcludedPath("变更记录", settings)).toBe(true);
    expect(isAutoExcludedPath("变更记录/2026-12.md", settings)).toBe(true);
    expect(isAutoExcludedPath(".obsidian/x", settings, ".obsidian")).toBe(true);
    expect(isPathExcludedBySettings("附件/图.png", settings)).toBe(false);
  });

  it("includes only listed extensions by default while folders still apply to included ones", () => {
    const settings = {
      ...DEFAULT_SETTINGS,
      excludedFolders: ["模板"],
      includedExtensions: [".md", ".canvas"],
      excludedExtensions: [".png"]
    };
    expect(isExcludedBySettings("笔记/计划.md", settings)).toBe(false);
    expect(isExcludedBySettings("画板/项目.canvas", settings)).toBe(false);
    expect(isExcludedBySettings("附件/图.png", settings)).toBe(true);
    expect(isExcludedBySettings("附件/说明.txt", settings)).toBe(true);
    expect(isExcludedBySettings("模板/画板.canvas", settings)).toBe(true);
    expect(isExcludedBySettings("README", settings)).toBe(true);
    expect(isPathExcludedBySettings("附件/图.png", settings)).toBe(false);
    expect(
      isExcludedBySettings("画板/项目.canvas", { ...settings, includedExtensions: [".md"] })
    ).toBe(true);
  });

  it("handles compound extensions with explicit exclusion and .md inheritance", () => {
    const settings = {
      ...DEFAULT_SETTINGS,
      includedExtensions: [".md"],
      excludedExtensions: [".mtn.md"]
    };
    expect(isExcludedBySettings("思维树/项目.mtn.md", settings)).toBe(true);
    expect(isExcludedBySettings("笔记/普通.md", settings)).toBe(false);
    expect(
      isExcludedBySettings("思维树/项目.mtn.md", {
        ...settings,
        excludedExtensions: []
      })
    ).toBe(false);
    expect(
      isExcludedBySettings("思维树/项目.mtn.md", {
        ...settings,
        includedExtensions: [".mtn.md"],
        excludedExtensions: [".md"]
      })
    ).toBe(false);
  });

  it("computes next auto due from last run", () => {
    const now = 1_000_000;
    expect(computeNextAutoDue(undefined, null, now)).toBeNull();
    expect(computeNextAutoDue(undefined, 2, now)).toBe(now + 7_200_000);
    expect(computeNextAutoDue(now - 10_000, 2, now)).toBe(now - 10_000 + 7_200_000);
  });
});
