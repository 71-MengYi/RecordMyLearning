# Record My Learning v1.5.0

> 作者：**Meng Yi** · 面向 Obsidian 的本地优先笔记变更记录插件。插件显示名为 **Record My Learning**；插件 ID、安装目录、项目目录与包名为 **`record-my-learning`**。

用类似 Git 的字符级 diff 记录笔记修改：待记录 diff 暂存在不会被 Obsidian Sync 同步的隐藏目录 `local/`；在右侧**记录面板**里先看清待记录内容、行级预览与将写入的目标，再手动或到达设定时间后，把变更按**固定月度记录**写入：每月一篇 `<记录根目录>/YYYY-MM.md`，月记内每天一个二级标题 `## YYYY-MM-DD`，同一天的多次记录自动归到该日期标题下、**每条记录保持独立一行**。内置只读**回顾视图**（GitHub 风格周 / 月 / 年活跃记录与可搜索时间线）、阅读视图记录增强与可选 AI 总结（新安装默认关闭）。**v1.4.0 已移除路径模板设置与「合并当前记录文件记录」命令；旧版按日/周/月/季/年/自定义模板生成的记录文件舍弃**（不读取、不迁移、不自动删除）。

> **v1.5.0 新增**：**记录范围选择器**（Obsidian 设置页「记录范围」分区，通过拓展名胶囊与可展开文件夹树决定哪些文件进入记录；旧 `excludedFolders` 自动迁移，默认仅 `.md` 包含，新拓展名默认排除，文件夹只排除并向下继承，草稿由「取消 / 保存」统一提交）；**回顾视图 Ribbon 入口**（左侧功能区新增日历图标，点击直接打开/聚焦回顾视图，与原有历史图标打开记录面板并列）；同时修复回顾视图悬浮提示重复/位置错位与 Obsidian 1.16.2 记录范围弹窗兼容问题。详见 [CHANGELOG.md](CHANGELOG.md) 与 [使用手册 · 4.1 记录范围选择器](docs/guide.md#41-记录范围选择器v150)。

![Record My Learning 在阅读视图中的单行记录效果](docs/images/reading-view.png)

> 上图为 v1.2 期间的阅读视图截图（旧界面、旧格式：当时的按日记录文件与旧「AI 总结：」前缀样式），**不是 v1.4.0 的新界面或新格式截图**；v1.4.0（含 v1.3.0 的界面改版与 v1.4.0 固定月记、设置页调整）的记录面板、回顾视图、设置页与新版阅读样式尚未重拍。

## 快速入口

- **文档总索引（推荐从这里开始）**：[docs/index.md](docs/index.md) —— 按主题直达使用手册、固定月度记录格式、记录面板、回顾视图、同步边界、FAQ 与截图。
- **更新日志（CHANGELOG）**：[CHANGELOG.md](https://github.com/71-MengYi/RecordMyLearning/blob/main/CHANGELOG.md) —— v1.5.0（记录范围选择器、回顾 Ribbon 入口与提示修复）、v1.4.0 固定月度记录改造（破坏性变更、迁移说明、实测与未验收项）及 v1.3.1 / v1.3.0 历史条目（仓库根文件，不随安装包分发）。
- **插件使用手册**：[docs/guide.md](docs/guide.md)
- **设计说明**：[docs/DESIGN.md](docs/DESIGN.md)
- **精品化优化计划（实施状态见顶部说明）**：[docs/PLAN.md](docs/PLAN.md)
- **协作约定（AGENTS）**：[AGENTS.md](AGENTS.md)
- **文档目录**：`docs/`（总索引 `docs/index.md`、指南 `docs/guide.md`、设计 `docs/DESIGN.md`、截图 `docs/images/`）

## v1.5.0 主要变化（当前版本，2026-12-30）

- **记录范围选择器**：设置页新增「记录范围」分区，提供拓展名胶囊（绿=包含 / 红=排除，初始仅 `.md`，新拓展名默认排除，文件删空后已保存项保留）与文件夹树（默认全部包含、只做排除并向下继承、父级排除整行变红且子项变淡，不做子级反向包含）；点选只改草稿，底部「取消 / 保存」统一提交。`LedgerSettings` 共 12 个字段（新增 `includedExtensions`、`excludedExtensions`），被包含的文本类文件可生成字符级 diff，二进制文件不生成文本差异。
- **回顾 Ribbon 入口**：左侧功能区新增日历图标按钮（`calendar-days`，提示「打开回顾」），点击直接打开/聚焦只读回顾视图；原历史图标仍打开记录面板；命令仍为 7 个。
- **修复**：回顾视图悬浮提示重复（原生 `title` + Obsidian 圆角提示）与容器空白处的位置错位提示，统一保留用户确认的 Obsidian 圆角提示；修复 Obsidian 1.16.2 记录范围弹窗双关闭按钮与文件夹页签底部「取消 / 保存」被裁。
- 版本元数据、banner 与打包产物均已升至 **v1.5.0**；`release/record-my-learning-1.5.0.zip` 为本版本安装包。

## v1.4.0 主要变化（固定月度记录，历史版本口径）

v1.4.0 按用户确认的新语义重做记录格式（破坏性变更，自动测试更新为 **14 个测试文件、302 个用例**）：

- **固定月度记录**：记录始终写入 `${destinationRoot}/YYYY-MM.md`，直接放在记录根目录下（例如 `变更记录/2026-12.md`，不再生成 `YYYY/YYYY-MM/YYYY-MM-DD.md` 等按日/周/季/年文件）。`destinationRoot` 仍可配置；路径模板设置、预设、校验与预览已移除，`LedgerSettings.pathTemplate` 字段已移除，旧 `data.json` 中的 `pathTemplate` 被忽略且不会写回。
- **每天一个二级标题**：月记内按提交时刻的本地日期生成 `## YYYY-MM-DD` 标题，标题下空一行，再接原来的单行记录 `- HH:mm … %% ncl:<commitId>:<index> %%`。
- **同日自动归并到同一日期区块**：同一天多次提交都进入同一个 `## YYYY-MM-DD` 标题下，每条记录仍是独立一行，不折叠摘要、不生成旧式 merge 行。正常写入新文件用 create、已有月记用 append（同日续写或追加新日期区块）；仅在异常/手工场景中当天标题之后已有其它日期标题时，才用 `vault.modify` 在当天区块末尾精确插入新记录行，并保留其余字节、换行风格与手写内容。
- **移除合并记录命令**：命令 `merge-current-record-file`（「合并当前记录文件记录」）及主入口处理函数已删除，不再提供任何手动合并记录命令；当前共 **7 个命令**。内部旧 merge 服务/旧解析仅保留作非用户入口代码，不应被宣传为可用功能。
- **旧版记录文件舍弃**：按日、周、月、季度、年或自定义模板生成的旧记录文件不读取、不迁移、不展示，也不计入回顾/活跃；插件**不会自动删除磁盘上的旧文件**，可自行备份/整理/清理。旧 pending/targets/runtime 结构未改，旧 pending 仍可提交到固定月记，旧 targets 条目保留无害。回顾视图只识别记录根目录直属的 `YYYY-MM.md`，按 `## YYYY-MM-DD` 标题把记录归属到日期；旧文件、副本、嵌套文件与未知文件全部忽略。
- **设置页与引导同步**：v1.4.0 当时「记录位置与周期笔记」分区保留记录根目录输入（校验与防抖不变）、固定月记规则说明、本月/下月路径与今日标题只读示例，以及高级折叠的「排除目录」；首次引导、状态概览与页脚快捷入口文案同步。v1.3.1 的渲染错误隔离/诊断/兜底与 `addClass` 修复保留。**v1.5.0 已将「高级：排除目录」文本域替换为独立「记录范围」分区与选择器（见上）。**
- **回顾视图适配**：活跃记录按每条记录的日期计数；周/月/年筛选按记录日期范围过滤，时间线按日期区块分组（如 `2026-12-25 · 周四`）。v1.3.1 回顾读取与渲染兜底修复保留。

完整变更、迁移说明与未验收项见 [CHANGELOG.md](https://github.com/71-MengYi/RecordMyLearning/blob/main/CHANGELOG.md)；以 [使用手册 · 固定月度记录与记录位置](docs/guide.md#4-固定月度记录与记录位置) 为准。**v1.5.0 的实际验证状态见下方「开发与验证」：回顾视图悬浮提示已在隔离测试仓库 + 真实 Obsidian 1.15.0 自测 34/34；新增 Ribbon 按钮按用户指示未再测试；完整真实 Obsidian 实机复验与真实双端 Obsidian Sync 验收未执行（D5 门槛未关闭）。**

## 安装

1. 解压 [record-my-learning-1.5.0.zip](release/record-my-learning-1.5.0.zip)（或直接使用 `release/record-my-learning/` 文件夹）。
2. 把 `record-my-learning` 文件夹复制到你的仓库：`<你的仓库>/.obsidian/plugins/record-my-learning/`。
3. 重启 Obsidian 或重新加载仓库，在「设置 → 第三方插件」启用「Record My Learning」。
4. 打开「设置 → Record My Learning」：新安装会看到「三步开始使用」引导卡，先确认记录根目录（固定月记规则见只读预览与规则说明；不再有路径模板输入）；自动记录与 AI 总结默认关闭，可按需在下方开启。

**第一次记录**：编辑任意普通笔记并稍等片刻 → 点击右下角状态栏、左侧 Ribbon 历史图标或运行命令「打开记录面板」→ 在记录面板展开待记录卡片查看行级预览 → 点击「记录全部（N 篇）」。原「记录全部待记录变更到周期笔记」命令仍可直接记录；当前笔记标题栏右侧的历史图标仍只记录当前笔记。要查看学习轨迹时，可直接点击左侧 Ribbon 的日历图标（「打开回顾」）或运行命令「打开回顾」。

完整安装说明、功能用法、固定月记规则、同步边界与常见问题见 [插件使用手册](docs/guide.md)；按主题查找请用 [文档索引](docs/index.md)。

## 命名规范

- **插件显示名与文件夹名不是一回事**：`manifest.json` 的 `name` 是显示名，采用各单词首字母大写、以空格分隔的 **`Record My Learning`**，用于 Obsidian 插件列表、设置页标题与用户提示；`id` 是插件标识，决定安装目录、包名、发布目录与 zip、命令前缀。
- 按 [Obsidian Manifest 规范](https://docs.obsidian.md/manifest)，插件 `id` 只能包含小写字母与连字符（不支持下划线、大写），且本地开发时 `id` 应与插件文件夹同名。因此 **`id`**、安装目录 `.obsidian/plugins/record-my-learning/`、项目目录、`package.json` 名称、发布目录 `release/record-my-learning/` 与 zip、命令前缀（如 `record-my-learning:open-record-panel`、`record-my-learning:open-review-view`）仍统一为 **`record-my-learning`**。
- 旧 id `note-change-ledger`（中文名「笔记变更记录」）与历史旧安装目录 `RecordMyLearning/` 已停用。若你之前在真实仓库装过旧版，请在 `.obsidian/plugins/` 删除旧目录后复制 `record-my-learning`；新版不会读取旧插件目录的本地 pending/状态。不要把当前安装目录改成显示名 `Record My Learning`。
- 记录行尾标记 `%% ncl:… %%` 与内联比例条 CSS 类名前缀 `ncl-*` 是已写入笔记的兼容格式，**不随更名或版本升级改变**；旧记录行内仍可被解析的摘要前缀与旧合并标记只作只读兼容，不再产生新的合并行。

## 核心能力

- **固定月度记录、每天一个日期区块**：写入 `<记录根目录>/YYYY-MM.md`（根目录直属）；同时一次提交的每篇有净变化笔记各占一条记录行，归入当天 `## YYYY-MM-DD` 标题下（标题后空一行）。正常路径：新文件 `create`，已有月记 `append`（同一天续写到当天标题下，新的一天追加空行 + 新日期标题，跨月创建新月记）。只有异常/手工场景中当天标题后还有其它日期标题时，才 `modify` 精确插入当天区块末尾并保留其余字节。
- **记录范围选择器（v1.5.0）**：在 Obsidian 原生设置 → 第三方插件 → Record My Learning →「记录范围」中打开「设置拓展名 / 打开文件夹树」。拓展名以自然换行绿/红胶囊呈现，单击包含/排除；读取当前仓库全部拓展名，删除文件后已保存项保留，新增项默认排除；支持搜索。文件夹树展示当前仓库树与自动排除的记录根目录，单击行展开，悬浮/聚焦行尾显示红色排除胶囊；父级排除后整行红色、所有子项变淡并继承，不提供子级排除按钮，也不做子级反向包含。底部「取消 / 保存」统一提交草稿。默认 `includedExtensions: [".md"]`、`excludedExtensions: []`，合计 12 个设置字段。
- **一行一条记录、不折叠**：每条记录严格是一个 Markdown 列表行（无加粗、无多行 Callout）；同一天多次提交、多篇笔记的记录各自独立成行。修改字数、三色比例条、可选 AI 总结都在这同一行内。
- **记录面板（v1.3）**：状态栏、Ribbon 或命令打开右侧记录面板（D1：状态栏与 Ribbon 不再直接提交）。面板显示待记录篇数/净变化字数、将写入的固定月记目标路径、自动记录状态；展开待记录卡片可看**行级 diff 预览**（增删行与上下文；过长/过大时截断或降级并提示）；支持「记录全部（N 篇）」「仅记录此笔记」「打开笔记」「丢弃…」（只清本机该篇待记录，不影响其他笔记与目标笔记）；冲突时给出持续入口并打开冲突窗口；底部保留本次会话**最近结果**（成功/冲突/未写入、写入路径、AI 使用或本地回退次数、打开记录/副本笔记）。
- **回顾视图（v1.3，v1.4 适配，只读）**：通过左侧 Ribbon 日历图标、命令「打开回顾」或记录面板「回顾」按钮在主工作区新标签打开。顶部「活跃记录」按 GitHub 风格提供**周（7 天）/ 月（七列）/ 年（12 个迷你月历）/ 全部**；下方为最新在前的时间线（按日期区块分组、组内最新记录在前）、搜索、状态（已删除 / 合并 / 同步前快照，可多选）/ 来源笔记（前 5）筛选、概览与「加载更早」；点击日格下钻到当天，点击记录卡片打开月记并定位到对应行。只读、内存缓存、不新增存储、不调用 AI。仅读取记录根目录直属 `YYYY-MM.md` 中、当月合法 `## YYYY-MM-DD` 标题下的记录；旧版文件、副本、嵌套与未知文件忽略。
- **阅读视图记录增强（v1.3）**：仅展示层，只为能通过 `getSectionInfo` 与源行可靠一对一匹配的记录列表项添加样式（卡片层次、AI/本地/删除/合并/封存边线、长链接与摘要换行、比例条细化）；匹配不可靠时原样回退，不改写、包裹或重排内容。旧合并行标记仅作历史行只读识别。
- **样式可开关与 D4 摘要**：修改字数（`+新增 / -删除 / ~改写`）、黄绿红内联比例条、OpenAI 兼容 AI 总结。**新安装默认关闭 AI 总结（D2）**，已有设置保持不变；开启且成功时摘要正文直接跟在统计/比例之后，不再写「AI 总结：」前缀（D4）；未配置/失败/空响应仍保留「本地回退（原因）：」标签；旧版带 `AI 总结：` 前缀的行与旧 `本地合并（原因）：` 标签仅作只读解析兼容，不再产生新合并行。
- **手动 / 自动记录与 7 个命令**：状态栏与 Ribbon 历史图标打开记录面板，左侧 Ribbon 日历图标直接打开回顾视图；当前笔记动作按钮仍只记录当前笔记；命令面板提供 7 个命令：记录全部待记录变更到周期笔记、仅记录当前笔记的变更、处理周期记录笔记的同步冲突、清空本地待记录变更（不可恢复）、打开当前周期记录笔记、打开记录面板、打开回顾。自动记录按预设（关闭 / 30 分钟 / 1 小时 / 2 小时）或手动输入的小时数执行（默认关闭），到点后写入当时月份的固定月记与当天标题下。
- **同步冲突保护与 D5 数据安全加固**：写入前指纹校验、稳定性复读、正常只追加（异常乱序才精确插入）、写入后按**独立记录行**回读校验；首次创建先检查是否已被外部创建，竞态时不覆盖；冲突时保留 pending；外部删除/重命名源笔记时保留已捕获片段；`discardPending` 按笔记安全丢弃；`onExternalSettingsChange` 在 `data.json` 被外部（如 Obsidian Sync）改写时重载设置，并按「本地已改键优先、其余采用远端」做键级三方合并。两类冲突副本（`.冲突副本-*`、`.sync-conflict-*`）只读保留，永不自动删除/改写/合并；插件另存的冲突副本含日期标题，回顾忽略所有副本。**真实双端 Obsidian Sync 验收尚未执行，D5 发布门槛未关闭，当前不得宣称已通过 Sync 兼容验收**（详见[使用手册](docs/guide.md#多端同步与冲突模型)）。

## 项目结构

```text
.
├── README.md              # 项目入口（本文件）
├── CHANGELOG.md           # 版本变更记录（v1.5.0 / v1.4.0 / v1.3.1 / v1.3.0，仓库根，不随安装包分发）
├── AGENTS.md              # 面向 AI/开发者的常驻规则
├── memory/                # 按需加载的项目记忆（索引 memory/index.md）
├── .agents/               # workspace-init 脚本与模板
├── manifest.json          # Obsidian 插件清单（id=record-my-learning，name=Record My Learning，作者 Meng Yi，v1.5.0）
├── docs/
│   ├── index.md           # 文档总索引
│   ├── guide.md           # 插件使用手册
│   ├── DESIGN.md          # 设计说明
│   ├── PLAN.md            # 精品化优化计划（顶部含实施状态）
│   └── images/            # 文档截图（当前仍为 v1.2 期间旧界面/旧格式截图，待重拍）
├── src/
│   ├── main.ts            # 插件入口：视图注册/宿主回调、7 个命令、状态栏/Ribbon、事件、外部设置重载
│   ├── settings-merge.ts  # 外部设置键级三方合并（纯函数）
│   ├── settings-model.ts  # 设置默认值、校验与解析（已移除 pathTemplate；含包含/排除拓展名）
│   ├── settings-tab.ts    # 设置页（首次引导、状态概览、六分区、记录范围摘要与选择器入口）
│   ├── modals.ts          # 冲突处理弹窗、确认弹窗
│   ├── scope-vault.ts     # 从 Vault 读取范围快照（TFile/TFolder → 计数与树）
│   ├── core/              # 核心逻辑（extensions / scope / monthly-note / diff / ledger / render / record-merge / record-history / reading-model 等）
│   └── ui/                # 记录面板、回顾视图、阅读增强、scope-modal.ts 与面板纯模型
│       └── styles/        # CSS 片段（00-tokens、panel、review、settings、modals、reading）
├── tests/                 # Vitest 自动化测试（16 个文件、340 个用例）
├── scripts/               # 打包与换行符规范化脚本
├── styles.css             # 插件样式（整合 src/ui/styles/*.css 的单文件产物，由人工按节拼装）
├── dist/main.js           # 当前源码构建产物（v1.5.0，316,591 字节；banner `record-my-learning v1.5.0`）
└── release/               # v1.5.0 发布产物（`record-my-learning-1.5.0.zip` 与校验和）
```

## 开发与验证

```powershell
npm install
npm run check     # TypeScript 类型检查 + Vitest 全部测试
npm run build     # 构建 dist/main.js
npm run package   # 构建并生成 release/、zip 与 SHA256SUMS.txt
npm run format:eol # 文本文件统一为 UTF-8（无 BOM）+ CRLF
```

当前验证状态（2026-12-30，v1.5.0）：

- 类型检查：`tsc --noEmit` 通过（0 错误）；
- 自动化测试：**16 个测试文件、340 个用例**全部通过（受限沙箱中 Vitest 默认 forks 可能报 `EPERM`，需加 `--pool=threads`）：extensions 5、scope 14、monthly-note 38、record-history 30、ledger 60、ledger-sync 21、paths 10、render 19、settings-model 16、settings-merge 10、panel-model 31、reading-model 28、record-merge 23、ai 16、diff 12、scheduler 7；v1.4.0 发布时为 14 个文件、302 个用例；
- 构建：用同版本 esbuild CLI 按 `esbuild.config.mjs` 同一生产配置重建 `dist/main.js`（banner `record-my-learning v1.5.0`），normalize-eol 后 UTF-8 无 BOM + CRLF，当前 **316,591 字节**；`scripts/package.mjs` 生成 `release/record-my-learning-1.5.0.zip`（12 个条目）与 `release/SHA256SUMS.txt`；
- 界面验证：记录范围选择器经临时 Chromium 夹具（实际 `src/ui/scope-modal.ts` + 生产 `styles.css` + mock Obsidian `Modal`/`setIcon`/DOM helper）验证 20/20；Obsidian 1.16.2 弹窗兼容修复经模拟 Modal DOM 夹具 27/27；回顾视图悬浮提示修正在自建隔离测试仓库 + 真实 Obsidian 1.15.0 中通过 34/34（CDP 真实鼠标事件）。**新增的回顾 Ribbon 按钮按用户指示「不用测试了，提交新版本」未再执行真实 Obsidian 点击测试**，仅通过类型检查与构建验证；
- 版本元数据：`manifest.json` / `package.json` / `package-lock.json` 根版本 / `versions.json`（新增 `"1.5.0": "1.6.0"`）/ esbuild banner 均为 v1.5.0；`release/record-my-learning/` 与 zip 为 v1.5.0；
- **尚未执行**：完整真实 Obsidian 1.15 桌面隔离冒烟（含记录范围选择器真实 Modal 交互、Canvas/Excalidraw 等非 Markdown 文件追踪、新增 Ribbon 点击）与真实双端 Obsidian Sync 验收（[优化计划 §8.6](docs/PLAN.md#86-obsidian-sync-双端验收清单发布门槛d5) 的 SY-1–SY-11）。因此 D5 发布门槛**未关闭**，不得宣称已通过 Sync 兼容验收；真实第三方 AI、移动端、Obsidian 1.6.0 最低版本实机与视觉矩阵亦未验证；
- 现有 `docs/images/` 截图仍为 v1.2 期间旧界面/旧格式截图（按日文件、旧设置页模板区、旧合并结果与旧摘要前缀），不是 v1.5.0 新界面或新格式，待重拍。

详见 [使用手册 · 开发与测试](docs/guide.md#开发与测试) 与 [验证记录](docs/guide.md#验证记录)。

## 许可证

[MIT](LICENSE) © 2026 Meng Yi
