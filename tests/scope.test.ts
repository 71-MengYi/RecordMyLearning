import { describe, expect, it } from "vitest";
import {
  buildExtensionScopeEntries,
  buildExtensionScopeSelection,
  buildVaultScopeTree,
  countExtensionScope,
  countScopeDescendants,
  createScopeVaultSnapshot,
  isLikelyBinaryExtension,
  isLikelyBinaryText,
  summarizeExcludedFolders
} from "../src/core/scope";

describe("extension scope entries", () => {
  const counts = [
    { extension: ".md", count: 4 },
    { extension: ".png", count: 2 },
    { extension: ".canvas", count: 1 }
  ];

  it("defaults to including .md while existing other and new extensions are excluded", () => {
    const entries = buildExtensionScopeEntries(counts, {
      includedExtensions: [".md"],
      excludedExtensions: []
    });
    expect(entries).toEqual([
      { extension: ".md", count: 4, included: true, isNew: false },
      { extension: ".png", count: 2, included: false, isNew: true },
      { extension: ".canvas", count: 1, included: false, isNew: true }
    ]);
  });

  it("keeps saved extensions whose files disappeared, with their saved state and zero count", () => {
    const entries = buildExtensionScopeEntries([{ extension: ".md", count: 1 }], {
      includedExtensions: [".md", ".excalidraw"],
      excludedExtensions: [".png"]
    });
    expect(entries).toEqual([
      { extension: ".md", count: 1, included: true, isNew: false },
      { extension: ".excalidraw", count: 0, included: true, isNew: false },
      { extension: ".png", count: 0, included: false, isNew: false }
    ]);
    const countsAfter = countExtensionScope(entries);
    expect(countsAfter).toEqual({ included: 2, excluded: 1, missing: 2 });
  });

  it("shows newly discovered vault extensions directly and defaults them excluded", () => {
    const before = buildExtensionScopeEntries([{ extension: ".md", count: 2 }], {
      includedExtensions: [".md"],
      excludedExtensions: [".canvas"]
    });
    const after = buildExtensionScopeEntries(
      [
        { extension: ".md", count: 2 },
        { extension: ".canvas", count: 3 },
        { extension: ".heic", count: 1 }
      ],
      { includedExtensions: [".md"], excludedExtensions: [".canvas"] }
    );
    expect(before.map((entry) => entry.extension)).toEqual([".md", ".canvas"]);
    expect(after.map((entry) => entry.extension)).toEqual([".md", ".canvas", ".heic"]);
    expect(after.find((entry) => entry.extension === ".canvas")).toMatchObject({
      count: 3,
      included: false,
      isNew: false
    });
    expect(after.find((entry) => entry.extension === ".heic")).toMatchObject({
      count: 1,
      included: false,
      isNew: true
    });
  });

  it("lets inclusion win when saved lists overlap and normalizes duplicate counts", () => {
    const entries = buildExtensionScopeEntries(
      [
        { extension: ".MD", count: 2 },
        { extension: "md", count: 1 },
        { extension: ".canvas", count: 1 }
      ],
      { includedExtensions: [".MD"], excludedExtensions: [".md", ".canvas"] }
    );
    expect(entries[0]).toMatchObject({ extension: ".md", count: 3, included: true });
    expect(entries[1]).toMatchObject({ extension: ".canvas", count: 1, included: false });
  });

  it("builds complete disjoint include/exclude lists for saving the draft", () => {
    const entries = buildExtensionScopeEntries(counts, {
      includedExtensions: [".md"],
      excludedExtensions: []
    });
    const includedState = new Map<string, boolean>([
      [".md", true],
      [".png", false],
      [".canvas", true]
    ]);
    expect(buildExtensionScopeSelection(entries, includedState)).toEqual({
      includedExtensions: [".canvas", ".md"],
      excludedExtensions: [".png"]
    });
    expect(countExtensionScope(entries, includedState)).toEqual({
      included: 2,
      excluded: 1,
      missing: 0
    });
  });

  it("retains saved extensions that are not in the vault or count list", () => {
    const entries = buildExtensionScopeEntries([], {
      includedExtensions: [".md", ".excalidraw"],
      excludedExtensions: [".zip"]
    });
    expect(entries).toEqual([
      { extension: ".excalidraw", count: 0, included: true, isNew: false },
      { extension: ".md", count: 0, included: true, isNew: false },
      { extension: ".zip", count: 0, included: false, isNew: false }
    ]);
  });

  it("lists compound extensions separately and inherits the parent .md decision until explicitly saved", () => {
    const countsWithCompound = [
      { extension: ".md", count: 2 },
      { extension: ".mtn.md", count: 1 },
      { extension: ".excalidraw.md", count: 1 },
      { extension: ".canvas", count: 1 }
    ];
    const inherited = buildExtensionScopeEntries(countsWithCompound, {
      includedExtensions: [".md"],
      excludedExtensions: []
    });
    expect(inherited.find((entry) => entry.extension === ".mtn.md")).toEqual({
      extension: ".mtn.md",
      count: 1,
      included: true,
      isNew: false
    });
    expect(inherited.find((entry) => entry.extension === ".excalidraw.md")).toEqual({
      extension: ".excalidraw.md",
      count: 1,
      included: true,
      isNew: false
    });
    expect(inherited.find((entry) => entry.extension === ".canvas")).toMatchObject({
      included: false,
      isNew: true
    });

    const excluded = buildExtensionScopeEntries(countsWithCompound, {
      includedExtensions: [".md"],
      excludedExtensions: [".mtn.md"]
    });
    expect(excluded.find((entry) => entry.extension === ".mtn.md")).toMatchObject({
      included: false,
      isNew: false
    });
    expect(excluded.find((entry) => entry.extension === ".excalidraw.md")).toMatchObject({
      included: true,
      isNew: false
    });

    const ownDecision = buildExtensionScopeEntries(countsWithCompound, {
      includedExtensions: [".mtn.md"],
      excludedExtensions: [".md"]
    });
    expect(ownDecision.find((entry) => entry.extension === ".mtn.md")).toMatchObject({
      included: true,
      isNew: false
    });
    expect(ownDecision.find((entry) => entry.extension === ".md")).toMatchObject({
      included: false,
      isNew: false
    });
  });
});

