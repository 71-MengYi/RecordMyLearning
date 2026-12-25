import { ItemView, setIcon, type WorkspaceLeaf } from "obsidian";
import type { CommitOptions, CommitResult, PendingNote } from "../core/types";
import type { LedgerSettings } from "../settings-model";
import {
  buildDiffPreview,
  buildPanelCards,
  describeAutoRecord,
  describePanelResult,
  formatAbsoluteTime,
  pickLatestPanelResult,
  resolvePanelTarget,
  resultFromCommit,
  summarizePanelCards,
  type DiffPreviewLine,
  type RecordPanelAutoChipView,
  type RecordPanelAutoInfo,
  type RecordPanelCard,
  type RecordPanelCardSummary,
  type RecordPanelConflictInfo,
  type RecordPanelOperationResult,
  type RecordPanelResultView,
  type RecordPanelTargetInfo
} from "./panel-model";

/**
 * Record panel — host contract (implemented by the plugin / main.ts integration).
 *
 * The view is intentionally read-only and side-effect free beyond calling these
 * callbacks. It never reads/writes vault files, clears pending data, calls AI or
 * the network, and never opens alert/confirm/prompt dialogs.
 *
 * Read-only getters (all synchronous, called from refresh()):
 * - getSettings(): current LedgerSettings; used only for target fallback and AI copy.
 * - getPendingSnapshot(): PendingNote[] clones from the ledger's in-memory snapshot.
 * - getAutoScheduleInfo(): auto-record state; the view derives the concise chip label.
 * - getConflictInfo(): flat conflict info when a conflict is active (may return null).
 *   Adapter for the modal-shaped ConflictModalInfo:
 *   { targetPath: info.conflict.targetPath, message: info.conflict.message,
 *     kind: info.conflict.kind, at: info.conflict.at,
 *     pendingPaths: info.pendingPaths, pendingCount: info.pendingCount,
 *     pendingCharacters: info.pendingCharacters }.
 * - getLastOperationResult(): latest host-side operation result for this session.
 * - getTargetInfo?(): optional resolvePeriodicPath result; when omitted the view calls
 *   the pure resolvePeriodicPath(settings, now) itself. Keep it consistent with commit.
 * - getActiveEditorOverride?(path): unsaved buffer { path, content } for that note, if
 *   it is the active Markdown editor; attached only to the single-note commit.
 *
 * Side-effect callbacks:
 * - commitAll(options): real submission. Should return the raw CommitResult (or null on
 *   thrown/aborted host handling) without clearing pending on failure. The view passes
 *   trigger:"manual", optional paths:[onePath] and optional editorOverride.
 *   IMPORTANT: commitAll should NOT open the conflict modal itself. When it returns
 *   { ok:false, reason:"conflict" }, the view refreshes and calls openConflictModal()
 *   once; if the host also opens it, users could see two stacked modals.
 * - requestDiscard(paths): host confirms (ConfirmModal or equivalent) and calls
 *   ledger.discardPending(paths), then refreshes the panel via onChange/refresh().
 * - openConflictModal(), openSettings(), openReview(), openTodayRecord(),
 *   openSourceNote(path), openRecordNote(path, line?): navigation/modal side effects.
 *
 * RecordPanelOperationResult is exported from panel-model.ts and re-exported below;
 * use resultFromCommit(commitResult, { action, at }) there to populate the host's
 * getLastOperationResult() slot without hand-mapping fields.
 */

export const RECORD_PANEL_VIEW_TYPE = "record-my-learning-panel";

export interface RecordPanelHost {
  getSettings(): LedgerSettings;
  getPendingSnapshot(): PendingNote[];
  getAutoScheduleInfo(): RecordPanelAutoInfo;
  getConflictInfo(): RecordPanelConflictInfo | null;
  getLastOperationResult(): RecordPanelOperationResult | null;
  getTargetInfo?(): RecordPanelTargetInfo;
  getActiveEditorOverride?(path: string): { path: string; content: string } | null | undefined;
  commitAll(options: CommitOptions): Promise<CommitResult | null>;
  requestDiscard(paths: string[]): void | Promise<void>;
  openConflictModal(): void | Promise<void>;
  openSettings(): void | Promise<void>;
  openReview(): void | Promise<void>;
  openTodayRecord(): void | Promise<void>;
  openSourceNote(path: string): void | Promise<void>;
  openRecordNote(path: string, line?: number): void | Promise<void>;
}

export type {
  DiffPreview,
  DiffPreviewLimits,
  DiffPreviewLine,
  DiffPreviewLineKind,
  DiffPreviewMode,
  RecordPanelAction,
  RecordPanelAutoChipView,
  RecordPanelAutoInfo,
  RecordPanelBadge,
  RecordPanelBadgeKind,
  RecordPanelCard,
  RecordPanelCardSummary,
  RecordPanelConflictInfo,
  RecordPanelOperationResult,
  RecordPanelResultLink,
  RecordPanelResultView,
  RecordPanelSegmentModel,
  RecordPanelTargetInfo
} from "./panel-model";

type CommitBusyState =
  | { kind: "all"; text: string }
  | { kind: "single"; path: string; text: string };

interface ActionFeedback {
  tone: "error" | "info";
  text: string;
}

