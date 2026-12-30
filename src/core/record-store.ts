import { gzipSync, gunzipSync, strFromU8, strToU8 } from "fflate";
import { hashText } from "./hash";
import {
  RECORD_STORE_SUFFIX,
  displayNameFromPath,
  isMonthKey,
  normalizeVaultPath
} from "./paths";
import type { DiffStats } from "./types";

export const RECORD_STORE_FORMAT = "record-my-learning-store";
export const RECORD_STORE_SCHEMA_VERSION = 1 as const;
export const RECORD_STORE_KIND = "month-records" as const;

/** Defensive limits for a single monthly store read from disk. */
export const RECORD_STORE_MAX_COMPRESSED_BYTES = 32 * 1024 * 1024;
export const RECORD_STORE_MAX_JSON_BYTES = 64 * 1024 * 1024;

export type StoredSealedMode = "none" | "some" | "all";

export interface StoredRecordSummary {
  /** Successful AI summaries render as plain prose; local summaries keep a label. */
  source: "ai" | "local";
  text: string;
  /**
   * Label before the colon for local summaries, e.g.
   * `本地回退（未配置 AI）` or `本地合并（调用失败）`. Omitted for AI summaries.
   */
  label?: string;
}

export interface StoredRecordStyle {
  showWordCount: boolean;
  showRatioBar: boolean;
}

export interface StoredRecord {
  /** Stable identity inside the store; normally `${markerId}:${markerIndex}`. */
  id: string;
  markerId: string;
  markerIndex: number;
  createdAt: number;
  dayKey: string;
  sourcePath: string;
  sourceName: string;
  timeStart: string;
  timeEnd: string;
  merged: boolean;
  deleted: boolean;
  sealedMode: StoredSealedMode;
  stats?: DiffStats;
  style: StoredRecordStyle;
  summary?: StoredRecordSummary;
}

export interface RecordStoreDocument {
  format: typeof RECORD_STORE_FORMAT;
  schemaVersion: typeof RECORD_STORE_SCHEMA_VERSION;
  kind: typeof RECORD_STORE_KIND;
  month: string;
  updatedAt: number;
  records: StoredRecord[];
}

export class RecordStoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RecordStoreError";
  }
}

const DAY_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const CLOCK_RE = /^(\d{2}):(\d{2})$/;

function isValidClock(value: string): boolean {
  const match = CLOCK_RE.exec(value);
  if (!match) return false;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  return hours >= 0 && hours <= 23 && minutes >= 0 && minutes <= 59;
}

function isValidDayKey(value: string): boolean {
  const match = DAY_KEY_RE.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  const date = new Date(year, month - 1, day);
  return (
    date.getFullYear() === year &&
    date.getMonth() === month - 1 &&
    date.getDate() === day
  );
}

function isFiniteNonNegativeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function isDiffStats(value: unknown): value is DiffStats {
  if (!value || typeof value !== "object") return false;
  const stats = value as Partial<DiffStats>;
  return (
    isFiniteNonNegativeInt(stats.added) &&
    isFiniteNonNegativeInt(stats.removed) &&
    isFiniteNonNegativeInt(stats.modified) &&
    isFiniteNonNegativeInt(stats.total) &&
    stats.total === stats.added + stats.removed + stats.modified
  );
}

function normalizeSummary(value: unknown): StoredRecordSummary | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object") {
    throw new RecordStoreError("记录摘要结构无效。");
  }
  const summary = value as Partial<StoredRecordSummary>;
  if (summary.source !== "ai" && summary.source !== "local") {
    throw new RecordStoreError("记录摘要来源无效。");
  }
  if (typeof summary.text !== "string") {
    throw new RecordStoreError("记录摘要文本无效。");
  }
  if (summary.label !== undefined && typeof summary.label !== "string") {
    throw new RecordStoreError("记录摘要标签无效。");
  }
  const normalized: StoredRecordSummary = {
    source: summary.source,
    text: summary.text
  };
  if (typeof summary.label === "string" && summary.label) normalized.label = summary.label;
  return normalized;
}

