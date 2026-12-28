import { describe, expect, it } from "vitest";
import {
  DEFAULT_INCLUDED_EXTENSIONS,
  countExtensionsFromPaths,
  extensionFromPath,
  isExtensionIncluded,
  normalizeExtension,
  normalizeExtensionList
} from "../src/core/extensions";

describe("extension path helpers", () => {
  it("extracts lowercase trailing extensions and ignores dotfiles or trailing dots", () => {
    expect(extensionFromPath("笔记/计划.MD")).toBe(".md");
    expect(extensionFromPath("画板/项目.canvas")).toBe(".canvas");
    expect(extensionFromPath("archive.tar.GZ")).toBe(".gz");
    expect(extensionFromPath(".gitignore")).toBe("");
    expect(extensionFromPath("笔记/说明.")).toBe("");
    expect(extensionFromPath("README")).toBe("");
    expect(extensionFromPath("dir.with.dots/file")).toBe("");
    expect(extensionFromPath("")).toBe("");
  });

  it("normalizes extension tokens to one leading dot and rejects invalid tokens", () => {
    expect(normalizeExtension(".MD")).toBe(".md");
    expect(normalizeExtension("canvas")).toBe(".canvas");
    expect(normalizeExtension("*.Excalidraw")).toBe(".excalidraw");
    expect(normalizeExtension("*.tar.gz")).toBe(".gz");
    expect(normalizeExtension("  .txt  ")).toBe(".txt");
    expect(normalizeExtension("")).toBe("");
    expect(normalizeExtension(".")).toBe("");
    expect(normalizeExtension("a/b.md")).toBe("");
    expect(normalizeExtension("a\\b.md")).toBe("");
    expect(normalizeExtension("two words")).toBe("");
    expect(normalizeExtension(42)).toBe("");
  });

  it("normalizes extension lists with dedupe, sorting and fallback for unusable input", () => {
    expect(normalizeExtensionList([".MD", "md", "*.canvas", ".png", "", 3])).toEqual([
      ".canvas",
      ".md",
      ".png"
    ]);
    expect(normalizeExtensionList("PNG, *.canvas; md\npng")).toEqual([
      ".canvas",
      ".md",
      ".png"
    ]);
    expect(normalizeExtensionList(undefined, [".md"])).toEqual([".md"]);
    expect(normalizeExtensionList(null, [".md"])).toEqual([".md"]);
    expect(normalizeExtensionList([], [".md"])).toEqual([]);
    expect(normalizeExtensionList("", [".md"])).toEqual([]);
    expect([...DEFAULT_INCLUDED_EXTENSIONS]).toEqual([".md"]);
  });

  it("checks inclusion only for listed extensions, never treating other files as included", () => {
    expect(isExtensionIncluded("笔记/计划.md", [".md"])).toBe(true);
    expect(isExtensionIncluded("笔记/计划.MD", [".md"])).toBe(true);
    expect(isExtensionIncluded("画板/项目.canvas", [".md", ".canvas"])).toBe(true);
    expect(isExtensionIncluded("附件/图片.png", [".md"])).toBe(false);
    expect(isExtensionIncluded("README", ["", ".md"])).toBe(false);
    expect(isExtensionIncluded("README", [".md"])).toBe(false);
  });

  it("counts all files per extension ordered by frequency then name", () => {
    const counts = countExtensionsFromPaths([
      "A.md",
      "B.md",
      "C.md",
      "画板.canvas",
      "附件/图.PNG",
      "附件/图2.png",
      "README",
      ".gitignore",
      ".obsidian/workspace.json"
    ]);
    expect(counts).toEqual([
      { extension: ".md", count: 3 },
      { extension: ".png", count: 2 },
      { extension: ".canvas", count: 1 },
      { extension: ".json", count: 1 }
    ]);
  });
});
