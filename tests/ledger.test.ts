import { describe, expect, it } from "vitest";
import { hashText } from "../src/core/hash";
import { LocalStore } from "../src/core/local-store";
import { buildCommitPlan } from "../src/core/pending";
import { LOCAL_BASE, createHarness, type Harness } from "./helpers";

const NOTE = "笔记/计划.md";
const DAY_TARGET = "变更记录/2026/2026-12/2026-12-25.md";

function pendingDiskFiles(h: Harness): string[] {
  return [...h.fs.files.keys()].filter((path) => path.startsWith(`${LOCAL_BASE}/pending/`) && path.endsWith(".json"));
}

function countOccurrences(text: string, needle: string): number {
  return text.split(needle).length - 1;
}

describe("local staging and manual commit", () => {
  it("keeps changes in hidden local pending files until a manual commit writes the periodic note and clears them", async () => {
    const h = createHarness();
    await h.init();
    await h.open(NOTE, "旧内容");
    await h.localEdit(NOTE, "旧内容，新增说明。");

    const localFiles = pendingDiskFiles(h);
    expect(localFiles).toHaveLength(1);
    expect(localFiles[0]).toContain(`${LOCAL_BASE}/pending/`);
    expect(h.fs.exists(DAY_TARGET)).toBe(false);
    expect(h.service.getStatusSnapshot()).toMatchObject({ pendingNotes: 1, pendingCharacters: 6 });
    expect(h.fs.exists(NOTE)).toBe(true);
    expect(h.fs.read(NOTE)).toBe("旧内容，新增说明。");

    const result = await h.service.commitAll({ trigger: "manual" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.targetPath).toBe(DAY_TARGET);
    expect(result.writePath).toBe(DAY_TARGET);
    expect(result.createdTarget).toBe(true);
    expect(result.notesCommitted).toEqual([NOTE]);
    expect(result.stats).toEqual({ added: 6, removed: 0, modified: 0, total: 6 });

    const target = h.fs.read(DAY_TARGET);
    expect(target.startsWith("- 09:41 [[笔记/计划|计划]] · 改 6 字（+6 / -0 / ~0） · 🟨0.0% 🟩100.0% 🟥0.0% ")).toBe(true);
    expect(target).toContain('class="ncl-ratio-bar"');
    expect(target).not.toContain("AI 总结");
    expect(target.endsWith("\n")).toBe(true);
    expect(target.trimEnd().split("\n")).toHaveLength(1);
    expect(countOccurrences(target, "%% ncl:")).toBe(1);
    expect(target).not.toContain("## ");
    expect(target).not.toContain("**");
    expect(pendingDiskFiles(h)).toHaveLength(0);
    expect(h.service.getStatusSnapshot()).toMatchObject({ pendingNotes: 0, pendingCharacters: 0 });

    const again = await h.service.commitAll({ trigger: "manual" });
    expect(again).toMatchObject({ ok: false, reason: "nothing" });
    expect(h.fs.read(DAY_TARGET)).toBe(target);
  });

  it("aggregates multiple captured edits into one net git-style diff per note", async () => {
    const h = createHarness();
    await h.init();
    await h.open(NOTE, "hello world");
    await h.localEdit(NOTE, "hello brave world");
    await h.localEdit(NOTE, "hello brave new world");
    expect(h.service.getStatusSnapshot().pendingCharacters).toBe(10);

    const result = await h.service.commitAll({ trigger: "manual" });
    expect(result.ok).toBe(true);
    const target = h.fs.read(DAY_TARGET);
    expect(target).toContain("改 10 字（+10 / -0 / ~0）");
    expect(countOccurrences(target, "%% ncl:")).toBe(1);
    expect(target.trimEnd().split("\n")).toHaveLength(1);
  });

  it("clears zero-net churn without writing a record, while still committing other notes", async () => {
    const h = createHarness();
    await h.init();
    await h.open("笔记/A.md", "abc");
    await h.open("笔记/B.md", "hello");
    await h.localEdit("笔记/A.md", "abcd");
    await h.localEdit("笔记/A.md", "abc");
    await h.localEdit("笔记/B.md", "hello world");

    const result = await h.service.commitAll({ trigger: "manual" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.notesCommitted).toEqual(["笔记/B.md"]);
    const target = h.fs.read(DAY_TARGET);
    expect(target).toContain("[[笔记/B|B]]");
    expect(target).not.toContain("[[笔记/A|A]]");
    expect(pendingDiskFiles(h)).toHaveLength(0);
  });

  it("returns nothing for a pure revert and never creates the target note", async () => {
    const h = createHarness();
    await h.init();
    await h.open(NOTE, "abc");
    await h.localEdit(NOTE, "abcd");
    await h.localEdit(NOTE, "abc");
    const result = await h.service.commitAll({ trigger: "manual" });
    expect(result).toMatchObject({ ok: false, reason: "nothing", clearedNotes: [NOTE] });
    expect(h.fs.exists(DAY_TARGET)).toBe(false);
    expect(pendingDiskFiles(h)).toHaveLength(0);
    expect(h.service.getStatusSnapshot().pendingNotes).toBe(0);
  });

  it("supports committing only the current note, leaving other pending notes untouched", async () => {
    const h = createHarness();
    await h.init();
    await h.open("笔记/A.md", "A");
    await h.open("笔记/B.md", "B");
    await h.localEdit("笔记/A.md", "A+");
    await h.localEdit("笔记/B.md", "B+");

    const first = await h.service.commitAll({ trigger: "manual", paths: ["笔记/A.md"] });
    expect(first.ok).toBe(true);
    expect(h.fs.read(DAY_TARGET)).toContain("[[笔记/A|A]]");
    expect(h.fs.read(DAY_TARGET)).not.toContain("[[笔记/B|B]]");
    expect(h.service.getStatusSnapshot()).toMatchObject({ pendingNotes: 1, pendingCharacters: 1 });

    const second = await h.service.commitAll({ trigger: "manual" });
    expect(second.ok).toBe(true);
    const target = h.fs.read(DAY_TARGET);
    expect(target).toContain("[[笔记/A|A]]");
    expect(target).toContain("[[笔记/B|B]]");
    expect(countOccurrences(target, "%% ncl:")).toBe(2);
    expect(target.trimEnd().split("\n")).toHaveLength(2);
    expect(pendingDiskFiles(h)).toHaveLength(0);
  });

  it("captures unsaved active editor content through editorOverride", async () => {
    const h = createHarness();
    await h.init();
    await h.open(NOTE, "v1");
    // The file on disk is still v1; the editor buffer has newer unsaved text.
    const override = "v1 with unsaved paragraph";
    const result = await h.service.commitAll({
      trigger: "manual",
      paths: [NOTE],
      editorOverride: { path: NOTE, content: override }
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.stats.added).toBe(" with unsaved paragraph".length);
    expect(h.fs.read(DAY_TARGET)).toContain(
      `改 ${" with unsaved paragraph".length} 字（+${" with unsaved paragraph".length} / -0 / ~0）`
    );
    expect(pendingDiskFiles(h)).toHaveLength(0);
    // After saving the editor buffer the already-committed text is not recorded twice.
    h.fs.writeRaw(NOTE, override);
    await h.localEdit(NOTE, override);
    expect(h.service.getStatusSnapshot().pendingNotes).toBe(0);
    await h.localEdit(NOTE, `${override}!`);
    expect(h.service.getStatusSnapshot().pendingNotes).toBe(1);
    const next = await h.service.commitAll({ trigger: "manual" });
    expect(next.ok).toBe(true);
    if (next.ok) expect(next.stats.added).toBe(1);
  });

  it("does not reset a clean baseline when a note is re-opened before its capture debounce fires", async () => {
    const h = createHarness();
    await h.init();
    await h.open(NOTE, "v1");
    // The user has saved an edit, but no capture happened yet. Re-opening the
    // same note (file-open event) must not move the baseline to the new text.
    h.fs.writeRaw(NOTE, "v1 a");
    h.service.markLocalEdit(NOTE, h.now());
    await h.service.noteOpened(NOTE, "v1 a");
    await h.service.capturePath(NOTE, { external: false, at: h.now() });
    expect(h.service.getStatusSnapshot()).toMatchObject({ pendingNotes: 1, pendingCharacters: 2 });
    const result = await h.service.commitAll({ trigger: "manual" });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.stats.added).toBe(2);
  });

  it("records an un-captured change on a cleanly tracked note even after editor-activity recency expires", async () => {
    const h = createHarness();
    await h.init();
    await h.open(NOTE, "v1");
    h.advance(30_000);
    h.fs.writeRaw(NOTE, "v1 delayed save");
    const result = await h.service.commitAll({ trigger: "manual" });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.stats.added).toBe(" delayed save".length);
  });
});

describe("periodic target routing and appending", () => {
  it("routes commits to different periodic notes based on commit time and appends to existing content", async () => {
    const h = createHarness();
    await h.init();
    const target = "日记/2026/2026-12/2026-12-25.md";
    h.settings.destinationRoot = "日记";
    h.fs.writeRaw(target, "# 我的日记\n\n早上的手工记录。\n");
    await h.open(NOTE, "版本一");
    await h.localEdit(NOTE, "版本一，补充一");
    const first = await h.service.commitAll({ trigger: "manual" });
    expect(first.ok).toBe(true);
    const firstTarget = h.fs.read(target);
    expect(firstTarget.startsWith("# 我的日记\n\n早上的手工记录。\n- 09:41 [[笔记/计划|计划]]")).toBe(true);
    expect(firstTarget).toContain("%% ncl:");
    // Existing target is updated incrementally via Vault.append only.
    expect(h.fs.appendCalls.filter((call) => call.path === target)).toHaveLength(1);
    expect(h.fs.appendCalls.find((call) => call.path === target)?.data.startsWith("- 09:41")).toBe(true);

    h.setNow(new Date(2026, 11, 26, 8, 5, 0).getTime());
    await h.localEdit(NOTE, "版本二");
    const second = await h.service.commitAll({ trigger: "manual" });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.targetPath).toBe("日记/2026/2026-12/2026-12-26.md");
    expect(h.fs.read("日记/2026/2026-12/2026-12-26.md").startsWith("- 08:05 [[笔记/计划|计划]]")).toBe(true);

    h.setNow(new Date(2026, 11, 26, 9, 5, 0).getTime());
    await h.localEdit(NOTE, "版本二，再改");
    const third = await h.service.commitAll({ trigger: "manual" });
    expect(third.ok).toBe(true);
    const dayTwo = h.fs.read("日记/2026/2026-12/2026-12-26.md");
    expect(dayTwo).toContain("- 08:05 [[笔记/计划|计划]]");
    expect(dayTwo).toContain("- 09:05 [[笔记/计划|计划]]");
    expect(dayTwo.trimEnd().split("\n")).toHaveLength(2);
    expect(countOccurrences(dayTwo, "%% ncl:")).toBe(2);
    // First commit creates the day note; the second commit only appends one line.
    expect(h.fs.appendCalls.filter((call) => call.path === "日记/2026/2026-12/2026-12-26.md")).toHaveLength(1);
    expect(h.fs.exists("日记/2026/2026-12/2026-12-25.md")).toBe(true);
  });

  it("returns invalid-config and preserves pending data when the template is invalid", async () => {
    const h = createHarness();
    await h.init();
    await h.open(NOTE, "v1");
    await h.localEdit(NOTE, "v1+");
    h.settings.pathTemplate = "YYYY-MM-DD HH:mm";
    const result = await h.service.commitAll({ trigger: "manual" });
    expect(result).toMatchObject({ ok: false, reason: "invalid-config" });
    expect(h.service.getStatusSnapshot().pendingNotes).toBe(1);
    expect(pendingDiskFiles(h)).toHaveLength(1);
  });

  it("excludes destination notes, explicit folders, and non-markdown files from tracking", async () => {
    const h = createHarness();
    await h.init();
    h.settings.excludedFolders = ["模板"];
    await h.open("变更记录/2026/2026-12/2026-12-25.md", "# 日志");
    await h.localEdit("变更记录/2026/2026-12/2026-12-25.md", "# 日志\n\n手写");
    await h.open("模板/草稿.md", "模板");
    await h.localEdit("模板/草稿.md", "模板改动");
    await h.open("附件/图片.png", "binary");
    await h.localEdit("附件/图片.png", "changed");
    expect(h.service.getStatusSnapshot().pendingNotes).toBe(0);
    const result = await h.service.commitAll({ trigger: "manual" });
    expect(result).toMatchObject({ ok: false, reason: "nothing" });
    expect(h.fs.read("变更记录/2026/2026-12/2026-12-25.md")).toBe("# 日志\n\n手写");
    expect(h.fs.read("模板/草稿.md")).toBe("模板改动");
    expect(h.fs.exists(DAY_TARGET)).toBe(true);
  });
});

