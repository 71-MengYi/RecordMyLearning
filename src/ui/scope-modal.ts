import { Modal, setIcon, type App } from "obsidian";
import {
  buildExtensionScopeEntries,
  buildExtensionScopeSelection,
  countExtensionScope,
  countScopeDescendants,
  isLikelyBinaryExtension,
  summarizeExcludedFolders,
  type ExtensionScopeEntry,
  type ScopeFolderNode,
  type ScopeSelection,
  type ScopeTreeNode,
  type ScopeVaultSnapshot
} from "../core/scope";
import { isAutoExcludedPath } from "../core/paths";
import { normalizeExcludedFolders, type LedgerSettings } from "../settings-model";

export type ScopeTab = "extensions" | "folders";

export interface RecordScopeModalOptions {
  snapshot: ScopeVaultSnapshot;
  settings: LedgerSettings;
  initialTab?: ScopeTab;
  onSave: (selection: ScopeSelection) => Promise<void> | void;
}

const IMAGE_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".bmp",
  ".svg",
  ".avif",
  ".ico"
]);

let domIdSeq = 0;

function nextDomId(prefix: string): string {
  domIdSeq += 1;
  return `${prefix}-${domIdSeq}`;
}

function setDecorativeIcon(parent: HTMLElement, name: string): void {
  try {
    setIcon(parent, name);
  } catch {
    // Icons are decorative; adjacent text always carries meaning.
  }
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) return error.message.trim();
  return typeof error === "string" && error.trim() ? error.trim() : "未知错误";
}

export class RecordScopeModal extends Modal {
  private readonly options: RecordScopeModalOptions;
  private readonly extensionEntries: ExtensionScopeEntry[];
  private readonly includedState = new Map<string, boolean>();
  private readonly draftExcludedFolders: Set<string>;
  private readonly expandedFolders = new Set<string>();
  private readonly folderMeta = new Map<
    string,
    { node: ScopeFolderNode; ancestors: ScopeFolderNode[] }
  >();

  private activeTab: ScopeTab;
  private searchQuery = "";
  private saving = false;

  private rootEl!: HTMLElement;
  private tabExt!: HTMLButtonElement;
  private tabFolders!: HTMLButtonElement;
  private tabExtChip!: HTMLElement;
  private tabFolderChip!: HTMLElement;
  private panelExt!: HTMLElement;
  private panelFolders!: HTMLElement;
  private extTotalInline!: HTMLElement;
  private extMeta!: HTMLElement;
  private chipsEl!: HTMLElement;
  private extEmptyEl!: HTMLElement;
  private extTipEl!: HTMLElement;
  private searchInput!: HTMLInputElement;
  private searchClear!: HTMLButtonElement;
  private treeEl!: HTMLElement;
  private footerSummary!: HTMLElement;
  private errorEl!: HTMLElement;
  private saveBtn!: HTMLButtonElement;
  private cancelBtn!: HTMLButtonElement;
  private closeBtn!: HTMLButtonElement;

  constructor(app: App, options: RecordScopeModalOptions) {
    super(app);
    this.options = options;
    this.activeTab = options.initialTab ?? "extensions";
    this.extensionEntries = buildExtensionScopeEntries(options.snapshot.extensions, options.settings);
    for (const entry of this.extensionEntries) {
      this.includedState.set(entry.extension, entry.included);
    }
    this.draftExcludedFolders = new Set(
      normalizeExcludedFolders(options.settings.excludedFolders)
    );
    this.indexFolderTree(options.snapshot.tree, []);
  }

  onOpen(): void {
    this.modalEl.addClass("ncl-scope-modal", "ncl-scope");
    this.modalEl.setAttr("role", "dialog");
    this.modalEl.setAttr("aria-modal", "true");
    this.buildView();
  }

  onClose(): void {
    this.saving = false;
    this.modalEl.removeAttribute("aria-busy");
    this.contentEl.empty();
    this.modalEl.removeClass("ncl-scope-modal", "ncl-scope");
  }

