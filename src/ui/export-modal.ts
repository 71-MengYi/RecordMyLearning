import { Modal, Notice, type App } from "obsidian";

export type ExportScope = "current-month" | "all";

export interface ExportRecordsRequest {
  scope: ExportScope;
  directory: string;
  overwrite: boolean;
}

export interface ExportRecordsResult {
  ok: boolean;
  message: string;
  files?: string[];
}

export interface ExportModalHost {
  getDefaultExportDirectory(): string;
  currentMonthKey(): string;
  exportRecords(request: ExportRecordsRequest): Promise<ExportRecordsResult>;
}

/**
 * Collects the export range and a desktop folder outside the vault. Writing
 * Markdown inside the vault would make Obsidian index the exported wikilinks
 * again, so the host rejects vault-internal destinations.
 */
export class ExportRecordsModal extends Modal {
  private readonly host: ExportModalHost;
  private exportScope: ExportScope;
  private directory: string;
  private overwrite = false;
  private busy = false;
  private errorEl: HTMLElement | null = null;
  private submitButton: HTMLButtonElement | null = null;

  constructor(app: App, host: ExportModalHost, initialScope: ExportScope) {
    super(app);
    this.host = host;
    this.exportScope = initialScope;
    this.directory = host.getDefaultExportDirectory();
  }

  onOpen(): void {
    try {
    this.modalEl.addClass("ncl-export-modal");
    this.titleEl.setText("导出记录为 Markdown");
    this.contentEl.empty();

    const body = this.contentEl.createDiv({ cls: "ncl-export-body" });
    body.createEl("p", {
      cls: "ncl-export-lead",
      text: "按现行记录格式导出为按月 Markdown 文件（## YYYY-MM-DD 标题与单行记录）。导出目录必须在当前 Obsidian 仓库之外，避免导出的 [[链接]] 再次被 Obsidian 索引。"
    });

    const scopeSection = body.createDiv({ cls: "ncl-export-section" });
    scopeSection.createDiv({ cls: "ncl-export-label", text: "导出范围" });
    const scopeGroup = scopeSection.createDiv({
      cls: "ncl-export-scopes",
      attr: { role: "radiogroup", "aria-label": "导出范围" }
    });
    const currentMonth = this.host.currentMonthKey();
    const options: Array<{ value: ExportScope; text: string }> = [
      { value: "current-month", text: `仅本月（${currentMonth}）` },
      { value: "all", text: "全部记录" }
    ];
    for (const option of options) {
      const label = scopeGroup.createEl("label", { cls: "ncl-export-radio" });
      const input = label.createEl("input");
      input.type = "radio";
      input.name = "ncl-export-scope";
      input.value = option.value;
      input.checked = this.exportScope === option.value;
      input.addEventListener("change", () => {
        if (input.checked) this.exportScope = option.value;
      });
      label.createSpan({ text: option.text });
    }

    const directorySection = body.createDiv({ cls: "ncl-export-section" });
    const directoryLabel = directorySection.createEl("label", {
      cls: "ncl-export-label",
      text: "导出目录（仓库外）"
    });
    const directoryInput = directorySection.createEl("input", {
      cls: "ncl-export-path",
      type: "text",
      value: this.directory
    });
    directoryInput.id = `ncl-export-directory-${Date.now().toString(36)}`;
    directoryLabel.htmlFor = directoryInput.id;
    directoryInput.addEventListener("input", () => {
      this.directory = directoryInput.value;
    });
    directorySection.createDiv({
      cls: "ncl-export-hint",
      text: "默认导出到仓库旁的 Record My Learning Export 文件夹；可填写任意仓库外的绝对目录。"
    });

    const overwriteLabel = body.createEl("label", { cls: "ncl-export-overwrite" });
    const overwriteInput = overwriteLabel.createEl("input");
    overwriteInput.type = "checkbox";
    overwriteInput.checked = this.overwrite;
    overwriteInput.addEventListener("change", () => {
      this.overwrite = overwriteInput.checked;
    });
    overwriteLabel.createSpan({ text: "覆盖目标目录中已有的同名 Markdown 文件" });

    const errorEl = body.createDiv({
      cls: "ncl-export-error ncl-modal-message",
      attr: { role: "alert" }
    });
    this.errorEl = errorEl;

    const actions = body.createDiv({ cls: "ncl-export-actions" });
    const cancel = actions.createEl("button", {
      cls: "ncl-modal-button",
      text: "取消",
      type: "button"
    });
    cancel.addEventListener("click", () => this.close());
    const submit = actions.createEl("button", {
      cls: "ncl-modal-button mod-cta",
      text: "导出",
      type: "button"
    });
    submit.addEventListener("click", () => void this.submit());
    this.submitButton = submit;
    this.errorEl.hidden = true;
    directoryInput.focus();
    directoryInput.select();
    } catch (error) {
      console.error("[record-my-learning] 导出窗口渲染失败", error);
      throw error;
    }
  }

  onClose(): void {
    this.contentEl.empty();
    this.errorEl = null;
    this.submitButton = null;
  }

  private showError(message: string): void {
    if (!this.errorEl) return;
    this.errorEl.setText(message);
    this.errorEl.hidden = !message;
  }

  private async submit(): Promise<void> {
    if (this.busy) return;
    const directory = this.directory.trim();
    if (!directory) {
      this.showError("请填写导出目录。");
      return;
    }
    this.busy = true;
    if (this.submitButton) this.submitButton.disabled = true;
    this.showError("");
    try {
      const result = await this.host.exportRecords({
        scope: this.exportScope,
        directory,
        overwrite: this.overwrite
      });
      if (!result.ok) {
        this.showError(result.message);
        return;
      }
      new Notice(result.message, 6500);
      this.close();
    } catch (error) {
      this.showError(error instanceof Error ? error.message : String(error));
    } finally {
      this.busy = false;
      if (this.submitButton) this.submitButton.disabled = false;
    }
  }
}
