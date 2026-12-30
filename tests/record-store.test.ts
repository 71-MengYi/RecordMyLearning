import { describe, expect, it } from "vitest";
import { gzipSync, strToU8 } from "fflate";
import { buildLegacyRecordStore } from "../src/core/record-migrate";
import { renderStoredMonthMarkdown } from "../src/core/record-export";
import { parseHistoryStore, buildRecordTimeline } from "../src/core/record-history";
import {
  appendRecordsToStore,
  decodeRecordStore,
  encodeRecordStore,
  mergeRecordStores,
  renameSourceReferences,
  type RecordStoreDocument,
  type StoredRecord
} from "../src/core/record-store";

function record(overrides: Partial<StoredRecord> = {}): StoredRecord {
  return {
    id: "commit1:0",
    markerId: "commit1",
    markerIndex: 0,
    createdAt: new Date(2026, 11, 25, 9, 41, 0).getTime(),
    dayKey: "2026-12-25",
    sourcePath: "笔记/计划.md",
    sourceName: "计划",
    timeStart: "09:41",
    timeEnd: "09:41",
    merged: false,
    deleted: false,
    sealedMode: "none",
    stats: { added: 14, removed: 0, modified: 0, total: 14 },
    style: { showWordCount: true, showRatioBar: true },
    ...overrides
  };
}

function doc(records: StoredRecord[], month = "2026-12"): RecordStoreDocument {
  return {
    format: "record-my-learning-store",
    schemaVersion: 1,
    kind: "month-records",
    month,
    updatedAt: 1,
    records
  };
}

describe("record store codec", () => {
  it("round-trips gzip JSON and encodes deterministically", () => {
    const input = doc([
      record({
        summary: { source: "ai", text: "理解了计划。" }
      })
    ]);
    const a = encodeRecordStore(input);
    const b = encodeRecordStore(input);
    expect(a).toEqual(b);
    expect(decodeRecordStore(a, "2026-12")).toEqual(input);
  });

  it("rejects corrupt, wrong-version and wrong-month data", () => {
    const bytes = encodeRecordStore(doc([record()]));
    expect(() => decodeRecordStore(bytes.slice(0, 5), "2026-12")).toThrow();
    expect(() => decodeRecordStore(bytes, "2026-11")).toThrow(/月份不匹配/);
    const wrongVersion = gzipSync(
      strToU8(JSON.stringify({ ...doc([record()]), schemaVersion: 99 })),
      { mtime: 0 }
    );
    expect(() => decodeRecordStore(wrongVersion, "2026-12")).toThrow(/版本/);
  });

  it("rejects duplicate record ids and invalid fields", () => {
    expect(() => encodeRecordStore(doc([record(), record()]))).toThrow(/重复 id/);
    expect(() => encodeRecordStore(doc([record({ timeStart: "25:00" })]))).toThrow();
  });
});

describe("record store merge and rename", () => {
  it("deduplicates identical ids and preserves conflicting records", () => {
    const a = record();
    const b = record({ id: "commit1:0", sourceName: "另一个名称" });
    const merged = mergeRecordStores("2026-12", [doc([a]), doc([b])], 123);
    expect(merged.records).toHaveLength(2);
    expect(merged.records.some((item) => item.id === a.id)).toBe(true);
    expect(merged.records.some((item) => item.id !== a.id)).toBe(true);
    expect(merged.records.map((item) => item.sourceName)).toContain("另一个名称");
  });

  it("appends without duplicating an already written commit", () => {
    const first = record();
    const base = appendRecordsToStore(null, "2026-12", [first], 10);
    const again = appendRecordsToStore(base, "2026-12", [first], 20);
    expect(again.records).toHaveLength(1);
    expect(again.updatedAt).toBe(20);
  });

  it("follows file and folder renames in stored source references", () => {
    const base = doc([
      record({ sourcePath: "笔记/计划.md", sourceName: "计划" }),
      record({ id: "c2:0", markerId: "c2", sourcePath: "其他.md", sourceName: "其他" })
    ]);
    const fileRenamed = renameSourceReferences(base, "笔记/计划.md", "档案/新计划.md", false);
    expect(fileRenamed.changed).toBe(true);
    expect(fileRenamed.doc.records[0]).toMatchObject({
      sourcePath: "档案/新计划.md",
      sourceName: "新计划"
    });
    expect(fileRenamed.doc.records[1]).toMatchObject({ sourcePath: "其他.md" });
    const folderRenamed = renameSourceReferences(
      fileRenamed.doc,
      "档案",
      "归档",
      true
    );
    expect(folderRenamed.doc.records[0]?.sourcePath).toBe("归档/新计划.md");
  });
});

