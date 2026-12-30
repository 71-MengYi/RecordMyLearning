import {
  localFallbackSummary,
  localMergedSummary,
  type AiSummaryClient,
  type AiSummaryResult,
  type MergeSummaryInput,
  type MergeSummaryItem,
  type SummaryInput
} from "./ai";
import { hashBytes, hashText, normalizeText } from "./hash";
import { LocalStore } from "./local-store";
import {
  formatDayKey
} from "./monthly-note";
import { formatTime } from "./time";
import {
  displayNameFromPath,
  isExcludedBySettings,
  isMonthKey,
  normalizeVaultPath,
  recordStorePathForMonth,
  resolveConflictCopyPath,
  resolvePeriodicPath
} from "./paths";
import {
  buildLegacyRecordStore,
  parseLegacyMonthlyFileName
} from "./record-migrate";
import {
  appendRecordsToStore,
  decodeRecordStore,
  encodeRecordStore,
  isRecordStoreFilePath,
  mergeRecordStores,
  parseRecordStoreFileName,
  renameSourceReferences,
  storeContainsCommit,
  type RecordStoreDocument,
  type StoredRecord
} from "./record-store";
import {
  applyCaptureToPending,
  buildCommitPlan,
  createPendingFromLocalChange,
  defaultIdFactory,
  hasPendingChanges,
  latestHeadText,
  pendingNoteStats,
  pendingStepCount,
  segmentStats,
  summaryCacheKey,
  type IdFactory,
  type RandomFn
} from "./pending";
import {
  hasCommitLines,
  normalizeEol,
  renderMergedRecordLine,
  summaryReasonLabel,
  type MergedRecordSummary
} from "./render";
import {
  aggregateRecordGroup,
  applyRecordGroupMerges,
  parseRecordFile,
  type GroupAggregate,
  type RecordGroup
} from "./record-merge";
import { styleOptionsFromSettings, type LedgerSettings } from "../settings-model";
import { isLikelyBinaryExtension, isLikelyBinaryText } from "./scope";
import type {
  CommitConflict,
  CommitOptions,
  CommitPlan,
  CommitResult,
  CommitSuccess,
  ConflictKind,
  PendingNote,
  RenamePatch,
  RuntimeState,
  SummaryRecord,
  TargetRecord
} from "./types";

export interface VaultIO {
  exists(path: string): Promise<boolean>;
  read(path: string): Promise<string>;
  create(path: string, data: string): Promise<void>;
  modify(path: string, data: string): Promise<void>;
  /** Appends bytes at the end of an existing file without rewriting it. */
  append(path: string, data: string): Promise<void>;
  readBytes(path: string): Promise<Uint8Array>;
  createBytes(path: string, data: Uint8Array): Promise<void>;
  modifyBytes(path: string, data: Uint8Array): Promise<void>;
  rename(oldPath: string, newPath: string): Promise<void>;
  list(path: string): Promise<{ files: string[]; folders: string[] }>;
  createFolder(path: string): Promise<void>;
}

export interface LedgerServiceOptions {
  store: LocalStore;
  vault: VaultIO;
  getSettings: () => LedgerSettings;
  summarizer: AiSummaryClient;
  now?: () => number;
  random?: RandomFn;
  idFactory?: IdFactory;
  /** Delay between reading an existing target and writing it (sync race window). */
  stabilityDelayMs?: number;
  /** Delay before read-back verification after a target write. */
  verifyDelayMs?: number;
  /** Obsidian configuration folder name from `Vault#configDir`. */
  configDir?: string;
  onChange?: () => void;
  onWarning?: (message: string) => void;
}

export interface StatusSnapshot {
  pendingNotes: number;
  pendingCharacters: number;
  conflict: CommitConflict | null;
}

export interface MergeCurrentRecordFileOptions {
  /** Unsaved active editor buffer. Omit to merge the on-disk content. */
  content?: string;
}

export interface MergeRecordFileSuccess {
  ok: true;
  recordPath: string;
  originalRecordLines: number;
  /** Record lines that belonged to groups with at least two entries. */
  mergedSourceLines: number;
  mergedGroups: number;
  removedLines: number;
  resultRecordLines: number;
  aiMergedGroups: number;
  localMergedGroups: number;
  reusedSummaryGroups: number;
}

export interface MergeRecordFileNothing {
  ok: false;
  reason: "nothing";
  message: string;
}

export interface MergeRecordFileFailure {
  ok: false;
  reason: "error";
  message: string;
}

export type MergeRecordFileResult =
  | MergeRecordFileSuccess
  | MergeRecordFileNothing
  | MergeRecordFileFailure;

interface MergeGroupPlan {
  group: RecordGroup;
  aggregate: GroupAggregate;
  mergeId: string;
  summary?: MergedRecordSummary;
}

export interface WriteOutcomeOk {
  ok: true;
  finalBytes: Uint8Array;
  writePath: string;
  created: boolean;
  alreadyWritten: boolean;
}

export interface WriteOutcomeFail {
  ok: false;
  conflict: CommitConflict;
}

export type WriteOutcome = WriteOutcomeOk | WriteOutcomeFail;

export type DeleteRecordResult =
  | {
      ok: true;
      targetPath: string;
      removedId: string;
    }
  | {
      ok: false;
      reason:
        | "invalid-path"
        | "not-found"
        | "unreadable"
        | "write-failed"
        | "verify-failed";
      message: string;
    };

const LOCAL_EDIT_WINDOW_MS = 10_000;

class AsyncMutex {
  private tail: Promise<void> = Promise.resolve();

  async runExclusive<T>(task: () => Promise<T>): Promise<T> {
    let release!: () => void;
    const previous = this.tail;
    this.tail = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await task();
    } finally {
      release();
    }
  }
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

async function mapWithConcurrency<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<void>
): Promise<void> {
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const index = cursor;
      cursor += 1;
      if (index >= items.length) return;
      await worker(items[index] as T, index);
    }
  });
  await Promise.all(runners);
}

export class LedgerService {
  readonly store: LocalStore;
  private readonly vault: VaultIO;
  private readonly getSettings: () => LedgerSettings;
  private readonly summarizer: AiSummaryClient;
  private readonly now: () => number;
  private readonly idFactory: IdFactory;
  private readonly stabilityDelayMs: number;
  private readonly verifyDelayMs: number;
  private readonly onChange?: () => void;
  private readonly onWarning?: (message: string) => void;
  private readonly mutex = new AsyncMutex();
  private readonly pending = new Map<string, PendingNote>();
  private readonly cleanBaselines = new Map<string, string>();
  private readonly localEditAt = new Map<string, number>();
  private targets: Record<string, TargetRecord> = {};
  private runtime: RuntimeState = {};
  private renamePatches: RenamePatch[] = [];
  private warnings: string[] = [];
  private lastConflict: CommitConflict | null = null;
  private readonly configDir: string;

  constructor(options: LedgerServiceOptions) {
    this.store = options.store;
    this.vault = options.vault;
    this.getSettings = options.getSettings;
    this.summarizer = options.summarizer;
    this.now = options.now ?? Date.now;
    this.idFactory = options.idFactory ?? defaultIdFactory(options.random);
    this.stabilityDelayMs = options.stabilityDelayMs ?? 180;
    this.verifyDelayMs = options.verifyDelayMs ?? 120;
    this.configDir = options.configDir ?? "";
    this.onChange = options.onChange;
    this.onWarning = options.onWarning;
  }

  async init(): Promise<void> {
    await this.store.init();
    const loaded = await this.store.loadAll();
    this.pending.clear();
    for (const note of loaded.pending) {
      this.pending.set(normalizeVaultPath(note.sourcePath), note);
    }
    this.targets = loaded.targets;
    this.runtime = loaded.runtime;
    this.renamePatches = await this.store.loadRenamePatches();
    this.warnings = [...loaded.warnings];
    this.lastConflict = null;
  }

