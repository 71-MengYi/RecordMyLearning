import { describe, expect, it } from "vitest";
import { LocalStore } from "../src/core/local-store";
import { buildCommitPlan } from "../src/core/pending";
import { LOCAL_BASE, createHarness, type Harness } from "./helpers";
import { appendRecordsToStore, decodeRecordStore, encodeRecordStore, type StoredRecord } from "../src/core/record-store";

const NOTE = "笔记/计划.md";
const MONTH_TARGET = "变更记录/2026-12.md";
const STORE_TARGET = "变更记录/2026-12.ncl.json.gz";

function addExternalRecord(h: Harness, markerId: string): void {
  const current = decodeRecordStore(h.fs.readBytes(STORE_TARGET), "2026-12");
  const record: StoredRecord = {
    id: `${markerId}:0`,
    markerId,
    markerIndex: 0,
    createdAt: new Date(2026, 11, 25, 9, 0, 0).getTime(),
    dayKey: "2026-12-25",
    sourcePath: "外部.md",
    sourceName: "外部",
    timeStart: "09:00",
    timeEnd: "09:00",
    merged: false,
    deleted: false,
    sealedMode: "none",
    style: { showWordCount: true, showRatioBar: false }
  };
  h.fs.writeBytes(
    STORE_TARGET,
    encodeRecordStore(appendRecordsToStore(current, "2026-12", [record], h.now()))
  );
}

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
    expect(h.fs.exists(MONTH_TARGET)).toBe(false);
    expect(h.service.getStatusSnapshot()).toMatchObject({ pendingNotes: 1, pendingCharacters: 6 });
    expect(h.fs.exists(NOTE)).toBe(true);
    expect(h.fs.read(NOTE)).toBe("旧内容，新增说明。");

    const result = await h.service.commitAll({ trigger: "manual" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.targetPath).toBe(STORE_TARGET);
    expect(result.writePath).toBe(STORE_TARGET);
    expect(result.createdTarget).toBe(true);
    expect(result.notesCommitted).toEqual([NOTE]);
    expect(result.stats).toEqual({ added: 6, removed: 0, modified: 0, total: 6 });

    const target = h.fs.read(MONTH_TARGET);
    expect(target.startsWith("## 2026-12-25\n\n- 09:41 [[笔记/计划|计划]] · 改 6 字（+6 / -0 / ~0） · 🟨0.0% 🟩100.0% 🟥0.0% ")).toBe(true);
    expect(target).toContain('class="ncl-ratio-bar"');
    expect(target).not.toContain("AI 总结");
    expect(target.endsWith("\n")).toBe(true);
    expect(target.trimEnd().split("\n")).toHaveLength(3);
    expect(target.split("\n").filter((line) => line.startsWith("- "))).toHaveLength(1);
    expect(countOccurrences(target, "%% ncl:")).toBe(1);
    expect(countOccurrences(target, "## ")).toBe(1);
    expect(target).not.toContain("**");
    expect(h.fs.createBytesCalls.filter((call) => call.path === STORE_TARGET)).toHaveLength(1);
    expect(h.fs.appendCalls).toHaveLength(0);
    expect(h.fs.modifyCalls).toHaveLength(0);
    expect(pendingDiskFiles(h)).toHaveLength(0);
    expect(h.service.getStatusSnapshot()).toMatchObject({ pendingNotes: 0, pendingCharacters: 0 });

    const again = await h.service.commitAll({ trigger: "manual" });
    expect(again).toMatchObject({ ok: false, reason: "nothing" });
    expect(h.fs.read(MONTH_TARGET)).toBe(target);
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
    const target = h.fs.read(MONTH_TARGET);
    expect(target).toContain("改 10 字（+10 / -0 / ~0）");
    expect(countOccurrences(target, "%% ncl:")).toBe(1);
    expect(target.split("\n").filter((line) => line.startsWith("- "))).toHaveLength(1);
    expect(countOccurrences(target, "## 2026-12-25")).toBe(1);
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
    const target = h.fs.read(MONTH_TARGET);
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
    expect(h.fs.exists(MONTH_TARGET)).toBe(false);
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
    expect(h.fs.read(MONTH_TARGET)).toContain("[[笔记/A|A]]");
    expect(h.fs.read(MONTH_TARGET)).not.toContain("[[笔记/B|B]]");
    expect(h.service.getStatusSnapshot()).toMatchObject({ pendingNotes: 1, pendingCharacters: 1 });

    const second = await h.service.commitAll({ trigger: "manual" });
    expect(second.ok).toBe(true);
    const target = h.fs.read(MONTH_TARGET);
    expect(target).toContain("[[笔记/A|A]]");
    expect(target).toContain("[[笔记/B|B]]");
    expect(countOccurrences(target, "%% ncl:")).toBe(2);
    expect(target.split("\n").filter((line) => line.startsWith("- "))).toHaveLength(2);
    expect(countOccurrences(target, "## 2026-12-25")).toBe(1);
    // The first commit created the month store; the second rewrote the compressed shard.
    expect(h.fs.createBytesCalls.filter((call) => call.path === STORE_TARGET)).toHaveLength(1);
    expect(h.fs.modifyBytesCalls.filter((call) => call.path === STORE_TARGET)).toHaveLength(1);
    expect(h.fs.appendCalls).toHaveLength(0);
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
    expect(h.fs.read(MONTH_TARGET)).toContain(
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
  it("routes commits to monthly compressed stores and keeps same-day, cross-day and cross-month records", async () => {
    const h = createHarness();
    await h.init();
    const target = "日记/2026-12.ncl.json.gz";
    h.settings.destinationRoot = "日记";
    await h.open(NOTE, "版本一");
    await h.localEdit(NOTE, "版本一，补充一");
    const first = await h.service.commitAll({ trigger: "manual" });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.targetPath).toBe(target);
    expect(first.createdTarget).toBe(true);
    expect(h.fs.exists(target)).toBe(true);
    expect(h.fs.exists("日记/2026-12.md")).toBe(false);
    expect(h.fs.read("日记/2026-12.md")).toContain("## 2026-12-25\n\n- 09:41 [[笔记/计划|计划]]");
    expect(h.fs.appendCalls).toHaveLength(0);
    expect(h.fs.modifyCalls).toHaveLength(0);

    h.setNow(new Date(2026, 11, 26, 8, 5, 0).getTime());
    await h.localEdit(NOTE, "版本二");
    const second = await h.service.commitAll({ trigger: "manual" });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.targetPath).toBe(target);
    expect(second.createdTarget).toBe(false);
    const dayTwo = h.fs.read("日记/2026-12.md");
    expect(dayTwo).toContain("- 08:05 [[笔记/计划|计划]]");
    expect(countOccurrences(dayTwo, "## 2026-12-25")).toBe(1);
    expect(countOccurrences(dayTwo, "## 2026-12-26")).toBe(1);

    h.setNow(new Date(2026, 11, 26, 9, 5, 0).getTime());
    await h.localEdit(NOTE, "版本二，再改");
    const third = await h.service.commitAll({ trigger: "manual" });
    expect(third.ok).toBe(true);
    const month = h.fs.read("日记/2026-12.md");
    expect(month).toContain("- 08:05 [[笔记/计划|计划]]");
    expect(month).toContain("- 09:05 [[笔记/计划|计划]]");
    expect(countOccurrences(month, "## 2026-12-26")).toBe(1);
    expect(month.split("\n").filter((line) => line.startsWith("- "))).toHaveLength(3);
    expect(countOccurrences(month, "%% ncl:")).toBe(3);

    h.setNow(new Date(2027, 0, 2, 10, 15, 0).getTime());
    await h.localEdit(NOTE, "版本三");
    const fourth = await h.service.commitAll({ trigger: "manual" });
    expect(fourth.ok).toBe(true);
    if (!fourth.ok) return;
    expect(fourth.targetPath).toBe("日记/2027-01.ncl.json.gz");
    expect(fourth.createdTarget).toBe(true);
    expect(h.fs.read("日记/2027-01.md")).toContain("## 2027-01-02\n\n- 10:15 [[笔记/计划|计划]]");
    expect(h.fs.exists("日记/2026-12.ncl.json.gz")).toBe(true);
  });

  it("returns invalid-config and preserves pending data when the destination root is invalid", async () => {
    const h = createHarness();
    await h.init();
    await h.open(NOTE, "v1");
    await h.localEdit(NOTE, "v1+");
    h.settings.destinationRoot = "../外面";
    const result = await h.service.commitAll({ trigger: "manual" });
    expect(result).toMatchObject({ ok: false, reason: "invalid-config" });
    expect(h.service.getStatusSnapshot().pendingNotes).toBe(1);
    expect(pendingDiskFiles(h)).toHaveLength(1);
  });

  it("excludes destination notes, explicit folders, and non-markdown files from tracking", async () => {
    const h = createHarness();
    await h.init();
    h.settings.excludedFolders = ["模板"];
    await h.open("变更记录/2026-12.md", "# 日志");
    await h.localEdit("变更记录/2026-12.md", "# 日志\n\n手写");
    await h.open("模板/草稿.md", "模板");
    await h.localEdit("模板/草稿.md", "模板改动");
    await h.open("附件/图片.png", "binary");
    await h.localEdit("附件/图片.png", "changed");
    expect(h.service.getStatusSnapshot().pendingNotes).toBe(0);
    const result = await h.service.commitAll({ trigger: "manual" });
    expect(result).toMatchObject({ ok: false, reason: "nothing" });
    expect(h.fs.read("变更记录/2026-12.md")).toBe("# 日志\n\n手写");
    expect(h.fs.read("模板/草稿.md")).toBe("模板改动");
    expect(h.fs.exists(MONTH_TARGET)).toBe(true);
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
    expect(h.fs.read(MONTH_TARGET)).toContain("[[笔记/新名|新名]]");
    expect(h.fs.read(MONTH_TARGET)).not.toContain("旧名");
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
    const target = h.fs.read(MONTH_TARGET);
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
    expect(h.fs.read(MONTH_TARGET)).toContain("[[新文件夹/日记|日记]]");
    expect(h.fs.read(MONTH_TARGET)).not.toContain("旧文件夹");
    // Renaming the record root folder also moves the compressed store bytes.
    h.settings.destinationRoot = "日志";
    await h.localEdit("新文件夹/日记.md", "v1 a b");
    const first = await h.service.commitAll({ trigger: "manual" });
    expect(first.ok).toBe(true);
    const oldStore = "日志/2026-12.ncl.json.gz";
    const newStore = "新日志/2026-12.ncl.json.gz";
    expect(h.fs.exists(oldStore)).toBe(true);
    h.fs.writeBytes(newStore, h.fs.readBytes(oldStore));
    h.fs.deleteRaw(oldStore);
    h.fs.dirs.add("新日志");
    await h.service.folderRenamed("日志", "新日志");
    h.settings.destinationRoot = "新日志";
    await h.localEdit("新文件夹/日记.md", "v1 a b c");
    const second = await h.service.commitAll({ trigger: "manual" });
    expect(second.ok).toBe(true);
    const remappedTarget = h.fs.read("新日志/2026-12.md");
    expect(countOccurrences(remappedTarget, "%% ncl:")).toBe(2);
    expect(remappedTarget.split("\n").filter((line) => line.startsWith("- "))).toHaveLength(2);
    if (second.ok) expect(second.stats.added).toBe(2);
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
    const target = h.fs.read(MONTH_TARGET);
    const lines = target.split("\n").filter((line) => line.startsWith("- "));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("[[笔记/计划|计划]]（同步前快照） · 改 15 字（+15 / -0 / ~0）");
    expect(lines[1]).toContain("[[笔记/计划|计划]] · 改 16 字（+16 / -0 / ~0）");
    expect(lines[1]).not.toContain("（同步前快照）");
    expect(countOccurrences(target, "%% ncl:")).toBe(2);
    expect(countOccurrences(target, "## 2026-12-25")).toBe(1);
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
    const target = h.fs.read(MONTH_TARGET);
    expect(target).toContain("[[笔记/计划|计划]]（同步前快照） · 改 11 字（+11 / -0 / ~0）");
    expect(target).not.toContain("device B overwrite");
    expect(target.split("\n").filter((line) => line.startsWith("- "))).toHaveLength(1);
    expect(countOccurrences(target, "## 2026-12-25")).toBe(1);
    // The synced content is now the clean baseline; future local edits build on it.
    expect(h.fs.exists(NOTE)).toBe(true);
    // Advance the clock so the second record sorts after the first by createdAt
    // regardless of timezone-dependent commitId hash order within the same minute.
    h.advance(1000);
    await h.localEdit(NOTE, "device B overwrite\nnext local\n");
    const next = await h.service.commitAll({ trigger: "manual" });
    expect(next.ok).toBe(true);
    const afterNext = h.fs.read(MONTH_TARGET);
    const lines = afterNext.split("\n").filter((line) => line.startsWith("- "));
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
    const firstTarget = h.fs.read(MONTH_TARGET);
    expect(firstTarget).toContain(" · 补充了新的说明段落。 %% ncl:");
    expect(firstTarget).not.toContain("AI 总结");

    await h.localEdit(NOTE, "v1 a b");
    h.advance(1000);
    addExternalRecord(h, "device-b");
    const conflict = await h.service.commitAll({ trigger: "manual" });
    expect(conflict).toMatchObject({ ok: false, reason: "conflict" });
    expect(h.summarizer.calls).toHaveLength(2);

    const merged = await h.service.resolveConflict("merge");
    expect(merged.ok).toBe(true);
    expect(h.summarizer.calls).toHaveLength(2);
    const mergedTarget = h.fs.read(MONTH_TARGET);
    expect(mergedTarget).toContain("[[外部]]");
    expect(mergedTarget).toContain("[[笔记/计划|计划]] · 改 2 字（+2 / -0 / ~0）");
    expect(countOccurrences(mergedTarget, " · 补充了新的说明段落。 %% ncl:")).toBe(2);
    expect(mergedTarget).not.toContain("AI 总结");
    expect(mergedTarget.split("\n").filter((line) => line.startsWith("- "))).toHaveLength(3);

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
    const target = h.fs.read(MONTH_TARGET);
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
    expect(h.fs.read(MONTH_TARGET)).not.toContain("AI 总结");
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
    const retriedTarget = h.fs.read(MONTH_TARGET);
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
    expect(JSON.parse(h.fs.read(`${LOCAL_BASE}/targets.json`))[STORE_TARGET]).toMatchObject({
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
    const planA = buildCommitPlan(notes, MONTH_TARGET, h.now());
    const planB = buildCommitPlan(notes, MONTH_TARGET, h.now() + 1000);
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
      MONTH_TARGET
    ]);

    expect(discarded).toEqual({ removed: 1, removedPaths: [NOTE_A] });
    expect(h.changeCount).toBeGreaterThan(changesBefore);
    expect(h.service.getStatusSnapshot()).toMatchObject({ pendingNotes: 2, conflict: null });
    expect(pendingDiskFiles(h)).toHaveLength(2);
    expect(h.fs.exists(MONTH_TARGET)).toBe(false);
    expect(h.fs.read(NOTE_A)).toBe("v1 a");

    // The discarded note's clean baseline is its current disk content, so a
    // later edit records only the new delta instead of the discarded change.
    await h.localEdit(NOTE_A, "v1 a b");
    const committed = await h.service.commitAll({ trigger: "manual" });
    expect(committed.ok).toBe(true);
    if (!committed.ok) return;
    expect(committed.notesCommitted.slice().sort()).toEqual([NOTE_A, NOTE_B, NOTE_C].sort());
    expect(committed.stats).toEqual({ added: 4, removed: 0, modified: 0, total: 4 });
    const target = h.fs.read(MONTH_TARGET);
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
    addExternalRecord(h, "sync-external");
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
    const pluginCopy = "变更记录/2026-12.冲突副本-20261225-083000.md";
    const syncCopy = "变更记录/2026-12.sync-conflict-20261225-083000.md";
    h.fs.writeRaw(pluginCopy, "插件副本内容\n");
    h.fs.writeRaw(syncCopy, "Sync 副本内容\n");
    const snapshot = () => ({
      target: h.fs.read(MONTH_TARGET),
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
      MONTH_TARGET,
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
    expect(h.fs.read(MONTH_TARGET)).toContain("[[笔记/B|B]] · 改 1 字（+1 / -0 / ~0）");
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
    expect(h.fs.read(MONTH_TARGET)).toContain("[[笔记/A|A]]");
    expect(h.fs.read(MONTH_TARGET)).not.toContain("[[笔记/B|B]]");
    expect(pendingDiskFiles(h)).toHaveLength(0);
  });
});

