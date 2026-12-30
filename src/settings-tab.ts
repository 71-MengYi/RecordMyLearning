import {
  Notice,
  PluginSettingTab,
  Setting,
  setIcon,
  type App,
  type ButtonComponent,
  type TextComponent
} from "obsidian";
import { buildChatCompletionsUrl, isLoopbackEndpoint } from "./core/ai";
import { formatDayKey } from "./core/monthly-note";
import {
  buildExtensionScopeEntries,
  summarizeExcludedFolders,
  type ExcludedFolderSummary,
  type ExtensionScopeEntry,
  type ScopeVaultSnapshot
} from "./core/scope";
import {
  formatAutoSchedule,
  resolvePeriodicPath,
  validateDestinationRoot
} from "./core/paths";
import { computePercentages } from "./core/render";
import { formatTime } from "./core/time";
import type { StatusSnapshot } from "./core/ledger";
import type NoteChangeLedgerPlugin from "./main";
import {
  MAX_AI_TIMEOUT_SEC,
  MIN_AI_TIMEOUT_SEC,
  parseAutoCommitHours
} from "./settings-model";
import { cloneSettings } from "./settings-merge";
import { collectScopeVaultSnapshot } from "./scope-vault";
import { renderRatioBarElement } from "./ui/ratio-bar";
import { RecordScopeModal, type ScopeTab } from "./ui/scope-modal";