  /**
   * Migrates legacy root-level `YYYY-MM.md` record notes into compressed
   * monthly stores, then archives the original notes with a non-Markdown
   * suffix so Obsidian stops indexing their wikilinks. Idempotent: existing
   * stores are union-merged by record id and archived files are never reused.
   */
  async migrateLegacyRecords(): Promise<{
    migratedMonths: number;
    archivedPaths: string[];
    errors: string[];
  }> {
    return this.mutex.runExclusive(async () => {
      const migrated: {
        migratedMonths: number;
        archivedPaths: string[];
        errors: string[];
      } = { migratedMonths: 0, archivedPaths: [], errors: [] };
      try {
        await this.applyRenamePatchesLocked();
        const settings = this.getSettings();
        const root = normalizeVaultPath(settings.destinationRoot);
        if (!root) return migrated;
        let listing: { files: string[]; folders: string[] };
        try {
          if (!(await this.vault.exists(root))) return migrated;
          listing = await this.vault.list(root);
        } catch {
          return migrated;
        }
        const now = this.now();
        for (const rawPath of listing.files) {
          const filePath = normalizeVaultPath(rawPath);
          const slash = filePath.lastIndexOf("/");
          if (slash < 0 || filePath.slice(0, slash) !== root) continue;
          const fileName = filePath.slice(slash + 1);
          const legacy = parseLegacyMonthlyFileName(fileName);
          if (!legacy) continue;
          let raw: string;
          try {
            raw = await this.vault.read(filePath);
          } catch (error) {
            migrated.errors.push(`读取旧记录「${filePath}」失败：${errorText(error)}`);
            continue;
          }
          const legacyDoc = buildLegacyRecordStore(legacy.month, raw, now);
          if (!legacyDoc) continue;
          const storePath = recordStorePathForMonth(root, legacy.month);
          let existingDoc: RecordStoreDocument | null = null;
          let existingBytes: Uint8Array | null = null;
          try {
            if (await this.vault.exists(storePath)) {
              existingBytes = await this.vault.readBytes(storePath);
              existingDoc = decodeRecordStore(existingBytes, legacy.month);
            }
          } catch (error) {
            migrated.errors.push(
              `读取已有记录月片「${storePath}」失败，未迁移对应的旧笔记：${errorText(error)}`
            );
            continue;
          }
          let doc: RecordStoreDocument;
          try {
            doc = existingDoc
              ? mergeRecordStores(legacy.month, [existingDoc, legacyDoc], now)
              : legacyDoc;
          } catch (error) {
            migrated.errors.push(`合并旧记录「${filePath}」失败：${errorText(error)}`);
            continue;
          }
          let bytes: Uint8Array;
          try {
            bytes = encodeRecordStore(doc);
          } catch (error) {
            migrated.errors.push(`编码记录月片「${storePath}」失败：${errorText(error)}`);
            continue;
          }
          try {
            if (existingDoc) {
              await this.vault.modifyBytes(storePath, bytes);
            } else {
              await this.ensureParentFolders(storePath);
              await this.vault.createBytes(storePath, bytes);
            }
            const verifyBytes = await this.vault.readBytes(storePath);
            const verifyDoc = decodeRecordStore(verifyBytes, legacy.month);
            const complete = legacyDoc.records.every((record) =>
              verifyDoc.records.some(
                (stored) =>
                  stored.markerId === record.markerId &&
                  stored.markerIndex === record.markerIndex
              )
            );
            if (!complete) throw new Error("回读校验缺少迁移记录");
            this.targets[storePath] = {
              lastHash: hashBytes(verifyBytes),
              lastCommitAt: now,
              lastCommitId: "legacy-migration"
            };
            await this.saveTargetsSafe();
          } catch (error) {
            migrated.errors.push(`写入记录月片「${storePath}」失败：${errorText(error)}`);
            continue;
          }
          const archivePath = await this.availableArchivePath(root, legacy.month);
          try {
            await this.ensureParentFolders(archivePath);
            await this.vault.rename(filePath, archivePath);
            migrated.migratedMonths += 1;
            migrated.archivedPaths.push(archivePath);
          } catch (error) {
            migrated.errors.push(
              `记录已迁移到「${storePath}」，但归档旧笔记「${filePath}」失败：${errorText(error)}`
            );
          }
        }
      } catch (error) {
        migrated.errors.push(`迁移旧记录时发生错误：${errorText(error)}`);
      }
      return migrated;
    });
  }

  private async availableArchivePath(root: string, month: string): Promise<string> {
    const base = `${root}/legacy/${month}.md.bak`;
    if (!(await this.vault.exists(base))) return base;
    let counter = 2;
    while (await this.vault.exists(`${root}/legacy/${month}.md.bak-${counter}`)) {
      counter += 1;
    }
    return `${root}/legacy/${month}.md.bak-${counter}`;
  }

  private async saveRenamePatchesSafe(): Promise<void> {
    try {
      await this.store.saveRenamePatches(this.renamePatches);
    } catch (error) {
      this.warn(`无法保存重命名待修复记录：${errorText(error)}`);
    }
  }

  private async enqueueRenamePatch(patch: RenamePatch): Promise<void> {
    const existingIndex = this.renamePatches.findIndex(
      (item) => item.from === patch.from && item.to === patch.to && item.folder === patch.folder
    );
    if (existingIndex < 0) this.renamePatches.push(patch);
    await this.saveRenamePatchesSafe();
    await this.applyRenamePatchesLocked();
  }

  private async applyRenamePatchLocked(patch: RenamePatch): Promise<boolean> {
    const settings = this.getSettings();
    const root = normalizeVaultPath(settings.destinationRoot);
    if (!root) return true;
    try {
      if (!(await this.vault.exists(root))) return true;
      const listing = await this.vault.list(root);
      for (const rawPath of listing.files) {
        const filePath = normalizeVaultPath(rawPath);
        const slash = filePath.lastIndexOf("/");
        if (slash < 0 || filePath.slice(0, slash) !== root) continue;
        if (!isRecordStoreFilePath(filePath, root)) continue;
        const fileName = filePath.slice(slash + 1);
        if (fileName.includes(".冲突副本-") || fileName.includes(".sync-conflict-")) continue;
        const storeBase = fileName.endsWith(".ncl.json.gz")
          ? fileName.slice(0, -".ncl.json.gz".length)
          : "";
        if (!isMonthKey(storeBase)) continue;
        const bytes = await this.vault.readBytes(filePath);
        const doc = decodeRecordStore(bytes, storeBase);
        const renamed = renameSourceReferences(
          doc,
          patch.from,
          patch.to,
          patch.folder
        );
        if (!renamed.changed) continue;
        const nextBytes = encodeRecordStore({
          ...renamed.doc,
          updatedAt: Math.max(renamed.doc.updatedAt, patch.at)
        });
        await this.vault.modifyBytes(filePath, nextBytes);
        const verifyBytes = await this.vault.readBytes(filePath);
        const verifyDoc = decodeRecordStore(verifyBytes, storeBase);
        const follows = verifyDoc.records.every((record) => {
          if (patch.folder) {
            const from = normalizeVaultPath(patch.from);
            const to = normalizeVaultPath(patch.to);
            const source = normalizeVaultPath(record.sourcePath);
            return !(source === from || source.startsWith(`${from}/`)) ||
              source === to ||
              source.startsWith(`${to}/`);
          }
          const from = normalizeVaultPath(patch.from);
          const source = normalizeVaultPath(record.sourcePath);
          return source !== from && source !== from.replace(/\.md$/i, "");
        });
        if (!follows) throw new Error(`月片「${filePath}」回读后仍残留旧来源路径`);
        this.targets[filePath] = {
          lastHash: hashBytes(verifyBytes),
          lastCommitAt: patch.at,
          ...(this.targets[filePath]?.lastCommitId
            ? { lastCommitId: this.targets[filePath]?.lastCommitId }
            : {})
        };
        await this.saveTargetsSafe();
      }
      return true;
    } catch (error) {
      this.warn(`更新记录中的来源路径失败（已保留重试）：${errorText(error)}`);
      return false;
    }
  }

  private async applyRenamePatchesLocked(): Promise<void> {
    if (this.renamePatches.length === 0) return;
    const remaining: RenamePatch[] = [];
    for (const patch of this.renamePatches) {
      const ok = await this.applyRenamePatchLocked(patch);
      if (!ok) remaining.push(patch);
    }
    this.renamePatches = remaining;
    await this.saveRenamePatchesSafe();
  }

  async flushRenamePatches(): Promise<void> {
    await this.mutex.runExclusive(async () => {
      await this.applyRenamePatchesLocked();
    });
  }

  getWarnings(): string[] {
    return [...this.warnings];
  }

  getLocalDirectory(): string {
    return this.store.baseDir;
  }

  getRuntime(): RuntimeState {
    return { ...this.runtime };
  }

  getConflict(): CommitConflict | null {
    return this.lastConflict;
  }

  clearConflict(): void {
    this.lastConflict = null;
  }

  markLocalEdit(path: string, at = this.now()): void {
    const normalized = normalizeVaultPath(path);
    this.localEditAt.set(normalized, at);
    if (this.localEditAt.size > 200) {
      for (const [key, timestamp] of this.localEditAt) {
        if (at - timestamp > 120_000) this.localEditAt.delete(key);
      }
    }
  }

  wasRecentlyEditedByUser(path: string, at = this.now()): boolean {
    const timestamp = this.localEditAt.get(normalizeVaultPath(path));
    return timestamp !== undefined && at - timestamp <= LOCAL_EDIT_WINDOW_MS;
  }

  private isMarkdown(path: string): boolean {
    return path.toLowerCase().endsWith(".md");
  }

  private isTrackableSource(path: string, at: number): boolean {
    const normalized = normalizeVaultPath(path);
    if (isLikelyBinaryExtension(normalized)) return false;
    const settings = this.getSettings();
    if (isExcludedBySettings(normalized, settings, this.configDir)) return false;
    const target = resolvePeriodicPath(settings, at, this.configDir);
    if (target.ok && target.path === normalized) return false;
    return true;
  }

