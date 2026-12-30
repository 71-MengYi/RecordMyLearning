import { OpenAiCompatibleSummarizer, type AiSummaryClient, type AiSummaryResult, type MergeSummaryInput, type SummaryInput, type SummarySettings, type HttpRequester, type HttpRequest, type HttpResponse } from "../src/core/ai";
import { LedgerService } from "../src/core/ledger";
import { LocalStore, type AdapterLike } from "../src/core/local-store";
import { decodeRecordStore } from "../src/core/record-store";
import { renderStoredMonthMarkdown } from "../src/core/record-export";
import { DEFAULT_SETTINGS, type LedgerSettings } from "../src/settings-model";

export const LOCAL_BASE = ".obsidian/plugins/record-my-learning/local";

function parentDirs(path: string): string[] {
  const parts = path.split("/");
  parts.pop();
  const result: string[] = [];
  let current = "";
  for (const part of parts) {
    current = current ? `${current}/${part}` : part;
    result.push(current);
  }
  return result;
}

export class MemoryFileSystem {
  readonly files = new Map<string, string>();
  readonly bytesFiles = new Map<string, Uint8Array>();
  readonly dirs = new Set<string>();
  failNextModify: Error | null = null;
  failNextCreate: Error | null = null;
  failNextRemove: Error | null = null;
  readonly appendCalls: Array<{ path: string; data: string }> = [];
  readonly createCalls: Array<{ path: string; data: string }> = [];
  readonly modifyCalls: Array<{ path: string; data: string }> = [];
  readonly modifyBytesCalls: Array<{ path: string; data: Uint8Array }> = [];
  readonly createBytesCalls: Array<{ path: string; data: Uint8Array }> = [];
  onBeforeModify: ((path: string) => void) | null = null;
  onAfterModify: ((path: string) => void) | null = null;
  onBeforeCreate: ((path: string) => void) | null = null;
  onAfterCreate: ((path: string) => void) | null = null;
  onBeforeRead: ((path: string) => void) | null = null;
  onBeforeAppend: ((path: string) => void) | null = null;

  private ensureParents(path: string): void {
    for (const dir of parentDirs(path)) this.dirs.add(dir);
  }

  exists(path: string): boolean {
    return this.files.has(path) || this.bytesFiles.has(path) || this.dirs.has(path);
  }

  read(path: string): string {
    const content = this.files.get(path);
    if (content === undefined) {
      // Test-only compatibility view: expose the legacy Markdown rendering of
      // compressed monthly stores when a test reads the former YYYY-MM.md path.
      const match = /^(.*\/)?(\d{4}-\d{2})\.md$/.exec(path);
      if (match) {
        const storePath = path.replace(/\.md$/, ".ncl.json.gz");
        const bytes = this.bytesFiles.get(storePath);
        if (bytes) {
          const doc = decodeRecordStore(bytes, match[2] as string);
          return renderStoredMonthMarkdown(match[2] as string, doc.records);
        }
      }
      throw new Error(`ENOENT: ${path}`);
    }
    return content;
  }

  writeRaw(path: string, content: string): void {
    this.files.set(path, content);
    this.ensureParents(path);
  }

  deleteRaw(path: string): void {
    this.files.delete(path);
    this.bytesFiles.delete(path);
  }

  readBytes(path: string): Uint8Array {
    const content = this.bytesFiles.get(path);
    if (content === undefined) throw new Error(`ENOENT: ${path}`);
    return content.slice();
  }

  writeBytes(path: string, content: Uint8Array): void {
    this.bytesFiles.set(path, content.slice());
    this.ensureParents(path);
  }

  mkdirp(path: string): void {
    for (const dir of [...parentDirs(`${path}/x`), path]) this.dirs.add(dir);
  }