export function normalizeStoredRecord(value: unknown): StoredRecord {
  if (!value || typeof value !== "object") {
    throw new RecordStoreError("记录条目结构无效。");
  }
  const record = value as Partial<StoredRecord>;
  if (typeof record.id !== "string" || !record.id.trim()) {
    throw new RecordStoreError("记录条目缺少 id。");
  }
  if (typeof record.markerId !== "string" || !record.markerId.trim()) {
    throw new RecordStoreError("记录条目缺少 markerId。");
  }
  if (!isFiniteNonNegativeInt(record.markerIndex)) {
    throw new RecordStoreError("记录条目 markerIndex 无效。");
  }
  if (
    typeof record.createdAt !== "number" ||
    !Number.isFinite(record.createdAt) ||
    record.createdAt < 0
  ) {
    throw new RecordStoreError("记录条目 createdAt 无效。");
  }
  if (typeof record.dayKey !== "string" || !isValidDayKey(record.dayKey)) {
    throw new RecordStoreError("记录条目 dayKey 无效。");
  }
  if (typeof record.sourcePath !== "string" || !record.sourcePath.trim()) {
    throw new RecordStoreError("记录条目缺少来源路径。");
  }
  if (typeof record.sourceName !== "string" || !record.sourceName.trim()) {
    throw new RecordStoreError("记录条目缺少来源名称。");
  }
  if (
    typeof record.timeStart !== "string" ||
    !isValidClock(record.timeStart) ||
    typeof record.timeEnd !== "string" ||
    !isValidClock(record.timeEnd)
  ) {
    throw new RecordStoreError("记录条目时间无效。");
  }
  if (typeof record.merged !== "boolean" || typeof record.deleted !== "boolean") {
    throw new RecordStoreError("记录条目状态标记无效。");
  }
  if (
    record.sealedMode !== "none" &&
    record.sealedMode !== "some" &&
    record.sealedMode !== "all"
  ) {
    throw new RecordStoreError("记录条目快照标记无效。");
  }
  if (record.stats !== undefined && !isDiffStats(record.stats)) {
    throw new RecordStoreError("记录条目统计无效。");
  }
  const style = record.style as Partial<StoredRecordStyle> | undefined;
  if (
    !style ||
    typeof style.showWordCount !== "boolean" ||
    typeof style.showRatioBar !== "boolean"
  ) {
    throw new RecordStoreError("记录条目样式配置无效。");
  }
  const normalized: StoredRecord = {
    id: record.id,
    markerId: record.markerId,
    markerIndex: record.markerIndex,
    createdAt: record.createdAt,
    dayKey: record.dayKey,
    sourcePath: normalizeVaultPath(record.sourcePath),
    sourceName: record.sourceName,
    timeStart: record.timeStart,
    timeEnd: record.timeEnd,
    merged: record.merged,
    deleted: record.deleted,
    sealedMode: record.sealedMode,
    style: {
      showWordCount: style.showWordCount,
      showRatioBar: style.showRatioBar
    }
  };
  if (record.stats) {
    normalized.stats = {
      added: record.stats.added,
      removed: record.stats.removed,
      modified: record.stats.modified,
      total: record.stats.total
    };
  }
  const summary = normalizeSummary(record.summary);
  if (summary) normalized.summary = summary;
  return normalized;
}

function orderedRecord(record: StoredRecord): StoredRecord {
  const normalized = normalizeStoredRecord(record);
  // Rebuild in a fixed key order so encode(decode(bytes)) is byte-stable.
  const ordered: StoredRecord = {
    id: normalized.id,
    markerId: normalized.markerId,
    markerIndex: normalized.markerIndex,
    createdAt: normalized.createdAt,
    dayKey: normalized.dayKey,
    sourcePath: normalized.sourcePath,
    sourceName: normalized.sourceName,
    timeStart: normalized.timeStart,
    timeEnd: normalized.timeEnd,
    merged: normalized.merged,
    deleted: normalized.deleted,
    sealedMode: normalized.sealedMode,
    style: normalized.style
  };
  if (normalized.stats) ordered.stats = normalized.stats;
  if (normalized.summary) ordered.summary = normalized.summary;
  return ordered;
}