interface PanelRenderData {
  cards: RecordPanelCard[];
  summary: RecordPanelCardSummary;
  auto: RecordPanelAutoChipView;
  target: RecordPanelTargetInfo;
  conflict: RecordPanelConflictInfo | null;
  result: { raw: RecordPanelOperationResult; view: RecordPanelResultView } | null;
}

interface ButtonOptions {
  cls: string;
  text?: string;
  icon?: string;
  spinner?: boolean;
  title?: string;
  ariaLabel?: string;
  focusKey?: string;
  disabled?: boolean;
  onClick?: (event: MouseEvent) => void;
}

let panelInstanceCounter = 0;

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message.trim() || error.name || "未知错误";
  const text = String(error ?? "").trim();
  return text || "未知错误";
}

function setButtonVisual(
  button: HTMLButtonElement,
  options: { text: string; icon?: string; spinner?: boolean }
): void {
  button.replaceChildren();
  if (options.spinner) {
    button.createSpan({ cls: "ncl-spinner ncl-button-spinner", attr: { "aria-hidden": "true" } });
  } else if (options.icon) {
    const iconEl = button.createSpan({ cls: "ncl-button-icon", attr: { "aria-hidden": "true" } });
    setIcon(iconEl, options.icon);
  }
  button.createSpan({ cls: "ncl-button-label", text: options.text });
}

function makeButton(parent: HTMLElement, options: ButtonOptions): HTMLButtonElement {
  const button = parent.createEl("button", { cls: options.cls });
  button.type = "button";
  if (options.title) button.title = options.title;
  if (options.ariaLabel) button.setAttribute("aria-label", options.ariaLabel);
  if (options.focusKey) button.setAttribute("data-ncl-focus", options.focusKey);
  if (options.disabled) button.disabled = true;
  if (options.text !== undefined || options.icon || options.spinner) {
    setButtonVisual(button, {
      text: options.text ?? "",
      ...(options.icon ? { icon: options.icon } : {}),
      ...(options.spinner ? { spinner: true } : {})
    });
  }
  if (options.onClick) button.addEventListener("click", options.onClick);
  return button;
}

