import { Modal, Notice, TFile, normalizePath, setIcon } from "obsidian";
import type { App } from "obsidian";
import type { CommitConflict, CommitResult } from "./core/types";

export interface ConflictModalInfo {
  conflict: CommitConflict;
  pendingCount: number;
  pendingCharacters: number;
  pendingPaths: string[];
}

export interface ConflictModalHost {
  getConflictInfo(): ConflictModalInfo | null;
  resolveConflict(mode: "merge" | "copy"): Promise<CommitResult>;
  /**
   * Optional hook for "打开目标笔记". When omitted, the modal opens the note
   * directly through `app.workspace` (current tab, or a new tab on Ctrl/Cmd).
   */
  openPath?(path: string, newLeaf?: boolean): Promise<void> | void;
}

interface ConflictCopy {
  title: string;
  reason: string;
  /** Original diagnostic message, shown as secondary detail when it adds context. */
  detail: string | null;
}

interface ChoiceCardRefs {
  button: HTMLButtonElement;
  titleEl: HTMLSpanElement;
}

interface ConflictView {
  root: HTMLElement;
  reasonEl: HTMLParagraphElement;
  detailEl: HTMLParagraphElement;
  targetPathEl: HTMLElement;
  targetFlagEl: HTMLElement;
  timeEl: HTMLElement;
  summaryTextEl: HTMLElement;
  pendingSectionEl: HTMLElement;
  pendingCountEl: HTMLElement;
  pendingListEl: HTMLUListElement;
  pendingSignature: string;
  mergeCard: HTMLButtonElement;
  mergeTitleEl: HTMLSpanElement;
  copyCard: HTMLButtonElement;
  copyTitleEl: HTMLSpanElement;
  openTargetBtn: HTMLButtonElement;
  laterBtn: HTMLButtonElement;
  feedbackEl: HTMLElement;
  statusEl: HTMLElement;
}

let domIdSeq = 0;

function nextDomId(prefix: string): string {
  domIdSeq += 1;
  return `${prefix}-${domIdSeq}`;
}

function errorText(error: unknown): string {
  if (error instanceof Error) {
    const message = typeof error.message === "string" ? error.message.trim() : "";
    if (message) return message;
    if (error.name && error.name !== "Error") return error.name;
    return "未知错误（没有提供错误信息）";
  }
  if (typeof error === "string") return error.trim() || "未知错误（没有提供错误信息）";
  if (error === null || error === undefined) return "未知错误（没有提供错误信息）";
  if (typeof error === "object") {
    const maybeMessage = (error as { message?: unknown }).message;
    if (typeof maybeMessage === "string" && maybeMessage.trim()) return maybeMessage.trim();
    try {
      const json = JSON.stringify(error);
      if (json && json !== "{}" && json !== "null") return json;
    } catch {
      // Fall through to String() below.
    }
    return String(error);
  }
  return String(error);
}

function setDecorativeIcon(parent: HTMLElement, iconName: string): void {
  try {
    setIcon(parent, iconName);
  } catch {
    // Icons are decorative; adjacent text always carries the meaning.
  }
}

function wireModalAria(modalEl: HTMLElement, titleEl: HTMLElement, describedById: string | null): void {
  if (!titleEl.id) titleEl.id = nextDomId("ncl-modal-title");
  if (!modalEl.hasAttribute("role")) modalEl.setAttr("role", "dialog");
  if (!modalEl.hasAttribute("aria-modal")) modalEl.setAttr("aria-modal", "true");
  modalEl.setAttr("aria-labelledby", titleEl.id);
  if (describedById) modalEl.setAttr("aria-describedby", describedById);
  else modalEl.removeAttribute("aria-describedby");
}

