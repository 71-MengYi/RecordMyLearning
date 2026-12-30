import { hashText } from "./hash";
import {
  parseReviewMottoCache,
  serializeReviewMottoCache,
  type ReviewMottoCacheEntry
} from "./review-motto";
import type {
  PendingNote,
  PendingSegment,
  RenamePatch,
  RuntimeState,
  StepRecord,
  SummaryRecord,
  TargetRecord
} from "./types";

export interface AdapterLike {
  exists(path: string): Promise<boolean>;
  read(path: string): Promise<string>;
  write(path: string, data: string): Promise<void>;
  remove(path: string): Promise<void>;
  mkdir(path: string): Promise<void>;
  rename(oldPath: string, newPath: string): Promise<void>;
  list(path: string): Promise<{ files: string[]; folders: string[] }>;
}

export interface LoadedLocalState {
  pending: PendingNote[];
  targets: Record<string, TargetRecord>;
  runtime: RuntimeState;
  warnings: string[];
}

export class LocalStore {
  readonly baseDir: string;
  readonly pendingDir: string;
  readonly targetsPath: string;
  readonly runtimePath: string;
  readonly secretsPath: string;
  readonly renamePatchesPath: string;
  readonly reviewMottoCachePath: string;
  private readonly adapter: AdapterLike;

  constructor(adapter: AdapterLike, baseDir: string) {
    this.adapter = adapter;
    const cleanBase = baseDir.replace(/\/+$/g, "");
    this.baseDir = cleanBase;
    this.pendingDir = `${cleanBase}/pending`;
    this.targetsPath = `${cleanBase}/targets.json`;
    this.runtimePath = `${cleanBase}/runtime.json`;
    this.secretsPath = `${cleanBase}/secrets.json`;
    this.renamePatchesPath = `${cleanBase}/rename-patches.json`;
    this.reviewMottoCachePath = `${cleanBase}/review-motto-cache.json`;
  }

  async init(): Promise<void> {
    await this.ensureDir(this.baseDir);
    await this.ensureDir(this.pendingDir);
  }

  private async ensureDir(path: string): Promise<void> {
    if (!(await this.adapter.exists(path))) {
      await this.adapter.mkdir(path);
    }
  }

  pendingFileFor(sourcePath: string): string {
    return `${this.pendingDir}/p-${hashText(sourcePath)}.json`;
  }

  async loadAll(): Promise<LoadedLocalState> {
    const warnings: string[] = [];
    const pending: PendingNote[] = [];
    try {
      const listing = await this.adapter.list(this.pendingDir);
      for (const file of listing.files.slice().sort()) {
        if (!file.endsWith(".json")) continue;
        try {
          const raw = await this.adapter.read(file);
          const parsed: unknown = JSON.parse(raw);
          if (isPendingNote(parsed)) {
            pending.push(parsed);
          } else {
            warnings.push(`忽略结构无效的本地记录文件：${file}`);
          }
        } catch {
          warnings.push(`本地记录文件损坏，已跳过：${file}`);
          try {
            await this.adapter.rename(
              file,
              `${file}.corrupt-${Date.now().toString(36)}`
            );
          } catch {
            // A failed quarantine rename must not prevent the plugin from loading.
          }
        }
      }
    } catch {
      warnings.push("无法读取本地待记录目录，将从空队列开始。");
    }
    const targets = await this.loadTargets(warnings);
    const runtime = await this.loadRuntime(warnings);
    return { pending, targets, runtime, warnings };
  }

  private async loadTargets(warnings: string[]): Promise<Record<string, TargetRecord>> {
    if (!(await this.adapter.exists(this.targetsPath))) return {};
    try {
      const raw = await this.adapter.read(this.targetsPath);
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return {};
      const result: Record<string, TargetRecord> = {};
      for (const [path, value] of Object.entries(parsed as Record<string, unknown>)) {
        if (
          value &&
          typeof value === "object" &&
          typeof (value as TargetRecord).lastHash === "string" &&
          typeof (value as TargetRecord).lastCommitAt === "number"
        ) {
          result[path] = {
            lastHash: (value as TargetRecord).lastHash,
            lastCommitAt: (value as TargetRecord).lastCommitAt,
            ...(typeof (value as TargetRecord).lastCommitId === "string"
              ? { lastCommitId: (value as TargetRecord).lastCommitId }
              : {})
          };
        }
      }
      return result;
    } catch {
      warnings.push("目标笔记校验状态损坏，已重置；下次写入会重新建立基线。");
      return {};
    }
  }

  private async loadRuntime(warnings: string[]): Promise<RuntimeState> {
    if (!(await this.adapter.exists(this.runtimePath))) return {};
    try {
      const parsed: unknown = JSON.parse(await this.adapter.read(this.runtimePath));
      if (!parsed || typeof parsed !== "object") return {};
      const last = (parsed as RuntimeState).lastAutoCommitAt;
      return typeof last === "number" && Number.isFinite(last) ? { lastAutoCommitAt: last } : {};
    } catch {
      warnings.push("自动记录运行状态损坏，将重新排程。");
      return {};
    }
  }

  async savePending(note: PendingNote): Promise<void> {
    await this.ensureDir(this.pendingDir);
    await this.adapter.write(this.pendingFileFor(note.sourcePath), JSON.stringify(note));
  }

