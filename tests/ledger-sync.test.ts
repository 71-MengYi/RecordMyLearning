import { describe, expect, it } from "vitest";
import { hashText } from "../src/core/hash";
import { resolveConflictCopyPath } from "../src/core/paths";
import { LOCAL_BASE, createHarness, type Harness } from "./helpers";

const NOTE = "笔记/计划.md";
const MONTH_TARGET = "变更记录/2026-12.md";

function pendingDiskFiles(h: Harness): string[] {
  return [...h.fs.files.keys()].filter(
    (path) => path.startsWith(`${LOCAL_BASE}/pending/`) && path.endsWith(".json")
  );
}

function countOccurrences(text: string, needle: string): number {
  return text.split(needle).length - 1;
}

function targetHashOf(h: Harness, path = MONTH_TARGET): string {
  const targets = JSON.parse(h.fs.read(`${LOCAL_BASE}/targets.json`)) as Record<
    string,
    { lastHash: string }
  >;
  return targets[path]?.lastHash ?? "";
}

describe("sync: append to an existing target", () => {
  it("keeps old bytes and only appends when an external write lands right before append", async () => {
    const h = createHarness();
    await h.init();
    const initial = "# 日记\n\n早晨手写。\n";
    h.fs.writeRaw(MONTH_TARGET, initial);
    await h.open(NOTE, "v1");
    await h.localEdit(NOTE, "v1 first");
    expect((await h.service.commitAll({ trigger: "manual" })).ok).toBe(true);
    const beforeSecond = h.fs.read(MONTH_TARGET);
    expect(beforeSecond.startsWith(initial)).toBe(true);

    await h.localEdit(NOTE, "v1 first, local second");
    const external = "# 设备 B 同步版本\n\n远端合并后的内容。\n";
    h.fs.onBeforeAppend = (path) => {
      if (path !== MONTH_TARGET) return;
      h.fs.onBeforeAppend = null;
      h.fs.writeRaw(MONTH_TARGET, external);
    };
    const result = await h.service.commitAll({ trigger: "manual" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.createdTarget).toBe(false);
    const target = h.fs.read(MONTH_TARGET);
    expect(target.startsWith(external)).toBe(true);
    const appended = target.slice(external.length);
    expect(appended.startsWith("- 09:41 [[笔记/计划|计划]] · 改 14 字（+14 / -0 / ~0）")).toBe(
      true
    );
    expect(appended.trimEnd().split("\n")).toHaveLength(1);
    expect(countOccurrences(target, "%% ncl:")).toBe(1);
    expect(h.service.getStatusSnapshot()).toMatchObject({ pendingNotes: 0, conflict: null });
    expect(pendingDiskFiles(h)).toHaveLength(0);
    expect(targetHashOf(h)).toBe(hashText(target));
  });

  it("keeps pending when an external write right before append breaks line separation", async () => {
    const h = createHarness();
    await h.init();
    h.fs.writeRaw(MONTH_TARGET, "# 已有目标\n");
    await h.open(NOTE, "v1");
    await h.localEdit(NOTE, "v1 a");
    expect((await h.service.commitAll({ trigger: "manual" })).ok).toBe(true);
    const targetsBefore = h.fs.read(`${LOCAL_BASE}/targets.json`);
    await h.localEdit(NOTE, "v1 a b");
    const external = "设备 B 无末尾换行";
    h.fs.onBeforeAppend = (path) => {
      if (path !== MONTH_TARGET) return;
      h.fs.onBeforeAppend = null;
      h.fs.writeRaw(MONTH_TARGET, external);
    };
    const result = await h.service.commitAll({ trigger: "manual" });
    expect(result).toMatchObject({
      ok: false,
      reason: "conflict",
      conflict: { kind: "verify-failed", targetPath: MONTH_TARGET }
    });
    // Append never rewrites old bytes, but because the external version had no
    // trailing newline the record line was concatenated; read-back treats that
    // uncertain state as verify-failed and keeps pending/targets unchanged.
    expect(h.fs.read(MONTH_TARGET).startsWith(external)).toBe(true);
    expect(h.fs.read(`${LOCAL_BASE}/targets.json`)).toBe(targetsBefore);
    expect(pendingDiskFiles(h)).toHaveLength(1);
    expect(h.service.getStatusSnapshot()).toMatchObject({ pendingNotes: 1 });
    expect(h.service.getConflict()?.kind).toBe("verify-failed");
  });

  it("aborts with target-unstable when the target changes before the stability re-read", async () => {
    const h = createHarness({ stabilityDelayMs: 1 });
    await h.init();
    const original = "# 原始目标\n";
    const changed = "# 同步中间版本\n";
    h.fs.writeRaw(MONTH_TARGET, original);
    await h.open(NOTE, "v1");
    await h.localEdit(NOTE, "v1 a");
    let targetReads = 0;
    h.fs.onBeforeRead = (path) => {
      if (path !== MONTH_TARGET) return;
      targetReads += 1;
      if (targetReads === 2) {
        h.fs.onBeforeRead = null;
        h.fs.writeRaw(MONTH_TARGET, changed);
      }
    };
    const result = await h.service.commitAll({ trigger: "manual" });
    expect(result).toMatchObject({
      ok: false,
      reason: "conflict",
      conflict: { kind: "target-unstable" }
    });
    expect(h.fs.read(MONTH_TARGET)).toBe(changed);
    expect(pendingDiskFiles(h)).toHaveLength(1);
    expect(h.service.getStatusSnapshot().pendingNotes).toBe(1);
    expect(h.fs.exists(`${LOCAL_BASE}/targets.json`)).toBe(false);
  });

  it("returns target-missing when the target is deleted right before the stability re-read", async () => {
    const h = createHarness();
    await h.init();
    h.fs.writeRaw(MONTH_TARGET, "# 目标\n");
    await h.open(NOTE, "v1");
    await h.localEdit(NOTE, "v1 a");
    let targetReads = 0;
    h.fs.onBeforeRead = (path) => {
      if (path !== MONTH_TARGET) return;
      targetReads += 1;
      if (targetReads === 2) {
        h.fs.onBeforeRead = null;
        h.fs.deleteRaw(MONTH_TARGET);
      }
    };
    const result = await h.service.commitAll({ trigger: "manual" });
    expect(result).toMatchObject({
      ok: false,
      reason: "conflict",
      conflict: { kind: "target-missing" }
    });
    expect(h.fs.exists(MONTH_TARGET)).toBe(false);
    expect(pendingDiskFiles(h)).toHaveLength(1);
    expect(h.service.getStatusSnapshot().pendingNotes).toBe(1);
  });

  it("detects a target removed after append before read-back and keeps pending/targets", async () => {
    const h = createHarness();
    await h.init();
    h.fs.writeRaw(MONTH_TARGET, "# 已有目标\n");
    await h.open(NOTE, "v1");
    await h.localEdit(NOTE, "v1 a");
    expect((await h.service.commitAll({ trigger: "manual" })).ok).toBe(true);
    const targetsBefore = h.fs.read(`${LOCAL_BASE}/targets.json`);
    await h.localEdit(NOTE, "v1 a b");
    h.fs.onAfterModify = (path) => {
      if (path !== MONTH_TARGET) return;
      h.fs.onAfterModify = null;
      h.fs.deleteRaw(MONTH_TARGET);
    };
    const result = await h.service.commitAll({ trigger: "manual" });
    expect(result).toMatchObject({
      ok: false,
      reason: "conflict",
      conflict: { kind: "verify-failed", targetPath: MONTH_TARGET }
    });
    expect(h.fs.exists(MONTH_TARGET)).toBe(false);
    expect(h.fs.read(`${LOCAL_BASE}/targets.json`)).toBe(targetsBefore);
    expect(pendingDiskFiles(h)).toHaveLength(1);
    expect(h.service.getStatusSnapshot().pendingNotes).toBe(1);
  });

  it("returns verify-failed when an external rewrite lands after append and before read-back", async () => {
    const h = createHarness({ verifyDelayMs: 5 });
    await h.init();
    h.fs.writeRaw(MONTH_TARGET, "# 已有目标\n");
    await h.open(NOTE, "v1");
    await h.localEdit(NOTE, "v1 a");
    expect((await h.service.commitAll({ trigger: "manual" })).ok).toBe(true);
    const targetsBefore = h.fs.read(`${LOCAL_BASE}/targets.json`);
    await h.localEdit(NOTE, "v1 a b");
    const overwritten = "# Sync 回写版本\n\n无本批标记。\n";
    h.fs.onAfterModify = (path) => {
      if (path === MONTH_TARGET) h.fs.writeRaw(MONTH_TARGET, overwritten);
    };
    const result = await h.service.commitAll({ trigger: "manual" });
    h.fs.onAfterModify = null;
    expect(result).toMatchObject({
      ok: false,
      reason: "conflict",
      conflict: { kind: "verify-failed", targetPath: MONTH_TARGET }
    });
    expect(h.fs.read(MONTH_TARGET)).toBe(overwritten);
    expect(h.fs.read(`${LOCAL_BASE}/targets.json`)).toBe(targetsBefore);
    expect(pendingDiskFiles(h)).toHaveLength(1);
    expect(h.service.getStatusSnapshot().pendingNotes).toBe(1);
  });

  it("keeps every pending note and target state when read-back sees only part of a multi-line batch", async () => {
    const h = createHarness();
    await h.init();
    h.fs.writeRaw(MONTH_TARGET, "# 已有目标\n");
    await h.open("笔记/A.md", "A");
    await h.open("笔记/B.md", "B");
    await h.localEdit("笔记/A.md", "A+");
    await h.localEdit("笔记/B.md", "B+");
    h.fs.onAfterModify = (path) => {
      if (path !== MONTH_TARGET) return;
      h.fs.onAfterModify = null;
      const lines = h.fs.read(MONTH_TARGET).trimEnd().split("\n");
      // Sync merge drops the tail of the batch: only the first marker survives.
      h.fs.writeRaw(MONTH_TARGET, `${lines.slice(0, -1).join("\n")}\n`);
    };
    const result = await h.service.commitAll({ trigger: "manual" });
    expect(result).toMatchObject({
      ok: false,
      reason: "conflict",
      conflict: { kind: "verify-failed", targetPath: MONTH_TARGET }
    });
    expect(h.fs.read(MONTH_TARGET).split("\n").filter((line) => line.startsWith("- "))).toHaveLength(1);
    expect(countOccurrences(h.fs.read(MONTH_TARGET), "%% ncl:")).toBe(1);
    expect(pendingDiskFiles(h)).toHaveLength(2);
    expect(h.service.getStatusSnapshot()).toMatchObject({ pendingNotes: 2 });
    expect(h.fs.exists(`${LOCAL_BASE}/targets.json`)).toBe(false);
  });

  it("keeps sync auto-merge duplicates on read-back without deduplicating or dropping remote content", async () => {
    const h = createHarness();
    await h.init();
    h.fs.writeRaw(MONTH_TARGET, "# 已有目标\n");
    await h.open(NOTE, "v1");
    await h.localEdit(NOTE, "v1 a");
    expect((await h.service.commitAll({ trigger: "manual" })).ok).toBe(true);
    await h.localEdit(NOTE, "v1 a b");
    h.fs.onAfterModify = (path) => {
      if (path !== MONTH_TARGET) return;
      h.fs.onAfterModify = null;
      // Simulate a sync auto-merge landing after our append: it duplicates the
      // just-appended record line and adds remote text.
      const raw = h.fs.read(MONTH_TARGET);
      const lines = raw.trimEnd().split("\n");
      const last = lines[lines.length - 1] ?? "";
      h.fs.writeRaw(MONTH_TARGET, `${raw}${last}\n远端合并追加的内容。\n`);
    };
    const result = await h.service.commitAll({ trigger: "manual" });
    expect(result.ok).toBe(true);
    const target = h.fs.read(MONTH_TARGET);
    expect(target).toContain("远端合并追加的内容。");
    expect(target.trimEnd().split("\n").filter((line) => line.startsWith("- "))).toHaveLength(3);
    expect(countOccurrences(target, "%% ncl:")).toBe(3);
    expect(h.service.getStatusSnapshot()).toMatchObject({ pendingNotes: 0, conflict: null });
    expect(pendingDiskFiles(h)).toHaveLength(0);
    expect(targetHashOf(h)).toBe(hashText(target));
  });

  it("returns write-failed and keeps pending when the target disappears right before append", async () => {
    const h = createHarness();
    await h.init();
    h.fs.writeRaw(MONTH_TARGET, "# 已有目标\n");
    await h.open(NOTE, "v1");
    await h.localEdit(NOTE, "v1 a");
    expect((await h.service.commitAll({ trigger: "manual" })).ok).toBe(true);
    const targetsBefore = h.fs.read(`${LOCAL_BASE}/targets.json`);
    await h.localEdit(NOTE, "v1 a b");
    h.fs.onBeforeAppend = (path) => {
      if (path !== MONTH_TARGET) return;
      h.fs.onBeforeAppend = null;
      h.fs.deleteRaw(MONTH_TARGET);
    };
    const result = await h.service.commitAll({ trigger: "manual" });
    expect(result).toMatchObject({
      ok: false,
      reason: "conflict",
      conflict: { kind: "write-failed", targetPath: MONTH_TARGET }
    });
    expect(h.fs.exists(MONTH_TARGET)).toBe(false);
    expect(h.fs.read(`${LOCAL_BASE}/targets.json`)).toBe(targetsBefore);
    expect(pendingDiskFiles(h)).toHaveLength(1);
    expect(h.service.getStatusSnapshot().pendingNotes).toBe(1);
  });
});

describe("sync: first creation of a new target", () => {
  it("never overwrites a target that appears during create; retry appends and preserves both sides", async () => {
    const h = createHarness();
    await h.init();
    await h.open(NOTE, "v1");
    await h.localEdit(NOTE, "v1 a");
    const external = "# 设备 B 首次创建\n\n- 08:30 设备 B 的记录。\n";
    let injected = false;
    h.fs.onBeforeCreate = (path) => {
      if (path !== MONTH_TARGET || injected) return;
      injected = true;
      h.fs.writeRaw(MONTH_TARGET, external);
    };
    const failed = await h.service.commitAll({ trigger: "manual" });
    expect(failed).toMatchObject({
      ok: false,
      reason: "conflict",
      conflict: { kind: "target-unstable", targetPath: MONTH_TARGET }
    });
    expect(h.fs.read(MONTH_TARGET)).toBe(external);
    expect(pendingDiskFiles(h)).toHaveLength(1);
    expect(h.service.getStatusSnapshot().pendingNotes).toBe(1);
    expect(h.fs.exists(`${LOCAL_BASE}/targets.json`)).toBe(false);

    const retry = await h.service.commitAll({ trigger: "manual" });
    expect(retry.ok).toBe(true);
    if (!retry.ok) return;
    expect(retry.createdTarget).toBe(false);
    const target = h.fs.read(MONTH_TARGET);
    expect(target.startsWith(external)).toBe(true);
    expect(
      target.slice(external.length).startsWith("\n## 2026-12-25\n\n- 09:41 [[笔记/计划|计划]] · 改 2 字")
    ).toBe(true);
    expect(countOccurrences(target, "%% ncl:")).toBe(1);
    expect(pendingDiskFiles(h)).toHaveLength(0);
    expect(h.service.getStatusSnapshot()).toMatchObject({ pendingNotes: 0, conflict: null });
  });

  it("returns a retryable conflict when the target appears after the initial exists check", async () => {
    const h = createHarness();
    await h.init();
    await h.open(NOTE, "v1");
    await h.localEdit(NOTE, "v1 a");
    const external = "# 其他设备刚创建的当天记录\n";
    let createCalls = 0;
    const originalCreate = h.fs.vault.create;
    h.fs.vault.create = async (path: string, data: string) => {
      createCalls += 1;
      await originalCreate(path, data);
    };
    const originalCreateFolder = h.fs.vault.createFolder;
    h.fs.vault.createFolder = async (path: string) => {
      await originalCreateFolder(path);
      if (path === "变更记录") h.fs.writeRaw(MONTH_TARGET, external);
    };
    const result = await h.service.commitAll({ trigger: "manual" });
    expect(result).toMatchObject({
      ok: false,
      reason: "conflict",
      conflict: { kind: "target-unstable", targetPath: MONTH_TARGET }
    });
    expect(h.fs.read(MONTH_TARGET)).toBe(external);
    expect(pendingDiskFiles(h)).toHaveLength(1);
    expect(createCalls).toBe(0);
    expect(h.fs.exists(`${LOCAL_BASE}/targets.json`)).toBe(false);
  });

  it("appends to a target that already exists before the first commit instead of creating or overwriting it", async () => {
    const h = createHarness();
    await h.init();
    const external = "# 已有当天记录\n\n- 08:00 手写内容。\n";
    h.fs.writeRaw(MONTH_TARGET, external);
    await h.open(NOTE, "v1");
    await h.localEdit(NOTE, "v1 a");
    const result = await h.service.commitAll({ trigger: "manual" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.createdTarget).toBe(false);
    const target = h.fs.read(MONTH_TARGET);
    expect(target.startsWith(external)).toBe(true);
    expect(target.slice(external.length).startsWith("\n## 2026-12-25\n\n- 09:41 [[笔记/计划|计划]]")).toBe(true);
    expect(h.fs.appendCalls.filter((call) => call.path === MONTH_TARGET)).toHaveLength(1);
    expect(h.fs.modifyCalls).toHaveLength(0);
  });
});

describe("sync: automatic merge / external rewrite of the target", () => {
  it("blocks on target drift without altering the synced target; explicit merge appends without deduplicating", async () => {
    const h = createHarness();
    await h.init();
    await h.open(NOTE, "v1");
    await h.localEdit(NOTE, "v1 a");
    expect((await h.service.commitAll({ trigger: "manual" })).ok).toBe(true);
    const firstLine = h.fs.read(MONTH_TARGET);
    await h.localEdit(NOTE, "v1 a b");
    // Sync auto-merge result: a duplicated record line plus remote prose.
    const mergedRaw = `${firstLine}${firstLine}设备 B 同步合并后的手写内容。\n`;
    h.fs.writeRaw(MONTH_TARGET, mergedRaw);
    const conflict = await h.service.commitAll({ trigger: "manual" });
    expect(conflict).toMatchObject({
      ok: false,
      reason: "conflict",
      conflict: { kind: "target-drift" }
    });
    expect(h.fs.read(MONTH_TARGET)).toBe(mergedRaw);
    expect(pendingDiskFiles(h)).toHaveLength(1);
    expect(h.service.getConflict()?.kind).toBe("target-drift");

    const merged = await h.service.resolveConflict("merge");
    expect(merged.ok).toBe(true);
    if (!merged.ok) return;
    const target = h.fs.read(MONTH_TARGET);
    expect(target.startsWith(mergedRaw)).toBe(true);
    expect(countOccurrences(target, "%% ncl:")).toBe(3);
    expect(countOccurrences(target, "[[笔记/计划|计划]]")).toBe(3);
    expect(target.slice(mergedRaw.length).startsWith("- 09:41 [[笔记/计划|计划]] · 改 2 字")).toBe(
      true
    );
    expect(pendingDiskFiles(h)).toHaveLength(0);
    expect(targetHashOf(h)).toBe(hashText(target));
  });

  it("returns verify-failed and keeps pending when a newly created target is overwritten before read-back", async () => {
    const h = createHarness();
    await h.init();
    await h.open(NOTE, "v1");
    await h.localEdit(NOTE, "v1 a");
    const overwritten = "# Sync 覆盖新建目标\n";
    h.fs.onAfterCreate = (path) => {
      if (path !== MONTH_TARGET) return;
      h.fs.onAfterCreate = null;
      h.fs.writeRaw(MONTH_TARGET, overwritten);
    };
    const result = await h.service.commitAll({ trigger: "manual" });
    expect(result).toMatchObject({
      ok: false,
      reason: "conflict",
      conflict: { kind: "verify-failed", targetPath: MONTH_TARGET }
    });
    expect(h.fs.read(MONTH_TARGET)).toBe(overwritten);
    expect(pendingDiskFiles(h)).toHaveLength(1);
    expect(h.service.getStatusSnapshot().pendingNotes).toBe(1);
    expect(h.fs.exists(`${LOCAL_BASE}/targets.json`)).toBe(false);
  });
});

describe("sync: source note changed externally", () => {
  it("only resets the clean baseline for an external modify with no pending changes", async () => {
    const h = createHarness();
    await h.init();
    await h.open(NOTE, "v1\n");
    await h.externalWrite(NOTE, "设备 B 同步内容\n");
    expect(h.service.getStatusSnapshot().pendingNotes).toBe(0);
    expect(pendingDiskFiles(h)).toHaveLength(0);
    expect(h.fs.exists(MONTH_TARGET)).toBe(false);
    const commitNothing = await h.service.commitAll({ trigger: "manual" });
    expect(commitNothing).toMatchObject({ ok: false, reason: "nothing" });
    expect(h.fs.exists(MONTH_TARGET)).toBe(false);

    // A synced modify detected through the normal event path (no explicit flag)
    // is external when there has been no recent local editing activity.
    h.fs.writeRaw(NOTE, "设备 B 第二次同步覆盖\n");
    await h.service.capturePath(NOTE);
    expect(h.service.getStatusSnapshot().pendingNotes).toBe(0);
    expect(pendingDiskFiles(h)).toHaveLength(0);

    await h.localEdit(NOTE, "设备 B 第二次同步覆盖\n本地追加\n");
    const result = await h.service.commitAll({ trigger: "manual" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.stats.added).toBe("本地追加\n".length);
    const target = h.fs.read(MONTH_TARGET);
    expect(target).not.toContain("设备 B");
    expect(target).toContain("[[笔记/计划|计划]]");
  });

  it("seals captured local changes across repeated sync overwrites without losing pending", async () => {
    const h = createHarness();
    await h.init();
    await h.open(NOTE, "base\n");
    await h.localEdit(NOTE, "base\nlocal\n");
    h.advance(30_000);
    h.fs.writeRaw(NOTE, "remote one\n");
    await h.service.capturePath(NOTE, { external: true, at: h.now() });
    expect(h.service.getStatusSnapshot()).toMatchObject({
      pendingNotes: 1,
      pendingCharacters: "local\n".length
    });
    expect(pendingDiskFiles(h)).toHaveLength(1);
    h.advance(1000);
    h.fs.writeRaw(NOTE, "remote two\n");
    await h.service.capturePath(NOTE, { external: true, at: h.now() });
    expect(h.service.getStatusSnapshot()).toMatchObject({
      pendingNotes: 1,
      pendingCharacters: "local\n".length
    });
    expect(pendingDiskFiles(h)).toHaveLength(1);

    const result = await h.service.commitAll({ trigger: "manual" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.stats).toEqual({
      added: "local\n".length,
      removed: 0,
      modified: 0,
      total: "local\n".length
    });
    const target = h.fs.read(MONTH_TARGET);
    expect(target).toContain("[[笔记/计划|计划]]（同步前快照）");
    expect(target).not.toContain("remote");
    expect(target.split("\n").filter((line) => line.startsWith("- "))).toHaveLength(1);
    expect(countOccurrences(target, "## 2026-12-25")).toBe(1);
    expect(pendingDiskFiles(h)).toHaveLength(0);

    // Future local edits build on the last synced content, not the sealed snapshot.
    await h.localEdit(NOTE, "remote two\nnext local\n");
    const next = await h.service.commitAll({ trigger: "manual" });
    expect(next.ok).toBe(true);
    const afterNext = h.fs.read(MONTH_TARGET);
    const lines = afterNext.split("\n").filter((line) => line.startsWith("- "));
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain("改 11 字（+11 / -0 / ~0）");
    expect(lines[1]).not.toContain("同步前快照");
    expect(afterNext).not.toContain("remote two");
  });

  it("does not create pending for external delete of a clean note, but keeps pending as a sealed snapshot", async () => {
    const h = createHarness();
    await h.init();
    // Clean note deleted externally -> baseline dropped, no false pending.
    await h.open("笔记/外部删除.md", "v1");
    h.fs.deleteRaw("笔记/外部删除.md");
    await h.service.capturePath("笔记/外部删除.md", { external: true, at: h.now() });
    expect(h.service.getStatusSnapshot().pendingNotes).toBe(0);
    expect(pendingDiskFiles(h)).toHaveLength(0);
    expect(await h.service.commitAll({ trigger: "manual" })).toMatchObject({
      ok: false,
      reason: "nothing"
    });

    // Explicit external deletion also resets the baseline without pending.
    await h.open("笔记/外部删除2.md", "v1");
    h.fs.deleteRaw("笔记/外部删除2.md");
    await h.service.noteDeleted("笔记/外部删除2.md", { external: true });
    expect(h.service.getStatusSnapshot().pendingNotes).toBe(0);
    expect(pendingDiskFiles(h)).toHaveLength(0);

    // Baseline was really cleared: recreating the note starts a fresh baseline.
    await h.open("笔记/外部删除.md", "fresh");
    await h.localEdit("笔记/外部删除.md", "fresh!");
    const fresh = await h.service.commitAll({ trigger: "manual" });
    expect(fresh.ok).toBe(true);
    if (fresh.ok) expect(fresh.stats).toEqual({ added: 1, removed: 0, modified: 0, total: 1 });

    // Pending local changes are not lost when Sync deletes the source.
    await h.open("笔记/有本地改动.md", "base\n");
    await h.localEdit("笔记/有本地改动.md", "base\nlocal\n");
    h.advance(30_000);
    h.fs.deleteRaw("笔记/有本地改动.md");
    await h.service.capturePath("笔记/有本地改动.md", {
      external: true,
      at: h.now()
    });
    expect(h.service.getStatusSnapshot()).toMatchObject({
      pendingNotes: 1,
      pendingCharacters: "local\n".length
    });
    expect(pendingDiskFiles(h)).toHaveLength(1);
    const committed = await h.service.commitAll({ trigger: "manual" });
    expect(committed.ok).toBe(true);
    if (!committed.ok) return;
    expect(committed.stats).toEqual({
      added: "local\n".length,
      removed: 0,
      modified: 0,
      total: "local\n".length
    });
    const target = h.fs.read(MONTH_TARGET);
    expect(target).toContain("[[笔记/有本地改动|有本地改动]]（同步前快照）");
    expect(target).not.toContain("（已删除）");
    expect(pendingDiskFiles(h)).toHaveLength(0);
  });

  it("infers external deletion for pending notes without recent local edit, while explicit local deletion still records", async () => {
    const h = createHarness();
    await h.init();
    await h.open("笔记/推断外部删除.md", "base\n");
    await h.localEdit("笔记/推断外部删除.md", "base\nlocal\n");
    h.advance(30_000);
    h.fs.deleteRaw("笔记/推断外部删除.md");
    await h.service.noteDeleted("笔记/推断外部删除.md");
    expect(h.service.getStatusSnapshot()).toMatchObject({
      pendingNotes: 1,
      pendingCharacters: "local\n".length
    });
    const externalResult = await h.service.commitAll({ trigger: "manual" });
    expect(externalResult.ok).toBe(true);
    const afterExternal = h.fs.read(MONTH_TARGET);
    expect(afterExternal).toContain("[[笔记/推断外部删除|推断外部删除]]（同步前快照）");
    expect(afterExternal).not.toContain("（已删除）");

    // Existing local-deletion behaviour remains for explicitly local deletes.
    await h.open("笔记/本地删除.md", "四字内容");
    h.fs.deleteRaw("笔记/本地删除.md");
    await h.service.capturePath("笔记/本地删除.md", { external: false, at: h.now() });
    expect(h.service.getStatusSnapshot().pendingNotes).toBe(1);
    const localResult = await h.service.commitAll({ trigger: "manual" });
    expect(localResult.ok).toBe(true);
    if (!localResult.ok) return;
    expect(localResult.stats).toEqual({ added: 0, removed: 4, modified: 0, total: 4 });
    expect(h.fs.read(MONTH_TARGET)).toContain("~~[[笔记/本地删除|本地删除]]~~（已删除）");
  });

  it("migrates clean baselines and pending notes on external rename without false pending", async () => {
    const h = createHarness();
    await h.init();
    await h.open("笔记/旧.md", "base\n");
    h.fs.writeRaw("笔记/新.md", "base\n");
    h.fs.deleteRaw("笔记/旧.md");
    await h.service.noteRenamed("笔记/旧.md", "笔记/新.md");
    expect(h.service.getStatusSnapshot().pendingNotes).toBe(0);
    await h.localEdit("笔记/新.md", "base\nlocal\n");
    const result = await h.service.commitAll({ trigger: "manual" });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.stats.added).toBe("local\n".length);

    await h.open("笔记/改名前.md", "v1");
    await h.localEdit("笔记/改名前.md", "v1!");
    h.fs.writeRaw("笔记/改名后.md", "v1!");
    h.fs.deleteRaw("笔记/改名前.md");
    await h.service.noteRenamed("笔记/改名前.md", "笔记/改名后.md");
    expect(pendingDiskFiles(h)).toHaveLength(1);
    const committed = await h.service.commitAll({ trigger: "manual" });
    expect(committed.ok).toBe(true);
    const target = h.fs.read(MONTH_TARGET);
    expect(target).toContain("[[笔记/改名后|改名后]]");
    expect(target).not.toContain("改名前");
  });
});

describe("sync: conflict copies are read-only", () => {
  const PLUGIN_COPY = "变更记录/2026-12.冲突副本-20261225-083000.md";
  const SYNC_COPY = "变更记录/2026-12.sync-conflict-20261225-083000.md";

  it("never cleans, rewrites, tracks, or auto-merges conflict copies; merge refuses copy files", async () => {
    const h = createHarness();
    await h.init();
    await h.open(NOTE, "v1");
    await h.localEdit(NOTE, "v1 a");
    expect((await h.service.commitAll({ trigger: "manual" })).ok).toBe(true);
    const duplicateRecords = `${h.fs.read(MONTH_TARGET)}${h.fs.read(MONTH_TARGET)}`;
    h.fs.writeRaw(PLUGIN_COPY, duplicateRecords);
    h.fs.writeRaw(SYNC_COPY, duplicateRecords);
    const before = {
      target: h.fs.read(MONTH_TARGET),
      plugin: h.fs.read(PLUGIN_COPY),
      sync: h.fs.read(SYNC_COPY)
    };

    await h.localEdit(NOTE, "v1 a b");
    expect(await h.service.discardPending([NOTE])).toEqual({
      removed: 1,
      removedPaths: [NOTE]
    });
    expect(h.fs.read(MONTH_TARGET)).toBe(before.target);
    expect(h.fs.read(PLUGIN_COPY)).toBe(before.plugin);
    expect(h.fs.read(SYNC_COPY)).toBe(before.sync);

    await h.localEdit(NOTE, "v1 a b c");
    expect(await h.service.discardAllPending()).toEqual({ removed: 1 });
    expect(h.fs.read(MONTH_TARGET)).toBe(before.target);
    expect(h.fs.read(PLUGIN_COPY)).toBe(before.plugin);
    expect(h.fs.read(SYNC_COPY)).toBe(before.sync);

    // A normal commit with copies present only appends to the main target.
    await h.localEdit(NOTE, "v1 a b c d");
    const normal = await h.service.commitAll({ trigger: "manual" });
    expect(normal.ok).toBe(true);
    expect(h.fs.read(PLUGIN_COPY)).toBe(before.plugin);
    expect(h.fs.read(SYNC_COPY)).toBe(before.sync);
    expect(Object.keys(JSON.parse(h.fs.read(`${LOCAL_BASE}/targets.json`)))).toEqual([
      MONTH_TARGET
    ]);

    // Record-root conflict copies are excluded from source tracking.
    const externallyUpdated = `${duplicateRecords}外部同步更新\n`;
    h.fs.writeRaw(SYNC_COPY, externallyUpdated);
    expect(await h.service.capturePath(SYNC_COPY, { external: true, at: h.now() })).toBe(
      false
    );
    await h.service.noteCreated(SYNC_COPY, externallyUpdated);
    expect(h.service.getStatusSnapshot().pendingNotes).toBe(0);
    expect(pendingDiskFiles(h)).toHaveLength(0);
    expect(h.fs.read(SYNC_COPY)).toBe(externallyUpdated);

    // Explicit merge refuses both kinds of copy and leaves bytes identical.
    expect(await h.service.mergeCurrentRecordFile(PLUGIN_COPY)).toMatchObject({
      ok: false,
      reason: "error"
    });
    expect(await h.service.mergeCurrentRecordFile(SYNC_COPY)).toMatchObject({
      ok: false,
      reason: "error"
    });
    expect(h.fs.read(PLUGIN_COPY)).toBe(before.plugin);
    expect(h.fs.read(SYNC_COPY)).toBe(externallyUpdated);
  });

  it("writes a new conflict copy without overwriting an existing plugin copy or a sync conflict file", async () => {
    const h = createHarness();
    await h.init();
    h.fs.writeRaw(MONTH_TARGET, "# 已有目标\n");
    await h.open(NOTE, "v1");
    await h.localEdit(NOTE, "v1 a");
    expect((await h.service.commitAll({ trigger: "manual" })).ok).toBe(true);
    await h.localEdit(NOTE, "v1 a b");
    const copyStamp = h.now();
    const baseCopyPath = resolveConflictCopyPath(MONTH_TARGET, copyStamp);
    const syncCopyPath = "变更记录/2026-12.sync-conflict-20261225-094100.md";
    h.fs.writeRaw(baseCopyPath, "已有插件副本，不能被覆盖\n");
    h.fs.writeRaw(syncCopyPath, "Sync 冲突副本\n");
    const externalTarget = "# 外部改写后的目标\n";
    h.fs.writeRaw(MONTH_TARGET, externalTarget);
    expect(await h.service.commitAll({ trigger: "manual" })).toMatchObject({
      ok: false,
      reason: "conflict",
      conflict: { kind: "target-drift" }
    });

    const copied = await h.service.resolveConflict("copy");
    expect(copied.ok).toBe(true);
    if (!copied.ok) return;
    expect(copied.resolution).toBe("copy");
    expect(copied.writePath).not.toBe(baseCopyPath);
    expect(copied.writePath).toBe(
      "变更记录/2026-12.冲突副本-20261225-094100-2.md"
    );
    expect(h.fs.read(baseCopyPath)).toBe("已有插件副本，不能被覆盖\n");
    expect(h.fs.read(syncCopyPath)).toBe("Sync 冲突副本\n");
    expect(h.fs.read(MONTH_TARGET)).toBe(externalTarget);
    expect(h.fs.read(copied.writePath)).toContain("# Record My Learning · 冲突副本");
    expect(h.fs.read(copied.writePath)).toContain("[[笔记/计划|计划]]");
    expect(h.fs.read(copied.writePath)).toContain("\n\n## 2026-12-25\n\n- 09:41 [[笔记/计划|计划]]");
    expect(countOccurrences(h.fs.read(copied.writePath), "## ")).toBe(1);
    expect(pendingDiskFiles(h)).toHaveLength(0);
    expect(h.service.getStatusSnapshot()).toMatchObject({ pendingNotes: 0, conflict: null });
    expect(Object.keys(JSON.parse(h.fs.read(`${LOCAL_BASE}/targets.json`)))).toEqual([
      MONTH_TARGET
    ]);
    expect(targetHashOf(h)).toBe(hashText(externalTarget));
  });
});