  private indexFolderTree(nodes: readonly ScopeTreeNode[], ancestors: ScopeFolderNode[]): void {
    for (const node of nodes) {
      if (node.kind !== "folder") continue;
      this.folderMeta.set(node.path, { node, ancestors });
      this.indexFolderTree(node.children, ancestors.concat(node));
    }
  }

  private buildView(): void {
    this.contentEl.empty();
    this.modalEl.removeAttribute("aria-busy");
    const root = this.contentEl.createDiv({ cls: "ncl-scope-root" });
    this.rootEl = root;

    const titleId = nextDomId("ncl-scope-title");
    const descId = nextDomId("ncl-scope-desc");
    const head = root.createDiv({ cls: "ncl-scope-head" });
    const headLeft = head.createDiv({ cls: "ncl-scope-head-left" });
    const mark = headLeft.createDiv({ cls: "ncl-scope-mark" });
    mark.setAttr("aria-hidden", "true");
    setDecorativeIcon(mark, "filter");
    const headText = headLeft.createDiv({ cls: "ncl-scope-head-text" });
    const title = headText.createEl("h2", { cls: "ncl-scope-title", text: "记录范围" });
    title.id = titleId;
    const desc = headText.createEl("p", {
      cls: "ncl-scope-desc",
      text: "决定哪些内容进入变更记录"
    });
    desc.id = descId;
    this.modalEl.setAttr("aria-labelledby", titleId);
    this.modalEl.setAttr("aria-describedby", descId);

    this.closeBtn = head.createEl("button", {
      cls: "ncl-scope-icon-btn",
      attr: {
        type: "button",
        "aria-label": "关闭选择器",
        title: "关闭（不保存）"
      }
    });
    setDecorativeIcon(this.closeBtn, "x");
    this.closeBtn.addEventListener("click", () => {
      if (!this.saving) this.close();
    });

    const tabs = root.createDiv({
      cls: "ncl-scope-tabs",
      attr: { role: "tablist", "aria-label": "选择范围类型" }
    });
    const extTabId = nextDomId("ncl-scope-tab-extensions");
    const folderTabId = nextDomId("ncl-scope-tab-folders");
    const extPanelId = nextDomId("ncl-scope-panel-extensions");
    const folderPanelId = nextDomId("ncl-scope-panel-folders");

    this.tabExt = tabs.createEl("button", {
      cls: "ncl-scope-tab",
      attr: {
        type: "button",
        role: "tab",
        id: extTabId,
        "aria-controls": extPanelId
      }
    });
    const extTabIcon = this.tabExt.createSpan({ cls: "ncl-scope-tab-icon" });
    setDecorativeIcon(extTabIcon, "code");
    this.tabExt.createSpan({ cls: "ncl-scope-tab-label", text: "拓展名" });
    this.tabExtChip = this.tabExt.createSpan({ cls: "ncl-scope-tab-chip" });
    this.tabExt.addEventListener("click", () => this.setActiveTab("extensions"));
    this.tabExt.addEventListener("keydown", (event) => this.onTabKeydown(event, "extensions"));

    this.tabFolders = tabs.createEl("button", {
      cls: "ncl-scope-tab",
      attr: {
        type: "button",
        role: "tab",
        id: folderTabId,
        "aria-controls": folderPanelId
      }
    });
    const folderTabIcon = this.tabFolders.createSpan({ cls: "ncl-scope-tab-icon" });
    setDecorativeIcon(folderTabIcon, "folder");
    this.tabFolders.createSpan({ cls: "ncl-scope-tab-label", text: "文件夹" });
    this.tabFolderChip = this.tabFolders.createSpan({ cls: "ncl-scope-tab-chip" });
    this.tabFolders.addEventListener("click", () => this.setActiveTab("folders"));
    this.tabFolders.addEventListener("keydown", (event) => this.onTabKeydown(event, "folders"));

    const body = root.createDiv({ cls: "ncl-scope-body" });
    this.buildExtensionPanel(body, extPanelId, extTabId);
    this.buildFolderPanel(body, folderPanelId, folderTabId);

    this.errorEl = root.createDiv({
      cls: "ncl-scope-error",
      attr: { role: "alert", "aria-live": "assertive" }
    });
    this.errorEl.hidden = true;

    const foot = root.createDiv({ cls: "ncl-scope-foot" });
    this.footerSummary = foot.createDiv({
      cls: "ncl-scope-summary",
      attr: { "aria-live": "polite" }
    });
    const actions = foot.createDiv({ cls: "ncl-scope-actions" });
    this.cancelBtn = actions.createEl("button", {
      cls: "ncl-scope-btn is-secondary",
      text: "取消",
      attr: { type: "button" }
    });
    this.cancelBtn.addEventListener("click", () => {
      if (!this.saving) this.close();
    });
    this.saveBtn = actions.createEl("button", {
      cls: "ncl-scope-btn is-primary",
      text: "保存",
      attr: { type: "button" }
    });
    this.saveBtn.addEventListener("click", () => {
      void this.handleSave();
    });

    this.applyTabState();
    this.renderTabs();
    this.renderExtensionPanel();
    this.renderFolderPanel();
    this.renderFooter();
  }

