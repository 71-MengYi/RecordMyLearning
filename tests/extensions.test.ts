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
    expect(extensionFromPath("archive.tar.GZ")).toBe(".tar.gz");
    expect(extensionFromPath(".gitignore")).toBe("");
    expect(extensionFromPath("笔记/说明.")).toBe("");
    expect(extensionFromPath("README")).toBe("");
    expect(extensionFromPath("dir.with.dots/file")).toBe("");
    expect(extensionFromPath("")).toBe("");
  });

  it("recognizes known compound extensions while keeping ordinary dotted names on the last segment", () => {
    expect(extensionFromPath("思维树/项目.mtn.md")).toBe(".mtn.md");
    expect(extensionFromPath("画板/图.EXCALIDRAW.MD")).toBe(".excalidraw.md");
    expect(extensionFromPath("归档/备份.tar.gz")).toBe(".tar.gz");
    expect(extensionFromPath("笔记/2026.01.01.md")).toBe(".md");
    expect(extensionFromPath("笔记/report.final.md")).toBe(".md");
    expect(extensionFromPath("笔记/notes. final.md")).toBe(".md");
    expect(extensionFromPath("笔记/自定义.mytype.md")).toBe(".md");
    expect(extensionFromPath("笔记/自定义.mytype.md", [".mytype.md"])).toBe(".mytype.md");
    expect(extensionFromPath("笔记/计划.md", [".mtn.md"])).toBe(".md");
  });

  it("normalizes extension tokens to one leading dot and rejects invalid tokens", () => {
    expect(normalizeExtension(".MD")).toBe(".md");
    expect(normalizeExtension("canvas")).toBe(".canvas");
    expect(normalizeExtension("*.Excalidraw")).toBe(".excalidraw");
    expect(normalizeExtension("*.tar.gz")).toBe(".tar.gz");
    expect(normalizeExtension(".mtn.md")).toBe(".mtn.md");
    expect(normalizeExtension("MTN.MD")).toBe(".mtn.md");
    expect(normalizeExtension("  .txt  ")).toBe(".txt");
    expect(normalizeExtension("")).toBe("");
    expect(normalizeExtension(".")).toBe("");
    expect(normalizeExtension(".md.")).toBe("");
    expect(normalizeExtension("..md")).toBe("");
    expect(normalizeExtension(".foo..md")).toBe("");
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
    expect(normalizeExtensionList([".md", ".mtn.md", "*.excalidraw.md"])).toEqual([
      ".excalidraw.md",
      ".md",
      ".mtn.md"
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
    // Compound Markdown files stay included through ".md" until the compound
    // token itself is explicitly excluded or included on its own.
    expect(isExtensionIncluded("笔记/树.mtn.md", [".md"])).toBe(true);
    expect(isExtensionIncluded("笔记/树.mtn.md", [".md"], [".mtn.md"])).toBe(false);
    expect(isExtensionIncluded("笔记/树.mtn.md", [".mtn.md"], [".md"])).toBe(true);
    expect(
      isExtensionIncluded("笔记/树.mtn.md", [".md"], [".excalidraw.md"])
    ).toBe(true);
    expect(isExtensionIncluded("笔记/树.mtn.md", [".canvas"])).toBe(false);
    expect(isExtensionIncluded("2026.01.01.md", [".md"], [".mtn.md"])).toBe(true);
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

  it("counts compound extensions separately and supports extra known tokens", () => {
    expect(
      countExtensionsFromPaths([
        "树.mtn.md",
        "图.excalidraw.md",
        "2026.01.01.md",
        "普通.md",
        "自定义.mytype.md"
      ])
    ).toEqual([
      { extension: ".md", count: 3 },
      { extension: ".excalidraw.md", count: 1 },
      { extension: ".mtn.md", count: 1 },
    ]);
    expect(
      countExtensionsFromPaths(["自定义.mytype.md", "普通.md"], [".mytype.md"])
    ).toEqual([
      { extension: ".md", count: 1 },
      { extension: ".mytype.md", count: 1 }
    ]);
  });
});