function safeIsoTimestamp(timestamp: number): string | null {
  if (!Number.isFinite(timestamp)) return null;
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export class RecordPanelView extends ItemView {
  private readonly host: RecordPanelHost;
  private readonly domIdPrefix: string;
  private readonly expandedPaths = new Set<string>();
  private rootEl: HTMLElement | null = null;
  private isOpen = false;
  private scrollTop = 0;
  private commitBusy: CommitBusyState | null = null;
  private pendingFocusKey: string | null = null;
  private actionFeedback: ActionFeedback | null = null;
  private resultFallback: RecordPanelOperationResult | null = null;

  constructor(leaf: WorkspaceLeaf, host: RecordPanelHost) {
    super(leaf);
    this.host = host;
    panelInstanceCounter += 1;
    this.domIdPrefix = `ncl-record-panel-${panelInstanceCounter}`;
  }

  getViewType(): string {
    return RECORD_PANEL_VIEW_TYPE;
  }

  getDisplayText(): string {
    return "记录";
  }

  getIcon(): string {
    return "history";
  }

  async onOpen(): Promise<void> {
    this.isOpen = true;
    this.contentEl.empty();
    this.contentEl.addClass("ncl-panel-host");
    const root = this.contentEl.createDiv({ cls: "ncl-panel" });
    root.tabIndex = -1;
    root.setAttribute("role", "region");
    root.setAttribute("aria-label", "记录面板");
    this.rootEl = root;
    this.render(null);
    if (this.scrollTop > 0) root.scrollTop = this.scrollTop;
  }

  async onClose(): Promise<void> {
    if (this.rootEl) this.scrollTop = this.rootEl.scrollTop;
    this.isOpen = false;
    this.actionFeedback = null;
    this.rootEl?.empty();
    this.rootEl = null;
    this.contentEl.empty();
    this.contentEl.removeClass("ncl-panel-host");
  }

  /**
   * Re-reads every host getter and rebuilds the panel. Expanded cards, scroll
   * position and focus inside the panel are preserved when their nodes survive.
   */
  refresh(): void {
    if (!this.isOpen || !this.rootEl) return;
    const active = document.activeElement;
    let focusKey: string | null = null;
    if (active instanceof HTMLElement && this.rootEl.contains(active)) {
      focusKey = this.focusKeyOf(active);
    }
    this.render(focusKey);
  }

  private refreshForFocus(focusKey: string | null): void {
    if (!this.isOpen || !this.rootEl) return;
    this.render(focusKey);
  }

  private focusKeyOf(element: HTMLElement): string | null {
    const holder = element.closest<HTMLElement>("[data-ncl-focus]");
    return holder?.getAttribute("data-ncl-focus") ?? null;
  }

  private focusByKey(root: HTMLElement, key: string): boolean {
    const candidates = Array.from(root.querySelectorAll<HTMLElement>("[data-ncl-focus]"));
    for (const candidate of candidates) {
      if (candidate.getAttribute("data-ncl-focus") !== key) continue;
      if (candidate.hasAttribute("disabled")) return false;
      candidate.focus({ preventScroll: true });
      return true;
    }
    return false;
  }

  private readHostData(now: number): PanelRenderData {
    const settings = this.host.getSettings();
    const pending = this.host.getPendingSnapshot();
    const cards = buildPanelCards(pending, now);
    const summary = summarizePanelCards(cards);
    const auto = describeAutoRecord(this.host.getAutoScheduleInfo(), now);
    const targetOverride = this.host.getTargetInfo ? this.host.getTargetInfo() : undefined;
    const target = resolvePanelTarget(settings, now, targetOverride);
    const conflict = cards.length > 0 ? this.host.getConflictInfo() : null;

    let hostResult: RecordPanelOperationResult | null = null;
    try {
      hostResult = this.host.getLastOperationResult();
    } catch {
      hostResult = null;
    }
    const rawResult = pickLatestPanelResult(hostResult, this.resultFallback);
    const result = rawResult ? { raw: rawResult, view: describePanelResult(rawResult, now) } : null;
    return { cards, summary, auto, target, conflict, result };
  }

  private render(focusKey: string | null): void {
    const root = this.rootEl;
    if (!root) return;
    const savedScroll = root.scrollTop;
    const now = Date.now();
    let data: PanelRenderData | null = null;
    let readError: string | null = null;
    try {
      data = this.readHostData(now);
    } catch (error) {
      readError = errorText(error);
    }

    root.replaceChildren();
    root.setAttribute("aria-busy", this.commitBusy ? "true" : "false");
    const inner = root.createDiv({ cls: "ncl-panel-inner" });
    this.renderHeader(inner);

    if (!data) {
      this.renderReadError(inner, readError ?? "未知错误");
    } else {
      this.renderOverview(inner, data);
      if (this.hasActiveConflict(data)) this.renderConflictBar(inner, data);
      this.renderActions(inner, data);
      if (this.commitBusy) this.renderBusyBanner(inner);
      this.renderTarget(inner, data.target);
      if (this.actionFeedback) this.renderFeedback(inner);
      if (data.cards.length === 0) this.renderEmpty(inner, data.target);
      else this.renderPending(inner, data);
      if (data.result) this.renderResult(inner, data.result.raw, data.result.view);
    }

    root.scrollTop = savedScroll;
    this.scrollTop = root.scrollTop;

    if (this.commitBusy) {
      this.focusByKey(root, "busy-status");
      return;
    }
    if (!focusKey) return;
    if (this.focusByKey(root, focusKey)) return;
    if (this.focusByKey(root, "result-open")) return;
    if (this.focusByKey(root, "primary")) return;
    root.focus({ preventScroll: true });
  }

  private hasActiveConflict(data: PanelRenderData): boolean {
    return Boolean(data.conflict && data.cards.length > 0);
  }

  private renderHeader(parent: HTMLElement): void {
    const busy = Boolean(this.commitBusy);
    const header = parent.createEl("header", { cls: "ncl-panel-header" });
    const brand = header.createDiv({ cls: "ncl-panel-brand" });
    const mark = brand.createSpan({ cls: "ncl-brand-mark", attr: { "aria-hidden": "true" } });
    mark.createSpan({ cls: "ncl-brand-bar is-modified" });
    mark.createSpan({ cls: "ncl-brand-bar is-added" });
    mark.createSpan({ cls: "ncl-brand-bar is-removed" });
    const titles = brand.createDiv({ cls: "ncl-panel-titles" });
    titles.createEl("h2", { cls: "ncl-panel-title", text: "记录" });
    titles.createSpan({ cls: "ncl-panel-subtitle", text: "学习轨迹 · 本地记录" });

    const actions = header.createDiv({ cls: "ncl-header-actions" });
    makeButton(actions, {
      cls: "ncl-button ncl-button-ghost ncl-header-button",
      text: "回顾",
      icon: "history",
      title: "打开回顾",
      ariaLabel: "打开回顾",
      focusKey: "review",
      disabled: busy,
      onClick: () => void this.runNavigation(() => this.host.openReview(), "无法打开回顾")
    });
    makeButton(actions, {
      cls: "ncl-button ncl-button-ghost ncl-header-button",
      text: "设置",
      icon: "settings",
      title: "打开设置",
      ariaLabel: "打开设置",
      focusKey: "settings",
      disabled: busy,
      onClick: () => void this.runNavigation(() => this.host.openSettings(), "无法打开设置")
    });
  }

  private renderOverview(parent: HTMLElement, data: PanelRenderData): void {
    const overview = parent.createEl("section", {
      cls: "ncl-overview",
      attr: { "aria-label": "待记录概览" }
    });
    const top = overview.createDiv({ cls: "ncl-overview-top" });
    const summary = top.createDiv({ cls: "ncl-summary" });
    const countLine = summary.createDiv({ cls: "ncl-summary-count" });
    countLine.createEl("strong", {
      cls: "ncl-summary-number",
      text: String(data.summary.noteCount)
    });
    countLine.createSpan({ cls: "ncl-summary-count-label", text: "篇待记录" });
    summary.createDiv({
      cls: "ncl-summary-net",
      text: `约 ${data.summary.netCharacters} 字 · 净变化`
    });

    const chip = top.createSpan({
      cls: data.auto.enabled ? "ncl-auto-chip" : "ncl-auto-chip is-off",
      attr: { title: data.auto.detail }
    });
    const chipIcon = chip.createSpan({ cls: "ncl-auto-chip-icon", attr: { "aria-hidden": "true" } });
    setIcon(chipIcon, "clock");
    chip.createSpan({ cls: "ncl-auto-chip-text", text: data.auto.label });
  }

  private renderConflictBar(parent: HTMLElement, data: PanelRenderData): void {
    const conflict = data.conflict;
    if (!conflict) return;
    const title = `记录笔记有了新改动，${data.cards.length} 篇变更已保留`;
    const bar = parent.createDiv({
      cls: "ncl-conflict-bar",
      attr: { role: "alert", "aria-label": "记录冲突" }
    });
    const main = bar.createDiv({ cls: "ncl-conflict-main" });
    const icon = main.createSpan({ cls: "ncl-conflict-icon", attr: { "aria-hidden": "true" } });
    setIcon(icon, "alert-triangle");
    const copy = main.createDiv({ cls: "ncl-conflict-copy" });
    copy.createDiv({ cls: "ncl-conflict-title", text: title });
    const message = conflict.message.trim();
    if (message && message !== title) {
      copy.createEl("p", { cls: "ncl-conflict-message", text: message });
    }
    const actions = bar.createDiv({ cls: "ncl-conflict-actions" });
    makeButton(actions, {
      cls: "ncl-button ncl-button-sm ncl-button-secondary ncl-conflict-button",
      text: "处理冲突",
      title: "选择如何写入最新目标或另存副本",
      focusKey: "conflict-resolve",
      disabled: Boolean(this.commitBusy),
      onClick: () => void this.openConflict()
    });
  }

  private renderActions(parent: HTMLElement, data: PanelRenderData): void {
    const busy = Boolean(this.commitBusy);
    const conflictActive = this.hasActiveConflict(data);
    const actions = parent.createDiv({ cls: "ncl-actions" });

    const disablePrimary =
      busy || (!conflictActive && (data.cards.length === 0 || !data.target.ok));
    const primary = makeButton(actions, {
      cls: "ncl-button ncl-button-primary ncl-panel-primary",
      focusKey: "primary",
      disabled: disablePrimary
    });
    if (busy) {
      primary.setAttribute("aria-busy", "true");
      primary.title = "正在记录，请稍候…";
      setButtonVisual(primary, { text: "正在记录…", spinner: true });
    } else if (conflictActive) {
      primary.title = "处理记录笔记的同步冲突";
      setButtonVisual(primary, { text: "处理冲突", icon: "alert-triangle" });
      primary.addEventListener("click", () => void this.openConflict());
    } else {
      setButtonVisual(primary, { text: `记录全部（${data.cards.length} 篇）` });
      if (!data.target.ok) primary.title = "记录位置无效，请先修正设置";
      else if (data.cards.length === 0) primary.title = "当前没有待记录变更";
      else {
        primary.title = "将全部待记录变更写入当月月记的当天标题下";
        primary.addEventListener("click", () => void this.recordAll());
      }
    }

    makeButton(actions, {
      cls: "ncl-button ncl-button-secondary ncl-panel-secondary",
      text: "打开今日记录",
      icon: "file-text",
      title: "打开今日记录笔记",
      focusKey: "today",
      disabled: busy,
      onClick: () => void this.runNavigation(() => this.host.openTodayRecord(), "无法打开今日记录")
    });
  }

  private renderBusyBanner(parent: HTMLElement): void {
    if (!this.commitBusy) return;
    const banner = parent.createDiv({
      cls: "ncl-busy-banner",
      attr: {
        role: "status",
        "aria-live": "polite",
        "data-ncl-focus": "busy-status",
        tabindex: -1
      }
    });
    banner.createSpan({ cls: "ncl-spinner", attr: { "aria-hidden": "true" } });
    banner.createSpan({ cls: "ncl-busy-text", text: this.commitBusy.text });
  }

  private renderTarget(parent: HTMLElement, target: RecordPanelTargetInfo): void {
    if (target.ok) {
      const row = parent.createDiv({
        cls: "ncl-target",
        attr: { "aria-label": "写入目标", title: target.path }
      });
      row.createSpan({ cls: "ncl-target-label", text: "将写入" });
      row.createEl("code", { cls: "ncl-target-path", text: target.path });
      return;
    }
    const row = parent.createDiv({
      cls: "ncl-target is-invalid",
      attr: { "aria-label": "写入目标无效" }
    });
    row.createSpan({ cls: "ncl-target-label", text: "将写入" });
    const problem = row.createDiv({ cls: "ncl-target-problem" });
    problem.createSpan({ cls: "ncl-target-error", text: target.error });
    makeButton(problem, {
      cls: "ncl-button ncl-button-sm ncl-button-secondary ncl-target-settings",
      text: "去设置",
      focusKey: "target-settings",
      disabled: Boolean(this.commitBusy),
      onClick: () => void this.runNavigation(() => this.host.openSettings(), "无法打开设置")
    });
  }

  private renderFeedback(parent: HTMLElement): void {
    const feedback = this.actionFeedback;
    if (!feedback) return;
    const isError = feedback.tone === "error";
    const alert = parent.createDiv({
      cls: isError ? "ncl-alert is-error" : "ncl-alert is-info",
      attr: { role: isError ? "alert" : "status" }
    });
    const icon = alert.createSpan({ cls: "ncl-alert-icon", attr: { "aria-hidden": "true" } });
    setIcon(icon, isError ? "alert-triangle" : "history");
    alert.createSpan({ cls: "ncl-alert-text", text: feedback.text });
  }

  private renderEmpty(parent: HTMLElement, target: RecordPanelTargetInfo): void {
    const empty = parent.createEl("section", {
      cls: "ncl-empty",
      attr: { "aria-label": "全部已记录" }
    });
    const icon = empty.createSpan({ cls: "ncl-empty-icon", attr: { "aria-hidden": "true" } });
    setIcon(icon, "check");
    empty.createEl("h3", { cls: "ncl-empty-title", text: "全部已记录" });
    empty.createEl("p", {
      cls: "ncl-empty-text",
      text: "本地没有待记录变更。修改任意一篇笔记后回到这里，展开卡片可预览改动，再点「记录全部」。"
    });
    if (target.ok) {
      empty.createEl("p", {
        cls: "ncl-empty-note",
        text: "第一次记录时，会自动创建当月月记（YYYY-MM.md），并写入当天的日期标题。"
      });
    }
  }

  private renderPending(parent: HTMLElement, data: PanelRenderData): void {
    const section = parent.createEl("section", {
      cls: "ncl-pending",
      attr: { "aria-label": "待记录变更" }
    });
    const head = section.createDiv({ cls: "ncl-section-head" });
    head.createEl("h3", { cls: "ncl-section-title", text: "待记录变更" });
    head.createSpan({ cls: "ncl-section-meta", text: "按最近更新" });
    const list = section.createDiv({ cls: "ncl-change-list" });
    data.cards.forEach((card, index) => this.renderCard(list, card, index, data));
  }

  private renderCard(
    list: HTMLElement,
    card: RecordPanelCard,
    index: number,
    data: PanelRenderData
  ): void {
    const expanded = this.expandedPaths.has(card.path);
    const busy = Boolean(this.commitBusy);
    const cardId = `${this.domIdPrefix}-card-${index}`;
    const titleId = `${cardId}-title`;
    const diffId = `${cardId}-diff`;
    const article = list.createEl("article", {
      cls: expanded ? "ncl-change-card is-expanded" : "ncl-change-card",
      attr: { "aria-labelledby": titleId }
    });

    const toggle = article.createEl("button", {
      cls: "ncl-card-toggle",
      attr: {
        "aria-expanded": expanded ? "true" : "false",
        "aria-controls": diffId,
        "data-ncl-focus": `toggle:${card.path}`,
        title: expanded ? "收起变更预览" : "展开变更预览"
      }
    });
    toggle.type = "button";
    if (busy) toggle.disabled = true;
    const chevron = toggle.createSpan({ cls: "ncl-card-chevron", attr: { "aria-hidden": "true" } });
    setIcon(chevron, "chevron-right");
    const heading = toggle.createSpan({ cls: "ncl-card-headmain" });
    heading.createSpan({ cls: "ncl-note-title", text: card.title, attr: { id: titleId } });
    heading.createSpan({
      cls: "ncl-note-path",
      text: card.path || card.title,
      attr: { title: card.path || card.title }
    });
    const timeAttrs: Record<string, string> = { title: card.absoluteTime };
    const iso = safeIsoTimestamp(card.updatedAt);
    if (iso) timeAttrs.datetime = iso;
    toggle.createEl("time", {
      cls: "ncl-note-time",
      text: card.relativeTime,
      attr: timeAttrs
    });
    toggle.addEventListener("click", () => this.toggleExpanded(card.path));

    const body = article.createDiv({ cls: "ncl-card-body" });
    this.renderStats(body, card);
    if (card.badges.length > 0) {
      const badges = body.createDiv({ cls: "ncl-badges", attr: { "aria-label": "状态" } });
      for (const badge of card.badges) {
        badges.createSpan({ cls: `ncl-badge ncl-badge-${badge.kind}`, text: badge.label });
      }
    }

    const expandedEl = article.createDiv({
      cls: "ncl-card-expanded",
      attr: { id: diffId, role: "region", "aria-label": `${card.title} 的变更预览` }
    });
    if (!expanded) expandedEl.hidden = true;
    else this.renderExpanded(expandedEl, card, data);
  }

  private renderStats(parent: HTMLElement, card: RecordPanelCard): void {
    const meta = parent.createDiv({ cls: "ncl-change-meta" });
    const pills = meta.createDiv({ cls: "ncl-pills" });
    this.renderPill(pills, "added", "+", card.stats.added, "新增");
    this.renderPill(pills, "removed", "−", card.stats.removed, "删除");
    this.renderPill(pills, "modified", "~", card.stats.modified, "改写");
    const p = card.percentages;
    const ratioTitle = `改写 ${p.modified.toFixed(1)}% · 新增 ${p.added.toFixed(1)}% · 删除 ${p.removed.toFixed(1)}%`;
    const ratioWrap = meta.createDiv({ cls: "ncl-card-ratio", attr: { title: ratioTitle } });
    // Controlled HTML from renderRatioBar(): only numeric stats and fixed classes.
    ratioWrap.innerHTML = card.ratioBarHtml;
    const bar = ratioWrap.querySelector<HTMLElement>(".ncl-ratio-bar");
    if (bar) bar.setAttribute("title", ratioTitle);
  }

  private renderPill(
    parent: HTMLElement,
    kind: "added" | "removed" | "modified",
    symbol: string,
    value: number,
    label: string
  ): void {
    const pill = parent.createSpan({
      cls: `ncl-stat-pill is-${kind}${value === 0 ? " is-zero" : ""}`,
      attr: { title: `${label} ${value} 字` }
    });
    pill.createSpan({ cls: "ncl-stat-symbol", text: symbol, attr: { "aria-hidden": "true" } });
    pill.createSpan({ cls: "ncl-stat-value", text: String(value) });
    pill.createSpan({ cls: "ncl-stat-label", text: label });
  }

  private toggleExpanded(path: string): void {
    if (this.commitBusy) return;
    if (this.expandedPaths.has(path)) this.expandedPaths.delete(path);
    else this.expandedPaths.add(path);
    this.refresh();
  }

  private renderExpanded(
    expanded: HTMLElement,
    card: RecordPanelCard,
    data: PanelRenderData
  ): void {
    const busy = Boolean(this.commitBusy);
    const sections = expanded.createDiv({ cls: "ncl-diff-sections" });
    for (const segment of card.segments) {
      const section = sections.createDiv({ cls: "ncl-diff-section" });
      if (card.segments.length > 1) {
        const head = section.createDiv({ cls: "ncl-diff-section-head" });
        head.createSpan({ cls: "ncl-diff-section-title", text: `第 ${segment.index} 段` });
        if (segment.sealed) {
          head.createSpan({ cls: "ncl-badge ncl-badge-sealed", text: "同步前快照" });
        }
        head.createSpan({
          cls: "ncl-diff-section-stats",
          text: `+${segment.stats.added} −${segment.stats.removed} ~${segment.stats.modified}`
        });
      }
      const preview = buildDiffPreview(segment.segment.baseText, segment.segment.headText);
      const label =
        card.segments.length > 1 ? `第 ${segment.index} 段行级差异预览` : "行级差异预览";
      if (preview.mode === "none") {
        section.createEl("p", {
          cls: "ncl-diff-empty",
          text: card.deleted
            ? "笔记已删除，没有可预览的正文变化。"
            : preview.notice ?? "没有可预览的行级变化。"
        });
        continue;
      }
      if (preview.lines.length > 0) {
        const code = section.createDiv({
          cls: "ncl-diff-code",
          attr: { role: "group", "aria-label": label }
        });
        for (const line of preview.lines) this.renderDiffLine(code, line);
      }
      if (preview.notice) {
        section.createEl("p", {
          cls: preview.lines.length === 0 ? "ncl-diff-empty" : "ncl-diff-notice",
          text: preview.notice,
          attr: { role: "note" }
        });
      }
    }

    expanded.createEl("p", {
      cls: "ncl-diff-hint",
      text: "预览来自本机待记录快照；记录时以当下的内容为准。"
    });

    const actions = expanded.createDiv({ cls: "ncl-card-actions" });
    makeButton(actions, {
      cls: "ncl-button ncl-button-sm ncl-button-secondary",
      text: "打开笔记",
      title: `打开来源笔记：${card.path}`,
      ariaLabel: `打开笔记「${card.title}」`,
      focusKey: `open-source:${card.path}`,
      disabled: busy,
      onClick: () =>
        void this.runNavigation(
          () => this.host.openSourceNote(card.path),
          `无法打开笔记「${card.title}」`
        )
    });

    const singleBusy =
      this.commitBusy?.kind === "single" && this.commitBusy.path === card.path;
    const conflictActive = Boolean(data.conflict && data.cards.length > 0);
    const singleDisabled = busy || !data.target.ok || conflictActive;
    let singleTitle = "只记录这一篇笔记，其他待记录保持不变";
    if (!data.target.ok) singleTitle = "记录位置无效，请先修正设置";
    else if (conflictActive) singleTitle = "请先处理记录笔记的冲突";
    else if (busy) singleTitle = "正在记录，请稍候…";
    const singleButton = makeButton(actions, {
      cls: "ncl-button ncl-button-sm ncl-button-secondary",
      text: singleBusy ? "正在记录…" : "仅记录此笔记",
      title: singleTitle,
      ariaLabel: singleBusy
        ? `正在记录「${card.title}」`
        : `仅记录「${card.title}」`,
      focusKey: `commit-one:${card.path}`,
      disabled: singleDisabled,
      onClick: singleDisabled
        ? undefined
        : () => void this.recordSingle(card.path, card.title)
    });
    if (singleBusy) {
      singleButton.setAttribute("aria-busy", "true");
      setButtonVisual(singleButton, { text: "正在记录…", spinner: true });
    }

    makeButton(actions, {
      cls: "ncl-button ncl-button-ghost ncl-button-sm ncl-button-danger-text ncl-card-discard",
      text: "丢弃…",
      title: "丢弃此笔记的本地待记录变更（不可恢复）",
      ariaLabel: `丢弃「${card.title}」的待记录变更`,
      focusKey: `discard:${card.path}`,
      disabled: busy,
      onClick: busy ? undefined : () => void this.discardCard(card.path, card.title)
    });
  }

  private renderDiffLine(parent: HTMLElement, line: DiffPreviewLine): void {
    if (line.kind === "hunk") {
      const row = parent.createDiv({ cls: "ncl-diff-line is-hunk" });
      row.createEl("code", { cls: "ncl-diff-text", text: line.text });
      return;
    }
    const kindClass =
      line.kind === "add" ? "is-added" : line.kind === "remove" ? "is-removed" : "is-context";
    const row = parent.createDiv({ cls: `ncl-diff-line ${kindClass}` });
    const sign = line.kind === "add" ? "+" : line.kind === "remove" ? "−" : " ";
    row.createSpan({ cls: "ncl-diff-sign", text: sign });
    row.createEl("code", { cls: "ncl-diff-text", text: line.text });
  }

  private renderResult(
    parent: HTMLElement,
    raw: RecordPanelOperationResult,
    view: RecordPanelResultView
  ): void {
    const busy = Boolean(this.commitBusy);
    const section = parent.createEl("section", {
      cls: `ncl-last-result is-${view.tone}`,
      attr: { "aria-label": view.kicker }
    });
    const head = section.createDiv({ cls: "ncl-result-head" });
    const icon = head.createSpan({ cls: "ncl-result-icon", attr: { "aria-hidden": "true" } });
    setIcon(icon, view.tone === "success" ? "check" : view.tone === "neutral" ? "history" : "alert-triangle");
    head.createSpan({ cls: "ncl-result-kicker", text: view.kicker });
    const timeAttrs: Record<string, string> = { title: formatAbsoluteTime(raw.time) };
    const iso = safeIsoTimestamp(raw.time);
    if (iso) timeAttrs.datetime = iso;
    head.createEl("time", { cls: "ncl-result-time", text: view.timeText, attr: timeAttrs });

    const summary = section.createDiv({ cls: "ncl-result-summary" });
    summary.createSpan({ cls: "ncl-result-heading", text: view.heading });
    if (view.metaText) summary.createSpan({ cls: "ncl-result-meta", text: view.metaText });
    if (view.badges.length > 0) {
      const badges = section.createDiv({ cls: "ncl-result-badges" });
      for (const badge of view.badges) {
        badges.createSpan({ cls: "ncl-badge ncl-result-badge", text: badge });
      }
    }
    if (view.detail) section.createEl("p", { cls: "ncl-result-detail", text: view.detail });
    if (view.writePath && view.writeLabel) {
      const row = section.createDiv({ cls: "ncl-result-path" });
      row.createSpan({ cls: "ncl-result-path-label", text: view.writeLabel });
      row.createEl("code", {
        cls: "ncl-result-path-code",
        text: view.writePath,
        attr: { title: view.writePath }
      });
    }
    if (view.skippedText) {
      section.createEl("p", { cls: "ncl-result-detail is-warning", text: view.skippedText });
    }

    const actions = section.createDiv({ cls: "ncl-result-actions" });
    if (view.open) {
      const openTarget = view.open;
      makeButton(actions, {
        cls: "ncl-button ncl-button-sm ncl-button-secondary",
        text: openTarget.label,
        icon: "file-text",
        title: `打开 ${openTarget.path}`,
        focusKey: "result-open",
        disabled: busy,
        onClick: () =>
          void this.runNavigation(
            () => this.host.openRecordNote(openTarget.path, raw.line),
            "无法打开记录笔记"
          )
      });
    }
    if (view.secondaryOpen) {
      const copyTarget = view.secondaryOpen;
      makeButton(actions, {
        cls: "ncl-button ncl-button-sm ncl-button-secondary",
        text: copyTarget.label,
        icon: "copy",
        title: `打开 ${copyTarget.path}`,
        focusKey: "result-open-copy",
        disabled: busy,
        onClick: () =>
          void this.runNavigation(
            () => this.host.openRecordNote(copyTarget.path),
            "无法打开副本笔记"
          )
      });
    }
    if (view.showConflictAction) {
      makeButton(actions, {
        cls: "ncl-button ncl-button-sm ncl-button-secondary",
        text: "处理冲突",
        icon: "alert-triangle",
        focusKey: "result-conflict",
        disabled: busy,
        onClick: () => void this.openConflict()
      });
    }
    if (actions.childElementCount === 0) actions.remove();
  }

  private renderReadError(parent: HTMLElement, message: string): void {
    const box = parent.createDiv({ cls: "ncl-read-error", attr: { role: "alert" } });
    const icon = box.createSpan({ cls: "ncl-alert-icon", attr: { "aria-hidden": "true" } });
    setIcon(icon, "alert-triangle");
    box.createEl("h3", { cls: "ncl-read-error-title", text: "暂时无法读取待记录状态" });
    const ending = /[。.!！?？]$/.test(message) ? message : `${message}。`;
    box.createEl("p", {
      cls: "ncl-read-error-text",
      text: `${ending}待记录内容不会因此丢失，请稍后重试。`
    });
    makeButton(box, {
      cls: "ncl-button ncl-button-sm ncl-button-secondary",
      text: "重试",
      focusKey: "retry",
      disabled: Boolean(this.commitBusy),
      onClick: () => this.refresh()
    });
  }

  private async runNavigation(
    action: () => void | Promise<void>,
    errorPrefix: string
  ): Promise<void> {
    const hadFeedback = this.actionFeedback !== null;
    this.actionFeedback = null;
    try {
      await action();
      if (hadFeedback) this.refresh();
    } catch (error) {
      this.actionFeedback = { tone: "error", text: `${errorPrefix}：${errorText(error)}` };
      this.refresh();
    }
  }

  private async openConflict(): Promise<void> {
    if (this.commitBusy) return;
    const hadFeedback = this.actionFeedback !== null;
    this.actionFeedback = null;
    try {
      await this.host.openConflictModal();
      if (hadFeedback) this.refresh();
    } catch (error) {
      this.actionFeedback = {
        tone: "error",
        text: `无法打开冲突处理窗口：${errorText(error)}。待记录变更仍已保留。`
      };
      this.refresh();
    }
  }

  private async discardCard(path: string, title: string): Promise<void> {
    if (this.commitBusy) return;
    this.actionFeedback = null;
    try {
      await this.host.requestDiscard([path]);
    } catch (error) {
      this.actionFeedback = {
        tone: "error",
        text: `无法丢弃「${title}」的待记录变更：${errorText(error)}`
      };
    }
    if (this.isOpen) this.refresh();
  }

  private async recordAll(): Promise<void> {
    if (this.commitBusy) return;
    let count = 0;
    try {
      const now = Date.now();
      const cards = buildPanelCards(this.host.getPendingSnapshot(), now);
      if (cards.length === 0) return;
      count = cards.length;
      if (this.host.getConflictInfo()) {
        await this.openConflict();
        return;
      }
      const settings = this.host.getSettings();
      const targetOverride = this.host.getTargetInfo ? this.host.getTargetInfo() : undefined;
      const target = resolvePanelTarget(settings, now, targetOverride);
      if (!target.ok) {
        this.actionFeedback = { tone: "error", text: `记录位置无效：${target.error}` };
        this.refresh();
        return;
      }
    } catch (error) {
      this.actionFeedback = {
        tone: "error",
        text: `暂时无法开始记录：${errorText(error)}。待记录变更仍已保留。`
      };
      this.refresh();
      return;
    }
    await this.runCommit({ kind: "all", text: `正在记录 ${count} 篇变更，请稍候…` });
  }

  private async recordSingle(path: string, title: string): Promise<void> {
    if (this.commitBusy) return;
    try {
      const now = Date.now();
      const cards = buildPanelCards(this.host.getPendingSnapshot(), now);
      if (!cards.some((card) => card.path === path)) {
        this.actionFeedback = { tone: "info", text: `「${title}」已没有待记录变更。` };
        this.refresh();
        return;
      }
      if (this.host.getConflictInfo()) {
        await this.openConflict();
        return;
      }
      const settings = this.host.getSettings();
      const targetOverride = this.host.getTargetInfo ? this.host.getTargetInfo() : undefined;
      const target = resolvePanelTarget(settings, now, targetOverride);
      if (!target.ok) {
        this.actionFeedback = { tone: "error", text: `记录位置无效：${target.error}` };
        this.refresh();
        return;
      }
    } catch (error) {
      this.actionFeedback = {
        tone: "error",
        text: `暂时无法开始记录：${errorText(error)}。待记录变更仍已保留。`
      };
      this.refresh();
      return;
    }
    await this.runCommit({
      kind: "single",
      path,
      text: `正在记录「${title}」的变更，请稍候…`
    });
  }

  private async runCommit(busyState: CommitBusyState): Promise<void> {
    if (this.commitBusy) return;
    const active = document.activeElement;
    const originFocusKey =
      active instanceof HTMLElement && this.rootEl?.contains(active)
        ? this.focusKeyOf(active)
        : null;
    this.pendingFocusKey =
      originFocusKey ??
      (busyState.kind === "single" ? `commit-one:${busyState.path}` : "primary");
    this.actionFeedback = null;
    this.commitBusy = busyState;
    this.refresh();

    try {
      const options: CommitOptions = { trigger: "manual" };
      if (busyState.kind === "single") {
        options.paths = [busyState.path];
        if (this.host.getActiveEditorOverride) {
          let override: { path: string; content: string } | null | undefined;
          try {
            override = this.host.getActiveEditorOverride(busyState.path);
          } catch (error) {
            throw new Error(`无法读取当前编辑器内容：${errorText(error)}`);
          }
          if (override) options.editorOverride = override;
        }
      }

      const result = await this.host.commitAll(options);
      if (result === null) {
        this.actionFeedback = {
          tone: "error",
          text: "记录没有完成：待记录变更仍已保留，请稍后重试。"
        };
        return;
      }

      const mapped = resultFromCommit(result, {
        action: busyState.kind === "single" ? "record-note" : "record-all",
        at: Date.now()
      });
      this.resultFallback = mapped;

      if (result.ok) {
        this.actionFeedback = null;
      } else if (result.reason === "conflict") {
        this.actionFeedback = null;
        try {
          await this.host.openConflictModal();
        } catch (error) {
          this.actionFeedback = {
            tone: "error",
            text: `记录遇到冲突，但无法打开处理窗口：${errorText(error)}。待记录变更仍已保留。`
          };
        }
      } else if (result.reason === "nothing") {
        this.actionFeedback = {
          tone: "info",
          text: result.message?.trim() || "当前没有可记录的内容。"
        };
      } else {
        const detail = result.message?.trim() || "记录未完成，待记录变更仍已保留。";
        this.actionFeedback = {
          tone: "error",
          text: detail.startsWith("没有写入") ? detail : `没有写入：${detail}`
        };
      }
    } catch (error) {
      this.actionFeedback = {
        tone: "error",
        text: `记录没有完成：${errorText(error)}。待记录变更仍已保留，请稍后重试。`
      };
    } finally {
      const focused = document.activeElement;
      const root = this.rootEl;
      const focusElsewhere =
        focused instanceof HTMLElement &&
        focused !== document.body &&
        !(root && root.contains(focused));
      const restoreKey = focusElsewhere ? null : this.pendingFocusKey;
      this.pendingFocusKey = null;
      this.commitBusy = null;
      this.refreshForFocus(restoreKey);
    }
  }
}