  private buildExtensionPanel(parent: HTMLElement, panelId: string, tabId: string): void {
    const panel = parent.createEl("section", {
      cls: "ncl-scope-panel is-extensions",
      attr: { role: "tabpanel", id: panelId, "aria-labelledby": tabId }
    });
    this.panelExt = panel;

    const banner = panel.createDiv({ cls: "ncl-scope-banner" });
    const bannerIcon = banner.createSpan({ cls: "ncl-scope-banner-icon" });
    setDecorativeIcon(bannerIcon, "info");
    const bannerText = banner.createEl("p");
    const bannerStrong = bannerText.createEl("strong");
    bannerStrong.appendText("当前仓库里有 ");
    this.extTotalInline = bannerStrong.createSpan({ cls: "ncl-scope-strong-num" });
    bannerStrong.appendText(" 种文件拓展名。");
    bannerText.appendText(
      "像 .mtn.md、.excalidraw.md 这样的复合拓展名会单独列出，并先沿用 .md 的包含状态；" +
        "单击胶囊在绿色「包含」与红色「排除」之间切换，新出现的其它拓展名默认排除，文件按文本内容记录。"
    );

    const toolbar = panel.createDiv({ cls: "ncl-scope-ext-toolbar" });
    const legend = toolbar.createDiv({ cls: "ncl-scope-legend" });
    legend.setAttr("aria-label", "图例");
    this.createLegendItem(legend, "include", "包含", "会进入记录");
    this.createLegendItem(legend, "exclude", "排除", "不进入记录");
    legend.createSpan({ cls: "ncl-scope-legend-hint", text: "单击胶囊切换" });

    const search = toolbar.createDiv({ cls: "ncl-scope-search" });
    const searchIcon = search.createSpan({ cls: "ncl-scope-search-icon" });
    setDecorativeIcon(searchIcon, "search");
    this.searchInput = search.createEl("input", {
      cls: "ncl-scope-search-input",
      attr: {
        type: "search",
        placeholder: "搜索拓展名…",
        autocomplete: "off",
        spellcheck: "false",
        "aria-label": "搜索拓展名"
      }
    });
    this.searchInput.addEventListener("input", () => {
      this.searchQuery = this.searchInput.value;
      this.renderExtensionPanel();
    });
    this.searchInput.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && (this.searchInput.value || this.searchQuery)) {
        event.preventDefault();
        event.stopPropagation();
        this.searchQuery = "";
        this.searchInput.value = "";
        this.renderExtensionPanel();
        this.searchInput.focus();
      }
    });
    this.searchClear = search.createEl("button", {
      cls: "ncl-scope-search-clear",
      attr: { type: "button", "aria-label": "清空搜索", title: "清空搜索" }
    });
    setDecorativeIcon(this.searchClear, "x");
    this.searchClear.addEventListener("click", () => {
      this.searchQuery = "";
      this.searchInput.value = "";
      this.renderExtensionPanel();
      this.searchInput.focus();
    });

    const sectionLine = panel.createDiv({ cls: "ncl-scope-section-line" });
    sectionLine.createSpan({ cls: "ncl-scope-section-label", text: "全部拓展名" });
    this.extMeta = sectionLine.createSpan({ cls: "ncl-scope-section-meta" });

    this.chipsEl = panel.createDiv({
      cls: "ncl-scope-chips",
      attr: { role: "group", "aria-label": "仓库拓展名列表，单击切换包含或排除" }
    });

    this.extEmptyEl = panel.createDiv({ cls: "ncl-scope-empty" });
    const emptyIcon = this.extEmptyEl.createSpan({ cls: "ncl-scope-empty-icon" });
    setDecorativeIcon(emptyIcon, "search");
    this.extEmptyEl.createEl("strong", { text: "没有找到匹配的拓展名" });
    this.extEmptyEl.createSpan({ text: "换个更短的关键词，或清空搜索查看全部。" });
    this.extEmptyEl.hidden = true;

    this.extTipEl = panel.createEl("p", { cls: "ncl-scope-tip" });
  }

  private buildFolderPanel(parent: HTMLElement, panelId: string, tabId: string): void {
    const panel = parent.createEl("section", {
      cls: "ncl-scope-panel is-folders",
      attr: { role: "tabpanel", id: panelId, "aria-labelledby": tabId }
    });
    this.panelFolders = panel;

    const banner = panel.createDiv({ cls: "ncl-scope-banner" });
    const bannerIcon = banner.createSpan({ cls: "ncl-scope-banner-icon" });
    setDecorativeIcon(bannerIcon, "info");
    const bannerText = banner.createEl("p");
    bannerText.createEl("strong", { text: "文件夹默认全部包含。" });
    bannerText.appendText(
      "记录根目录始终自动排除。把鼠标移到文件夹行上，行尾才会出现红色「排除」胶囊；排除父文件夹后，其下子项全部变淡并继承。"
    );

    const toolbar = panel.createDiv({ cls: "ncl-scope-tree-toolbar" });
    const legend = toolbar.createDiv({ cls: "ncl-scope-legend" });
    legend.setAttr("aria-label", "文件夹状态图例");
    this.createLegendItem(legend, "include", "未排除", "默认包含");
    this.createLegendItem(legend, "exclude", "已排除", "子项继承");
    const tools = toolbar.createDiv({ cls: "ncl-scope-tree-tools" });
    const expandAll = tools.createEl("button", {
      cls: "ncl-scope-text-btn",
      text: "全部展开",
      attr: { type: "button" }
    });
    expandAll.addEventListener("click", () => {
      for (const path of this.folderMeta.keys()) this.expandedFolders.add(path);
      this.renderFolderPanel();
    });
    tools.createSpan({ cls: "ncl-scope-dot-sep", text: "·" });
    const collapseAll = tools.createEl("button", {
      cls: "ncl-scope-text-btn",
      text: "全部收起",
      attr: { type: "button" }
    });
    collapseAll.addEventListener("click", () => {
      this.expandedFolders.clear();
      this.renderFolderPanel();
    });

    this.treeEl = panel.createDiv({
      cls: "ncl-scope-tree",
      attr: { role: "tree", "aria-label": "仓库文件夹树" }
    });
    const tip = panel.createEl("p", { cls: "ncl-scope-tip" });
    const tipIcon = tip.createSpan({ cls: "ncl-scope-tip-icon" });
    setDecorativeIcon(tipIcon, "info");
    tip.createSpan({
      text: "单击文件夹行只会展开或收起；排除操作只发生在行尾的红色胶囊上，不会误触展开。"
    });
  }

  private createLegendItem(
    parent: HTMLElement,
    dotKind: "include" | "exclude",
    label: string,
    hint: string
  ): void {
    const item = parent.createSpan({ cls: "ncl-scope-legend-item" });
    const dot = item.createSpan({ cls: `ncl-scope-legend-dot is-${dotKind}` });
    dot.setAttr("aria-hidden", "true");
    item.createSpan({ text: label });
    item.createEl("small", { text: hint });
  }

  private onTabKeydown(event: KeyboardEvent, current: ScopeTab): void {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const next: ScopeTab = current === "extensions" ? "folders" : "extensions";
    this.setActiveTab(next);
    (next === "extensions" ? this.tabExt : this.tabFolders).focus();
  }

  private setActiveTab(tab: ScopeTab): void {
    if (this.activeTab === tab) return;
    this.activeTab = tab;
    this.applyTabState();
    this.renderTabs();
    this.renderExtensionPanel();
    this.renderFolderPanel();
    this.renderFooter();
  }

  private applyTabState(): void {
    const isExt = this.activeTab === "extensions";
    this.rootEl.toggleClass("is-tab-extensions", isExt);
    this.tabExt.toggleClass("is-active", isExt);
    this.tabExt.setAttr("aria-selected", String(isExt));
    this.tabExt.tabIndex = isExt ? 0 : -1;
    this.tabFolders.toggleClass("is-active", !isExt);
    this.tabFolders.setAttr("aria-selected", String(!isExt));
    this.tabFolders.tabIndex = isExt ? -1 : 0;
    this.panelExt.hidden = !isExt;
    this.panelFolders.hidden = isExt;
  }

  private renderTabs(): void {
    this.tabExtChip.setText(String(this.extensionEntries.length));
    const stats = summarizeExcludedFolders(
      [...this.draftExcludedFolders],
      this.options.snapshot.tree
    );
    this.tabFolderChip.setText(stats.roots.length > 0 ? `${stats.roots.length} 排除` : "0");
    this.tabFolderChip.toggleClass("is-alert", stats.roots.length > 0);
    this.tabFolderChip.setAttr(
      "title",
      stats.roots.length > 0
        ? `已排除 ${stats.roots.length} 个文件夹`
        : "未排除任何文件夹"
    );
  }

  private extensionIncluded(extension: string): boolean {
    if (this.includedState.has(extension)) return Boolean(this.includedState.get(extension));
    return this.extensionEntries.some(
      (entry) => entry.extension === extension && entry.included
    );
  }

  private renderExtensionPanel(focusExtension?: string): void {
    const entries = this.extensionEntries;
    const presentCount = entries.filter((entry) => entry.count > 0).length;
    const missingCount = entries.filter((entry) => entry.count === 0).length;
    this.extTotalInline.setText(String(presentCount));

    const rawQuery = this.searchQuery;
    const query = rawQuery.trim().toLowerCase();
    const visible = entries.filter(
      (entry) => !query || entry.extension.toLowerCase().includes(query)
    );
    if (query) {
      this.extMeta.setText(`匹配 ${visible.length} / ${entries.length} 种`);
    } else if (missingCount > 0) {
      this.extMeta.setText(`共 ${entries.length} 种 · ${missingCount} 种当前无文件`);
    } else {
      this.extMeta.setText(`共 ${entries.length} 种`);
    }
    if (this.searchInput.value !== rawQuery) this.searchInput.value = rawQuery;
    this.searchClear.hidden = rawQuery.length === 0;

    this.chipsEl.empty();
    for (const entry of visible) {
      const included = this.extensionIncluded(entry.extension);
      const classes = ["ncl-scope-chip", included ? "is-include" : "is-exclude"];
      if (entry.count === 0) classes.push("is-orphan");
      if (entry.isNew) classes.push("is-new");
      const chip = this.chipsEl.createEl("button", {
        cls: classes.join(" "),
        attr: {
          type: "button",
          "aria-pressed": String(included),
          "aria-label":
            `${entry.extension}：${included ? "已包含" : "已排除"}，当前仓库 ` +
            `${entry.count} 个文件；单击切换为${included ? "排除" : "包含"}`,
          title:
            `${entry.extension} · 当前仓库 ${entry.count} 个文件\n` +
            `单击切换为「${included ? "排除" : "包含"}」` +
            (entry.count === 0 ? "\n已保存的设置仍会保留" : "") +
            (isLikelyBinaryExtension(entry.extension) ? "\n二进制文件不会产生文本差异" : "")
        }
      });
      chip.dataset.extension = entry.extension;
      const icon = chip.createSpan({ cls: "ncl-scope-chip-icon" });
      icon.setAttr("aria-hidden", "true");
      setDecorativeIcon(icon, included ? "check" : "minus");
      chip.createSpan({ cls: "ncl-scope-chip-label", text: entry.extension });
      chip.createSpan({ cls: "ncl-scope-chip-count", text: String(entry.count) });
      if (entry.isNew) chip.createSpan({ cls: "ncl-scope-chip-new", text: "新" });
      chip.addEventListener("click", () => this.toggleExtension(entry.extension));
    }
    this.chipsEl.hidden = visible.length === 0;
    this.extEmptyEl.hidden = visible.length > 0;

    this.extTipEl.empty();
    const tipIcon = this.extTipEl.createSpan({ cls: "ncl-scope-tip-icon" });
    setDecorativeIcon(tipIcon, "info");
    this.extTipEl.createSpan({
      text:
        missingCount > 0
          ? `有 ${missingCount} 种拓展名在仓库里已没有对应文件，但胶囊与已保存的选择仍然保留。`
          : "已保存的选择会一直保留；即使某种拓展名的文件之后全部被删除，它的胶囊也不会消失。"
    });

    if (focusExtension) {
      const target = Array.from(
        this.chipsEl.querySelectorAll<HTMLButtonElement>("button.ncl-scope-chip")
      ).find((chip) => chip.dataset.extension === focusExtension);
      if (target) target.focus({ preventScroll: true });
    }
  }

  private toggleExtension(extension: string): void {
    this.includedState.set(extension, !this.extensionIncluded(extension));
    this.renderExtensionPanel(extension);
    this.renderTabs();
    this.renderFooter();
  }

  private isFolderAutoExcluded(path: string): boolean {
    return isAutoExcludedPath(path, this.options.settings, this.app.vault.configDir);
  }

  private isFolderInheritedExcluded(path: string): boolean {
    const meta = this.folderMeta.get(path);
    if (!meta) return false;
    return meta.ancestors.some(
      (ancestor) =>
        this.draftExcludedFolders.has(ancestor.path) ||
        this.isFolderAutoExcluded(ancestor.path)
    );
  }

  private renderFolderPanel(focus?: { folderPath?: string; pillPath?: string }): void {
    const previousScrollTop = this.treeEl.scrollTop;
    this.treeEl.empty();
    const renderNodes = (
      nodes: readonly ScopeTreeNode[],
      depth: number,
      inherited: boolean,
      ancestors: ScopeFolderNode[]
    ): void => {
      for (const node of nodes) {
        if (node.kind === "file") {
          const row = this.treeEl.createDiv({
            cls: "ncl-scope-tree-row is-file" + (inherited ? " is-inherited" : "")
          });
          row.style.setProperty("--ncl-depth", String(depth));
          row.setAttr("role", "treeitem");
          row.setAttr("aria-level", String(depth + 1));
          row.setAttr("aria-selected", "false");
          const chevron = row.createSpan({ cls: "ncl-scope-tree-chevron is-placeholder" });
          chevron.setAttr("aria-hidden", "true");
          setDecorativeIcon(chevron, "chevron-right");
          const icon = row.createSpan({ cls: "ncl-scope-tree-icon" });
          icon.setAttr("aria-hidden", "true");
          setDecorativeIcon(icon, IMAGE_EXTENSIONS.has(node.extension) ? "image" : "file-text");
          row.createSpan({ cls: "ncl-scope-tree-name", text: node.name });
          continue;
        }

        const selfAuto = !inherited && this.isFolderAutoExcluded(node.path);
        const selfExcluded = !selfAuto && this.draftExcludedFolders.has(node.path);
        const effectiveExcluded = inherited || selfAuto || selfExcluded;
        const hasChildren = node.children.length > 0;
        const expanded = hasChildren && this.expandedFolders.has(node.path);
        const classes = ["ncl-scope-tree-row", "is-folder"];
        if (expanded) classes.push("is-expanded");
        if (inherited) classes.push("is-inherited");
        else if (effectiveExcluded) classes.push("is-excluded");
        const row = this.treeEl.createDiv({ cls: classes.join(" ") });
        row.style.setProperty("--ncl-depth", String(depth));
        row.dataset.folderPath = node.path;
        row.setAttr("role", "treeitem");
        row.setAttr("aria-level", String(depth + 1));
        row.setAttr("aria-expanded", String(expanded));
        row.setAttr("aria-selected", "false");
        row.tabIndex = hasChildren ? 0 : -1;

        const chevron = row.createSpan({
          cls: "ncl-scope-tree-chevron" + (hasChildren ? "" : " is-placeholder")
        });
        chevron.setAttr("aria-hidden", "true");
        setDecorativeIcon(chevron, "chevron-right");
        const icon = row.createSpan({ cls: "ncl-scope-tree-icon" });
        icon.setAttr("aria-hidden", "true");
        setDecorativeIcon(icon, "folder");
        row.createSpan({ cls: "ncl-scope-tree-name", text: node.name });

        if (effectiveExcluded && !inherited) {
          const descendants = countScopeDescendants(node);
          if (descendants > 0) {
            row.createSpan({
              cls: "ncl-scope-tree-meta",
              text: `${descendants} 项继承`
            });
          }
        }

        const end = row.createSpan({ cls: "ncl-scope-tree-end" });
        const pathLabel = ancestors.concat(node).map((item) => item.name).join(" / ");
        if (!inherited) {
          if (selfAuto) {
            const badge = end.createSpan({
              cls: "ncl-scope-folder-pill is-auto",
              text: "自动排除"
            });
            badge.title = "记录根目录始终自动排除，其下内容同样不记录";
          } else {
            const pill = end.createEl("button", {
              cls: "ncl-scope-folder-pill" + (selfExcluded ? " is-persistent" : ""),
              attr: {
                type: "button",
                "aria-label":
                  (selfExcluded ? "取消排除文件夹 " : "排除文件夹 ") + pathLabel,
                title: selfExcluded
                  ? "点击取消排除；子项恢复各自原有的选择"
                  : "排除此文件夹，其下所有子文件夹与文件一并生效"
              }
            });
            pill.dataset.folderPath = node.path;
            const pillIcon = pill.createSpan({ cls: "ncl-scope-folder-pill-icon" });
            pillIcon.setAttr("aria-hidden", "true");
            setDecorativeIcon(pillIcon, "minus");
            pill.createSpan({
              cls: "ncl-scope-folder-pill-label",
              text: selfExcluded ? "已排除" : "排除"
            });
            pill.addEventListener("click", (event) => {
              event.stopPropagation();
              this.toggleFolderExclusion(node.path);
            });
            pill.addEventListener("keydown", (event) => {
              if (event.key === "Enter" || event.key === " ") event.stopPropagation();
            });
          }
        }

        if (hasChildren) {
          row.addEventListener("click", (event) => {
            const target = event.target as HTMLElement | null;
            if (target && target.closest(".ncl-scope-folder-pill")) return;
            this.toggleFolderExpanded(node.path);
          });
          row.addEventListener("keydown", (event) => {
            if (event.target !== row) return;
            if (event.key !== "Enter" && event.key !== " ") return;
            event.preventDefault();
            this.toggleFolderExpanded(node.path);
          });
        }

        if (expanded) {
          renderNodes(node.children, depth + 1, effectiveExcluded, ancestors.concat(node));
        }
      }
    };

    renderNodes(this.options.snapshot.tree, 0, false, []);
    this.treeEl.scrollTop = previousScrollTop;

    if (focus?.pillPath) {
      const pill = Array.from(
        this.treeEl.querySelectorAll<HTMLButtonElement>("button.ncl-scope-folder-pill")
      ).find((button) => button.dataset.folderPath === focus.pillPath);
      if (pill) pill.focus({ preventScroll: true });
    } else if (focus?.folderPath) {
      const row = Array.from(
        this.treeEl.querySelectorAll<HTMLElement>(".ncl-scope-tree-row.is-folder")
      ).find((candidate) => candidate.dataset.folderPath === focus.folderPath);
      if (row) row.focus({ preventScroll: true });
    }
  }

  private toggleFolderExpanded(path: string): void {
    const meta = this.folderMeta.get(path);
    if (!meta || meta.node.children.length === 0) return;
    if (this.expandedFolders.has(path)) this.expandedFolders.delete(path);
    else this.expandedFolders.add(path);
    this.renderFolderPanel({ folderPath: path });
  }

  private toggleFolderExclusion(path: string): void {
    const meta = this.folderMeta.get(path);
    if (!meta || this.isFolderAutoExcluded(path)) return;
    if (this.isFolderInheritedExcluded(path)) return;
    if (this.draftExcludedFolders.has(path)) this.draftExcludedFolders.delete(path);
    else this.draftExcludedFolders.add(path);
    this.renderFolderPanel({ pillPath: path });
    this.renderTabs();
    this.renderFooter();
  }

  private makeFootLegend(
    dotKind: "include" | "exclude",
    before: string,
    strongText: string | number | null,
    after: string
  ): HTMLElement {
    const legend = this.footerSummary.createSpan({ cls: "ncl-scope-foot-legend" });
    const dot = legend.createEl("i", { cls: `ncl-scope-foot-dot is-${dotKind}` });
    dot.setAttr("aria-hidden", "true");
    legend.appendText(before);
    if (strongText !== null) legend.createEl("strong", { text: String(strongText) });
    if (after) legend.appendText(after);
    return legend;
  }

  private makeFootSeparator(): void {
    const sep = this.footerSummary.createSpan({ cls: "ncl-scope-foot-sep" });
    sep.setAttr("aria-hidden", "true");
  }

  private renderFooter(): void {
    this.footerSummary.empty();
    if (this.activeTab === "extensions") {
      const counts = countExtensionScope(this.extensionEntries, this.includedState);
      this.makeFootLegend("include", "已包含 ", counts.included, " 种拓展名");
      this.makeFootSeparator();
      this.makeFootLegend("exclude", "排除 ", counts.excluded, " 种");
      if (counts.included === 0) {
        this.makeFootSeparator();
        const warning = this.footerSummary.createSpan({ cls: "ncl-scope-foot-warning" });
        const icon = warning.createSpan({ cls: "ncl-scope-foot-warning-icon" });
        icon.setAttr("aria-hidden", "true");
        setDecorativeIcon(icon, "alert-triangle");
        warning.createSpan({ text: "未包含任何拓展名，保存后不会记录变更" });
      }
      return;
    }
    const stats = summarizeExcludedFolders(
      [...this.draftExcludedFolders],
      this.options.snapshot.tree
    );
    if (stats.roots.length === 0) {
      this.makeFootLegend("include", "未排除任何文件夹", null, "");
      this.makeFootSeparator();
      this.footerSummary.createSpan({ text: "默认包含所有文件夹" });
    } else {
      this.makeFootLegend("exclude", "已排除 ", stats.roots.length, " 个文件夹");
      this.makeFootSeparator();
      this.footerSummary.createSpan({
        text: `${stats.inheritedCount} 个子项随父级继承排除`
      });
    }
  }

  private clearError(): void {
    this.errorEl.hidden = true;
    this.errorEl.empty();
  }

  private showError(message: string): void {
    this.errorEl.empty();
    this.errorEl.setText(message);
    this.errorEl.hidden = false;
  }

  private buildSelection(): ScopeSelection {
    const extensions = buildExtensionScopeSelection(this.extensionEntries, this.includedState);
    const excludedFolders = normalizeExcludedFolders(
      [...this.draftExcludedFolders].sort((a, b) => a.localeCompare(b))
    );
    return {
      includedExtensions: extensions.includedExtensions,
      excludedExtensions: extensions.excludedExtensions,
      excludedFolders
    };
  }

  private async handleSave(): Promise<void> {
    if (this.saving) return;
    this.saving = true;
    this.clearError();
    this.saveBtn.disabled = true;
    this.cancelBtn.disabled = true;
    this.closeBtn.disabled = true;
    this.rootEl.setAttr("aria-busy", "true");
    try {
      await this.options.onSave(this.buildSelection());
      this.saving = false;
      this.close();
    } catch (error) {
      this.saving = false;
      this.saveBtn.disabled = false;
      this.cancelBtn.disabled = false;
      this.closeBtn.disabled = false;
      this.rootEl.removeAttribute("aria-busy");
      this.showError(`保存失败：${errorMessage(error)}`);
      this.saveBtn.focus();
    }
  }
}