describe("folder tree and exclusion inheritance", () => {
  const entries = [
    { path: "根文件.md", kind: "file" as const },
    { path: "笔记", kind: "folder" as const },
    { path: "笔记/工作", kind: "folder" as const },
    { path: "笔记/工作/周报.md", kind: "file" as const },
    { path: "笔记/灵感.md", kind: "file" as const },
    { path: "项目资料", kind: "folder" as const },
    { path: "项目资料/设计稿", kind: "folder" as const },
    { path: "项目资料/设计稿/图.png", kind: "file" as const },
    { path: "项目资料/需求.md", kind: "file" as const },
    { path: "空文件夹", kind: "folder" as const },
    { path: ".obsidian", kind: "folder" as const },
    { path: ".obsidian/workspace.json", kind: "file" as const },
    { path: ".trash/旧.md", kind: "file" as const }
  ];

  it("builds a folders-first tree, preserves empty folders and omits Obsidian system dirs", () => {
    const tree = buildVaultScopeTree(entries, [], ".obsidian");
    expect(tree.map((node) => `${node.kind}:${node.name}`)).toEqual([
      "folder:笔记",
      "folder:空文件夹",
      "folder:项目资料",
      "file:根文件.md"
    ]);
    const notes = tree.find((node) => node.name === "笔记");
    expect(notes?.kind).toBe("folder");
    if (notes?.kind === "folder") {
      expect(notes.children.map((node) => node.name)).toEqual(["工作", "灵感.md"]);
      const work = notes.children.find((node) => node.name === "工作");
      if (work?.kind === "folder") expect(work.children[0]?.name).toBe("周报.md");
    }
    expect(JSON.stringify(tree)).not.toContain(".obsidian");
    expect(JSON.stringify(tree)).not.toContain(".trash");
  });

  it("creates implicit parent folders and deduplicates entries", () => {
    const tree = buildVaultScopeTree([
      { path: "深/层/文件.txt", kind: "file" },
      { path: "深/层/文件.txt", kind: "file" },
      { path: "深", kind: "folder" },
      { path: "深/", kind: "folder" }
    ]);
    expect(tree).toHaveLength(1);
    expect(tree[0]).toMatchObject({ kind: "folder", name: "深" });
    const deep = tree[0];
    if (deep?.kind !== "folder") throw new Error("expected folder");
    const layer = deep.children[0];
    if (layer?.kind !== "folder") throw new Error("expected nested folder");
    expect(layer.children.map((node) => node.name)).toEqual(["文件.txt"]);
  });

  it("creates an extension + tree snapshot from vault entries", () => {
    const snapshot = createScopeVaultSnapshot(entries, [], ".obsidian");
    expect(snapshot.extensions).toEqual([
      { extension: ".md", count: 4 },
      { extension: ".png", count: 1 }
    ]);
    expect(snapshot.tree.length).toBeGreaterThan(0);
  });

  it("keeps compound extensions distinct in a vault snapshot", () => {
    const snapshot = createScopeVaultSnapshot([
      { path: "思维树/项目.mtn.md", kind: "file" },
      { path: "画板/图.excalidraw.md", kind: "file" },
      { path: "笔记/2026.01.01.md", kind: "file" },
      { path: "笔记/计划.md", kind: "file" }
    ]);
    expect(snapshot.extensions).toEqual([
      { extension: ".md", count: 2 },
      { extension: ".excalidraw.md", count: 1 },
      { extension: ".mtn.md", count: 1 }
    ]);
    const treeJson = JSON.stringify(snapshot.tree);
    expect(treeJson).toContain('"extension":".mtn.md"');
    expect(treeJson).toContain('"extension":".excalidraw.md"');
  });

  it("collapses excluded descendants to their topmost parent and counts inherited items", () => {
    const tree = buildVaultScopeTree(entries);
    const stats = summarizeExcludedFolders(
      ["项目资料/设计稿", "项目资料", "笔记/工作"],
      tree
    );
    expect(stats.roots.map((root) => root.path)).toEqual(["笔记/工作", "项目资料"]);
    expect(stats.roots.map((root) => root.descendantCount)).toEqual([1, 3]);
    expect(stats.inheritedCount).toBe(4);
    expect(summarizeExcludedFolders([], tree)).toEqual({ roots: [], inheritedCount: 0 });
  });

  it("keeps saved excluded folders that no longer exist in the vault", () => {
    const tree = buildVaultScopeTree(entries);
    const stats = summarizeExcludedFolders(["已删除的文件夹", "笔记/工作/周报.md"], tree);
    expect(stats.roots.map((root) => root.path)).toEqual([
      "笔记/工作/周报.md",
      "已删除的文件夹"
    ]);
    expect(stats.inheritedCount).toBe(0);
  });

  it("counts all descendants of a folder including nested folders", () => {
    const tree = buildVaultScopeTree(entries);
    const projects = tree.find((node) => node.name === "项目资料");
    expect(projects?.kind).toBe("folder");
    if (projects?.kind === "folder") expect(countScopeDescendants(projects)).toBe(3);
  });
});