export function validateRecordStoreDocument(value: unknown): RecordStoreDocument {
  if (!value || typeof value !== "object") {
    throw new RecordStoreError("记录月片不是有效的 JSON 对象。");
  }
  const doc = value as Partial<RecordStoreDocument>;
  if (doc.format !== RECORD_STORE_FORMAT) {
    throw new RecordStoreError("记录月片格式标识不匹配。");
  }
  if (doc.schemaVersion !== RECORD_STORE_SCHEMA_VERSION) {
    throw new RecordStoreError(
      `不支持的记录月片版本：${String(doc.schemaVersion)}（当前仅支持 ${RECORD_STORE_SCHEMA_VERSION}）。`
    );
  }
  if (doc.kind !== RECORD_STORE_KIND) {
    throw new RecordStoreError("记录月片类型不匹配。");
  }
  if (typeof doc.month !== "string" || !isMonthKey(doc.month)) {
    throw new RecordStoreError("记录月片的月份无效。");
  }
  if (
    typeof doc.updatedAt !== "number" ||
    !Number.isFinite(doc.updatedAt) ||
    doc.updatedAt < 0
  ) {
    throw new RecordStoreError("记录月片的更新时间无效。");
  }
  if (!Array.isArray(doc.records)) {
    throw new RecordStoreError("记录月片缺少记录列表。");
  }
  const records: StoredRecord[] = [];
  const ids = new Set<string>();
  for (const raw of doc.records) {
    const record = normalizeStoredRecord(raw);
    if (ids.has(record.id)) {
      throw new RecordStoreError(`记录月片存在重复 id：${record.id}`);
    }
    ids.add(record.id);
    records.push(record);
  }
  return {
    format: RECORD_STORE_FORMAT,
    schemaVersion: RECORD_STORE_SCHEMA_VERSION,
    kind: RECORD_STORE_KIND,
    month: doc.month,
    updatedAt: doc.updatedAt,
    records
  };
}

export function recordStoreFileNameForMonth(month: string): string {
  return `${month}${RECORD_STORE_SUFFIX}`;
}

/**
 * Parses a store file name directly inside the root. Conflict copies are
 * rejected here; callers detect them separately for read-only handling.
 */
export function parseRecordStoreFileName(
  fileName: string
): { month: string; year: number; monthNumber: number } | null {
  if (isConflictCopyName(fileName)) return null;
  if (!fileName.endsWith(RECORD_STORE_SUFFIX)) return null;
  const base = fileName.slice(0, -RECORD_STORE_SUFFIX.length);
  if (!isMonthKey(base)) return null;
  const [yearPart, monthPart] = base.split("-");
  return {
    month: base,
    year: Number(yearPart),
    monthNumber: Number(monthPart)
  };
}

export function isConflictCopyName(fileName: string): boolean {
  return fileName.includes(".冲突副本-") || fileName.includes(".sync-conflict-");
}

export function isRecordStoreFilePath(path: string, root?: string): boolean {
  const normalized = normalizeVaultPath(path);
  const slash = normalized.lastIndexOf("/");
  const fileName = slash >= 0 ? normalized.slice(slash + 1) : normalized;
  const validName =
    parseRecordStoreFileName(fileName) !== null ||
    (isConflictCopyName(fileName) && fileName.endsWith(RECORD_STORE_SUFFIX));
  if (!validName) return false;
  if (root === undefined) return true;
  const normalizedRoot = normalizeVaultPath(root);
  if (!normalizedRoot) return false;
  return normalized === `${normalizedRoot}/${fileName}`;
}

function canonicalDocument(doc: RecordStoreDocument): RecordStoreDocument {
  const ordered: RecordStoreDocument = {
    format: RECORD_STORE_FORMAT,
    schemaVersion: RECORD_STORE_SCHEMA_VERSION,
    kind: RECORD_STORE_KIND,
    month: doc.month,
    updatedAt: doc.updatedAt,
    records: doc.records.map(orderedRecord)
  };
  return ordered;
}