function pad2(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

function formatLocalTime(at: number): string {
  if (typeof at !== "number" || !Number.isFinite(at)) return "未知时间";
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return "未知时间";
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(
    date.getHours()
  )}:${pad2(date.getMinutes())}`;
}

function formatCount(value: number): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "0";
  try {
    return value.toLocaleString("zh-CN");
  } catch {
    return String(value);
  }
}

function describeConflict(conflict: CommitConflict): ConflictCopy {
  const raw = typeof conflict.message === "string" ? conflict.message.trim() : "";
  switch (conflict.kind) {
    case "target-drift":
      return {
        title: "记录笔记有了新改动",
        reason:
          "周期记录笔记在两次记录之间有了新内容，可能来自其他设备或手动编辑。为避免覆盖它，本次还没有写入。",
        detail: raw || null
      };
    case "target-missing":
      return {
        title: "记录笔记暂时找不到",
        reason:
          "上次记录时的周期记录笔记现在找不到了，可能被移动、重命名或删除。本次还没有写入，本地待记录仍然保留。",
        detail: raw || null
      };
    case "target-unstable":
      return {
        title: "记录笔记暂时无法写入",
        reason: "周期记录笔记在读取后立刻又发生了变化，可能正在同步。稍后重试即可，本次还没有写入。",
        detail: raw || null
      };
    case "verify-failed":
      return {
        title: "记录笔记暂时无法确认写入",
        reason:
          "写入后重新读取时，没有找到本次完整的记录内容，可能被同步覆盖或同时改写。本地待记录仍然保留，可以重试或另存为副本。",
        detail: raw || null
      };
    case "write-failed":
      return {
        title: "记录笔记暂时无法写入",
        reason:
          "写入周期记录笔记时出错了，本次还没有写入。本地待记录仍然保留，可以重试或另存为副本。",
        detail: raw || null
      };
    default:
      return {
        title: "记录笔记暂时无法写入",
        reason: raw || "记录笔记在处理时发生了变化，本次还没有写入。本地待记录仍然保留。",
        detail: null
      };
  }
}

function failureMessage(result: Extract<CommitResult, { ok: false }>): string {
  const raw = typeof result.message === "string" ? result.message.trim() : "";
  if (raw) return raw;
  switch (result.reason) {
    case "conflict":
      return "周期记录笔记又有新变化，本次还没有写入，本地待记录仍然保留。";
    case "nothing":
      return "没有可写入的待记录内容。";
    case "busy":
      return "上一项记录还在进行中，请稍后再试；本地待记录仍然保留。";
    case "invalid-config":
      return "记录位置配置无效，本次没有写入。请检查设置后重试。";
    default:
      return "处理冲突失败，本地待记录仍然保留，请稍后重试。";
  }
}

function visiblePendingPaths(info: ConflictModalInfo): string[] {
  const paths = Array.isArray(info.pendingPaths) ? info.pendingPaths : [];
  return paths.filter((path) => typeof path === "string" && path.trim().length > 0);
}

function fillPendingList(listEl: HTMLUListElement, paths: readonly string[]): void {
  listEl.empty();
  for (const path of paths) {
    listEl.createEl("li", { cls: "ncl-conflict-pending-item", text: path });
  }
  listEl.tabIndex = paths.length > 0 ? 0 : -1;
}

export class ConflictModal extends Modal {
  private readonly host: ConflictModalHost;
  private busy = false;
  private closed = false;
  private activeMode: "merge" | "copy" | null = null;
  private view: ConflictView | null = null;
  private emptyFeedbackEl: HTMLElement | null = null;
  private targetPath: string | null = null;

  constructor(app: App, host: ConflictModalHost) {
    super(app);
    this.host = host;
  }

  onOpen(): void {
    this.closed = false;
    this.modalEl.addClass("ncl-conflict-modal");
    this.render();
  }

  onClose(): void {
    this.closed = true;
    this.modalEl.removeAttribute("aria-busy");
    this.view = null;
    this.emptyFeedbackEl = null;
    this.targetPath = null;
    this.contentEl.empty();
  }

  private render(): void {
    this.view = null;
    this.emptyFeedbackEl = null;
    const info = this.host.getConflictInfo();
    if (!info) {
      this.renderEmpty();
      return;
    }
    this.renderConflict(info);
  }

  private renderConflict(info: ConflictModalInfo, feedback?: string): void {
    this.contentEl.empty();
    this.view = null;
    this.emptyFeedbackEl = null;
    this.view = this.buildConflictView(info);
    this.applyBusyState();
    if (feedback) this.showFeedback(feedback);
  }

  private buildConflictView(info: ConflictModalInfo): ConflictView {
    const root = this.contentEl.createDiv({ cls: "ncl-conflict-body" });
    const copy = describeConflict(info.conflict);
    this.titleEl.setText(copy.title);

    const heading = root.createDiv({ cls: "ncl-conflict-heading" });
    const describedById = nextDomId("ncl-conflict-reason");
    const reasonEl = heading.createEl("p", { cls: "ncl-conflict-reason", text: copy.reason });
    reasonEl.id = describedById;
    const detailEl = heading.createEl("p", { cls: "ncl-conflict-detail" });
    wireModalAria(this.modalEl, this.titleEl, describedById);

    const statusSection = root.createEl("section", { cls: "ncl-conflict-status" });
    statusSection.setAttr("aria-label", "当前状态");
    const facts = statusSection.createEl("dl", { cls: "ncl-conflict-facts" });

    const targetFact = facts.createDiv({ cls: "ncl-conflict-fact ncl-conflict-fact--target" });
    const targetHead = targetFact.createDiv({ cls: "ncl-conflict-fact-head" });
    targetHead.createEl("dt", { cls: "ncl-conflict-label", text: "目标笔记" });
    const targetFlagEl = targetHead.createSpan({
      cls: "ncl-conflict-target-flag",
      text: "当前不存在"
    });
    const targetPathEl = targetFact.createEl("dd", { cls: "ncl-conflict-target" });

    const meta = facts.createDiv({ cls: "ncl-conflict-meta" });
    const timeFact = meta.createDiv({ cls: "ncl-conflict-fact ncl-conflict-fact--time" });
    timeFact.createEl("dt", { cls: "ncl-conflict-label", text: "发生时间" });
    const timeEl = timeFact.createEl("dd", { cls: "ncl-conflict-time" });

    const savedFact = meta.createDiv({ cls: "ncl-conflict-fact ncl-conflict-fact--saved" });
    savedFact.createEl("dt", { cls: "ncl-conflict-label", text: "本地待记录" });
    const summaryEl = savedFact.createEl("dd", { cls: "ncl-conflict-summary" });
    const badge = summaryEl.createSpan({ cls: "ncl-conflict-badge" });
    const badgeMark = badge.createSpan({ cls: "ncl-conflict-badge-mark", text: "✓" });
    badgeMark.setAttr("aria-hidden", "true");
    badge.createSpan({ cls: "ncl-conflict-badge-text", text: "已保留" });
    const summaryTextEl = summaryEl.createSpan({ cls: "ncl-conflict-summary-text" });

    const pendingSectionEl = statusSection.createDiv({ cls: "ncl-conflict-pending" });
    const pendingHead = pendingSectionEl.createDiv({ cls: "ncl-conflict-pending-head" });
    pendingHead.createSpan({ cls: "ncl-conflict-label", text: "待记录笔记路径" });
    const pendingCountEl = pendingHead.createSpan({ cls: "ncl-conflict-pending-count" });
    const pendingListEl = pendingSectionEl.createEl("ul", {
      cls: "ncl-conflict-pending-list"
    });
    pendingListEl.tabIndex = 0;
    pendingListEl.setAttr("aria-label", "仍被保留的待记录笔记路径");

    const choices = root.createDiv({ cls: "ncl-conflict-choices" });
    choices.setAttr("role", "group");
    choices.setAttr("aria-label", "选择处理方式");
    const merge = this.createChoiceCard(choices, {
      variant: "primary",
      iconName: "file-plus",
      title: "追加到最新笔记",
      badge: "推荐",
      description:
        "重新读取目标的最新内容，在末尾追加本次记录；保留双方内容，不覆盖旧内容。",
      onClick: () => {
        void this.resolve("merge");
      }
    });
    const copyCard = this.createChoiceCard(choices, {
      variant: "secondary",
      iconName: "copy",
      title: "另存为副本",
      description:
        "不改动原目标，把本次记录写到同目录的冲突副本笔记中；本地待记录会被保留到副本里。",
      onClick: () => {
        void this.resolve("copy");
      }
    });

    const feedbackEl = root.createDiv({ cls: "ncl-modal-message ncl-conflict-feedback" });
    feedbackEl.setAttr("role", "alert");
    feedbackEl.setAttr("aria-live", "assertive");
    feedbackEl.setAttr("aria-atomic", "true");
    feedbackEl.tabIndex = -1;

    const statusEl = root.createDiv({ cls: "ncl-modal-status ncl-conflict-status-line" });
    statusEl.setAttr("role", "status");
    statusEl.setAttr("aria-live", "polite");
    statusEl.setAttr("aria-atomic", "true");
    statusEl.tabIndex = -1;

    const footer = root.createDiv({ cls: "ncl-conflict-footer" });
    footer.createSpan({
      cls: "ncl-conflict-footer-hint",
      text: "稍后处理只会关闭窗口，待记录仍会保留。"
    });
    const footerActions = footer.createDiv({ cls: "ncl-conflict-footer-actions" });
    const openTargetBtn = this.makeButton(
      footerActions,
      "打开目标笔记",
      "ncl-modal-button ncl-modal-button--ghost ncl-conflict-open",
      (event) => {
        const targetPath = this.targetPath;
        if (!targetPath) return;
        const newLeaf = Boolean(event && (event.ctrlKey || event.metaKey));
        void this.openTargetNote(targetPath, newLeaf);
      },
      "external-link"
    );
    const laterBtn = this.makeButton(
      footerActions,
      "稍后处理",
      "ncl-modal-button ncl-modal-button--ghost ncl-conflict-later",
      () => {
        if (!this.busy) this.close();
      }
    );

    const view: ConflictView = {
      root,
      reasonEl,
      detailEl,
      targetPathEl,
      targetFlagEl,
      timeEl,
      summaryTextEl,
      pendingSectionEl,
      pendingCountEl,
      pendingListEl,
      pendingSignature: "",
      mergeCard: merge.button,
      mergeTitleEl: merge.titleEl,
      copyCard: copyCard.button,
      copyTitleEl: copyCard.titleEl,
      openTargetBtn,
      laterBtn,
      feedbackEl,
      statusEl
    };
    this.view = view;
    this.applyInfoToView(view, info);
    return view;
  }

  private createChoiceCard(
    parent: HTMLElement,
    options: {
      variant: "primary" | "secondary";
      iconName: string;
      title: string;
      badge?: string;
      description: string;
      onClick: () => void;
    }
  ): ChoiceCardRefs {
    const button = parent.createEl("button", {
      cls: `ncl-conflict-choice ncl-conflict-choice--${options.variant}`
    });
    button.type = "button";
    const iconBox = button.createSpan({ cls: "ncl-conflict-choice-icon" });
    iconBox.setAttr("aria-hidden", "true");
    const glyph = iconBox.createSpan({ cls: "ncl-conflict-choice-glyph" });
    setDecorativeIcon(glyph, options.iconName);
    iconBox.createSpan({ cls: "ncl-conflict-spinner" });
    const body = button.createSpan({ cls: "ncl-conflict-choice-body" });
    const head = body.createSpan({ cls: "ncl-conflict-choice-head" });
    const titleEl = head.createSpan({ cls: "ncl-conflict-choice-title", text: options.title });
    if (options.badge) {
      head.createSpan({ cls: "ncl-conflict-choice-badge", text: options.badge });
    }
    body.createSpan({ cls: "ncl-conflict-choice-desc", text: options.description });
    button.addEventListener("click", options.onClick);
    return { button, titleEl };
  }

  private makeButton(
    parent: HTMLElement,
    label: string,
    cls: string,
    handler: (event: MouseEvent) => void,
    iconName?: string
  ): HTMLButtonElement {
    const button = parent.createEl("button", { cls });
    button.type = "button";
    if (iconName) {
      const iconEl = button.createSpan({ cls: "ncl-btn-icon" });
      iconEl.setAttr("aria-hidden", "true");
      setDecorativeIcon(iconEl, iconName);
    }
    button.createSpan({ cls: "ncl-btn-label", text: label });
    button.addEventListener("click", handler);
    return button;
  }

  private applyInfoToView(view: ConflictView, info: ConflictModalInfo): void {
    this.targetPath = info.conflict.targetPath;
    const copy = describeConflict(info.conflict);
    this.titleEl.setText(copy.title);
    view.reasonEl.setText(copy.reason);
    if (copy.detail) {
      view.detailEl.setText(copy.detail);
      view.detailEl.hidden = false;
    } else {
      view.detailEl.setText("");
      view.detailEl.hidden = true;
    }
    view.targetPathEl.setText(info.conflict.targetPath || "（未提供目标路径）");
    view.timeEl.setText(formatLocalTime(info.conflict.at));
    view.summaryTextEl.setText(
      `${formatCount(info.pendingCount)} 篇笔记，净变化 ${formatCount(info.pendingCharacters)} 字`
    );
    const paths = visiblePendingPaths(info);
    const signature = paths.join("\u0000");
    if (signature !== view.pendingSignature) {
      fillPendingList(view.pendingListEl, paths);
      view.pendingSignature = signature;
    }
    view.pendingCountEl.setText(`共 ${formatCount(paths.length)} 篇`);
    view.pendingSectionEl.hidden = paths.length === 0;
    this.updateTargetAvailability(view);
  }

  private findNoteFile(path: string): TFile | null {
    const raw = typeof path === "string" ? path : "";
    if (!raw.trim()) return null;
    let normalized: string;
    try {
      normalized = normalizePath(raw);
    } catch {
      return null;
    }
    if (!normalized) return null;
    const file = this.app.vault.getAbstractFileByPath(normalized);
    return file instanceof TFile ? file : null;
  }

  private updateTargetAvailability(view: ConflictView): void {
    const path = this.targetPath;
    let exists = false;
    if (path) {
      try {
        exists = this.findNoteFile(path) !== null;
      } catch {
        exists = false;
      }
    }
    view.targetFlagEl.hidden = exists;
    view.targetFlagEl.setText(exists ? "" : "当前不存在");
    view.openTargetBtn.disabled = this.busy || !exists;
    view.openTargetBtn.setAttr(
      "title",
      exists
        ? "打开目标笔记（按住 Ctrl/Cmd 在新标签页打开）"
        : "目标笔记目前不存在，可能已被移动或删除"
    );
  }

  private applyBusyState(): void {
    const view = this.view;
    if (!view) return;
    const mode = this.busy ? this.activeMode : null;
    view.mergeCard.disabled = this.busy;
    view.copyCard.disabled = this.busy;
    view.laterBtn.disabled = this.busy;
    view.mergeCard.classList.toggle("is-busy", mode === "merge");
    view.copyCard.classList.toggle("is-busy", mode === "copy");
    if (mode === "merge") view.mergeCard.setAttr("aria-busy", "true");
    else view.mergeCard.removeAttribute("aria-busy");
    if (mode === "copy") view.copyCard.setAttr("aria-busy", "true");
    else view.copyCard.removeAttribute("aria-busy");
    view.mergeTitleEl.setText(mode === "merge" ? "正在写入…" : "追加到最新笔记");
    view.copyTitleEl.setText(mode === "copy" ? "正在另存…" : "另存为副本");
    view.statusEl.setText(
      mode === "merge"
        ? "正在重新读取最新内容并追加本次记录，请稍候…"
        : mode === "copy"
          ? "正在另存为副本，请稍候…"
          : ""
    );
    if (this.busy) this.modalEl.setAttr("aria-busy", "true");
    else this.modalEl.removeAttribute("aria-busy");
    this.updateTargetAvailability(view);
  }

  private renderEmpty(feedback?: string): void {
    this.contentEl.empty();
    this.view = null;
    this.emptyFeedbackEl = null;
    this.targetPath = null;
    this.modalEl.removeAttribute("aria-busy");
    this.titleEl.setText("冲突已经处理");

    const describedById = nextDomId("ncl-conflict-empty");
    const root = this.contentEl.createDiv({ cls: "ncl-conflict-body ncl-conflict-empty" });
    const lead = root.createEl("p", {
      cls: "ncl-modal-lead ncl-conflict-empty-lead",
      text: "冲突已经处理，或本地待记录内容已清空。"
    });
    lead.id = describedById;
    wireModalAria(this.modalEl, this.titleEl, describedById);

    const feedbackEl = root.createDiv({ cls: "ncl-modal-message ncl-conflict-feedback" });
    feedbackEl.setAttr("role", "alert");
    feedbackEl.setAttr("aria-live", "assertive");
    feedbackEl.setAttr("aria-atomic", "true");
    feedbackEl.tabIndex = -1;
    this.emptyFeedbackEl = feedbackEl;

    const actions = root.createDiv({ cls: "ncl-modal-actions" });
    const closeBtn = actions.createEl("button", {
      text: "关闭",
      cls: "ncl-modal-button mod-cta ncl-conflict-empty-close"
    });
    closeBtn.type = "button";
    closeBtn.disabled = this.busy;
    closeBtn.addEventListener("click", () => {
      if (!this.busy) this.close();
    });
    if (feedback) this.showFeedback(feedback);
  }

  private feedbackElement(): HTMLElement | null {
    return this.view ? this.view.feedbackEl : this.emptyFeedbackEl;
  }

  private clearFeedback(): void {
    const el = this.feedbackElement();
    if (!el) return;
    el.setText("");
    el.classList.remove("is-error");
  }

  private showFeedback(text: string): void {
    if (this.closed) return;
    const el = this.feedbackElement();
    if (!el) return;
    el.classList.add("is-error");
    el.setText(text);
    if (el.isConnected) el.focus({ preventScroll: true });
  }

  private async resolve(mode: "merge" | "copy"): Promise<void> {
    if (this.busy || this.closed) return;
    const view = this.view;
    if (!view) return;
    this.busy = true;
    this.activeMode = mode;
    this.clearFeedback();
    this.applyBusyState();
    if (view.statusEl.isConnected) view.statusEl.focus({ preventScroll: true });

    let result: CommitResult;
    try {
      result = await this.host.resolveConflict(mode);
    } catch (error) {
      this.busy = false;
      this.activeMode = null;
      const message = `处理冲突时出错：${errorText(error)}`;
      if (this.closed) {
        new Notice(message, 7000);
        return;
      }
      this.showFailure(message);
      return;
    }

    this.busy = false;
    this.activeMode = null;
    if (!result || typeof result !== "object") {
      const message = "处理冲突时没有收到有效结果，本地待记录仍然保留，请稍后重试。";
      if (this.closed) {
        new Notice(message, 7000);
        return;
      }
      this.showFailure(message);
      return;
    }
    if (result.ok) {
      const count = Array.isArray(result.notesCommitted) ? result.notesCommitted.length : 0;
      if (mode === "copy") {
        new Notice(
          `已保留本地待记录内容并另存为冲突副本：${result.writePath}（${count} 篇笔记）。`,
          8000
        );
      } else {
        new Notice(
          `已合并写入最新目标：${result.targetPath}，保留双方内容（${count} 篇笔记）。`,
          7000
        );
      }
      if (!this.closed) this.close();
      return;
    }

    const message = failureMessage(result);
    if (this.closed) {
      new Notice(message, 7000);
      return;
    }
    this.showFailure(message);
  }

  private showFailure(message: string): void {
    if (this.closed) {
      new Notice(message, 7000);
      return;
    }
    const info = this.host.getConflictInfo();
    if (!info) {
      this.renderEmpty(message);
      return;
    }
    const view = this.view;
    if (!view) {
      this.renderConflict(info, message);
      return;
    }
    this.applyInfoToView(view, info);
    this.applyBusyState();
    this.showFeedback(message);
  }

  private async openTargetNote(path: string, newLeaf: boolean): Promise<void> {
    if (this.busy || this.closed) return;
    const view = this.view;
    if (!view) return;
    this.clearFeedback();
    let file: TFile | null = null;
    try {
      file = this.findNoteFile(path);
    } catch {
      file = null;
    }
    if (!file) {
      this.updateTargetAvailability(view);
      this.showFeedback("目标笔记目前不存在，可能已被移动、删除或重命名。");
      return;
    }
    try {
      if (typeof this.host.openPath === "function") {
        await this.host.openPath(file.path, newLeaf);
      } else {
        const leaf = newLeaf ? this.app.workspace.getLeaf("tab") : this.app.workspace.getLeaf(false);
        await leaf.openFile(file);
      }
    } catch (error) {
      if (!this.closed && this.view === view) {
        this.showFeedback(`无法打开目标笔记：${errorText(error)}`);
      }
    }
  }
}

export interface ConfirmModalOptions {
  title: string;
  body: string;
  confirmText: string;
  cancelText?: string;
  warning?: boolean;
  onConfirm: () => Promise<void> | void;
}

export class ConfirmModal extends Modal {
  private readonly options: ConfirmModalOptions;
  private busy = false;
  private closed = false;
  private confirmButton: HTMLButtonElement | null = null;
  private cancelButton: HTMLButtonElement | null = null;
  private statusEl: HTMLElement | null = null;

  constructor(app: App, options: ConfirmModalOptions) {
    super(app);
    this.options = options;
  }

  onOpen(): void {
    this.closed = false;
    this.modalEl.addClass("ncl-confirm-modal");
    this.render();
  }

  onClose(): void {
    this.closed = true;
    this.confirmButton = null;
    this.cancelButton = null;
    this.statusEl = null;
    this.modalEl.removeAttribute("aria-busy");
    this.contentEl.empty();
  }

  private render(errorMessage?: string): void {
    const { contentEl, titleEl } = this;
    contentEl.empty();
    this.modalEl.removeAttribute("aria-busy");
    titleEl.setText(this.options.title);
    const bodyId = nextDomId("ncl-confirm-body");

    if (this.options.warning) {
      const warningEl = contentEl.createDiv({ cls: "ncl-confirm-warning" });
      warningEl.setAttr("role", "note");
      const mark = warningEl.createSpan({ cls: "ncl-confirm-warning-mark", text: "!" });
      mark.setAttr("aria-hidden", "true");
      warningEl.createSpan({
        cls: "ncl-confirm-warning-text",
        text: "此操作不可撤销，请确认后继续。"
      });
    }

    const bodyEl = contentEl.createEl("p", {
      cls: "ncl-modal-lead ncl-confirm-body",
      text: this.options.body
    });
    bodyEl.id = bodyId;
    wireModalAria(this.modalEl, titleEl, bodyId);

    let errorEl: HTMLDivElement | null = null;
    if (errorMessage !== undefined) {
      errorEl = contentEl.createDiv({ cls: "ncl-modal-message is-error ncl-confirm-error" });
      errorEl.setAttr("role", "alert");
      errorEl.setAttr("aria-live", "assertive");
      errorEl.setAttr("aria-atomic", "true");
      errorEl.tabIndex = -1;
      const text = errorMessage.trim();
      errorEl.setText(text || "操作失败，请稍后重试。");
    }

    const statusEl = contentEl.createDiv({ cls: "ncl-modal-status ncl-confirm-status" });
    statusEl.setAttr("role", "status");
    statusEl.setAttr("aria-live", "polite");
    statusEl.setAttr("aria-atomic", "true");
    statusEl.tabIndex = -1;
    this.statusEl = statusEl;

    const actions = contentEl.createDiv({ cls: "ncl-modal-actions ncl-confirm-actions" });
    const cancel = actions.createEl("button", {
      text: this.options.cancelText ?? "取消",
      cls: "ncl-modal-button ncl-modal-button--secondary ncl-confirm-cancel"
    });
    cancel.type = "button";
    cancel.disabled = this.busy;
    cancel.addEventListener("click", () => {
      if (!this.busy) this.close();
    });
    this.cancelButton = cancel;

    const confirm = actions.createEl("button", {
      text: this.busy ? "正在处理…" : this.options.confirmText,
      cls: this.options.warning
        ? "ncl-modal-button mod-warning ncl-confirm-button--danger ncl-confirm-confirm"
        : "ncl-modal-button mod-cta ncl-confirm-button--primary ncl-confirm-confirm"
    });
    confirm.type = "button";
    confirm.disabled = this.busy;
    confirm.addEventListener("click", () => {
      void this.handleConfirm();
    });
    this.confirmButton = confirm;

    if (errorEl) {
      errorEl.focus({ preventScroll: true });
    } else if (this.options.warning) {
      setTimeout(() => {
        if (cancel.isConnected && !this.busy && !cancel.disabled) {
          cancel.focus({ preventScroll: true });
        }
      }, 0);
    }
  }

  private async handleConfirm(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    const confirm = this.confirmButton;
    const cancel = this.cancelButton;
    if (confirm) {
      confirm.disabled = true;
      confirm.setText("正在处理…");
      confirm.classList.add("is-busy");
      confirm.setAttr("aria-busy", "true");
    }
    if (cancel) cancel.disabled = true;
    this.modalEl.setAttr("aria-busy", "true");
    if (this.statusEl) {
      this.statusEl.setText("正在处理，请稍候…");
      if (this.statusEl.isConnected) this.statusEl.focus({ preventScroll: true });
    }

    try {
      await this.options.onConfirm();
    } catch (error) {
      this.busy = false;
      const detail = `操作失败：${errorText(error)}`;
      if (this.closed) {
        new Notice(detail, 7000);
        return;
      }
      this.render(detail);
      return;
    }
    this.busy = false;
    if (!this.closed) this.close();
  }
}