describe("extension and folder scope filtering", () => {
  it("tracks included non-Markdown text files like canvas while unlisted extensions stay excluded", async () => {
    const h = createHarness();
    await h.init();
    await h.open("画板/草图.canvas", '{"version":1}');
    await h.localEdit("画板/草图.canvas", '{"version":1,"nodes":[]}');
    expect(h.service.getStatusSnapshot().pendingNotes).toBe(0);
    const ignored = await h.service.commitAll({ trigger: "manual" });
    expect(ignored).toMatchObject({ ok: false, reason: "nothing" });

    h.settings.includedExtensions = [".md", ".canvas"];
    await h.open("画板/草图.canvas", '{"version":1}');
    await h.localEdit("画板/草图.canvas", '{"version":1,"nodes":[]}');
    expect(h.service.getStatusSnapshot().pendingNotes).toBe(1);
    const result = await h.service.commitAll({ trigger: "manual" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.notesCommitted).toEqual(["画板/草图.canvas"]);
    const target = h.fs.read(MONTH_TARGET);
    expect(target).toContain("[[画板/草图.canvas|草图]]");
    expect(target).toContain("改 ");
    expect(pendingDiskFiles(h)).toHaveLength(0);
  });

  it("excludes subfolders through parent exclusion and preserves already pending diffs across scope changes", async () => {
    const h = createHarness({
      settings: { includedExtensions: [".md", ".txt"], excludedExtensions: [] }
    });
    await h.init();
    await h.open("资料/a.txt", "base");
    await h.localEdit("资料/a.txt", "base+");
    await h.open("资料/子/b.txt", "B");

    h.settings.excludedFolders = ["资料"];
    await h.service.reconcileScope();
    await h.localEdit("资料/子/b.txt", "B+");
    expect(h.service.getStatusSnapshot().pendingNotes).toBe(1);

    h.settings.includedExtensions = [".md"];
    await h.service.reconcileScope();
    expect(h.service.getStatusSnapshot().pendingNotes).toBe(1);
    const result = await h.service.commitAll({ trigger: "manual" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.notesCommitted).toEqual(["资料/a.txt"]);
    const target = h.fs.read(MONTH_TARGET);
    expect(target).toContain("[[资料/a.txt|a]]");
    expect(target).not.toContain("b.txt");
    expect(pendingDiskFiles(h)).toHaveLength(0);
  });

  it("migrates renamed non-Markdown paths and records their deletion", async () => {
    const h = createHarness({
      settings: { includedExtensions: [".md", ".txt"], excludedExtensions: [] }
    });
    await h.init();
    await h.open("旧目录/旧名.txt", "v1");
    await h.localEdit("旧目录/旧名.txt", "v1+");
    h.fs.writeRaw("新目录/新名.txt", h.fs.read("旧目录/旧名.txt"));
    h.fs.deleteRaw("旧目录/旧名.txt");
    await h.service.folderRenamed("旧目录", "新目录");
    await h.service.noteRenamed("新目录/旧名.txt", "新目录/新名.txt");
    const renamed = await h.service.commitAll({ trigger: "manual" });
    expect(renamed.ok).toBe(true);
    if (!renamed.ok) return;
    expect(renamed.notesCommitted).toEqual(["新目录/新名.txt"]);
    expect(h.fs.read(MONTH_TARGET)).toContain("[[新目录/新名.txt|新名]]");

    await h.open("新目录/稍后删除.txt", "四字内容");
    h.fs.deleteRaw("新目录/稍后删除.txt");
    await h.service.noteDeleted("新目录/稍后删除.txt");
    const deleted = await h.service.commitAll({ trigger: "manual" });
    expect(deleted.ok).toBe(true);
    if (!deleted.ok) return;
    expect(h.fs.read(MONTH_TARGET)).toContain("~~[[新目录/稍后删除.txt|稍后删除]]~~（已删除）");
    expect(pendingDiskFiles(h)).toHaveLength(0);
  });

  it("never records binary extensions or binary-looking content even when selected", async () => {
    const h = createHarness({
      settings: {
        includedExtensions: [".md", ".txt", ".png"],
        excludedExtensions: [".pdf"]
      }
    });
    await h.init();
    await h.open("附件/图片.png", "looks-like-text");
    await h.localEdit("附件/图片.png", "changed");
    await h.open("附件/说明.txt", "正常文本");
    await h.localEdit("附件/说明.txt", "正常\u0000\uFFFD\uFFFD\uFFFD\uFFFD");
    expect(h.service.getStatusSnapshot().pendingNotes).toBe(0);
    const result = await h.service.commitAll({ trigger: "manual" });
    expect(result).toMatchObject({ ok: false, reason: "nothing" });
    expect(h.fs.exists(MONTH_TARGET)).toBe(false);
  });

  it("keeps a clean baseline for included files through rename and commits under the renamed path", async () => {
    const h = createHarness({
      settings: { includedExtensions: [".md", ".txt"], excludedExtensions: [] }
    });
    await h.init();
    await h.open("资料/记录.txt", "v1");
    await h.service.noteRenamed("资料/记录.txt", "资料/移动.txt");
    await h.service.noteOpened("资料/移动.txt", "v1");
    await h.localEdit("资料/移动.txt", "v1+");
    expect(h.service.getStatusSnapshot().pendingNotes).toBe(1);

    const pending = pendingDiskFiles(h)[0];
    if (!pending) throw new Error("pending file missing");
    expect(JSON.parse(h.fs.read(pending)).sourcePath).toBe("资料/移动.txt");
    const result = await h.service.commitAll({ trigger: "manual" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(h.fs.read(MONTH_TARGET)).toContain("[[资料/移动.txt|移动]]");
  });
});
