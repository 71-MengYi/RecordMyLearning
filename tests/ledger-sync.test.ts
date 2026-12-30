import { describe, expect, it } from "vitest";
import {
  appendRecordsToStore,
  decodeRecordStore,
  encodeRecordStore,
  type StoredRecord
} from "../src/core/record-store";
import { createHarness } from "./helpers";

const NOTE = "笔记/计划.md";
const STORE = "变更记录/2026-12.ncl.json.gz";

function external(commitId: string): StoredRecord {
  return {
    id: `${commitId}:0`,
    markerId: commitId,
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
    stats: { added: 3, removed: 0, modified: 0, total: 3 },
    style: { showWordCount: true, showRatioBar: false }
  };
}

async function prepared() {
  const h = createHarness({ startAt: new Date(2026, 11, 25, 9, 41, 0).getTime() });
  await h.init();
  h.fs.dirs.add("变更记录");
  return h;
}

async function addPending(h: Awaited<ReturnType<typeof prepared>>, content: string) {
  if (!h.fs.exists(NOTE)) {
    await h.open(NOTE, "基线");
    await h.localEdit(NOTE, content);
  } else {
    await h.open(NOTE, h.fs.read(NOTE));
    await h.localEdit(NOTE, content);
  }
}

describe("compressed store sync safety", () => {
  it("appends to an existing store and keeps external records", async () => {
    const h = await prepared();
    const externalDoc = appendRecordsToStore(null, "2026-12", [external("remote")], 1);
    h.fs.writeBytes(STORE, encodeRecordStore(externalDoc));
    await addPending(h, "新内容");
    const result = await h.service.commitAll({ trigger: "manual" });
    expect(result.ok).toBe(true);
    const doc = decodeRecordStore(h.fs.readBytes(STORE), "2026-12");
    expect(doc.records).toHaveLength(2);
    expect(doc.records.some((item) => item.markerId === "remote")).toBe(true);
    expect(result.ok && result.createdTarget).toBe(false);
  });

  it("never overwrites a target that appears during first create", async () => {
    const h = await prepared();
    h.fs.onBeforeCreate = (path) => {
      if (path !== STORE) return;
      h.fs.onBeforeCreate = null;
      const doc = appendRecordsToStore(null, "2026-12", [external("race")], 1);
      h.fs.writeBytes(STORE, encodeRecordStore(doc));
    };
    await addPending(h, "新内容");
    const result = await h.service.commitAll({ trigger: "manual" });
    expect(result).toMatchObject({ ok: false, reason: "conflict" });
    expect(h.service.getPendingSnapshot()).toHaveLength(1);
    const doc = decodeRecordStore(h.fs.readBytes(STORE), "2026-12");
    expect(doc.records).toHaveLength(1);
    expect(doc.records[0]?.markerId).toBe("race");
    const merged = await h.service.resolveConflict("merge");
    expect(merged.ok).toBe(true);
    expect(decodeRecordStore(h.fs.readBytes(STORE), "2026-12").records).toHaveLength(2);
  });

  it("keeps pending when the write fails, then succeeds on retry", async () => {
    const h = await prepared();
    await addPending(h, "第一次");
    h.fs.failNextCreate = new Error("磁盘写入失败");
    const failed = await h.service.commitAll({ trigger: "manual" });
    expect(failed).toMatchObject({ ok: false, reason: "conflict" });
    expect(h.service.getPendingSnapshot()).toHaveLength(1);
    const retry = await h.service.commitAll({ trigger: "manual" });
    expect(retry.ok).toBe(true);
    expect(decodeRecordStore(h.fs.readBytes(STORE), "2026-12").records).toHaveLength(1);
  });

  it("detects a post-write overwrite during read-back verification", async () => {
    const h = await prepared();
    h.fs.onAfterModify = (path) => {
      if (path !== STORE) return;
      h.fs.onAfterModify = null;
      const foreign = appendRecordsToStore(null, "2026-12", [external("other")], 5);
      h.fs.writeBytes(STORE, encodeRecordStore(foreign));
    };
    await addPending(h, "第一次");
    expect((await h.service.commitAll({ trigger: "manual" })).ok).toBe(true);
    await addPending(h, "第二次内容");
    const result = await h.service.commitAll({ trigger: "manual" });
    expect(result).toMatchObject({ ok: false, reason: "conflict" });
    if (!result.ok && result.reason === "conflict") {
      expect(result.conflict?.kind).toBe("verify-failed");
    }
    expect(h.service.getPendingSnapshot()).toHaveLength(1);
  });

  it("detects target drift before write and merge resolves it", async () => {
    const h = await prepared();
    await addPending(h, "第一次");
    expect((await h.service.commitAll({ trigger: "manual" })).ok).toBe(true);
    const current = decodeRecordStore(h.fs.readBytes(STORE), "2026-12");
    h.fs.writeBytes(
      STORE,
      encodeRecordStore(appendRecordsToStore(current, "2026-12", [external("remote")], 2))
    );
    await addPending(h, "第二次内容");
    const drift = await h.service.commitAll({ trigger: "manual" });
    expect(drift).toMatchObject({ ok: false, reason: "conflict" });
    if (!drift.ok && drift.reason === "conflict") {
      expect(drift.conflict?.kind).toBe("target-drift");
    }
    const merged = await h.service.resolveConflict("merge");
    expect(merged.ok).toBe(true);
    const doc = decodeRecordStore(h.fs.readBytes(STORE), "2026-12");
    expect(doc.records.some((item) => item.markerId === "remote")).toBe(true);
    expect(doc.records.length).toBe(3);
  });

  it("does not overwrite existing conflict copies and ignores conflict-copy stores in tracking", async () => {
    const h = await prepared();
    await addPending(h, "第一次");
    expect((await h.service.commitAll({ trigger: "manual" })).ok).toBe(true);
    const existingCopy = "变更记录/2026-12.冲突副本-20261225-094100.ncl.json.gz";
    h.fs.writeBytes(existingCopy, encodeRecordStore(appendRecordsToStore(null, "2026-12", [external("oldcopy")], 1)));
    const current = decodeRecordStore(h.fs.readBytes(STORE), "2026-12");
    h.fs.writeBytes(
      STORE,
      encodeRecordStore(appendRecordsToStore(current, "2026-12", [external("remote")], 2))
    );
    await addPending(h, "第二次内容");
    expect((await h.service.commitAll({ trigger: "manual" })).ok).toBe(false);
    const copied = await h.service.resolveConflict("copy");
    expect(copied.ok).toBe(true);
    if (!copied.ok) return;
    expect(copied.writePath).not.toBe(existingCopy);
    expect(copied.writePath).toMatch(/-2\.ncl\.json\.gz$/);
    expect(h.service.getPendingSnapshot()).toHaveLength(0);
    // The conflict copy is not tracked as a source note and remains untouched.
    expect(h.fs.bytesFiles.has(existingCopy)).toBe(true);
  });
});