describe("legacy migration and Markdown export", () => {
  const legacy = [
    "## 2026-12-25",
    "",
    "- 09:41 [[笔记/计划|计划]] · 改 14 字（+14 / -0 / ~0） · 🟨0.0% 🟩100.0% 🟥0.0% · 理解了计划。 %% ncl:commit1:0 %%",
    "- 10:05 [[笔记/计划|计划]]（同步前快照） · 改 2 字（+0 / -2 / ~0） · 本地回退（未配置 AI）：删除了旧内容。 %% ncl:commit2:0 %%",
    "",
    "## 2026-12-26",
    "",
    "- 08:00 [[其他]] · 改 1 字（+1 / -0 / ~0） %% ncl:commit3:0 %%"
  ].join("\n");

  it("migrates recognised records with day keys and summaries", () => {
    const migrated = buildLegacyRecordStore("2026-12", legacy, 100);
    expect(migrated).not.toBeNull();
    expect(migrated?.records).toHaveLength(3);
    expect(migrated?.records[0]).toMatchObject({
      dayKey: "2026-12-25",
      timeStart: "09:41",
      sourceName: "计划",
      markerId: "commit1",
      style: { showWordCount: true, showRatioBar: true }
    });
    expect(migrated?.records[0]?.summary).toEqual({ source: "ai", text: "理解了计划。" });
    expect(migrated?.records[1]?.sealedMode).toBe("all");
    expect(migrated?.records[1]?.summary?.source).toBe("local");
    expect(migrated?.records[2]?.dayKey).toBe("2026-12-26");
  });

  it("exports the same Markdown structure grouped by day", () => {
    const migrated = buildLegacyRecordStore("2026-12", legacy, 100);
    const markdown = renderStoredMonthMarkdown("2026-12", migrated?.records ?? []);
    expect(markdown).toContain("## 2026-12-25\n\n- 09:41 [[笔记/计划|计划]] · 改 14 字");
    expect(markdown).toContain("\n\n## 2026-12-26\n\n- 08:00 [[其他]]");
    expect(markdown.endsWith("\n")).toBe(true);
  });

  it("builds the review history model directly from a store", () => {
    const migrated = buildLegacyRecordStore("2026-12", legacy, 100);
    const entry = parseHistoryStore("变更记录/2026-12.ncl.json.gz", migrated as RecordStoreDocument);
    expect(entry.isStore).toBe(true);
    expect(entry.recordCount).toBe(3);
    expect(entry.recordLines.map((line) => line.storedId)).toEqual([
      "commit1:0",
      "commit2:0",
      "commit3:0"
    ]);
    expect(entry.period).toMatchObject({ kind: "month", year: 2026, month: 12 });
    const model = buildRecordTimeline([entry], {
      root: "变更记录",
      mode: "month",
      anchor: new Date(2026, 11, 1),
      today: new Date(2026, 11, 26)
    });
    expect(model.stats.recordCount).toBe(3);
    expect(model.activityCounts.get("2026-12-25")).toBe(2);
    expect(model.activityCounts.get("2026-12-26")).toBe(1);
    expect(model.groups[0]?.displayLabel).toBe("2026-12-26 · 周六");
    expect(model.items.map((item) => item.storedRecordId)).toEqual([
      "commit3:0",
      "commit2:0",
      "commit1:0"
    ]);
  });
});