  private isCurrentTarget(path: string, at: number): boolean {
    const target = resolvePeriodicPath(this.getSettings(), at, this.configDir);
    return target.ok && target.path === normalizeVaultPath(path);
  }

  private notifyChanged(): void {
    try {
      this.onChange?.();
    } catch {
      // UI listeners must never break persistence.
    }
  }

  private warn(message: string): void {
    this.warnings.push(message);
    try {
      this.onWarning?.(message);
    } catch {
      // Ignore UI warning callback failures.
    }
  }

  private async savePendingSafe(note: PendingNote): Promise<void> {
    try {
      await this.store.savePending(note);
    } catch (error) {
      this.warn(`无法写入本地待记录文件：${errorText(error)}`);
    }
  }

  private async removePendingSafe(sourcePath: string): Promise<boolean> {
    try {
      await this.store.removePending(sourcePath);
      return true;
    } catch (error) {
      this.warn(`无法清理本地待记录文件：${errorText(error)}`);
      return false;
    }
  }

  private async resetDiscardBaselineLocked(path: string): Promise<void> {
    let exists = false;
    try {
      exists = await this.vault.exists(path);
    } catch {
      exists = false;
    }
    if (!exists) {
      this.cleanBaselines.delete(path);
      return;
    }
    try {
      this.cleanBaselines.set(path, normalizeText(await this.vault.read(path)));
    } catch {
      this.cleanBaselines.delete(path);
    }
  }

  private async saveTargetsSafe(): Promise<void> {
    try {
      await this.store.saveTargets(this.targets);
    } catch (error) {
      this.warn(`无法保存目标笔记校验状态：${errorText(error)}`);
    }
  }

  /**
   * Establishes a clean baseline when a tracked file is opened. Existing
   * pending diffs for the file are never overwritten; binary-looking content
   * is ignored so non-text files never produce garbled text diffs.
   */
  async noteOpened(path: string, content: string): Promise<void> {
    await this.mutex.runExclusive(async () => {
      const normalized = normalizeVaultPath(path);
      const at = this.now();
      if (isLikelyBinaryExtension(normalized)) return;
      if (this.pending.has(normalized)) return;
      if (!this.isTrackableSource(normalized, at)) {
        this.cleanBaselines.delete(normalized);
        return;
      }
      if (isLikelyBinaryText(content)) {
        this.cleanBaselines.delete(normalized);
        return;
      }
      // Keep an existing clean baseline: a note can be re-opened during the
      // capture debounce window, and resetting it would silently drop the edit.
      if (this.cleanBaselines.has(normalized)) return;
      this.cleanBaselines.set(normalized, normalizeText(content));
    });
  }

  /** Newly created notes start with their initial content as a clean baseline. */
  async noteCreated(path: string, content: string): Promise<void> {
    await this.noteOpened(path, content);
  }

  async noteRenamed(oldPath: string, newPath: string): Promise<void> {
    await this.mutex.runExclusive(async () => {
      const from = normalizeVaultPath(oldPath);
      const to = normalizeVaultPath(newPath);
      if (from === to) return;
      const pending = this.pending.get(from);
      if (pending) {
        this.pending.delete(from);
        pending.sourcePath = to;
        this.pending.set(to, pending);
        await this.savePendingSafe(pending);
        await this.removePendingSafe(from);
      }
      if (this.cleanBaselines.has(from)) {
        const baseline = this.cleanBaselines.get(from) ?? "";
        this.cleanBaselines.delete(from);
        if (!this.pending.has(to) && this.isTrackableSource(to, this.now())) {
          this.cleanBaselines.set(to, baseline);
        }
      }
      if (this.targets[from]) {
        if (!this.targets[to]) this.targets[to] = this.targets[from];
        delete this.targets[from];
        await this.saveTargetsSafe();
      }
      await this.enqueueRenamePatch({
        from,
        to,
        folder: false,
        at: this.now()
      });
      this.notifyChanged();
    });
  }

  /**
   * Handles a deleted source note. Local deletions are recorded as before.
   * External deletions (Sync) only reset the clean baseline; when local
   * changes are already pending, the captured snapshot is sealed and kept.
   * Callers that know the deletion came from Sync can pass `external: true`.
   * Without an explicit flag, pending notes without recent local edit activity
   * are treated as externally deleted so captured local changes are never lost.
   */
  async noteDeleted(
    path: string,
    options: { external?: boolean; at?: number } = {}
  ): Promise<void> {
    await this.mutex.runExclusive(async () => {
      const normalized = normalizeVaultPath(path);
      const at = options.at ?? this.now();
      if (this.isCurrentTarget(normalized, at)) return;
      const hasPending = this.pending.has(normalized);
      if (!hasPending && !this.cleanBaselines.has(normalized)) return;
      const external =
        options.external ?? (hasPending && !this.wasRecentlyEditedByUser(normalized, at));
      const changed = await this.applyContentLocked(normalized, "", {
        external,
        at,
        deleted: true
      });
      if (!changed && !external) {
        this.cleanBaselines.delete(normalized);
      }
      this.notifyChanged();
    });
  }

  /**
   * Reads a note from the vault and captures its new content locally. The
   * caller decides whether the change came from the local editor; when omitted,
   * recent `markLocalEdit` activity is used.
   */
  async capturePath(
    path: string,
    options: { external?: boolean; at?: number } = {}
  ): Promise<boolean> {
    return this.mutex.runExclusive(async () => {
      const normalized = normalizeVaultPath(path);
      const at = options.at ?? this.now();
      if (isLikelyBinaryExtension(normalized)) return false;
      if (this.isCurrentTarget(normalized, at)) return false;
      const hasPending = this.pending.has(normalized);
      const baseline = this.cleanBaselines.get(normalized);

      if (!hasPending && baseline === undefined) {
        if (!(await this.vault.exists(normalized))) return false;
        if (!this.isTrackableSource(normalized, at)) return false;
        const initialContent = normalizeText(await this.vault.read(normalized));
        if (isLikelyBinaryText(initialContent)) return false;
        this.cleanBaselines.set(normalized, initialContent);
        return false;
      }
      if (!hasPending && !this.isTrackableSource(normalized, at)) {
        this.cleanBaselines.delete(normalized);
        return false;
      }

      const exists = await this.vault.exists(normalized);
      const content = exists ? normalizeText(await this.vault.read(normalized)) : "";
      if (exists && isLikelyBinaryText(content)) {
        if (!hasPending) this.cleanBaselines.delete(normalized);
        return false;
      }
      const external =
        options.external ?? !this.wasRecentlyEditedByUser(normalized, at);
      const changed = await this.applyContentLocked(normalized, content, {
        external,
        at,
        deleted: !exists
      });
      if (changed) this.notifyChanged();
      return changed;
    });
  }

  private async applyContentLocked(
    path: string,
    content: string,
    options: { external: boolean; at: number; deleted: boolean }
  ): Promise<boolean> {
    const normalized = normalizeText(content);
    const current = this.pending.get(path);

    if (!current) {
      const baseline = this.cleanBaselines.get(path);
      if (baseline === undefined) {
        if (!options.external && !options.deleted) this.cleanBaselines.set(path, normalized);
        return false;
      }
      if (normalized === baseline) {
        if (options.external && options.deleted) this.cleanBaselines.delete(path);
        return false;
      }
      if (options.external) {
        if (options.deleted) this.cleanBaselines.delete(path);
        else this.cleanBaselines.set(path, normalized);
        return false;
      }
      const created = createPendingFromLocalChange(
        path,
        baseline,
        normalized,
        options.at,
        this.idFactory,
        options.deleted
      );
      if (!created) {
        this.cleanBaselines.set(path, normalized);
        return false;
      }
      this.cleanBaselines.delete(path);
      this.pending.set(path, created);
      await this.savePendingSafe(created);
      return true;
    }

    const result = applyCaptureToPending(current, normalized, {
      at: options.at,
      external: options.external,
      idFactory: this.idFactory
    });
    if (!result.changed) return false;
    if (result.note === null) {
      this.pending.delete(path);
      await this.removePendingSafe(path);
      if (options.external && options.deleted) this.cleanBaselines.delete(path);
      else this.cleanBaselines.set(path, normalized);
      return true;
    }
    if (options.deleted && !options.external) result.note.deleted = true;
    else delete result.note.deleted;
    this.pending.set(path, result.note);
    await this.savePendingSafe(result.note);
    return true;
  }

