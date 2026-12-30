import {
  FileSystemAdapter,
  MarkdownView,
  Notice,
  Plugin,
  TFile,
  TFolder,
  normalizePath,
  setIcon,
  type MarkdownFileInfo,
  type TAbstractFile
} from "obsidian";
import { AutoCommitScheduler } from "./auto-scheduler";
import { OpenAiCompatibleSummarizer } from "./core/ai";
import { LedgerService, type StatusSnapshot } from "./core/ledger";
import { LocalStore } from "./core/local-store";
import { pendingNoteStats } from "./core/pending";
import { extensionFromPath, normalizeExtensionList } from "./core/extensions";
import { buildExportMarkdownFiles } from "./core/record-export";
import { decodeRecordStore, parseRecordStoreFileName } from "./core/record-store";
import {
  ReviewMottoService,
  type ReviewMottoResult
} from "./core/review-motto";
import { formatTime } from "./core/time";
import {
  formatAutoSchedule,
  formatDateTime,
  isExcludedBySettings,
  resolvePeriodicPath
} from "./core/paths";
import {
  isLikelyBinaryExtension,
  type ScopeSelection
} from "./core/scope";
import type { CommitOptions, CommitResult } from "./core/types";
import {
  ConfirmModal,
  ConflictModal,
  type ConflictModalHost,
  type ConflictModalInfo
} from "./modals";
import { createObsidianVaultIO, obsidianHttpRequester } from "./obsidian-io";
import { ApiKeyStore } from "./secrets";
import { NoteChangeLedgerSettingTab } from "./settings-tab";
import {
  applySettingsInPlace,
  cloneSettings,
  mergeExternalSettings,
  settingsEqual
} from "./settings-merge";
import {
  DEFAULT_SETTINGS,
  normalizeExcludedFolders,
  normalizeSettings,
  type LedgerSettings
} from "./settings-model";
import { resultFromCommit, type RecordPanelOperationResult } from "./ui/panel-model";
import { registerReadingEnhancer } from "./ui/reading-view";
import {
  RECORD_PANEL_VIEW_TYPE,
  RecordPanelView,
  type RecordPanelConflictInfo,
  type RecordPanelHost
} from "./ui/record-panel-view";
import {
  REVIEW_VIEW_TYPE,
  ReviewView,
  type RecordDeleteRequest,
  type ReviewViewHost
} from "./ui/review-view";
import {
  ExportRecordsModal,
  type ExportRecordsRequest,
  type ExportRecordsResult,
  type ExportScope,
  type ExportModalHost
} from "./ui/export-modal";

const CAPTURE_DEBOUNCE_MS = 1200;

export default class NoteChangeLedgerPlugin extends Plugin implements ConflictModalHost {
  settings: LedgerSettings = { ...DEFAULT_SETTINGS };
  service!: LedgerService;
  scheduler!: AutoCommitScheduler;

  private store!: LocalStore;
  private keyStore!: ApiKeyStore;
  private summarizer!: OpenAiCompatibleSummarizer;
  private mottoService!: ReviewMottoService;
  private statusBarEl: HTMLElement | null = null;
  private ribbonEl: HTMLElement | null = null;
  private reviewRibbonEl: HTMLElement | null = null;
  private settingsTab: NoteChangeLedgerSettingTab | null = null;
  private readonly captureTimers = new Map<string, number>();
  private readonly captureHints = new Map<string, boolean>();
  private readonly viewActions = new WeakSet<MarkdownView>();
  private manualCommitInFlight = false;
  private layoutReadyHandled = false;
  private persistedTargetConfig: { root: string } | null = null;
  private persistedSettings: LedgerSettings | null = null;
  private lastOperationResult: RecordPanelOperationResult | null = null;

  async onload(): Promise<void> {
    await this.loadSettings();
    this.persistedSettings = cloneSettings(this.settings);
    const pluginDir = `${this.app.vault.configDir}/plugins/${this.manifest.id}`;
    this.store = new LocalStore(this.app.vault.adapter, `${pluginDir}/local`);
    this.keyStore = new ApiKeyStore(this.app, this.store);
    this.summarizer = new OpenAiCompatibleSummarizer(
      () => this.keyStore.get(),
      obsidianHttpRequester
    );
    this.service = new LedgerService({
      store: this.store,
      vault: createObsidianVaultIO(this.app),
      getSettings: () => this.settings,
      summarizer: this.summarizer,
      onChange: () => this.onLedgerChanged(),
      onWarning: (message) => console.warn(`[record-my-learning] ${message}`)
    });
    await this.service.init();
    for (const warning of this.service.getWarnings()) {
      console.warn(`[record-my-learning] ${warning}`);
    }
    this.mottoService = new ReviewMottoService({
      store: this.store,
      getSettings: () => this.settings,
      generate: (context, settings, variation) =>
        this.summarizer.generateReviewMotto(context, settings, variation),
      now: () => Date.now(),
      onWarning: (message) => console.warn(`[record-my-learning] ${message}`)
    });
    await this.mottoService.init();
    this.persistedTargetConfig = { root: this.settings.destinationRoot };

    // Both custom views depend on ready ledger/settings hosts. Views are
    // registered once; Obsidian owns their lifecycle and restores/moves leaves.
    const panelHost = this.createPanelHost();
    const reviewHost = this.createReviewHost();
    this.registerView(RECORD_PANEL_VIEW_TYPE, (leaf) => new RecordPanelView(leaf, panelHost));
    this.registerView(REVIEW_VIEW_TYPE, (leaf) => new ReviewView(leaf, reviewHost));
    registerReadingEnhancer(this);

    this.statusBarEl = this.addStatusBarItem();
    this.statusBarEl.addClass("ncl-status");
    // The status bar item is a role=button widget. Native <button> semantics
    // do not apply to Obsidian's status bar element, so make it focusable and
    // give Enter/Space the same action as a mouse click (open the panel).
    this.statusBarEl.setAttribute("role", "button");
    this.statusBarEl.setAttribute("tabindex", "0");
    this.registerDomEvent(this.statusBarEl, "click", () => {
      void this.openRecordPanel();
    });
    this.registerDomEvent(this.statusBarEl, "keydown", (event: KeyboardEvent) => {
      if (event.key !== "Enter" && event.key !== " " && event.key !== "Spacebar") return;
      if (event.repeat || event.isComposing) return;
      // Space would scroll the workspace by default; activate on keydown.
      event.preventDefault();
      void this.openRecordPanel();
    });
    this.ribbonEl = this.addRibbonIcon("history", "打开记录面板", () => {
      void this.openRecordPanel();
    });
    this.ribbonEl.addClass("ncl-ribbon");
    this.reviewRibbonEl = this.addRibbonIcon("calendar-days", "打开回顾", () => {
      void this.openReviewView();
    });
    this.reviewRibbonEl.addClass("ncl-ribbon");
    this.reviewRibbonEl.setAttribute("aria-label", "打开回顾");

    this.settingsTab = new NoteChangeLedgerSettingTab(this.app, this);
    this.addSettingTab(this.settingsTab);

    this.scheduler = new AutoCommitScheduler({
      getIntervalHours: () => this.settings.autoCommitHours,
      getLastRunAt: () => this.service.getRuntime().lastAutoCommitAt,
      run: () => this.runAutoCommit(),
      markRun: (at) => this.service.markAutoRun(at),
      onChange: () => this.refreshStatus(),
      onError: (error) => {
        console.error("[record-my-learning] 自动记录调度出错", error);
      }
    });

    this.registerCommands();
    this.registerEvents();
    this.refreshStatus();
    this.app.workspace.onLayoutReady(() => {
      void this.handleLayoutReady();
    });
  }

