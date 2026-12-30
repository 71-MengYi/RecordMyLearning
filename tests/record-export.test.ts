import { describe, expect, it } from "vitest";
import {
  EXPORT_DIR,
  isAutoExcludedPath,
  isExcludedBySettings,
  validateDestinationRoot
} from "../src/core/paths";
import {
  buildExportMarkdownFiles,
  escapeMarkdownLinksForVault,
  renderStoredMonthMarkdown
} from "../src/core/record-export";
import {
  RECORD_STORE_FORMAT,
  RECORD_STORE_KIND,
  RECORD_STORE_SCHEMA_VERSION,
  type RecordStoreDocument,
  type StoredRecord
} from "../src/core/record-store";
import { DEFAULT_SETTINGS } from "../src/settings-model";

function record(overrides: Partial<StoredRecord> = {}): StoredRecord {
  return {
    id: "commit-1:0",
    markerId: "commit-1",
    markerIndex: 0,
    createdAt: new Date(2026, 11, 25, 9, 41, 0).getTime(),
    dayKey: "2026-12-25",
    sourcePath: "项目/计划.md",
    sourceName: "计划",
    timeStart: "09:41",
    timeEnd: "09:41",
    merged: false,
    deleted: false,
    sealedMode: "none",
    stats: { added: 3, removed: 1, modified: 0, total: 4 },
    style: { showWordCount: true, showRatioBar: false },
    summary: { source: "ai", text: "补充了 [说明] 与 [[项目/计划]] 引用" },
    ...overrides
  };
}

function documentWith(records: StoredRecord[]): RecordStoreDocument {
  return {
    format: RECORD_STORE_FORMAT,
    schemaVersion: RECORD_STORE_SCHEMA_VERSION,
    kind: RECORD_STORE_KIND,
    month: "2026-12",
    updatedAt: 0,
    records
  };
}

describe("Markdown export for the in-vault export folder", () => {
  it("renders the legacy monthly Markdown format with day headings and markers", () => {
    const markdown = renderStoredMonthMarkdown("2026-12", [record()]);
    expect(markdown).toContain("## 2026-12-25");
    expect(markdown).toContain("- 09:41 [[项目/计划|计划]]");
    expect(markdown).toContain("%% ncl:commit-1:0 %%");
  });

  it("escapes all square brackets so exported files never create Obsidian links", () => {
    const [file] = buildExportMarkdownFiles([documentWith([record()])]);
    expect(file?.fileName).toBe("2026-12.md");
    expect(file?.content).not.toMatch(/(^|[^\\])\[\[/);
    expect(file?.content).toContain("\\[\\[项目/计划|计划\\]\\]");
    expect(file?.content).toContain("补充了 \\[说明\\] 与 \\[\\[项目/计划\\]\\] 引用");
    expect(file?.content).toContain("%% ncl:commit-1:0 %%");
    expect(escapeMarkdownLinksForVault("[a](b) [[c]]")).toBe("\\[a\\](b) \\[\\[c\\]\\]");
  });

  it("keeps the export folder outside recording scope and rejects it as a record root", () => {
    const settings = { ...DEFAULT_SETTINGS, destinationRoot: "变更记录" };
    expect(isAutoExcludedPath(EXPORT_DIR, settings)).toBe(true);
    expect(isExcludedBySettings(`${EXPORT_DIR}/2026-12.md`, settings)).toBe(true);
    expect(validateDestinationRoot(EXPORT_DIR)).toContain("导出文件夹");
    expect(isAutoExcludedPath(`${EXPORT_DIR}/2026-12.md`, settings)).toBe(true);
    expect(isAutoExcludedPath("普通/记录.md", settings)).toBe(false);
  });

  it("honors a custom Obsidian configuration folder for path exclusion", () => {
    const settings = { ...DEFAULT_SETTINGS, destinationRoot: "变更记录" };
    expect(isAutoExcludedPath(".my-config/plugins/a.md", settings, ".my-config")).toBe(true);
    expect(isExcludedBySettings(".my-config/plugins/a.md", settings, ".my-config")).toBe(true);
    expect(validateDestinationRoot(".my-config/记录", ".my-config")).toContain("系统目录");
    expect(isAutoExcludedPath(".my-config/plugins/a.md", settings, ".obsidian")).toBe(false);
  });
});