  adapter: AdapterLike = {
    exists: async (path) => this.exists(path),
    read: async (path) => this.read(path),
    write: async (path, data) => {
      this.writeRaw(path, data);
    },
    remove: async (path) => {
      if (this.failNextRemove) {
        const error = this.failNextRemove;
        this.failNextRemove = null;
        throw error;
      }
      if (!this.files.delete(path) && !this.bytesFiles.delete(path)) {
        throw new Error(`ENOENT: ${path}`);
      }
    },
    mkdir: async (path) => {
      this.mkdirp(path);
    },
    rename: async (oldPath, newPath) => {
      if (this.files.has(oldPath)) {
        this.files.set(newPath, this.read(oldPath));
        this.files.delete(oldPath);
      } else if (this.bytesFiles.has(oldPath)) {
        this.bytesFiles.set(newPath, this.readBytes(oldPath));
        this.bytesFiles.delete(oldPath);
      } else if (this.dirs.has(oldPath)) {
        this.dirs.delete(oldPath);
        this.dirs.add(newPath);
      } else {
        throw new Error(`ENOENT: ${oldPath}`);
      }
    },
    list: async (path) => {
      const prefix = `${path}/`;
      const files: string[] = [];
      const folders = new Set<string>();
      for (const file of this.files.keys()) {
        if (!file.startsWith(prefix)) continue;
        const remainder = file.slice(prefix.length);
        const slash = remainder.indexOf("/");
        if (slash === -1) files.push(file);
        else folders.add(`${prefix}${remainder.slice(0, slash)}`);
      }
      for (const file of this.bytesFiles.keys()) {
        if (!file.startsWith(prefix)) continue;
        const remainder = file.slice(prefix.length);
        const slash = remainder.indexOf("/");
        if (slash === -1) files.push(file);
        else folders.add(`${prefix}${remainder.slice(0, slash)}`);
      }
      for (const dir of this.dirs) {
        if (!dir.startsWith(prefix)) continue;
        const remainder = dir.slice(prefix.length);
        if (remainder && !remainder.includes("/")) folders.add(dir);
      }
      return { files: files.sort(), folders: [...folders].sort() };
    }
  };

  vault = {
    exists: async (path: string) => this.exists(path),
    read: async (path: string) => {
      this.onBeforeRead?.(path);
      return this.read(path);
    },
    create: async (path: string, data: string) => {
      this.onBeforeCreate?.(path);
      if (this.failNextCreate) {
        const error = this.failNextCreate;
        this.failNextCreate = null;
        throw error;
      }
      if (this.files.has(path)) throw new Error("File already exists.");
      this.writeRaw(path, data);
      this.createCalls.push({ path, data });
      this.onAfterCreate?.(path);
    },
    modify: async (path: string, data: string) => {
      this.onBeforeModify?.(path);
      if (this.failNextModify) {
        const error = this.failNextModify;
        this.failNextModify = null;
        throw error;
      }
      if (!this.files.has(path)) throw new Error(`ENOENT: ${path}`);
      this.files.set(path, data);
      this.modifyCalls.push({ path, data });
      this.onAfterModify?.(path);
    },
    append: async (path: string, data: string) => {
      this.onBeforeAppend?.(path);
      if (this.failNextModify) {
        const error = this.failNextModify;
        this.failNextModify = null;
        throw error;
      }
      if (!this.files.has(path)) throw new Error(`ENOENT: ${path}`);
      this.files.set(path, this.read(path) + data);
      this.appendCalls.push({ path, data });
      this.onAfterModify?.(path);
    },
    readBytes: async (path: string) => {
      this.onBeforeRead?.(path);
      return this.readBytes(path);
    },
    createBytes: async (path: string, data: Uint8Array) => {
      this.onBeforeCreate?.(path);
      if (this.failNextCreate) {
        const error = this.failNextCreate;
        this.failNextCreate = null;
        throw error;
      }
      if (this.exists(path)) throw new Error("File already exists.");
      this.writeBytes(path, data);
      this.createBytesCalls.push({ path, data: data.slice() });
      this.onAfterCreate?.(path);
    },
    modifyBytes: async (path: string, data: Uint8Array) => {
      this.onBeforeModify?.(path);
      if (this.failNextModify) {
        const error = this.failNextModify;
        this.failNextModify = null;
        throw error;
      }
      if (!this.bytesFiles.has(path)) throw new Error(`ENOENT: ${path}`);
      this.bytesFiles.set(path, data.slice());
      this.modifyBytesCalls.push({ path, data: data.slice() });
      this.onAfterModify?.(path);
    },
    rename: async (oldPath: string, newPath: string) => {
      if (this.files.has(oldPath)) {
        this.files.set(newPath, this.read(oldPath));
        this.files.delete(oldPath);
      } else if (this.bytesFiles.has(oldPath)) {
        this.bytesFiles.set(newPath, this.readBytes(oldPath));
        this.bytesFiles.delete(oldPath);
      } else {
        throw new Error(`ENOENT: ${oldPath}`);
      }
      this.ensureParents(newPath);
    },
    list: async (path: string) => this.adapter.list(path),
    createFolder: async (path: string) => {
      if (this.dirs.has(path)) throw new Error("Folder already exists.");
      this.mkdirp(path);
    }
  };
}