  /**
   * Refreshes every tracked note (or a filtered subset) before a commit.
   * Clean baselines outside excluded folders always count as local when they
   * differ; persisted pending snapshots use editor-activity recency to detect
   * an external overwrite and seal already-captured local diffs.
   */
  private async finalizeCapturesLocked(options: {
    at: number;
    paths?: Set<string>;
    editorOverride?: { path: string; content: string };
  }): Promise<void> {
    const settings = this.getSettings();
    const overridePath = options.editorOverride
      ? normalizeVaultPath(options.editorOverride.path)
      : undefined;
    const candidates = new Set<string>();
    for (const path of this.cleanBaselines.keys()) {
      if (!options.paths || options.paths.has(path)) candidates.add(path);
    }
    for (const path of this.pending.keys()) {
      if (!options.paths || options.paths.has(path)) candidates.add(path);
    }
    const target = resolvePeriodicPath(settings, options.at, this.configDir);
    const targetPath = target.ok ? target.path : undefined;

    for (const path of candidates) {
      if (targetPath && path === targetPath) {
        if (!this.pending.has(path)) this.cleanBaselines.delete(path);
        continue;
      }
      const pendingState = this.pending.get(path);
      const isOverride = overridePath === path;
      const exists = await this.vault.exists(path);
      let content = "";
      if (isOverride) {
        content = normalizeText(options.editorOverride?.content ?? "");
      } else if (exists) {
        content = normalizeText(await this.vault.read(path));
      }

      if (
        !pendingState &&
        (isLikelyBinaryExtension(path) ||
          isExcludedBySettings(path, settings, this.configDir))
      ) {
        this.cleanBaselines.delete(path);
        continue;
      }
      if (!isOverride && exists && isLikelyBinaryText(content)) {
        if (!pendingState) this.cleanBaselines.delete(path);
        continue;
      }

      if (!exists && !isOverride) {
        const recentLocal = this.wasRecentlyEditedByUser(path, options.at);
        if (pendingState) {
          await this.applyContentLocked(path, "", {
            external: !recentLocal,
            at: options.at,
            deleted: true
          });
        } else {
          const baseline = this.cleanBaselines.get(path) ?? "";
          if (baseline !== "" && recentLocal) {
            await this.applyContentLocked(path, "", {
              external: false,
              at: options.at,
              deleted: true
            });
          } else {
            this.cleanBaselines.delete(path);
          }
        }
        continue;
      }

      if (!pendingState && !this.cleanBaselines.has(path)) continue;
      const recentLocal = isOverride || this.wasRecentlyEditedByUser(path, options.at);
      const external = Boolean(pendingState) && !recentLocal;
      await this.applyContentLocked(path, content, {
        external,
        at: options.at,
        deleted: false
      });
    }
  }

  async commitAll(options: CommitOptions): Promise<CommitResult> {
    return this.mutex.runExclusive(async () => {
      try {
        return await this.commitAllLocked(options);
      } catch (error) {
        this.notifyChanged();
        return {
          ok: false,
          reason: "error",
          message: `记录变更时发生未预期错误：${errorText(error)}`
        };
      }
    });
  }

  private async commitAllLocked(options: CommitOptions): Promise<CommitResult> {
    const at = this.now();
    const settings = this.getSettings();
    const target = resolvePeriodicPath(settings, at, this.configDir);
    if (!target.ok) {
      return { ok: false, reason: "invalid-config", message: target.error };
    }
    const resolution = options.resolution ?? "normal";
    const filter = options.paths
      ? new Set(options.paths.map((path) => normalizeVaultPath(path)))
      : undefined;
    await this.applyRenamePatchesLocked();

    await this.finalizeCapturesLocked({
      at,
      paths: filter,
      editorOverride: options.editorOverride
        ? {
            path: normalizeVaultPath(options.editorOverride.path),
            content: options.editorOverride.content
          }
        : undefined
    });

    const targetPath = target.path;
    const skippedTargetNotes: string[] = [];
    const selected: PendingNote[] = [];
    for (const [path, note] of this.pending) {
      if (filter && !filter.has(path)) continue;
      if (path === targetPath) {
        skippedTargetNotes.push(path);
        continue;
      }
      if (hasPendingChanges(note)) selected.push(note);
    }
    selected.sort((a, b) => a.sourcePath.localeCompare(b.sourcePath));

    if (selected.length === 0) {
      if (this.pending.size === 0) this.lastConflict = null;
      this.notifyChanged();
      const message =
        skippedTargetNotes.length > 0
          ? "当前周期记录笔记本身不参与变更记录，没有其他待记录内容。"
          : options.trigger === "auto"
            ? ""
            : "没有待记录的变更。";
      return { ok: false, reason: "nothing", clearedNotes: [], message };
    }

    // Notes whose net diff is zero (typed and reverted) have nothing to append;
    // clear only their local churn and keep any real pending notes untouched.
    const notesWithBlocks = new Set<string>();
    for (const note of selected) {
      for (const segment of note.segments) {
        if (segment.steps.length > 0 && segmentStats(segment).total > 0) {
          notesWithBlocks.add(note.sourcePath);
          break;
        }
      }
    }
    const zeroNetNotes = selected.filter((note) => !notesWithBlocks.has(note.sourcePath));
    const clearedNotes: string[] = [];
    for (const note of zeroNetNotes) {
      clearedNotes.push(note.sourcePath);
      this.pending.delete(note.sourcePath);
      await this.removePendingSafe(note.sourcePath);
      const head = normalizeText(latestHeadText(note));
      let exists = false;
      try {
        exists = await this.vault.exists(note.sourcePath);
      } catch {
        exists = false;
      }
      if (!exists && head === "") this.cleanBaselines.delete(note.sourcePath);
      else this.cleanBaselines.set(note.sourcePath, head);
    }

    const plan = buildCommitPlan(
      selected.filter((note) => notesWithBlocks.has(note.sourcePath)),
      targetPath,
      at
    );
    if (plan.notes.length === 0) {
      this.notifyChanged();
      return {
        ok: false,
        reason: "nothing",
        clearedNotes,
        message:
          clearedNotes.length > 0
            ? "只有相互抵消的修改，没有可记录的净变化；已清空待记录缓存。"
            : "没有待记录的变更。"
      };
    }

    const summaryCounts = await this.attachSummaries(plan, settings, at);
    const style = styleOptionsFromSettings(settings);
    const records = this.buildStoredRecords(plan, style);
    const outcome = await this.writeTargetLocked(plan, records, resolution);
    if (!outcome.ok) {
      this.lastConflict = outcome.conflict;
      this.notifyChanged();
      return {
        ok: false,
        reason: "conflict",
        message: outcome.conflict.message,
        conflict: outcome.conflict,
        skippedTargetNotes
      };
    }

    if (resolution === "copy") {
      let originalBytes: Uint8Array | null = null;
      try {
        originalBytes = (await this.vault.exists(targetPath))
          ? await this.vault.readBytes(targetPath)
          : null;
      } catch {
        originalBytes = null;
      }
      if (originalBytes !== null) {
        const previous = this.targets[targetPath];
        this.targets[targetPath] = {
          lastHash: hashBytes(originalBytes),
          lastCommitAt: at,
          ...(previous?.lastCommitId ? { lastCommitId: previous.lastCommitId } : {})
        };
      } else {
        delete this.targets[targetPath];
      }
    } else {
      this.targets[targetPath] = {
        lastHash: hashBytes(outcome.finalBytes),
        lastCommitAt: at,
        lastCommitId: plan.commitId
      };
    }
    await this.saveTargetsSafe();

    const committedPaths: string[] = [];
    for (const notePlan of plan.notes) {
      const path = notePlan.sourcePath;
      committedPaths.push(path);
      this.pending.delete(path);
      await this.removePendingSafe(path);
      let exists = false;
      try {
        exists = await this.vault.exists(path);
      } catch {
        exists = false;
      }
      if (!exists && notePlan.latestHeadText === "") this.cleanBaselines.delete(path);
      else this.cleanBaselines.set(path, normalizeText(notePlan.latestHeadText));
    }

    this.lastConflict = null;
    this.notifyChanged();
    const success: CommitSuccess = {
      ok: true,
      targetPath,
      writePath: outcome.writePath,
      commitId: plan.commitId,
      createdAt: at,
      notesCommitted: committedPaths,
      stats: plan.stats,
      totalSteps: plan.totalSteps,
      createdTarget: outcome.created,
      resolution,
      aiFallbackCount: summaryCounts.aiFallback,
      aiUsedCount: summaryCounts.aiUsed,
      skippedTargetNotes
    };
    return success;
  }

