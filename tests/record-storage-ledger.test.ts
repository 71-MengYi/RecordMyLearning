import { describe, expect, it } from "vitest";
import { createHarness } from "./helpers";
import {
  appendRecordsToStore,
  decodeRecordStore,
  encodeRecordStore,
  type StoredRecord
} from "../src/core/record-store";

const ROOT = "变更记录";
const STORE = "变更记录/2026-12.ncl.json.gz";
const LEGACY = "变更记录/2026-12.md";

function externalRecord(commitId: string): StoredRecord {
  return {
    id: `${commitId}:0`,
    markerId: commitId,
    markerIndex: 0,
    createdAt: new Date(2026, 11, 25, 9, 0, 0).getTime(),
    dayKey: "2026-12-25",
    sourcePath: "外部笔记.md",
    sourceName: "外部笔记",
    timeStart: "09:00",
    timeEnd: "09:00",
    merged: false,
    deleted: false,
    sealedMode: "none",
    stats: { added: 3, removed: 0, modified: 0, total: 3 },
    style: { showWordCount: true, showRatioBar: true }
  };
}

describe("compressed JSON ledger storage", () => {
  it("creates and appends monthly gzip JSON stores", async () => {
    const h = createHarness({ startAt: new Date(2026, 11, 25, 9, 41, 0).getTime() });
    await h.init();
    await h.open("笔记/计划.md", "旧内容");
    await h.localEdit("笔记/计划.md", "旧内容加一");
    const first = await h.service.commitAll({ trigger: "manual" });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.targetPath).toBe(STORE);
    expect(h.fs.exists(LEGACY)).toBe(false);
    expect(h.fs.exists(STORE)).toBe(true);
    const doc1 = decodeRecordStore(h.fs.readBytes(STORE), "2026-12");
    expect(doc1.records).toHaveLength(1);
    expect(doc1.records[0]).toMatchObject({
      sourcePath: "笔记/计划.md",
      sourceName: "计划",
      dayKey: "2026-12-25",
      timeStart: "09:41"
    });
    await h.open("笔记/计划.md", "旧内容加一");
    await h.localEdit("笔记/计划.md", "旧内容加一再加一");
    h.setNow(new Date(2026, 11, 25, 10, 0, 0).getTime());
    const second = await h.service.commitAll({ trigger: "manual" });
    expect(second.ok).toBe(true);
    const doc2 = decodeRecordStore(h.fs.readBytes(STORE), "2026-12");
    expect(doc2.records).toHaveLength(2);
    expect(doc2.records[0]?.dayKey).toBe("2026-12-25");
  });

  it("creates a new store when the commit month rolls over", async () => {
    const h = createHarness({ startAt: new Date(2026, 11, 31, 23, 50, 0).getTime() });
    await h.init();
    await h.open("笔记/计划.md", "a");
    await h.localEdit("笔记/计划.md", "ab");
    expect((await h.service.commitAll({ trigger: "manual" })).ok).toBe(true);
    await h.open("笔记/计划.md", "ab");
    await h.localEdit("笔记/计划.md", "abc");
    h.setNow(new Date(2027, 0, 1, 0, 10, 0).getTime());
    const second = await h.service.commitAll({ trigger: "manual" });
    expect(second.ok).toBe(true);
    expect(h.fs.exists("变更记录/2026-12.ncl.json.gz")).toBe(true);
    expect(h.fs.exists("变更记录/2027-01.ncl.json.gz")).toBe(true);
  });

  it("blocks on external store drift and merges records without loss", async () => {
    const h = createHarness({ startAt: new Date(2026, 11, 25, 9, 41, 0).getTime() });
    await h.init();
    await h.open("笔记/计划.md", "a");
    await h.localEdit("笔记/计划.md", "ab");
    expect((await h.service.commitAll({ trigger: "manual" })).ok).toBe(true);

    const current = decodeRecordStore(h.fs.readBytes(STORE), "2026-12");
    const external = externalRecord("remote1");
    const changed = appendRecordsToStore(current, "2026-12", [external], 100);
    h.fs.writeBytes(STORE, encodeRecordStore(changed));

    await h.open("笔记/计划.md", "ab");
    await h.localEdit("笔记/计划.md", "abc");
    const conflict = await h.service.commitAll({ trigger: "manual" });
    expect(conflict).toMatchObject({ ok: false, reason: "conflict" });
    if (conflict.ok || conflict.reason !== "conflict") return;
    expect(conflict.conflict?.kind).toBe("target-drift");
    expect(h.service.getPendingSnapshot()).toHaveLength(1);

    const merged = await h.service.resolveConflict("merge");
    expect(merged.ok).toBe(true);
    const finalDoc = decodeRecordStore(h.fs.readBytes(STORE), "2026-12");
    expect(finalDoc.records).toHaveLength(3);
    expect(finalDoc.records.some((item) => item.markerId === "remote1")).toBe(true);
    expect(h.service.getPendingSnapshot()).toHaveLength(0);
  });

  it("saves a separate compressed conflict copy without touching the target", async () => {
    const h = createHarness({ startAt: new Date(2026, 11, 25, 9, 41, 0).getTime() });
    await h.init();
    await h.open("笔记/计划.md", "a");
    await h.localEdit("笔记/计划.md", "ab");
    expect((await h.service.commitAll({ trigger: "manual" })).ok).toBe(true);
    const before = h.fs.readBytes(STORE);
    const current = decodeRecordStore(before, "2026-12");
    h.fs.writeBytes(
      STORE,
      encodeRecordStore(appendRecordsToStore(current, "2026-12", [externalRecord("remote2")], 100))
    );
    const drifted = h.fs.readBytes(STORE);
    await h.open("笔记/计划.md", "ab");
    await h.localEdit("笔记/计划.md", "abc");
    const conflict = await h.service.commitAll({ trigger: "manual" });
    expect(conflict.ok).toBe(false);
    const copied = await h.service.resolveConflict("copy");
    expect(copied.ok).toBe(true);
    if (!copied.ok) return;
    expect(copied.writePath).toMatch(/\.冲突副本-.*\.ncl\.json\.gz$/);
    expect(h.fs.readBytes(STORE)).toEqual(drifted);
    const copyDoc = decodeRecordStore(h.fs.readBytes(copied.writePath), "2026-12");
    expect(copyDoc.records).toHaveLength(1);
  });

  it("refuses to overwrite a corrupt store and keeps pending", async () => {
    const h = createHarness({ startAt: new Date(2026, 11, 25, 9, 41, 0).getTime() });
    await h.init();
    h.fs.mkdirp(ROOT);
    h.fs.writeBytes(STORE, new Uint8Array([1, 2, 3, 4]));
    await h.open("笔记/计划.md", "a");
    await h.localEdit("笔记/计划.md", "ab");
    const result = await h.service.commitAll({ trigger: "manual" });
    expect(result).toMatchObject({ ok: false, reason: "conflict" });
    expect(h.fs.readBytes(STORE)).toEqual(new Uint8Array([1, 2, 3, 4]));
    expect(h.service.getPendingSnapshot()).toHaveLength(1);
  });

  it("updates source references in stores on note and folder rename", async () => {
    const h = createHarness({ startAt: new Date(2026, 11, 25, 9, 41, 0).getTime() });
    await h.init();
    await h.open("笔记/计划.md", "a");
    await h.localEdit("笔记/计划.md", "ab");
    expect((await h.service.commitAll({ trigger: "manual" })).ok).toBe(true);
    await h.service.noteRenamed("笔记/计划.md", "档案/新计划.md");
    let doc = decodeRecordStore(h.fs.readBytes(STORE), "2026-12");
    expect(doc.records[0]).toMatchObject({
      sourcePath: "档案/新计划.md",
      sourceName: "新计划"
    });
    await h.service.folderRenamed("档案", "归档");
    doc = decodeRecordStore(h.fs.readBytes(STORE), "2026-12");
    expect(doc.records[0]?.sourcePath).toBe("归档/新计划.md");
  });

  it("migrates legacy monthly Markdown into a store and archives the original", async () => {
    const h = createHarness({ startAt: new Date(2026, 11, 25, 9, 41, 0).getTime() });
    await h.init();
    const legacy = [
      "## 2026-12-25",
      "",
      "- 09:41 [[笔记/计划|计划]] · 改 14 字（+14 / -0 / ~0） · 🟨0.0% 🟩100.0% 🟥0.0% · 理解了计划。 %% ncl:legacy1:0 %%",
      "",
      "手写备注保留在归档里",
      ""
    ].join("\n");
    h.fs.writeRaw(LEGACY, legacy);
    const result = await h.service.migrateLegacyRecords();
    expect(result.migratedMonths).toBe(1);
    expect(h.fs.exists(LEGACY)).toBe(false);
    expect(h.fs.exists(STORE)).toBe(true);
    expect(h.fs.read("变更记录/legacy/2026-12.md.bak")).toBe(legacy);
    const doc = decodeRecordStore(h.fs.readBytes(STORE), "2026-12");
    expect(doc.records).toHaveLength(1);
    expect(doc.records[0]?.markerId).toBe("legacy1");
    const again = await h.service.migrateLegacyRecords();
    expect(again.migratedMonths).toBe(0);
    expect(decodeRecordStore(h.fs.readBytes(STORE), "2026-12").records).toHaveLength(1);
  });

  it("deletes only the selected record and refreshes the target hash for later commits", async () => {
    const h = createHarness({ startAt: new Date(2026, 11, 25, 9, 41, 0).getTime() });
    await h.init();
    await h.open("笔记/计划.md", "a");
    await h.localEdit("笔记/计划.md", "ab");
    expect((await h.service.commitAll({ trigger: "manual" })).ok).toBe(true);
    const firstId = decodeRecordStore(h.fs.readBytes(STORE), "2026-12").records[0]!.id;
    await h.open("笔记/计划.md", "ab");
    h.setNow(new Date(2026, 11, 25, 10, 0, 0).getTime());
    await h.localEdit("笔记/计划.md", "abc");
    expect((await h.service.commitAll({ trigger: "manual" })).ok).toBe(true);
    const before = decodeRecordStore(h.fs.readBytes(STORE), "2026-12");
    expect(before.records).toHaveLength(2);
    const keptId = before.records.find((record) => record.id !== firstId)!.id;

    const removed = await h.service.deleteRecord(STORE, firstId);
    expect(removed).toEqual({ ok: true, targetPath: STORE, removedId: firstId });
    const after = decodeRecordStore(h.fs.readBytes(STORE), "2026-12");
    expect(after.records.map((record) => record.id)).toEqual([keptId]);
    expect(after.updatedAt).toBeGreaterThanOrEqual(before.updatedAt);

    await h.open("笔记/计划.md", "abc");
    await h.localEdit("笔记/计划.md", "abcd");
    const third = await h.service.commitAll({ trigger: "manual" });
    expect(third.ok).toBe(true);
    const finalDoc = decodeRecordStore(h.fs.readBytes(STORE), "2026-12");
    expect(finalDoc.records).toHaveLength(2);
    expect(finalDoc.records.some((record) => record.id === firstId)).toBe(false);
    expect(finalDoc.records.some((record) => record.id === keptId)).toBe(true);
  });

  it("keeps a valid empty monthly store when the last record is deleted", async () => {
    const h = createHarness({ startAt: new Date(2026, 11, 25, 9, 41, 0).getTime() });
    await h.init();
    await h.open("笔记/计划.md", "a");
    await h.localEdit("笔记/计划.md", "ab");
    expect((await h.service.commitAll({ trigger: "manual" })).ok).toBe(true);
    const onlyId = decodeRecordStore(h.fs.readBytes(STORE), "2026-12").records[0]!.id;
    expect(await h.service.deleteRecord(STORE, onlyId)).toMatchObject({ ok: true });
    expect(h.fs.exists(STORE)).toBe(true);
    const empty = decodeRecordStore(h.fs.readBytes(STORE), "2026-12");
    expect(empty.records).toEqual([]);

    await h.open("笔记/计划.md", "ab");
    await h.localEdit("笔记/计划.md", "abc");
    expect((await h.service.commitAll({ trigger: "manual" })).ok).toBe(true);
    expect(decodeRecordStore(h.fs.readBytes(STORE), "2026-12").records).toHaveLength(1);
  });

  it("preserves records written externally after the view was loaded", async () => {
    const h = createHarness({ startAt: new Date(2026, 11, 25, 9, 41, 0).getTime() });
    await h.init();
    await h.open("笔记/计划.md", "a");
    await h.localEdit("笔记/计划.md", "ab");
    expect((await h.service.commitAll({ trigger: "manual" })).ok).toBe(true);
    const current = decodeRecordStore(h.fs.readBytes(STORE), "2026-12");
    const localId = current.records[0]!.id;
    h.fs.writeBytes(
      STORE,
      encodeRecordStore(appendRecordsToStore(current, "2026-12", [externalRecord("remote3")], 100))
    );

    const removed = await h.service.deleteRecord(STORE, localId);
    expect(removed.ok).toBe(true);
    const doc = decodeRecordStore(h.fs.readBytes(STORE), "2026-12");
    expect(doc.records.map((record) => record.id)).toEqual(["remote3:0"]);
  });

  it("rejects invalid paths, missing records, corrupt stores and failed writes without changing bytes", async () => {
    const h = createHarness({ startAt: new Date(2026, 11, 25, 9, 41, 0).getTime() });
    await h.init();
    await h.open("笔记/计划.md", "a");
    await h.localEdit("笔记/计划.md", "ab");
    expect((await h.service.commitAll({ trigger: "manual" })).ok).toBe(true);
    const recordId = decodeRecordStore(h.fs.readBytes(STORE), "2026-12").records[0]!.id;
    const original = h.fs.readBytes(STORE);

    expect(
      await h.service.deleteRecord("其他目录/2026-12.ncl.json.gz", recordId)
    ).toMatchObject({ ok: false, reason: "invalid-path" });
    expect(
      await h.service.deleteRecord("变更记录/2026-12.md", recordId)
    ).toMatchObject({ ok: false, reason: "invalid-path" });
    expect(
      await h.service.deleteRecord("变更记录/2026-12.冲突副本-1.ncl.json.gz", recordId)
    ).toMatchObject({ ok: false, reason: "invalid-path" });
    expect(await h.service.deleteRecord(STORE, "missing:0")).toMatchObject({
      ok: false,
      reason: "not-found"
    });
    expect(await h.service.deleteRecord(STORE, "")).toMatchObject({
      ok: false,
      reason: "invalid-path"
    });
    expect(h.fs.readBytes(STORE)).toEqual(original);

    h.fs.failNextModify = new Error("disk full");
    expect(await h.service.deleteRecord(STORE, recordId)).toMatchObject({
      ok: false,
      reason: "write-failed"
    });
    expect(h.fs.readBytes(STORE)).toEqual(original);

    h.fs.writeBytes(STORE, new Uint8Array([1, 2, 3, 4]));
    expect(await h.service.deleteRecord(STORE, recordId)).toMatchObject({
      ok: false,
      reason: "unreadable"
    });
    expect(h.fs.readBytes(STORE)).toEqual(new Uint8Array([1, 2, 3, 4]));
  });
});
