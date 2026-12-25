# Record My Learning v1.3.1

> 作者：**Meng Yi** · 面向 Obsidian 的本地优先笔记变更记录插件。插件显示名为 **Record My Learning**；插件 ID、安装目录、项目目录与包名为 **`record-my-learning`**。

用类似 Git 的字符级 diff 记录笔记修改：待记录 diff 暂存在不会被 Obsidian Sync 同步的隐藏目录 `local/`；在右侧**记录面板**里先看清待记录内容、行级预览与将写入的周期笔记，再手动或到达设定时间后，按 **一行一条记录** 增量追加到按 moment 模板生成的周期笔记。内置只读**回顾视图**（GitHub 风格周 / 月 / 年活跃记录与可搜索时间线）、阅读视图记录增强、可选 AI 总结（新安装默认关闭）与按来源笔记合并记录文件。

![Record My Learning 在阅读视图中的单行记录效果](docs/images/reading-view.png)

> 上图为 v1.2 期间的阅读视图截图（旧界面与旧摘要样式），不是 v1.3.1 的新界面截图；v1.3.1（含 v1.3.0 的界面改版）的记录面板、回顾视图、设置页与新版阅读样式尚未重拍。

## 快速入口

- **文档总索引（推荐从这里开始）**：[docs/index.md](docs/index.md) —— 按主题直达使用手册、设计说明、合并命令、记录面板、回顾视图、同步边界、FAQ 与截图。
- **更新日志（CHANGELOG）**：[CHANGELOG.md](https://github.com/71-MengYi/RecordMyLearning/blob/main/CHANGELOG.md) —— v1.3.1 真实使用热修与 v1.3.0 精品化发布概要、未验收项（仓库根文件，不随安装包分发）。
- **插件使用手册**：[docs/guide.md](docs/guide.md)
- **设计说明**：[docs/DESIGN.md](docs/DESIGN.md)
- **精品化优化计划（实施状态见顶部说明）**：[docs/PLAN.md](docs/PLAN.md)
- **协作约定（AGENTS）**：[AGENTS.md](AGENTS.md)
- **文档目录**：`docs/`（总索引 `docs/index.md`、指南 `docs/guide.md`、设计 `docs/DESIGN.md`、截图 `docs/images/`）

## v1.3.1 修复（真实使用热修）

基于用户在真实 Obsidian 1.15 中使用 v1.3.0 的反馈，本版只做修复、不新增功能，也不改变记录格式与存储边界（自动测试仍为 13 个文件、257 个用例，未新增用例）：

- **回顾视图读取**：加载完成后始终从 `currentEntries` 重建模型，修复打开回顾一直显示“暂时无法读取记录”；并加渲染兜底。
- **设置页缺项**：两处 `addClass("a b")` 多 class token 改为分开传参，避免真实 Obsidian 的 `HTMLElement.addClass` 抛 `DOMTokenList` 错误而中断后续分区；每个分区错误隔离（`safeRender`）、状态兜底与诊断摘要；标题样式同时兼容真实类名 `.setting-item-heading`。
- **打开设置误报**：`openSettings` 分开捕获，设置 modal 已打开时不再误报“无法自动打开设置页”。

完整修复说明、实测结果与未验收项见 [CHANGELOG.md](https://github.com/71-MengYi/RecordMyLearning/blob/main/CHANGELOG.md)。**v1.3.1 尚未经过真实 Obsidian 1.15 实机复验（待用户），真实双端 Obsidian Sync 验收未执行（D5 门槛未关闭）。**

## 安装

1. 解压 [record-my-learning-1.3.1.zip](release/record-my-learning-1.3.1.zip)（或直接使用 `release/record-my-learning/` 文件夹）。
2. 把 `record-my-learning` 文件夹复制到你的仓库：`<你的仓库>/.obsidian/plugins/record-my-learning/`。
3. 重启 Obsidian 或重新加载仓库，在「设置 → 第三方插件」启用「Record My Learning」。
4. 打开「设置 → Record My Learning」：新安装会看到「三步开始使用」引导卡，先确认记录根目录与路径模板；自动记录与 AI 总结默认关闭，可按需在下方开启。

**第一次记录**：编辑任意普通笔记并稍等片刻 → 点击右下角状态栏、左侧 Ribbon 历史图标或运行命令「打开记录面板」→ 在记录面板展开待记录卡片查看行级预览 → 点击「记录全部（N 篇）」。原「记录全部待记录变更到周期笔记」命令仍可直接记录；当前笔记标题栏右侧的历史图标仍只记录当前笔记。

完整安装说明、功能用法、模板规则、同步边界与常见问题见 [插件使用手册](docs/guide.md)；按主题查找请用 [文档索引](docs/index.md)。

## 命名规范

- **插件显示名与文件夹名不是一回事**：`manifest.json` 的 `name` 是显示名，采用各单词首字母大写、以空格分隔的 **`Record My Learning`**，用于 Obsidian 插件列表、设置页标题与用户提示；`id` 是插件标识，决定安装目录、包名、发布目录与 zip、命令前缀。
- 按 [Obsidian Manifest 规范](https://docs.obsidian.md/manifest)，插件 `id` 只能包含小写字母与连字符（不支持下划线、大写），且本地开发时 `id` 应与插件文件夹同名。因此 **`id`**、安装目录 `.obsidian/plugins/record-my-learning/`、项目目录、`package.json` 名称、发布目录 `release/record-my-learning/` 与 zip、命令前缀（如 `record-my-learning:merge-current-record-file`、`record-my-learning:open-record-panel`）仍统一为 **`record-my-learning`**。
- 旧 id `note-change-ledger`（中文名「笔记变更记录」）与历史旧安装目录 `RecordMyLearning/` 已停用。若你之前在真实仓库装过旧版，请在 `.obsidian/plugins/` 删除旧目录后复制 `record-my-learning`；新版不会读取旧插件目录的本地 pending/状态。不要把当前安装目录改成显示名 `Record My Learning`。
- 记录行尾标记 `%% ncl:… %%` 与内联比例条 CSS 类名前缀 `ncl-*` 是已写入笔记的兼容格式，**不随更名或版本升级改变**，确保既有记录仍能被识别、渲染与合并。

## 核心能力

- **一行一条、只追加**：每篇有净变化的笔记只写一行；已有日记通过 `Vault.append` 只在末尾追加，不改写旧内容、不插空行/标题。
- **周期笔记路由**：`根目录 + moment 模板`，支持 `YYYY`、`YYYY-MM`、`YYYY-MM-DD`、ISO 周、季度等周期笔记。
- **记录面板（v1.3）**：状态栏、Ribbon 或命令打开右侧记录面板（D1：状态栏与 Ribbon 不再直接提交）。面板显示待记录篇数/净变化字数、将写入的目标路径、自动记录状态；展开待记录卡片可看**行级 diff 预览**（增删行与上下文；过长/过大时截断或降级并提示）；支持「记录全部（N 篇）」「仅记录此笔记」「打开笔记」「丢弃…」（只清本机该篇待记录，不影响其他笔记与目标笔记）；冲突时给出持续入口并打开冲突窗口；底部保留本次会话**最近结果**（成功/冲突/未写入、写入路径、AI 使用或本地回退次数、打开记录/副本笔记）。
- **回顾视图（v1.3，只读）**：在主工作区新标签打开。顶部「活跃记录」按 GitHub 风格提供**周（7 天）/ 月（七列）/ 年（12 个迷你月历）/ 全部**；下方为最新在前的时间线、搜索、摘要来源（AI 摘要 / 本地回退，含本地合并）/ 状态（已删除 / 合并 / 同步前快照，可多选）/ 来源笔记（前 5）筛选、概览与「加载更早」；点击日格下钻到当天，点击记录卡片打开记录笔记并定位到对应行。只读、内存缓存、不新增存储、不调用 AI。
- **阅读视图记录增强（v1.3）**：仅展示层，只为能通过 `getSectionInfo` 与源行可靠一对一匹配的记录列表项添加样式（卡片层次、AI/本地/删除/合并/封存边线、长链接与摘要换行、比例条细化）；匹配不可靠时原样回退，不改写、包裹或重排内容。
- **样式可开关与 D4 摘要**：修改字数（`+新增 / -删除 / ~改写`）、黄绿红内联比例条、OpenAI 兼容 AI 总结。**新安装默认关闭 AI 总结（D2）**，已有设置保持不变；开启且成功时摘要正文直接跟在统计/比例之后，不再写「AI 总结：」前缀（D4）；未配置/失败/空响应仍保留「本地回退（原因）：」标签，本地合并保留「本地合并（原因）：」标签；旧版带 `AI 总结：` 前缀的记录不改写并继续兼容解析。
- **手动 / 自动记录与 8 个命令**：状态栏与 Ribbon 打开记录面板；当前笔记动作按钮仍只记录当前笔记；命令面板保留原 6 个命令并新增「打开记录面板」「打开回顾」。自动记录按预设（关闭 / 30 分钟 / 1 小时 / 2 小时）或手动输入的小时数执行（默认关闭）。
- **合并当前记录文件记录（v1.2）**：同一来源笔记的多条记录合并成一行，异源记录与手写内容逐字节保留；AI 合并摘要，失败回退本地合并；合并后更新目标指纹，后续记录照常追加。冲突副本（`.冲突副本-*`、`.sync-conflict-*`）只读保留，合并命令会拒绝改写副本。
- **同步冲突保护与 D5 数据安全加固**：写入前指纹校验、稳定性复读、只追加写入、写入后按**独立记录行**回读校验；首次创建先检查是否已被外部创建，竞态时不覆盖；冲突时保留 pending；外部删除/重命名源笔记时保留已捕获片段；`discardPending` 按笔记安全丢弃；`onExternalSettingsChange` 在 `data.json` 被外部（如 Obsidian Sync）改写时重载设置，并按「本地已改键优先、其余采用远端」做键级三方合并。**真实双端 Obsidian Sync 验收尚未执行，D5 发布门槛未关闭，当前不得宣称已通过 Sync 兼容验收**（详见[使用手册](docs/guide.md#多端同步与冲突模型)）。

## 项目结构

```text
.
├── README.md              # 项目入口（本文件）
├── CHANGELOG.md           # 版本变更记录（v1.3.1 / v1.3.0，仓库根，不随安装包分发）
├── AGENTS.md              # 面向 AI/开发者的常驻规则
├── memory/                # 按需加载的项目记忆（索引 memory/index.md）
├── .agents/               # workspace-init 脚本与模板
├── manifest.json          # Obsidian 插件清单（id=record-my-learning，name=Record My Learning，作者 Meng Yi，v1.3.1）
├── docs/
│   ├── index.md           # 文档总索引
│   ├── guide.md           # 插件使用手册
│   ├── DESIGN.md          # 设计说明
│   ├── PLAN.md            # 精品化优化计划（顶部含实施状态）
│   └── images/            # 文档截图（当前仍为 v1.2 期间截图，待重拍）
├── src/
│   ├── main.ts            # 插件入口：视图注册/宿主回调、命令、状态栏/Ribbon、事件、外部设置重载
│   ├── settings-merge.ts  # 外部设置键级三方合并（纯函数）
│   ├── settings-model.ts  # 设置默认值、校验与解析
│   ├── settings-tab.ts    # 设置页（首次引导、状态概览、分区设置）
│   ├── modals.ts          # 冲突处理弹窗、确认弹窗
│   ├── core/              # 核心逻辑（diff/ledger/render/record-merge/record-history/reading-model 等）
│   └── ui/                # 记录面板、回顾视图、阅读增强与面板纯模型（panel-model.ts）
│       └── styles/        # CSS 片段（00-tokens、panel、review、settings、modals、reading）
├── tests/                 # Vitest 自动化测试（13 个文件、257 个用例）
├── scripts/               # 打包与换行符规范化脚本
├── styles.css             # 插件样式（整合 src/ui/styles/*.css 的单文件产物，由人工按节拼装）
├── dist/main.js           # 构建产物
└── release/               # 可安装目录、zip 与 SHA256SUMS.txt
```

## 开发与验证

```powershell
npm install
npm run check     # TypeScript 类型检查 + Vitest 全部测试
npm run build     # 构建 dist/main.js
npm run package   # 构建并生成 release/、zip 与 SHA256SUMS.txt
npm run format:eol # 文本文件统一为 UTF-8（无 BOM）+ CRLF
```

当前验证状态（2026-12-25，v1.3.1）：

- 类型检查：`tsc --noEmit` 通过（0 错误）；
- 自动化测试：13 个测试文件、**257 个用例**全部通过（受限沙箱中 Vitest 默认 forks 可能报 `EPERM`，需加 `--pool=threads`）；本版为热修，未新增测试用例；
- 构建与打包：esbuild 生产构建（本沙箱经同版本 esbuild CLI 按 `esbuild.config.mjs` 同一配置执行，banner `record-my-learning v1.3.1`，`dist/main.js` **288,832 字节**，normalize-eol 后 UTF-8 无 BOM + CRLF）、`scripts/package.mjs` 打包通过；`release/record-my-learning-1.3.1.zip`（12 个条目、**399197 字节**）条目完整、`SHA256SUMS.txt` 四项重算匹配、关键文本 UTF-8 无 BOM + CRLF（详见[使用手册 · 验证记录](docs/guide.md#验证记录) 与 [CHANGELOG.md](https://github.com/71-MengYi/RecordMyLearning/blob/main/CHANGELOG.md)）；
- 真实使用反馈与复测：用户在真实 Obsidian 1.15 使用 v1.3.0 时反馈的回顾读取错误、设置页缺项与打开设置误报已在本版修复；临时 Chromium DOM harness（真实 Chromium + 忠实 Obsidian DOM mock、mock API）复测回顾四视图与设置页 17 项/5 标题无诊断错误，但**不是**真实 Obsidian 实机验证；**完整真实 Obsidian 1.15 实机复验仍待用户完成**；
- **尚未执行**：真实双端 Obsidian Sync 验收（[优化计划 §8.6](docs/PLAN.md#86-obsidian-sync-双端验收清单发布门槛d5) 的 SY-1–SY-11）。因此 D5 发布门槛**未关闭**，不得宣称已通过 Sync 兼容验收；
- 现有 `docs/images/` 截图仍为 v1.2 期间截图，v1.3 新界面待重拍。

详见 [使用手册 · 开发与测试](docs/guide.md#开发与测试) 与 [验证记录](docs/guide.md#验证记录)。

## 许可证

[MIT](LICENSE) © 2026 Meng Yi