describe("file lifecycle", () => {
  it("moves pending diffs when a note is renamed and commits under the new path", async () => {
    const h = createHarness();
    await h.init();
    await h.open("笔记/旧名.md", "v1");
    await h.localEdit("笔记/旧名.md", "v1 plus");
    const oldPending = pendingDiskFiles(h)[0]!;
    h.fs.writeRaw("笔记/新名.md", h.fs.read("笔记/旧名.md"));
    h.fs.deleteRaw("笔记/旧名.md");
    await h.service.noteRenamed("笔记/旧名.md", "笔记/新名.md");
    const newPending = pendingDiskFiles(h);
    expect(newPending).toHaveLength(1);
    expect(newPending[0]).not.toBe(oldPending);
    expect(h.fs.exists(oldPending)).toBe(false);
    const result = await h.service.commitAll({ trigger: "manual" });
    expect(result.ok).toBe(true);
    expect(h.fs.read(DAY_TARGET)).toContain("[[笔记/新名|新名]]");
    expect(h.fs.read(DAY_TARGET)).not.toContain("旧名");
  });

  it("records deletion as a change", async () => {
    const h = createHarness();
    await h.init();
    await h.open("笔记/稍后删除.md", "四字内容");
    h.fs.deleteRaw("笔记/稍后删除.md");
    await h.service.noteDeleted("笔记/稍后删除.md");
    expect(h.service.getStatusSnapshot().pendingNotes).toBe(1);
    const result = await h.service.commitAll({ trigger: "manual" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.stats).toEqual({ added: 0, removed: 4, modified: 0, total: 4 });
    const target = h.fs.read(DAY_TARGET);
    expect(target).toContain("~~[[笔记/稍后删除|稍后删除]]~~（已删除）");
    expect(pendingDiskFiles(h)).toHaveLength(0);
  });

  it("remaps pending notes and tracked targets when a folder is renamed", async () => {
    const h = createHarness();
    await h.init();
    await h.open("旧文件夹/日记.md", "v1");
    await h.localEdit("旧文件夹/日记.md", "v1 a");
    h.fs.writeRaw("新文件夹/日记.md", h.fs.read("旧文件夹/日记.md"));
    h.fs.deleteRaw("旧文件夹/日记.md");
    await h.service.folderRenamed("旧文件夹", "新文件夹");
    expect(pendingDiskFiles(h)).toHaveLength(1);
    const result = await h.service.commitAll({ trigger: "manual" });
    expect(result.ok).toBe(true);
    expect(h.fs.read(DAY_TARGET)).toContain("[[新文件夹/日记|日记]]");
    expect(h.fs.read(DAY_TARGET)).not.toContain("旧文件夹");
    // Also remap the target's expected-hash record so the next commit is clean.
    const targetOld = "日志/2026/2026-12/2026-12-25.md";
    h.settings.destinationRoot = "日志";
    await h.localEdit("新文件夹/日记.md", "v1 a b");
    const first = await h.service.commitAll({ trigger: "manual" });
    expect(first.ok).toBe(true);
    expect(h.fs.exists(targetOld)).toBe(true);
    h.fs.writeRaw("新日志/2026/2026-12/2026-12-25.md", h.fs.read(targetOld));
    h.fs.deleteRaw(targetOld);
    await h.service.folderRenamed("日志", "新日志");
    h.settings.destinationRoot = "新日志";
    await h.localEdit("新文件夹/日记.md", "v1 a b c");
    const second = await h.service.commitAll({ trigger: "manual" });
    expect(second.ok).toBe(true);
    const remappedTarget = h.fs.read("新日志/2026/2026-12/2026-12-25.md");
    expect(countOccurrences(remappedTarget, "%% ncl:")).toBe(2);
    expect(remappedTarget.trimEnd().split("\n")).toHaveLength(2);
    if (second.ok) expect(second.stats.added).toBe(2);
  });
});

describe("sync conflict protection", () => {
  it("blocks on target drift, keeps pending diffs, then merges both sides without losing existing target content", async () => {
    const h = createHarness();
    await h.init();
    await h.open(NOTE, "v1");
    await h.localEdit(NOTE, "v1 first");
    const first = await h.service.commitAll({ trigger: "manual" });
    expect(first.ok).toBe(true);
    const firstTarget = h.fs.read(DAY_TARGET);

    await h.localEdit(NOTE, "v1 first\nlocal second");
    h.advance(60_000);
    const deviceBContent = `${firstTarget}\n设备 B 同时补充的记录，必须保留。\n`;
    h.fs.writeRaw(DAY_TARGET, deviceBContent);
    const conflict = await h.service.commitAll({ trigger: "manual" });
    expect(conflict).toMatchObject({
      ok: false,
      reason: "conflict",
      conflict: { kind: "target-drift", targetPath: DAY_TARGET }
    });
    expect(h.fs.read(DAY_TARGET)).toBe(deviceBContent);
    expect(h.service.getStatusSnapshot().pendingNotes).toBe(1);
    expect(h.service.getConflict()?.kind).toBe("target-drift");
    expect(pendingDiskFiles(h)).toHaveLength(1);

    const merged = await h.service.resolveConflict("merge");
    expect(merged.ok).toBe(true);
    if (!merged.ok) return;
    expect(merged.resolution).toBe("merge");
    const target = h.fs.read(DAY_TARGET);
    expect(target).toContain("设备 B 同时补充的记录，必须保留。");
    expect(target).toContain("[[笔记/计划|计划]] · 改 13 字（+13 / -0 / ~0）");
    expect(countOccurrences(target, "%% ncl:")).toBe(2);
    expect(h.service.getStatusSnapshot()).toMatchObject({ pendingNotes: 0, conflict: null });
    expect(pendingDiskFiles(h)).toHaveLength(0);

    // The merged target becomes the new clean baseline; a later commit works normally.
    await h.localEdit(NOTE, "v1 first\nlocal second\nthird");
    const afterMerge = await h.service.commitAll({ trigger: "manual" });
    expect(afterMerge.ok).toBe(true);
    expect(h.fs.read(DAY_TARGET)).toContain("改 6 字（+6 / -0 / ~0）");
    expect(countOccurrences(h.fs.read(DAY_TARGET), "%% ncl:")).toBe(3);
  });

  it("can save a conflict copy instead, leaving the original target untouched", async () => {
    const h = createHarness();
    await h.init();
    await h.open(NOTE, "v1");
    await h.localEdit(NOTE, "v1 a");
    await h.service.commitAll({ trigger: "manual" });
    await h.localEdit(NOTE, "v1 a b");
    h.advance(1000);
    const external = `${h.fs.read(DAY_TARGET)}\n外部追加。\n`;
    h.fs.writeRaw(DAY_TARGET, external);
    const conflict = await h.service.commitAll({ trigger: "manual" });
    expect(conflict).toMatchObject({ ok: false, reason: "conflict" });

    const copyResult = await h.service.resolveConflict("copy");
    expect(copyResult.ok).toBe(true);
    if (!copyResult.ok) return;
    expect(copyResult.resolution).toBe("copy");
    expect(copyResult.writePath).toBe("变更记录/2026/2026-12/2026-12-25.冲突副本-20261225-094100.md");
    expect(h.fs.read(DAY_TARGET)).toBe(external);
    const copy = h.fs.read(copyResult.writePath);
    expect(copy).toContain("# Record My Learning · 冲突副本");
    expect(copy).toContain("> 原目标：[[变更记录/2026/2026-12/2026-12-25|2026-12-25]] · 另存于 ");
    expect(copy).toContain("[[笔记/计划|计划]]");
    expect(copy).toContain("改 2 字（+2 / -0 / ~0）");
    expect(copy.split("\n").filter((line) => line.startsWith("- "))).toHaveLength(1);
    expect(h.service.getStatusSnapshot()).toMatchObject({ pendingNotes: 0, conflict: null });

    // Future commits continue on the original target and keep the external edit.
    await h.localEdit(NOTE, "v1 a b c");
    const next = await h.service.commitAll({ trigger: "manual" });
    expect(next.ok).toBe(true);
    const target = h.fs.read(DAY_TARGET);
    expect(target).toContain("外部追加。");
    expect(target).toContain("[[笔记/计划|计划]] · 改 2 字（+2 / -0 / ~0）");
    expect(countOccurrences(target, "%% ncl:")).toBe(2);
  });

  it("detects a target overwritten right after our write, keeps pending, and lets a merge preserve the overwritten content", async () => {
    const h = createHarness();
    await h.init();
    h.fs.writeRaw(DAY_TARGET, "# 2026-12-25\n\n外部已有内容。\n");
    await h.open(NOTE, "v1");
    await h.localEdit(NOTE, "v1 first");
    expect((await h.service.commitAll({ trigger: "manual" })).ok).toBe(true);

    await h.localEdit(NOTE, "v1 first\nsecond local");
    h.advance(1000);
    const overwritten = "# 外部版本\n\n设备 B 覆盖后的最新记录。\n";
    h.fs.onAfterModify = (path) => {
      if (path === DAY_TARGET) h.fs.files.set(DAY_TARGET, overwritten);
    };
    const failed = await h.service.commitAll({ trigger: "manual" });
    h.fs.onAfterModify = null;
    expect(failed).toMatchObject({
      ok: false,
      reason: "conflict",
      conflict: { kind: "verify-failed", targetPath: DAY_TARGET }
    });
    expect(h.fs.read(DAY_TARGET)).toBe(overwritten);
    expect(h.service.getStatusSnapshot().pendingNotes).toBe(1);
    expect(pendingDiskFiles(h)).toHaveLength(1);

    const merged = await h.service.resolveConflict("merge");
    expect(merged.ok).toBe(true);
    const target = h.fs.read(DAY_TARGET);
    expect(target).toContain("设备 B 覆盖后的最新记录。");
    expect(target).toContain("[[笔记/计划|计划]] · 改 13 字（+13 / -0 / ~0）");
    expect(countOccurrences(target, "%% ncl:")).toBe(1);
    expect(h.service.getStatusSnapshot()).toMatchObject({ pendingNotes: 0, conflict: null });
  });

  it("does not duplicate a conflict copy when retrying after pending cleanup was interrupted", async () => {
    const h = createHarness();
    await h.init();
    await h.open(NOTE, "v1");
    await h.localEdit(NOTE, "v1 a");
    await h.service.commitAll({ trigger: "manual" });
    await h.localEdit(NOTE, "v1 a b");
    h.advance(1000);
    h.fs.writeRaw(DAY_TARGET, `${h.fs.read(DAY_TARGET)}\n\n设备 B 的保留记录。\n`);
    expect(await h.service.commitAll({ trigger: "manual" })).toMatchObject({
      ok: false,
      reason: "conflict"
    });
    h.fs.failNextRemove = new Error("cleanup interrupted");
    const firstCopy = await h.service.resolveConflict("copy");
    expect(firstCopy.ok).toBe(true);
    if (!firstCopy.ok) return;
    expect(pendingDiskFiles(h)).toHaveLength(1);
    const copyPath = firstCopy.writePath;
    const copyContent = h.fs.read(copyPath);
    const copyFilesBefore = [...h.fs.files.keys()].filter((path) => path.includes("冲突副本"));
    expect(copyFilesBefore).toEqual([copyPath]);

    h.advance(5000);
    const restart = createHarness({
      fs: h.fs,
      store: new LocalStore(h.fs.adapter, LOCAL_BASE),
      startAt: h.now()
    });
    await restart.init();
    const retry = await restart.service.resolveConflict("copy");
    expect(retry.ok).toBe(true);
    const copyFilesAfter = [...h.fs.files.keys()].filter((path) => path.includes("冲突副本"));
    expect(copyFilesAfter).toEqual([copyPath]);
    expect(h.fs.read(copyPath)).toBe(copyContent);
    expect(pendingDiskFiles(restart)).toHaveLength(0);
    expect(restart.service.getStatusSnapshot().pendingNotes).toBe(0);
  });

  it("keeps pending diffs after a write error and succeeds on retry", async () => {
    const h = createHarness();
    await h.init();
    await h.open(NOTE, "v1");
    await h.localEdit(NOTE, "v1 a");
    await h.service.commitAll({ trigger: "manual" });
    await h.localEdit(NOTE, "v1 a b");
    h.advance(1000);
    h.fs.failNextModify = new Error("磁盘暂时不可写");
    const failed = await h.service.commitAll({ trigger: "manual" });
    expect(failed).toMatchObject({
      ok: false,
      reason: "conflict",
      conflict: { kind: "write-failed" }
    });
    expect(h.service.getStatusSnapshot().pendingNotes).toBe(1);
    const retried = await h.service.commitAll({ trigger: "manual" });
    expect(retried.ok).toBe(true);
    expect(h.fs.read(DAY_TARGET)).toContain("改 2 字（+2 / -0 / ~0）");
    expect(h.fs.read(DAY_TARGET).trimEnd().split("\n")).toHaveLength(2);
  });

  it("blocks when the target is missing after a previous commit, and merge recreates it", async () => {
    const h = createHarness();
    await h.init();
    await h.open(NOTE, "v1");
    await h.localEdit(NOTE, "v1 a");
    await h.service.commitAll({ trigger: "manual" });
    await h.localEdit(NOTE, "v1 a b");
    h.fs.deleteRaw(DAY_TARGET);
    const failed = await h.service.commitAll({ trigger: "manual" });
    expect(failed).toMatchObject({
      ok: false,
      reason: "conflict",
      conflict: { kind: "target-missing" }
    });
    expect(h.fs.exists(DAY_TARGET)).toBe(false);
    expect(h.service.getStatusSnapshot().pendingNotes).toBe(1);
    const merged = await h.service.resolveConflict("merge");
    expect(merged.ok).toBe(true);
    const recreated = h.fs.read(DAY_TARGET);
    expect(recreated).toContain("改 2 字（+2 / -0 / ~0）");
    expect(recreated.startsWith("- 09:41 [[笔记/计划|计划]]")).toBe(true);
    expect(recreated.trimEnd().split("\n")).toHaveLength(1);
  });

  it("aborts when an existing target changes between the initial read and the stability re-read", async () => {
    const h = createHarness({ stabilityDelayMs: 15 });
    await h.init();
    const originalTarget = "# 已有日记\n\n旧内容。\n";
    const newTarget = "# 已有日记\n\n同步刚刚写入的新内容。\n";
    h.fs.writeRaw(DAY_TARGET, originalTarget);
    await h.open(NOTE, "v1");
    await h.localEdit(NOTE, "v1 a");
    const commitPromise = h.service.commitAll({ trigger: "manual" });
    setTimeout(() => {
      h.fs.writeRaw(DAY_TARGET, newTarget);
    }, 2);
    const result = await commitPromise;
    expect(result).toMatchObject({
      ok: false,
      reason: "conflict",
      conflict: { kind: "target-unstable" }
    });
    expect(h.fs.read(DAY_TARGET)).toBe(newTarget);
    expect(h.service.getStatusSnapshot().pendingNotes).toBe(1);
  });

  it("is idempotent on retry after target write succeeded but pending cleanup failed", async () => {
    const h = createHarness();
    await h.init();
    await h.open(NOTE, "v1");
    await h.localEdit(NOTE, "v1 a");
    h.fs.failNextRemove = new Error("cleanup interrupted");
    const first = await h.service.commitAll({ trigger: "manual" });
    expect(first.ok).toBe(true);
    expect(pendingDiskFiles(h)).toHaveLength(1);
    const written = h.fs.read(DAY_TARGET);
    expect(countOccurrences(written, "%% ncl:")).toBe(1);
    expect(written.trimEnd().split("\n")).toHaveLength(1);

    // Simulate an Obsidian restart: pending and target fingerprints reload from disk.
    const restart = createHarness({
      fs: h.fs,
      store: new LocalStore(h.fs.adapter, LOCAL_BASE),
      startAt: h.now() + 5000
    });
    await restart.init();
    expect(restart.service.getStatusSnapshot().pendingNotes).toBe(1);
    const retry = await restart.service.commitAll({ trigger: "manual" });
    expect(retry.ok).toBe(true);
    if (!retry.ok) return;
    expect(retry.commitId).toBe(first.ok ? first.commitId : "");
    expect(h.fs.read(DAY_TARGET)).toBe(written);
    expect(countOccurrences(h.fs.read(DAY_TARGET), "%% ncl:")).toBe(1);
    expect(h.fs.appendCalls).toHaveLength(0); // first write created a new target
    expect(pendingDiskFiles(restart)).toHaveLength(0);
    expect(restart.service.getStatusSnapshot().pendingNotes).toBe(0);
  });
});

describe("source overwritten by sync", () => {
  it("seals captured local snapshots before a sync overwrite and retains both snapshot periods on commit", async () => {
    const h = createHarness();
    await h.init();
    await h.open(NOTE, "base line\n");
    await h.localEdit(NOTE, "base line\nlocal addition\n");
    h.advance(30_000);
    // Sync replaces the note before any further local edit.
    h.fs.writeRaw(NOTE, "remote version\n");
    await h.service.capturePath(NOTE, { external: true, at: h.now() });
    expect(h.service.getStatusSnapshot().pendingNotes).toBe(1);

    // Another local edit happens on top of the synced version.
    h.advance(1000);
    await h.localEdit(NOTE, "remote version\nremote followup\n");
    const result = await h.service.commitAll({ trigger: "manual" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const target = h.fs.read(DAY_TARGET);
    const lines = target.trimEnd().split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("[[笔记/计划|计划]]（同步前快照） · 改 15 字（+15 / -0 / ~0）");
    expect(lines[1]).toContain("[[笔记/计划|计划]] · 改 16 字（+16 / -0 / ~0）");
    expect(lines[1]).not.toContain("（同步前快照）");
    expect(countOccurrences(target, "%% ncl:")).toBe(2);
    expect(h.service.getStatusSnapshot().pendingNotes).toBe(0);
  });

  it("still commits already-captured local changes when a sync overwrite is only noticed at commit time", async () => {
    const h = createHarness();
    await h.init();
    await h.open(NOTE, "base\n");
    await h.localEdit(NOTE, "base\nlocal kept\n");
    h.advance(30_000); // editor activity is no longer "recent"
    h.fs.writeRaw(NOTE, "device B overwrite\n");
    const result = await h.service.commitAll({ trigger: "manual" });
    expect(result.ok).toBe(true);
    const target = h.fs.read(DAY_TARGET);
    expect(target).toContain("[[笔记/计划|计划]]（同步前快照） · 改 11 字（+11 / -0 / ~0）");
    expect(target).not.toContain("device B overwrite");
    expect(target.trimEnd().split("\n")).toHaveLength(1);
    // The synced content is now the clean baseline; future local edits build on it.
    expect(h.fs.exists(NOTE)).toBe(true);
    await h.localEdit(NOTE, "device B overwrite\nnext local\n");
    const next = await h.service.commitAll({ trigger: "manual" });
    expect(next.ok).toBe(true);
    const afterNext = h.fs.read(DAY_TARGET);
    const lines = afterNext.trimEnd().split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain("[[笔记/计划|计划]] · 改 11 字（+11 / -0 / ~0）");
    expect(lines[1]).not.toContain("（同步前快照）");
    expect(afterNext).not.toContain("device B overwrite");
  });
});

describe("AI summary integration", () => {
  it("uses AI summaries, caches them across a conflict retry, and never calls AI for zero changes", async () => {
    const h = createHarness({
      settings: {
        showAiSummary: true,
        aiBaseUrl: "https://api.example.com/v1",
        aiModel: "summary-model"
      }
    });
    await h.init();
    await h.open(NOTE, "v1");
    await h.localEdit(NOTE, "v1 a");
    const first = await h.service.commitAll({ trigger: "manual" });
    expect(first.ok).toBe(true);
    if (first.ok) {
      expect(first.aiUsedCount).toBe(1);
      expect(first.aiFallbackCount).toBe(0);
    }
    expect(h.summarizer.calls).toHaveLength(1);
    const firstTarget = h.fs.read(DAY_TARGET);
    expect(firstTarget).toContain(" · 补充了新的说明段落。 %% ncl:");
    expect(firstTarget).not.toContain("AI 总结");

    await h.localEdit(NOTE, "v1 a b");
    h.advance(1000);
    h.fs.writeRaw(DAY_TARGET, `${h.fs.read(DAY_TARGET)}\n设备 B 修改\n`);
    const conflict = await h.service.commitAll({ trigger: "manual" });
    expect(conflict).toMatchObject({ ok: false, reason: "conflict" });
    expect(h.summarizer.calls).toHaveLength(2);

    const merged = await h.service.resolveConflict("merge");
    expect(merged.ok).toBe(true);
    expect(h.summarizer.calls).toHaveLength(2);
    expect(h.fs.read(DAY_TARGET)).toContain("设备 B 修改");
    const mergedTarget = h.fs.read(DAY_TARGET);
    expect(mergedTarget).toContain("[[笔记/计划|计划]] · 改 2 字（+2 / -0 / ~0）");
    expect(countOccurrences(mergedTarget, " · 补充了新的说明段落。 %% ncl:")).toBe(2);
    expect(mergedTarget).not.toContain("AI 总结");
    expect(mergedTarget.split("\n").filter((line) => line.startsWith("- "))).toHaveLength(2);

    await h.service.commitAll({ trigger: "manual" });
    expect(h.summarizer.calls).toHaveLength(2);
  });

  it("labels local fallback summaries honestly when AI is unconfigured", async () => {
    const h = createHarness({ settings: { showAiSummary: true } });
    h.summarizer.result = {
      source: "local",
      text: "净变化 2 字（新增 2、删除 0、改写 0），主要涉及「v1 a」。",
      reason: "unconfigured"
    };
    await h.init();
    await h.open(NOTE, "v1");
    await h.localEdit(NOTE, "v1 a");
    const result = await h.service.commitAll({ trigger: "manual" });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.aiFallbackCount).toBe(1);
      expect(result.aiUsedCount).toBe(0);
    }
    const target = h.fs.read(DAY_TARGET);
    expect(target).toContain("本地回退（未配置 AI）：净变化 2 字");
  });

  it("does not call the summarizer when the AI style is disabled", async () => {
    const h = createHarness({ settings: { showAiSummary: false } });
    await h.init();
    await h.open(NOTE, "v1");
    await h.localEdit(NOTE, "v1 a");
    const result = await h.service.commitAll({ trigger: "manual" });
    expect(result.ok).toBe(true);
    expect(h.summarizer.calls).toHaveLength(0);
    expect(h.fs.read(DAY_TARGET)).not.toContain("AI 总结");
  });

  it("retries transient AI failures and caches only successful AI summaries", async () => {
    const h = createHarness({
      settings: { showAiSummary: true, aiBaseUrl: "https://api.example.com/v1", aiModel: "m" }
    });
    let attempt = 0;
    h.summarizer.result = () => {
      attempt += 1;
      return attempt === 1
        ? { source: "local", text: "临时失败摘要", reason: "failed" }
        : { source: "ai", text: "第二次成功的总结。", model: "m" };
    };
    await h.init();
    await h.open(NOTE, "v1");
    await h.localEdit(NOTE, "v1 a");
    h.fs.failNextCreate = new Error("disk busy");
    const failed = await h.service.commitAll({ trigger: "manual" });
    expect(failed).toMatchObject({ ok: false, reason: "conflict" });
    expect(h.summarizer.calls).toHaveLength(1);
    const retry = await h.service.commitAll({ trigger: "manual" });
    expect(retry.ok).toBe(true);
    expect(h.summarizer.calls).toHaveLength(2);
    const retriedTarget = h.fs.read(DAY_TARGET);
    expect(retriedTarget).toContain(" · 第二次成功的总结。 %% ncl:");
    expect(retriedTarget).not.toContain("AI 总结");
  });
});

describe("discard and persistence", () => {
  it("discards pending data, resets baselines, and persists target/runtime state in local hidden storage", async () => {
    const h = createHarness();
    await h.init();
    await h.open(NOTE, "v1");
    await h.localEdit(NOTE, "v1 a");
    expect(pendingDiskFiles(h)).toHaveLength(1);
    const discarded = await h.service.discardAllPending();
    expect(discarded.removed).toBe(1);
    expect(pendingDiskFiles(h)).toHaveLength(0);
    expect(h.service.getStatusSnapshot().pendingNotes).toBe(0);

    await h.localEdit(NOTE, "v1 a b");
    const result = await h.service.commitAll({ trigger: "manual" });
    expect(result.ok).toBe(true);
    await h.service.markAutoRun(1_800_000_000_000);
    expect(JSON.parse(h.fs.read(`${LOCAL_BASE}/runtime.json`))).toEqual({
      lastAutoCommitAt: 1_800_000_000_000
    });
    expect(JSON.parse(h.fs.read(`${LOCAL_BASE}/targets.json`))[DAY_TARGET]).toMatchObject({
      lastCommitId: result.ok ? result.commitId : ""
    });
  });

  it("recovers from corrupt pending JSON without blocking startup", async () => {
    const h = createHarness();
    await h.init();
    h.fs.writeRaw(`${LOCAL_BASE}/pending/p-broken.json`, "{ not json");
    const restart = createHarness({ fs: h.fs, store: new LocalStore(h.fs.adapter, LOCAL_BASE) });
    await restart.init();
    expect(restart.service.getWarnings().some((line) => line.includes("损坏"))).toBe(true);
    expect([...h.fs.files.keys()].some((path) => path.includes(".corrupt-"))).toBe(true);
  });

  it("buildCommitPlan is deterministic for the same pending steps", async () => {
    const h = createHarness();
    await h.init();
    await h.open(NOTE, "v1");
    await h.localEdit(NOTE, "v1 a");
    const notes = h.service.getPendingSnapshot();
    const planA = buildCommitPlan(notes, DAY_TARGET, h.now());
    const planB = buildCommitPlan(notes, DAY_TARGET, h.now() + 1000);
    expect(planA.commitId).toBe(planB.commitId);
    expect(planA.entryKeys).toEqual(planB.entryKeys);
    expect(planA.notes[0]?.blocks[0]?.stats.total).toBe(2);
  });
});

describe("discardPending (single-note discard)", () => {
  const NOTE_A = "笔记/A.md";
  const NOTE_B = "笔记/B.md";
  const NOTE_C = "笔记/C.md";

  it("removes only requested normalized paths, keeps other pending notes committable, and resets baselines", async () => {
    const h = createHarness();
    await h.init();
    await h.open(NOTE_A, "v1");
    await h.open(NOTE_B, "B");
    await h.open(NOTE_C, "C");
    await h.localEdit(NOTE_A, "v1 a");
    await h.localEdit(NOTE_B, "B+");
    await h.localEdit(NOTE_C, "C+");
    const changesBefore = h.changeCount;

    const discarded = await h.service.discardPending([
      "笔记\\A.md",
      " 笔记/A.md ",
      "",
      "   ",
      "/",
      "//笔记//A.md",
      "笔记/不存在.md",
      DAY_TARGET
    ]);

    expect(discarded).toEqual({ removed: 1, removedPaths: [NOTE_A] });
    expect(h.changeCount).toBeGreaterThan(changesBefore);
    expect(h.service.getStatusSnapshot()).toMatchObject({ pendingNotes: 2, conflict: null });
    expect(pendingDiskFiles(h)).toHaveLength(2);
    expect(h.fs.exists(DAY_TARGET)).toBe(false);
    expect(h.fs.read(NOTE_A)).toBe("v1 a");

    // The discarded note's clean baseline is its current disk content, so a
    // later edit records only the new delta instead of the discarded change.
    await h.localEdit(NOTE_A, "v1 a b");
    const committed = await h.service.commitAll({ trigger: "manual" });
    expect(committed.ok).toBe(true);
    if (!committed.ok) return;
    expect(committed.notesCommitted.slice().sort()).toEqual([NOTE_A, NOTE_B, NOTE_C].sort());
    expect(committed.stats).toEqual({ added: 4, removed: 0, modified: 0, total: 4 });
    const target = h.fs.read(DAY_TARGET);
    expect(target).toContain("[[笔记/A|A]]");
    expect(target).toContain("改 2 字（+2 / -0 / ~0）");
    expect(target).toContain("[[笔记/B|B]]");
    expect(target).toContain("[[笔记/C|C]]");
    expect(countOccurrences(target, "%% ncl:")).toBe(3);
    expect(pendingDiskFiles(h)).toHaveLength(0);
  });

  it("keeps lastConflict while any untouched pending remains and clears it only after the last pending is discarded", async () => {
    const h = createHarness();
    await h.init();
    await h.open(NOTE_A, "A");
    await h.open(NOTE_B, "B");
    await h.localEdit(NOTE_A, "A1");
    expect((await h.service.commitAll({ trigger: "manual" })).ok).toBe(true);
    await h.localEdit(NOTE_A, "A2");
    await h.localEdit(NOTE_B, "B1");
    h.advance(1000);
    h.fs.writeRaw(DAY_TARGET, `${h.fs.read(DAY_TARGET)}\n外部同步写入。\n`);
    const conflict = await h.service.commitAll({ trigger: "manual" });
    expect(conflict).toMatchObject({
      ok: false,
      reason: "conflict",
      conflict: { kind: "target-drift" }
    });
    expect(h.service.getConflict()?.kind).toBe("target-drift");
    expect(h.service.getStatusSnapshot().pendingNotes).toBe(2);

    const first = await h.service.discardPending([NOTE_A]);
    expect(first).toEqual({ removed: 1, removedPaths: [NOTE_A] });
    expect(h.service.getStatusSnapshot()).toMatchObject({ pendingNotes: 1 });
    expect(h.service.getConflict()?.kind).toBe("target-drift");
    expect(h.service.getStatusSnapshot().conflict?.kind).toBe("target-drift");
    expect(pendingDiskFiles(h)).toHaveLength(1);

    const second = await h.service.discardPending([NOTE_B, NOTE_B]);
    expect(second).toEqual({ removed: 1, removedPaths: [NOTE_B] });
    expect(h.service.getStatusSnapshot()).toMatchObject({ pendingNotes: 0, conflict: null });
    expect(h.service.getConflict()).toBeNull();
    expect(pendingDiskFiles(h)).toHaveLength(0);
  });

  it("ignores invalid paths and never touches target notes or conflict copies; missing source clears its baseline", async () => {
    const h = createHarness();
    await h.init();
    await h.open(NOTE_A, "A");
    await h.localEdit(NOTE_A, "A+");
    expect((await h.service.commitAll({ trigger: "manual" })).ok).toBe(true);
    const pluginCopy = "变更记录/2026/2026-12/2026-12-25.冲突副本-20261225-083000.md";
    const syncCopy = "变更记录/2026/2026-12/2026-12-25.sync-conflict-20261225-083000.md";
    h.fs.writeRaw(pluginCopy, "插件副本内容\n");
    h.fs.writeRaw(syncCopy, "Sync 副本内容\n");
    const snapshot = () => ({
      target: h.fs.read(DAY_TARGET),
      targets: h.fs.read(`${LOCAL_BASE}/targets.json`),
      pluginCopy: h.fs.read(pluginCopy),
      syncCopy: h.fs.read(syncCopy),
      source: h.fs.read(NOTE_A)
    });

    await h.localEdit(NOTE_A, "A++");
    const before = snapshot();
    const ignored = await h.service.discardPending([
      "",
      "   ",
      "/",
      "笔记/不存在.md",
      DAY_TARGET,
      pluginCopy,
      syncCopy
    ]);
    expect(ignored).toEqual({ removed: 0, removedPaths: [] });
    expect(h.service.getStatusSnapshot().pendingNotes).toBe(1);
    expect(snapshot()).toEqual(before);

    const discarded = await h.service.discardPending([NOTE_A]);
    expect(discarded).toEqual({ removed: 1, removedPaths: [NOTE_A] });
    expect(h.service.getStatusSnapshot().pendingNotes).toBe(0);
    expect(snapshot()).toEqual(before);

    await h.localEdit(NOTE_A, "A+++");
    expect(await h.service.discardAllPending()).toEqual({ removed: 1 });
    expect(snapshot()).toEqual({ ...before, source: "A+++" });
    expect(pendingDiskFiles(h)).toHaveLength(0);

    // Discarding a pending note whose source file is gone clears its baseline.
    await h.open(NOTE_B, "base");
    await h.localEdit(NOTE_B, "changed");
    h.fs.deleteRaw(NOTE_B);
    expect(await h.service.discardPending([NOTE_B])).toEqual({
      removed: 1,
      removedPaths: [NOTE_B]
    });
    expect(h.service.getStatusSnapshot().pendingNotes).toBe(0);
    await h.open(NOTE_B, "new");
    await h.localEdit(NOTE_B, "new!");
    const afterRecreate = await h.service.commitAll({ trigger: "manual", paths: [NOTE_B] });
    expect(afterRecreate.ok).toBe(true);
    if (!afterRecreate.ok) return;
    expect(afterRecreate.stats).toEqual({ added: 1, removed: 0, modified: 0, total: 1 });
    expect(h.fs.read(DAY_TARGET)).toContain("[[笔记/B|B]] · 改 1 字（+1 / -0 / ~0）");
  });

  it("isolates a failed local pending deletion and keeps the failed pending committable", async () => {
    const h = createHarness();
    await h.init();
    await h.open(NOTE_A, "A");
    await h.open(NOTE_B, "B");
    await h.localEdit(NOTE_A, "A+");
    await h.localEdit(NOTE_B, "B+");
    h.fs.failNextRemove = new Error("remove busy");

    const discarded = await h.service.discardPending([NOTE_A, NOTE_B]);
    expect(discarded).toEqual({ removed: 1, removedPaths: [NOTE_B] });
    expect(h.warnings.some((line) => line.includes("无法清理本地待记录文件"))).toBe(true);
    expect(h.service.getStatusSnapshot()).toMatchObject({ pendingNotes: 1, conflict: null });
    expect(pendingDiskFiles(h)).toHaveLength(1);

    const committed = await h.service.commitAll({ trigger: "manual" });
    expect(committed.ok).toBe(true);
    if (!committed.ok) return;
    expect(committed.notesCommitted).toEqual([NOTE_A]);
    expect(committed.stats).toEqual({ added: 1, removed: 0, modified: 0, total: 1 });
    expect(h.fs.read(DAY_TARGET)).toContain("[[笔记/A|A]]");
    expect(h.fs.read(DAY_TARGET)).not.toContain("[[笔记/B|B]]");
    expect(pendingDiskFiles(h)).toHaveLength(0);
  });
});

describe("merge current record file (按来源笔记分组)", () => {
  const NOTE_A = "欢迎笔记.md";
  const NOTE_B = "第二篇.md";
  const BASE = new Date(2026, 11, 25, 9, 0, 0).getTime();

  function setClock(h: Harness, hour: number, minute: number): void {
    h.setNow(new Date(2026, 11, 25, hour, minute, 0).getTime());
  }

  async function setupAiHarness(): Promise<Harness> {
    const h = createHarness({
      startAt: BASE,
      settings: {
        showAiSummary: true,
        aiBaseUrl: "https://api.example.com/v1",
        aiModel: "merge-model"
      }
    });
    const summaryByHead: Record<string, string> = {
      "v1 a": "补充了第一段。",
      "v1 a b": "补充了第二段。",
      "v1 a b c": "补充了第三段。",
      "v1 a b c d": "补充了第四段。",
      "other!": "补充了第二篇。"
    };
    h.summarizer.result = (input) => ({
      source: "ai",
      text: summaryByHead[input.headText] ?? "其他摘要。",
      model: "merge-model"
    });
    h.summarizer.mergeResult = (input) => ({
      source: "ai",
      text: `合并了${input.items.length}条摘要为一条。`,
      model: "merge-model"
    });
    await h.init();
    return h;
  }

  it("merges repeated source-note records in place into one line, keeps other notes/manual text byte-identical, and updates target fingerprint", async () => {
    const h = await setupAiHarness();
    h.fs.writeRaw(DAY_TARGET, "# 日记\n\n早晨手写。\n");
    await h.open(NOTE_A, "v1");
    await h.open(NOTE_B, "other");

    setClock(h, 9, 12);
    await h.localEdit(NOTE_A, "v1 a");
    expect((await h.service.commitAll({ trigger: "manual" })).ok).toBe(true);
    setClock(h, 9, 20);
    await h.localEdit(NOTE_A, "v1 a b");
    expect((await h.service.commitAll({ trigger: "manual" })).ok).toBe(true);
    setClock(h, 9, 30);
    await h.localEdit(NOTE_B, "other!");
    expect((await h.service.commitAll({ trigger: "manual" })).ok).toBe(true);
    const beforeLines = h.fs.read(DAY_TARGET).trimEnd().split("\n");
    const bLineBefore = beforeLines.find((line) => line.includes("[[第二篇]]"));
    expect(bLineBefore).toBeTruthy();
    setClock(h, 9, 40);
    await h.localEdit(NOTE_A, "v1 a b c");
    expect((await h.service.commitAll({ trigger: "manual" })).ok).toBe(true);
    expect(h.fs.read(DAY_TARGET).trimEnd().split("\n")).toHaveLength(7);
    expect(h.service.getStatusSnapshot().pendingNotes).toBe(0);

    const merged = await h.service.mergeCurrentRecordFile(DAY_TARGET);
    expect(merged).toEqual({
      ok: true,
      recordPath: DAY_TARGET,
      originalRecordLines: 4,
      mergedSourceLines: 3,
      mergedGroups: 1,
      removedLines: 2,
      resultRecordLines: 2,
      aiMergedGroups: 1,
      localMergedGroups: 0,
      reusedSummaryGroups: 0
    });
    const raw = h.fs.read(DAY_TARGET);
    const lines = raw.trimEnd().split("\n");
    expect(lines).toHaveLength(5);
    expect(lines.slice(0, 3)).toEqual(["# 日记", "", "早晨手写。"]);
    expect(lines[3]).toMatch(/^- 09:12–09:40 \[\[欢迎笔记\]\] · 改 6 字（\+6 \/ -0 \/ ~0） · /);
    expect(lines[3]).toContain(" · 合并了3条摘要为一条。 %% ncl:merge-");
    expect(lines[3]).not.toContain("AI 总结");
    expect(lines[4]).toBe(bLineBefore);
    expect(raw.endsWith("\n")).toBe(true);
    expect(h.summarizer.mergeCalls).toHaveLength(1);
    const mergeCall = h.summarizer.mergeCalls[0]!;
    expect(mergeCall.noteName).toBe("欢迎笔记");
    expect(mergeCall.stats).toEqual({ added: 6, removed: 0, modified: 0, total: 6 });
    expect(mergeCall.items.map((item) => item.text)).toEqual([
      "补充了第一段。",
      "补充了第二段。",
      "补充了第三段。"
    ]);
    expect(mergeCall.items.map((item) => item.time)).toEqual(["09:12", "09:20", "09:40"]);
    const targetsAfter = JSON.parse(h.fs.read(`${LOCAL_BASE}/targets.json`));
    expect(targetsAfter[DAY_TARGET].lastHash).toBe(hashText(raw));

    // Re-running has no effect and does not call AI again.
    const again = await h.service.mergeCurrentRecordFile(DAY_TARGET);
    expect(again).toMatchObject({ ok: false, reason: "nothing" });
    expect(h.fs.read(DAY_TARGET)).toBe(raw);
    expect(h.summarizer.mergeCalls).toHaveLength(1);

    // A later normal commit appends without target-drift conflict.
    setClock(h, 10, 10);
    await h.localEdit(NOTE_A, "v1 a b c d");
    const appended = await h.service.commitAll({ trigger: "manual" });
    expect(appended.ok).toBe(true);
    const beforeSecondMerge = h.fs.read(DAY_TARGET);
    expect(beforeSecondMerge.endsWith("\n")).toBe(true);
    expect(beforeSecondMerge).toContain("补充了第四段。");
    expect(beforeSecondMerge.trimEnd().split("\n")).toHaveLength(6);

    // The old merged line and the new record merge again into one line with
    // an expanded time range and continued stats; the singleton B line stays.
    h.summarizer.mergeCalls.length = 0;
    const secondMerge = await h.service.mergeCurrentRecordFile(DAY_TARGET);
    expect(secondMerge).toMatchObject({
      ok: true,
      originalRecordLines: 3,
      mergedSourceLines: 2,
      mergedGroups: 1,
      removedLines: 1,
      resultRecordLines: 2,
      aiMergedGroups: 1,
      localMergedGroups: 0,
      reusedSummaryGroups: 0
    });
    const finalRaw = h.fs.read(DAY_TARGET);
    const finalLines = finalRaw.trimEnd().split("\n");
    expect(finalLines).toHaveLength(5);
    expect(finalLines[3]).toContain("[[欢迎笔记]] · 改 8 字（+8 / -0 / ~0）");
    expect(finalLines[3]).toContain("09:12–10:10");
    expect(finalLines[3]).toContain(" · 合并了2条摘要为一条。 %% ncl:merge-");
    expect(finalLines[3]).not.toContain("AI 总结");
    expect(finalLines[4]).toBe(bLineBefore);
    expect(h.summarizer.mergeCalls).toHaveLength(1);
    expect(h.summarizer.mergeCalls[0]?.items.map((item) => item.text)).toEqual([
      "合并了3条摘要为一条。",
      "补充了第四段。"
    ]);
  });

  it("uses a labeled local merge fallback when AI merging is unconfigured or fails", async () => {
    const h = createHarness({
      startAt: BASE,
      settings: { showAiSummary: true, aiBaseUrl: "https://api.example.com/v1", aiModel: "m" }
    });
    let summaryCount = 0;
    h.summarizer.result = () => {
      summaryCount += 1;
      return { source: "ai", text: summaryCount === 1 ? "第一段。" : "第二段。", model: "m" };
    };
    h.summarizer.mergeResult = {
      source: "local",
      text: "第一段。；第二段。",
      reason: "unconfigured"
    };
    await h.init();
    await h.open(NOTE_A, "v1");
    setClock(h, 9, 0);
    await h.localEdit(NOTE_A, "v1 a");
    expect((await h.service.commitAll({ trigger: "manual" })).ok).toBe(true);
    setClock(h, 9, 10);
    await h.localEdit(NOTE_A, "v1 a b");
    expect((await h.service.commitAll({ trigger: "manual" })).ok).toBe(true);
    const merged = await h.service.mergeCurrentRecordFile(DAY_TARGET);
    expect(merged).toMatchObject({
      ok: true,
      aiMergedGroups: 0,
      localMergedGroups: 1,
      reusedSummaryGroups: 0
    });
    const raw = h.fs.read(DAY_TARGET);
    expect(raw).toContain(" · 本地合并（未配置 AI）：第一段。；第二段。 %% ncl:merge-");
    expect(raw.trimEnd().split("\n")).toHaveLength(1);
    expect(h.summarizer.mergeCalls).toHaveLength(1);
  });

  it("omits summaries and never calls AI when the AI summary style is disabled", async () => {
    const h = createHarness({ startAt: BASE, settings: { showAiSummary: false } });
    await h.init();
    await h.open(NOTE_A, "v1");
    setClock(h, 9, 0);
    await h.localEdit(NOTE_A, "v1 a");
    expect((await h.service.commitAll({ trigger: "manual" })).ok).toBe(true);
    setClock(h, 9, 10);
    await h.localEdit(NOTE_A, "v1 a b");
    expect((await h.service.commitAll({ trigger: "manual" })).ok).toBe(true);
    const merged = await h.service.mergeCurrentRecordFile(DAY_TARGET);
    expect(merged).toMatchObject({
      ok: true,
      aiMergedGroups: 0,
      localMergedGroups: 0,
      reusedSummaryGroups: 0
    });
    const raw = h.fs.read(DAY_TARGET);
    expect(raw.startsWith("- 09:00–09:10 [[欢迎笔记]] · 改 4 字（+4 / -0 / ~0）")).toBe(true);
    expect(raw).not.toContain("AI 总结");
    expect(raw).not.toContain("本地合并");
    expect(raw).not.toContain("本地回退");
    expect(raw.trimEnd().split("\n")).toHaveLength(1);
    expect(h.summarizer.calls).toHaveLength(0);
    expect(h.summarizer.mergeCalls).toHaveLength(0);
  });

  it("reuses a single distinct summary label/text without calling AI", async () => {
    const h = createHarness({
      startAt: BASE,
      settings: { showAiSummary: true, aiBaseUrl: "https://api.example.com/v1", aiModel: "m" }
    });
    h.summarizer.result = { source: "ai", text: "相同摘要。", model: "m" };
    await h.init();
    await h.open(NOTE_A, "v1");
    setClock(h, 9, 0);
    await h.localEdit(NOTE_A, "v1 a");
    expect((await h.service.commitAll({ trigger: "manual" })).ok).toBe(true);
    setClock(h, 9, 5);
    await h.localEdit(NOTE_A, "v1 a b");
    expect((await h.service.commitAll({ trigger: "manual" })).ok).toBe(true);
    const merged = await h.service.mergeCurrentRecordFile(DAY_TARGET);
    expect(merged).toMatchObject({
      ok: true,
      aiMergedGroups: 0,
      localMergedGroups: 0,
      reusedSummaryGroups: 1
    });
    expect(h.summarizer.mergeCalls).toHaveLength(0);
    const raw = h.fs.read(DAY_TARGET);
    expect(raw).toContain(" · 相同摘要。 %% ncl:merge-");
    expect(countOccurrences(raw, "AI 总结")).toBe(0);
    expect(countOccurrences(raw, "相同摘要。")).toBe(1);
    expect(raw.trimEnd().split("\n")).toHaveLength(1);
  });

  it("aggregates sealed snapshots of the same source into one line with a mixed-snapshot tag", async () => {
    const h = createHarness({ startAt: BASE, settings: { showAiSummary: false } });
    await h.init();
    await h.open(NOTE_A, "base\n");
    await h.localEdit(NOTE_A, "base\nlocal one\n");
    h.advance(30_000);
    h.fs.writeRaw(NOTE_A, "remote\n");
    await h.service.capturePath(NOTE_A, { external: true, at: h.now() });
    h.advance(1000);
    await h.localEdit(NOTE_A, "remote\nlocal two\n");
    expect((await h.service.commitAll({ trigger: "manual" })).ok).toBe(true);
    expect(h.fs.read(DAY_TARGET).trimEnd().split("\n")).toHaveLength(2);
    const merged = await h.service.mergeCurrentRecordFile(DAY_TARGET);
    expect(merged).toMatchObject({
      ok: true,
      originalRecordLines: 2,
      mergedSourceLines: 2,
      mergedGroups: 1,
      removedLines: 1,
      resultRecordLines: 1
    });
    const raw = h.fs.read(DAY_TARGET);
    expect(raw.startsWith("- 09:00 [[欢迎笔记]]（含同步前快照） · 改 20 字（+20 / -0 / ~0）")).toBe(true);
    expect(raw.trimEnd().split("\n")).toHaveLength(1);
  });

  it("clears a matching conflict and updates the fingerprint while leaving pending diffs untouched", async () => {
    const h = createHarness({ startAt: BASE, settings: { showAiSummary: false } });
    await h.init();
    await h.open(NOTE_A, "v1");
    setClock(h, 9, 0);
    await h.localEdit(NOTE_A, "v1 a");
    expect((await h.service.commitAll({ trigger: "manual" })).ok).toBe(true);
    setClock(h, 9, 10);
    await h.localEdit(NOTE_A, "v1 a b");
    expect((await h.service.commitAll({ trigger: "manual" })).ok).toBe(true);
    setClock(h, 9, 20);
    await h.localEdit(NOTE_A, "v1 a b c");
    h.fs.writeRaw(DAY_TARGET, `${h.fs.read(DAY_TARGET)}\n设备 B 手写内容。\n`);
    const conflict = await h.service.commitAll({ trigger: "manual" });
    expect(conflict).toMatchObject({
      ok: false,
      reason: "conflict",
      conflict: { kind: "target-drift" }
    });
    expect(h.service.getConflict()?.kind).toBe("target-drift");
    expect(h.service.getStatusSnapshot().pendingNotes).toBe(1);

    const merged = await h.service.mergeCurrentRecordFile(DAY_TARGET);
    expect(merged.ok).toBe(true);
    expect(h.service.getConflict()).toBeNull();
    expect(h.service.getStatusSnapshot().pendingNotes).toBe(1);
    expect(h.fs.read(DAY_TARGET)).toContain("设备 B 手写内容。");
    expect(h.fs.read(DAY_TARGET).split("\n").filter((line) => line.startsWith("- "))).toHaveLength(1);

    const after = await h.service.commitAll({ trigger: "manual" });
    expect(after.ok).toBe(true);
    expect(h.service.getStatusSnapshot()).toMatchObject({ pendingNotes: 0, conflict: null });
    const finalLines = h.fs.read(DAY_TARGET).trimEnd().split("\n");
    expect(finalLines).toEqual([
      expect.stringMatching(/^\- 09:00–09:10 \[\[欢迎笔记\]\] · 改 4 字/),
      "",
      "设备 B 手写内容。",
      expect.stringMatching(/^\- 09:20 \[\[欢迎笔记\]\] · 改 2 字（\+2 \/ -0 \/ ~0）/)
    ]);
    expect(countOccurrences(h.fs.read(DAY_TARGET), "%% ncl:")).toBe(2);
  });

  it("finalizes an already-written pending commit before replacing markers so retries cannot duplicate", async () => {
    const h = createHarness({ startAt: BASE, settings: { showAiSummary: false } });
    await h.init();
    await h.open(NOTE_A, "v1");
    setClock(h, 9, 0);
    await h.localEdit(NOTE_A, "v1 a");
    expect((await h.service.commitAll({ trigger: "manual" })).ok).toBe(true);
    setClock(h, 9, 10);
    await h.localEdit(NOTE_A, "v1 a b");
    h.fs.failNextRemove = new Error("cleanup interrupted");
    expect((await h.service.commitAll({ trigger: "manual" })).ok).toBe(true);
    expect(pendingDiskFiles(h)).toHaveLength(1);

    const restart = createHarness({
      fs: h.fs,
      store: new LocalStore(h.fs.adapter, LOCAL_BASE),
      settings: { showAiSummary: false },
      startAt: h.now() + 1000
    });
    await restart.init();
    expect(restart.service.getStatusSnapshot().pendingNotes).toBe(1);
    const merged = await restart.service.mergeCurrentRecordFile(DAY_TARGET);
    expect(merged.ok).toBe(true);
    expect(restart.service.getStatusSnapshot().pendingNotes).toBe(0);
    expect(pendingDiskFiles(restart)).toHaveLength(0);
    const raw = h.fs.read(DAY_TARGET);
    expect(raw.trimEnd().split("\n")).toHaveLength(1);
    expect(raw).toContain("09:00–09:10");

    // Replaying commits after the merge must not append a duplicate line.
    const again = await restart.service.commitAll({ trigger: "manual" });
    expect(again).toMatchObject({ ok: false, reason: "nothing" });
    expect(h.fs.read(DAY_TARGET)).toBe(raw);
  });

  it("leaves the file and target state unchanged on write failure, then succeeds on retry", async () => {
    const h = createHarness({ startAt: BASE, settings: { showAiSummary: false } });
    await h.init();
    await h.open(NOTE_A, "v1");
    setClock(h, 9, 0);
    await h.localEdit(NOTE_A, "v1 a");
    expect((await h.service.commitAll({ trigger: "manual" })).ok).toBe(true);
    setClock(h, 9, 10);
    await h.localEdit(NOTE_A, "v1 a b");
    expect((await h.service.commitAll({ trigger: "manual" })).ok).toBe(true);
    const beforeRaw = h.fs.read(DAY_TARGET);
    const beforeTargets = h.fs.read(`${LOCAL_BASE}/targets.json`);
    h.fs.failNextModify = new Error("disk full");
    const failed = await h.service.mergeCurrentRecordFile(DAY_TARGET);
    expect(failed).toMatchObject({ ok: false, reason: "error" });
    if (!failed.ok) expect(failed.message).toContain("写入记录文件失败");
    expect(h.fs.read(DAY_TARGET)).toBe(beforeRaw);
    expect(h.fs.read(`${LOCAL_BASE}/targets.json`)).toBe(beforeTargets);

    const retried = await h.service.mergeCurrentRecordFile(DAY_TARGET);
    expect(retried.ok).toBe(true);
    expect(h.fs.read(DAY_TARGET)).not.toBe(beforeRaw);
    expect(h.fs.read(DAY_TARGET).trimEnd().split("\n")).toHaveLength(1);
  });

  it("does not update target fingerprint when read-back verification fails after write", async () => {
    const h = createHarness({ startAt: BASE, settings: { showAiSummary: false } });
    await h.init();
    await h.open(NOTE_A, "v1");
    setClock(h, 9, 0);
    await h.localEdit(NOTE_A, "v1 a");
    expect((await h.service.commitAll({ trigger: "manual" })).ok).toBe(true);
    setClock(h, 9, 10);
    await h.localEdit(NOTE_A, "v1 a b");
    expect((await h.service.commitAll({ trigger: "manual" })).ok).toBe(true);
    const beforeTargets = h.fs.read(`${LOCAL_BASE}/targets.json`);
    h.fs.onAfterModify = (path) => {
      if (path === DAY_TARGET) h.fs.files.set(DAY_TARGET, "被同步覆盖后的内容\n");
    };
    const failed = await h.service.mergeCurrentRecordFile(DAY_TARGET);
    h.fs.onAfterModify = null;
    expect(failed).toMatchObject({ ok: false, reason: "error" });
    if (!failed.ok) expect(failed.message).toContain("回读校验失败");
    expect(h.fs.read(`${LOCAL_BASE}/targets.json`)).toBe(beforeTargets);
    expect(h.fs.read(DAY_TARGET)).toBe("被同步覆盖后的内容\n");
  });

  it("aborts when a disk-sourced record file changes during the stability wait", async () => {
    const h = createHarness({
      startAt: BASE,
      settings: { showAiSummary: false },
      stabilityDelayMs: 15
    });
    await h.init();
    await h.open(NOTE_A, "v1");
    setClock(h, 9, 0);
    await h.localEdit(NOTE_A, "v1 a");
    expect((await h.service.commitAll({ trigger: "manual" })).ok).toBe(true);
    setClock(h, 9, 10);
    await h.localEdit(NOTE_A, "v1 a b");
    expect((await h.service.commitAll({ trigger: "manual" })).ok).toBe(true);
    const original = h.fs.read(DAY_TARGET);
    const beforeTargets = h.fs.read(`${LOCAL_BASE}/targets.json`);
    const mergePromise = h.service.mergeCurrentRecordFile(DAY_TARGET);
    setTimeout(() => {
      h.fs.writeRaw(DAY_TARGET, `${original}外部变化\n`);
    }, 2);
    const result = await mergePromise;
    expect(result).toMatchObject({ ok: false, reason: "error" });
    if (!result.ok) expect(result.message).toContain("在合并前发生了变化");
    expect(h.fs.read(DAY_TARGET)).toBe(`${original}外部变化\n`);
    expect(h.fs.read(`${LOCAL_BASE}/targets.json`)).toBe(beforeTargets);
  });

  it("returns nothing for non-record files, single-record files, and does not call AI", async () => {
    const h = createHarness({
      startAt: BASE,
      settings: { showAiSummary: true, aiBaseUrl: "https://api.example.com/v1", aiModel: "m" }
    });
    await h.init();
    h.fs.writeRaw("普通笔记.md", "# 普通笔记\n\n只是手写内容。\n");
    const plain = await h.service.mergeCurrentRecordFile("普通笔记.md");
    expect(plain).toMatchObject({ ok: false, reason: "nothing" });
    if (!plain.ok) expect(plain.message).toContain("没有可识别的插件记录行");
    expect(h.fs.read("普通笔记.md")).toBe("# 普通笔记\n\n只是手写内容。\n");

    await h.open(NOTE_A, "v1");
    await h.localEdit(NOTE_A, "v1 a");
    expect((await h.service.commitAll({ trigger: "manual" })).ok).toBe(true);
    const raw = h.fs.read(DAY_TARGET);
    const single = await h.service.mergeCurrentRecordFile(DAY_TARGET);
    expect(single).toMatchObject({ ok: false, reason: "nothing" });
    if (!single.ok) expect(single.message).toContain("没有可合并的重复记录");
    expect(h.fs.read(DAY_TARGET)).toBe(raw);
    expect(h.summarizer.mergeCalls).toHaveLength(0);
  });

  it("merges using the unsaved editor buffer when provided and writes that result back", async () => {
    const h = createHarness({ startAt: BASE, settings: { showAiSummary: false } });
    await h.init();
    await h.open(NOTE_A, "v1");
    setClock(h, 9, 0);
    await h.localEdit(NOTE_A, "v1 a");
    expect((await h.service.commitAll({ trigger: "manual" })).ok).toBe(true);
    setClock(h, 9, 10);
    await h.localEdit(NOTE_A, "v1 a b");
    expect((await h.service.commitAll({ trigger: "manual" })).ok).toBe(true);
    const diskRaw = h.fs.read(DAY_TARGET);
    const editorBuffer = `手写未保存开头\n${diskRaw}手写未保存结尾`;
    const merged = await h.service.mergeCurrentRecordFile(DAY_TARGET, {
      content: editorBuffer
    });
    expect(merged.ok).toBe(true);
    const raw = h.fs.read(DAY_TARGET);
    expect(raw.startsWith("手写未保存开头\n- 09:00–09:10 [[欢迎笔记]]")).toBe(true);
    expect(raw.endsWith("手写未保存结尾")).toBe(true);
    expect(raw.trimEnd().split("\n").filter((line) => line.startsWith("- "))).toHaveLength(1);
    expect(h.fs.read(`${LOCAL_BASE}/targets.json`)).toContain(JSON.stringify(DAY_TARGET));
  });
});