  private async attachSummaries(
    plan: CommitPlan,
    settings: LedgerSettings,
    at: number
  ): Promise<{ aiUsed: number; aiFallback: number }> {
    const blocks = plan.notes.flatMap((note) => note.blocks);
    if (!settings.showAiSummary) {
      for (const block of blocks) delete block.summary;
      return { aiUsed: 0, aiFallback: 0 };
    }
    const dirtyNotes = new Set<string>();
    let aiUsed = 0;
    let aiFallback = 0;
    const summarySettings = {
      aiBaseUrl: settings.aiBaseUrl,
      aiModel: settings.aiModel,
      aiTimeoutSec: settings.aiTimeoutSec
    };

    await mapWithConcurrency(blocks, 3, async (block) => {
      const segment = block.segment;
      const key = summaryCacheKey(segment, settings.aiBaseUrl, settings.aiModel);
      let cached =
        segment.summary && segment.summary.key === key ? segment.summary : undefined;
      if (!cached) {
        const input: SummaryInput = {
          baseText: segment.baseText,
          headText: segment.headText,
          stats: block.stats,
          sourcePath: block.sourcePath
        };
        let result: AiSummaryResult;
        try {
          result = await this.summarizer.summarize(input, summarySettings);
        } catch {
          result = {
            source: "local",
            text: localFallbackSummary(input),
            reason: "failed"
          };
        }
        const record: SummaryRecord = {
          key,
          source: result.source,
          text: result.text,
          generatedAt: at
        };
        if (result.model) record.model = result.model;
        if (result.reason) record.reason = result.reason;
        cached = record;
        // Cache successful AI summaries and the stable "unconfigured" fallback;
        // transient failures retry on the next commit attempt.
        if (record.source === "ai" || record.reason === "unconfigured") {
          segment.summary = record;
          dirtyNotes.add(block.sourcePath);
        }
      }
      block.summary = { ...cached };
      if (cached.source === "ai") aiUsed += 1;
      else aiFallback += 1;
    });

    for (const path of dirtyNotes) {
      const note = this.pending.get(path);
      if (note) await this.savePendingSafe(note);
    }
    return { aiUsed, aiFallback };
  }

  private conflict(
    kind: ConflictKind,
    message: string,
    targetPath: string,
    plan: CommitPlan,
    actualHash?: string
  ): WriteOutcomeFail {
    const state = this.targets[targetPath];
    const conflict: CommitConflict = {
      kind,
      message,
      targetPath,
      at: this.now(),
      commitId: plan.commitId
    };
    if (state?.lastHash) conflict.expectedHash = state.lastHash;
    if (actualHash) conflict.actualHash = actualHash;
    return { ok: false, conflict };
  }

  private conflictCopyPath(targetPath: string, at: number, counter: number): string {
    const base = resolveConflictCopyPath(targetPath, at);
    if (counter <= 1) return base;
    if (base.toLowerCase().endsWith(".ncl.json.gz")) {
      return `${base.slice(0, -".ncl.json.gz".length)}-${counter}.ncl.json.gz`;
    }
    return base.replace(/\.md$/i, `-${counter}.md`);
  }

  private buildStoredRecords(
    plan: CommitPlan,
    style: ReturnType<typeof styleOptionsFromSettings>
  ): StoredRecord[] {
    const records: StoredRecord[] = [];
    const time = formatTime(plan.createdAt, "HH:mm");
    const dayKey = formatDayKey(plan.createdAt);
    let index = 0;
    for (const note of plan.notes) {
      for (const block of note.blocks) {
        const record: StoredRecord = {
          id: `${plan.commitId}:${index}`,
          markerId: plan.commitId,
          markerIndex: index,
          createdAt: plan.createdAt,
          dayKey,
          sourcePath: block.sourcePath,
          sourceName: block.displayName,
          timeStart: time,
          timeEnd: time,
          merged: false,
          deleted: block.deleted,
          sealedMode: block.segment.sealed ? "all" : "none",
          style: {
            showWordCount: style.showWordCount,
            showRatioBar: style.showRatioBar
          }
        };
        record.stats = { ...block.stats };
        if (block.summary) {
          if (block.summary.source === "ai") {
            record.summary = { source: "ai", text: block.summary.text };
          } else {
            record.summary = {
              source: "local",
              text: block.summary.text,
              label: `本地回退（${summaryReasonLabel(block.summary.reason)}）`
            };
          }
        }
        records.push(record);
        index += 1;
      }
    }
    return records;
  }

  private async writeTargetLocked(
    plan: CommitPlan,
    records: readonly StoredRecord[],
    resolution: "normal" | "merge" | "copy"
  ): Promise<WriteOutcome> {
    const targetPath = plan.targetPath;
    const targetState = this.targets[targetPath];
    const month = formatTime(plan.createdAt, "YYYY-MM");
    const markerIndexes = records.map((record) => record.markerIndex);
    const at = plan.createdAt;
    let writePath = targetPath;
    let existing = false;
    let existingBytes: Uint8Array | null = null;
    let existingDoc: RecordStoreDocument | null = null;

    if (resolution === "copy") {
      // Naming the copy from the earliest pending step keeps the path stable
      // across retries, so a copy written before a cleanup failure is detected
      // by its commit marker and never duplicated.
      const copyStamp = plan.notes
        .flatMap((note) => note.blocks)
        .reduce((min, block) => Math.min(min, block.firstStepAt), plan.createdAt);
      let counter = 1;
      writePath = this.conflictCopyPath(targetPath, copyStamp, counter);
      while (await this.vault.exists(writePath)) {
        try {
          const raw = await this.vault.readBytes(writePath);
          const doc = decodeRecordStore(raw, month);
          if (storeContainsCommit(doc, plan.commitId, markerIndexes)) {
            return {
              ok: true,
              finalBytes: raw,
              writePath,
              created: false,
              alreadyWritten: true
            };
          }
        } catch {
          // Occupied or unreadable copies are never overwritten; try a new name.
        }
        counter += 1;
        writePath = this.conflictCopyPath(targetPath, copyStamp, counter);
      }
      existing = false;
      existingBytes = null;
    } else {
      try {
        existing = await this.vault.exists(targetPath);
        if (existing) {
          existingBytes = await this.vault.readBytes(targetPath);
          try {
            existingDoc = decodeRecordStore(existingBytes, month);
          } catch (error) {
            return this.conflict(
              "target-unstable",
              `记录月片「${targetPath}」无法解析（可能损坏或正在同步）：${errorText(error)}。本次未写入，待记录 diff 已保留。`,
              targetPath,
              plan,
              hashBytes(existingBytes)
            );
          }
        }
      } catch (error) {
        let stillThere = false;
        try {
          stillThere = await this.vault.exists(targetPath);
        } catch {
          stillThere = false;
        }
        return this.conflict(
          stillThere ? "target-unstable" : "target-missing",
          stillThere
            ? `读取记录月片「${targetPath}」失败（可能正在同步）：${errorText(error)}。本次未写入，待记录 diff 已保留，请稍后重试。`
            : `记录月片「${targetPath}」在读取时消失或被移动，本次未写入，待记录 diff 已保留。`,
          targetPath,
          plan
        );
      }
      if (existingDoc && storeContainsCommit(existingDoc, plan.commitId, markerIndexes)) {
        return {
          ok: true,
          finalBytes: existingBytes as Uint8Array,
          writePath: targetPath,
          created: false,
          alreadyWritten: true
        };
      }
      if (!existing && resolution === "normal" && targetState?.lastHash) {
        return this.conflict(
          "target-missing",
          `记录月片「${targetPath}」在上次记录后消失或被移动，本次未写入，待记录 diff 已保留。`,
          targetPath,
          plan
        );
      }
      if (existing) {
        const originalBytes = existingBytes as Uint8Array;
        const currentHash = hashBytes(originalBytes);
        if (
          resolution === "normal" &&
          targetState?.lastHash &&
          currentHash !== targetState.lastHash
        ) {
          return this.conflict(
            "target-drift",
            `记录月片「${targetPath}」在两次记录之间被外部修改，为保留双方的修改记录，本次未写入，待记录 diff 已保留。`,
            targetPath,
            plan,
            currentHash
          );
        }
        if (this.stabilityDelayMs > 0) await sleep(this.stabilityDelayMs);
        let againBytes: Uint8Array | null = null;
        try {
          const stillExists = await this.vault.exists(targetPath);
          if (stillExists) againBytes = await this.vault.readBytes(targetPath);
        } catch {
          againBytes = null;
        }
        if (againBytes === null) {
          return this.conflict(
            "target-missing",
            `记录月片「${targetPath}」在写入前消失或被移动，本次未写入，待记录 diff 已保留。`,
            targetPath,
            plan
          );
        }
        if (hashBytes(againBytes) !== currentHash) {
          try {
            const againDoc = decodeRecordStore(againBytes, month);
            if (storeContainsCommit(againDoc, plan.commitId, markerIndexes)) {
              return {
                ok: true,
                finalBytes: againBytes,
                writePath: targetPath,
                created: false,
                alreadyWritten: true
              };
            }
          } catch {
            // Fall through to target-unstable.
          }
          return this.conflict(
            "target-unstable",
            `记录月片「${targetPath}」在读取后立刻发生变化（可能正在同步），本次未写入，待记录 diff 已保留，请稍后重试。`,
            targetPath,
            plan,
            hashBytes(againBytes)
          );
        }
        existingBytes = againBytes;
        if (!existingDoc) {
          try {
            existingDoc = decodeRecordStore(againBytes, month);
          } catch {
            existingDoc = null;
          }
        }
      }
    }

    let nextDoc: RecordStoreDocument;
    try {
      if (resolution === "copy") {
        nextDoc = appendRecordsToStore(null, month, records, at);
      } else if (existingDoc) {
        nextDoc = appendRecordsToStore(existingDoc, month, records, at);
      } else {
        nextDoc = appendRecordsToStore(null, month, records, at);
      }
    } catch (error) {
      return this.conflict(
        "write-failed",
        `生成记录月片「${writePath}」失败：${errorText(error)}。待记录 diff 已保留。`,
        targetPath,
        plan
      );
    }
    let nextBytes: Uint8Array;
    try {
      nextBytes = encodeRecordStore(nextDoc);
    } catch (error) {
      return this.conflict(
        "write-failed",
        `编码记录月片「${writePath}」失败：${errorText(error)}。待记录 diff 已保留。`,
        targetPath,
        plan
      );
    }
    const isCreateAttempt = !existing;
    try {
      if (existing) {
        await this.vault.modifyBytes(writePath, nextBytes);
      } else {
        await this.ensureParentFolders(writePath);
        if (await this.vault.exists(writePath)) {
          let currentBytes: Uint8Array | null = null;
          try {
            currentBytes = await this.vault.readBytes(writePath);
            const currentDoc = decodeRecordStore(currentBytes, month);
            if (storeContainsCommit(currentDoc, plan.commitId, markerIndexes)) {
              return {
                ok: true,
                finalBytes: currentBytes,
                writePath,
                created: false,
                alreadyWritten: true
              };
            }
          } catch {
            currentBytes = null;
          }
          return this.conflict(
            "target-unstable",
            `目标「${writePath}」在写入前已被外部创建（可能由其他设备或同步产生），本次未覆盖，待记录 diff 已保留，请稍后重试。`,
            targetPath,
            plan,
            currentBytes !== null ? hashBytes(currentBytes) : undefined
          );
        }
        await this.vault.createBytes(writePath, nextBytes);
      }
    } catch (error) {
      try {
        if (await this.vault.exists(writePath)) {
          const currentBytes = await this.vault.readBytes(writePath);
          try {
            const currentDoc = decodeRecordStore(currentBytes, month);
            if (storeContainsCommit(currentDoc, plan.commitId, markerIndexes)) {
              return {
                ok: true,
                finalBytes: currentBytes,
                writePath,
                created: false,
                alreadyWritten: true
              };
            }
          } catch {
            // Non-store content at the target is reported below without overwriting.
          }
          if (isCreateAttempt) {
            return this.conflict(
              "target-unstable",
              `目标「${writePath}」在创建时已存在（可能由其他设备或同步产生），本次未覆盖，待记录 diff 已保留，请稍后重试。`,
              targetPath,
              plan,
              hashBytes(currentBytes)
            );
          }
        }
      } catch {
        // Fall through to the original write error.
      }
      return this.conflict(
        "write-failed",
        `写入记录月片「${writePath}」失败：${errorText(error)}。待记录 diff 已保留。`,
        targetPath,
        plan
      );
    }

    if (this.verifyDelayMs > 0) await sleep(this.verifyDelayMs);
    let postExists = false;
    try {
      postExists = await this.vault.exists(writePath);
    } catch {
      postExists = false;
    }
    if (!postExists) {
      return this.conflict(
        "verify-failed",
        `写入后无法再读到记录月片「${writePath}」，可能被同步覆盖；待记录 diff 已保留。`,
        targetPath,
        plan
      );
    }
    let postBytes: Uint8Array;
    try {
      postBytes = await this.vault.readBytes(writePath);
    } catch (error) {
      return this.conflict(
        "verify-failed",
        `回读记录月片「${writePath}」失败：${errorText(error)}。待记录 diff 已保留。`,
        targetPath,
        plan
      );
    }
    try {
      const postDoc = decodeRecordStore(postBytes, month);
      if (!storeContainsCommit(postDoc, plan.commitId, markerIndexes)) {
        return this.conflict(
          "verify-failed",
          `写入后回读校验失败：记录月片「${writePath}」中未找到本次记录的完整标记，可能被同步覆盖或同时改写；待记录 diff 已保留。`,
          targetPath,
          plan,
          hashBytes(postBytes)
        );
      }
    } catch (error) {
      return this.conflict(
        "verify-failed",
        `写入后回读校验失败：记录月片「${writePath}」无法解析（${errorText(error)}）；待记录 diff 已保留。`,
        targetPath,
        plan,
        hashBytes(postBytes)
      );
    }
    return {
      ok: true,
      finalBytes: postBytes,
      writePath,
      created: !existing,
      alreadyWritten: false
    };
  }