  async removePending(sourcePath: string): Promise<void> {
    const path = this.pendingFileFor(sourcePath);
    if (await this.adapter.exists(path)) {
      await this.adapter.remove(path);
    }
  }

  async saveTargets(targets: Record<string, TargetRecord>): Promise<void> {
    await this.ensureDir(this.baseDir);
    await this.adapter.write(this.targetsPath, JSON.stringify(targets, null, 2));
  }

  async saveRuntime(runtime: RuntimeState): Promise<void> {
    await this.ensureDir(this.baseDir);
    await this.adapter.write(this.runtimePath, JSON.stringify(runtime, null, 2));
  }

  async loadRenamePatches(): Promise<RenamePatch[]> {
    if (!(await this.adapter.exists(this.renamePatchesPath))) return [];
    try {
      const parsed: unknown = JSON.parse(await this.adapter.read(this.renamePatchesPath));
      if (!Array.isArray(parsed)) return [];
      const patches: RenamePatch[] = [];
      for (const value of parsed) {
        if (!value || typeof value !== "object") continue;
        const item = value as Partial<RenamePatch>;
        if (
          typeof item.from === "string" &&
          typeof item.to === "string" &&
          typeof item.folder === "boolean" &&
          typeof item.at === "number" &&
          Number.isFinite(item.at)
        ) {
          patches.push({
            from: item.from,
            to: item.to,
            folder: item.folder,
            at: item.at
          });
        }
      }
      return patches;
    } catch {
      return [];
    }
  }

  async saveRenamePatches(patches: readonly RenamePatch[]): Promise<void> {
    if (patches.length === 0) {
      if (await this.adapter.exists(this.renamePatchesPath)) {
        await this.adapter.remove(this.renamePatchesPath);
      }
      return;
    }
    await this.ensureDir(this.baseDir);
    await this.adapter.write(this.renamePatchesPath, JSON.stringify(patches, null, 2));
  }

  async loadSecrets(): Promise<{ apiKey?: string }> {
    if (!(await this.adapter.exists(this.secretsPath))) return {};
    try {
      const parsed: unknown = JSON.parse(await this.adapter.read(this.secretsPath));
      if (parsed && typeof parsed === "object" && typeof (parsed as { apiKey?: unknown }).apiKey === "string") {
        return { apiKey: (parsed as { apiKey: string }).apiKey };
      }
    } catch {
      // Fall through to an empty secret; the settings UI lets the user re-enter it.
    }
    return {};
  }

  async saveSecrets(secrets: { apiKey?: string }): Promise<void> {
    await this.ensureDir(this.baseDir);
    await this.adapter.write(this.secretsPath, JSON.stringify(secrets, null, 2));
  }

  async loadReviewMottoCache(): Promise<ReviewMottoCacheEntry[]> {
    if (!(await this.adapter.exists(this.reviewMottoCachePath))) return [];
    try {
      const raw = await this.adapter.read(this.reviewMottoCachePath);
      return parseReviewMottoCache(JSON.parse(raw));
    } catch {
      return [];
    }
  }

  async saveReviewMottoCache(entries: readonly ReviewMottoCacheEntry[]): Promise<void> {
    await this.ensureDir(this.baseDir);
    await this.adapter.write(this.reviewMottoCachePath, serializeReviewMottoCache(entries));
  }

  async removeReviewMottoCache(): Promise<void> {
    if (await this.adapter.exists(this.reviewMottoCachePath)) {
      await this.adapter.remove(this.reviewMottoCachePath);
    }
  }
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function isSummaryRecord(value: unknown): value is SummaryRecord {
  if (!value || typeof value !== "object") return false;
  const record = value as Partial<SummaryRecord>;
  return (
    typeof record.key === "string" &&
    (record.source === "ai" || record.source === "local") &&
    typeof record.text === "string" &&
    typeof record.generatedAt === "number"
  );
}

function isStepRecord(value: unknown): value is StepRecord {
  if (!value || typeof value !== "object") return false;
  const step = value as Partial<StepRecord>;
  const stats = step.stats;
  return (
    typeof step.id === "string" &&
    typeof step.at === "number" &&
    Boolean(stats) &&
    isNonNegativeInteger(stats?.added) &&
    isNonNegativeInteger(stats?.removed) &&
    isNonNegativeInteger(stats?.modified) &&
    isNonNegativeInteger(stats?.total)
  );
}

function isPendingSegment(value: unknown): value is PendingSegment {
  if (!value || typeof value !== "object") return false;
  const segment = value as Partial<PendingSegment>;
  return (
    typeof segment.id === "string" &&
    typeof segment.baseText === "string" &&
    typeof segment.headText === "string" &&
    Array.isArray(segment.steps) &&
    segment.steps.every(isStepRecord) &&
    typeof segment.nextStepSeq === "number" &&
    Number.isInteger(segment.nextStepSeq) &&
    (segment.summary === undefined || isSummaryRecord(segment.summary))
  );
}

export function isPendingNote(value: unknown): value is PendingNote {
  if (!value || typeof value !== "object") return false;
  const note = value as Partial<PendingNote>;
  return (
    note.schemaVersion === 1 &&
    typeof note.sourcePath === "string" &&
    note.sourcePath.length > 0 &&
    Array.isArray(note.segments) &&
    note.segments.length > 0 &&
    note.segments.every(isPendingSegment) &&
    typeof note.updatedAt === "number"
  );
}