/** Encodes a store as deterministic compact JSON compressed with gzip. */
export function encodeRecordStore(doc: RecordStoreDocument): Uint8Array {
  const validated = validateRecordStoreDocument(doc);
  const json = JSON.stringify(canonicalDocument(validated));
  const bytes = strToU8(json);
  if (bytes.length > RECORD_STORE_MAX_JSON_BYTES) {
    throw new RecordStoreError("记录月片内容过大，无法写入。");
  }
  return gzipSync(bytes, { mtime: 0, level: 6 });
}

export function decodeRecordStore(
  bytes: Uint8Array,
  expectedMonth?: string
): RecordStoreDocument {
  if (!(bytes instanceof Uint8Array) || bytes.length === 0) {
    throw new RecordStoreError("记录月片为空或数据类型无效。");
  }
  if (bytes.length > RECORD_STORE_MAX_COMPRESSED_BYTES) {
    throw new RecordStoreError("记录月片压缩文件过大，已拒绝读取。");
  }
  let jsonBytes: Uint8Array;
  try {
    jsonBytes = gunzipSync(bytes);
  } catch {
    throw new RecordStoreError("记录月片不是有效的 gzip 压缩数据。");
  }
  if (jsonBytes.length > RECORD_STORE_MAX_JSON_BYTES) {
    throw new RecordStoreError("记录月片解压后过大，已拒绝读取。");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(strFromU8(jsonBytes));
  } catch {
    throw new RecordStoreError("记录月片内的 JSON 已损坏。");
  }
  const doc = validateRecordStoreDocument(parsed);
  if (expectedMonth !== undefined && doc.month !== expectedMonth) {
    throw new RecordStoreError(
      `记录月片月份不匹配：文件名 ${expectedMonth}，内容 ${doc.month}。`
    );
  }
  return doc;
}

export function createEmptyRecordStore(month: string, updatedAt: number): RecordStoreDocument {
  if (!isMonthKey(month)) throw new RecordStoreError(`月份无效：${month}`);
  return {
    format: RECORD_STORE_FORMAT,
    schemaVersion: RECORD_STORE_SCHEMA_VERSION,
    kind: RECORD_STORE_KIND,
    month,
    updatedAt,
    records: []
  };
}

function recordComparable(record: StoredRecord): string {
  return JSON.stringify(orderedRecord(record));
}

function compareRecords(a: StoredRecord, b: StoredRecord): number {
  return (
    a.dayKey.localeCompare(b.dayKey) ||
    a.timeStart.localeCompare(b.timeStart) ||
    a.createdAt - b.createdAt ||
    a.markerId.localeCompare(b.markerId) ||
    a.markerIndex - b.markerIndex ||
    a.id.localeCompare(b.id)
  );
}

/**
 * Union-merges record stores for one month. Records with the same id and same
 * content are deduplicated; records sharing an id with different content are
 * both preserved (the later duplicate gets a deterministic content-derived id).
 */
export function mergeRecordStores(
  month: string,
  documents: readonly RecordStoreDocument[],
  updatedAt: number
): RecordStoreDocument {
  const byId = new Map<string, { record: StoredRecord; comparable: string }>();
  for (const doc of documents) {
    if (doc.month !== month) {
      throw new RecordStoreError(`不能合并不同月份的记录月片：${doc.month} ≠ ${month}。`);
    }
    const validated = validateRecordStoreDocument(doc);
    for (const raw of validated.records) {
      const record = orderedRecord(raw);
      const comparable = recordComparable(record);
      const existing = byId.get(record.id);
      if (!existing) {
        byId.set(record.id, { record, comparable });
        continue;
      }
      if (existing.comparable === comparable) continue;
      let candidate = `${record.id}~${hashText(comparable)}`;
      let counter = 1;
      while (byId.has(candidate)) {
        const other = byId.get(candidate);
        if (other && other.comparable === comparable) break;
        counter += 1;
        candidate = `${record.id}~${hashText(comparable)}-${counter}`;
      }
      if (!byId.has(candidate)) {
        byId.set(candidate, {
          record: { ...record, id: candidate },
          comparable
        });
      }
    }
  }
  const records = [...byId.values()].map((entry) => entry.record).sort(compareRecords);
  const doc: RecordStoreDocument = {
    format: RECORD_STORE_FORMAT,
    schemaVersion: RECORD_STORE_SCHEMA_VERSION,
    kind: RECORD_STORE_KIND,
    month,
    updatedAt,
    records
  };
  return validateRecordStoreDocument(doc);
}