  private async ensureParentFolders(filePath: string): Promise<void> {
    const segments = filePath.split("/");
    segments.pop();
    let current = "";
    for (const segment of segments) {
      current = current ? `${current}/${segment}` : segment;
      if (!(await this.vault.exists(current))) {
        try {
          await this.vault.createFolder(current);
        } catch (error) {
          if (!(await this.vault.exists(current))) throw error;
        }
      }
    }
  }

  async resolveConflict(mode: "merge" | "copy"): Promise<CommitResult> {
    return this.commitAll({ trigger: "manual", resolution: mode });
  }

  /**
   * Permanently removes one stored record from its monthly compressed store.
   * Only the selected record is removed: other records, pending diffs and
   * source notes are untouched. The target hash is refreshed after the
   * verified write so later commits do not treat the deletion as external drift.
   */
  async deleteRecord(targetPath: string, recordId: string): Promise<DeleteRecordResult> {
    return this.mutex.runExclusive(async () => {
      const normalizedPath = normalizeVaultPath(targetPath);
      const id = typeof recordId === "string" ? recordId.trim() : "";
      if (!id) {
        return {
          ok: false,
          reason: "invalid-path",
          message: "记录标识无效，未删除任何内容。"
        };
      }
      const root = normalizeVaultPath(this.getSettings().destinationRoot);
      const slash = normalizedPath.lastIndexOf("/");
      const fileName = slash >= 0 ? normalizedPath.slice(slash + 1) : normalizedPath;
      const monthInfo = parseRecordStoreFileName(fileName);
      if (!root || !monthInfo || normalizedPath !== `${root}/${fileName}`) {
        return {
          ok: false,
          reason: "invalid-path",
          message: "只能删除记录根目录直属的压缩月片中的记录，未删除任何内容。"
        };
      }
      const month = monthInfo.month;

      let currentBytes: Uint8Array;
      let currentDoc: RecordStoreDocument;
      try {
        if (!(await this.vault.exists(normalizedPath))) {
          return {
            ok: false,
            reason: "not-found",
            message: "记录月片已不存在，可能已被移动或删除。"
          };
        }
        currentBytes = await this.vault.readBytes(normalizedPath);
        currentDoc = decodeRecordStore(currentBytes, month);
      } catch (error) {
        return {
          ok: false,
          reason: "unreadable",
          message: `无法读取记录月片「${normalizedPath}」：${errorText(error)}`
        };
      }
      if (!currentDoc.records.some((record) => record.id === id)) {
        return {
          ok: false,
          reason: "not-found",
          message: "这条记录已不存在，可能已被删除。"
        };
      }

      // Guard against a sync write landing between the read and the rewrite:
      // if the file changes during the stability delay, restart from the latest
      // contents so external records are never dropped by this deletion.
      for (let attempt = 0; attempt < 2; attempt += 1) {
        if (attempt > 0) {
          try {
            if (!(await this.vault.exists(normalizedPath))) {
              return {
                ok: false,
                reason: "not-found",
                message: "记录月片在删除前消失或被移动，未删除记录。"
              };
            }
            currentBytes = await this.vault.readBytes(normalizedPath);
            currentDoc = decodeRecordStore(currentBytes, month);
          } catch (error) {
            return {
              ok: false,
              reason: "unreadable",
              message: `无法读取记录月片「${normalizedPath}」：${errorText(error)}`
            };
          }
          if (!currentDoc.records.some((record) => record.id === id)) {
            return {
              ok: false,
              reason: "not-found",
              message: "这条记录已不存在，可能已被删除。"
            };
          }
        }
        if (this.stabilityDelayMs > 0) await sleep(this.stabilityDelayMs);
        let againBytes: Uint8Array | null = null;
        try {
          if (await this.vault.exists(normalizedPath)) {
            againBytes = await this.vault.readBytes(normalizedPath);
          }
        } catch {
          againBytes = null;
        }
        if (againBytes === null) {
          return {
            ok: false,
            reason: "not-found",
            message: "记录月片在删除前消失或被移动，未删除记录。"
          };
        }
        if (hashBytes(againBytes) !== hashBytes(currentBytes)) {
          currentBytes = againBytes;
          try {
            currentDoc = decodeRecordStore(againBytes, month);
          } catch (error) {
            return {
              ok: false,
              reason: "unreadable",
              message: `无法读取记录月片「${normalizedPath}」：${errorText(error)}`
            };
          }
          continue;
        }

        const remaining = currentDoc.records.filter((record) => record.id !== id);
        let nextBytes: Uint8Array;
        try {
          nextBytes = encodeRecordStore({
            ...currentDoc,
            updatedAt: Math.max(this.now(), currentDoc.updatedAt),
            records: remaining
          });
        } catch (error) {
          return {
            ok: false,
            reason: "write-failed",
            message: `编码记录月片「${normalizedPath}」失败：${errorText(error)}`
          };
        }
        try {
          await this.vault.modifyBytes(normalizedPath, nextBytes);
        } catch (error) {
          return {
            ok: false,
            reason: "write-failed",
            message: `写入记录月片「${normalizedPath}」失败：${errorText(error)}`
          };
        }
        if (this.verifyDelayMs > 0) await sleep(this.verifyDelayMs);

        let postBytes: Uint8Array;
        try {
          if (!(await this.vault.exists(normalizedPath))) {
            throw new Error("记录月片不存在");
          }
          postBytes = await this.vault.readBytes(normalizedPath);
          const postDoc = decodeRecordStore(postBytes, month);
          if (postDoc.records.some((record) => record.id === id)) {
            throw new Error("目标记录仍然存在");
          }
          if (postDoc.records.length !== remaining.length) {
            throw new Error("回读记录数量与预期不一致");
          }
          const postIds = new Set(postDoc.records.map((record) => record.id));
          if (remaining.some((record) => !postIds.has(record.id))) {
            throw new Error("回读缺少其它记录");
          }
        } catch (error) {
          return {
            ok: false,
            reason: "verify-failed",
            message: `写入后回读校验失败：${errorText(error)}。请刷新后重试。`
          };
        }

        const previous = this.targets[normalizedPath];
        this.targets[normalizedPath] = {
          lastHash: hashBytes(postBytes),
          lastCommitAt: this.now(),
          ...(previous?.lastCommitId ? { lastCommitId: previous.lastCommitId } : {})
        };
        await this.saveTargetsSafe();
        if (this.lastConflict?.targetPath === normalizedPath) {
          this.lastConflict = null;
        }
        this.notifyChanged();
        return { ok: true, targetPath: normalizedPath, removedId: id };
      }
      return {
        ok: false,
        reason: "write-failed",
        message: "记录月片正在被其它操作修改，本次未删除记录，请稍后重试。"
      };
    });
  }