const AI_PRESETS: Array<{ label: string; baseUrl: string; model: string }> = [
  { label: "OpenAI", baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini" },
  { label: "DeepSeek", baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat" },
  { label: "Ollama（本机）", baseUrl: "http://localhost:11434/v1", model: "qwen2.5:7b" }
];

type AutoPresetKey = "off" | "30m" | "1h" | "2h" | "custom";

const AUTO_PRESETS: ReadonlyArray<{
  key: AutoPresetKey;
  label: string;
  hours: number | null;
}> = [
  { key: "off", label: "关闭", hours: null },
  { key: "30m", label: "每 30 分钟", hours: 0.5 },
  { key: "1h", label: "每 1 小时", hours: 1 },
  { key: "2h", label: "每 2 小时", hours: 2 }
];

const DEMO_STATS = { added: 20, removed: 8, modified: 7, total: 35 };
const DEMO_AI_SUMMARY = "补充了新的说明段落。";
const DEMO_FALLBACK_SUMMARY = "净变化 35 字（新增 20、删除 8、改写 7）。";

type BadgeTone = "neutral" | "info" | "success" | "warning" | "danger";

type AiTestState =
  | { kind: "testing"; message: string }
  | { kind: "ok"; message: string }
  | { kind: "error"; message: string };

type AiBaseState =
  | { kind: "off" }
  | { kind: "checking-key" }
  | {
      kind: "unconfigured";
      reason: "missing-fields" | "missing-key" | "invalid-url";
      detail: string;
    }
  | { kind: "ready" };

interface AiStatusView {
  kind: "off" | "unconfigured" | "checking-key" | "ready" | "testing" | "ok" | "error";
  label: string;
  tone: BadgeTone;
  detail: string;
}

interface ActionButtonOptions {
  variant?: "primary" | "secondary" | "warning" | "ghost";
  disabled?: boolean;
  icon?: string;
  title?: string;
  className?: string;
}

type PluginActionName = "openRecordPanel" | "openReviewView" | "openExportDialog";

type KeyStatus = "loading" | "idle" | "saving" | "saved" | "error";

export class NoteChangeLedgerSettingTab extends PluginSettingTab {
  private readonly plugin: NoteChangeLedgerPlugin;
  private saveTimer: number | null = null;
  private secretTimer: number | null = null;
  private autoTimer: number | null = null;
  private pendingApiKey = "";
  private apiEdited = false;
  private apiKeyLoaded = false;
  private keyStatus: KeyStatus = "loading";
  private keyError = "";
  private testState: AiTestState | null = null;
  private aiTestToken = 0;
  private applyAutoInput: (() => Promise<void>) | null = null;
  private displayGeneration = 0;
  private renderFailures: string[] = [];

  private overviewHost: HTMLElement | null = null;
  private onboardingHost: HTMLElement | null = null;
  private scopeHost: HTMLElement | null = null;
  private onboardingDismissing = false;
  private onboardingError = "";
  private dataStatusHost: HTMLElement | null = null;
  private clearButton: HTMLButtonElement | null = null;
  private autoErrorEl: HTMLElement | null = null;
  private autoInfoEl: HTMLElement | null = null;
  private autoInputEl: HTMLInputElement | null = null;
  private autoPresetButtons: Array<{ key: AutoPresetKey; el: HTMLButtonElement }> = [];
  private stylePreviewEl: HTMLElement | null = null;
  private aiStatusHost: HTMLElement | null = null;
  private testStatusEl: HTMLElement | null = null;
  private testButton: ButtonComponent | null = null;
  private apiInputEl: HTMLInputElement | null = null;
  private keyStatusEl: HTMLElement | null = null;

  constructor(app: App, plugin: NoteChangeLedgerPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    if (this.saveTimer !== null || this.secretTimer !== null || this.autoTimer !== null) {
      void this.flushPending();
    }
    this.displayGeneration += 1;
    this.renderFailures = [];
    const { containerEl } = this;
    containerEl.empty();
    containerEl.addClass("ncl-settings");
    this.resetDomRefs();
    this.onboardingDismissing = false;
    this.onboardingError = "";

    this.safeRender("设置页标题", () => this.renderHeader(containerEl));

    this.onboardingHost = containerEl.createDiv({ cls: "ncl-settings-onboarding-host" });
    this.safeRender("首次引导", () => this.renderOnboarding());

    this.overviewHost = containerEl.createDiv({ cls: "ncl-settings-overview-host" });
    this.safeRender("当前状态", () => this.renderOverview());

    // Keep each major section isolated: a failure in one optional preview or
    // status widget must never hide the remaining configuration controls.
    this.safeRender("记录位置与周期笔记", () => this.renderLocationSection(containerEl));
    this.scopeHost = containerEl.createDiv({ cls: "ncl-settings-scope-host" });
    this.safeRender("记录范围", () => this.renderScopeSection());
    this.safeRender("什么时候记录", () => this.renderAutoSection(containerEl));
    this.safeRender("记录成什么样", () => this.renderStyleSection(containerEl));
    this.safeRender("AI 总结", () => this.renderAiSection(containerEl));
    this.safeRender("数据与多端同步", () => this.renderDataSection(containerEl));
    this.safeRender("页脚", () => this.renderFooter(containerEl));
    this.safeRender("渲染诊断", () => this.renderDiagnostics(containerEl));

    this.safeRender("API Key 读取", () => this.loadApiKeyForUi());
  }

  /** Records a rendering failure without interrupting the rest of the page. */
  private reportRenderFailure(label: string, error: unknown): void {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[record-my-learning] 设置页渲染失败（${label}）`, error);
    const entry = `${label}：${message}`;
    if (!this.renderFailures.includes(entry) && this.renderFailures.length < 6) {
      this.renderFailures.push(entry);
    }
  }

  private safeRender(label: string, render: () => void): boolean {
    try {
      render();
      return true;
    } catch (error) {
      this.reportRenderFailure(label, error);
      return false;
    }
  }

  /** Formats a status timestamp without ever taking the settings page down. */
  private formatTimestampSafe(timestamp: number, format: string): string {
    try {
      return formatTime(timestamp, format);
    } catch (error) {
      this.reportRenderFailure("时间格式化", error);
      try {
        return new Date(timestamp).toLocaleString();
      } catch {
        return String(timestamp);
      }
    }
  }

  private renderDiagnostics(containerEl: HTMLElement): void {
    if (this.renderFailures.length === 0) return;
    const box = containerEl.createDiv({
      cls: "ncl-settings-render-diagnostics",
      attr: { role: "status" }
    });
    box.createEl("strong", { text: "部分设置预览暂未加载" });
    box.createEl("p", {
      text: "其余配置仍可正常编辑和保存。下面是错误摘要，详细信息已写入开发者控制台："
    });
    for (const failure of this.renderFailures) {
      box.createEl("code", { text: failure });
    }
  }

  hide(): void {
    this.displayGeneration += 1;
    void this.flushPending();
  }

  /**
   * True while a debounced local edit (path/text/toggle input, automatic
   * interval or API key) is still waiting to be persisted. Used by the plugin
   * to avoid flushing or overwriting user input on external settings reloads.
   */
  hasPendingLocalEdits(): boolean {
    return this.saveTimer !== null || this.secretTimer !== null || this.autoTimer !== null;
  }

  /**
   * Reflects settings reloaded from disk (Obsidian Sync / external edits).
   * Never saves or flushes anything itself. When local input is pending, only
   * the live status areas are refreshed so inputs, focus and caret survive;
   * otherwise the settings page is rebuilt from the new values.
   */
  refreshAfterExternalSettingsChange(options: { preserveLocalInput?: boolean } = {}): void {
    if (!this.containerEl.isConnected) return;
    if (options.preserveLocalInput) {
      this.refreshAutoInfo();
      this.renderOverview();
      this.renderOnboarding();
      this.renderDataStatus();
      this.updateStylePreview();
      this.refreshAiStatus();
      if (this.scopeHost) {
        this.safeRender("记录范围", () => this.renderScopeSection());
      }
      return;
    }
    this.display();
  }

  private resetDomRefs(): void {
    this.overviewHost = null;
    this.onboardingHost = null;
    this.scopeHost = null;
    this.dataStatusHost = null;
    this.clearButton = null;
    this.autoErrorEl = null;
    this.autoInfoEl = null;
    this.autoInputEl = null;
    this.autoPresetButtons = [];
    this.stylePreviewEl = null;
    this.aiStatusHost = null;
    this.testStatusEl = null;
    this.testButton = null;
    this.apiInputEl = null;
    this.keyStatusEl = null;
    this.applyAutoInput = null;
  }

  private async flushPending(): Promise<void> {
    if (this.autoTimer !== null) {
      window.clearTimeout(this.autoTimer);
      this.autoTimer = null;
    }
    if (this.applyAutoInput) await this.applyAutoInput();
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
      await this.plugin.saveSettings();
    }
    if (this.secretTimer !== null) {
      window.clearTimeout(this.secretTimer);
      this.secretTimer = null;
      await this.persistSecret();
    }
  }

  private scheduleSave(): void {
    if (this.saveTimer !== null) window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = null;
      void this.plugin.saveSettings();
    }, 300);
  }

  private async flushSave(): Promise<void> {
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    await this.plugin.saveSettings();
  }

  private scheduleSecretSave(): void {
    if (this.secretTimer !== null) window.clearTimeout(this.secretTimer);
    this.keyStatus = "saving";
    this.keyError = "";
    this.renderKeyStatus();
    this.secretTimer = window.setTimeout(() => {
      this.secretTimer = null;
      void this.persistSecret();
    }, 500);
  }

  private async persistSecret(): Promise<void> {
    try {
      await this.plugin.setApiKey(this.pendingApiKey);
      this.keyStatus = this.pendingApiKey.trim() ? "saved" : "idle";
      this.keyError = "";
    } catch (error) {
      this.keyStatus = "error";
      this.keyError = `保存 API Key 失败：${error instanceof Error ? error.message : String(error)}`;
      new Notice(this.keyError, 6000);
    }
    this.renderKeyStatus();
    this.refreshAiStatus();
    this.updateStylePreview();
  }

  private setFieldError(el: HTMLElement | null, message: string): void {
    if (!el) return;
    el.setText(message);
    el.toggleClass("is-visible", message.length > 0);
  }

  private formatHours(hours: number | null): string {
    if (hours === null) return "";
    return Number.isInteger(hours) ? String(hours) : String(Number(hours.toFixed(3)));
  }

  private describeRemaining(nextDue: number): string {
    const base = formatAutoSchedule(nextDue, Date.now());
    return base
      .replace(/^约\s*/, "还有约 ")
      .replace(/^不到\s*/, "还有不到 ")
      .replace(/后$/, "");
  }

  private invokePluginAction(name: PluginActionName): void {
    const host = this.plugin as unknown as Partial<
      Record<PluginActionName, () => Promise<void> | void>
    >;
    const action = host[name];
    if (typeof action !== "function") {
      new Notice("这个入口尚未就绪，请稍后重试或使用命令面板中的对应命令。", 4500);
      return;
    }
    try {
      const result = action.call(this.plugin);
      if (result && typeof result.then === "function") {
        void result.catch((error: unknown) => {
          new Notice(
            `操作失败：${error instanceof Error ? error.message : String(error)}`,
            5000
          );
        });
      }
    } catch (error) {
      new Notice(`操作失败：${error instanceof Error ? error.message : String(error)}`, 5000);
    }
  }

  private createActionButton(
    parent: HTMLElement,
    text: string,
    onClick: () => void,
    options: ActionButtonOptions = {}
  ): HTMLButtonElement {
    const cls = ["ncl-settings-btn"];
    if (options.variant === "primary") cls.push("mod-cta");
    else if (options.variant === "warning") cls.push("mod-warning");
    else if (options.variant === "ghost") cls.push("ncl-settings-btn-ghost");
    else cls.push("ncl-settings-btn-secondary");
    if (options.className) cls.push(options.className);
    const button = parent.createEl("button", {
      cls: cls.join(" "),
      attr: { type: "button" }
    });
    if (options.title) button.setAttribute("title", options.title);
    if (options.icon) {
      const iconEl = button.createSpan({ cls: "ncl-settings-btn-icon" });
      setIcon(iconEl, options.icon);
    }
    button.createSpan({ cls: "ncl-settings-btn-label", text });
    button.disabled = Boolean(options.disabled);
    button.addEventListener("click", () => {
      if (!button.disabled) onClick();
    });
    return button;
  }

  private renderHeader(containerEl: HTMLElement): void {
    const header = containerEl.createDiv({ cls: "ncl-settings-header" });
    header.createEl("h2", { text: this.plugin.manifest.name });
    header.createEl("p", {
      cls: "ncl-settings-tagline",
      text: "把每次笔记改动安静地记成一行：先暂存在本机，记录后写入当月压缩同步文件；回顾直接看时间线，需要原生 Markdown 时再导出。"
    });
  }

  private renderOnboarding(): void {
    const host = this.onboardingHost;
    if (!host) return;
    host.empty();
    if (this.plugin.settings.onboardingDismissed !== false) return;

    const card = host.createEl("section", {
      cls: "ncl-onboarding",
      attr: { "aria-label": "开始使用引导" }
    });
    const head = card.createDiv({ cls: "ncl-onboarding-head" });
    const titleWrap = head.createDiv({ cls: "ncl-onboarding-title-wrap" });
    const titleIcon = titleWrap.createSpan({ cls: "ncl-onboarding-title-icon" });
    setIcon(titleIcon, "sparkles");
    titleWrap.createEl("h3", { cls: "ncl-onboarding-title", text: "三步开始使用" });
    const closeButton = head.createEl("button", {
      cls: "ncl-onboarding-close",
      attr: { type: "button", "aria-label": "关闭新手引导", title: "知道了" }
    });
    setIcon(closeButton, "x");
    closeButton.disabled = this.onboardingDismissing;
    closeButton.addEventListener("click", () => {
      void this.dismissOnboarding();
    });

    card.createEl("p", {
      cls: "ncl-onboarding-lead",
      text: "不需要先读文档：按下面三步完成第一次记录即可。自动记录与 AI 都是可选项，稍后可以随时在下方调整。"
    });

    const target = resolvePeriodicPath(
      this.plugin.settings,
      Date.now(),
      this.app.vault.configDir
    );
    const steps = card.createEl("ol", { cls: "ncl-onboarding-steps" });

    const step1 = steps.createEl("li", { cls: "ncl-onboarding-step" });
    step1.createSpan({ cls: "ncl-onboarding-step-num", text: "1" });
    const step1Body = step1.createDiv({ cls: "ncl-onboarding-step-body" });
    step1Body.createEl("strong", {
      cls: "ncl-onboarding-step-title",
      text: "确认记录位置"
    });
    const step1Desc = step1Body.createEl("p", { cls: "ncl-onboarding-step-desc" });
    step1Desc.appendText("默认写入按提交日期确定的月度压缩同步文件 ");
    step1Desc.createEl("code", {
      cls: "ncl-onboarding-path",
      text: target.ok ? target.path : "（当前路径无效，请在下方修正）"
    });
    step1Desc.appendText("（每月固定一片 YYYY-MM.ncl.json.gz，仅作为同步文件存在）。想更换记录目录，可在下方「记录位置与同步存储」修改。");

    const step2 = steps.createEl("li", { cls: "ncl-onboarding-step" });
    step2.createSpan({ cls: "ncl-onboarding-step-num", text: "2" });
    const step2Body = step2.createDiv({ cls: "ncl-onboarding-step-body" });
    step2Body.createEl("strong", {
      cls: "ncl-onboarding-step-title",
      text: "修改笔记并回到记录面板看预览"
    });
    step2Body.createEl("p", {
      cls: "ncl-onboarding-step-desc",
      text: "随便修改一篇普通笔记，回到记录面板展开待记录卡片，就能看到将写入的记录预览。待记录只在本机，未记录前不会同步到其他设备。"
    });

    const step3 = steps.createEl("li", { cls: "ncl-onboarding-step" });
    step3.createSpan({ cls: "ncl-onboarding-step-num", text: "3" });
    const step3Body = step3.createDiv({ cls: "ncl-onboarding-step-body" });
    step3Body.createEl("strong", {
      cls: "ncl-onboarding-step-title",
      text: "点击「记录全部」"
    });
    step3Body.createEl("p", {
      cls: "ncl-onboarding-step-desc",
      text: "确认预览后点击记录全部，插件会把变更写入当月压缩 JSON 同步月片，然后清空已提交的待记录。回顾视图直接按时间线展示；需要阅读原生 Markdown 时可导出记录。自动记录与 AI 都是可选项，按需开启即可。"
    });

    if (this.onboardingError) {
      card.createDiv({ cls: "ncl-onboarding-error", text: this.onboardingError });
    }

    const actions = card.createDiv({ cls: "ncl-onboarding-actions" });
    this.createActionButton(
      actions,
      "打开记录面板",
      () => this.invokePluginAction("openRecordPanel"),
      { variant: "primary" }
    );
    const dismissButton = this.createActionButton(
      actions,
      this.onboardingDismissing ? "保存中…" : "知道了",
      () => {
        void this.dismissOnboarding();
      },
      { variant: "ghost", disabled: this.onboardingDismissing }
    );
    dismissButton.setAttribute("aria-label", "知道了，关闭新手引导");
  }

  private async dismissOnboarding(): Promise<void> {
    if (this.onboardingDismissing) return;
    if (this.plugin.settings.onboardingDismissed !== false) return;
    this.onboardingDismissing = true;
    this.onboardingError = "";
    this.renderOnboarding();
    try {
      this.plugin.settings.onboardingDismissed = true;
      await this.plugin.saveSettings();
      this.onboardingDismissing = false;
      this.onboardingError = "";
      this.renderOnboarding();
    } catch (error) {
      this.plugin.settings.onboardingDismissed = false;
      this.onboardingDismissing = false;
      this.onboardingError = `保存引导状态失败：${
        error instanceof Error ? error.message : String(error)
      }。请重试。`;
      this.renderOnboarding();
    }
  }

  private renderOverview(): void {
    const host = this.overviewHost;
    if (!host) return;
    host.empty();

    const settings = this.plugin.settings;
    let snapshot: StatusSnapshot = { pendingNotes: 0, pendingCharacters: 0, conflict: null };
    try {
      snapshot = this.plugin.getPendingStatus();
    } catch (error) {
      this.reportRenderFailure("待记录状态", error);
    }
    const hasConflict = Boolean(snapshot.conflict && snapshot.pendingNotes > 0);
    const target = resolvePeriodicPath(settings, Date.now(), this.app.vault.configDir);
    let auto: ReturnType<NoteChangeLedgerPlugin["getAutoScheduleInfo"]> = {
      enabled: settings.autoCommitHours !== null,
      hours: settings.autoCommitHours,
      nextDue: null,
      text: ""
    };
    try {
      auto = this.plugin.getAutoScheduleInfo();
    } catch (error) {
      this.reportRenderFailure("自动记录状态", error);
    }

    const card = host.createEl("section", {
      cls: "ncl-status-card",
      attr: { "aria-label": "当前状态概览" }
    });
    const head = card.createDiv({ cls: "ncl-status-card-head" });
    const titleWrap = head.createDiv({ cls: "ncl-status-card-title-wrap" });
    const titleIcon = titleWrap.createSpan({ cls: "ncl-status-card-title-icon" });
    setIcon(titleIcon, "history");
    titleWrap.createSpan({ cls: "ncl-status-card-title", text: "当前状态" });
    const badge = head.createSpan({
      cls: `ncl-settings-badge ${
        hasConflict ? "is-danger" : snapshot.pendingNotes > 0 ? "is-warning" : "is-success"
      }`
    });
    badge.setText(
      hasConflict
        ? `有冲突 · 待记录 ${snapshot.pendingNotes} 篇`
        : snapshot.pendingNotes > 0
          ? `待记录 ${snapshot.pendingNotes} 篇`
          : "全部已记录"
    );

    const grid = card.createDiv({ cls: "ncl-status-card-grid" });

    const pendingMetric = grid.createDiv({ cls: "ncl-status-card-metric" });
    const pendingLabel = pendingMetric.createDiv({ cls: "ncl-status-card-metric-label" });
    const pendingIcon = pendingLabel.createSpan({ cls: "ncl-status-card-metric-icon" });
    setIcon(pendingIcon, "pencil");
    pendingLabel.createSpan({ text: "待记录变更" });
    if (snapshot.pendingNotes > 0) {
      const value = pendingMetric.createDiv({
        cls: "ncl-status-card-metric-value ncl-settings-tabular"
      });
      value.createSpan({
        cls: "ncl-status-card-metric-strong",
        text: `${snapshot.pendingNotes} 篇`
      });
      value.createSpan({ cls: "ncl-status-card-metric-sep", text: " · " });
      value.createSpan({ text: `净变化约 ${snapshot.pendingCharacters} 字` });
      pendingMetric.createDiv({
        cls: "ncl-status-card-metric-hint",
        text: hasConflict
          ? "存在待处理的记录冲突；待记录仍保留在本机，处理后才能继续记录。"
          : "已暂存在本机隐藏目录，记录后才会写入当月压缩同步月片。"
      });
    } else {
      pendingMetric.createDiv({ cls: "ncl-status-card-metric-value", text: "没有待记录变更" });
      pendingMetric.createDiv({
        cls: "ncl-status-card-metric-hint",
        text: "编辑普通笔记后，改动会先暂存在本机，等待你记录。"
      });
    }

    const targetMetric = grid.createDiv({ cls: "ncl-status-card-metric" });
    const targetLabel = targetMetric.createDiv({ cls: "ncl-status-card-metric-label" });
    const targetIcon = targetLabel.createSpan({ cls: "ncl-status-card-metric-icon" });
    setIcon(targetIcon, "file-text");
    targetLabel.createSpan({ text: "将写入的同步月片" });
    if (target.ok) {
      targetMetric.createEl("code", { cls: "ncl-status-card-path", text: target.path });
      targetMetric.createDiv({
        cls: "ncl-status-card-metric-hint",
        text: "按提交时刻解析：写入当月的 YYYY-MM.ncl.json.gz 压缩 JSON 同步月片；目录与文件会按需自动创建。"
      });
    } else {
      targetMetric.createDiv({
        cls: "ncl-status-card-metric-value is-error",
        text: "当前路径配置无效"
      });
      targetMetric.createDiv({
        cls: "ncl-status-card-metric-hint",
        text: `${target.error} 请到下方「记录位置与同步存储」修正。`
      });
    }

    const autoMetric = grid.createDiv({ cls: "ncl-status-card-metric" });
    const autoLabel = autoMetric.createDiv({ cls: "ncl-status-card-metric-label" });
    const autoIcon = autoLabel.createSpan({ cls: "ncl-status-card-metric-icon" });
    setIcon(autoIcon, "clock");
    autoLabel.createSpan({ text: "自动记录" });
    if (!auto.enabled) {
      autoMetric.createDiv({ cls: "ncl-status-card-metric-value", text: "已关闭" });
      autoMetric.createDiv({
        cls: "ncl-status-card-metric-hint",
        text: "只在手动点击「记录全部」时写入压缩同步月片。"
      });
    } else {
      autoMetric.createDiv({
        cls: "ncl-status-card-metric-value",
        text: `每 ${this.formatHours(auto.hours)} 小时`
      });
      if (auto.nextDue !== null) {
        const hint = autoMetric.createDiv({ cls: "ncl-status-card-metric-hint" });
        hint.createSpan({
          text: `下次约 ${this.formatTimestampSafe(auto.nextDue, "YYYY-MM-DD HH:mm")}`
        });
        hint.createSpan({
          cls: "ncl-status-card-metric-next",
          text: `（${this.describeRemaining(auto.nextDue)}）。`
        });
      } else {
        autoMetric.createDiv({
          cls: "ncl-status-card-metric-hint",
          text: "正在等待排程；到点后会自动写入当月的压缩同步月片。"
        });
      }
    }

    if (hasConflict) {
      const alert = card.createDiv({ cls: "ncl-status-card-alert" });
      const alertIcon = alert.createSpan({ cls: "ncl-status-card-alert-icon" });
      setIcon(alertIcon, "alert-triangle");
      alert.createSpan({
        cls: "ncl-status-card-alert-text",
        text: snapshot.conflict
          ? `记录月片有新改动：${snapshot.conflict.message}（待记录仍已保留）`
          : "记录月片有新改动，待记录仍已保留。"
      });
      this.createActionButton(
        alert,
        "处理冲突",
        () => this.plugin.openConflictModal(),
        { variant: "warning", className: "ncl-settings-btn-compact" }
      );
    }

    const actions = card.createDiv({ cls: "ncl-status-card-actions" });
    this.createActionButton(
      actions,
      "打开记录面板",
      () => this.invokePluginAction("openRecordPanel"),
      { variant: "primary" }
    );
    this.createActionButton(
      actions,
      "打开回顾",
      () => this.invokePluginAction("openReviewView"),
      { variant: "secondary" }
    );
    this.createActionButton(
      actions,
      "导出记录为 Markdown",
      () => this.invokePluginAction("openExportDialog"),
      {
        variant: "ghost",
        title: "导出记录为 Markdown（仓库内 Record My Learning Export 文件夹）"
      }
    );
  }

  private renderLocationSection(containerEl: HTMLElement): void {
    new Setting(containerEl).setName("记录位置与同步存储").setHeading();
    containerEl.createEl("p", {
      cls: "ncl-settings-section-lead",
      text: "记录以月度为单位保存为 gzip 压缩 JSON：每月一片 YYYY-MM.ncl.json.gz，直接放在记录根目录下，单纯作为跨设备同步文件存在。它不会被 Obsidian 当作 Markdown 索引，不产生出链或反向链接；需要阅读原生 Markdown 时，可通过「导出记录为 Markdown」导出为旧格式（## YYYY-MM-DD 标题 + 单行记录）。"
    });
    const settings = this.plugin.settings;
    let rootInput: HTMLInputElement | null = null;
    let errorEl: HTMLElement | null = null;
    let previewEl: HTMLElement | null = null;

    const updatePreview = (): void => {
      try {
        const rootError = validateDestinationRoot(
          settings.destinationRoot,
          this.app.vault.configDir
        );
        const error = rootError ?? "";
        this.setFieldError(errorEl, error);
        if (rootInput) {
          rootInput.classList.toggle("is-invalid", Boolean(rootError));
          rootInput.setAttribute("aria-invalid", rootError ? "true" : "false");
        }
        if (previewEl) {
          previewEl.empty();
          previewEl.toggleClass("is-error", Boolean(error));
          previewEl.createDiv({
            cls: "ncl-settings-path-preview-title",
            text: error ? "路径预览（当前配置无效）" : "同步月片与导出预览（示例数据）"
          });
          if (error) {
            previewEl.createDiv({
              cls: "ncl-settings-path-preview-empty",
              text: "修正上方记录根目录后，这里会立即显示将要写入的同步月片路径与导出示例。"
            });
          } else {
            const now = new Date();
            const currentTs = now.getTime();
            const nextMonthTs = new Date(
              now.getFullYear(),
              now.getMonth() + 1,
              15,
              12,
              0,
              0
            ).getTime();
            const current = resolvePeriodicPath(
              { destinationRoot: settings.destinationRoot },
              currentTs,
              this.app.vault.configDir
            );
            const next = resolvePeriodicPath(
              { destinationRoot: settings.destinationRoot },
              nextMonthTs,
              this.app.vault.configDir
            );
            const rows: Array<{ label: string; value: string }> = [
              {
                label: "本月同步月片",
                value: current.ok ? current.path : `无效：${current.error}`
              },
              {
                label: "下月同步月片",
                value: next.ok ? next.path : `无效：${next.error}`
              },
              {
                label: "导出 Markdown 示例",
                value: `## ${formatDayKey(currentTs)} / - HH:mm 记录行`
              },
              {
                label: "导出范围",
                value: "仅本月或全部记录；导出到仓库内 Record My Learning Export 文件夹"
              }
            ];
            for (const row of rows) {
              const rowEl = previewEl.createDiv({ cls: "ncl-settings-path-row" });
              rowEl.createSpan({ cls: "ncl-settings-path-label", text: row.label });
              rowEl.createEl("code", {
                cls: "ncl-settings-path-code",
                text: row.value
              });
            }
            previewEl.createDiv({
              cls: "ncl-settings-path-note",
              text: "以上为按当前日期计算的示例数据，并非已提交记录。同步月片按需自动创建；导出时才生成现行 Markdown 记录格式，写入仓库内 Record My Learning Export 文件夹，来源引用会转义为字面文本，不创建 Obsidian 链接。"
            });
          }
        }
      } catch (error) {
        this.reportRenderFailure("路径预览", error);
        this.setFieldError(errorEl, "路径预览暂时无法更新；上方记录根目录仍可编辑。");
      }
      this.safeRender("当前状态", () => this.renderOverview());
      this.safeRender("首次引导", () => this.renderOnboarding());
    };

    new Setting(containerEl)
      .setName("记录根目录")
      .setDesc("压缩记录月片保存在这个仓库内目录，每月固定一片 YYYY-MM.ncl.json.gz；该目录会自动排除，不会记录它自己的改动。")
      .setClass("ncl-settings-row ncl-settings-row--wide")
      .addText((text) => {
        rootInput = text.inputEl;
        text
          .setPlaceholder("变更记录")
          .setValue(settings.destinationRoot)
          .onChange((value) => {
            settings.destinationRoot = value;
            updatePreview();
            this.scheduleSave();
          });
        // Obsidian's addClass(...names) passes each argument as one
        // DOMTokenList token; pass one class per argument (never a
        // space-separated string) so the settings page cannot throw.
        text.inputEl.addClass("ncl-settings-input");
        text.inputEl.setAttribute("aria-label", "记录根目录");
        text.inputEl.spellcheck = false;
      });

    errorEl = containerEl.createDiv({
      cls: "ncl-settings-field-error",
      attr: { "aria-live": "polite" }
    });
    previewEl = containerEl.createDiv({ cls: "ncl-settings-path-preview" });
    updatePreview();

    const rulesEl = containerEl.createDiv({
      cls: "ncl-settings-help ncl-settings-monthly-rules"
    });
    rulesEl.createDiv({ text: "同步存储规则：" });
    const ruleList = rulesEl.createEl("ul");
    ruleList.createEl("li", {
      text: "每月一片：文件固定为记录根目录下的 YYYY-MM.ncl.json.gz，例如「变更记录/2026-12.ncl.json.gz」；它是 gzip 压缩 JSON，仅用于同步与回顾读取。"
    });
    ruleList.createEl("li", {
      text: "记录字段：每条记录保存日期（提交时本地日期）、时间、来源、统计、摘要与标记；直接看回顾时间线即可，不再从同步文件读取 Markdown 链接。"
    });
    ruleList.createEl("li", {
      text: "导出格式：需要原生 Markdown 时使用导出，按天生成 ## YYYY-MM-DD 标题与单行记录，写入仓库内 Record My Learning Export 文件夹；来源引用以转义文本保存，不创建 Obsidian 链接，该文件夹自动排除在记录范围外。"
    });
    ruleList.createEl("li", {
      text: "旧版迁移：记录根目录直属的 YYYY-MM.md 会自动迁移到压缩同步月片，原文件归档为 legacy/YYYY-MM.md.bak（非 Markdown 后缀），不会自动删除。"
    });

    containerEl.createEl("p", {
      cls: "ncl-settings-help",
      text: "哪些文件参与记录（拓展名与文件夹排除）请在下方「记录范围」中通过选择器设置；旧版「排除目录」会自动迁移为已排除文件夹。"
    });
  }

  /** Re-renders only the 记录范围 section (after the selector saves). */
  refreshScopeSection(): void {
    if (!this.scopeHost || !this.scopeHost.isConnected) return;
    this.safeRender("记录范围", () => this.renderScopeSection());
  }

  private renderScopeSection(): void {
    const host = this.scopeHost;
    if (!host) return;
    host.empty();

    new Setting(host).setName("记录范围").setHeading();
    host.createEl("p", {
      cls: "ncl-settings-section-lead",
      text: "决定哪些拓展名与文件夹参与记录；不在范围内的文件不会生成待记录变更。选择器会自动读取当前仓库里的内容，不用手写路径。包含的拓展名按文本内容做字符级 diff，二进制文件不会产生文本差异。"
    });

    let snapshot: ScopeVaultSnapshot = { extensions: [], tree: [] };
    let snapshotError = "";
    try {
      snapshot = collectScopeVaultSnapshot(this.app, [
        ...this.plugin.settings.includedExtensions,
        ...this.plugin.settings.excludedExtensions
      ]);
    } catch (error) {
      snapshotError = error instanceof Error ? error.message : String(error);
    }
    const settings = this.plugin.settings;
    const extEntries = buildExtensionScopeEntries(snapshot.extensions, settings);
    const folderStats = summarizeExcludedFolders(settings.excludedFolders, snapshot.tree);

    const card = host.createDiv({ cls: "ncl-settings-scope-card" });
    const extRow = this.createScopeRow(
      card,
      "extensions",
      "code",
      "拓展名",
      `共 ${extEntries.length} 种`,
      "单击胶囊在包含与排除之间切换。绿色为包含，红色为排除；新出现的拓展名默认排除。",
      "设置拓展名",
      () => this.openScopeSelector("extensions")
    );
    this.fillExtensionScopeSummary(extRow.summary, extEntries);

    card.createDiv({
      cls: "ncl-settings-scope-divider",
      attr: { role: "presentation" }
    });

    const folderRow = this.createScopeRow(
      card,
      "folders",
      "folder",
      "文件夹",
      folderStats.roots.length === 0 ? "全部包含" : `已排除 ${folderStats.roots.length} 个`,
      "文件夹默认全部包含。排除父文件夹后，其下所有子文件夹与文件一并排除；在文件树里悬浮后单击行尾胶囊操作。",
      "打开文件夹树",
      () => this.openScopeSelector("folders")
    );
    this.fillFolderScopeSummary(folderRow.summary, folderStats);

    const note = host.createDiv({ cls: "ncl-settings-scope-note" });
    const noteIcon = note.createSpan({ cls: "ncl-settings-scope-note-icon" });
    noteIcon.setAttr("aria-hidden", "true");
    try {
      setIcon(noteIcon, "info");
    } catch {
      // Decorative only.
    }
    const noteBody = note.createDiv({ cls: "ncl-settings-scope-note-body" });
    noteBody.createEl("strong", {
      text: "已保存的拓展名不会因为文件被删空而丢失。"
    });
    noteBody.createSpan({
      cls: "ncl-settings-scope-note-text",
      text: "之后新出现的拓展名会直接加入列表，并默认处于红色「排除」状态；文件夹的排除会向所有子级继承。选择器里的更改需要点「保存」才会生效，取消不会改动。"
    });

    if (snapshotError) {
      host.createDiv({
        cls: "ncl-settings-scope-warning",
        attr: { role: "status" },
        text: `暂时无法读取当前仓库的文件列表：${snapshotError}。已保存的选择仍会保留，稍后重新打开设置页可重试。`
      });
    }
  }

  private createScopeRow(
    parent: HTMLElement,
    kind: "extensions" | "folders",
    iconName: string,
    title: string,
    tagText: string,
    description: string,
    buttonText: string,
    onOpen: () => void
  ): { tag: HTMLElement; summary: HTMLElement } {
    const row = parent.createDiv({ cls: "ncl-settings-scope-row" });
    const icon = row.createDiv({
      cls: "ncl-settings-scope-icon" + (kind === "folders" ? " is-folder" : "")
    });
    icon.setAttr("aria-hidden", "true");
    try {
      setIcon(icon, iconName);
    } catch {
      // Decorative only.
    }
    const copy = row.createDiv({ cls: "ncl-settings-scope-copy" });
    const titleLine = copy.createDiv({ cls: "ncl-settings-scope-title-line" });
    titleLine.createEl("h4", { cls: "ncl-settings-scope-title", text: title });
    const tag = titleLine.createSpan({ cls: "ncl-settings-scope-tag", text: tagText });
    copy.createEl("p", { cls: "ncl-settings-scope-desc", text: description });
    const summary = copy.createDiv({ cls: "ncl-settings-scope-summary" });
    summary.setAttr("aria-label", `${title}摘要`);

    const button = row.createEl("button", {
      cls: "ncl-settings-scope-btn",
      attr: { type: "button" }
    });
    button.createSpan({ cls: "ncl-settings-scope-btn-label", text: buttonText });
    const arrow = button.createSpan({ cls: "ncl-settings-scope-btn-icon" });
    arrow.setAttr("aria-hidden", "true");
    try {
      setIcon(arrow, "arrow-right");
    } catch {
      // Decorative only.
    }
    button.addEventListener("click", onOpen);
    return { tag, summary };
  }

  private createScopeSummaryChip(
    parent: HTMLElement,
    kind: "include" | "exclude" | "neutral" | "more",
    iconName: string | null,
    text: string,
    title?: string
  ): HTMLElement {
    const chip = parent.createSpan({ cls: `ncl-settings-scope-chip is-${kind}` });
    if (iconName) {
      const icon = chip.createSpan({ cls: "ncl-settings-scope-chip-icon" });
      icon.setAttr("aria-hidden", "true");
      try {
        setIcon(icon, iconName);
      } catch {
        // Decorative only.
      }
    }
    chip.createSpan({ cls: "ncl-settings-scope-chip-label", text });
    if (title) chip.setAttr("title", title);
    return chip;
  }

  private fillExtensionScopeSummary(
    summary: HTMLElement,
    entries: readonly ExtensionScopeEntry[]
  ): void {
    summary.empty();
    const included = entries.filter((entry) => entry.included);
    const excluded = entries.filter((entry) => !entry.included);
    for (const entry of included.slice(0, 4)) {
      this.createScopeSummaryChip(
        summary,
        "include",
        "check",
        entry.extension,
        `${entry.extension} · 已包含（当前仓库 ${entry.count} 个文件）`
      );
    }
    if (included.length > 4) {
      this.createScopeSummaryChip(summary, "more", null, `+${included.length - 4}`);
    }
    if (included.length === 0) {
      this.createScopeSummaryChip(summary, "more", null, "未包含");
    }
    for (const entry of excluded.slice(0, 3)) {
      this.createScopeSummaryChip(
        summary,
        "exclude",
        "minus",
        entry.extension,
        `${entry.extension} · 已排除（当前仓库 ${entry.count} 个文件）`
      );
    }
    if (excluded.length > 3) {
      this.createScopeSummaryChip(summary, "more", null, `+${excluded.length - 3}`);
    }
    summary.createSpan({
      cls: "ncl-settings-scope-summary-text",
      text: `包含 ${included.length} · 排除 ${excluded.length}`
    });
  }

  private fillFolderScopeSummary(
    summary: HTMLElement,
    stats: ExcludedFolderSummary
  ): void {
    summary.empty();
    if (stats.roots.length === 0) {
      this.createScopeSummaryChip(summary, "neutral", "check", "全部包含");
      summary.createSpan({
        cls: "ncl-settings-scope-summary-text",
        text: "未排除任何文件夹"
      });
      return;
    }
    for (const root of stats.roots.slice(0, 3)) {
      this.createScopeSummaryChip(
        summary,
        "exclude",
        "minus",
        root.name,
        `${root.path} · 已排除` +
          (root.descendantCount > 0 ? `，其下 ${root.descendantCount} 项继承` : "")
      );
    }
    if (stats.roots.length > 3) {
      this.createScopeSummaryChip(summary, "more", null, `+${stats.roots.length - 3}`);
    }
    summary.createSpan({
      cls: "ncl-settings-scope-summary-text",
      text:
        `已排除 ${stats.roots.length} 个` +
        (stats.inheritedCount > 0 ? ` · ${stats.inheritedCount} 项继承` : "")
    });
  }

  private openScopeSelector(tab: ScopeTab): void {
    let snapshot: ScopeVaultSnapshot;
    try {
      snapshot = collectScopeVaultSnapshot(this.app, [
        ...this.plugin.settings.includedExtensions,
        ...this.plugin.settings.excludedExtensions
      ]);
    } catch (error) {
      new Notice(
        `无法读取仓库文件列表：${error instanceof Error ? error.message : String(error)}`,
        5000
      );
      return;
    }
    const modal = new RecordScopeModal(this.app, {
      snapshot,
      settings: cloneSettings(this.plugin.settings),
      initialTab: tab,
      onSave: async (selection) => {
        await this.plugin.updateScopeSettings(selection);
        this.refreshScopeSection();
      }
    });
    modal.open();
  }

  private autoPresetKeyFromHours(hours: number | null): AutoPresetKey {
    if (hours === null) return "off";
    if (hours === 0.5) return "30m";
    if (hours === 1) return "1h";
    if (hours === 2) return "2h";
    return "custom";
  }

  private updateAutoPresetState(activeKey: AutoPresetKey): void {
    for (const item of this.autoPresetButtons) {
      const active = item.key === activeKey;
      item.el.classList.toggle("is-active", active);
      item.el.setAttribute("aria-pressed", active ? "true" : "false");
    }
  }

  private async applyAutoCommitHours(value: number | null): Promise<void> {
    try {
      await this.plugin.updateAutoCommitHours(value);
      this.updateAutoPresetState(this.autoPresetKeyFromHours(value));
    } catch (error) {
      this.setFieldError(
        this.autoErrorEl,
        `保存失败：${error instanceof Error ? error.message : String(error)}`
      );
    }
    this.refreshAutoInfo();
    this.renderOverview();
  }

  private async selectAutoPreset(hours: number | null): Promise<void> {
    if (this.autoTimer !== null) {
      window.clearTimeout(this.autoTimer);
      this.autoTimer = null;
    }
    if (this.autoInputEl) {
      this.autoInputEl.value = hours === null ? "" : String(hours);
    }
    this.setFieldError(this.autoErrorEl, "");
    await this.applyAutoCommitHours(hours);
  }

  private refreshAutoInfo(): void {
    const el = this.autoInfoEl;
    if (!el) return;
    el.empty();
    let info: ReturnType<NoteChangeLedgerPlugin["getAutoScheduleInfo"]>;
    try {
      info = this.plugin.getAutoScheduleInfo();
    } catch (error) {
      this.reportRenderFailure("自动记录状态", error);
      const hours = this.plugin.settings.autoCommitHours;
      info = {
        enabled: hours !== null,
        hours,
        nextDue: null,
        text: ""
      };
    }
    const icon = el.createSpan({ cls: "ncl-settings-auto-info-icon" });
    setIcon(icon, "clock");
    const body = el.createSpan({ cls: "ncl-settings-auto-info-text" });
    if (!info.enabled) {
      el.removeClass("is-enabled");
      body.setText("自动记录已关闭：只在手动点击「记录全部」时写入压缩同步月片。");
      return;
    }
    el.addClass("is-enabled");
    body.createSpan({ text: `每 ${this.formatHours(info.hours)} 小时自动记录一次` });
    if (info.nextDue !== null) {
      body.appendText("，下次约 ");
      body.createEl("strong", {
        cls: "ncl-settings-auto-next",
        text: this.formatTimestampSafe(info.nextDue, "YYYY-MM-DD HH:mm")
      });
      body.appendText(`（${this.describeRemaining(info.nextDue)}）`);
    } else {
      body.appendText("；正在等待排程。");
    }
  }

  private renderAutoSection(containerEl: HTMLElement): void {
    new Setting(containerEl).setName("什么时候记录").setHeading();
    containerEl.createEl("p", {
      cls: "ncl-settings-section-lead",
      text: "可以随时手动记录；也可以设定间隔，到点自动把待记录变更写入当月的压缩同步月片。自动记录默认关闭。"
    });
    const settings = this.plugin.settings;

    const presetRow = containerEl.createDiv({
      cls: "ncl-settings-chips ncl-settings-auto-presets",
      attr: { role: "group", "aria-label": "自动记录预设" }
    });
    presetRow.createSpan({ cls: "ncl-settings-chips-label", text: "常用间隔" });
    this.autoPresetButtons = [];
    for (const preset of AUTO_PRESETS) {
      const chip = presetRow.createEl("button", {
        cls: "ncl-settings-chip",
        text: preset.label,
        attr: {
          type: "button",
          "aria-pressed": "false",
          title:
            preset.hours === null
              ? "关闭自动记录，只保留手动记录"
              : `每 ${this.formatHours(preset.hours)} 小时自动记录一次`
        }
      });
      chip.addEventListener("click", () => {
        void this.selectAutoPreset(preset.hours);
      });
      this.autoPresetButtons.push({ key: preset.key, el: chip });
    }
    const customChip = presetRow.createEl("button", {
      cls: "ncl-settings-chip",
      text: "自定义",
      attr: {
        type: "button",
        "aria-pressed": "false",
        title: "自定义：在输入框中填写小时数（支持小数）"
      }
    });
    customChip.addEventListener("click", () => {
      const input = this.autoInputEl;
      if (!input) return;
      input.focus();
      input.select();
    });
    this.autoPresetButtons.push({ key: "custom", el: customChip });

    new Setting(containerEl)
      .setName("自动记录间隔（小时）")
      .setDesc(
        "支持小数（0.5 = 30 分钟），留空或 0 表示关闭；到点后自动执行与「记录全部」相同的记录动作。"
      )
      .setClass("ncl-settings-row ncl-settings-row--narrow")
      .addText((text) => {
        const input = text.inputEl;
        this.autoInputEl = input;
        input.type = "number";
        input.min = "0";
        input.step = "0.5";
        input.addClass("ncl-settings-input");
        input.setAttribute("aria-label", "自动记录间隔（小时）");
        input.setAttribute("inputmode", "decimal");
        text.setPlaceholder("留空或 0 = 关闭");
        text.setValue(
          settings.autoCommitHours === null ? "" : String(settings.autoCommitHours)
        );
        const apply = async (): Promise<void> => {
          const parsed = parseAutoCommitHours(input.value);
          this.setFieldError(this.autoErrorEl, parsed.error ?? "");
          if (parsed.error) {
            this.updateAutoPresetState("custom");
            return;
          }
          await this.applyAutoCommitHours(parsed.value);
        };
        this.applyAutoInput = apply;
        text.onChange(() => {
          const parsed = parseAutoCommitHours(input.value);
          this.setFieldError(this.autoErrorEl, parsed.error ?? "");
          this.updateAutoPresetState(
            parsed.error ? "custom" : this.autoPresetKeyFromHours(parsed.value)
          );
          if (this.autoTimer !== null) window.clearTimeout(this.autoTimer);
          this.autoTimer = window.setTimeout(() => {
            this.autoTimer = null;
            void apply();
          }, 650);
        });
        input.addEventListener("blur", (event) => {
          const nextTarget = event.relatedTarget;
          if (
            nextTarget instanceof HTMLElement &&
            nextTarget.closest(".ncl-settings-auto-presets")
          ) {
            // Clicking a preset chip applies that preset; do not race it with
            // a blur apply of the previous custom value.
            if (this.autoTimer !== null) {
              window.clearTimeout(this.autoTimer);
              this.autoTimer = null;
            }
            return;
          }
          if (this.autoTimer !== null) {
            window.clearTimeout(this.autoTimer);
            this.autoTimer = null;
          }
          void apply();
        });
      });

    this.autoErrorEl = containerEl.createDiv({
      cls: "ncl-settings-field-error",
      attr: { "aria-live": "polite" }
    });
    this.autoInfoEl = containerEl.createDiv({
      cls: "ncl-settings-auto-info",
      attr: { "aria-live": "polite" }
    });
    this.safeRender("自动记录预设状态", () =>
      this.updateAutoPresetState(this.autoPresetKeyFromHours(settings.autoCommitHours))
    );
    this.safeRender("自动记录说明", () => this.refreshAutoInfo());
  }

  private updateStylePreview(): void {
    const host = this.stylePreviewEl;
    if (!host) return;
    host.empty();
    const settings = this.plugin.settings;

    const head = host.createDiv({ cls: "ncl-settings-preview-head" });
    const titleWrap = head.createDiv({ cls: "ncl-settings-preview-title-wrap" });
    const titleIcon = titleWrap.createSpan({ cls: "ncl-settings-preview-title-icon" });
    setIcon(titleIcon, "eye");
    titleWrap.createSpan({ cls: "ncl-settings-preview-title", text: "实时样式预览" });
    head.createSpan({ cls: "ncl-settings-preview-pill", text: "示例数据" });

    const base = this.computeBaseAiState();
    let summaryMode: "none" | "success" | "fallback" | "pending";
    if (base.kind === "off") summaryMode = "none";
    else if (base.kind === "checking-key") summaryMode = "pending";
    else if (base.kind === "ready") {
      summaryMode = this.testState?.kind === "error" ? "fallback" : "success";
    } else summaryMode = "fallback";

    let fallbackLabel = "本地回退（未配置 AI）";
    if (base.kind === "unconfigured" && base.reason === "invalid-url") {
      fallbackLabel = "本地回退（调用失败）";
    }
    if (base.kind === "ready" && this.testState?.kind === "error") {
      fallbackLabel = "本地回退（调用失败）";
    }

    const line = host.createDiv({ cls: "ncl-settings-preview-line" });
    line.createSpan({ cls: "ncl-settings-preview-time", text: "- 10:02 " });
    line.createSpan({ cls: "ncl-settings-preview-link", text: "[[欢迎笔记]]" });
    if (settings.showWordCount) {
      line.createSpan({ cls: "ncl-settings-preview-sep", text: " · " });
      line.createSpan({
        cls: "ncl-settings-preview-stats",
        text: "改 35 字（+20 / -8 / ~7）"
      });
    }
    if (settings.showRatioBar) {
      const percentages = computePercentages(DEMO_STATS);
      line.createSpan({ cls: "ncl-settings-preview-sep", text: " · " });
      line.createSpan({
        cls: "ncl-settings-preview-ratio-text",
        text: `🟨${percentages.modified.toFixed(1)}% 🟩${percentages.added.toFixed(1)}% 🟥${percentages.removed.toFixed(1)}%`
      });
      const barHost = line.createSpan({ cls: "ncl-settings-preview-bar" });
      renderRatioBarElement(barHost, DEMO_STATS, percentages);
    }
    if (summaryMode === "success") {
      line.createSpan({ cls: "ncl-settings-preview-sep", text: " · " });
      line.createSpan({ cls: "ncl-settings-preview-summary", text: DEMO_AI_SUMMARY });
    } else if (summaryMode === "fallback") {
      line.createSpan({ cls: "ncl-settings-preview-sep", text: " · " });
      line.createSpan({
        cls: "ncl-settings-preview-summary is-fallback",
        text: `${fallbackLabel}：${DEMO_FALLBACK_SUMMARY}`
      });
    }
    if (
      !settings.showWordCount &&
      !settings.showRatioBar &&
      summaryMode !== "success" &&
      summaryMode !== "fallback"
    ) {
      line.createSpan({ cls: "ncl-settings-preview-sep", text: " · " });
      line.createSpan({
        cls: "ncl-settings-preview-note-inline",
        text: "（仅笔记名与时间）"
      });
    }

    const stateEl = host.createDiv({ cls: "ncl-settings-preview-state" });
    let stateText = "";
    let stateTone: "neutral" | "info" | "warning" | "success" = "neutral";
    if (base.kind === "off") {
      stateText = "AI 总结与回顾寄语已关闭：记录时不会调用 AI，回顾寄语使用本地文案（新安装默认关闭）。";
      stateTone = "neutral";
    } else if (base.kind === "checking-key") {
      stateText = "正在读取本机 API Key，读取后会按实际配置更新预览。";
      stateTone = "info";
    } else if (base.kind === "unconfigured") {
      stateText =
        base.reason === "invalid-url"
          ? "当前 AI 总结与回顾寄语已开启，但 Base URL 格式无效：记录时不会调用 AI，会按「本地回退（调用失败）」写入本地摘要；回顾寄语使用本地文案。"
          : "当前 AI 总结与回顾寄语已开启，但配置还不完整：记录时不会调用 AI，会按上面的「本地回退（未配置 AI）」样例写入本地摘要；回顾寄语使用本地文案。配置完整并测试通过后才会得到 AI 摘要与 AI 寄语。";
      stateTone = "warning";
    } else if (summaryMode === "fallback") {
      stateText =
        "当前配置已填写，但上次连接测试失败：若记录时仍无法连接，会按上面的「本地回退（调用失败）」样例写入本地摘要，不会阻塞记录。";
      stateTone = "warning";
    } else {
      stateText =
        "当前 AI 总结与回顾寄语已开启且配置完整：提交时请求模型生成摘要，回顾视图每个时间范围每周最多自动生成一次寄语，「换一句」会立即刷新。";
      stateTone = "success";
    }
    stateEl.createSpan({ cls: `ncl-settings-preview-dot is-${stateTone}` });
    stateEl.createSpan({ cls: "ncl-settings-preview-state-text", text: stateText });

    if (settings.showAiSummary) {
      const compare = host.createDiv({ cls: "ncl-settings-preview-compare" });
      const okRow = compare.createDiv({ cls: "ncl-settings-preview-compare-row" });
      okRow.createSpan({ cls: "ncl-settings-preview-tag is-success", text: "AI 成功时" });
      const okText = okRow.createSpan({ cls: "ncl-settings-preview-compare-text" });
      okText.appendText("… · ");
      okText.createSpan({ cls: "ncl-settings-preview-summary", text: DEMO_AI_SUMMARY });
      okText.appendText("（直接显示正文，不加前缀）");

      const fallbackRow = compare.createDiv({ cls: "ncl-settings-preview-compare-row" });
      fallbackRow.createSpan({
        cls: "ncl-settings-preview-tag is-warning",
        text: "本地回退时"
      });
      const fallbackText = fallbackRow.createSpan({
        cls: "ncl-settings-preview-compare-text"
      });
      fallbackText.appendText("… · ");
      fallbackText.createSpan({
        cls: "ncl-settings-preview-summary is-fallback",
        text: `本地回退（未配置 AI / 调用失败）：${DEMO_FALLBACK_SUMMARY}`
      });
      fallbackText.appendText("（保留标签与原因）");
    } else {
      host.createDiv({
        cls: "ncl-settings-preview-compare-note",
        text: "开启后：配置可用时直接显示摘要正文；开启但未配置或调用失败时，记录行会保留「本地回退（原因）：」标签与本地摘要，不会把回退伪装成 AI 摘要。"
      });
    }

    host.createDiv({
      cls: "ncl-settings-preview-foot",
      text: "以上为导出 Markdown 时的单行样式；同步文件保存结构化数据。配色约定：🟨 改写、🟩 新增、🟥 删除，三段合计 100.0%。"
    });
  }

  private renderStyleSection(containerEl: HTMLElement): void {
    new Setting(containerEl).setName("记录成什么样").setHeading();
    containerEl.createEl("p", {
      cls: "ncl-settings-section-lead",
      text: "下面的开关决定导出 Markdown 时每条记录是否显示字数与三色比例条；回顾视图始终显示统计与摘要。"
    });
    this.stylePreviewEl = containerEl.createDiv({
      cls: "ncl-settings-style-preview",
      attr: { "aria-label": "记录样式实时预览（示例数据）" }
    });
    this.safeRender("记录样式预览", () => this.updateStylePreview());

    const settings = this.plugin.settings;

    new Setting(containerEl)
      .setName("修改字数")
      .setDesc(
        "在记录行内显示「改 35 字（+20 / -8 / ~7）」：+ 新增、- 删除、~ 改写；按 Unicode 字符统计，包含空白与 Markdown 标记。"
      )
      .addToggle((toggle) => {
        toggle.setValue(settings.showWordCount).onChange(async (value) => {
          settings.showWordCount = value;
          await this.plugin.saveSettings();
          this.updateStylePreview();
        });
      });

    new Setting(containerEl)
      .setName("增删改比例条（黄 / 绿 / 红）")
      .setDesc(
        "在同一行内显示改写、新增、删除的百分比与圆角三色比例条；三段占比合计 100.0%。"
      )
      .addToggle((toggle) => {
        toggle.setValue(settings.showRatioBar).onChange(async (value) => {
          settings.showRatioBar = value;
          await this.plugin.saveSettings();
          this.updateStylePreview();
        });
      });

    new Setting(containerEl)
      .setName("AI 总结与回顾寄语")
      .setDesc(
        "在记录行末追加一句变更总结，并在回顾视图生成每周更新的温暖寄语。仅在开启且 AI 配置可用时请求模型；新安装默认关闭。开启但未配置或调用失败时保留本地回退，不会丢失记录。"
      )
      .addToggle((toggle) => {
        toggle.setValue(settings.showAiSummary).onChange(async (value) => {
          settings.showAiSummary = value;
          await this.plugin.saveSettings();
          this.updateStylePreview();
          this.refreshAiStatus();
        });
      });
  }

  private effectiveApiKey(): string {
    return this.pendingApiKey;
  }

  private computeBaseAiState(): AiBaseState {
    const settings = this.plugin.settings;
    if (!settings.showAiSummary) return { kind: "off" };
    const baseUrl = settings.aiBaseUrl.trim();
    const model = settings.aiModel.trim();
    if (!baseUrl || !model) {
      return {
        kind: "unconfigured",
        reason: "missing-fields",
        detail:
          "已开启 AI 总结与回顾寄语，但还没有填写 Base URL 或模型名：记录时不会请求 AI，会使用本地回退；回顾寄语使用本地文案。配置完整后才会得到 AI 摘要与 AI 寄语。"
      };
    }
    const endpoint = buildChatCompletionsUrl(baseUrl);
    if (!endpoint) {
      return {
        kind: "unconfigured",
        reason: "invalid-url",
        detail:
          "Base URL 格式无效（需要 http:// 或 https:// 地址）：记录时无法请求 AI，会回退为「本地回退（调用失败）：」。"
      };
    }
    const keyKnown = this.apiKeyLoaded || this.apiEdited;
    if (!keyKnown) return { kind: "checking-key" };
    const key = this.effectiveApiKey().trim();
    if (!key && !isLoopbackEndpoint(endpoint)) {
      return {
        kind: "unconfigured",
        reason: "missing-key",
        detail:
          "已开启 AI 总结与回顾寄语，但本机还没有保存 API Key。当前地址不是本机回环地址，记录与回顾寄语都不会借用其他设备的 Key，而会使用本地回退。请在本机填写并保存 Key。"
      };
    }
    return { kind: "ready" };
  }

  private computeAiStatusView(): AiStatusView {
    const base = this.computeBaseAiState();
    if (base.kind === "off") {
      return {
        kind: "off",
        label: "未开启",
        tone: "neutral",
        detail:
          "AI 总结与回顾寄语未开启：记录时不会调用 AI，回顾寄语使用本地文案。下方可提前配置，准备好后在「记录成什么样」中手动打开开关。"
      };
    }
    const test = this.testState;
    if (test) {
      if (test.kind === "testing") {
        return {
          kind: "testing",
          label: "测试中…",
          tone: "info",
          detail: "正在向当前服务发送一条极短请求验证连接，不会发送笔记内容。"
        };
      }
      if (test.kind === "ok") {
        let detail =
          "连接测试通过，当前配置可用；提交记录时会发送 diff 片段与统计，回顾寄语仅发送所选范围的统计、笔记名与已有摘要片段。";
        if (base.kind === "unconfigured") {
          detail =
            "连接测试收到响应，但当前保存的配置仍不完整；提交或生成寄语前请确认 Base URL、模型与 API Key，并重新测试。";
        } else if (base.kind === "checking-key") {
          detail = "连接测试通过；正在读取本机 API Key，完成后会更新状态。";
        }
        return { kind: "ok", label: "连接成功", tone: "success", detail };
      }
      return {
        kind: "error",
        label: "连接失败",
        tone: "danger",
        detail:
          "连接测试失败：记录时会按回退规则写入本地摘要，回顾寄语会使用本地生成文案，不会阻塞记录或回顾。请检查下方配置后重试。"
      };
    }
    if (base.kind === "checking-key") {
      return {
        kind: "checking-key",
        label: "已开启 · 正在读取本机 Key…",
        tone: "info",
        detail: "正在确认本机是否已保存 API Key；Key 只从本机读取，不会使用其他设备的凭据。"
      };
    }
    if (base.kind === "unconfigured") {
      return {
        kind: "unconfigured",
        label: base.reason === "missing-key" ? "已开启 · 缺少本机 Key" : "已开启 · 未配置",
        tone: "warning",
        detail: base.detail
      };
    }
    return {
      kind: "ready",
      label: "已配置，可测试",
      tone: "info",
      detail:
        "Base URL、模型名与本机 API Key 已就绪（本机回环地址可留空 Key）。可点击「测试连接」验证；不点击就不会联网，只有提交记录、自动生成每周寄语或点击「换一句」时才会请求 AI。"
    };
  }

  private describeTestBadge(): { label: string; tone: BadgeTone } | null {
    const test = this.testState;
    if (!test) return null;
    if (test.kind === "testing") return { label: "测试中…", tone: "info" };
    if (test.kind === "ok") return { label: "连接成功", tone: "success" };
    return { label: "连接失败", tone: "danger" };
  }

  private refreshAiStatus(): void {
    const host = this.aiStatusHost;
    if (!host) return;
    host.empty();
    const status = this.computeAiStatusView();
    const badge = host.createSpan({ cls: `ncl-settings-badge is-${status.tone}` });
    badge.createSpan({ text: status.label });
    if (status.kind === "off") {
      const testBadge = this.describeTestBadge();
      if (testBadge) {
        const secondBadge = host.createSpan({
          cls: `ncl-settings-badge is-${testBadge.tone}`
        });
        secondBadge.createSpan({ text: testBadge.label });
      }
    }
    host.createSpan({
      cls: `ncl-settings-ai-status-text${status.kind === "off" ? " is-emphasis" : ""}`,
      text: status.detail
    });
  }

  private renderTestStatus(): void {
    const el = this.testStatusEl;
    if (!el) return;
    el.className = "ncl-settings-test-status";
    const test = this.testState;
    if (!test) {
      el.setText("");
      return;
    }
    el.addClass("is-visible");
    if (test.kind === "testing") el.addClass("is-testing");
    else if (test.kind === "ok") el.addClass("is-ok");
    else el.addClass("is-error");
    el.setText(test.message);
  }

  private clearTestState(): void {
    if (this.testState === null) return;
    this.aiTestToken += 1;
    this.testState = null;
    this.setTestButtonBusy(false);
    this.renderTestStatus();
  }

  private onAiConfigEdited(): void {
    this.clearTestState();
    this.refreshAiStatus();
    this.updateStylePreview();
  }

  private renderKeyStatus(): void {
    const el = this.keyStatusEl;
    if (!el) return;
    el.className = "ncl-settings-field-status ncl-settings-key-status";
    if (this.keyStatus === "loading") {
      el.addClass("is-loading");
      el.setText("正在读取本机已保存的 API Key…");
    } else if (this.keyStatus === "saving") {
      el.addClass("is-saving");
      el.setText("正在保存 API Key 到本机…");
    } else if (this.keyStatus === "saved") {
      el.addClass("is-ok");
      el.setText("已保存到本机（不会写入 data.json，也不会随 Sync 同步）。");
    } else if (this.keyStatus === "error") {
      el.addClass("is-error");
      el.setText(this.keyError || "保存 API Key 失败。");
    } else {
      el.setText("尚未填写 API Key（本机回环地址如 Ollama 可留空）。");
    }
  }

  private setTestButtonBusy(busy: boolean): void {
    const button = this.testButton;
    if (!button) return;
    button.setDisabled(busy);
    button.setButtonText(busy ? "测试中…" : "测试连接");
  }

  private async runConnectionTest(): Promise<void> {
    if (this.testState?.kind === "testing") return;
    const token = ++this.aiTestToken;
    this.testState = { kind: "testing", message: "正在连接 AI 服务…" };
    this.setTestButtonBusy(true);
    this.renderTestStatus();
    this.refreshAiStatus();
    try {
      await this.flushPending();
      const result = await this.plugin.testAiConnection();
      if (token !== this.aiTestToken) return;
      this.testState = result.ok
        ? { kind: "ok", message: result.message }
        : { kind: "error", message: result.message };
    } catch (error) {
      if (token !== this.aiTestToken) return;
      this.testState = {
        kind: "error",
        message: `连接测试失败：${error instanceof Error ? error.message : String(error)}`
      };
    } finally {
      if (token === this.aiTestToken) {
        this.setTestButtonBusy(false);
        this.renderTestStatus();
        this.refreshAiStatus();
        this.updateStylePreview();
      }
    }
  }

  private loadApiKeyForUi(): void {
    if (this.apiEdited) {
      this.apiKeyLoaded = true;
      if (this.apiInputEl) this.apiInputEl.value = this.pendingApiKey;
      if (this.secretTimer !== null) {
        this.keyStatus = "saving";
      } else if (this.keyStatus !== "error" && this.keyStatus !== "saved") {
        this.keyStatus = this.pendingApiKey.trim() ? "saved" : "idle";
      }
      this.renderKeyStatus();
      this.refreshAiStatus();
      this.updateStylePreview();
      return;
    }
    if (this.apiKeyLoaded) {
      if (this.apiInputEl) this.apiInputEl.value = this.pendingApiKey;
      this.renderKeyStatus();
      return;
    }
    this.keyStatus = "loading";
    this.renderKeyStatus();
    const generation = this.displayGeneration;
    void this.plugin
      .getApiKey()
      .then((key) => {
        if (generation !== this.displayGeneration) return;
        this.apiKeyLoaded = true;
        if (!this.apiEdited) {
          this.pendingApiKey = key;
          if (this.apiInputEl) this.apiInputEl.value = key;
          this.keyStatus = key.trim() ? "saved" : "idle";
          this.keyError = "";
        }
        this.renderKeyStatus();
        this.refreshAiStatus();
        this.updateStylePreview();
      })
      .catch(() => {
        if (generation !== this.displayGeneration) return;
        this.apiKeyLoaded = true;
        this.keyStatus = "error";
        this.keyError = "读取本机 API Key 失败；可重新填写或稍后重试。";
        this.renderKeyStatus();
        this.refreshAiStatus();
        this.updateStylePreview();
      });
  }

  private renderAiSection(containerEl: HTMLElement): void {
    new Setting(containerEl).setName("AI 总结与回顾寄语（可选）").setHeading();
    containerEl.createEl("p", {
      cls: "ncl-settings-section-lead",
      text: "AI 只是可选增强，不开启也能完整记录。开启后，提交记录时会请求变更摘要；打开回顾视图时，每个时间范围每周最多自动生成一次寄语，点击「换一句」会立即刷新。连接测试只在点击按钮时发一条极短请求。"
    });
    const settings = this.plugin.settings;
    let secretDescription =
      "API Key 保存在本机密钥存储中，不写入 data.json，也不会随仓库同步。";
    try {
      secretDescription = this.plugin.getSecretStorageDescription();
    } catch (error) {
      this.reportRenderFailure("API Key 存储说明", error);
    }

    this.aiStatusHost = containerEl.createDiv({
      cls: "ncl-settings-ai-status",
      attr: { "aria-label": "AI 总结与回顾寄语状态" }
    });

    let baseComponent: TextComponent | null = null;
    let modelComponent: TextComponent | null = null;

    const presetRow = containerEl.createDiv({
      cls: "ncl-settings-chips",
      attr: { role: "group", "aria-label": "AI 服务商预设" }
    });
    presetRow.createSpan({ cls: "ncl-settings-chips-label", text: "快速填入" });
    for (const preset of AI_PRESETS) {
      const chip = presetRow.createEl("button", {
        cls: "ncl-settings-chip",
        text: preset.label,
        attr: {
          type: "button",
          title: `${preset.baseUrl} · ${preset.model}`
        }
      });
      chip.addEventListener("click", () => {
        settings.aiBaseUrl = preset.baseUrl;
        settings.aiModel = preset.model;
        baseComponent?.setValue(preset.baseUrl);
        modelComponent?.setValue(preset.model);
        this.onAiConfigEdited();
        void this.flushSave();
      });
    }

    new Setting(containerEl)
      .setName("Base URL")
      .setDesc(
        "兼容 OpenAI Chat Completions 的服务地址，例如 https://api.openai.com/v1、https://api.deepseek.com/v1 或 http://localhost:11434/v1。"
      )
      .setClass("ncl-settings-row ncl-settings-row--wide")
      .addText((text) => {
        baseComponent = text;
        text
          .setPlaceholder("https://api.example.com/v1")
          .setValue(settings.aiBaseUrl)
          .onChange((value) => {
            settings.aiBaseUrl = value;
            this.onAiConfigEdited();
            this.scheduleSave();
          });
        text.inputEl.addClass("ncl-settings-input");
        text.inputEl.spellcheck = false;
        text.inputEl.setAttribute("aria-label", "AI Base URL");
      });

    new Setting(containerEl)
      .setName("模型名")
      .setDesc(
        "接口支持的模型 ID，例如 gpt-4o-mini、deepseek-chat、qwen2.5:7b；不同服务商模型名不同，请按实际填写。"
      )
      .setClass("ncl-settings-row ncl-settings-row--wide")
      .addText((text) => {
        modelComponent = text;
        text
          .setPlaceholder("模型名，例如 gpt-4o-mini / deepseek-chat")
          .setValue(settings.aiModel)
          .onChange((value) => {
            settings.aiModel = value;
            this.onAiConfigEdited();
            this.scheduleSave();
          });
        text.inputEl.addClass("ncl-settings-input");
        text.inputEl.spellcheck = false;
        text.inputEl.setAttribute("aria-label", "AI 模型名");
      });

    new Setting(containerEl)
      .setName("API Key")
      .setDesc(`${secretDescription} 换设备需要重新填写，不随 Sync 同步。`)
      .setClass("ncl-settings-row ncl-settings-row--wide")
      .addText((text) => {
        this.apiInputEl = text.inputEl;
        text.inputEl.type = "password";
        text.inputEl.autocomplete = "off";
        text.inputEl.spellcheck = false;
        text.inputEl.addClass("ncl-settings-input");
        text.inputEl.setAttribute("aria-label", "AI API Key");
        text.setPlaceholder("sk-...（本机回环地址如 Ollama 可留空）");
        if (this.apiEdited || this.apiKeyLoaded) {
          text.inputEl.value = this.pendingApiKey;
        }
        text.onChange((value) => {
          this.apiEdited = true;
          this.pendingApiKey = value;
          this.clearTestState();
          this.scheduleSecretSave();
          this.refreshAiStatus();
          this.updateStylePreview();
        });
      })
      .addExtraButton((button) => {
        button.setIcon("eye");
        button.setTooltip("显示 / 隐藏 API Key");
        if (button.extraSettingsEl) {
          button.extraSettingsEl.addClass("ncl-settings-eye-button");
          button.extraSettingsEl.setAttribute("aria-label", "显示或隐藏 API Key");
        }
        button.onClick(() => {
          const input = this.apiInputEl;
          if (!input) return;
          const showing = input.type === "text";
          input.type = showing ? "password" : "text";
          button.setIcon(showing ? "eye" : "eye-off");
          button.extraSettingsEl?.setAttribute(
            "aria-label",
            showing ? "显示 API Key" : "隐藏 API Key"
          );
        });
      });
    this.keyStatusEl = containerEl.createDiv({
      cls: "ncl-settings-field-status ncl-settings-key-status",
      attr: { "aria-live": "polite" }
    });
    this.safeRender("API Key 状态", () => this.renderKeyStatus());

    new Setting(containerEl)
      .setName("连接测试")
      .setDesc(
        "用当前的 Base URL、模型和 API Key 发送一条极短请求验证接口是否可用；不会发送笔记内容。"
      )
      .addButton((button) => {
        this.testButton = button;
        button.buttonEl?.addClass("ncl-settings-test-button");
        const testing = this.testState?.kind === "testing";
        button.setButtonText(testing ? "测试中…" : "测试连接");
        button.setDisabled(testing);
        button.onClick(async () => {
          await this.runConnectionTest();
        });
      });
    this.testStatusEl = containerEl.createDiv({
      cls: "ncl-settings-test-status",
      attr: { "aria-live": "polite" }
    });
    this.safeRender("连接测试状态", () => this.renderTestStatus());
    this.safeRender("AI 状态", () => this.refreshAiStatus());

    const advanced = containerEl.createEl("details", { cls: "ncl-settings-advanced" });
    const summary = advanced.createEl("summary", { cls: "ncl-settings-advanced-summary" });
    const chevron = summary.createSpan({ cls: "ncl-settings-chevron" });
    setIcon(chevron, "chevron-right");
    summary.createSpan({ text: "高级：请求超时" });
    const advancedBody = advanced.createDiv({ cls: "ncl-settings-advanced-body" });

    new Setting(advancedBody)
      .setName("请求超时（秒）")
      .setDesc(
        `AI 请求的最长等待时间，范围 ${MIN_AI_TIMEOUT_SEC}–${MAX_AI_TIMEOUT_SEC} 秒；超时后回退到本地摘要或本地寄语，不阻塞记录写入与回顾。`
      )
      .setClass("ncl-settings-row ncl-settings-row--narrow")
      .addText((text) => {
        text.inputEl.type = "number";
        text.inputEl.min = String(MIN_AI_TIMEOUT_SEC);
        text.inputEl.max = String(MAX_AI_TIMEOUT_SEC);
        text.inputEl.step = "1";
        text.inputEl.addClass("ncl-settings-input");
        text.inputEl.setAttribute("aria-label", "AI 请求超时（秒）");
        text.setValue(String(settings.aiTimeoutSec));
        text.onChange((value) => {
          const parsed = Number(value);
          if (!Number.isFinite(parsed)) return;
          settings.aiTimeoutSec = Math.min(
            MAX_AI_TIMEOUT_SEC,
            Math.max(MIN_AI_TIMEOUT_SEC, Math.round(parsed))
          );
          this.scheduleSave();
        });
        text.inputEl.addEventListener("blur", () => {
          text.inputEl.value = String(settings.aiTimeoutSec);
        });
      });

    const privacy = containerEl.createDiv({ cls: "ncl-settings-ai-note" });
    privacy.createEl("strong", { text: "隐私与回退" });
    privacy.createEl("p", {
      cls: "ncl-settings-ai-note-text",
      text: "只有在启用「AI 总结与回顾寄语」并提交记录，或回顾视图自动生成每周寄语/点击「换一句」时才会发起请求。记录摘要请求包含改动统计、笔记名与截断后的 diff 片段；回顾寄语请求仅包含所选范围的统计、笔记名与已有摘要片段，不包含笔记正文。寄语按自然周缓存到本机 local/review-motto-cache.json，不随 Sync 同步。Base URL、模型名与超时随插件设置保存在 data.json；API Key 保存在 Obsidian 的 SecretStorage（系统密钥存储），不写入 data.json、不随 Sync 同步。未配置、超时或调用失败时不会丢失记录：记录行内保留「本地回退（原因）：」标签并使用本地摘要，回顾寄语显示本地生成文案。"
    });
  }

  private renderDataStatus(): void {
    const host = this.dataStatusHost;
    if (!host) return;
    host.empty();
    let snapshot: StatusSnapshot = { pendingNotes: 0, pendingCharacters: 0, conflict: null };
    try {
      snapshot = this.plugin.getPendingStatus();
    } catch (error) {
      this.reportRenderFailure("数据状态", error);
    }
    const hasConflict = Boolean(snapshot.conflict && snapshot.pendingNotes > 0);

    const head = host.createDiv({ cls: "ncl-settings-data-head" });
    const titleWrap = head.createDiv({ cls: "ncl-settings-data-title-wrap" });
    const titleIcon = titleWrap.createSpan({ cls: "ncl-settings-data-title-icon" });
    setIcon(titleIcon, "database");
    titleWrap.createSpan({ cls: "ncl-settings-data-title", text: "本机待记录" });
    const badge = head.createSpan({
      cls: `ncl-settings-badge ${
        hasConflict ? "is-danger" : snapshot.pendingNotes > 0 ? "is-warning" : "is-success"
      }`
    });
    badge.setText(
      hasConflict
        ? `有冲突 · ${snapshot.pendingNotes} 篇`
        : snapshot.pendingNotes > 0
          ? `${snapshot.pendingNotes} 篇待记录`
          : "全部已记录"
    );

    const rows = host.createDiv({ cls: "ncl-settings-data-rows" });
    const addRow = (
      label: string,
      value: string,
      options: { code?: boolean; tone?: "normal" | "error" } = {}
    ): void => {
      const row = rows.createDiv({ cls: "ncl-settings-data-row" });
      row.createSpan({ cls: "ncl-settings-data-label", text: label });
      const valueCls = [
        options.code ? "ncl-settings-data-code" : "ncl-settings-data-value",
        options.tone === "error" ? "is-error" : ""
      ]
        .filter(Boolean)
        .join(" ");
      if (options.code) {
        row.createEl("code", { cls: valueCls, text: value });
      } else {
        row.createSpan({ cls: valueCls, text: value });
      }
    };
    addRow(
      "待记录变更",
      snapshot.pendingNotes > 0
        ? `${snapshot.pendingNotes} 篇笔记，净变化约 ${snapshot.pendingCharacters} 字`
        : "暂无待记录变更"
    );
    addRow("本地隐藏目录（仅本机）", this.plugin.getLocalDirectory(), { code: true });

    let pendingNotes: ReturnType<NoteChangeLedgerPlugin["service"]["getPendingSnapshot"]> = [];
    try {
      pendingNotes = this.plugin.service
        .getPendingSnapshot()
        .filter((note) => note.segments.some((segment) => segment.steps.length > 0))
        .slice()
        .sort((a, b) => a.sourcePath.localeCompare(b.sourcePath));
    } catch (error) {
      this.reportRenderFailure("待记录列表", error);
    }
    if (pendingNotes.length > 0) {
      const details = host.createEl("details", { cls: "ncl-settings-data-pending" });
      details.createEl("summary", {
        cls: "ncl-settings-data-pending-summary",
        text: `查看待记录的 ${pendingNotes.length} 篇笔记`
      });
      const list = details.createEl("ul", { cls: "ncl-settings-data-pending-list" });
      for (const note of pendingNotes.slice(0, 5)) {
        list.createEl("li", { text: note.sourcePath });
      }
      if (pendingNotes.length > 5) {
        list.createEl("li", {
          cls: "is-more",
          text: `…以及另外 ${pendingNotes.length - 5} 篇`
        });
      }
    }

    if (hasConflict && snapshot.conflict) {
      const conflictRow = host.createDiv({ cls: "ncl-settings-data-conflict" });
      const conflictIcon = conflictRow.createSpan({
        cls: "ncl-settings-data-conflict-icon"
      });
      setIcon(conflictIcon, "alert-triangle");
      const conflictBody = conflictRow.createDiv({
        cls: "ncl-settings-data-conflict-body"
      });
      conflictBody.createDiv({
        cls: "ncl-settings-data-conflict-title",
        text: "存在待处理的记录月片同步冲突"
      });
      conflictBody.createDiv({
        cls: "ncl-settings-data-conflict-text",
        text: `${snapshot.conflict.message} 待记录仍保留在本机，请选择追加到最新笔记或另存为副本。`
      });
      this.createActionButton(
        conflictRow,
        "立即处理冲突",
        () => this.plugin.openConflictModal(),
        { variant: "warning", className: "ncl-settings-btn-compact" }
      );
    }
  }

  private updateClearButtonState(): void {
    const button = this.clearButton;
    if (!button) return;
    const disabled = this.plugin.getPendingStatus().pendingNotes === 0;
    button.disabled = disabled;
    button.setAttribute("aria-disabled", disabled ? "true" : "false");
    button.title = disabled
      ? "当前没有待记录变更"
      : "清空隐藏目录里的本地待记录 diff（不可恢复）";
  }

  private refreshDataView(): void {
    this.renderDataStatus();
    this.updateClearButtonState();
    this.renderOverview();
    this.refreshAutoInfo();
  }

  private renderDataSection(containerEl: HTMLElement): void {
    new Setting(containerEl).setName("数据与多端同步").setHeading();
    containerEl.createEl("p", {
      cls: "ncl-settings-section-lead",
      text: "待记录只保存在本机，记录后才会写入当月压缩同步月片；同步月片与设置可以随 Obsidian Sync 同步。"
    });

    const card = containerEl.createDiv({ cls: "ncl-settings-data-card" });
    this.dataStatusHost = card.createDiv({ cls: "ncl-settings-data-status" });
    this.safeRender("数据状态", () => this.renderDataStatus());

    const actions = card.createDiv({ cls: "ncl-settings-data-actions" });
    this.createActionButton(
      actions,
      "打开记录面板",
      () => this.invokePluginAction("openRecordPanel"),
      { variant: "primary" }
    );
    this.createActionButton(
      actions,
      "打开回顾",
      () => this.invokePluginAction("openReviewView"),
      { variant: "secondary" }
    );
    this.createActionButton(actions, "刷新状态", () => this.refreshDataView(), {
      variant: "secondary",
      icon: "refresh-cw"
    });
    this.clearButton = this.createActionButton(
      actions,
      "清空待记录…",
      () => this.plugin.confirmDiscardPending(),
      { variant: "warning", icon: "trash-2" }
    );
    this.safeRender("清空按钮状态", () => this.updateClearButtonState());

    const sync = containerEl.createDiv({ cls: "ncl-settings-sync" });
    sync.createEl("p", {
      cls: "ncl-settings-sync-lead",
      text: "官方 Obsidian Sync 可同步压缩记录月片（YYYY-MM.ncl.json.gz）与 data.json 中的设置（需开启社区插件同步）；待记录 diff 与 API Key 只留在各自设备。"
    });
    const details = sync.createEl("details", {
      cls: "ncl-settings-advanced ncl-settings-sync-details"
    });
    const summary = details.createEl("summary", { cls: "ncl-settings-advanced-summary" });
    const chevron = summary.createSpan({ cls: "ncl-settings-chevron" });
    setIcon(chevron, "chevron-right");
    summary.createSpan({ text: "查看同步边界、冲突副本与单文件限制" });
    const body = details.createDiv({
      cls: "ncl-settings-advanced-body ncl-settings-sync-body"
    });
    const list = body.createEl("ul", { cls: "ncl-settings-sync-list" });
    const addItem = (text: string): void => {
      list.createEl("li", { text });
    };
    addItem(
      "官方 Obsidian Sync 只同步插件目录顶层的四个文件：manifest.json、main.js、styles.css、data.json（需在各设备的 Sync 设置中开启「已安装的社区插件」），以及仓库里的普通笔记。data.json 只保存跨设备共享的设置，不保存待记录、回顾缓存或设备临时状态。"
    );
    addItem(
      "local/ 子目录（pending、targets、runtime、rename-patches、review-motto-cache）与点文件不会被 Sync 同步：待记录 diff 只留在当前设备，未记录前其他设备看不到。"
    );
    addItem(
      "API Key 按设备保存在 Obsidian 的 SecretStorage（系统密钥存储），不写入 data.json、不随 Sync 同步；每台设备需要分别填写，插件不会借用其他设备的 Key。未填写且非本机回环地址时按「本地回退（未配置 AI）」处理。"
    );
    addItem(
      "Markdown 笔记冲突由 Sync 按各设备设置自动合并，或生成 <原名>.sync-conflict-* 冲突文件；插件写入前会校验目标指纹，遇到冲突时保留待记录，并在你选择后另存为 *.冲突副本-* 副本。插件对这两类副本只读保留，不会自动删除或改写。"
    );
    addItem(
      "单个同步文件受订阅档位限制：Standard 5 MB / Plus 200 MB。记录按月压缩为 YYYY-MM.ncl.json.gz；单月文件接近上限时（约超过 4 MB）建议先导出归档，再手动整理已有记录，避免单个同步文件过大。"
    );
    addItem(
      `不要同时使用 Syncthing、OneDrive、iCloud、Git 等第三方同步工具同步同一仓库或插件目录，否则可能产生重复或损坏文件；如必须使用，请自行忽略 ${this.app.vault.configDir}/plugins/${this.plugin.manifest.id}/local/。`
    );
    body.createEl("p", {
      cls: "ncl-settings-sync-source",
      text: "同步规则以 Obsidian 官方说明为准；更完整的多端说明见使用手册（docs/guide.md）。"
    });
  }

  private renderFooter(containerEl: HTMLElement): void {
    containerEl.createEl("p", {
      cls: "ncl-settings-footer",
      text: "快捷入口：左侧历史图标与状态栏可打开记录面板；命令面板提供「记录全部待记录变更到周期笔记」「仅记录当前笔记的变更」「处理周期记录笔记的同步冲突」「清空本地待记录变更（不可恢复）」「导出记录为 Markdown」「打开记录面板」「打开回顾」等命令。"
    });
  }
}
