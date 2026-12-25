import { ItemView, setIcon, type EventRef, type TFile, type WorkspaceLeaf } from "obsidian";
import type { LedgerSettings } from "../settings-model";
import { renderRatioBar } from "../core/render";
import {
  DEFAULT_TIMELINE_BATCH_SIZE,
  HISTORY_WEEKDAY_LABELS,
  addLocalDays,
  buildMonthActivity,
  buildRecordTimeline,
  buildWeekActivity,
  buildYearActivity,
  createHistoryRange,
  daysInLocalMonth,
  formatLocalDateKey,
  getWeekStart,
  isMarkdownInRecordRoot,
  normalizeHistoryFilters,
  normalizeHistoryRoot,
  normalizeHistoryPath,
  parseHistoryFile,
  parseRecordPeriod,
  periodMatchesRange,
  stepHistoryAnchor,
  type ActivityCell,
  type HistoryRangeMode,
  type ParsedHistoryFile,
  type RecordHistoryFilters,
  type RecordStatusFilter,
  type RecordTimelineGroup,
  type RecordTimelineItem,
  type RecordTimelineModel,
  type SummarySourceFilter
} from "../core/record-history";

export const REVIEW_VIEW_TYPE = "record-my-learning-review";

export interface ReviewViewHost {
  getSettings(): LedgerSettings;
  /**
   * Opens the periodic record note. `line` is the zero-based source line index
   * captured by the parser; `newTab` is true for Ctrl/Cmd-click requests.
   */
  openRecordNote(path: string, line?: number, newTab?: boolean): Promise<void> | void;
  openSourceNote(path: string): Promise<void> | void;
  openRecordPanel(): Promise<void> | void;
  openTodayRecord(): Promise<void> | void;
  openSettings(): Promise<void> | void;
}

type RenderVariant = "week" | "month" | "year";

interface RenderOptions {
  preserveScroll?: boolean;
  resetScroll?: boolean;
  focusKey?: string;
  preserveFocus?: boolean;
}

interface LoadScopeOptions {
  preserveContent?: boolean;
  clearCache?: boolean;
  manual?: boolean;
  focusKey?: string;
  resetScroll?: boolean;
}

interface FocusSnapshot {
  key: string | null;
  selectionStart: number | null;
  selectionEnd: number | null;
}

interface ScrollSnapshot {
  contentTop: number;
  scrollerTop: number | null;
}

interface SummaryToggleEntry {
  id: string;
  textEl: HTMLParagraphElement;
  button: HTMLButtonElement;
}

interface ActionButtonOptions {
  cls: string;
  text?: string;
  icon?: string;
  iconAfter?: string;
  ariaLabel?: string;
  title?: string;
  disabled?: boolean;
  hidden?: boolean;
  focusKey?: string;
  onClick?: (event: MouseEvent) => void;
}

const MODE_OPTIONS: ReadonlyArray<{ mode: HistoryRangeMode; label: string; aria: string }> = [
  { mode: "week", label: "周", aria: "周视图" },
  { mode: "month", label: "月", aria: "月视图" },
  { mode: "year", label: "年", aria: "年视图" },
  { mode: "all", label: "全部", aria: "全部时间" }
];

const SUMMARY_OPTIONS: ReadonlyArray<{ value: SummarySourceFilter; label: string }> = [
  { value: "all", label: "全部" },
  { value: "ai", label: "AI 摘要" },
  { value: "local-fallback", label: "本地回退" }
];

const STATUS_OPTIONS: ReadonlyArray<{ value: RecordStatusFilter; label: string }> = [
  { value: "deleted", label: "已删除" },
  { value: "merged", label: "合并" },
  { value: "sealed", label: "同步前快照" }
];

const STATUS_ORDER: readonly RecordStatusFilter[] = ["deleted", "merged", "sealed"];

function runHostCall(invoke: () => Promise<void> | void, action: string): void {
  try {
    const result = invoke();
    if (result && typeof (result as Promise<void>).then === "function") {
      void (result as Promise<void>).catch((error: unknown) => {
        console.warn(`[record-my-learning] ${action}失败`, error);
      });
    }
  } catch (error) {
    console.warn(`[record-my-learning] ${action}失败`, error);
  }
}

function createActionButton(parent: HTMLElement, options: ActionButtonOptions): HTMLButtonElement {
  const button = parent.createEl("button", { cls: options.cls });
  button.type = "button";
  if (options.focusKey) button.dataset.nclFocus = options.focusKey;
  if (options.title !== undefined) button.title = options.title;
  if (options.ariaLabel !== undefined) button.setAttribute("aria-label", options.ariaLabel);
  else if (options.title !== undefined && options.text === undefined) {
    button.setAttribute("aria-label", options.title);
  } else if (options.text !== undefined && options.icon !== undefined) {
    button.setAttribute("aria-label", options.title ?? options.text);
  }
  if (options.icon !== undefined) {
    const iconEl = button.createSpan({ cls: "ncl-btn-icon", attr: { "aria-hidden": "true" } });
    setIcon(iconEl, options.icon);
  }
  if (options.text !== undefined) {
    button.createSpan({ cls: "ncl-btn-label", text: options.text });
  }
  if (options.iconAfter !== undefined) {
    const iconEl = button.createSpan({
      cls: "ncl-btn-icon ncl-btn-icon-after",
      attr: { "aria-hidden": "true" }
    });
    setIcon(iconEl, options.iconAfter);
  }
  if (options.disabled) {
    button.disabled = true;
    button.setAttribute("aria-disabled", "true");
  }
  if (options.hidden) button.hidden = true;
  if (options.onClick) button.addEventListener("click", options.onClick);
  return button;
}

function setButtonLabel(button: HTMLButtonElement, text: string): void {
  const label = button.querySelector<HTMLElement>(".ncl-btn-label");
  if (label) label.textContent = text;
}

function formatCount(value: number): string {
  if (!Number.isFinite(value)) return "0";
  return Math.round(value).toLocaleString("zh-CN");
}

function formatDayChip(dateKey: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) return dateKey;
  return `${Number(match[2])} 月 ${Number(match[3])} 日`;
}

function parseDateKey(dateKey: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(date.getTime()) ? null : date;
}

function anchorForMode(mode: HistoryRangeMode, today: Date): Date {
  if (mode === "week") return getWeekStart(today);
  if (mode === "month") return new Date(today.getFullYear(), today.getMonth(), 1);
  if (mode === "year") return new Date(today.getFullYear(), 0, 1);
  return new Date(today.getFullYear(), today.getMonth(), today.getDate());
}

function selectFilesForRange(files: TFile[], mode: HistoryRangeMode, anchor: Date): TFile[] {
  if (mode === "all") return files;
  return files.filter((file) => periodMatchesRange(parseRecordPeriod(file.path), mode, anchor));
}

function countUnknownFiles(files: TFile[]): number {
  return files.filter((file) => parseRecordPeriod(file.path).kind === "unknown").length;
}

function pickRovingDate(
  cells: readonly ActivityCell[],
  selectedKey: string | null,
  todayKey: string
): string | null {
  const keys = cells
    .filter((cell) => !cell.isPadding && cell.dateKey !== null)
    .map((cell) => cell.dateKey as string);
  if (selectedKey !== null && keys.includes(selectedKey)) return selectedKey;
  if (keys.includes(todayKey)) return todayKey;
  return keys[0] ?? null;
}

function validSummaryText(item: RecordTimelineItem): string | null {
  const summary = item.record.summary;
  if (!summary || typeof summary.text !== "string") return null;
  const text = summary.text.trim();
  return text.length > 0 ? text : null;
}

function localSummaryBadge(item: RecordTimelineItem): { text: string; cls: string; title: string } | null {
  const summary = item.record.summary;
  const text = validSummaryText(item);
  if (!summary || !text) return null;
  const reason = typeof summary.reason === "string" && summary.reason.trim() ? summary.reason.trim() : "";
  if (summary.kind === "local-fallback") {
    return {
      text: `本地回退 · ${reason || "本地生成"}`,
      cls: "ncl-badge ncl-badge-local",
      title: summary.label || "本地回退"
    };
  }
  if (summary.kind === "local-merge") {
    return {
      text: `本地合并 · ${reason || "本地生成"}`,
      cls: "ncl-badge ncl-badge-local ncl-badge-local-merge",
      title: summary.label || "本地合并"
    };
  }
  return null;
}

function recordDotClass(item: RecordTimelineItem): string {
  if (item.isMerged) return "is-merged";
  if (item.record.deleted) return "is-deleted";
  const kind = item.record.summary?.kind;
  if (kind === "ai") return "is-ai";
  if (kind === "local-fallback" || kind === "local-merge") return "is-local";
  if (item.record.sealed) return "is-sealed";
  return "is-default";
}

function timeLabelFor(record: RecordTimelineItem["record"]): string {
  return record.timeStart === record.timeEnd
    ? record.timeStart
    : `${record.timeStart}–${record.timeEnd}`;
}

export class ReviewView extends ItemView {
  private readonly host: ReviewViewHost;

  private rootEl: HTMLElement | null = null;
  private mode: HistoryRangeMode = "month";
  private anchor: Date = new Date();
  private readonly anchors = new Map<HistoryRangeMode, Date>();
  private filters: RecordHistoryFilters = normalizeHistoryFilters(null);
  private searchDraft = "";
  private searchTimer: number | null = null;
  private composingSearch = false;
  private visibleCount = DEFAULT_TIMELINE_BATCH_SIZE;
  private readonly expandedItems = new Set<string>();

  private readonly cache = new Map<string, ParsedHistoryFile>();
  private readonly cacheKeyByPath = new Map<string, string>();
  private currentEntries: ParsedHistoryFile[] = [];
  private model: RecordTimelineModel | null = null;
  private rootMarkdownCount = 0;
  private rootUnknownOrCopyFileCount = 0;
  private readFailureCount = 0;
  private loadError: string | null = null;

  private hasLoadedOnce = false;
  private loading = true;
  private isRefreshing = false;
  private isOpen = false;
  private loadVersion = 0;

  private eventTimer: number | null = null;
  private readonly dirtyPaths = new Set<string>();
  private pendingVaultRefresh = false;
  private vaultRefs: EventRef[] = [];
  private resizeObserver: ResizeObserver | null = null;

  private refreshButtonEl: HTMLButtonElement | null = null;
  private pendingRefreshFocusKey: string | null = null;
  private searchClearEl: HTMLButtonElement | null = null;
  private pendingSummaryToggles: SummaryToggleEntry[] = [];

  constructor(leaf: WorkspaceLeaf, host: ReviewViewHost) {
    super(leaf);
    this.host = host;
  }

  getViewType(): string {
    return REVIEW_VIEW_TYPE;
  }

  getDisplayText(): string {
    return "回顾";
  }

  getIcon(): string {
    return "calendar";
  }