export function appendRecordsToStore(
  existing: RecordStoreDocument | null,
  month: string,
  records: readonly StoredRecord[],
  updatedAt: number
): RecordStoreDocument {
  const base =
    existing ?? createEmptyRecordStore(month, updatedAt);
  if (base.month !== month) {
    throw new RecordStoreError(`目标月片月份不匹配：${base.month} ≠ ${month}。`);
  }
  const incoming: RecordStoreDocument = {
    ...createEmptyRecordStore(month, updatedAt),
    records: records.map(normalizeStoredRecord)
  };
  return mergeRecordStores(month, [base, incoming], updatedAt);
}

export function storeContainsRecord(
  doc: RecordStoreDocument,
  markerId: string,
  markerIndex: number
): boolean {
  return doc.records.some(
    (record) => record.markerId === markerId && record.markerIndex === markerIndex
  );
}

export function storeContainsCommit(
  doc: RecordStoreDocument,
  markerId: string,
  markerIndexes: readonly number[]
): boolean {
  if (!markerId || markerIndexes.length === 0) return false;
  const found = new Set(
    doc.records
      .filter((record) => record.markerId === markerId)
      .map((record) => record.markerIndex)
  );
  return markerIndexes.every((index) => found.has(index));
}

function matchesSourcePath(sourcePath: string, oldPath: string): boolean {
  const source = normalizeVaultPath(sourcePath);
  const oldNormalized = normalizeVaultPath(oldPath);
  if (source === oldNormalized) return true;
  // Legacy records store link targets without `.md`; new records keep the full path.
  return (
    oldNormalized.toLowerCase().endsWith(".md") &&
    source === oldNormalized.slice(0, -3)
  );
}

function remapSourcePath(
  sourcePath: string,
  oldPath: string,
  newPath: string,
  folderRename: boolean
): string | null {
  const oldNormalized = normalizeVaultPath(oldPath);
  const newNormalized = normalizeVaultPath(newPath);
  const source = normalizeVaultPath(sourcePath);
  if (folderRename) {
    if (source === oldNormalized) return newNormalized;
    if (source.startsWith(`${oldNormalized}/`)) {
      return `${newNormalized}${source.slice(oldNormalized.length)}`;
    }
    return null;
  }
  if (matchesSourcePath(sourcePath, oldPath)) return newNormalized;
  return null;
}

/**
 * Updates source references after a note/folder rename. Only source metadata
 * changes; stats, summaries, times, and record ids stay untouched.
 */
export function renameSourceReferences(
  doc: RecordStoreDocument,
  oldPath: string,
  newPath: string,
  folderRename: boolean
): { doc: RecordStoreDocument; changed: boolean } {
  let changed = false;
  const records = doc.records.map((record) => {
    const nextPath = remapSourcePath(record.sourcePath, oldPath, newPath, folderRename);
    if (nextPath === null || nextPath === record.sourcePath) return record;
    changed = true;
    return {
      ...record,
      sourcePath: nextPath,
      sourceName: displayNameFromPath(nextPath)
    };
  });
  if (!changed) return { doc, changed: false };
  return {
    doc: validateRecordStoreDocument({ ...doc, records }),
    changed: true
  };
}

export function recordSourceLinkTarget(record: StoredRecord): string {
  const normalized = normalizeVaultPath(record.sourcePath);
  return normalized.replace(/\.md$/i, "");
}