  /**
   * Merges duplicate record lines of the currently opened record file, grouped
   * by source note. This is the only explicit user command that rewrites record
   * lines; regular commits remain append-only. Non-record prose, singleton
   * records and line endings outside merged groups stay byte-identical.
   */
  async mergeCurrentRecordFile(
    recordPath: string,
    options: MergeCurrentRecordFileOptions = {}
  ): Promise<MergeRecordFileResult> {
    return this.mutex.runExclusive(async () => {
      try {
        return await this.mergeCurrentRecordFileLocked(
          normalizeVaultPath(recordPath),
          options
        );
      } catch (error) {
        return {
          ok: false,
          reason: "error",
          message: `合并当前记录文件时发生未预期错误：${errorText(error)}`
        };
      }
    });
  }

  private async mergeCurrentRecordFileLocked(
    recordPath: string,
    options: MergeCurrentRecordFileOptions
  ): Promise<MergeRecordFileResult> {
    if (!this.isMarkdown(recordPath)) {
      return {
        ok: false,
        reason: "error",
        message: "只能合并 Markdown 记录笔记。"
      };
    }
    if (isConflictCopyPath(recordPath)) {
      return {
        ok: false,
        reason: "error",
        message: "冲突副本只读保留，不能被合并或改写；请在主记录笔记上执行合并。"
      };
    }

    let diskRaw: string | null = null;
    try {
      if (await this.vault.exists(recordPath)) {
        diskRaw = await this.vault.read(recordPath);
      }
    } catch (error) {
      return {
        ok: false,
        reason: "error",
        message: `读取记录文件失败：${errorText(error)}`
      };
    }

    let sourceRaw: string;
    let fromEditor = false;
    if (options.content !== undefined) {
      if (diskRaw === null) {
        return {
          ok: false,
          reason: "error",
          message: `记录文件不存在：${recordPath}`
        };
      }
      fromEditor = normalizeEol(options.content) !== normalizeEol(diskRaw);
      sourceRaw = fromEditor ? options.content : diskRaw;
    } else {
      if (diskRaw === null) {
        return {
          ok: false,
          reason: "error",
          message: `记录文件不存在：${recordPath}`
        };
      }
      sourceRaw = diskRaw;
    }

    const at = this.now();

    // Idempotent pending cleanup: if an earlier commit already wrote all of
    // its line markers to this file but local cleanup failed, clear that
    // pending now so replacing markers below cannot cause a duplicate append.
    let pendingChanged = false;
    for (const note of [...this.pending.values()]) {
      if (!hasPendingChanges(note)) continue;
      const pendingPlan = buildCommitPlan([note], recordPath, at);
      const lineCount = pendingPlan.notes.reduce(
        (total, notePlan) => total + notePlan.blocks.length,
        0
      );
      if (lineCount === 0) continue;
      if (!hasCommitLines(sourceRaw, pendingPlan.commitId, lineCount)) continue;
      const sourcePath = note.sourcePath;
      this.pending.delete(sourcePath);
      await this.removePendingSafe(sourcePath);
      let sourceExists = false;
      try {
        sourceExists = await this.vault.exists(sourcePath);
      } catch {
        sourceExists = false;
      }
      const head = normalizeText(latestHeadText(note));
      if (!sourceExists && head === "") this.cleanBaselines.delete(sourcePath);
      else this.cleanBaselines.set(sourcePath, head);
      pendingChanged = true;
    }
    const notifyPendingIfNeeded = (): void => {
      if (!pendingChanged) return;
      pendingChanged = false;
      this.notifyChanged();
    };

    const parsed = parseRecordFile(sourceRaw);
    if (parsed.recordLines.length === 0) {
      notifyPendingIfNeeded();
      return {
        ok: false,
        reason: "nothing",
        message: "当前笔记中没有可识别的插件记录行，未做修改。"
      };
    }
    const duplicateGroups = parsed.groups.filter((group) => group.records.length >= 2);
    if (duplicateGroups.length === 0) {
      notifyPendingIfNeeded();
      return {
        ok: false,
        reason: "nothing",
        message: "当前记录文件没有可合并的重复记录（同一篇笔记至少两条记录）。"
      };
    }

    const settings = this.getSettings();
    const style = styleOptionsFromSettings(settings);
    const summarySettings = {
      aiBaseUrl: settings.aiBaseUrl,
      aiModel: settings.aiModel,
      aiTimeoutSec: settings.aiTimeoutSec
    };

    const usedMergeIds = new Set<string>();
    const plans: MergeGroupPlan[] = duplicateGroups.map((group) => {
      let mergeId = this.idFactory("merge", at);
      let attempt = 0;
      while (usedMergeIds.has(mergeId) && attempt < 20) {
        mergeId = this.idFactory("merge", at);
        attempt += 1;
      }
      if (usedMergeIds.has(mergeId)) {
        mergeId = `merge-${at.toString(36)}-${usedMergeIds.size + 1}`;
      }
      usedMergeIds.add(mergeId);
      return {
        group,
        aggregate: aggregateRecordGroup(group),
        mergeId
      };
    });

    let aiMergedGroups = 0;
    let localMergedGroups = 0;
    let reusedSummaryGroups = 0;
    if (settings.showAiSummary) {
      await mapWithConcurrency(plans, 3, async (plan) => {
        const distinct = plan.aggregate.distinctSummaries;
        if (distinct.length === 0) return;
        if (distinct.length === 1) {
          const only = distinct[0] as (typeof distinct)[number];
          plan.summary = { label: only.label, text: only.text };
          reusedSummaryGroups += 1;
          return;
        }
        const items: MergeSummaryItem[] = distinct.map((item) => ({
          ...(item.time ? { time: item.time } : {}),
          label: item.label,
          text: item.text
        }));
        const input: MergeSummaryInput = {
          noteName:
            plan.aggregate.alias ?? displayNameFromPath(plan.aggregate.linkTarget),
          items,
          ...(plan.aggregate.stats ? { stats: plan.aggregate.stats } : {})
        };
        let result: AiSummaryResult;
        try {
          result = await this.summarizer.mergeSummaries(input, summarySettings);
        } catch {
          result = {
            source: "local",
            text: localMergedSummary(items),
            reason: "failed"
          };
        }
        if (result.source === "ai" && result.text.trim()) {
          plan.summary = { label: "AI 总结", text: result.text.trim() };
          aiMergedGroups += 1;
        } else {
          const fallbackText = result.text.trim() || localMergedSummary(items);
          const reason = result.reason ?? "failed";
          plan.summary = {
            label: `本地合并（${summaryReasonLabel(reason)}）`,
            text: fallbackText
          };
          localMergedGroups += 1;
        }
      });
    }

    const replacements = new Map<string, string>();
    for (const plan of plans) {
      const aggregate = plan.aggregate;
      replacements.set(
        plan.group.key,
        renderMergedRecordLine({
          timeLabel: aggregate.timeLabel,
          linkTarget: aggregate.linkTarget,
          ...(aggregate.alias ? { alias: aggregate.alias } : {}),
          deletedAll: aggregate.deletedAll,
          sealedMode: aggregate.sealedMode,
          ...(aggregate.stats ? { stats: aggregate.stats } : {}),
          style,
          ...(plan.summary ? { summary: plan.summary } : {}),
          mergeId: plan.mergeId
        })
      );
    }
    const transformed = applyRecordGroupMerges(sourceRaw, replacements);
    if (transformed.mergedGroups === 0) {
      notifyPendingIfNeeded();
      return {
        ok: false,
        reason: "nothing",
        message: "当前记录文件没有可合并的重复记录（同一篇笔记至少两条记录）。"
      };
    }

    if (!fromEditor) {
      if (this.stabilityDelayMs > 0) await sleep(this.stabilityDelayMs);
      let latestRaw: string;
      try {
        if (!(await this.vault.exists(recordPath))) {
          notifyPendingIfNeeded();
          return {
            ok: false,
            reason: "error",
            message: "记录文件在合并前消失，本次未写入。"
          };
        }
        latestRaw = await this.vault.read(recordPath);
      } catch (error) {
        notifyPendingIfNeeded();
        return {
          ok: false,
          reason: "error",
          message: `合并前复读记录文件失败：${errorText(error)}`
        };
      }
      if (latestRaw !== sourceRaw) {
        notifyPendingIfNeeded();
        return {
          ok: false,
          reason: "error",
          message: "记录文件在合并前发生了变化（可能正在同步），本次未写入，请稍后重试。"
        };
      }
    }

    try {
      await this.vault.modify(recordPath, transformed.content);
    } catch (error) {
      notifyPendingIfNeeded();
      return {
        ok: false,
        reason: "error",
        message: `写入记录文件失败：${errorText(error)}`
      };
    }

    if (this.verifyDelayMs > 0) await sleep(this.verifyDelayMs);
    let postRaw: string;
    try {
      if (!(await this.vault.exists(recordPath))) {
        throw new Error("文件不存在");
      }
      postRaw = await this.vault.read(recordPath);
    } catch (error) {
      notifyPendingIfNeeded();
      return {
        ok: false,
        reason: "error",
        message: `回读记录文件失败：${errorText(error)}`
      };
    }
    if (normalizeEol(postRaw) !== normalizeEol(transformed.content)) {
      notifyPendingIfNeeded();
      return {
        ok: false,
        reason: "error",
        message:
          "写入后回读校验失败：记录文件在合并期间发生变化，未更新目标校验状态，请重试。"
      };
    }

    const previous = this.targets[recordPath];
    this.targets[recordPath] = {
      lastHash: hashText(postRaw),
      lastCommitAt: at,
      ...(previous?.lastCommitId ? { lastCommitId: previous.lastCommitId } : {})
    };
    await this.saveTargetsSafe();
    if (this.lastConflict?.targetPath === recordPath) {
      this.lastConflict = null;
    }
    this.notifyChanged();

    return {
      ok: true,
      recordPath,
      originalRecordLines: transformed.originalRecordLines,
      mergedSourceLines: transformed.mergedSourceLines,
      mergedGroups: transformed.mergedGroups,
      removedLines: transformed.removedLines,
      resultRecordLines: transformed.resultRecordLines,
      aiMergedGroups,
      localMergedGroups,
      reusedSummaryGroups
    };
  }