describe("text/binary protection helpers", () => {
  it("recognizes common binary extensions and leaves text formats alone", () => {
    expect(isLikelyBinaryExtension(".png")).toBe(true);
    expect(isLikelyBinaryExtension("附件/图.PNG")).toBe(true);
    expect(isLikelyBinaryExtension(".pdf")).toBe(true);
    expect(isLikelyBinaryExtension(".md")).toBe(false);
    expect(isLikelyBinaryExtension("画板.canvas")).toBe(false);
    expect(isLikelyBinaryExtension(".excalidraw")).toBe(false);
    expect(isLikelyBinaryExtension(".txt")).toBe(false);
    expect(isLikelyBinaryExtension("归档/备份.tar.gz")).toBe(true);
    expect(isLikelyBinaryExtension(".tar.xz")).toBe(true);
    expect(isLikelyBinaryExtension("思维树/项目.mtn.md")).toBe(false);
  });

  it("flags NUL, replacement and control characters in decoded text", () => {
    expect(isLikelyBinaryText("")).toBe(false);
    expect(isLikelyBinaryText("普通文本\n第二行\t制表符\r\n")).toBe(false);
    expect(isLikelyBinaryText("图片\u0000数据")).toBe(true);
    expect(isLikelyBinaryText("A\uFFFD\uFFFD\uFFFD\uFFFD")).toBe(true);
    expect(isLikelyBinaryText("A\u0001\u0002\u0003\u0004")).toBe(true);
    expect(isLikelyBinaryText("文本里偶尔有一个\uFFFD字符不计入整体判断" + "a".repeat(100))).toBe(false);
  });
});