  onunload(): void {
    this.scheduler?.stop();
    for (const timer of this.captureTimers.values()) window.clearTimeout(timer);
    this.captureTimers.clear();
    this.captureHints.clear();
  }

  private async loadSettings(): Promise<void> {
    this.settings = normalizeSettings(await this.loadData());
  }

  async saveSettings(): Promise<void> {
    const previous = this.persistedSettings;
    await this.saveData(this.settings);
    this.persistedSettings = cloneSettings(this.settings);
    const nextConfig = { root: this.settings.destinationRoot };
    let targetChanged = false;
    if (this.persistedTargetConfig && this.persistedTargetConfig.root !== nextConfig.root) {
      // A destination change makes a conflict against the old target obsolete.
      this.service.clearConflict();
      targetChanged = true;
    }
    this.persistedTargetConfig = nextConfig;
    const aiConfigChanged = Boolean(
      previous &&
      (previous.showAiSummary !== this.settings.showAiSummary ||
        previous.aiBaseUrl !== this.settings.aiBaseUrl ||
        previous.aiModel !== this.settings.aiModel)
    );
    this.refreshStatus();
    if (targetChanged || aiConfigChanged) this.refreshReviewViews();
  }

  /**
   * D5: Obsidian calls this when data.json changed on disk (e.g. Obsidian Sync).
   * Reload and normalize without writing anything back. Keys the user is
   * currently editing in the settings tab are preserved (three-way merge
   * against the last persisted snapshot), and the tab is only re-rendered
   * when it has no pending local input.
   */
  async onExternalSettingsChange(): Promise<void> {
    if (!this.service) return;
    let remote: LedgerSettings;
    try {
      remote = normalizeSettings(await this.loadData());
    } catch (error) {
      console.warn("[record-my-learning] 读取外部设置变更失败", error);
      return;
    }
    const baseline = this.persistedSettings ?? cloneSettings(this.settings);
    const merged = mergeExternalSettings(baseline, this.settings, remote);
    const scopeBefore = JSON.stringify([
      this.settings.includedExtensions,
      this.settings.excludedExtensions,
      this.settings.excludedFolders
    ]);
    // Mutate in place so settings-tab closures keep pointing at the live object.
    applySettingsInPlace(this.settings, merged);
    const scopeAfter = JSON.stringify([
      this.settings.includedExtensions,
      this.settings.excludedExtensions,
      this.settings.excludedFolders
    ]);
    this.persistedSettings = cloneSettings(remote);
    const localKeysPreserved = !settingsEqual(merged, remote);
    const nextConfig = { root: this.settings.destinationRoot };
    if (this.persistedTargetConfig && this.persistedTargetConfig.root !== nextConfig.root) {
      this.service.clearConflict();
    }
    this.persistedTargetConfig = nextConfig;
    this.scheduler?.reschedule();
    if (scopeBefore !== scopeAfter) {
      void this.reconcileAndPrimeScopeBaselines()
        .then(() => this.refreshStatus())
        .catch((error: unknown) => {
          console.warn("[record-my-learning] 刷新记录范围基线失败", error);
        });
    }
    this.refreshStatus();
    this.refreshReviewViews();

    const tab = this.settingsTab;
    const tabOpen = Boolean(tab && tab.containerEl.isConnected);
    if (tabOpen && tab) {
      const preserveLocalInput = tab.hasPendingLocalEdits() || localKeysPreserved;
      try {
        tab.refreshAfterExternalSettingsChange({ preserveLocalInput });
      } catch (error) {
        console.warn("[record-my-learning] 刷新设置页失败", error);
      }
      if (preserveLocalInput) {
        new Notice(
          "检测到其他设备更新了设置；已保留你正在编辑的输入并载入其余更新。部分选项的显示会在重新打开设置后刷新，保存后会一并写入。",
          6500
        );
      } else {
        new Notice("已载入其他设备更新的设置。", 3500);
      }
    }
  }

  private createPanelHost(): RecordPanelHost {
    return {
      getSettings: () => this.settings,
      getPendingSnapshot: () => this.service.getPendingSnapshot(),
      getAutoScheduleInfo: () => this.getAutoScheduleInfo(),
      getConflictInfo: () => this.getPanelConflictInfo(),
      getLastOperationResult: () => this.lastOperationResult,
      getTargetInfo: () => resolvePeriodicPath(this.settings, Date.now()),
      getActiveEditorOverride: (path) => this.getActiveEditorOverride(path),
      commitAll: (options) => this.commitFromPanel(options),
      requestDiscard: (paths) => this.requestDiscard(paths),
      openConflictModal: () => this.openConflictModal(),
      openSettings: () => this.openSettings(),
      openReview: () => this.openReviewView(),
      openExportRecords: () => this.openExportDialog("current-month"),
      openSourceNote: (path) => this.openSourceNote(path)
    };
  }

  private createReviewHost(): ReviewViewHost {
    return {
      getSettings: () => this.settings,
      openSourceNote: (path) => this.openSourceNote(path),
      openRecordPanel: () => this.openRecordPanel(),
      openExport: (scope) => this.openExportDialog(scope),
      openSettings: () => this.openSettings(),
      deleteRecord: (request) => this.requestDeleteRecord(request),
      peekReviewMotto: (request) =>
        this.mottoService
          ? this.mottoService.peek(request.context, Date.now())
          : null,
      getReviewMotto: (request): Promise<ReviewMottoResult> => {
        if (!this.mottoService) {
          return Promise.reject(new Error("回顾寄语服务尚未初始化"));
        }
        return this.mottoService.get(request.context, {
          force: request.force === true,
          now: Date.now()
        });
      }
    };
  }