  async onOpen(): Promise<void> {
    this.isOpen = true;
    this.contentEl.empty();
    this.contentEl.addClass("ncl-review-host");
    this.rootEl = this.contentEl.createDiv({ cls: "ncl-review" });
    this.rootEl.dataset.width = "narrow";
    this.bindVaultEvents();
    this.startResizeObserver();
    this.resetViewState();
    await this.initialize();
  }

  async onClose(): Promise<void> {
    this.isOpen = false;
    this.loadVersion += 1;
    this.clearTimers();
    for (const ref of this.vaultRefs) {
      this.app.vault.offref(ref);
    }
    this.vaultRefs = [];
    this.dirtyPaths.clear();
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }
    this.cache.clear();
    this.cacheKeyByPath.clear();
    this.currentEntries = [];
    this.model = null;
    this.pendingSummaryToggles = [];
    this.refreshButtonEl = null;
    this.pendingRefreshFocusKey = null;
    this.searchClearEl = null;
    this.rootEl = null;
    this.contentEl.removeClass("ncl-review-host");
    this.contentEl.empty();
    await super.onClose();
  }

  onResize(): void {
    this.updateLayoutWidth();
    super.onResize();
  }

  /** Re-reads the record root for the current range without leaving the view. */
  refresh(): void {
    if (!this.isOpen || this.isRefreshing) return;
    this.pendingRefreshFocusKey = this.captureFocus()?.key ?? null;
    this.isRefreshing = true;
    this.updateRefreshButton();
    void this.loadScope({
      preserveContent: true,
      clearCache: true,
      manual: true,
      focusKey: this.pendingRefreshFocusKey ?? undefined
    });
  }

  private resetViewState(): void {
    const today = new Date();
    this.mode = "month";
    this.anchor = new Date(today.getFullYear(), today.getMonth(), 1);
    this.anchors.clear();
    this.anchors.set("month", this.anchor);
    this.filters = normalizeHistoryFilters(null);
    this.searchDraft = "";
    this.composingSearch = false;
    this.visibleCount = DEFAULT_TIMELINE_BATCH_SIZE;
    this.expandedItems.clear();
    this.readFailureCount = 0;
    this.loadError = null;
    this.hasLoadedOnce = false;
    this.loading = true;
    this.isRefreshing = false;
    this.pendingVaultRefresh = false;
    this.dirtyPaths.clear();
    this.rootMarkdownCount = 0;
    this.rootUnknownOrCopyFileCount = 0;
    this.currentEntries = [];
    this.model = null;
    this.cache.clear();
    this.cacheKeyByPath.clear();
  }

  private clearTimers(): void {
    if (this.eventTimer !== null) {
      window.clearTimeout(this.eventTimer);
      this.eventTimer = null;
    }
    if (this.searchTimer !== null) {
      window.clearTimeout(this.searchTimer);
      this.searchTimer = null;
    }
  }

  // -------------------------------------------------------------------------
  // Vault events, cache and loading
  // -------------------------------------------------------------------------

  private bindVaultEvents(): void {
    const vault = this.app.vault;
    this.vaultRefs.push(
      vault.on("create", (file) => {
        this.handleVaultTouch(file.path);
      })
    );
    this.vaultRefs.push(
      vault.on("modify", (file) => {
        this.handleVaultTouch(file.path);
      })
    );
    this.vaultRefs.push(
      vault.on("delete", (file) => {
        this.handleVaultTouch(file.path);
      })
    );
    this.vaultRefs.push(
      vault.on("rename", (file, oldPath) => {
        this.handleVaultTouch(oldPath);
        this.handleVaultTouch(file.path);
      })
    );
  }

  private handleVaultTouch(path: string): void {
    if (!this.isOpen) return;
    let root: string;
    try {
      root = this.host.getSettings().destinationRoot;
    } catch {
      return;
    }
    if (!isMarkdownInRecordRoot(path, root)) return;
    this.dirtyPaths.add(normalizeHistoryPath(path));
    if (this.eventTimer !== null) window.clearTimeout(this.eventTimer);
    this.eventTimer = window.setTimeout(() => {
      this.eventTimer = null;
      this.flushVaultRefresh();
    }, 300);
  }

  private flushVaultRefresh(): void {
    if (!this.isOpen) return;
    for (const path of this.dirtyPaths) this.invalidateCachePath(path);
    this.dirtyPaths.clear();
    if (this.loading || this.isRefreshing) {
      this.pendingVaultRefresh = true;
      return;
    }
    void this.loadScope({ preserveContent: true });
  }

  private listRootFiles(settings: LedgerSettings): TFile[] {
    const root = normalizeHistoryRoot(settings.destinationRoot);
    if (!root) return [];
    return this.app.vault
      .getMarkdownFiles()
      .filter((file) => isMarkdownInRecordRoot(file.path, root))
      .sort((a, b) => a.path.localeCompare(b.path));
  }

  private clearCache(): void {
    this.cache.clear();
    this.cacheKeyByPath.clear();
  }

  private invalidateCachePath(path: string): void {
    const normalized = normalizeHistoryPath(path);
    const oldKey = this.cacheKeyByPath.get(normalized);
    if (oldKey !== undefined) this.cache.delete(oldKey);
    this.cacheKeyByPath.delete(normalized);
  }

  private pruneCache(validPaths: ReadonlySet<string>): void {
    for (const [path, key] of this.cacheKeyByPath) {
      if (!validPaths.has(path)) {
        this.cache.delete(key);
        this.cacheKeyByPath.delete(path);
      }
    }
  }

  private storeCache(path: string, key: string, entry: ParsedHistoryFile): void {
    const previous = this.cacheKeyByPath.get(path);
    if (previous !== undefined && previous !== key) this.cache.delete(previous);
    this.cache.set(key, entry);
    this.cacheKeyByPath.set(path, key);
  }

  private async readEntry(file: TFile, failures: Set<string>): Promise<ParsedHistoryFile | null> {
    const path = normalizeHistoryPath(file.path);
    const mtime = file.stat.mtime;
    const size = file.stat.size;
    const key = `${path}|${mtime}|${size}`;
    const cached = this.cache.get(key);
    if (cached) return cached;
    try {
      const raw = await this.app.vault.cachedRead(file);
      if (!this.isOpen) return null;
      const entry = parseHistoryFile({ path, raw, mtime, size });
      this.storeCache(path, key, entry);
      return entry;
    } catch (error) {
      failures.add(path);
      console.warn("[record-my-learning] 暂时无法读取记录笔记，将在下次刷新重试", error);
      return null;
    }
  }

  private async readEntries(files: TFile[], failures: Set<string>): Promise<ParsedHistoryFile[]> {
    if (files.length === 0) return [];
    const results: Array<ParsedHistoryFile | null> = new Array(files.length).fill(null);
    let nextIndex = 0;
    const worker = async (): Promise<void> => {
      while (true) {
        const index = nextIndex;
        nextIndex += 1;
        if (index >= files.length) return;
        const file = files[index];
        if (!file) continue;
        results[index] = await this.readEntry(file, failures);
      }
    };
    const workers: Array<Promise<void>> = [];
    for (let count = 0; count < Math.min(3, files.length); count += 1) workers.push(worker());
    await Promise.all(workers);
    return results.filter((entry): entry is ParsedHistoryFile => entry !== null);
  }

  private async initialize(): Promise<void> {
    const version = ++this.loadVersion;
    this.loading = true;
    this.hasLoadedOnce = false;
    this.loadError = null;
    this.readFailureCount = 0;
    this.model = null;
    this.currentEntries = [];
    this.render({ resetScroll: true });

    try {
      const settings = this.host.getSettings();
      const allFiles = this.listRootFiles(settings);
      this.rootMarkdownCount = allFiles.length;
      this.rootUnknownOrCopyFileCount = countUnknownFiles(allFiles);
      this.pruneCache(new Set(allFiles.map((file) => normalizeHistoryPath(file.path))));

      const today = new Date();
      const currentMonth = new Date(today.getFullYear(), today.getMonth(), 1);
      let anchor = currentMonth;
      let entries: ParsedHistoryFile[] = [];
      let failures = new Set<string>();

      if (allFiles.length > 0) {
        const currentFiles = selectFilesForRange(allFiles, "month", currentMonth);
        const currentEntries = await this.readEntries(currentFiles, failures);
        if (!this.isOpen || version !== this.loadVersion) return;
        const hasCurrentDayRecords = currentEntries.some(
          (entry) =>
            entry.period.kind === "day" &&
            !entry.period.isConflictCopy &&
            entry.recordCount > 0
        );

        if (!hasCurrentDayRecords) {
          const cutoff = addLocalDays(
            new Date(today.getFullYear(), today.getMonth(), today.getDate()),
            1
          );
          const dayFiles = allFiles
            .filter((file) => {
              const period = parseRecordPeriod(file.path);
              return (
                period.kind === "day" &&
                !period.isConflictCopy &&
                period.start !== null &&
                period.start.getTime() < cutoff.getTime()
              );
            })
            .sort((a, b) => {
              const aStart = parseRecordPeriod(a.path).start?.getTime() ?? 0;
              const bStart = parseRecordPeriod(b.path).start?.getTime() ?? 0;
              return bStart - aStart || a.path.localeCompare(b.path);
            });
          const scanFailures = new Set<string>();
          for (const file of dayFiles) {
            const [entry] = await this.readEntries([file], scanFailures);
            if (!this.isOpen || version !== this.loadVersion) return;
            if (entry && entry.recordCount > 0 && entry.period.start) {
              anchor = new Date(entry.period.start.getFullYear(), entry.period.start.getMonth(), 1);
              break;
            }
          }
        }

        this.anchor = anchor;
        this.anchors.set("month", anchor);
        if (anchor.getTime() === currentMonth.getTime()) {
          entries = currentEntries;
        } else {
          failures = new Set<string>();
          const selected = selectFilesForRange(allFiles, "month", anchor);
          entries = await this.readEntries(selected, failures);
          if (!this.isOpen || version !== this.loadVersion) return;
        }
      } else {
        this.anchor = anchor;
        this.anchors.set("month", anchor);
      }

      this.currentEntries = entries;
      this.readFailureCount = failures.size;
      this.loading = false;
      this.hasLoadedOnce = true;
      this.loadError = null;
      this.model = null;
      this.render({ resetScroll: true });
      if (this.pendingVaultRefresh) {
        this.pendingVaultRefresh = false;
        void this.loadScope({ preserveContent: true });
      }
    } catch (error) {
      if (!this.isOpen || version !== this.loadVersion) return;
      console.warn("[record-my-learning] 初始化回顾视图失败", error);
      this.loading = false;
      this.hasLoadedOnce = true;
      this.model = null;
      this.loadError = "读取记录时遇到问题，请稍后刷新重试。";
      this.render({ resetScroll: true });
    }
  }

  private async loadScope(options: LoadScopeOptions): Promise<void> {
    if (!this.isOpen) return;
    const version = ++this.loadVersion;
    const focusKey = options.focusKey;
    if (options.manual) {
      this.isRefreshing = true;
      this.updateRefreshButton();
    }
    let preserveContent = Boolean(options.preserveContent && this.hasLoadedOnce && this.model);
    if (options.clearCache) this.clearCache();

    if (!preserveContent) {
      this.loading = true;
      this.loadError = null;
      this.model = null;
      this.pendingSummaryToggles = [];
      this.render({ resetScroll: options.resetScroll ?? true, focusKey });
    }

    const failures = new Set<string>();
    let entries: ParsedHistoryFile[] = [];
    try {
      const settings = this.host.getSettings();
      const allFiles = this.listRootFiles(settings);
      this.rootMarkdownCount = allFiles.length;
      this.rootUnknownOrCopyFileCount = countUnknownFiles(allFiles);
      this.pruneCache(new Set(allFiles.map((file) => normalizeHistoryPath(file.path))));
      const selected = selectFilesForRange(allFiles, this.mode, this.anchor);
      entries = await this.readEntries(selected, failures);
      if (!this.isOpen || version !== this.loadVersion) return;
      this.currentEntries = entries;
      this.readFailureCount = failures.size;
      this.loading = false;
      this.hasLoadedOnce = true;
      this.loadError = null;
      this.isRefreshing = false;
      this.anchors.set(this.mode, this.anchor);
      this.render({
        preserveScroll: preserveContent,
        resetScroll: !preserveContent,
        focusKey
      });
      this.pendingRefreshFocusKey = null;
      this.updateRefreshButton();
      if (this.pendingVaultRefresh) {
        this.pendingVaultRefresh = false;
        void this.loadScope({ preserveContent: true });
      }
    } catch (error) {
      if (!this.isOpen || version !== this.loadVersion) return;
      console.warn("[record-my-learning] 读取记录范围失败", error);
      this.loading = false;
      this.hasLoadedOnce = true;
      this.isRefreshing = false;
      this.model = null;
      this.loadError = "读取记录时遇到问题，请稍后刷新重试。";
      this.render({
        preserveScroll: preserveContent,
        resetScroll: !preserveContent,
        focusKey
      });
      this.pendingRefreshFocusKey = null;
    }
  }

  private rebuildModel(now: Date): RecordTimelineModel {
    let root = "";
    try {
      root = this.host.getSettings().destinationRoot;
    } catch {
      root = "";
    }
    return buildRecordTimeline(this.currentEntries, {
      root,
      mode: this.mode,
      anchor: this.anchor,
      today: now,
      filters: this.filters,
      limit: this.visibleCount
    });
  }

  // -------------------------------------------------------------------------
  // Navigation and filter state
  // -------------------------------------------------------------------------

  private switchMode(nextMode: HistoryRangeMode, focusKey?: string): void {
    if (!this.isOpen) return;
    if (nextMode === this.mode && !this.loading) return;
    const previousMode = this.mode;
    this.anchors.set(previousMode, this.anchor);
    this.mode = nextMode;
    const today = new Date();
    const nextAnchor = this.anchors.get(nextMode) ?? anchorForMode(nextMode, today);
    this.anchor = nextAnchor;
    this.anchors.set(nextMode, nextAnchor);
    this.filters = normalizeHistoryFilters({ ...this.filters, dayKey: null });
    this.visibleCount = DEFAULT_TIMELINE_BATCH_SIZE;
    void this.loadScope({
      preserveContent: false,
      focusKey: focusKey ?? `mode:${nextMode}`,
      resetScroll: true
    });
  }

  private navigatePeriod(delta: number, focusKey: string): void {
    if (this.mode === "all" || !this.isOpen) return;
    this.anchor = stepHistoryAnchor(this.mode, this.anchor, delta);
    this.anchors.set(this.mode, this.anchor);
    this.filters = normalizeHistoryFilters({ ...this.filters, dayKey: null });
    this.visibleCount = DEFAULT_TIMELINE_BATCH_SIZE;
    void this.loadScope({
      preserveContent: false,
      focusKey,
      resetScroll: true
    });
  }

  private jumpToToday(focusKey = "activity-today"): void {
    if (!this.isOpen) return;
    if (this.mode === "all") {
      this.switchMode("month", "mode:month");
      return;
    }
    this.anchor = anchorForMode(this.mode, new Date());
    this.anchors.set(this.mode, this.anchor);
    this.filters = normalizeHistoryFilters({ ...this.filters, dayKey: null });
    this.visibleCount = DEFAULT_TIMELINE_BATCH_SIZE;
    void this.loadScope({
      preserveContent: false,
      focusKey,
      resetScroll: true
    });
  }

  private openMonthFromYear(year: number, month: number): void {
    if (!this.isOpen) return;
    this.anchors.set(this.mode, this.anchor);
    this.mode = "month";
    this.anchor = new Date(year, month - 1, 1);
    this.anchors.set("month", this.anchor);
    this.filters = normalizeHistoryFilters({ ...this.filters, dayKey: null });
    this.visibleCount = DEFAULT_TIMELINE_BATCH_SIZE;
    void this.loadScope({
      preserveContent: false,
      focusKey: "mode:month",
      resetScroll: false
    });
  }

  private toggleDayFilter(dateKey: string): void {
    if (!this.isOpen || this.mode === "all" || !this.hasLoadedOnce) return;
    const nextDay = this.filters.dayKey === dateKey ? null : dateKey;
    this.filters = normalizeHistoryFilters({ ...this.filters, dayKey: nextDay });
    this.visibleCount = DEFAULT_TIMELINE_BATCH_SIZE;
    this.render({ preserveScroll: true, focusKey: `day:${dateKey}` });
  }

  private commitFilters(
    patch: Partial<RecordHistoryFilters>,
    options: { focusKey?: string; preserveScroll?: boolean } = {}
  ): void {
    if (!this.isOpen || !this.hasLoadedOnce) return;
    this.filters = normalizeHistoryFilters({ ...this.filters, ...patch });
    this.visibleCount = DEFAULT_TIMELINE_BATCH_SIZE;
    this.render({
      preserveScroll: options.preserveScroll ?? true,
      focusKey: options.focusKey
    });
  }

  private clearAllFilters(focusKey = "search-input"): void {
    if (this.searchTimer !== null) {
      window.clearTimeout(this.searchTimer);
      this.searchTimer = null;
    }
    this.searchDraft = "";
    this.composingSearch = false;
    this.filters = normalizeHistoryFilters(null);
    this.visibleCount = DEFAULT_TIMELINE_BATCH_SIZE;
    this.render({ preserveScroll: true, focusKey });
  }

  private removeStatusFilter(status: RecordStatusFilter): void {
    this.commitFilters(
      { statuses: this.filters.statuses.filter((value) => value !== status) },
      { focusKey: `status:${status}` }
    );
  }

  private toggleStatus(status: RecordStatusFilter, checked: boolean): void {
    const next = new Set<RecordStatusFilter>(this.filters.statuses);
    if (checked) next.add(status);
    else next.delete(status);
    const ordered = STATUS_ORDER.filter((value) => next.has(value));
    this.commitFilters({ statuses: ordered }, { focusKey: `status:${status}` });
  }

  private onSearchInput(value: string): void {
    this.searchDraft = value;
    if (this.searchClearEl) this.searchClearEl.hidden = value.length === 0;
    if (this.searchTimer !== null) window.clearTimeout(this.searchTimer);
    if (this.composingSearch) {
      this.searchTimer = null;
      return;
    }
    this.searchTimer = window.setTimeout(() => {
      this.searchTimer = null;
      this.applySearchDraft();
    }, 150);
  }

  private applySearchDraft(): void {
    if (!this.isOpen) return;
    if (this.searchTimer !== null) {
      window.clearTimeout(this.searchTimer);
      this.searchTimer = null;
    }
    const next = normalizeHistoryFilters({ ...this.filters, search: this.searchDraft });
    if (next.search === this.filters.search) return;
    this.filters = next;
    this.visibleCount = DEFAULT_TIMELINE_BATCH_SIZE;
    this.render({ preserveScroll: true });
  }

  private clearSearch(): void {
    if (this.searchTimer !== null) {
      window.clearTimeout(this.searchTimer);
      this.searchTimer = null;
    }
    this.searchDraft = "";
    this.composingSearch = false;
    const next = normalizeHistoryFilters({ ...this.filters, search: "" });
    if (next.search === this.filters.search && this.searchClearEl) {
      this.searchClearEl.hidden = true;
    }
    this.filters = next;
    this.visibleCount = DEFAULT_TIMELINE_BATCH_SIZE;
    this.render({
      preserveScroll: true,
      focusKey: "search-input"
    });
  }

  private loadMore(): void {
    if (!this.isOpen) return;
    this.visibleCount += DEFAULT_TIMELINE_BATCH_SIZE;
    this.render({ preserveScroll: true });
  }

  private openRecordNote(path: string, line?: number, newTab = false): void {
    runHostCall(
      () => {
        if (newTab) return this.host.openRecordNote(path, line, true);
        return this.host.openRecordNote(path, line);
      },
      "打开记录笔记"
    );
  }

  private openSourceNote(path: string): void {
    runHostCall(() => this.host.openSourceNote(path), "打开来源笔记");
  }

  private openRecordPanel(): void {
    runHostCall(() => this.host.openRecordPanel(), "打开记录面板");
  }

  private openTodayRecord(): void {
    runHostCall(() => this.host.openTodayRecord(), "打开今日记录");
  }

  private openSettings(): void {
    runHostCall(() => this.host.openSettings(), "打开设置");
  }

  private isNewTab(event: MouseEvent | KeyboardEvent): boolean {
    return event.ctrlKey || event.metaKey;
  }

  private ignoreCardClick(event: MouseEvent): boolean {
    const target = event.target instanceof Element ? event.target : null;
    if (target && target.closest("button, a, input, select, textarea, label, [data-no-card-open]")) {
      return true;
    }
    const selection = window.getSelection();
    if (selection && selection.toString().trim().length > 0) return true;
    return false;
  }

  // -------------------------------------------------------------------------
  // Rendering orchestration, focus and width
  // -------------------------------------------------------------------------

  private render(options: RenderOptions = {}): void {
    const root = this.rootEl;
    if (!root || !this.isOpen) return;
    const snapshot = options.preserveFocus === false ? null : this.captureFocus();
    const focusKey = options.focusKey ?? snapshot?.key ?? null;
    const scrollSnapshot = options.preserveScroll ? this.captureScroll() : null;
    const now = new Date();
    // The loaded state and the rendered model are separate: initialize() /
    // loadScope() deliberately clear `this.model` before asking for a fresh
    // render. Build the model from the freshly loaded entries here so a
    // successful load never falls through to the "cannot read" error state.
    let model: RecordTimelineModel | null = null;
    if (!this.loading && !this.loadError && this.hasLoadedOnce) {
      try {
        model = this.rebuildModel(now);
      } catch (error) {
        console.warn("[record-my-learning] 构建回顾视图模型失败", error);
        this.loadError = "读取记录时遇到问题，请稍后刷新重试。";
      }
    }
    this.model = model;

    root.empty();
    root.className = "ncl-review";
    root.dataset.state = this.loading ? "loading" : model && !this.loadError ? "ready" : "error";
    this.pendingSummaryToggles = [];
    this.refreshButtonEl = null;
    this.searchClearEl = null;

    this.buildHeader(root);

    if (this.loading) {
      this.buildSkeletonBody(root);
    } else if (this.loadError) {
      this.buildErrorBody(root);
    } else if (model) {
      root.dataset.state = "ready";
      try {
        this.buildFullBody(root, model, now);
      } catch (error) {
        console.warn("[record-my-learning] 渲染回顾视图失败", error);
        this.model = null;
        this.loadError = "读取记录时遇到问题，请稍后刷新重试。";
        root.empty();
        root.dataset.state = "error";
        this.buildHeader(root);
        this.buildErrorBody(root);
      }
    } else {
      this.buildErrorBody(root);
    }

    this.updateRefreshButton();
    this.syncSummaryClamps();
    this.updateLayoutWidth();
    this.restoreScroll(scrollSnapshot, options.resetScroll === true);
    this.restoreFocus(focusKey, snapshot);
  }

  private captureFocus(): FocusSnapshot | null {
    const root = this.rootEl;
    if (!root) return null;
    const active = document.activeElement as HTMLElement | null;
    if (!active || !root.contains(active)) return null;
    const focusHost = (active.closest("[data-ncl-focus]") as HTMLElement | null) ?? active;
    const key = focusHost.dataset.nclFocus ?? null;
    const input = active instanceof HTMLInputElement ? active : null;
    return {
      key,
      selectionStart: input ? input.selectionStart : null,
      selectionEnd: input ? input.selectionEnd : null
    };
  }

  private restoreFocus(key: string | null, snapshot: FocusSnapshot | null): void {
    if (!key || !this.rootEl) return;
    const candidates = Array.from(
      this.rootEl.querySelectorAll<HTMLElement>("[data-ncl-focus]")
    );
    let target = candidates.find((element) => element.dataset.nclFocus === key) ?? null;
    if (!target) {
      const fallbackKeys: string[] = [];
      if (key === "load-more") {
        fallbackKeys.push("__results__");
      } else if (key === "retry" || key === "retry-read-files") {
        fallbackKeys.push("refresh", "search-input");
      } else if (key.startsWith("range-empty") || key === "activity-today") {
        fallbackKeys.push("activity-today", "mode:month");
      } else if (key === "filtered-empty-all") {
        fallbackKeys.push("mode:all", "search-input");
      } else if (
        key.startsWith("chip-remove") ||
        key.startsWith("clear-all") ||
        key === "filtered-empty-clear" ||
        key.startsWith("source:")
      ) {
        fallbackKeys.push("search-input");
      }
      for (const fallback of fallbackKeys) {
        if (fallback === "__results__") {
          target =
            this.rootEl.querySelector<HTMLElement>('[data-ncl-fallback-focus="results"]') ??
            null;
        } else {
          target = candidates.find((element) => element.dataset.nclFocus === fallback) ?? null;
        }
        if (target) break;
      }
    }
    if (!target) return;
    target.focus({ preventScroll: true });
    if (target instanceof HTMLInputElement && snapshot?.selectionStart !== null && snapshot?.selectionStart !== undefined) {
      try {
        target.setSelectionRange(snapshot.selectionStart, snapshot.selectionEnd ?? snapshot.selectionStart);
      } catch {
        // Selection restoration is best-effort only.
      }
    }
  }

  private captureScroll(): ScrollSnapshot {
    const scroller = this.contentEl.closest(".view-content") as HTMLElement | null;
    return {
      contentTop: this.contentEl.scrollTop,
      scrollerTop: scroller ? scroller.scrollTop : null
    };
  }

  private restoreScroll(snapshot: ScrollSnapshot | null, reset: boolean): void {
    const scroller = this.contentEl.closest(".view-content") as HTMLElement | null;
    if (snapshot) {
      this.contentEl.scrollTop = snapshot.contentTop;
      if (scroller && snapshot.scrollerTop !== null) scroller.scrollTop = snapshot.scrollerTop;
      return;
    }
    if (reset) {
      this.contentEl.scrollTop = 0;
      if (scroller) scroller.scrollTop = 0;
    }
  }

  private startResizeObserver(): void {
    if (typeof ResizeObserver === "undefined" || !this.rootEl) return;
    this.resizeObserver = new ResizeObserver(() => {
      this.updateLayoutWidth();
    });
    this.resizeObserver.observe(this.rootEl);
  }

  private updateLayoutWidth(): void {
    const root = this.rootEl;
    if (!root) return;
    const width = root.getBoundingClientRect().width || this.contentEl.clientWidth;
    const next = width >= 820 ? "wide" : width >= 560 ? "medium" : "narrow";
    if (root.dataset.width !== next) root.dataset.width = next;
  }

  private updateRefreshButton(): void {
    const button = this.refreshButtonEl;
    if (!button) return;
    const busy = this.loading || this.isRefreshing;
    button.disabled = busy;
    button.classList.toggle("is-busy", this.isRefreshing);
    button.setAttribute("aria-busy", busy ? "true" : "false");
    setButtonLabel(button, this.isRefreshing ? "刷新中…" : "刷新");
  }

  // -------------------------------------------------------------------------
  // Header, skeleton and error states
  // -------------------------------------------------------------------------

  private buildHeader(root: HTMLElement): void {
    const header = root.createEl("header", { cls: "ncl-review-header" });
    const heading = header.createDiv({ cls: "ncl-review-heading" });
    heading.createEl("h1", { cls: "ncl-review-title", text: "回顾" });
    heading.createEl("p", {
      cls: "ncl-review-subtitle",
      text: "从周期笔记里，看见自己的学习轨迹。"
    });
    const actions = header.createDiv({ cls: "ncl-review-actions" });
    createActionButton(actions, {
      cls: "ncl-btn ncl-btn-primary ncl-review-open-today",
      icon: "calendar",
      text: "打开今日记录",
      focusKey: "open-today",
      onClick: () => this.openTodayRecord()
    });
    this.refreshButtonEl = createActionButton(actions, {
      cls: "ncl-btn ncl-review-refresh",
      icon: "refresh-cw",
      text: "刷新",
      focusKey: "refresh",
      disabled: this.loading || this.isRefreshing,
      onClick: () => this.refresh()
    });
  }

  private buildErrorBody(root: HTMLElement): void {
    const body = root.createDiv({ cls: "ncl-review-body" });
    const panel = body.createDiv({ cls: "ncl-empty-state ncl-error-state", attr: { role: "alert" } });
    const icon = panel.createDiv({ cls: "ncl-empty-icon", attr: { "aria-hidden": "true" } });
    setIcon(icon, "alert-triangle");
    panel.createEl("h3", { cls: "ncl-empty-title", text: "暂时无法读取记录" });
    panel.createEl("p", {
      cls: "ncl-empty-text",
      text: this.loadError ?? "读取记录时遇到问题，请稍后刷新重试。"
    });
    const actions = panel.createDiv({ cls: "ncl-empty-actions" });
    createActionButton(actions, {
      cls: "ncl-btn ncl-btn-primary",
      icon: "refresh-cw",
      text: "刷新重试",
      focusKey: "retry",
      onClick: () => this.refresh()
    });
    createActionButton(actions, {
      cls: "ncl-btn",
      text: "检查记录位置",
      focusKey: "error-open-settings",
      onClick: () => this.openSettings()
    });
  }

  private buildSkeletonBody(root: HTMLElement): void {
    const body = root.createDiv({ cls: "ncl-review-body" });
    const card = body.createEl("section", {
      cls: "ncl-activity-card ncl-activity-skeleton-card",
      attr: { "aria-label": "活跃记录加载中", "aria-busy": "true" }
    });
    this.buildActivityHeader(card, null);
    if (this.mode === "all") {
      card.createDiv({ cls: "ncl-skeleton ncl-skeleton-line" });
      card.createDiv({ cls: "ncl-skeleton ncl-skeleton-line is-short" });
    } else if (this.mode === "year") {
      const grid = card.createDiv({ cls: "ncl-activity-year ncl-skeleton-year" });
      for (let index = 0; index < 12; index += 1) {
        const mini = grid.createDiv({ cls: "ncl-activity-mini" });
        mini.createDiv({ cls: "ncl-skeleton ncl-skeleton-line is-short" });
        const cells = mini.createDiv({ cls: "ncl-activity-mini-grid" });
        for (let cell = 0; cell < 28; cell += 1) {
          cells.createSpan({ cls: "ncl-skeleton ncl-skeleton-cell" });
        }
      }
    } else {
      const grid = card.createDiv({ cls: "ncl-skeleton-calendar" });
      for (let row = 0; row < 5; row += 1) {
        const weekRow = grid.createDiv({ cls: "ncl-skeleton-week-row" });
        for (let column = 0; column < 7; column += 1) {
          weekRow.createSpan({ cls: "ncl-skeleton ncl-skeleton-cell" });
        }
      }
      card.createDiv({ cls: "ncl-skeleton ncl-skeleton-line ncl-skeleton-foot" });
    }

    const main = body.createDiv({ cls: "ncl-review-main" });
    const sidebar = main.createEl("aside", { cls: "ncl-review-sidebar" });
    const sideCard = sidebar.createDiv({ cls: "ncl-side-card" });
    sideCard.createDiv({ cls: "ncl-skeleton ncl-skeleton-line is-title" });
    for (let index = 0; index < 3; index += 1) {
      sideCard.createDiv({ cls: "ncl-skeleton ncl-skeleton-line" });
    }
    sideCard.createDiv({ cls: "ncl-skeleton ncl-skeleton-line is-short" });
    const filterCard = sidebar.createDiv({ cls: "ncl-side-card" });
    filterCard.createDiv({ cls: "ncl-skeleton ncl-skeleton-line is-title" });
    for (let index = 0; index < 4; index += 1) {
      filterCard.createDiv({ cls: "ncl-skeleton ncl-skeleton-line" });
    }

    const results = main.createEl("section", { cls: "ncl-review-results" });
    results.createDiv({ cls: "ncl-skeleton ncl-skeleton-search" });
    for (let index = 0; index < 3; index += 1) {
      const ghost = results.createDiv({ cls: "ncl-skeleton-card" });
      ghost.createDiv({ cls: "ncl-skeleton ncl-skeleton-line is-short" });
      ghost.createDiv({ cls: "ncl-skeleton ncl-skeleton-line" });
      ghost.createDiv({ cls: "ncl-skeleton ncl-skeleton-line" });
    }
  }

  // -------------------------------------------------------------------------
  // Full page body
  // -------------------------------------------------------------------------

  private buildFullBody(root: HTMLElement, model: RecordTimelineModel, now: Date): void {
    const body = root.createDiv({ cls: "ncl-review-body" });
    this.buildActivityCard(body, model, now);
    const main = body.createDiv({ cls: "ncl-review-main" });
    const sidebar = main.createEl("aside", {
      cls: "ncl-review-sidebar",
      attr: { "aria-label": "概览与筛选" }
    });
    this.buildOverviewCard(sidebar, model);
    this.buildReadonlyFooter(sidebar);
    const results = main.createEl("section", {
      cls: "ncl-review-results",
      attr: { "aria-label": "记录时间线", "data-ncl-fallback-focus": "results" }
    });
    results.tabIndex = -1;
    this.buildSearch(results);
    if (model.hasActiveFilters) this.buildFilterSummary(results, model);
    this.buildResultsMeta(results, model);
    this.buildTimeline(results, model);
    this.buildReadFailureNotice(results);
    const live = root.createDiv({
      cls: "ncl-sr-only",
      attr: { role: "status", "aria-live": "polite" }
    });
    live.textContent = `当前显示 ${model.totalFilteredCount} 条记录`;
  }

  // -------------------------------------------------------------------------
  // Activity card
  // -------------------------------------------------------------------------

  private buildActivityHeader(
    card: HTMLElement,
    model: RecordTimelineModel | null
  ): void {
    const header = card.createDiv({ cls: "ncl-activity-header" });
    const titleRow = header.createDiv({ cls: "ncl-activity-title-row" });
    titleRow.createEl("h2", { cls: "ncl-activity-title", text: "活跃记录" });
    const tabs = titleRow.createDiv({
      cls: "ncl-activity-tabs",
      attr: { role: "tablist", "aria-label": "活跃记录范围" }
    });
    for (const option of MODE_OPTIONS) {
      const active = this.mode === option.mode;
      const tab = createActionButton(tabs, {
        cls: `ncl-activity-tab${active ? " is-active" : ""}`,
        text: option.label,
        ariaLabel: `切换到${option.aria}`,
        focusKey: `mode:${option.mode}`,
        onClick: () => this.switchMode(option.mode)
      });
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-selected", String(active));
    }

    const controls = header.createDiv({ cls: "ncl-activity-controls" });
    if (this.mode !== "all") {
      const prevLabel =
        this.mode === "week" ? "上一周" : this.mode === "month" ? "上个月" : "上一年";
      const nextLabel =
        this.mode === "week" ? "下一周" : this.mode === "month" ? "下个月" : "下一年";
      createActionButton(controls, {
        cls: "ncl-icon-btn ncl-activity-nav",
        icon: "chevron-left",
        ariaLabel: prevLabel,
        title: prevLabel,
        focusKey: "activity-prev",
        onClick: () => this.navigatePeriod(-1, "activity-prev")
      });
      const label =
        model?.rangeLabel ?? createHistoryRange(this.mode, this.anchor).label;
      const rangeEl = controls.createSpan({
        cls: "ncl-activity-range",
        text: label,
        attr: { title: label }
      });
      rangeEl.dataset.range = this.mode;
      createActionButton(controls, {
        cls: "ncl-icon-btn ncl-activity-nav",
        icon: "chevron-right",
        ariaLabel: nextLabel,
        title: nextLabel,
        focusKey: "activity-next",
        onClick: () => this.navigatePeriod(1, "activity-next")
      });
      createActionButton(controls, {
        cls: "ncl-btn ncl-btn-small ncl-activity-today",
        text: "今天",
        ariaLabel: this.mode === "week" ? "回到本周" : this.mode === "month" ? "回到本月" : "回到今年",
        title: "回到今天所在的周期并清除指定日期",
        focusKey: "activity-today",
        onClick: () => this.jumpToToday("activity-today")
      });
    }
  }

  private buildActivityCard(
    parent: HTMLElement,
    model: RecordTimelineModel,
    now: Date
  ): void {
    const card = parent.createEl("section", {
      cls: "ncl-activity-card",
      attr: { "aria-label": "活跃记录" }
    });
    this.buildActivityHeader(card, model);
    const todayKey = formatLocalDateKey(now);
    const mode = this.mode;

    if (mode === "all") {
      card.createDiv({
        cls: "ncl-activity-all-note",
        text: `全部时间 · 共 ${model.scopeCount} 条记录（含 ${model.scopeUnknownOrCopyRecordCount} 条日期未识别/副本）；切换到周 / 月 / 年查看活跃记录`
      });
      return;
    }

    const templateOnly =
      model.activityTotals.total === 0 &&
      model.hasNonDayRecordFiles &&
      model.scopeDayRecordCount === 0;
    if (templateOnly) {
      const notice = card.createDiv({ cls: "ncl-activity-notice", attr: { role: "note" } });
      const icon = notice.createDiv({ cls: "ncl-notice-icon", attr: { "aria-hidden": "true" } });
      setIcon(icon, "info");
      const copy = notice.createDiv({ cls: "ncl-notice-copy" });
      copy.createEl("p", {
        text: "当前记录模板不按天拆分，活跃图无法按天统计；下方时间线仍会显示这些记录。"
      });
      copy.createDiv({
        cls: "ncl-notice-sub",
        text: `当前范围有 ${model.scopeNonDayRecordCount} 条周期记录，已计入概览与时间线。`
      });
      this.buildUnknownHint(card);
      return;
    }

    if (mode === "week") {
      this.buildWeekGrid(card, model, now, todayKey);
    } else if (mode === "month") {
      this.buildMonthGrid(card, model, now, todayKey);
    } else {
      this.buildYearGrid(card, model, now, todayKey);
    }

    if (mode === "year" && model.activityTotals.total === 0 && model.scopeDayRecordCount === 0) {
      card.createDiv({ cls: "ncl-activity-empty-note", text: "今年还没有按日记录" });
    }

    const footer = card.createDiv({ cls: "ncl-activity-footer" });
    const total = model.activityTotals.total;
    const activeDays = model.activityTotals.activeDays;
    let footnote: string;
    if (mode === "week") {
      footnote = `本周 ${total} 条记录 · ${activeDays} 天有记录 · 仅统计按日记录`;
    } else if (mode === "month") {
      footnote = `本月 ${total} 条记录 · ${activeDays} 天有记录 · 仅统计按日记录`;
    } else {
      footnote = `${this.anchor.getFullYear()} 年 · ${total} 条记录 · ${activeDays} 天有记录 · 仅统计按日记录`;
    }
    if (model.hasNonDayRecordFiles) footnote += " · 活跃图仅计按日记录";
    footer.createSpan({
      cls: "ncl-activity-footnote",
      text: footnote,
      attr: { title: "活跃记录仅按日粒度记录笔记（YYYY-MM-DD）统计；周期文件、日期未识别文件与冲突副本不计入日格。" }
    });
    this.buildLegend(footer);

    this.buildUnknownHint(card);
  }

  private buildUnknownHint(card: HTMLElement): void {
    if (this.rootUnknownOrCopyFileCount <= 0) return;
    const hint = card.createDiv({ cls: "ncl-activity-unknown-hint" });
    hint.createSpan({
      text: `另有 ${this.rootUnknownOrCopyFileCount} 篇记录笔记日期未识别，仅在「全部」中显示`,
      attr: { title: "包含日期未识别的记录笔记与冲突副本" }
    });
    createActionButton(hint, {
      cls: "ncl-link-inline",
      text: "查看全部",
      focusKey: "unknown-hint-all",
      onClick: () => this.switchMode("all")
    });
  }

  private buildLegend(parent: HTMLElement): void {
    const legend = parent.createDiv({
      cls: "ncl-activity-legend",
      attr: {
        role: "img",
        "aria-label": "活跃强度图例：从少到多共 5 档，第 1 档为无记录"
      }
    });
    legend.createSpan({ cls: "ncl-activity-legend-label", text: "少" });
    for (let level = 0; level <= 4; level += 1) {
      legend.createSpan({
        cls: `ncl-activity-swatch ncl-activity-level-${level}`,
        title: level === 0 ? "无记录" : `活跃强度 ${level} 档`,
        attr: { "aria-hidden": "true" }
      });
    }
    legend.createSpan({ cls: "ncl-activity-legend-label", text: "多" });
  }

  private makeDayButton(
    parent: HTMLElement,
    day: ActivityCell,
    variant: RenderVariant,
    selected: boolean,
    roving: boolean
  ): HTMLButtonElement {
    const classes = [
      "ncl-activity-cell",
      `ncl-activity-${variant}-cell`,
      `ncl-activity-level-${day.level}`
    ];
    if (day.isToday) classes.push("is-today");
    if (selected) classes.push("is-selected");
    const button = parent.createEl("button", { cls: classes.join(" ") });
    button.type = "button";
    const dateKey = day.dateKey ?? "";
    button.dataset.date = dateKey;
    button.dataset.nclFocus = `day:${dateKey}`;
    button.tabIndex = roving ? 0 : -1;
    const weekdayLabel = HISTORY_WEEKDAY_LABELS[day.weekday] ?? "";
    const dayNumber = day.dayOfMonth ?? 0;
    button.setAttribute("aria-label", `${dateKey} 周${weekdayLabel}，${day.count} 条记录`);
    button.setAttribute(
      "title",
      `${day.month ?? 0} 月 ${dayNumber} 日 · 周${weekdayLabel}${day.isToday ? " · 今天" : ""} · ${day.count} 条记录`
    );
    button.setAttribute("aria-pressed", String(selected));
    if (variant === "week") {
      const top = button.createSpan({ cls: "ncl-week-top" });
      top.createSpan({ cls: "ncl-week-weekday", text: `周${weekdayLabel}` });
      if (day.isToday) top.createSpan({ cls: "ncl-week-today", text: "今天" });
      button.createSpan({ cls: "ncl-week-daynum", text: String(dayNumber) });
      button.createSpan({ cls: "ncl-week-count", text: `${day.count} 条` });
    } else if (variant === "month") {
      button.createSpan({ cls: "ncl-activity-daynum", text: String(dayNumber) });
      if (day.count > 0) {
        button.createSpan({
          cls: "ncl-activity-count",
          text: String(day.count),
          attr: { "aria-hidden": "true" }
        });
      }
    } else if (day.isToday) {
      button.createSpan({ cls: "ncl-sr-only", text: "今天" });
    }
    button.addEventListener("click", () => {
      this.toggleDayFilter(dateKey);
    });
    return button;
  }

  private buildWeekGrid(
    card: HTMLElement,
    model: RecordTimelineModel,
    now: Date,
    todayKey: string
  ): void {
    const week = buildWeekActivity(this.anchor, model.activityCounts, now);
    const grid = card.createDiv({
      cls: "ncl-activity-week",
      attr: { role: "group", "aria-label": `${week.label} 活跃记录` }
    });
    const selectedKey = this.filters.dayKey;
    const roving = pickRovingDate(week.days, selectedKey, todayKey);
    for (const day of week.days) {
      if (!day.dateKey) continue;
      this.makeDayButton(
        grid,
        day,
        "week",
        selectedKey === day.dateKey,
        roving === day.dateKey
      );
    }
    this.bindActivityGridKeys(grid, grid, {
      firstKey: week.startKey,
      lastKey: week.endKey
    });
  }

  private buildMonthGrid(
    card: HTMLElement,
    model: RecordTimelineModel,
    now: Date,
    todayKey: string
  ): void {
    const month = buildMonthActivity(
      this.anchor.getFullYear(),
      this.anchor.getMonth() + 1,
      model.activityCounts,
      now
    );
    const container = card.createDiv({ cls: "ncl-activity-month" });
    const weekdays = container.createDiv({
      cls: "ncl-activity-weekdays",
      attr: { "aria-hidden": "true" }
    });
    for (const label of HISTORY_WEEKDAY_LABELS) {
      weekdays.createSpan({ cls: "ncl-activity-weekday", text: label });
    }
    const grid = container.createDiv({
      cls: "ncl-activity-month-grid",
      attr: { role: "group", "aria-label": `${month.label}活跃记录` }
    });
    const selectedKey = this.filters.dayKey;
    const roving = pickRovingDate(month.days, selectedKey, todayKey);
    for (const cell of month.cells) {
      if (cell.isPadding || !cell.dateKey) {
        grid.createSpan({
          cls: "ncl-activity-cell ncl-activity-month-cell ncl-activity-level-0 is-padding",
          attr: { "aria-hidden": "true" }
        });
        continue;
      }
      this.makeDayButton(
        grid,
        cell,
        "month",
        selectedKey === cell.dateKey,
        roving === cell.dateKey
      );
    }
    const firstKey = month.days[0]?.dateKey;
    const lastKey = month.days[month.days.length - 1]?.dateKey;
    if (firstKey && lastKey) {
      this.bindActivityGridKeys(grid, grid, { firstKey, lastKey });
    }
  }

  private buildYearGrid(
    card: HTMLElement,
    model: RecordTimelineModel,
    now: Date,
    todayKey: string
  ): void {
    const year = buildYearActivity(this.anchor.getFullYear(), model.activityCounts, now);
    const yearEl = card.createDiv({
      cls: "ncl-activity-year",
      attr: { role: "group", "aria-label": `${year.year} 年活跃记录` }
    });
    const selectedKey = this.filters.dayKey;
    const allDays = year.months.flatMap((month) => month.days);
    const roving = pickRovingDate(allDays, selectedKey, todayKey);
    for (const month of year.months) {
      const mini = yearEl.createEl("section", {
        cls: "ncl-activity-mini",
        attr: { "aria-label": month.label }
      });
      const head = mini.createDiv({ cls: "ncl-activity-mini-head" });
      createActionButton(head, {
        cls: "ncl-activity-month-title",
        text: `${month.month} 月`,
        ariaLabel: `查看 ${year.year} 年 ${month.month} 月`,
        title: `切换到 ${year.year} 年 ${month.month} 月`,
        focusKey: `year-month:${month.month}`,
        onClick: () => this.openMonthFromYear(year.year, month.month)
      });
      if (month.total > 0) {
        head.createSpan({
          cls: "ncl-activity-mini-count",
          text: `${month.total} 条`,
          attr: { title: `${month.label}共 ${month.total} 条按日记录` }
        });
      }
      const weekdays = mini.createDiv({
        cls: "ncl-activity-mini-weekdays",
        attr: { "aria-hidden": "true" }
      });
      for (const label of HISTORY_WEEKDAY_LABELS) {
        weekdays.createSpan({ text: label });
      }
      const grid = mini.createDiv({ cls: "ncl-activity-mini-grid" });
      for (const cell of month.cells) {
        if (cell.isPadding || !cell.dateKey) {
          grid.createSpan({
            cls: "ncl-activity-cell ncl-activity-year-cell ncl-activity-level-0 is-padding",
            attr: { "aria-hidden": "true" }
          });
          continue;
        }
        this.makeDayButton(
          grid,
          cell,
          "year",
          selectedKey === cell.dateKey,
          roving === cell.dateKey
        );
      }
    }
    this.bindActivityGridKeys(yearEl, yearEl, {
      firstKey: `${year.year}-01-01`,
      lastKey: `${year.year}-12-31`,
      year: year.year
    });
  }

  private bindActivityGridKeys(
    container: HTMLElement,
    scope: HTMLElement,
    config: { firstKey: string; lastKey: string; year?: number }
  ): void {
    container.addEventListener("keydown", (event) => {
      const target = event.target instanceof Element ? event.target : null;
      const button = target
        ? (target.closest("button.ncl-activity-cell[data-date]") as HTMLButtonElement | null)
        : null;
      if (!button || !container.contains(button)) return;
      const key = event.key;
      if (key === "Enter" || key === " ") return;
      const currentKey = button.dataset.date;
      if (!currentKey) return;
      const currentDate = parseDateKey(currentKey);
      if (!currentDate) return;
      let nextKey: string | null = null;
      if (key === "ArrowLeft") nextKey = formatLocalDateKey(addLocalDays(currentDate, -1));
      else if (key === "ArrowRight") nextKey = formatLocalDateKey(addLocalDays(currentDate, 1));
      else if (key === "ArrowUp") nextKey = formatLocalDateKey(addLocalDays(currentDate, -7));
      else if (key === "ArrowDown") nextKey = formatLocalDateKey(addLocalDays(currentDate, 7));
      else if (key === "Home") nextKey = config.firstKey;
      else if (key === "End") nextKey = config.lastKey;
      else if (
        config.year !== undefined &&
        (key === "PageUp" || key === "PageDown")
      ) {
        const delta = key === "PageUp" ? -1 : 1;
        const targetMonth = new Date(
          currentDate.getFullYear(),
          currentDate.getMonth() + delta,
          1
        );
        if (targetMonth.getFullYear() !== config.year) return;
        const lastDay = daysInLocalMonth(
          targetMonth.getFullYear(),
          targetMonth.getMonth() + 1
        );
        const targetDay = Math.min(currentDate.getDate(), lastDay);
        nextKey = formatLocalDateKey(
          new Date(targetMonth.getFullYear(), targetMonth.getMonth(), targetDay)
        );
      } else {
        return;
      }
      if (!nextKey) return;
      const cells = Array.from(
        scope.querySelectorAll<HTMLButtonElement>("button.ncl-activity-cell[data-date]")
      );
      const next = cells.find((cell) => cell.dataset.date === nextKey);
      if (!next) return;
      event.preventDefault();
      for (const cell of cells) cell.tabIndex = cell === next ? 0 : -1;
      next.focus();
    });
  }

  // -------------------------------------------------------------------------
  // Overview, filters and readonly footer
  // -------------------------------------------------------------------------

  private buildOverviewCard(parent: HTMLElement, model: RecordTimelineModel): void {
    const card = parent.createDiv({ cls: "ncl-side-card ncl-overview-card" });
    const heading = card.createDiv({ cls: "ncl-side-card-head" });
    heading.createEl("h2", {
      cls: "ncl-side-title",
      text: model.hasActiveFilters ? "当前结果" : "当前范围概览"
    });
    const scopeBits = [model.rangeLabel];
    if (model.filters.dayKey) scopeBits.push(formatDayChip(model.filters.dayKey));
    card.createDiv({ cls: "ncl-overview-scope", text: scopeBits.join(" · ") });

    const stats = card.createDiv({ cls: "ncl-overview-stats" });
    const rows: Array<{ label: string; value: string; unit: string }> = [
      { label: "记录条数", value: formatCount(model.stats.recordCount), unit: "条" },
      { label: "涉及笔记", value: formatCount(model.stats.noteCount), unit: "篇有更新" },
      { label: "净变化字数", value: formatCount(model.stats.netCharacters), unit: "字" }
    ];
    for (const row of rows) {
      const item = stats.createDiv({ cls: "ncl-overview-stat" });
      item.createSpan({ cls: "ncl-overview-stat-label", text: row.label });
      const value = item.createSpan({ cls: "ncl-overview-stat-value" });
      value.createSpan({ cls: "ncl-overview-stat-number", text: row.value });
      value.createSpan({ cls: "ncl-overview-stat-unit", text: row.unit });
    }
    if (model.stats.missingStatsCount > 0) {
      card.createDiv({
        cls: "ncl-overview-missing",
        text: `不含 ${model.stats.missingStatsCount} 条缺少统计的记录`
      });
    }

    const filters = card.createDiv({ cls: "ncl-filters" });

    const summaryGroup = filters.createDiv({ cls: "ncl-filter-group" });
    summaryGroup.createEl("h3", { cls: "ncl-filter-heading", text: "摘要来源" });
    const radioList = summaryGroup.createDiv({
      cls: "ncl-filter-options",
      attr: { role: "radiogroup", "aria-label": "摘要来源" }
    });
    for (const option of SUMMARY_OPTIONS) {
      const label = radioList.createEl("label", {
        cls: `ncl-filter-option${this.filters.summarySource === option.value ? " is-active" : ""}`,
        attr: {
          title:
            option.value === "local-fallback"
              ? "本地回退（含本地合并记录）"
              : option.value === "ai"
                ? "有 AI 摘要的记录（不含本地回退或无摘要记录）"
                : "所有记录"
        }
      });
      const input = label.createEl("input", { cls: "ncl-filter-input" });
      input.type = "radio";
      input.name = "ncl-review-summary-source";
      input.value = option.value;
      input.checked = this.filters.summarySource === option.value;
      input.dataset.nclFocus = `summary:${option.value}`;
      input.addEventListener("change", () => {
        if (!input.checked) return;
        this.commitFilters(
          { summarySource: option.value },
          { focusKey: `summary:${option.value}` }
        );
      });
      label.createSpan({ cls: "ncl-filter-option-label", text: option.label });
      if (option.value === "local-fallback") {
        label.createSpan({ cls: "ncl-filter-option-hint", text: "含本地合并" });
      }
    }

    const statusGroup = filters.createDiv({ cls: "ncl-filter-group" });
    const statusHead = statusGroup.createDiv({ cls: "ncl-filter-heading-row" });
    statusHead.createEl("h3", { cls: "ncl-filter-heading", text: "状态" });
    statusHead.createSpan({ cls: "ncl-filter-heading-hint", text: "可多选" });
    const checkList = statusGroup.createDiv({
      cls: "ncl-filter-options",
      attr: { role: "group", "aria-label": "状态筛选（同组内任一命中）" }
    });
    for (const option of STATUS_OPTIONS) {
      const active = this.filters.statuses.includes(option.value);
      const label = checkList.createEl("label", {
        cls: `ncl-filter-option${active ? " is-active" : ""}`,
        attr: { title: "同组内任一状态命中即显示，与摘要来源、来源笔记和搜索同时生效" }
      });
      const input = label.createEl("input", { cls: "ncl-filter-input" });
      input.type = "checkbox";
      input.checked = active;
      input.dataset.nclFocus = `status:${option.value}`;
      input.addEventListener("change", () => {
        this.toggleStatus(option.value, input.checked);
      });
      label.createSpan({ cls: "ncl-filter-option-label", text: option.label });
    }

    const sourceGroup = filters.createDiv({ cls: "ncl-filter-group ncl-sources-group" });
    const sourceHead = sourceGroup.createDiv({ cls: "ncl-filter-heading-row" });
    sourceHead.createEl("h3", { cls: "ncl-filter-heading", text: "来源笔记" });
    sourceHead.createSpan({ cls: "ncl-filter-heading-hint", text: "前 5 篇" });
    const options: typeof model.sourceRanking = [...model.sourceRanking];
    if (
      model.selectedSource &&
      !options.some((rank) => rank.key === model.selectedSource?.key)
    ) {
      options.unshift(model.selectedSource);
    }
    if (options.length === 0) {
      sourceGroup.createDiv({ cls: "ncl-sources-empty", text: "当前范围内暂无来源笔记" });
    } else {
      const list = sourceGroup.createDiv({
        cls: "ncl-source-list",
        attr: { role: "group", "aria-label": "按来源笔记筛选" }
      });
      for (const rank of options) {
        const active = this.filters.sourceNoteKey === rank.key;
        const button = createActionButton(list, {
          cls: `ncl-source-option${active ? " is-active" : ""}`,
          ariaLabel: `${active ? "取消筛选" : "筛选"}来源笔记 ${rank.displayName}`,
          title: `${rank.displayName} · ${rank.count} 条`,
          focusKey: `source:${rank.key}`,
          onClick: () => {
            this.commitFilters(
              { sourceNoteKey: active ? null : rank.key },
              { focusKey: `source:${rank.key}` }
            );
          }
        });
        button.setAttribute("aria-pressed", String(active));
        button.createSpan({ cls: "ncl-source-name", text: rank.displayName });
        button.createSpan({ cls: "ncl-source-count", text: String(rank.count) });
      }
    }
  }

  private buildReadonlyFooter(parent: HTMLElement): void {
    const footer = parent.createDiv({ cls: "ncl-review-readonly" });
    const line1 = footer.createDiv({ cls: "ncl-readonly-line" });
    const icon = line1.createSpan({ cls: "ncl-readonly-icon", attr: { "aria-hidden": "true" } });
    setIcon(icon, "lock");
    line1.createSpan({ text: "只读 · 仅展示可解析的记录行" });
    footer.createDiv({
      cls: "ncl-readonly-line ncl-readonly-sub",
      text: "不新增存储 · 不调用 AI"
    });
  }

  // -------------------------------------------------------------------------
  // Search, filter summary and timeline
  // -------------------------------------------------------------------------

  private buildSearch(parent: HTMLElement): void {
    const box = parent.createDiv({ cls: "ncl-review-search" });
    const icon = box.createSpan({
      cls: "ncl-search-icon",
      attr: { "aria-hidden": "true" }
    });
    setIcon(icon, "search");
    const input = box.createEl("input", { cls: "ncl-search-input" });
    input.type = "text";
    input.value = this.searchDraft;
    input.placeholder = "搜索笔记名、路径或摘要…";
    input.setAttribute("aria-label", "搜索笔记名、路径或摘要");
    input.setAttribute("autocomplete", "off");
    input.setAttribute("spellcheck", "false");
    input.dataset.nclFocus = "search-input";
    input.addEventListener("input", () => {
      this.onSearchInput(input.value);
    });
    input.addEventListener("compositionstart", () => {
      this.composingSearch = true;
    });
    input.addEventListener("compositionend", () => {
      this.composingSearch = false;
      this.onSearchInput(input.value);
    });
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        this.applySearchDraft();
      } else if (event.key === "Escape") {
        event.preventDefault();
        this.clearSearch();
      }
    });
    const clearButton = createActionButton(box, {
      cls: "ncl-icon-btn ncl-search-clear",
      icon: "x",
      ariaLabel: "清除搜索",
      title: "清除搜索",
      focusKey: "search-clear",
      hidden: this.searchDraft.length === 0,
      onClick: () => this.clearSearch()
    });
    this.searchClearEl = clearButton;
  }

  private buildFilterSummary(parent: HTMLElement, model: RecordTimelineModel): void {
    const row = parent.createDiv({
      cls: "ncl-filter-summary",
      attr: { "aria-label": "当前筛选条件" }
    });
    row.createSpan({ cls: "ncl-filter-summary-prefix", text: "筛选：" });
    const chips = row.createSpan({ cls: "ncl-filter-chips" });
    const addChip = (
      key: string,
      label: string,
      removeLabel: string,
      onRemove: () => void
    ): void => {
      const chip = chips.createSpan({ cls: "ncl-filter-chip" });
      chip.createSpan({ cls: "ncl-filter-chip-label", text: label });
      const remove = chip.createEl("button", { cls: "ncl-chip-remove" });
      remove.type = "button";
      remove.setAttribute("aria-label", removeLabel);
      remove.title = removeLabel;
      remove.dataset.nclFocus = `chip-remove:${key}`;
      const icon = remove.createSpan({
        cls: "ncl-btn-icon",
        attr: { "aria-hidden": "true" }
      });
      setIcon(icon, "x");
      remove.addEventListener("click", onRemove);
    };

    const filters = model.filters;
    if (filters.dayKey) {
      const dayKey = filters.dayKey;
      addChip("day", formatDayChip(dayKey), "取消指定日期筛选", () => {
        this.commitFilters({ dayKey: null }, { focusKey: `day:${dayKey}` });
      });
    }
    if (filters.summarySource !== "all") {
      const label = filters.summarySource === "ai" ? "AI 摘要" : "本地回退";
      addChip("summary", label, "取消摘要来源筛选", () => {
        this.commitFilters({ summarySource: "all" }, { focusKey: "summary:all" });
      });
    }
    for (const status of filters.statuses) {
      const option = STATUS_OPTIONS.find((item) => item.value === status);
      if (!option) continue;
      addChip(`status-${status}`, option.label, `取消${option.label}状态筛选`, () => {
        this.removeStatusFilter(status);
      });
    }
    if (filters.sourceNoteKey) {
      const label = model.selectedSource?.displayName ?? filters.sourceNoteKey;
      addChip("source", label, "取消来源笔记筛选", () => {
        this.commitFilters({ sourceNoteKey: null }, { focusKey: "search-input" });
      });
    }
    const searchText = filters.search.trim();
    if (searchText) {
      addChip("search", `搜索“${searchText}”`, "取消搜索筛选", () => {
        this.clearSearch();
      });
    }
    createActionButton(row, {
      cls: "ncl-link-btn ncl-clear-all",
      text: "清除全部",
      focusKey: "clear-all",
      onClick: () => this.clearAllFilters()
    });
  }

  private buildResultsMeta(parent: HTMLElement, model: RecordTimelineModel): void {
    const meta = parent.createDiv({ cls: "ncl-results-meta" });
    const bits = [model.rangeLabel];
    if (model.filters.dayKey) bits.push(formatDayChip(model.filters.dayKey));
    meta.createSpan({
      cls: "ncl-results-count",
      text: `共 ${model.totalFilteredCount} 条记录 · ${bits.join(" · ")}`
    });
    meta.createSpan({ cls: "ncl-results-order", text: "最新在前" });
  }

  private buildTimeline(parent: HTMLElement, model: RecordTimelineModel): void {
    const timeline = parent.createDiv({ cls: "ncl-timeline" });
    if (model.totalFilteredCount === 0) {
      if (model.hasActiveFilters) {
        this.buildFilteredEmptyState(timeline, model);
      } else if (model.scopeCount === 0 && (model.mode === "all" || this.rootMarkdownCount === 0)) {
        this.buildGlobalEmptyState(timeline);
      } else {
        this.buildRangeEmptyState(timeline, model);
      }
      return;
    }
    for (const group of model.visibleGroups) {
      this.buildTimelineGroup(timeline, group);
    }
    this.buildTimelineFooter(timeline, model);
  }

  private buildGlobalEmptyState(parent: HTMLElement): void {
    const panel = parent.createDiv({ cls: "ncl-empty-state" });
    const icon = panel.createDiv({ cls: "ncl-empty-icon", attr: { "aria-hidden": "true" } });
    setIcon(icon, "calendar");
    panel.createEl("h3", { cls: "ncl-empty-title", text: "还没有可回顾的记录" });
    panel.createEl("p", {
      cls: "ncl-empty-text",
      text: "下一次记录后，会在这里形成可回顾的时间线。"
    });
    const actions = panel.createDiv({ cls: "ncl-empty-actions" });
    createActionButton(actions, {
      cls: "ncl-btn ncl-btn-primary",
      icon: "file-text",
      text: "打开记录面板",
      focusKey: "empty-open-panel",
      onClick: () => this.openRecordPanel()
    });
    createActionButton(actions, {
      cls: "ncl-btn",
      icon: "calendar",
      text: "打开今日记录",
      focusKey: "empty-open-today",
      onClick: () => this.openTodayRecord()
    });
    createActionButton(actions, {
      cls: "ncl-link-btn",
      text: "检查记录位置",
      focusKey: "empty-open-settings",
      onClick: () => this.openSettings()
    });
  }

  private buildRangeEmptyState(parent: HTMLElement, model: RecordTimelineModel): void {
    const panel = parent.createDiv({ cls: "ncl-empty-state" });
    const icon = panel.createDiv({ cls: "ncl-empty-icon", attr: { "aria-hidden": "true" } });
    setIcon(icon, "calendar");
    const title =
      model.mode === "week"
        ? "这一周还没有记录"
        : model.mode === "month"
          ? "这个月还没有记录"
          : model.mode === "year"
            ? "这一年还没有记录"
            : "还没有可回顾的记录";
    panel.createEl("h3", { cls: "ncl-empty-title", text: title });
    panel.createEl("p", {
      cls: "ncl-empty-text",
      text: "当前范围保持原样，不会自动跳转；可以回到今天所在周期，或查看「全部」中的历史记录。"
    });
    const actions = panel.createDiv({ cls: "ncl-empty-actions" });
    if (model.mode !== "all") {
      createActionButton(actions, {
        cls: "ncl-btn ncl-btn-primary",
        text: "回到今天",
        focusKey: "range-empty-today",
        onClick: () => this.jumpToToday()
      });
    }
    createActionButton(actions, {
      cls: "ncl-btn",
      text: "查看全部",
      focusKey: "range-empty-all",
      onClick: () => this.switchMode("all")
      });
    createActionButton(actions, {
      cls: "ncl-link-btn",
      text: "打开今日记录",
      focusKey: "range-empty-today-record",
      onClick: () => this.openTodayRecord()
    });
  }

  private buildFilteredEmptyState(parent: HTMLElement, model: RecordTimelineModel): void {
    const panel = parent.createDiv({ cls: "ncl-empty-state ncl-filtered-empty" });
    const icon = panel.createDiv({ cls: "ncl-empty-icon", attr: { "aria-hidden": "true" } });
    setIcon(icon, "search");
    panel.createEl("h3", { cls: "ncl-empty-title", text: "没有符合筛选的记录" });
    let hint: string;
    if (model.filters.dayKey) {
      hint = `${formatDayChip(model.filters.dayKey)}没有符合条件的记录。`;
    } else {
      hint = "换个筛选条件试试，或清除筛选查看当前范围的全部记录。";
    }
    panel.createEl("p", { cls: "ncl-empty-text", text: hint });
    const countHint =
      model.mode === "all"
        ? `全部记录共 ${model.scopeCount} 条`
        : `当前范围共 ${model.scopeCount} 条可解析记录`;
    panel.createDiv({ cls: "ncl-empty-meta", text: countHint });
    const actions = panel.createDiv({ cls: "ncl-empty-actions" });
    createActionButton(actions, {
      cls: "ncl-btn ncl-btn-primary",
      text: "清除筛选",
      focusKey: "filtered-empty-clear",
      onClick: () => this.clearAllFilters()
    });
    if (model.mode !== "all") {
      createActionButton(actions, {
        cls: "ncl-btn",
        text: "查看全部",
        focusKey: "filtered-empty-all",
        onClick: () => this.switchMode("all")
      });
    }
  }

  private buildTimelineGroup(parent: HTMLElement, group: RecordTimelineGroup): void {
    const section = parent.createEl("section", {
      cls: "ncl-timeline-group",
      attr: { "aria-label": group.displayLabel }
    });
    const header = section.createDiv({ cls: "ncl-group-header" });
    const heading = header.createDiv({ cls: "ncl-group-heading" });
    heading.createEl("h3", { cls: "ncl-group-title", text: group.displayLabel });
    if (group.isConflictCopy) {
      heading.createSpan({ cls: "ncl-badge ncl-badge-copy", text: "副本" });
    } else if (!group.dateKnown) {
      heading.createSpan({ cls: "ncl-badge ncl-badge-muted", text: "日期未识别" });
    }
    heading.createSpan({
      cls: "ncl-group-count",
      text:
        group.shownCount < group.recordCount
          ? `${group.recordCount} 条记录 · 已显示 ${group.shownCount}`
          : `${group.recordCount} 条记录`
    });
    createActionButton(header, {
      cls: "ncl-link-btn ncl-group-open",
      text: "打开记录笔记",
      iconAfter: "arrow-up-right",
      focusKey: `group-open:${group.groupKey}`,
      onClick: (event) => {
        this.openRecordNote(group.targetPath, undefined, this.isNewTab(event));
      }
    });
    const list = section.createDiv({ cls: "ncl-group-records" });
    for (const item of group.records) {
      this.buildRecordCard(list, item);
    }
  }

  private buildRecordCard(parent: HTMLElement, item: RecordTimelineItem): void {
    const record = item.record;
    const timeLabel = timeLabelFor(record);
    const card = parent.createEl("article", { cls: "ncl-record-card" });
    card.tabIndex = 0;
    card.setAttribute("role", "group");
    card.setAttribute(
      "aria-label",
      `记录：${item.sourceDisplayName}，${timeLabel}，按 Enter 打开记录笔记`
    );
    card.dataset.nclFocus = `record-card:${item.id}`;
    card.addEventListener("click", (event) => {
      if (this.ignoreCardClick(event)) return;
      this.openRecordNote(item.targetPath, item.lineIndex, this.isNewTab(event));
    });
    card.addEventListener("keydown", (event) => {
      if (event.target !== card) return;
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        this.openRecordNote(item.targetPath, item.lineIndex, this.isNewTab(event));
      }
    });

    createActionButton(card, {
      cls: "ncl-record-time",
      text: timeLabel,
      ariaLabel: `打开记录笔记并定位到第 ${item.lineIndex + 1} 行`,
      title: `打开记录笔记（第 ${item.lineIndex + 1} 行）`,
      focusKey: `record-time:${item.id}`,
      onClick: (event) => {
        this.openRecordNote(item.targetPath, item.lineIndex, this.isNewTab(event));
      }
    });
    const rail = card.createDiv({
      cls: "ncl-record-rail",
      attr: { "aria-hidden": "true" }
    });
    rail.createSpan({ cls: `ncl-record-dot ${recordDotClass(item)}` });

    const body = card.createDiv({ cls: "ncl-record-body" });
    const top = body.createDiv({ cls: "ncl-record-top" });
    const titleWrap = top.createDiv({ cls: "ncl-record-title-wrap" });
    const sourceWrap = titleWrap.createDiv({ cls: "ncl-record-source-wrap" });
    sourceWrap.createSpan({
      cls: "ncl-record-source",
      text: item.sourceDisplayName
    });
    createActionButton(sourceWrap, {
      cls: "ncl-icon-btn ncl-record-source-open",
      icon: "arrow-up-right",
      ariaLabel: record.deleted
        ? `${item.sourceDisplayName} 已删除，无法打开来源笔记`
        : `打开来源笔记 ${item.sourceDisplayName}`,
      title: record.deleted ? "来源笔记已删除，无法打开" : "打开来源笔记",
      disabled: record.deleted,
      focusKey: `record-source:${item.id}`,
      onClick: (event) => {
        event.stopPropagation();
        this.openSourceNote(record.linkTarget);
      }
    });
    const sourcePath = normalizeHistoryPath(record.linkTarget) || record.linkTarget;
    titleWrap.createDiv({
      cls: "ncl-record-path",
      text: sourcePath,
      attr: { title: sourcePath }
    });

    const meta = top.createDiv({ cls: "ncl-record-meta" });
    const badges = meta.createDiv({ cls: "ncl-record-badges" });
    const localBadge = localSummaryBadge(item);
    if (localBadge) {
      badges.createSpan({
        cls: localBadge.cls,
        text: localBadge.text,
        attr: { title: localBadge.title }
      });
    }
    if (record.deleted) {
      badges.createSpan({ cls: "ncl-badge ncl-badge-deleted", text: "已删除" });
    }
    if (record.sealed) {
      badges.createSpan({ cls: "ncl-badge ncl-badge-sealed", text: "同步前快照" });
    }
    if (item.isMerged) {
      badges.createSpan({
        cls: "ncl-badge ncl-badge-merged",
        text: "合并",
        attr: { title: "由合并命令生成的记录（合并行计 1 条）" }
      });
    }

    if (record.stats) {
      const stats = record.stats;
      const statsWrap = meta.createDiv({ cls: "ncl-record-stats" });
      const pills: Array<{ cls: string; text: string; title: string }> = [
        { cls: "ncl-stat-added", text: `+${stats.added}`, title: `新增 ${stats.added} 字` },
        { cls: "ncl-stat-removed", text: `−${stats.removed}`, title: `删除 ${stats.removed} 字` },
        { cls: "ncl-stat-modified", text: `~${stats.modified}`, title: `改写 ${stats.modified} 字` }
      ];
      for (const pill of pills) {
        statsWrap.createSpan({
          cls: `ncl-stat-pill ${pill.cls}`,
          text: pill.text,
          attr: { title: pill.title, "aria-label": pill.title }
        });
      }
      const ratio = statsWrap.createSpan({
        cls: "ncl-record-ratio",
        attr: { title: `改 ${stats.total} 字（+${stats.added} / -${stats.removed} / ~${stats.modified}）` }
      });
      ratio.innerHTML = renderRatioBar(stats);
    }

    const summaryText = validSummaryText(item);
    if (summaryText) {
      const wrap = body.createDiv({ cls: "ncl-summary" });
      const textEl = wrap.createEl("p", { cls: "ncl-summary-text", text: summaryText });
      const expanded = this.expandedItems.has(item.id);
      if (!expanded) textEl.addClass("is-clamped");
      const toggle = createActionButton(wrap, {
        cls: "ncl-link-btn ncl-summary-toggle",
        text: expanded ? "收起" : "展开",
        ariaLabel: expanded ? "收起摘要" : "展开摘要",
        focusKey: `summary-toggle:${item.id}`,
        hidden: !expanded,
        onClick: () => {
          const nextExpanded = !this.expandedItems.has(item.id);
          if (nextExpanded) this.expandedItems.add(item.id);
          else this.expandedItems.delete(item.id);
          textEl.classList.toggle("is-clamped", !nextExpanded);
          buttonToggleSummary(toggle, nextExpanded);
        }
      });
      toggle.setAttribute("aria-expanded", String(expanded));
      this.pendingSummaryToggles.push({ id: item.id, textEl, button: toggle });
    }
  }

  private buildTimelineFooter(parent: HTMLElement, model: RecordTimelineModel): void {
    const footer = parent.createDiv({ cls: "ncl-timeline-footer" });
    footer.createSpan({
      cls: "ncl-timeline-shown",
      text: model.hasMore
        ? `已显示最近 ${model.shownCount} 条 · 共 ${model.totalFilteredCount} 条`
        : `已显示全部 ${model.totalFilteredCount} 条记录`
    });
    if (model.hasMore) {
      createActionButton(footer, {
        cls: "ncl-btn ncl-load-more",
        text: `加载更早记录 · 剩余 ${model.remainingCount} 条`,
        icon: "chevron-down",
        focusKey: "load-more",
        onClick: () => this.loadMore()
      });
    }
  }

  private syncSummaryClamps(): void {
    for (const entry of this.pendingSummaryToggles) {
      if (this.expandedItems.has(entry.id)) {
        entry.button.hidden = false;
        continue;
      }
      entry.button.hidden = entry.textEl.scrollHeight <= entry.textEl.clientHeight + 1;
    }
  }

  private buildReadFailureNotice(parent: HTMLElement): void {
    if (this.readFailureCount <= 0) return;
    const note = parent.createDiv({ cls: "ncl-read-error-note", attr: { role: "status" } });
    const icon = note.createSpan({
      cls: "ncl-notice-inline-icon",
      attr: { "aria-hidden": "true" }
    });
    setIcon(icon, "alert-triangle");
    note.createSpan({
      text: `有 ${this.readFailureCount} 篇记录笔记暂时无法读取，刷新重试。`
    });
    createActionButton(note, {
      cls: "ncl-link-inline",
      text: "重试",
      focusKey: "retry-read-files",
      onClick: () => this.refresh()
    });
  }
}

function buttonToggleSummary(button: HTMLButtonElement, expanded: boolean): void {
  button.setAttribute("aria-expanded", String(expanded));
  button.setAttribute("aria-label", expanded ? "收起摘要" : "展开摘要");
  setButtonLabel(button, expanded ? "收起" : "展开");
  button.hidden = false;
}
