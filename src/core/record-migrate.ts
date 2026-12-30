import { hashText } from "./hash";
import { isMonthKey } from "./paths";
import { parseHistoryFile } from "./record-history";
import {
  RECORD_STORE_FORMAT,
  RECORD_STORE_KIND,
  RECORD_STORE_SCHEMA_VERSION,
  validateRecordStoreDocument,
  type RecordStoreDocument,
  type StoredRecord,
  type StoredRecordSummary
} from "./record-store";
import type { ParsedRecordLine } from "./record-merge";
import type { DiffStats } from "./types";

const LEGACY_MONTH_FILE_RE = /^(\d{4})-(0[1-9]|1[0-2])\.md$/;

export function parseLegacyMonthlyFileName(
  fileName: string
): { month: string; year: number; monthNumber: number } | null {
  if (fileName.includes(".冲突副本-") || fileName.includes(".sync-conflict-")) return null;
  const match = LEGACY_MONTH_FILE_RE.exec(fileName);
  if (!match) return null;
  return {
    month: `${match[1]}-${match[2]}`,
    year: Number(match[1]),
    monthNumber: Number(match[2])
  };
}

function localEpoch(dayKey: string, time: string): number {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey);
  const timeMatch = /^(\d{2}):(\d{2})$/.exec(time);
  if (!dateMatch || !timeMatch) return 0;
  const date = new Date(
    Number(dateMatch[1]),
    Number(dateMatch[2]) - 1,
    Number(dateMatch[3]),
    Number(timeMatch[1]),
    Number(timeMatch[2]),
    0,
    0
  );
  const value = date.getTime();
  return Number.isFinite(value) && value >= 0 ? value : 0;
}

function legacySummary(record: ParsedRecordLine): StoredRecordSummary | undefined {
  const summary = record.summary;
  if (!summary) return undefined;
  if (summary.kind === "ai") {
    return { source: "ai", text: summary.text };
  }
  return {
    source: "local",
    text: summary.text,
    label: summary.label
  };
}

function displayNameFromLink(linkTarget: string): string {
  const normalized = linkTarget.trim().replace(/\\/g, "/").replace(/\.md$/i, "");
  const last = normalized.split("/").pop() ?? normalized;
  return last || linkTarget;
}

function toStoredRecord(
  record: ParsedRecordLine,
  rawLine: string,
  index: number,
  usedIds: Set<string>
): StoredRecord | null {
  const dayKey = record.dayKey;
  if (typeof dayKey !== "string") return null;
  const timeStart = record.timeStart;
  const timeEnd = record.timeEnd || record.timeStart;
  const merged = record.merged || record.markerId.startsWith("merge-");
  const hasStatsText =
    /(?:^| · )改 \d+ 字（\+\d+ \/ -\d+ \/ ~\d+）/.test(rawLine) && record.stats !== undefined;
  const hasRatioText = rawLine.includes("ncl-ratio-bar") || rawLine.includes("🟨");
  const style = {
    showWordCount: hasStatsText,
    showRatioBar: hasRatioText
  };
  const sealedMode: StoredRecord["sealedMode"] = merged
    ? rawLine.includes("（含同步前快照）")
      ? "some"
      : record.sealed
        ? "all"
        : "none"
    : record.sealed
      ? "all"
      : "none";
  const baseId = `${record.markerId}:${record.markerIndex}`;
  let id = baseId;
  if (usedIds.has(id)) {
    const suffix = hashText(rawLine);
    id = `${baseId}~${suffix}`;
    let counter = 1;
    while (usedIds.has(id)) {
      counter += 1;
      id = `${baseId}~${suffix}-${counter}`;
    }
  }
  usedIds.add(id);
  const stored: StoredRecord = {
    id,
    markerId: record.markerId,
    markerIndex: record.markerIndex,
    createdAt: localEpoch(dayKey, timeStart),
    dayKey,
    sourcePath: record.linkTarget,
    sourceName: record.alias?.trim() || displayNameFromLink(record.linkTarget),
    timeStart,
    timeEnd,
    merged,
    deleted: record.deleted,
    sealedMode,
    style
  };
  const stats: DiffStats | undefined = record.stats;
  if (stats) stored.stats = { ...stats };
  const summary = legacySummary(record);
  if (summary) stored.summary = summary;
  // Keep TypeScript aware that index is intentionally used only for callers.
  void index;
  return stored;
}

/**
 * Converts records from a legacy monthly Markdown note into structured store
 * records. Only recognised plugin record lines under valid day headings are
 * imported; all other content remains in the archived legacy file.
 */
export function buildLegacyRecordStore(
  month: string,
  raw: string,
  updatedAt: number
): RecordStoreDocument | null {
  if (!isMonthKey(month)) return null;
  const parsed = parseHistoryFile({ path: `${month}.md`, raw });
  if (parsed.recordLines.length === 0) return null;
  const usedIds = new Set<string>();
  const records: StoredRecord[] = [];
  for (let index = 0; index < parsed.recordLines.length; index += 1) {
    const record = parsed.recordLines[index] as ParsedRecordLine;
    const rawLine = parsed.parsed.lines[record.lineIndex]?.text ?? "";
    const stored = toStoredRecord(record, rawLine, index, usedIds);
    if (stored) records.push(stored);
  }
  if (records.length === 0) return null;
  return validateRecordStoreDocument({
    format: RECORD_STORE_FORMAT,
    schemaVersion: RECORD_STORE_SCHEMA_VERSION,
    kind: RECORD_STORE_KIND,
    month,
    updatedAt,
    records
  });
}