  /** Remaps tracked paths after an Obsidian folder rename. */
  async folderRenamed(oldFolder: string, newFolder: string): Promise<void> {
    await this.mutex.runExclusive(async () => {
      const from = normalizeVaultPath(oldFolder);
      const to = normalizeVaultPath(newFolder);
      if (!from || !to || from === to) return;
      const remap = (path: string): string => {
        if (path === from) return to;
        if (path.startsWith(`${from}/`)) return `${to}/${path.slice(from.length + 1)}`;
        return path;
      };
      let changed = false;

      const pendingEntries = [...this.pending.values()];
      for (const note of pendingEntries) {
        const oldPath = note.sourcePath;
        const newPath = remap(oldPath);
        if (newPath === oldPath) continue;
        this.pending.delete(oldPath);
        note.sourcePath = newPath;
        this.pending.set(newPath, note);
        await this.savePendingSafe(note);
        await this.removePendingSafe(oldPath);
        changed = true;
      }

      const baselineEntries = [...this.cleanBaselines.entries()];
      for (const [oldPath, text] of baselineEntries) {
        const newPath = remap(oldPath);
        if (newPath === oldPath) continue;
        this.cleanBaselines.delete(oldPath);
        if (!this.pending.has(newPath) && this.isTrackableSource(newPath, this.now())) {
          this.cleanBaselines.set(newPath, text);
        }
        changed = true;
      }

      let targetsChanged = false;
      for (const key of Object.keys(this.targets)) {
        const newKey = remap(key);
        if (newKey === key) continue;
        if (!this.targets[newKey]) this.targets[newKey] = this.targets[key] as TargetRecord;
        delete this.targets[key];
        targetsChanged = true;
      }
      if (targetsChanged) await this.saveTargetsSafe();
      await this.enqueueRenamePatch({
        from,
        to,
        folder: true,
        at: this.now()
      });
      if (changed || targetsChanged) this.notifyChanged();
    });
  }

  /**
   * Clears clean baselines for files outside the updated scope. Existing
   * pending diffs are deliberately kept so changing scope never discards
   * already-captured local changes.
   */
  async reconcileScope(): Promise<void> {
    await this.mutex.runExclusive(async () => {
      const at = this.now();
      let changed = false;
      for (const path of [...this.cleanBaselines.keys()]) {
        if (this.pending.has(path)) continue;
        if (this.isTrackableSource(path, at)) continue;
        this.cleanBaselines.delete(path);
        changed = true;
      }
      if (changed) this.notifyChanged();
    });
  }

  async discardAllPending(): Promise<{ removed: number }> {
    return this.mutex.runExclusive(async () => {
      const entries = [...this.pending.values()];
      for (const note of entries) {
        const path = note.sourcePath;
        this.pending.delete(path);
        await this.removePendingSafe(path);
        await this.resetDiscardBaselineLocked(path);
      }
      this.lastConflict = null;
      this.notifyChanged();
      return { removed: entries.length };
    });
  }

  /**
   * Discards local pending diffs for the given source paths only. Other
   * pending notes stay intact, target notes and conflict copies are never
   * touched, and a failed local deletion leaves that pending retryable.
   */
  async discardPending(
    paths: string[]
  ): Promise<{ removed: number; removedPaths: string[] }> {
    return this.mutex.runExclusive(async () => {
      const requested = new Set<string>();
      for (const raw of paths) {
        const normalized = normalizeVaultPath(raw);
        if (normalized) requested.add(normalized);
      }
      const removedPaths: string[] = [];
      for (const path of requested) {
        if (!this.pending.has(path)) continue;
        const removed = await this.removePendingSafe(path);
        if (!removed) {
          // Keep the failed entry (and conflict state) in memory so a later
          // retry can still remove it; the remaining paths are unaffected.
          continue;
        }
        this.pending.delete(path);
        removedPaths.push(path);
        await this.resetDiscardBaselineLocked(path);
      }
      if (this.pending.size === 0) this.lastConflict = null;
      this.notifyChanged();
      return { removed: removedPaths.length, removedPaths };
    });
  }

  async markAutoRun(at = this.now()): Promise<void> {
    await this.mutex.runExclusive(async () => {
      this.runtime = { ...this.runtime, lastAutoCommitAt: at };
      try {
        await this.store.saveRuntime(this.runtime);
      } catch (error) {
        this.warn(`无法保存自动记录运行状态：${errorText(error)}`);
      }
    });
  }

  getStatusSnapshot(): StatusSnapshot {
    let pendingNotes = 0;
    let pendingCharacters = 0;
    for (const note of this.pending.values()) {
      if (pendingStepCount(note) === 0) continue;
      pendingNotes += 1;
      pendingCharacters += pendingNoteStats(note).total;
    }
    return {
      pendingNotes,
      pendingCharacters,
      conflict: this.lastConflict ? { ...this.lastConflict } : null
    };
  }

  getPendingSnapshot(): PendingNote[] {
    return [...this.pending.values()].map((note) => ({
      schemaVersion: 1,
      sourcePath: note.sourcePath,
      segments: note.segments.map((segment) => ({
        ...segment,
        steps: segment.steps.map((step) => ({ ...step, stats: { ...step.stats } })),
        ...(segment.summary ? { summary: { ...segment.summary } } : {})
      })),
      updatedAt: note.updatedAt,
      ...(note.deleted ? { deleted: true } : {})
    }));
  }

}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isConflictCopyPath(path: string): boolean {
  const normalized = normalizeVaultPath(path);
  const slash = normalized.lastIndexOf("/");
  const name = slash >= 0 ? normalized.slice(slash + 1) : normalized;
  return name.includes(".冲突副本-") || name.includes(".sync-conflict-");
}