export class FakeSummarizer implements AiSummaryClient {
  calls: SummaryInput[] = [];
  mergeCalls: MergeSummaryInput[] = [];
  result: AiSummaryResult | ((input: SummaryInput) => Promise<AiSummaryResult> | AiSummaryResult) = {
    source: "ai",
    text: "补充了新的说明段落。",
    model: "test-model"
  };
  mergeResult:
    | AiSummaryResult
    | ((input: MergeSummaryInput) => Promise<AiSummaryResult> | AiSummaryResult) = {
    source: "ai",
    text: "合并后的总结。",
    model: "test-model"
  };
  testResult: { ok: boolean; message: string } = { ok: true, message: "连接成功" };
  testCalls: Array<{ settings: SummarySettings; apiKey: string }> = [];

  async summarize(input: SummaryInput, _settings: SummarySettings): Promise<AiSummaryResult> {
    this.calls.push(input);
    return typeof this.result === "function" ? this.result(input) : { ...this.result };
  }

  async mergeSummaries(
    input: MergeSummaryInput,
    _settings: SummarySettings
  ): Promise<AiSummaryResult> {
    this.mergeCalls.push(input);
    return typeof this.mergeResult === "function"
      ? this.mergeResult(input)
      : { ...this.mergeResult };
  }

  async testConnection(
    settings: SummarySettings,
    apiKey: string
  ): Promise<{ ok: boolean; message: string }> {
    this.testCalls.push({ settings, apiKey });
    return { ...this.testResult };
  }
}

export class FakeHttp {
  requests: HttpRequest[] = [];
  handler: (request: HttpRequest) => Promise<HttpResponse> | HttpResponse = () => ({
    status: 200,
    text: JSON.stringify({ choices: [{ message: { content: "连接成功" } }] })
  });

  requester: HttpRequester = async (request) => {
    this.requests.push(request);
    return this.handler(request);
  };
}

export interface HarnessOptions {
  settings?: Partial<LedgerSettings>;
  startAt?: number;
  summarizer?: FakeSummarizer;
  fs?: MemoryFileSystem;
  store?: LocalStore;
  stabilityDelayMs?: number;
  verifyDelayMs?: number;
}

export function createHarness(options: HarnessOptions = {}) {
  const fs = options.fs ?? new MemoryFileSystem();
  const startAt = options.startAt ?? new Date(2026, 11, 25, 9, 41, 0).getTime();
  let clock = startAt;
  let idCounter = 0;
  const settings: LedgerSettings = {
    ...DEFAULT_SETTINGS,
    showAiSummary: false,
    ...options.settings,
    excludedFolders: [
      ...(options.settings?.excludedFolders ?? DEFAULT_SETTINGS.excludedFolders)
    ],
    includedExtensions: [
      ...(options.settings?.includedExtensions ?? DEFAULT_SETTINGS.includedExtensions)
    ],
    excludedExtensions: [
      ...(options.settings?.excludedExtensions ?? DEFAULT_SETTINGS.excludedExtensions)
    ]
  };
  const store = options.store ?? new LocalStore(fs.adapter, LOCAL_BASE);
  const summarizer = options.summarizer ?? new FakeSummarizer();
  let changeCount = 0;
  const warnings: string[] = [];
  const service = new LedgerService({
    store,
    vault: fs.vault,
    getSettings: () => settings,
    summarizer,
    now: () => clock,
    idFactory: (prefix, at) => `${prefix}-${at.toString(36)}-${(++idCounter).toString(36)}`,
    stabilityDelayMs: options.stabilityDelayMs ?? 0,
    verifyDelayMs: options.verifyDelayMs ?? 0,
    onChange: () => {
      changeCount += 1;
    },
    onWarning: (message) => warnings.push(message)
  });
  return {
    fs,
    store,
    settings,
    summarizer,
    service,
    warnings,
    now: () => clock,
    setNow: (value: number) => {
      clock = value;
    },
    advance: (ms: number) => {
      clock += ms;
      return clock;
    },
    get changeCount() {
      return changeCount;
    },
    async init() {
      await service.init();
      return service;
    },
    async open(path: string, content?: string) {
      if (content !== undefined) fs.writeRaw(path, content);
      await service.noteOpened(path, fs.read(path));
    },
    async localEdit(path: string, content: string, capture = true) {
      fs.writeRaw(path, content);
      service.markLocalEdit(path, clock);
      if (capture) await service.capturePath(path, { external: false, at: clock });
    },
    async externalWrite(path: string, content: string, capture = true) {
      fs.writeRaw(path, content);
      if (capture) await service.capturePath(path, { external: true, at: clock });
    }
  };
}

export type Harness = ReturnType<typeof createHarness>;

export function makeOpenAiSummarizer(apiKey = "test-key") {
  const http = new FakeHttp();
  const summarizer = new OpenAiCompatibleSummarizer(async () => apiKey, http.requester);
  return { http, summarizer };
}