  /**
   * Confirms and permanently removes one timeline record from its monthly
   * compressed store. Source notes, pending diffs and other records stay
   * untouched; the review view refreshes after the verified write.
   */
  private requestDeleteRecord(request: RecordDeleteRequest): void {
    const source = request.sourceDisplayName.trim() || "该笔记";
    const when = [request.dayKey ?? "", request.timeLabel]
      .filter((part) => part.trim().length > 0)
      .join(" ");
    new ConfirmModal(this.app, {
      title: "删除记录",
      body:
        `将永久删除${when ? ` ${when} ` : ""}来自「${source}」的这条记录。` +
        "只会删除这一条记录，不会修改来源笔记、本地待记录或其它记录；操作不可恢复。",
      confirmText: "删除记录",
      warning: true,
      onConfirm: async () => {
        const result = await this.service.deleteRecord(request.targetPath, request.recordId);
        if (!result.ok) throw new Error(result.message);
        new Notice("已删除记录。", 3500);
        this.refreshReviewViews();
        this.refreshPanelViews();
        this.refreshSettingsTabIfOpen();
      }
    }).open();
  }

  async updateAutoCommitHours(value: number | null): Promise<void> {
    const changed = this.settings.autoCommitHours !== value;
    this.settings.autoCommitHours = value;
    await this.saveSettings();
    if (changed) {
      // Start the new interval from now. This also anchors a freshly enabled
      // schedule when no earlier run was stored.
      await this.service.markAutoRun(Date.now());
    }
    this.scheduler?.reschedule();
    this.refreshStatus();
  }

  /**
   * Persists the selector's committed draft. Existing pending diffs are never
   * discarded by a scope change; clean baselines outside the new scope are
   * dropped and text baselines for newly included non-Markdown extensions are
   * primed so subsequent edits can be captured.
   */
  async updateScopeSettings(selection: ScopeSelection): Promise<void> {
    this.settings.includedExtensions = normalizeExtensionList(selection.includedExtensions);
    const includedSet = new Set(this.settings.includedExtensions);
    this.settings.excludedExtensions = normalizeExtensionList(selection.excludedExtensions).filter(
      (extension) => !includedSet.has(extension)
    );
    this.settings.excludedFolders = normalizeExcludedFolders(selection.excludedFolders);
    await this.saveSettings();
    await this.reconcileAndPrimeScopeBaselines();
    this.refreshStatus();
    this.refreshPanelViews();
  }

  private async reconcileAndPrimeScopeBaselines(): Promise<void> {
    await this.service.reconcileScope();
    try {
      await this.trackOpenMarkdownViews();
    } catch (error) {
      console.warn("[record-my-learning] 刷新已打开笔记基线失败", error);
    }
    await this.primeNonMarkdownBaselines();
  }

  async getApiKey(): Promise<string> {
    return this.keyStore.get();
  }

  async setApiKey(value: string): Promise<void> {
    await this.keyStore.set(value);
    if (this.mottoService) {
      await this.mottoService.invalidateAll();
      this.refreshReviewViews();
    }
  }

  getSecretStorageDescription(): string {
    return this.keyStore.describeStorage();
  }

  async testAiConnection(): Promise<{ ok: boolean; message: string }> {
    await this.saveSettings();
    const apiKey = await this.getApiKey();
    return this.summarizer.testConnection(
      {
        aiBaseUrl: this.settings.aiBaseUrl,
        aiModel: this.settings.aiModel,
        aiTimeoutSec: this.settings.aiTimeoutSec
      },
      apiKey
    );
  }

  getLocalDirectory(): string {
    return this.store.baseDir;
  }

  getPendingStatus(): StatusSnapshot {
    return this.service.getStatusSnapshot();
  }

  getAutoScheduleInfo(): {
    enabled: boolean;
    hours: number | null;
    nextDue: number | null;
    text: string;
  } {
    const hours = this.settings.autoCommitHours;
    if (hours === null) {
      return {
        enabled: false,
        hours: null,
        nextDue: null,
        text: "自动记录已关闭（默认）。编辑时只会生成本地隐藏的待记录 diff；点击「记录」按钮或运行命令才会写入当月压缩同步月片并清空 diff。"
      };
    }
    const nextDue = this.scheduler?.getNextDue() ?? null;
    const prettyHours = Number.isInteger(hours) ? String(hours) : String(Number(hours.toFixed(3)));
    if (nextDue === null) {
      return {
        enabled: true,
        hours,
        nextDue: null,
        text: `每 ${prettyHours} 小时自动记录一次；正在等待排程。`
      };
    }
    const now = Date.now();
    return {
      enabled: true,
      hours,
      nextDue,
      text: `每 ${prettyHours} 小时自动记录一次；下次约 ${formatDateTime(nextDue)}（${formatAutoSchedule(nextDue, now)}）。到点后直接把全部待记录 diff 写入当月压缩同步月片并清空已提交 diff。`
    };
  }

  getConflictInfo(): ConflictModalInfo | null {
    const conflict = this.service.getConflict();
    if (!conflict) return null;
    const snapshot = this.service.getStatusSnapshot();
    const pendingPaths = this.service
      .getPendingSnapshot()
      .filter((note) => note.segments.some((segment) => segment.steps.length > 0))
      .map((note) => note.sourcePath)
      .sort((a, b) => a.localeCompare(b));
    if (pendingPaths.length === 0) return null;
    return {
      conflict: { ...conflict },
      pendingCount: snapshot.pendingNotes,
      pendingCharacters: snapshot.pendingCharacters,
      pendingPaths
    };
  }

  private getPanelConflictInfo(): RecordPanelConflictInfo | null {
    const info = this.getConflictInfo();
    if (!info) return null;
    return {
      targetPath: info.conflict.targetPath,
      message: info.conflict.message,
      pendingPaths: [...info.pendingPaths],
      pendingCount: info.pendingCount,
      pendingCharacters: info.pendingCharacters,
      kind: info.conflict.kind,
      at: info.conflict.at
    };
  }

  private getActiveEditorOverride(path: string): { path: string; content: string } | null {
    let targetPath: string;
    try {
      targetPath = normalizePath(path);
    } catch {
      return null;
    }
    // Prefer the active editor; when a side view (e.g. the record panel) owns
    // focus, fall back to an open Markdown view for the same note so unsaved
    // keystrokes are still included in a single-note commit.
    const candidates: MarkdownView[] = [];
    const active = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (active) candidates.push(active);
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      const view = leaf.view;
      if (view instanceof MarkdownView && view !== active) candidates.push(view);
    }
    for (const view of candidates) {
      const file = view.file;
      if (!file) continue;
      try {
        if (normalizePath(file.path) !== targetPath) continue;
      } catch {
        continue;
      }
      return { path: targetPath, content: view.getViewData() };
    }
    return null;
  }

  async resolveConflict(mode: "merge" | "copy"): Promise<CommitResult> {
    try {
      const result = await this.service.resolveConflict(mode);
      this.lastOperationResult = resultFromCommit(result, {
        action: "record-all",
        at: Date.now()
      });
      this.refreshStatus();
      this.refreshReviewViews();
      this.refreshSettingsTabIfOpen();
      return result;
    } catch (error) {
      this.lastOperationResult = {
        ok: false,
        action: "error",
        time: Date.now(),
        notesCommitted: 0,
        characters: 0,
        message: errorText(error)
      };
      this.refreshStatus();
      this.refreshReviewViews();
      this.refreshSettingsTabIfOpen();
      throw error;
    }
  }

  openConflictModal(): void {
    if (!this.getConflictInfo()) {
      new Notice("当前没有待处理的记录月片同步冲突。", 3000);
      return;
    }
    new ConflictModal(this.app, this).open();
  }

  /**
   * Opens the record panel in the right sidebar (or reveals the existing one).
   * Called by the status bar, ribbon, commands, settings and review view.
   */
  async openRecordPanel(): Promise<void> {
    try {
      let leaf = this.app.workspace.getLeavesOfType(RECORD_PANEL_VIEW_TYPE)[0];
      if (!leaf) {
        leaf =
          this.app.workspace.getRightLeaf(false) ??
          this.app.workspace.getRightLeaf(true) ??
          this.app.workspace.getLeaf("tab");
      }
      await leaf.setViewState({ type: RECORD_PANEL_VIEW_TYPE, active: true });
      await this.app.workspace.revealLeaf(leaf);
    } catch (error) {
      console.warn("[record-my-learning] 打开记录面板失败", error);
      new Notice(`无法打开记录面板：${errorText(error)}`, 4500);
    }
  }

  /**
   * Opens the read-only review view as a normal main-workspace tab. An existing
   * review leaf is revealed as-is (respecting a user who dragged it elsewhere).
   */
  async openReviewView(): Promise<void> {
    try {
      let leaf = this.app.workspace.getLeavesOfType(REVIEW_VIEW_TYPE)[0];
      if (!leaf) leaf = this.app.workspace.getLeaf("tab");
      await leaf.setViewState({ type: REVIEW_VIEW_TYPE, active: true });
      await this.app.workspace.revealLeaf(leaf);
    } catch (error) {
      console.warn("[record-my-learning] 打开回顾视图失败", error);
      new Notice(`无法打开回顾：${errorText(error)}`, 4500);
    }
  }

  /** Opens Obsidian's plugin settings tab. */
  async openSettings(): Promise<void> {
    const host = this.app as unknown as {
      setting?: {
        open?: () => void;
        openTabById?: (id: string) => unknown;
        modalEl?: HTMLElement;
      };
    };
    const setting = host.setting;
    let opened = false;
    if (setting && typeof setting.open === "function") {
      try {
        setting.open();
        opened = true;
      } catch (error) {
        // Modal.open() marks itself open before running onOpen(); a rendering
        // error inside a tab must not be reported as "could not open".
        console.warn("[record-my-learning] 打开设置窗口时出现异常", error);
        opened = this.isSettingsModalOpen(setting);
      }
    }
    if (opened && setting && typeof setting.openTabById === "function") {
      try {
        setting.openTabById(this.manifest.id);
      } catch (error) {
        // The settings window is already visible. Keep the failure in the
        // console instead of claiming it could not be opened at all.
        console.warn("[record-my-learning] 切换到插件设置页失败", error);
      }
    }
    if (opened || this.isSettingsModalOpen(setting)) return;
    new Notice(`无法自动打开设置页，请在 Obsidian 设置 → 第三方插件 → ${this.manifest.name} 中查看。`, 5000);
  }

  private isSettingsModalOpen(setting?: { modalEl?: HTMLElement }): boolean {
    try {
      if (setting?.modalEl && setting.modalEl.isConnected) return true;
      return Boolean(document.querySelector(".modal.mod-settings"));
    } catch {
      return false;
    }
  }

  /** Resolves a wikilink target or vault-relative path to an existing note file. */
  private findSourceNoteFile(raw: string): TFile | null {
    const withoutSubpath = raw.replace(/[#^].*$/, "").trim() || raw;
    const linkpaths = [raw, withoutSubpath];
    for (const linkpath of linkpaths) {
      try {
        const dest = this.app.metadataCache.getFirstLinkpathDest(linkpath, "");
        if (dest instanceof TFile) return dest;
      } catch {
        // Fall through to direct path lookup.
      }
    }
    return this.findVaultFile(withoutSubpath);
  }

  private findVaultFile(raw: string): TFile | null {
    const text = typeof raw === "string" ? raw.trim() : "";
    if (!text) return null;
    let normalized: string;
    try {
      normalized = normalizePath(text);
    } catch {
      return null;
    }
    if (!normalized) return null;
    const candidates = [normalized];
    if (!normalized.toLowerCase().endsWith(".md")) candidates.push(`${normalized}.md`);
    for (const candidate of candidates) {
      try {
        const abstract = this.app.vault.getAbstractFileByPath(candidate);
        if (abstract instanceof TFile) return abstract;
      } catch {
        // Try the next candidate.
      }
    }
    return null;
  }

  async openSourceNote(path: string): Promise<void> {
    const raw = typeof path === "string" ? path.trim() : "";
    if (!raw) {
      new Notice("没有可打开的来源笔记。", 3000);
      return;
    }
    let file: TFile | null = null;
    try {
      file = this.findSourceNoteFile(raw);
    } catch {
      file = null;
    }
    if (!file) {
      new Notice(`找不到来源笔记：${raw}`, 4000);
      return;
    }
    try {
      await this.app.workspace.getLeaf(false).openFile(file);
    } catch (error) {
      new Notice(`无法打开来源笔记：${errorText(error)}`, 4000);
    }
  }

  /**
   * Confirms and discards local pending diffs for specific notes only. Never
   * touches the source note, the periodic target or conflict copies.
   */
  async requestDiscard(paths: string[]): Promise<void> {
    const normalize = (raw: string): string => {
      try {
        return normalizePath(raw);
      } catch {
        return raw.trim();
      }
    };
    const wanted = new Set<string>();
    for (const raw of Array.isArray(paths) ? paths : []) {
      if (typeof raw !== "string") continue;
      const normalized = normalize(raw);
      if (normalized) wanted.add(normalized);
    }
    const matches = this.service
      .getPendingSnapshot()
      .filter(
        (note) =>
          wanted.has(normalize(note.sourcePath)) &&
          note.segments.some((segment) => segment.steps.length > 0)
      );
    if (matches.length === 0) {
      new Notice("这些笔记当前没有本地待记录变更。", 3500);
      this.refreshStatus();
      return;
    }
    const validPaths = matches.map((note) => note.sourcePath);
    let characters = 0;
    for (const note of matches) characters += pendingNoteStats(note).total;
    new ConfirmModal(this.app, {
      title: "丢弃本地待记录变更",
      body: `将永久删除 ${validPaths.length} 篇笔记的本地待记录 diff（净变化约 ${characters} 字）。这些内容不会写入周期笔记，操作不可恢复。只清空本机待记录，不会修改周期笔记、冲突副本或源笔记。`,
      confirmText: "丢弃待记录",
      warning: true,
      onConfirm: async () => {
        const result = await this.service.discardPending(validPaths);
        this.refreshStatus();
        this.refreshReviewViews();
        this.refreshSettingsTabIfOpen();
        if (result.removed < validPaths.length) {
          throw new Error(
            `已丢弃 ${result.removed} 篇，仍有 ${validPaths.length - result.removed} 篇未能移除并继续保留在本地待记录中，请稍后重试。`
          );
        }
        new Notice(`已丢弃 ${result.removed} 篇笔记的本地待记录变更。`, 4000);
      }
    }).open();
  }

  confirmDiscardPending(): void {
    const snapshot = this.service.getStatusSnapshot();
    if (snapshot.pendingNotes === 0) {
      new Notice("当前没有本地待记录变更。", 3000);
      return;
    }
    new ConfirmModal(this.app, {
      title: "清空本地待记录 diff",
      body: `将永久删除 ${snapshot.pendingNotes} 篇笔记的本地待记录 diff（净变化约 ${snapshot.pendingCharacters} 字）。这些内容不会写入周期笔记，操作不可恢复。`,
      confirmText: "清空待记录",
      warning: true,
      onConfirm: async () => {
        const { removed } = await this.service.discardAllPending();
        new Notice(`已清空 ${removed} 篇笔记的本地待记录变更。`, 4000);
        this.refreshStatus();
        this.refreshReviewViews();
        this.refreshSettingsTabIfOpen();
      }
    }).open();
  }

  refreshSettingsTabIfOpen(): void {
    if (this.settingsTab && this.settingsTab.containerEl.isConnected) {
      if (this.settingsTab.hasPendingLocalEdits()) {
        // Do not flush or overwrite an in-progress settings edit; refresh only
        // the live status areas.
        this.settingsTab.refreshAfterExternalSettingsChange({ preserveLocalInput: true });
      } else {
        this.settingsTab.display();
      }
    }
  }

  private refreshPanelViews(): void {
    for (const leaf of this.app.workspace.getLeavesOfType(RECORD_PANEL_VIEW_TYPE)) {
      const view = leaf.view;
      if (!(view instanceof RecordPanelView)) continue;
      try {
        view.refresh();
      } catch (error) {
        console.error("[record-my-learning] 刷新记录面板失败", error);
      }
    }
  }

  private refreshReviewViews(): void {
    for (const leaf of this.app.workspace.getLeavesOfType(REVIEW_VIEW_TYPE)) {
      const view = leaf.view;
      if (!(view instanceof ReviewView)) continue;
      try {
        view.refresh();
      } catch (error) {
        console.error("[record-my-learning] 刷新回顾视图失败", error);
      }
    }
  }

  private rememberConflictAttempt(message: string, targetPath?: string): void {
    this.lastOperationResult = {
      ok: false,
      action: "conflict",
      time: Date.now(),
      notesCommitted: 0,
      characters: 0,
      message,
      ...(targetPath ? { targetPath } : {})
    };
    this.refreshPanelViews();
  }

  private commitFromPanel(options: CommitOptions): Promise<CommitResult | null> {
    const currentOnly = Boolean(options.paths && options.paths.length > 0);
    return this.commitFromUi(options, currentOnly, false);
  }

  private async commitFromUi(
    options: CommitOptions,
    currentOnly = false,
    openConflictOnFailure = true
  ): Promise<CommitResult | null> {
    if (this.manualCommitInFlight) {
      new Notice("正在记录中，请稍候…", 2500);
      return null;
    }
    this.manualCommitInFlight = true;
    this.refreshStatus();
    let succeeded = false;
    try {
      const result = await this.service.commitAll(options);
      const action = currentOnly ? "record-note" : "record-all";
      this.lastOperationResult = resultFromCommit(result, { action, at: Date.now() });
      this.refreshPanelViews();
      if (result.ok) {
        succeeded = true;
        const outcome =
          result.resolution === "copy"
            ? "已另存冲突副本"
            : result.resolution === "merge"
              ? "已合并记录"
              : result.createdTarget
                ? "已创建周期笔记并记录"
                : "已记录";
        let text = `${outcome} ${result.notesCommitted.length} 篇笔记（${result.stats.total} 字）→ ${result.writePath}`;
        if (result.aiFallbackCount > 0) {
          text += `；AI 总结本地回退 ${result.aiFallbackCount} 篇`;
        }
        new Notice(text, 6500);
      } else if (result.reason === "conflict") {
        new Notice(result.message, 8000);
        if (openConflictOnFailure) this.openConflictModal();
      } else if (result.reason === "nothing") {
        const message =
          currentOnly && (!result.message || result.message === "没有待记录的变更。")
            ? "当前笔记没有待记录的变更。"
            : result.message || "没有待记录的变更。";
        new Notice(message, 3500);
      } else {
        new Notice(`记录失败：${result.message}`, 8000);
      }
      return result;
    } catch (error) {
      const message = errorText(error);
      this.lastOperationResult = {
        ok: false,
        action: "error",
        time: Date.now(),
        notesCommitted: 0,
        characters: 0,
        message
      };
      new Notice(`记录失败：${message}`, 8000);
      return null;
    } finally {
      this.manualCommitInFlight = false;
      this.refreshStatus();
      if (succeeded) this.refreshReviewViews();
      this.refreshSettingsTabIfOpen();
    }
  }

  private registerCommands(): void {
    this.addCommand({
      id: "record-all-changes",
      name: "记录全部待记录变更到周期笔记",
      callback: () => {
        void this.handleRecordAllClick();
      }
    });
    this.addCommand({
      id: "record-current-note",
      name: "仅记录当前笔记的变更",
      callback: () => {
        void this.recordCurrentNote();
      }
    });
    this.addCommand({
      id: "resolve-sync-conflict",
      name: "处理记录月片的同步冲突",
      callback: () => this.openConflictModal()
    });
    this.addCommand({
      id: "discard-pending-changes",
      name: "清空本地待记录变更（不可恢复）",
      callback: () => this.confirmDiscardPending()
    });
    this.addCommand({
      id: "export-records-markdown",
      name: "导出记录为 Markdown",
      callback: () => {
        this.openExportDialog("all");
      }
    });
    this.addCommand({
      id: "open-record-panel",
      name: "打开记录面板",
      callback: () => {
        void this.openRecordPanel();
      }
    });
    this.addCommand({
      id: "open-review-view",
      name: "打开回顾",
      callback: () => {
        void this.openReviewView();
      }
    });
  }

  private registerEvents(): void {
    this.registerEvent(
      this.app.workspace.on("editor-change", (_editor, info: MarkdownView | MarkdownFileInfo) => {
        const file = info.file;
        if (file && file.extension.toLowerCase() === "md") {
          this.service.markLocalEdit(file.path);
        }
      })
    );
    this.registerEvent(
      this.app.workspace.on("file-open", (file) => {
        if (file) {
          void this.trackOpenedFile(file);
        }
        this.attachToActiveMarkdownView();
      })
    );
    this.registerEvent(
      this.app.workspace.on("active-leaf-change", () => {
        this.attachToActiveMarkdownView();
      })
    );
    this.registerEvent(
      this.app.vault.on("create", (file) => {
        void this.handleFileCreated(file);
      })
    );
    this.registerEvent(
      this.app.vault.on("modify", (file) => {
        if (!(file instanceof TFile)) return;
        const path = normalizePath(file.path);
        if (isLikelyBinaryExtension(path)) return;
        if (isExcludedBySettings(path, this.settings)) return;
        const active = this.app.workspace.getActiveFile();
        if (active && normalizePath(active.path) === path) {
          // Non-Markdown editors (Canvas, Excalidraw, etc.) do not emit
          // editor-change. A modification of the currently active file is
          // treated as a local edit like a Markdown editor's recent typing.
          this.service.markLocalEdit(path);
        }
        this.scheduleCapture(path);
      })
    );
    this.registerEvent(
      this.app.vault.on("delete", (file) => {
        if (file instanceof TFile) {
          const path = normalizePath(file.path);
          this.cancelScheduledCapture(path);
          void this.service.noteDeleted(path).catch((error: unknown) => {
            console.error("[record-my-learning] 处理文件删除失败", error);
          });
        }
      })
    );
    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) => {
        void this.handleFileRenamed(file, oldPath);
      })
    );
  }

  private async handleLayoutReady(): Promise<void> {
    if (this.layoutReadyHandled) return;
    this.layoutReadyHandled = true;
    try {
      const migration = await this.service.migrateLegacyRecords();
      const metadataCache = this.app.metadataCache as unknown as {
        deletePath?: (path: string) => void;
      };
      for (const archivedPath of migration.archivedPaths) {
        try {
          metadataCache.deletePath?.(normalizePath(archivedPath));
        } catch {
          // Cache cleanup is best-effort; a restart also drops unsupported archives.
        }
      }
      if (migration.migratedMonths > 0) {
        new Notice(
          `已将 ${migration.migratedMonths} 个月的旧记录迁移为压缩同步文件；原 Markdown 已归档到 ${this.settings.destinationRoot}/legacy/。`,
          8000
        );
      }
      if (migration.errors.length > 0) {
        new Notice(
          `部分旧记录未能迁移，原文件已保留：${migration.errors[0]}`,
          9000
        );
        console.warn("[record-my-learning] 旧记录迁移未完成", migration.errors);
      }
      await this.trackOpenMarkdownViews();
      this.attachToActiveMarkdownView();
      await this.primeNonMarkdownBaselines();
    } catch (error) {
      console.error("[record-my-learning] 初始化文件基线失败", error);
    }
    this.scheduler.start();
    this.refreshStatus();
    const snapshot = this.service.getStatusSnapshot();
    if (snapshot.pendingNotes > 0) {
      new Notice(
        `${this.manifest.name}：有 ${snapshot.pendingNotes} 篇笔记的本地待记录变更（净变化约 ${snapshot.pendingCharacters} 字）。点击左侧历史图标、状态栏或运行「打开记录面板」命令即可查看并写入当月压缩同步月片。`,
        7000
      );
    }
    const warnings = this.service.getWarnings();
    if (warnings.length > 0) {
      new Notice(`${this.manifest.name}：${warnings[0]}`, 8000);
    }
  }

  private async trackOpenMarkdownViews(): Promise<void> {
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      const view = leaf.view;
      if (view instanceof MarkdownView && view.file) {
        this.maybeAttachViewAction(view);
        await this.service.noteOpened(view.file.path, view.getViewData());
      }
    }
  }

  private attachToActiveMarkdownView(): void {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (view) this.maybeAttachViewAction(view);
  }

  private maybeAttachViewAction(view: MarkdownView): void {
    if (this.viewActions.has(view)) return;
    this.viewActions.add(view);
    view.addAction("history", "记录当前笔记变更到压缩同步月片", () => {
      void this.recordCurrentNote();
    });
  }

  private async trackOpenedFile(file: TFile): Promise<void> {
    if (!this.isTrackableVaultFile(file)) return;
    try {
      const content = await this.app.vault.adapter.read(normalizePath(file.path));
      await this.service.noteOpened(file.path, content);
      this.refreshStatus();
    } catch (error) {
      console.error("[record-my-learning] 读取打开的文件失败", error);
    }
  }

  private async handleFileCreated(file: TAbstractFile): Promise<void> {
    if (!(file instanceof TFile) || !this.isTrackableVaultFile(file)) return;
    try {
      const content =
        file.stat.size === 0
          ? ""
          : await this.app.vault.adapter.read(normalizePath(file.path));
      await this.service.noteCreated(file.path, content);
      this.refreshStatus();
    } catch (error) {
      console.error("[record-my-learning] 初始化新文件基线失败", error);
    }
  }

  private async handleFileRenamed(file: TAbstractFile, oldPath: string): Promise<void> {
    try {
      if (file instanceof TFile) {
        const normalizedOld = normalizePath(oldPath);
        this.cancelScheduledCapture(normalizedOld);
        const root = this.settings.destinationRoot.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
        const newPath = normalizePath(file.path);
        if (
          root &&
          (normalizedOld === root ||
            normalizedOld.startsWith(`${root}/`) ||
            newPath === root ||
            newPath.startsWith(`${root}/`))
        ) {
          this.refreshReviewViews();
          return;
        }
        await this.service.noteRenamed(normalizedOld, file.path);
        this.refreshReviewViews();
        this.refreshPanelViews();
      } else if (file instanceof TFolder) {
        const root = this.settings.destinationRoot.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
        const oldFolder = normalizePath(oldPath);
        const newFolder = normalizePath(file.path);
        if (
          root &&
          (oldFolder === root ||
            oldFolder.startsWith(`${root}/`) ||
            newFolder === root ||
            newFolder.startsWith(`${root}/`))
        ) {
          this.refreshReviewViews();
          return;
        }
        await this.service.folderRenamed(oldPath, file.path);
        this.refreshReviewViews();
        this.refreshPanelViews();
        // Pending timers/hints keyed by old paths are no longer meaningful.
        for (const path of [...this.captureTimers.keys()]) {
          if (path === normalizePath(oldPath) || path.startsWith(`${normalizePath(oldPath)}/`)) {
            this.cancelScheduledCapture(path);
          }
        }
      }
    } catch (error) {
      console.error("[record-my-learning] 处理重命名失败", error);
    }
  }

  /**
   * True when a vault file is text-trackable and within the current scope.
   * Used only to avoid reading excluded files; LedgerService enforces the same
   * rules defensively for every capture.
   */
  private isTrackableVaultFile(file: TFile): boolean {
    const path = normalizePath(file.path);
    if (isLikelyBinaryExtension(path)) return false;
    return !isExcludedBySettings(path, this.settings);
  }

  /**
   * Non-Markdown files have no MarkdownView to establish a baseline on open.
   * Prime their text baselines when included extensions are active so the next
   * local edit can be diffed against the content that existed before it.
   */
  private async primeNonMarkdownBaselines(): Promise<void> {
    const files = this.app.vault.getFiles().filter((file) => {
      const path = normalizePath(file.path);
      return extensionFromPath(path) !== ".md" && this.isTrackableVaultFile(file);
    });
    if (files.length === 0) return;
    let cursor = 0;
    const worker = async (): Promise<void> => {
      for (;;) {
        const index = cursor;
        cursor += 1;
        const file = files[index];
        if (!file) return;
        try {
          const content = await this.app.vault.adapter.read(normalizePath(file.path));
          await this.service.noteOpened(file.path, content);
        } catch (error) {
          console.warn("[record-my-learning] 建立拓展名记录基线失败", file.path, error);
        }
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(4, files.length) }, () => worker())
    );
  }

  private scheduleCapture(path: string): void {
    const existing = this.captureTimers.get(path);
    if (existing !== undefined) window.clearTimeout(existing);
    const previousHint = this.captureHints.get(path) ?? false;
    const localNow = this.service.wasRecentlyEditedByUser(path);
    this.captureHints.set(path, previousHint || localNow);
    const timer = window.setTimeout(() => {
      void this.flushScheduledCapture(path);
    }, CAPTURE_DEBOUNCE_MS);
    this.captureTimers.set(path, timer);
  }

  private cancelScheduledCapture(path: string): void {
    const timer = this.captureTimers.get(path);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      this.captureTimers.delete(path);
    }
    this.captureHints.delete(path);
  }

  private async flushScheduledCapture(path: string): Promise<void> {
    this.captureTimers.delete(path);
    const hint = this.captureHints.get(path);
    this.captureHints.delete(path);
    const localHint = hint ?? this.service.wasRecentlyEditedByUser(path);
    try {
      await this.service.capturePath(path, { external: !localHint });
    } catch (error) {
      console.error("[record-my-learning] 捕获本地 diff 失败", error);
    }
  }

  private onLedgerChanged(): void {
    this.refreshStatus();
  }

  refreshStatus(): void {
    if (!this.statusBarEl) return;
    const snapshot = this.service.getStatusSnapshot();
    const hasConflict = Boolean(snapshot.conflict && snapshot.pendingNotes > 0);
    this.statusBarEl.empty();
    this.statusBarEl.toggleClass("ncl-status-pending", snapshot.pendingNotes > 0 && !hasConflict);
    this.statusBarEl.toggleClass("ncl-status-conflict", hasConflict);
    this.statusBarEl.toggleClass("ncl-status-idle", snapshot.pendingNotes === 0);
    const iconEl = this.statusBarEl.createSpan({ cls: "ncl-status-icon" });
    setIcon(iconEl, hasConflict ? "alert-triangle" : snapshot.pendingNotes > 0 ? "history" : "check");
    let label: string;
    let tooltip: string;
    if (hasConflict) {
      label = `记录冲突 · 待记录 ${snapshot.pendingNotes} 篇`;
      tooltip = `记录月片存在同步冲突，本地待记录 ${snapshot.pendingNotes} 篇已保留。点击打开记录面板处理：可合并写入最新目标或另存冲突副本。`;
    } else if (snapshot.pendingNotes > 0) {
      label = `待记录 ${snapshot.pendingNotes} 篇 · ${snapshot.pendingCharacters} 字`;
      tooltip = "点击打开记录面板，查看待记录 diff 并确认写入当月压缩同步月片。";
    } else {
      label = "变更已记录";
      tooltip = "当前没有待记录变更。点击打开记录面板查看状态与上次记录。";
    }
    this.statusBarEl.createSpan({ text: label });
    this.statusBarEl.setAttribute("aria-label", tooltip);
    this.statusBarEl.setAttribute("title", tooltip);
    if (this.ribbonEl) {
      const ribbonLabel =
        snapshot.pendingNotes > 0
          ? hasConflict
            ? `打开记录面板（有冲突，待记录 ${snapshot.pendingNotes} 篇）`
            : `打开记录面板（待记录 ${snapshot.pendingNotes} 篇）`
          : "打开记录面板（暂无待记录）";
      this.ribbonEl.setAttribute("aria-label", ribbonLabel);
      this.ribbonEl.setAttribute("title", ribbonLabel);
    }
    this.refreshPanelViews();
  }

  private async handleRecordAllClick(): Promise<void> {
    const snapshot = this.service.getStatusSnapshot();
    if (snapshot.conflict && snapshot.pendingNotes > 0) {
      this.rememberConflictAttempt(snapshot.conflict.message, snapshot.conflict.targetPath);
      this.openConflictModal();
      return;
    }
    await this.commitFromUi({ trigger: "manual" });
  }

  private async recordCurrentNote(): Promise<void> {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    const file = view?.file ?? this.app.workspace.getActiveFile();
    if (!file) {
      new Notice("请先打开一篇已纳入记录范围的文件。", 3500);
      return;
    }
    if (!view && !this.isTrackableVaultFile(file)) {
      new Notice("当前文件不在记录范围内，或不是可记录的文本文件。", 4000);
      return;
    }
    const snapshot = this.service.getStatusSnapshot();
    if (snapshot.conflict && snapshot.pendingNotes > 0) {
      new Notice("记录月片存在待处理冲突，请先在弹出窗口中合并或另存副本。", 6000);
      this.rememberConflictAttempt(snapshot.conflict.message, snapshot.conflict.targetPath);
      this.openConflictModal();
      return;
    }
    const options: CommitOptions = {
      trigger: "manual",
      paths: [file.path]
    };
    if (view) {
      options.editorOverride = { path: file.path, content: view.getViewData() };
    }
    await this.commitFromUi(options, true);
  }

  private async runAutoCommit(): Promise<void> {
    const before = this.service.getStatusSnapshot();
    if (before.pendingNotes === 0) return;
    if (before.conflict) {
      // Keep local pending data untouched until the user resolves the conflict.
      return;
    }
    const result = await this.service.commitAll({ trigger: "auto" });
    this.lastOperationResult = resultFromCommit(result, {
      action: "auto-record",
      at: Date.now()
    });
    if (result.ok) {
      let text = `已自动记录 ${result.notesCommitted.length} 篇笔记变更（${result.stats.total} 字）→ ${result.writePath}`;
      if (result.aiFallbackCount > 0) {
        text += `；AI 总结本地回退 ${result.aiFallbackCount} 篇`;
      }
      new Notice(text, 6000);
    } else if (result.reason === "conflict") {
      new Notice(
        "自动记录已暂停：记录月片存在同步冲突，待记录 diff 已保留。打开记录面板（状态栏或左侧图标）即可合并写入最新目标或另存冲突副本。",
        10000
      );
    } else if (result.reason === "invalid-config" || result.reason === "error") {
      new Notice(`自动记录未完成：${result.message}`, 8000);
    }
    this.refreshStatus();
    this.refreshReviewViews();
    this.refreshSettingsTabIfOpen();
  }

  currentMonthKey(): string {
    return formatTime(Date.now(), "YYYY-MM");
  }

  private getVaultBasePath(): string | null {
    const adapter = this.app.vault.adapter;
    if (adapter instanceof FileSystemAdapter) {
      try {
        const base = adapter.getBasePath();
        return typeof base === "string" && base ? base : null;
      } catch {
        return null;
      }
    }
    return null;
  }

  getDefaultExportDirectory(): string {
    const base = this.getVaultBasePath();
    if (!base) return "";
    const trimmed = base.replace(/[\\/]+$/, "");
    const slash = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
    const parent = slash >= 0 ? trimmed.slice(0, slash) : trimmed;
    return `${parent}/Record My Learning Export`;
  }

  openExportDialog(scope: ExportScope = "all"): void {
    if (!this.getVaultBasePath()) {
      new Notice("原生 Markdown 导出仅支持桌面端 Obsidian；当前设备仍可同步与查看回顾。", 5000);
      return;
    }
    const host: ExportModalHost = {
      getDefaultExportDirectory: () => this.getDefaultExportDirectory(),
      currentMonthKey: () => this.currentMonthKey(),
      exportRecords: (request) => this.exportRecords(request)
    };
    new ExportRecordsModal(this.app, host, scope).open();
  }

  async exportRecords(request: ExportRecordsRequest): Promise<ExportRecordsResult> {
    const basePath = this.getVaultBasePath();
    if (!basePath) {
      return {
        ok: false,
        message: "原生 Markdown 导出仅支持桌面端 Obsidian；无法定位当前仓库的磁盘路径。"
      };
    }
    try {
      const nodeRequire =
        (window as unknown as { require?: (id: string) => unknown }).require ??
        (typeof require === "function" ? require : null);
      if (!nodeRequire) {
        return { ok: false, message: "当前环境无法访问桌面文件系统，不能导出。" };
      }
      const path = nodeRequire("path") as typeof import("node:path");
      const fs = nodeRequire("fs/promises") as typeof import("node:fs/promises");
      const os = nodeRequire("os") as typeof import("node:os");
      const vaultBase = path.resolve(basePath);
      const rawDirectory = request.directory.trim();
      if (!rawDirectory) return { ok: false, message: "请填写导出目录。" };
      const expanded = rawDirectory.startsWith("~")
        ? path.join(os.homedir(), rawDirectory.slice(1))
        : rawDirectory;
      const destination = path.resolve(expanded);
      const relative = path.relative(vaultBase, destination);
      if (
        relative === "" ||
        (!relative.startsWith("..") && !path.isAbsolute(relative))
      ) {
        return {
          ok: false,
          message: "导出目录不能位于当前 Obsidian 仓库内，否则 Obsidian 会重新索引导出文件中的链接。请选择仓库外的目录。"
        };
      }
      const settings = this.settings;
      const root = settings.destinationRoot.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
      if (!root) return { ok: false, message: "记录根目录为空，无法读取记录。" };
      const listing = await this.app.vault.adapter.list(normalizePath(root));
      const docs = [];
      for (const filePath of listing.files.slice().sort()) {
        const normalized = normalizePath(filePath).replace(/\\/g, "/");
        const slash = normalized.lastIndexOf("/");
        if (slash < 0 || normalized.slice(0, slash) !== root) continue;
        const fileName = normalized.slice(slash + 1);
        const parsedName = parseRecordStoreFileName(fileName);
        if (!parsedName) continue;
        try {
          const buffer = await this.app.vault.adapter.readBinary(normalizePath(normalized));
          const doc = decodeRecordStore(new Uint8Array(buffer), parsedName.month);
          docs.push(doc);
        } catch (error) {
          return {
            ok: false,
            message: `读取记录月片「${normalized}」失败：${errorText(error)}`
          };
        }
      }
      const currentMonth = this.currentMonthKey();
      const selected =
        request.scope === "current-month"
          ? docs.filter((doc) => doc.month === currentMonth)
          : docs;
      if (selected.length === 0) {
        return {
          ok: false,
          message:
            request.scope === "current-month"
              ? `本月（${currentMonth}）还没有可导出的记录。`
              : "还没有可导出的记录。"
        };
      }
      const files = buildExportMarkdownFiles(selected);
      if (!request.overwrite) {
        for (const file of files) {
          const target = path.join(destination, file.fileName);
          try {
            await fs.access(target);
            return {
              ok: false,
              message: `目标目录已存在 ${file.fileName}；请勾选「覆盖已有文件」或更换目录。`
            };
          } catch {
            // Missing target is expected.
          }
        }
      }
      await fs.mkdir(destination, { recursive: true });
      const written: string[] = [];
      for (const file of files) {
        const target = path.join(destination, file.fileName);
        const temp = `${target}.tmp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
        await fs.writeFile(temp, file.content.replace(/\r?\n/g, "\r\n"), "utf8");
        await fs.rename(temp, target);
        written.push(target);
      }
      return {
        ok: true,
        message: `已导出 ${written.length} 个月记录为 Markdown：${destination}`,
        files: written
      };
    } catch (error) {
      return { ok: false, message: `导出失败：${errorText(error)}` };
    }
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
