
# 设计说明：固定月度记录、记录面板、回顾视图与同步数据安全（v1.5.0）

> 返回文档索引：[index.md](index.md) · 使用手册：[guide.md](guide.md) · 项目入口：[../README.md](../README.md) · 作者：Meng Yi

本文件解释「Record My Learning」为什么这样拆分、待记录 diff 如何变成固定月记 `<destinationRoot>/YYYY-MM.md` 每天 `## YYYY-MM-DD` 标题下的单行记录，以及 v1.4.0 的固定月度记录模型、记录面板、回顾视图、阅读增强与多端同步数据安全边界。涉及可验证结果时只写实际执行过的检查，未验证项在[第 12 节](#12-测试策略与已知边界v140)单独列出。

> **命名约定（v1.3 起）**：插件显示名 `manifest.name` 为 **`Record My Learning`**（各单词首字母大写、以空格分隔，用于插件列表、设置页标题、用户提示与冲突副本标题）；插件 id 为 **`record-my-learning`**（Obsidian Manifest 要求 id 仅使用小写字母与连字符），安装目录、项目目录、包名、发布目录与 zip、命令 id 前缀与视图 id 沿用 `record-my-learning`，**显示名与文件夹名不同**。行尾 `%% ncl:… %%` 标记与 `ncl-*` CSS 类名属于已落盘的兼容格式，故意保留旧前缀，不随更名或版本升级变化。

> **v1.4.0 架构变更摘要（破坏性变更）**
> - **固定月度记录模型**：目标路径固定为 `${destinationRoot}/YYYY-MM.md`（记录根目录直属，按提交时刻本地月份命名）；不再有可按日/周/月/季/年/自定义模板生成的周期文件。`MONTHLY_PERIOD_TEMPLATE = "YYYY-MM"` 固定。
> - **每日标题与同日自动归并**：月记内每天一个 `## YYYY-MM-DD` 二级标题（按提交时刻本地日期），标题下空一行，再接原单行记录 `- HH:mm … %% ncl:<commitId>:<index> %%`。同一天多次提交都写入同一个日期标题下，每条记录保持独立一行，不折叠摘要、不生成旧式 merge 行。
> - **写入算法 `create / append / modify`**：新文件 `vault.create`（日期标题 + 空行 + 记录行）；已有月记正常 `vault.append`（同日续写或追加新一天区块）；**只有异常/手工场景中当天标题之后还存在其它 `## YYYY-MM-DD` 日期标题（按位置判定）时**，才用 `vault.modify` 在当天区块末尾精确插入新记录行，保留其余字节、手写与换行风格。逻辑集中在纯模块 `src/core/monthly-note.ts`：`formatMonthKey`、`formatDayKey`、`dayHeadingLine`、`parseDayHeading`、`composeMonthlyNewContent`、`planMonthlyInsertion`。
> - **路径/设置模型去模板**：`src/core/paths.ts` 的 `resolvePeriodicPath(settings, ts)` 只依赖 `destinationRoot` 并固定返回月记路径；删除 `validatePathTemplate` / `templatePreview` / `normalizeRelativeTemplate`。`LedgerSettings` 与 `DEFAULT_SETTINGS` 移除 `pathTemplate`，`normalizeSettings` 忽略旧字段；`destinationRoot` 保留。设置页移除路径模板输入/预设/校验/预览，改为记录根目录 + 固定月记规则 + 只读预览（本月/下月路径、今日标题示例）。v1.4.0 当时另有高级折叠的「排除目录」；v1.5.0 已将其替换为「记录范围」选择器，`settings-merge.ts` 合并当前 12 个字段（新增 `includedExtensions`、`excludedExtensions`）。
> - **回顾模型重做**：`record-history.ts` 只把记录根目录直属 `YYYY-MM.md` 识别为 `month`（其余旧格式/副本/嵌套/未知文件一律 `unknown` 且被忽略、不读取、不展示、不计数）；`parseHistoryFile` 复用 `parseDayHeading`，仅把当月合法 `## YYYY-MM-DD` 标题下的有效记录行归属 `dayKey`；`buildActivityCounts` 按 `dayKey` 计数；`buildRecordTimeline` 按记录日期范围过滤（周/月/年/全部）、按日期区块 `targetPath#dayKey` 分组（显示 `YYYY-MM-DD · 周X`）；`ReviewView.listRootFiles` 只列根目录直属月记，周/月/年/全部与日格下钻均按记录日期；旧文件/副本/嵌套/未知文件忽略。
> - **移除合并命令入口**：删除命令 `merge-current-record-file`（「合并当前记录文件记录」）及 `main.ts` 主入口处理函数与相关 UI 文案，当前共 **7 个命令**。内部 `LedgerService.mergeCurrentRecordFile`、`src/core/record-merge.ts` 的旧合并算法与 `ai.ts#mergeSummaries` 仅保留作非用户入口的旧代码（供历史回归与行解析复用），不得重新暴露。`record-merge.ts` 仍负责 `parseRecordLine`/`parseRecordFile`（供回顾/阅读解析），`ParsedRecordLine` 仅新增可选 `dayKey`；`render.ts#composeConflictCopyContent` 增加可选 `dayKey`，新冲突副本含日期标题，仍只读保留。
> - **旧数据兼容策略**：旧记录文件舍弃（不读取、不迁移、不展示、不计入回顾/活跃，**不自动删除磁盘旧文件**）；旧 `data.json#pathTemplate` 忽略且不写回；`destinationRoot` 保留；本地 pending/targets/runtime 结构未改，旧 pending 仍可提交到固定月记，旧 targets 条目保留无害。

> **v1.5.0 新增：记录范围选择器、回顾 Ribbon 入口与提示修复**
> - **设置模型**：`LedgerSettings` 新增 `includedExtensions`（默认 `[".md"]`）与 `excludedExtensions`（默认 `[]`），共 12 个字段；旧 `data.json` 缺这两个字段时默认仅包含 `.md`。选择器保存同时写回互斥的包含/排除完整列表与 `excludedFolders`；外部设置键级三方合并同步覆盖新数组。
> - **过滤与追踪**：`extensions.ts` 负责扩展名提取/归一化/计数；`paths.ts#isExcludedBySettings` 同时检查自动排除目录、`excludedFolders` 继承与 `includedExtensions`。`LedgerService` 不再硬编码 `.md`，被包含的文本类文件可生成字符级 diff；`reconcileScope()` 清理范围外干净基线但不清 pending；二进制扩展与二进制样文本不生成 diff。
> - **界面**：Obsidian 原生设置页新增「记录范围」分区（摘要卡 + 两入口），点击打开 `src/ui/scope-modal.ts#RecordScopeModal`；旧「高级：排除目录」文本框移除，旧 `excludedFolders` 自动迁移。拓展名以自然换行的绿/红胶囊显示；文件夹树默认折叠、悬浮显示红色排除胶囊、父级排除向下继承变淡、不做子级反向包含。来源仓库数据由 `scope-vault.ts` 读取。另在左侧 Ribbon 新增日历图标（`calendar-days`，提示「打开回顾」），点击调用 `openReviewView()` 直接打开/聚焦只读回顾视图；不新增命令。
> - **提示与弹窗兼容**：Obsidian 全局对 `[aria-label]` 显示圆角 `.tooltip`、原生 `title` 另弹方框提示；回顾视图统一移除重复 `title`，保留用户确认的提示并改用 `aria-label`，移除容器空白处 `aria-label`（记录卡片改用 `aria-describedby` 保留读屏语义）。记录范围弹窗同时隐藏 Obsidian 1.16.2 原生 `.modal-header` / `.modal-header-button` 等关闭元素，并覆盖原生 `.modal` 85vh 高度上限、桌面端文件夹树改为 flex 伸缩。

## 1. 核心原则

1. **目标笔记是唯一的持久化出口**：pending、targets、runtime 都只在本机隐藏目录；记录内容只有提交成功后才进入固定月记 `<destinationRoot>/YYYY-MM.md`。记录根目录可配置，月记路径/周期固定，不再支持路径模板。
2. **一行一条记录，按日期归档**：每篇有净变化的笔记（或封存片段）只渲染为一个 Markdown 列表行 `- HH:mm … %% ncl:<commitId>:<index> %%`，不含加粗、换行或多行 Callout；月记额外有 `## YYYY-MM-DD` 二级日期标题，标题下空一行再接记录行。同一天多条记录是多个独立列表行，不折叠、不合并成旧式 merge 行。
3. **正常路径只追加；异常乱序才精确插入**：新文件 `vault.create`；已有月记正常 `vault.append` 只追加本次新行或新的一天区块，原有字节不动。唯一例外是当天标题之后还存在其它 `## YYYY-MM-DD` 日期标题的异常/手工场景：此时 `vault.modify` 只在当天区块末尾插入新记录行，必须保留所有其它字节、手写内容与 EOL。除此之外不得重写月记；两类冲突副本（`.冲突副本-*`、`.sync-conflict-*`）只读保留，永不自动删除、改写或合并。
4. **本地 pending 只增不丢**：源笔记被外部覆盖/删除时，已经捕获的片段会被封存（`sealed`），不会被新内容覆盖掉。
5. **清空 pending 必须晚于写入校验**：任何冲突、写入错误、回读失败都不清空。
6. **重复执行安全**：每个提交的每一行带唯一 `%% ncl:<commitId>:<index> %%` 行尾标记，清理失败后的重放不会重复追加/插入。
7. **展示层只读**：记录面板、回顾视图、阅读增强只读取本机状态或笔记，不写文件、不调用 AI、不联网、不新增存储。记录面板的动作全部通过宿主接口交给服务层；回顾视图只在内存中缓存；阅读增强只添加 CSS 类与 `data-ncl-*` 属性。
8. **记录行格式保持 D4，月记文档结构在 v1.4.0 变化**：成功 AI 摘要不再写「AI 总结：」前缀；本地回退保留标签；旧 `AI 总结：`/旧 `本地合并（原因）：` 行只读兼容不改写。v1.4.0 在记录行之外新增固定月记与每日二级标题结构，这是 v1.1 以来最大的格式变更；旧版按日/周/月/季/年/自定义模板文件直接舍弃，不兼容读取、不迁移、不自动删除。
9. **D5 数据归属不可越界**：设备本机数据（pending/targets/runtime/密钥）只在本机；`data.json` 只放跨设备设置（12 个字段，无 `pathTemplate`；含 `includedExtensions`、`excludedExtensions`）；月记只按上述规则写入/校验/保留；冲突副本只读保留；真实双端 Sync 验收完成前不宣称兼容 Sync（见第 11 节）。
10. **固定格式不可配置成模板**：禁止再提供路径模板设置、预设、token 帮助、校验或模板 UI；`LedgerSettings.pathTemplate` 已从类型、默认值与外部合并中移除，旧 `data.json` 中该字段被忽略且不写回。回顾只认记录根目录直属 `YYYY-MM.md` 与当月合法 `## YYYY-MM-DD` 标题下的记录。

## 2. 数据模型

### PendingNote（`local/pending/p-<hash>.json`）

```text
PendingNote
├── schemaVersion: 1
├── sourcePath: string
├── updatedAt: number
├── deleted?: boolean
└── segments: PendingSegment[]
    ├── id: string                    # 会话内唯一（时间 + 随机数），参与 commitId
    ├── baseText: string              # 该片段起点（归一化 LF）
    ├── headText: string              # 该片段最新捕获内容
    ├── steps: StepRecord[]           # 每次捕获的字符 diff 统计；id 为 s1, s2, …
    │   └── { id, at, stats: {added, removed, modified, total} }
    ├── nextStepSeq: number
    ├── sealed?: boolean              # 检测到外部覆盖后封存
    ├── sealedAt?: number
    └── summary?: SummaryRecord       # AI/未配置回退摘要缓存（key 含内容 hash + endpoint + model）
```

- **结构未因 v1.4.0 改变**：旧 pending 文件仍可加载并提交到固定月记（目标路径在提交时按当前设置与提交时刻现算，不持久化在 pending 中）。
- **净变化**：每个片段的统计都重新计算 `diffStats(baseText, headText)`，而不是把每一步的统计相加；反复增删、改完又改回不会虚增。
- **多片段**：通常只有一个活跃片段；外部同步覆盖一个已有本地修改的片段时，旧片段变成 `sealed`，并从同步后的内容开始一个新的活跃片段。提交时每个有净变化的片段各占一行，封存片段带 `（同步前快照）`，都归入固定月记当天标题下。
- **零净变化**：只有无净变化片段的笔记不写目标，只清掉 pending churn；若同批还有别的笔记，其他笔记照常提交。
- **`discardPending(paths)`（v1.3）**：只移除给定路径的 pending（走互斥锁与安全删除），不新增任何持久化字段，也不改 pending 文件 schema；详见 §4.3。

### TargetRecord（`local/targets.json`）

```text
targets[targetPath] = {
  lastHash: string,       # 上次成功写入（或显式接受）后的目标原文 hash，raw 文本
  lastCommitAt: number,
  lastCommitId?: string
}
```

- `targetPath` 现在是月记路径 `<destinationRoot>/YYYY-MM.md`；Hash 使用 cyrb53（53-bit，base36）。冲突检测比较月记原文 hash；正常追加/异常精确插入后，下一次读取的 hash 与回读时保存的 hash 一致。
- **旧 targets 条目保留无害**：旧版目标路径（按日/周/月/季/年/自定义模板）的条目不会被迁移或清理，也不会影响新固定月记的校验；`targets.json` 结构与 `LocalStore` 持久化未改。

### 本地目录为何不参与 Obsidian Sync

Obsidian Sync 在开启「已安装的社区插件」时只处理插件顶层四个文件 `manifest.json`、`main.js`、`styles.css`、`data.json`；子目录、临时文件、点文件不会同步。`local/` 是 `record-my-learning/` 的普通子目录，所有 pending、校验状态、运行状态都放在这里。`data.json` 只保存 12 个跨设备设置字段（`destinationRoot`、`autoCommitHours`、`excludedFolders`、`includedExtensions`、`excludedExtensions`、`showWordCount`、`showRatioBar`、`showAiSummary`、`aiBaseUrl`、`aiModel`、`aiTimeoutSec`、`onboardingDismissed`），已不再有 `pathTemplate`；旧数据中的该字段被 `normalizeSettings` 忽略且不会写回。API Key 不写入 `data.json`，而是用 `app.secretStorage`（旧版回退 `local/secrets.json`）。v1.3 的回顾缓存与记录面板最近结果只在内存中，不落盘、不进 `data.json`。旧版记录文件不放在 `local/`，而是仓库记录目录内的旧 Markdown，v1.4.0 舍弃它们但**不自动删除**。数据归属完整表见 §11.1。

## 3. 从编辑到提交

### 3.1 建立基线

- 插件启动布局就绪后，对当前打开的所有 Markdown 叶子调用 `noteOpened(path, content)`；后续 `file-open` / `create` 也建立基线。
- **基线只在缺失时建立**。同一笔记在捕获防抖窗口内被重新打开不会覆盖已有的干净基线，避免快速切换标签页丢失尚未捕获的编辑。
- 笔记被删除时以空内容记录；重命名/文件夹重命名时 pending、干净基线与 targets 路径一起迁移。v1.3 对**外部删除**的判定与处理见 §11.3。

### 3.2 本地捕获

- `modify` 事件（Markdown）触发 1.2 秒防抖后读取文件；`editor-change` 只记录活动时间，不读网络、不写目标。
- 采集来源判定：`editor-change` 后 10 秒内视为本地保存；否则视为外部写入。
- 干净基线（无 pending）遇到外部变化时只需重设基线，不会把同步内容记成自己的修改；遇到本地变化则创建 pending。
- 已有 pending 时：
  - 本地变化 → 计算 `diffStats(headText, newText)` 并追加 step，更新 `headText`；
  - 外部变化 → 封存当前有步骤的片段，以新内容开始新片段；
  - 活跃片段为空且前面有封存片段时，外部变化只移动新片段基线。

### 3.3 提交前最终捕获

`commitAll` 在互斥锁内执行，先对跟踪集合（或 `paths` 过滤后的子集）做一次最终捕获：

- 读取磁盘内容；对当前活动 Markdown 视图，如果调用方提供了 `editorOverride`（未自动保存的编辑器缓冲区），则使用它并强制按本地内容处理。记录面板的「仅记录此笔记」经宿主 `getActiveEditorOverride(path)` 也会带上对应 Markdown 视图的未保存内容。
- 干净基线有差异时按本地修改处理（提交瞬间不会丢掉尚未捕获的保存）。
- 已有 pending 且有差异时，通过最近编辑活动时间判定本地/外部；外部变化封存旧片段。
- 若文件不存在，则记录为删除（内容为空、`deleted: true`）。

### 3.4 生成提交计划

- 对选中的 pending 笔记构建 `CommitNotePlan[]`；每篇笔记把非零净变化的片段转成 `CommitBlockPlan`。
- `entryKeys = sourcePath \\0 segment.id \\0 stepIds...`；`commitId = hash(sorted(entryKeys)).slice(0,14)`。同一批 pending 步骤重试得到相同 `commitId`；加入新步骤后会产生新的 `commitId`。
- **固定目标路径**：`resolvePeriodicPath(settings, plan.createdAt)` 只接收 `destinationRoot` 与时间戳，返回 `${root}/${formatMonthKey(at)}.md`（`relativeLabel`/`basename` 为 `YYYY-MM`）；`plan.createdAt = at`，日标题键 `dayKey = formatDayKey(plan.createdAt)`（本地日期），写入时由 ledger 传给 `planMonthlyInsertion` / `composeConflictCopyContent`。不再用 moment 模板或 `pathTemplate` 解析。
- `sourcePath === targetPath` 的 pending 会被跳过并列入 `skippedTargetNotes`；根目录始终被 `isExcludedBySettings` 自动排除，记录根目录内笔记不会被跟踪。
- 零净变化笔记在此阶段被清理并记入 `clearedNotes`；若没有任何有净变化的块，返回 `nothing`，不会触碰目标。
- `plan.notes` 按源路径排序，块内按时间顺序；最终展平为 `blocks`，索引 `0..N-1` 对应行尾标记序号。

### 3.5 摘要

- 仅在 `showAiSummary` 为真时为每个块生成摘要，最多 3 路并发。**新安装默认 `showAiSummary = false`（D2）**；已有显式设置保留，缺失时回退为关闭。
- 缓存 key = `hash(baseText) | hash(headText) | aiBaseUrl | aiModel`；命中则直接复用，不发请求。
- 成功 AI 摘要（`SummaryRecord.source === "ai"`）和「未配置 AI」本地回退（`source === "local"`）写入 `segment.summary` 并尽快持久化；临时失败（HTTP/超时/空响应）只在本次块内使用，不写缓存，下次提交可重试。
- 关闭「AI 总结」时不给块附加 summary，不改历史缓存；重新打开且 key 未变时可复用旧缓存。
- 摘要文本经 `sanitizeSummary` 清洗为单行并截断长度，避免把一条记录拆成多行。摘要输出格式按 D4：AI 成功只写正文，本地回退保留 `本地回退（原因）：` 前缀。内部旧合并接口 `mergeSummaries` 仍存在但无命令入口，不属于当前用户功能。

### 3.6 单行渲染与 D4 摘要格式

`src/core/render.ts` 的 `renderCommitLines({ plan, style })` 仍为每个 block 生成且仅生成一个字符串，内部不含 `\\n` / `\\r`：

```text
- <HH:mm> [[源路径|别名]] [（同步前快照）] [ · 改 N 字（+A / -D / ~M）] [ · 🟨x% 🟩y% 🟥z% <inline bar>] [ · 摘要段] %% ncl:<commitId>:<index> %%
```

- **日期标题不在记录行内**：v1.4.0 由 `composeMonthlyNewContent` / `planMonthlyInsertion` 在记录行之外生成 `## YYYY-MM-DD` 与空行；记录行本身格式、分隔符、统计/比例/摘要/行尾标记完全沿用 D4，不新增字段。
- 时间统一取 `plan.createdAt`（提交时刻，本地时区 `HH:mm`）；日期标题取同一提交时刻的本地 `YYYY-MM-DD`，月份文件取本地 `YYYY-MM`。
- `~~[[源路径|别名]]~~（已删除）` 表示删除。
- 字数样式：`改 N 字（+A / -D / ~M）`，`N = A + D + M`。
- 比例样式：三色按 黄（改写）→ 绿（新增）→ 红（删除）；百分比保留一位小数，最大余数法保证合计 `100.0%`；`renderRatioBar` 输出内联 `inline-flex` 的 `<span class="ncl-ratio-bar">`（CSS 宽度 64px，阅读视图细化为 72px），适合嵌在单行列表项里。
- 摘要段（D4）：
  - `summary.source === "ai"`：只输出 `summary.text`，直接在 ` · ` 后作为正文；空正文不输出摘要段（不留悬挂前缀）；
  - `source === "local"`：`本地回退（未配置 AI / 调用失败 / 空响应）：…`；
  - 旧合并行 `renderMergedRecordLine`（内部旧代码）：`summary.source === "ai"`（或未显式给 `source` 且 `label === "AI 总结"` 的兼容调用）只输出正文；其他标签输出 `标签：正文`（如 `本地合并（原因）：…`），空正文不输出。当前写入路径不再调用它生成合并行。
- 标记：`%% ncl:<commitId>:<index> %%` 是 Obsidian 注释，阅读视图和 Live Preview 不显示；位于行末，与记录同一行，不新增标记行。
- 所有样式均关闭时，行仍保留 `- HH:mm [[笔记]]` + 行尾标记；若 AI 摘要成功且有正文，仍会在链接后以 ` · 正文` 出现（这是 D4 规定的成功摘要位置）。

**D4 解析策略（`parseRecordLine`，`src/core/record-merge.ts`）**：

1. 行尾必须是合法标记 `%% ncl:<id>:<index> %%`（允许行尾有空格）；去掉标记后校验开头 `- HH:mm[–HH:mm]`（合法时钟）与 wikilink 主体及已知修饰（`（已删除）`、`（同步前快照）`、`（含同步前快照）`）；未知修饰或结构不符返回 `null`（按手写/损坏行原样保留）。
2. 剩余部分按精确分隔符 ` · ` 切分：先尝试消费开头的**统计**段（`改 N 字（+… / -… / ~…）`，必须 `N = A + D + M`），再尝试消费**比例**段（`🟨…% 🟩…% 🟥…%` 加可选的内联比例条 HTML）；剩余部分按原分隔符拼回，作为摘要候选尾部（因此摘要正文中的 ` · `、冒号、括号不会破坏解析）。
3. 尾部非空时分类：
   - 以 `本地回退（…）：` 开头 → `kind: "local-fallback"`，保留 `label` 与 `reason`，正文原样；
   - 以 `本地合并（…）：` 开头 → `kind: "local-merge"`，保留 `label` 与 `reason`（历史合并命令或内部旧代码产生的标签，只读兼容）；
   - 以旧前缀 `AI 总结：` 开头 → `kind: "ai"`，内部 `label` 为 `"AI 总结"`，`text` 为去掉旧前缀后的正文（界面只展示 `summary.text`）；
   - 其余非空尾部（不以上述本地标签开头）→ 新格式成功 AI 摘要：`kind: "ai"`，`label: "AI 总结"`，`text` 为尾部全文；
   - 尾部为空 → 无摘要；带标签但正文为空、或旧格式外的损坏结构 → 返回 `null`。
   历史宽容分支：若尾部是「未知文本 + 已明确的历史标签」，按原逻辑保留并尽量从标签前文本补回 `stats`。
4. **`ParsedRecordLine.merged: boolean`（必填）**：只根据行尾标记 id 是否以保留前缀 `merge-` 开头判定（`isMergeMarkerId`），不根据摘要前缀或时间区间判断；普通提交为 `false`，旧合并行为 `true`（v1.4.0 不再产生新的 `merge-` 行，字段保留供旧行只读解析与筛选）。`ParsedRecordLine` 另增加可选 `dayKey?: string`，由 `record-history.ts` 在解析月记时填入；`parseRecordLine` 本身不设置它。
5. **不引入不可见类型标记**：解析按结构（时间/链接/统计/比例/尾部）判定，损坏或无法区分的行保守返回 `null`、绝不改写。旧记录不迁移、不改写；v1.4.0 没有任何用户合并命令会重写旧行，旧 `AI 总结：`/旧合并标签仅只读识别。
6. 其他字段、分隔符、时间/来源/字数/比例格式、行尾标记格式与提交读回协议均保持；月度写入只在记录行外增加日期标题/空行，不改写记录行结构。

`renderCommitLines` 的行顺序与 `plan.notes.flatMap(note => note.blocks)` 一致；行尾标记 index 从 0 递增。`hasCommitLines(raw, commitId, count)` 检查全部 `count` 个标记是否存在于目标原文（归一化换行后），用于幂等判定；写入后的**回读校验**使用更严格的 `hasStandaloneCommitLines`（见 §3.7 与 §11.3）。

### 3.7 月记写入协议（v1.4.0）

**纯模块 `src/core/monthly-note.ts`**（可进 Vitest，不得运行时 import `obsidian`）：

| 导出 | 语义 |
| --- | --- |
| `MONTHLY_PERIOD_TEMPLATE` | 固定 `"YYYY-MM"`，不可配置 |
| `formatMonthKey(ts)` / `formatDayKey(ts)` | 本地时区 `YYYY-MM` / `YYYY-MM-DD` |
| `dayHeadingLine(dayKey)` | `## ${dayKey}` |
| `parseDayHeading(line)` | 容忍行首 BOM；仅匹配 `/^##\\s+(\\d{4}-\\d{2}-\\d{2})\\s*$/` 且为真实公历日期，返回 `dayKey`，否则 `null`（不识别三级标题、前后缀、非法日期） |
| `composeMonthlyNewContent(dayKey, lines)` | 新文件内容（LF）：`## ${dayKey}\\n\\n${lines.join("\\n")}\\n` |
| `planMonthlyInsertion(existingRaw, dayKey, lines)` | 返回 `{ kind: "append", payload, content }` 或 `{ kind: "modify", content }`；不修改输入、逐字节保留未插入部分、插入行使用 `detectEol(existingRaw)`（空/纯空白文件用 LF） |

**`planMonthlyInsertion` 规则**（已由 `tests/monthly-note.test.ts` 38 用例覆盖）：

1. 扫描所有行（准确识别 `\\r\\n` / `\\n` / `\\r` 与行偏移），只把 `parseDayHeading` 通过的 `## YYYY-MM-DD` 行当作日期标题；畸形/无效日期标题不作为匹配标题或区块边界，按普通内容保留。
2. 匹配 `dayKey` 的标题有多个时取**最后一个**作为当天活动区块；之后任何位置上的下一个 `## YYYY-MM-DD` 标题（按位置判定，不比较日期大小）即当天区块的结束边界。
3. **无匹配标题（新的一天 / 新日期）→ `append`**：
   - 文件为空或仅空白：`payload = "## day\\n\\n" + lines.join("\\n") + "\\n"`（LF），`content = existingRaw + payload`（保留原有空白字节）；
   - 否则用 `detectEol(existingRaw)`；若原文不以换行结尾 → 前缀 `eol + eol`；若恰好以一个换行结尾（不是空行）→ 前缀 `eol`；若已以空行结尾（≥2 个 EOL 或末尾仅空白行）→ 前缀空串。`payload = prefix + "## day" + eol + eol + lines.join(eol) + eol`，`content = existingRaw + payload`。
4. **有匹配标题且其后没有其它日期标题（当天是最后一个日期区块）→ `append`**：
   - 标题到 EOF 之间没有任何非空行：若标题行无 EOL → `payload = eol + eol + lines + eol`；否则 `payload = eol + lines + eol`（补空行后写记录，保留原有尾部空行）；
   - 否则若原文以换行结尾 → `payload = lines.join(eol) + eol`；否则 `payload = eol + lines.join(eol) + eol`（只补一个换行分隔）。`content = existingRaw + payload`。
5. **有匹配标题且其后还有其它日期标题（异常/手工乱序）→ `modify`**：只在匹配标题行之后、下一个日期标题行之前的当天区块内操作；找到最后一个非空行（`text.trim() !== ""`），在其整行末尾（含其原 EOL）之后插入 `lines.join(eol) + eol`；若区块内没有非空行，则在匹配标题行末尾之后插入 `eol + lines.join(eol) + eol`（保留原有后续空行）。返回插入后的完整 `content`，其余所有字节（标题、手写内容、空行、其它日期、混合 EOL）逐字节不变。

**写入流程图**：

```text
        读取 pending & 最终捕获
                 │
                 ▼
        计算摘要 & 渲染 lines（每块一行）
                 │
                 ▼
     目标已存在同 commitId 的全部行标记? ──是──▶ 幂等成功（不重复写入）
                 │否
                 ▼
   normal 模式且上次 hash 存在 → 与目标当前 hash 比较 ──不同──▶ target-drift 冲突
                 │相同 / 首次
                 ▼
      等 stabilityDelayMs(180ms) 再读一次 ──变化──▶ target-unstable / target-missing
                 │稳定（或已含全部标记则幂等成功）
                 ▼
   由 plan.createdAt 得 dayKey = formatDayKey(createdAt)
   ┌──────────────────────────────────────────────────────────────┐
   │ resolution === "copy"：composeConflictCopyContent(..., dayKey) → create │
   │ 目标不存在：composeMonthlyNewContent(dayKey, lines) → exists 复检 → create │
   │ 目标存在：planMonthlyInsertion(existingRaw, dayKey, lines)     │
   │   kind === "append" → vault.append(writePath, payload)          │
   │   kind === "modify" → vault.modify(writePath, content)（仅异常乱序） │
   └──────────────────────────┬───────────────────────────────────┘
                              ▼
                 等 verifyDelayMs(120ms) 回读
                              │
       全部行尾标记位于独立记录行? ──否──▶ verify-failed 冲突（pending 保留）
                              │是
                              ▼
          更新 targets.lastHash / lastCommitId（月记路径）
                              │
                              ▼
        把这批笔记重置为干净基线、删除 pending 文件
```

- **新文件**：`composeMonthlyNewContent(dayKey, lines)` 生成 `## YYYY-MM-DD` + 空行 + 记录行（LF）；`create` 前 `ensureParentFolders` 并再次 `exists` 复检，若已被外部创建则读取判断是否已含本批全部标记（是→幂等成功；否→`target-unstable`，不覆盖）。
- **已有月记正常只追加**：`planMonthlyInsertion` 返回 `append` 时 `vault.append(writePath, payload)`；包括同一天续写（当天是最后标题）和新的一天（无匹配标题 → 新区块追加到 EOF）。已有内容、其它日期、手写标题/文本、EOL 字节都不变。
- **异常乱序才整文件 modify**：仅当 `planMonthlyInsertion` 返回 `modify`（当天标题之后还有其它日期标题）时 `vault.modify(writePath, content)`；内容只多出插入的记录行（及其所需 EOL/空行），其余字节不变；插入行用原文件主导 EOL（`detectEol` 只区分 `\\r\\n` 与 `\\n`；单 `\\r` 行偏移可识别，混合 EOL 时新行取主导风格，不改旧行）。写入失败按 `write-failed` 保留 pending；成功后清理 pending 失败时重试会先检查同 commit 标记并幂等收尾。
- **创建竞态保护（v1.3 保留）**：见 §11.3；首次写入已存在的月记走 append/insert，不 create 覆盖。
- **稳定性复读与回读校验（v1.3 保留）**：已有目标在约 180ms 后复读；写入后约 120ms 回读，`hasStandaloneCommitLines` 要求每个标记位于以 `- ` 开头、行尾为该标记的独立行上；若被 Sync 自动合并拼接/破坏则 `verify-failed` 并保留 pending。`modify` 路径同样执行稳定性复读、回读、幂等与失败保留。
- **`merge` 模式（冲突解决，不是已移除的合并命令）**：用户选择「追加到最新笔记」时跳过 hash 漂移检查，但仍执行稳定性复读、固定月记写入（正常 append，异常乱序 modify 精确插入）、回读与幂等检查。
- **`copy` 模式**：不改原月记，把本次记录行写到同目录冲突副本；副本内容含 `## YYYY-MM-DD` 日期标题（ledger 调用 `composeConflictCopyContent(targetPath, plan.createdAt, lines, dayKey)`；旧 3 参数调用不传 `dayKey` 保留旧输出，仅供内部旧代码/旧测试）。副本写完并回读校验后保留；已有副本或 Sync 冲突文件同名时检查内容：含本批全部标记则复用，否则递增序号另选文件名，绝不覆盖已有副本。示例：

  ```markdown
  # Record My Learning · 冲突副本
  > 原目标：[[路径/2026-12|2026-12]] · 另存于 YYYY-MM-DD HH:mm:ss

  ## 2026-12-25

  - 记录行…
  ```

- 旧的 `composeNewTargetContent(lines)` / `composeAppendPayload(existingRaw, lines)` 仍在 `render.ts` 保留供内部旧函数/旧合并测试使用，但 **ledger 的新月记写入不再调用它们**；不要把它们误认为 v1.4.0 新目标的格式（新目标必须带日期标题与空行）。

### 3.8 记录范围与通用拓展名（v1.5.0）

- **纯模型分层**：
  - `src/core/extensions.ts`：`extensionFromPath`（取最后一段扩展名并小写，忽略 dotfile/无扩展名）、`normalizeExtension` / `normalizeExtensionList`（单前导点、小写、去重排序、非法 token 过滤）、`isExtensionIncluded`、`countExtensionsFromPaths`。
  - `src/core/scope.ts`：`createScopeVaultSnapshot`（从文件/目录扁平列表生成拓展名计数与树，剔除 `.obsidian`/`.trash`）、`buildExtensionScopeEntries`（将当前仓库计数与已保存的包含/排除列表合并；当前存在但未出现在任一保存列表的拓展名为 `isNew` 且默认排除；已保存但已无文件的拓展名以 `count: 0` 保留）、`buildExtensionScopeSelection`（由草稿生成互斥、排序的完整包含/排除列表）、`buildVaultScopeTree`（文件夹优先自然排序、保留空文件夹与根文件、隐式创建父目录、去重）、`summarizeExcludedFolders`（折叠父子排除为顶层根、计算可见继承子项数、保留已不存在于树中的保存路径）、`isLikelyBinaryExtension` / `isLikelyBinaryText`。
  - `src/scope-vault.ts`：通过 `app.vault.getAllLoadedFiles()` 读取 `TFile` / `TFolder` 的扁平路径并调用快照构造器；仅依赖 `obsidian` 类型，不进入 Vitest 导入链。
  - `src/ui/scope-modal.ts#RecordScopeModal extends Modal`：读取快照与克隆设置，构造草稿（`includedState`、`draftExcludedFolders`、`expandedFolders`），不改写设置直到点击「保存」并 `await onSave(selection)` 成功；取消、右上角关闭与 Esc 走 Obsidian `close()` 不写入。
- **设置模型与持久化**：`includedExtensions` 默认 `[".md"]`，`excludedExtensions` 默认 `[]`；`normalizeSettings` 中缺失/非数组回退默认，显式 `[]` 保留（表示一个都不包含）；归一化小写单点、去重排序，两个列表重叠时包含优先。判定是否包含只看 `includedExtensions`（未列出即排除），`excludedExtensions` 用于保存选择器里显式排除的集合，使文件删空后仍能保留。`settings-merge.ts` 的克隆/相等/原地应用/三方合并覆盖两个新数组。`RecordScopeModal` 保存结果由 `main.ts#updateScopeSettings` 再归一化后 `saveSettings()` 写入。
- **筛选判定**：`paths.ts` 拆分 `isAutoExcludedPath`（记录根目录及其子路径、`.obsidian`、`.trash`）、`isPathExcludedBySettings`（自动排除 + `excludedFolders` 及其子路径）、`isExcludedBySettings`（路径排除或拓展名未包含）。`displayNameFromPath` 现在剥离任意尾部扩展名作为别名；`linkTargetFromPath` 仍只剥离 `.md`，因此非 Markdown 记录链接为 `[[path/file.canvas|file]]` 形式，`parseRecordLine`/回顾可原样解析。
- **Ledger 通用化**：`LedgerService` 的 `isTrackableSource`、`noteOpened`、`noteRenamed`、`noteDeleted`、`capturePath`、`finalizeCapturesLocked`、`folderRenamed`、`reconcileScope` 已去除“仅 `.md`”的硬编码，统一按当前设置的范围与二进制保护判定。`reconcileScope()` 只清理 `cleanBaselines` 中不再可追踪且无 pending 的条目，已捕获 pending 始终保留。`mergeCurrentRecordFileLocked` 仍只接受 Markdown 记录文件（记录格式本身固定为 Markdown）。
- **基线、事件与本地/外部判定**：
  - `.md` 仍由打开/创建的 Markdown 视图建立基线；保存范围后重新调用 `trackOpenMarkdownViews()` 并为非 `.md` 的已包含文本文件调用 `primeNonMarkdownBaselines()`（最多 4 路并发读取、`noteOpened` 幂等，已有基线不覆盖）。布局就绪与外部设置合并改变范围时也执行相同的 `reconcileScope` + 重建立基线流程。
  - `file-open`、`create` 对任一处于范围内且非二进制的 `TFile` 调用 `trackOpenedFile` / `handleFileCreated`；`modify` 对处于范围内的非二进制文件调度 1.2s 防抖捕获；如果修改的是 `workspace.getActiveFile()` 当前文件，则调用 `markLocalEdit` 作为本地编辑线索（Markdown 仍由 `editor-change` 提供活动时间）。非活动文件的写入按既有外部变化策略处理。`delete` 对所有 `TFile` 调用 `noteDeleted`（服务内部按 pending/baseline 过滤），`rename` 对所有 `TFile` 调用 `noteRenamed`，`folderRenamed` 与新路径的 `isTrackableSource` 判断迁移基线。
  - `recordCurrentNote` 在没有 MarkdownView 时回退到 `getActiveFile()` 并检查范围；范围内非 Markdown 文件使用磁盘内容（无 editorOverride）提交当前路径。
- **二进制保护**：`isLikelyBinaryExtension` 覆盖常见图片、PDF、音视频、压缩包、字体、可执行文件、Office/电子书数据库后缀；服务层对 `.png` 等即使被包含也返回 false；对文本读取结果再用 `isLikelyBinaryText`（NUL、U+FFFD 或控制字符占比超过 2%）判定，命中时清理无 pending 基线并跳过捕获。这样避免选择器列出所有拓展名后，把二进制文件当 UTF-8 生成乱码 diff 或发给 AI。
- **弹窗 DOM 与交互**：标题/页签/主体/页脚四段结构；拓展名面板含图例、搜索、计数 meta、`role="group"` 胶囊列表、空态与保留提示；文件夹面板含图例、全部展开/收起、树（`role="tree"`/`treeitem`、`aria-expanded`）、`--ncl-depth` 缩进、自动排除徽标与常驻/悬浮排除按钮；每次重绘保存 `scrollTop` 并尽量恢复焦点。页脚左侧汇总随当前页签/草稿更新；保存失败显示 `role="alert"` 错误且不关闭弹窗；保存中禁用按钮并标记 `aria-busy`。
- **样式**：`src/ui/styles/modals.css` 末尾追加 `.ncl-scope-modal` 全套样式（复用 `.ncl-scope` token 集，绿/红状态色为语义常量，主题变量做表面/文本/边框回退），`settings.css` 末尾追加 `.ncl-settings-scope-*` 摘要卡样式；根 `styles.css` 末尾同步同样两块（带 `scope selector additions` 注释）。选择器/设置页的图标仍由 `setIcon` 注入，测试夹具的 mock 只是占位。**Obsidian 1.16.2 兼容（2026-12-28 修正）**：真实 1.16.2 的 `Modal` 将内置关闭按钮改为 `.modal-header-button` 并增加 `.modal-header` 包装，因此弹窗同时隐藏 `.modal-header` / `.modal-title` / `.modal-header-button` / `.modal-close-button`，只保留自定义关闭按钮；同时覆盖原生 `.modal` 的 `max-height: 85vh`（改由 `.ncl-scope-root` 的 `max-height: calc(100vh - 32px)` 控制），`.modal-content` 为可收缩纵向 flex，桌面端文件夹树 `flex: 1 1 auto; height: auto; min-height: 140px` 在面板内伸缩滚动，避免底部「取消 / 保存」被裁切。

## 4. 冲突分类与恢复

| `kind` | 触发条件 | 默认动作 | 用户可选 |
| --- | --- | --- | --- |
| `target-drift` | 上次写入 hash 与当前月记 hash 不同 | 不写、不清 pending | 追加到最新笔记（`merge` 冲突解决，走固定月记写入）/ 另存为副本（`copy`）/ 稍后处理 |
| `target-missing` | 有上次 hash，但月记消失（或读取/复读时不存在） | 不写、不清 pending | 冲突解决重新创建（新文件带日期标题）/ 另存副本 |
| `target-unstable` | 首次写入或 `merge` 时两次读取之间月记变化；或首次创建前/创建时发现目标已被外部创建且不含本批标记；或读取报错但文件仍存在 | 不写、不清 pending | 稍后重试 / 另存副本 |
| `write-failed` | `vault.create` / `vault.append` / `vault.modify` 抛错（且重读确认目标不含本批标记） | 不写、不清 pending | 稍后重试；若实际已有同 commit 全部行标记则按幂等成功处理 |
| `verify-failed` | 写入后月记消失/读取失败，或不含本批全部独立记录行标记（含自动合并拼接/改写） | 保留 pending | 追加到最新笔记（保留覆盖后的内容）/ 另存副本 / 稍后处理 |

冲突对象记录在 `LedgerService.lastConflict`，状态栏变红色并显示「记录冲突 · 待记录 N 篇」；记录面板显示冲突条与「处理冲突」；自动记录检测到 `lastConflict` 时不再自动尝试，直到用户处理。`ConflictModal` 负责显式 `merge`/`copy`，界面把技术错误转换为日常语言说明（标题/原因），同时展示目标路径、本地保留数量与全部待记录路径、两个带后果说明的选择卡片与就地反馈（详见 §8.4）。注意这里的 `merge` 是冲突解决模式（追加到最新笔记并保留双方），不是 v1.4.0 已移除的「合并当前记录文件记录」命令。

### 4.1 幂等重放

如果记录写入月记成功但 `local/pending` 清理失败（模拟崩溃），重启后：

1. 重新加载相同步骤与 segment id → 生成相同 `commitId`、相同行内容与行数；
2. 检查到月记已包含该 commitId 的**全部行标记** → 直接返回成功，不再追加或插入（`append` 与异常乱序 `modify` 路径都适用）；
3. 更新目标 hash（保持实际内容，即月记当前内容）并完成 pending 清理。

冲突副本同理：副本文件路径稳定（基于最早步骤时间），重试时检测到副本已含全部行标记即复用该副本，不创建第二份。

### 4.2 冲突副本只读

- 插件冲突副本 `.冲突副本-*` 与 Sync 冲突文件 `.sync-conflict-*` 都被 `isConflictCopyPath`（ledger）与 `isConflictCopyFileName`（record-history）识别为只读副本；`isMonthlyRecordInRoot` 不会把副本当作月记。
- `LedgerService` 的捕获/清理/提交路径永不把副本当作 pending 源或目标；`copy` 写入的插件副本含日期标题，写完并回读校验后保留；内部旧 `mergeCurrentRecordFile` 遇到副本路径仍返回错误（「冲突副本只读保留，不能被合并或改写；请在主记录笔记上执行合并」——该方法是内部旧代码，不是用户命令）；副本写入时不会覆盖已有副本/Sync 冲突文件。
- **回顾视图忽略两类副本**：它们既不是根目录直属合法 `YYYY-MM.md` 名称，也会被 `parseRecordPeriod` 判为 `unknown`/副本；`ReviewView.listRootFiles` 只列月记，模型 `rootEntries` 只保留 `kind==="month"` 且非副本的根目录直属文件。因此副本**不读取、不展示（包括「全部」）、不计数、不参与日期分桶与默认月份定位**。旧版文档中「副本仅在全部中展示并标『副本』」的 v1.3 行为已不适用。
- 插件写入的副本文件名形如 `2026-12.冲突副本-YYYYMMDD-HHmmss.md`（位于同一记录根目录），虽不是月记但仍是普通 Markdown 文件，Sync 可能同步它；不要手工把它改名为 `YYYY-MM.md` 当新记录用，除非你明确理解其内容结构。

### 4.3 按笔记丢弃待记录（`discardPending`，v1.3）

- 签名：`LedgerService.discardPending(paths: string[]): Promise<{ removed: number; removedPaths: string[] }>`，在既有互斥锁内执行。
- 对传入路径做规范化与去重；只处理当前 pending 中存在的路径；逐条通过 `removePendingSafe` 安全删除本地 pending 文件（失败则记录警告并跳过，保留内存中的 pending 供重试，其他路径不受影响）。
- 成功删除后调用 `resetDiscardBaselineLocked`：源文件仍存在则把干净基线重置为当前源文件内容；源文件不存在则删除基线。**不触碰**固定月记、旧版记录文件、冲突副本或源笔记内容。
- 若清理后 `pending.size === 0` 则清除 `lastConflict`；否则保留冲突状态（仍需用户显式解决其余待记录对应冲突）。最后 `notifyChanged()`。
- 与 `discardAllPending` 的区别：后者清空全部 pending 并总是清除冲突；两者入口在设置页/命令与记录面板单篇卡片，均先经确认弹窗。

## 5. 自动记录调度

- 设置值以小时为单位（`0.01–720`，可小数），默认 `null` 关闭；设置页提供预设（关闭 / 30 分钟 / 1 小时 / 2 小时）与自定义小时数输入。
- 调度器每次用 `lastAutoCommitAt + interval` 计算到期时间；`lastAutoCommitAt` 持久化于 `local/runtime.json`；`updateAutoCommitHours` 在间隔变化时保存并从当前时刻重新计时。
- 到期：先检查是否有 pending 与已知冲突；有 pending 且无冲突则 `commitAll({trigger:"auto"})`——与手动记录相同，写入提交时刻所在月份的固定月记 `<destinationRoot>/YYYY-MM.md` 的当天 `## YYYY-MM-DD` 标题下（正常 `create`/`append`，仅异常乱序 `modify` 精确插入并保留字节）；无 pending 或已有冲突则跳过（不写入、不重复通知）；无论结果都记录本次尝试时间并安排下一轮。
- 超长间隔（最大 720 小时）超过浏览器计时器上限（约 24.8 天）时分段等待，醒来若未到期则重新计算剩余时间；首次没有历史执行时间时，首轮到期时间在分段等待期间保持不变。
- 调度器支持注入 `TimerApi`、`now`，`tests/scheduler.test.ts` 手动推进时间验证；外部设置重载会调用 `scheduler.reschedule()`。

## 6. 合并命令（历史，v1.4.0 已移除）

> **v1.4.0 已删除用户合并命令。** 本节保留 v1.2–v1.3 的历史设计摘要与当前仅内部保留的旧代码边界，**不是可用功能**。命令 id `merge-current-record-file`（「合并当前记录文件记录」）及 `main.ts` 主入口处理函数已删除，当前共 7 个命令；设置页页脚、面板与其它 UI 不再提供合并入口。内部 `LedgerService.mergeCurrentRecordFile`、`src/core/record-merge.ts` 的旧合并算法与 `src/core/ai.ts#mergeSummaries` 仅作非用户入口旧代码保留（历史回归用例仍覆盖），不得重新注册为命令或宣传为功能。

### 6.1 纯算法与行解析（内部保留；历史合并逻辑）

- **行解析 `parseRecordLine`**：识别 `- HH:mm[–HH:mm] [[目标路径|别名]][（已删除）][（同步前快照/含同步前快照）]` + 可选字数 + 可选比例 + 可选摘要 + 行尾 `%% ncl:<id>:<index> %%`。D4 解析细则见 §3.6：旧 `AI 总结：` 与新无前缀 AI 摘要得到相同的 `kind: "ai"` 元数据（旧前缀从 `text` 去除），本地回退/旧本地合并保留 `kind`、`label` 与 `reason`；`merged` 只由标记 id 的 `merge-` 前缀判定；标记缺失、总字数与拆分不一致、未知修饰、带标签但正文为空、普通文字等返回 `null`，原样保留。**该解析器仍是当前回顾/阅读增强的依赖**；v1.4.0 仅给 `ParsedRecordLine` 增加可选 `dayKey`。
- **分组 `parseRecordFile`**：键为归一化 wikilink 目标路径（去 `.md`、反斜杠转 `/`），按首次出现顺序维护 `RecordGroup[]`；别名不同的同一路径归入同组；保留源码行 `raw/text/eol/index`，供字节级重建。当前回顾用它解析行，但仅保留当月合法日标题下的记录（见 §9）。
- **聚合 `aggregateRecordGroup`**（历史合并逻辑，内部保留）：时间 `timeStart/timeEnd` 相同则单时间，否则 `HH:mm–HH:mm`；统计仅在组内每条都有可解析 `stats` 时 `sumStats`，否则 `stats = undefined`；删除/封存 `deletedAll`、`sealedMode = none|some|all`；摘要按文件顺序按 `text.trim()` 去重并保留时间/kind/label/reason 与正文，别名取组内首个存在者。
- **字节保留改写 `applyRecordGroupMerges(raw, replacements)`**（历史合并逻辑，内部保留）：对 `records.length ≥ 2` 且有替换文本的组，首条记录行替换为 `replacement + 原行 EOL`，组内其余记录行整行（含 EOL）移除；其它所有行（手写、空行、单条记录、损坏/旧格式行）直接输出原始 `raw`。返回 `originalRecordLines / mergedSourceLines / mergedGroups / removedLines / resultRecordLines`。v1.4.0 的 ledger 新写入路径不使用它；同一天记录现在保留独立行，不折叠。
- **旧合并行渲染 `renderMergedRecordLine`**（`render.ts`，内部旧代码）：与普通行同一套统计/比例/内联 bar；`deletedAll` 用删除链接，`sealedMode` 加对应快照标记，摘要按 D4（AI 只输出正文、本地标签保留）；新标记 `%% ncl:<mergeId>:0 %%`（`idFactory("merge", at)`）。没有用户路径会调用它生成新行。

### 6.2 AI 合并摘要：`src/core/ai.ts`（内部旧代码）

- `AiSummaryClient.mergeSummaries(input, settings)` 与 `MergeSummaryInput` 保留；`OpenAiCompatibleSummarizer.mergeSummaries` 复用 `callChat` 与 Key/回环/超时逻辑：
  - `buildMergeSummaryMessages`：要求把同一篇笔记的多条总结合并为一句客观简体中文（保留主要变化、不编造、≤60 汉字、只输出一句）；user 仅含笔记名、聚合统计（若有）和带时间的编号摘要列表；
  - `temperature 0.2`、`max_tokens 160`；返回前 `sanitizeSummary`；
  - 未配置 / 非法 URL / 缺 Key（非回环）/ HTTP 错误 / 空响应 / 超时 → `{source:"local", text: localMergedSummary(items), reason}`；`localMergedSummary` 逐条清洗、去重后按序用 `；` 连接，超过 180 字符截断加 `…`。
- 当前 AI 只通过提交时的 `summarize` 为单篇笔记生成单行摘要；`mergeSummaries` 无用户入口，设置页也不宣传该功能。

### 6.3 服务事务：`LedgerService.mergeCurrentRecordFile`（内部旧代码，无用户入口）

- 与 `commitAll` 共用互斥锁，仍可按 `recordPath` 读取当前记录文件、解析分组、选出 `records.length ≥ 2` 的来源组、生成 `MergeGroupPlan[]`（聚合数据与唯一 `mergeId`）；开启 AI 时对 ≥2 条不同摘要调用 `mergeSummaries`（最多 3 路并发），AI 成功记 `AI 总结`、否则 `本地合并（reason）`；1 条摘要沿用，0 条跳过；关闭 AI 不调用。
- 用 `styleOptionsFromSettings` 渲染各组替换行，`applyRecordGroupMerges` 得到 `transformed.content`，再走旧乐观写入：可选稳定性等待、`vault.modify`、回读归一化比较、更新 `targets` 指纹与清除匹配冲突；失败不更新指纹；副本路径直接拒绝。旧流程还会做 pending 幂等收尾。
- **当前边界**：v1.4.0 的 `src/main.ts` 不再注册命令、不调用该方法，用户无法从插件 UI 触达；它不参与固定月记的新写入（`writeTargetLocked` 走 `composeMonthlyNewContent` / `planMonthlyInsertion`）。保留它是为了历史测试与避免破坏旧解析依赖；不要把它写成可用功能或为其增加入口。

### 6.4 命令接入（历史，v1.4.0 已移除）

- v1.2–v1.3 曾注册 `id: "merge-current-record-file"`、`name: "合并当前记录文件记录"`，由活动 Markdown 视图的 `view.getViewData()` 传入，立即执行无预览/确认，并用 Notice 汇报合并组数/AI 组数；`recordMergeInFlight` 防连点。
- **v1.4.0 已删除该命令注册与 `main.ts` 主入口处理函数**，不新增替代命令（当前 7 个命令见使用手册与 README）。同一天多次记录现在自动归到同一个 `## YYYY-MM-DD` 标题下且每条独立成行，不再需要/不再提供折叠合并。

### 6.5 已知边界（历史）

- 手工改坏标记或字数的行不参与旧合并，保持原样；组内混合缺字数的行时合并行省略字数/比例；仅旧算法只处理单个记录文件、不跨文件汇总、无选区合并、拒绝副本。
- 旧合并是显式用户操作时也不保留插件级撤销快照（历史事实）；v1.4.0 已无该用户操作。

## 7. 版本 1.1.0 的取舍

- 上一版的多行记录块（H2 标题、H3 笔记链接、加粗项目、折叠 `<details>` / Callout 逐行 diff）全部移除；`showDiffDetails` 设置项与 `ncl-diff` Callout 样式一并删除。
- 目标是让周期笔记像流水账一样紧凑：每篇笔记每次提交只有一行，追加成本低、便于人眼扫读，也减少对目标笔记的改写。
- 行尾 Obsidian 注释保留了回读与幂等能力，但在阅读视图中完全不可见；代价是源码/Live Preview 的光标在行尾能看到一段标记文字。
- AI 总结仍可关闭；关闭后单行更短，更容易在窄窗口中保持单视觉行。

## 8. 界面与视图架构（v1.4.0）

### 8.1 模块落点与边界

| 模块 | 职责 | 运行时依赖 |
| --- | --- | --- |
| `src/core/monthly-note.ts` | **v1.4.0 新增纯模块**：固定月记纯函数 `MONTHLY_PERIOD_TEMPLATE`、`formatMonthKey`、`formatDayKey`、`dayHeadingLine`、`parseDayHeading`、`composeMonthlyNewContent`、`planMonthlyInsertion`（append/modify 计划，保留字节/EOL） | 无运行时 `obsidian`（可进 Vitest） |
| `src/core/extensions.ts` | **2026-12-28 新增纯模块**：拓展名提取、归一化列表、包含判断、清单计数 | 无运行时 `obsidian`（可进 Vitest） |
| `src/core/scope.ts` | **2026-12-28 新增纯模块**：范围快照、拓展名条目合并/保存选择/统计、文件树构建、排除继承汇总、二进制扩展与文本嗅探 | 无运行时 `obsidian`（可进 Vitest） |
| `src/scope-vault.ts` | **2026-12-28 新增**：从 Obsidian Vault 收集文件/文件夹扁平列表生成范围快照 | `obsidian`（TFile/TFolder/App） |
| `src/core/paths.ts` | `resolvePeriodicPath(settings, ts)` 固定返回 `${root}/YYYY-MM.md`；根目录校验、自动/目录/拓展名排除判断、任意拓展名显示名、冲突副本命名、时间显示辅助；已移除模板解析/校验/预览 | 无运行时 `obsidian`（可进 Vitest） |
| `src/core/ledger.ts` | 暂存/提交/月记写入（create/append/modify）/校验/冲突解决/副本/幂等/自动运行状态/`discardPending`；内部保留旧 `mergeCurrentRecordFile`（无命令入口） | 无运行时 `obsidian`（可进 Vitest） |
| `src/core/render.ts` | 单行记录/旧合并行渲染（D4）、三色比例条、行尾标记、`composeConflictCopyContent`（可含每日标题）、旧 `composeNewTargetContent`/`composeAppendPayload`（内部旧代码保留） | 无运行时 `obsidian` |
| `src/core/record-merge.ts` | `parseRecordLine` / `parseRecordFile`（D4、`merged`、可选 `dayKey`）供回顾/阅读解析；旧合并分组/聚合/替换算法作为内部旧代码保留 | 无运行时 `obsidian`（可进 Vitest） |
| `src/ui/record-panel-view.ts` | 右侧记录面板 `RecordPanelView extends ItemView`，`RECORD_PANEL_VIEW_TYPE = "record-my-learning-panel"`；导出 `RecordPanelHost` | `obsidian`（ItemView / setIcon） |
| `src/ui/panel-model.ts` | 记录面板纯视图模型：卡片、徽标、固定月记目标解析、自动记录标签、行级 diff 预览与限额/降级、提交结果映射与展示 | 无运行时 `obsidian`（可进 Vitest） |
| `src/ui/review-view.ts` | 主工作区只读 `ReviewView extends ItemView`，`REVIEW_VIEW_TYPE = "record-my-learning-review"`；只列根目录直属月记；导出 `ReviewViewHost` | `obsidian` |
| `src/core/record-history.ts` | 回顾纯模型：只识别根目录直属月记；每日标题归属 `dayKey`、按记录日期范围过滤、日期区块分组、活跃日历、时间线/筛选/搜索/统计/分批 | 无运行时 `obsidian`（可进 Vitest） |
| `src/ui/reading-view.ts` | `registerReadingEnhancer(plugin)` 注册 Markdown 后处理器；只加类/属性、可安全回退 | `obsidian`（Plugin / MarkdownPostProcessorContext） |
| `src/ui/scope-modal.ts` | **2026-12-28 新增**：`RecordScopeModal extends Modal`；拓展名胶囊/搜索/空态、文件夹树/折叠/继承/悬浮排除胶囊、草稿保存与取消 | `obsidian`（Modal / setIcon / App） |
| `src/core/reading-model.ts` | 阅读增强纯模型：记录行元数据、源码行分类、保守映射、类名/属性（旧合并行只读识别） | 无运行时 `obsidian`（可进 Vitest） |
| `src/settings-tab.ts` / `src/modals.ts` | 设置页（引导、概览、六分区、固定月记只读预览、记录范围摘要与选择器入口、外部刷新保护）/ 冲突与确认弹窗 | `obsidian` |
| `src/settings-merge.ts` | 外部设置键级三方合并纯函数（`cloneSettings` / `settingsEqual` / `applySettingsInPlace` / `mergeExternalSettings`；12 个字段，三个字符串数组均深拷贝，无 `pathTemplate`） | 无运行时 `obsidian`（可进 Vitest） |
| `src/settings-model.ts` | `LedgerSettings`、`DEFAULT_SETTINGS`、`normalizeSettings`（D2 默认、引导兼容、移除/忽略 `pathTemplate`、包含/排除拓展名归一化） | 无运行时 `obsidian`（可进 Vitest） |
| `src/core/ai.ts` | OpenAI 兼容提交摘要与连接测试；内部旧 `mergeSummaries`（无用户入口） | 无运行时 `obsidian`（可进 Vitest） |
| `src/ui/styles/*.css` | 模块化样式片段：`00-tokens`、`panel`、`review`、`settings`、`modals`、`reading`（均以 `.ncl-*` 作用域、Obsidian 主题变量与 `--ncl-*` 语义 token；新版范围选择器样式追加在 `modals.css`、摘要样式追加在 `settings.css`） | 无 |
| 根 `styles.css` | 插件运行时唯一加载的样式表：由 CSS 集成者把片段与状态栏/功能区等基础规则按节（01–09）**人工整合**进根文件，**没有**构建脚本自动拼接；修改片段后必须同步根文件，`scripts/normalize-eol.mjs` 同时覆盖两者 | 无 |

- 纯模型（`monthly-note.ts`、`extensions.ts`、`scope.ts`、`paths.ts`、`panel-model.ts`、`record-history.ts`、`reading-model.ts`、`settings-merge.ts`、`settings-model.ts`、`ledger.ts`、`render.ts`、`record-merge.ts`、`ai.ts` 等）不得运行时 import `obsidian`，因为 `tests/obsidian-stub.ts` 只导出 `moment`；依赖 `ItemView` / `MarkdownView` / `Modal` / `Plugin` 的 UI 文件不直接进入 Vitest 导入链（`scope-vault.ts`、`ui/scope-modal.ts` 属于此类）。
- DOM 构建统一用 `createEl` / `createDiv` / `createSpan` / `textContent`、`text` 属性；仅 `renderRatioBar()` 生成的受控 HTML（数字统计与内联样式）允许用于比例条容器。
- 所有动画/过渡仅使用 `--ncl-transition`，在 `prefers-reduced-motion: reduce` 下置 0；可交互元素具备 `:focus-visible` 与禁用态；不重绘 Obsidian 全局元素。

### 8.2 记录面板（`record-panel-view.ts` + `panel-model.ts`）

- **宿主契约 `RecordPanelHost`**：同步只读 getter（`getSettings`、`getPendingSnapshot`、`getAutoScheduleInfo`、`getConflictInfo`、`getLastOperationResult`，可选 `getTargetInfo`、`getActiveEditorOverride`）；副作用回调（`commitAll`、`requestDiscard`、`openConflictModal`、`openSettings`、`openReview`、`openTodayRecord`、`openSourceNote`、`openRecordNote`）。视图本身不读写文件、不清 pending、不调用 AI/网络、不使用 alert/confirm/prompt。
- **`main.ts` 集成**：`createPanelHost()` 把宿主回调映射到 service/插件方法；`registerView(RECORD_PANEL_VIEW_TYPE, leaf => new RecordPanelView(leaf, host))` 只注册一次（Obsidian 管理视图生命周期与卸载清理）；`openRecordPanel()` 查找/创建右侧叶子（优先 `getRightLeaf(false)`，兜底 `getRightLeaf(true)` 或 `getLeaf("tab")`），`setViewState({type, active:true})` 后 `revealLeaf`。
- **D1 入口**：状态栏项与 Ribbon 历史图标点击改为 `openRecordPanel()`；状态栏设置 `role="button"`、`tabindex="0"`、`click` 打开面板，并注册 `keydown`：`Enter` / `Space`（兼容旧 `Spacebar`）在非重复、非输入法组合时 `preventDefault()`（Space 防止滚动）后打开面板，不合成 `click` 事件所以不会与鼠标点击重复触发；`refreshStatus()` 每次重算待记录/冲突/空闲状态时更新图标、文案、`aria-label` 与 `title`。当前笔记动作按钮（`view.addAction("history", …)`）仍只记录当前笔记。
- **目标显示**：`resolvePanelTarget` 调用 `resolvePeriodicPath({destinationRoot}, now)`，展示当前提交时刻对应的当月固定月记 `<根目录>/YYYY-MM.md`；根目录无效时显示错误与「去设置」；「打开今日记录」打开此刻对应的月记（未生成会提示路径）。
- **刷新与状态**：`refresh()` 重新读取宿主 getter，保留已展开卡片集合、滚动位置与 `data-ncl-focus` 焦点键；提交忙碌期间禁用操作并显示忙碌条（`aria-busy`）。
- **卡片模型**：`buildPanelCards(pending, now)` 过滤无可记录步骤的笔记、按 `updatedAt` 降序、截断超长标题、聚合有效片段统计与比例；徽标区分已删除、单段/多段封存、多段混合。`buildDiffPreview(baseText, headText, limits)` 对常规输入用 `buildLinePatch`（2 行上下文）生成 hunk/add/remove/context 行；默认限额 `maxLines 80 / maxChars 9000 / maxLineChars 320 / maxInputChars 120000 / maxInputLines 1000`；超限时标注截断与「已截断，打开笔记看全文。」；超大输入走有界快速行级预览（`diffArrays` 带超时/编辑长度预算），失败时省略逐行预览并提示打开笔记。预览文本仅作 `textContent` 渲染。
- **动作语义**：`recordAll` 检查冲突/目标路径后 `commitAll({trigger:"manual"})`；`recordSingle(path)` 传 `paths:[path]` 并在宿主提供时附加该笔记的编辑器未保存内容；冲突结果由视图调用 `openConflictModal()` 一次（宿主 `commitFromPanel` 不会自己弹冲突窗，避免叠加）。`requestDiscard([path])` 由宿主弹确认后调用 `service.discardPending`。失败时不误标成功，反馈/结果卡保留可重试信息。
- **最近结果 `lastOperationResult`**：仅保存在 `main.ts` 内存（本次会话），在面板提交、命令提交、冲突解决、冲突尝试（`rememberConflictAttempt`）、自动记录等路径写入；`resultFromCommit` 把 `CommitResult` 映射为 `RecordPanelOperationResult`（`ok:false` 的 conflict/nothing/error 绝不冒充成功；部分失败带 `notesCommitted>0` 时为 warning）。`describePanelResult` 生成标题、badge（`AI 使用 N 次`、`本地回退 N 次`、`未使用 AI`）、写入路径与打开链接（副本结果打开副本；常规结果若有 `copyPath` 给次要副本链接；冲突结果给「处理冲突」）。`pickLatestPanelResult` 比较宿主结果与面板本地兜底结果的时间取最新。重启/重载后不保留（符合不新增持久化状态）。
- **错误与空态**：读取宿主数据异常显示错误块与重试；目标路径无效展示原因与「去设置」；空列表显示「全部已记录」；无目标笔记提示首次记录会自动创建。

### 8.3 设置页、首次引导与外部刷新（`settings-tab.ts`）

- 页面结构：标题/简介 → 引导卡容器 → 状态概览卡容器 → 「记录位置与周期笔记」「记录范围」（2026-12-28 新增）「什么时候记录」「记录成什么样」「AI 总结（可选）」「数据与多端同步」→ 页脚快捷入口提示。各区域经 `safeRender` 错误隔离，另有状态兜底与渲染诊断摘要。使用 Obsidian 原生 `Setting` 组件，保留设置搜索可发现性。
- **首次引导**：仅当 `settings.onboardingDismissed === false` 渲染「三步开始使用」卡：① 确认记录位置（显示按当前提交日期确定的固定月度笔记 `YYYY-MM.md`，说明每月固定一篇、想换记录目录可在下方修改、每日标题与同日自动归并规则固定）；② 修改笔记并到记录面板看预览；③ 点击「记录全部」。右上角 `×`/「知道了」调用 `saveSettings()` 持久化 `onboardingDismissed: true`，保存失败时回滚为 `false` 并显示错误。`normalizeSettings` 对任何已有键的旧 `data.json` 在缺字段时归一化为 `true`（升级不打扰），显式布尔值保留，空/非对象输入为新装 `false`。
- **「记录位置与周期笔记」分区（v1.4.0 重写；2026-12-28 移除排除目录文本框）**：分区导语说明固定月度日标题格式、不再支持自定义路径模板；**记录根目录** `Setting` 输入（`validateDestinationRoot` 即时校验、`errorEl` 显示错误、输入框 `is-invalid`/`aria-invalid`、`aria-label`、约 300ms 防抖保存）；只读「固定月记预览（示例数据）」`previewEl`，正常时四行：本月月记、下月月记、每日标题示例、同日再次记录；无效时标题变为「路径预览（当前配置无效）」并提示修正根目录；预览每次更新后调用 `safeRender("当前状态"…)` / `safeRender("首次引导"…)` 刷新概览与引导；固定月记规则说明列表（每月一篇、每日标题、同日自动归并、旧版文件不读不删）；末尾提示哪些文件参与记录改由下方「记录范围」设置。**无模板输入框、无预设按钮、无 token 帮助、无模板校验/预览代码；不再有 `<details>` 排除目录或文本域**；输入 `addClass` 仍遵守单 token 分参。
- **「记录范围」分区（v1.5.0）**：`scopeHost` 独立容器，`renderScopeSection()` 通过 `safeRender("记录范围")` 渲染并在保存后由 `refreshScopeSection()` 局部重绘。先读 `collectScopeVaultSnapshot(this.app)` 生成当前计数/树（异常时退回空快照并显示读取告警，不阻断整页），再基于已保存设置构建摘要：拓展名卡显示「共 N 种」与最多 4 个绿色包含胶囊、3 个红色排除胶囊及「+N」「包含 X · 排除 Y」；文件夹卡显示「全部包含 / 已排除 N 个」、最多 3 个红色文件夹名与继承计数；底部说明「已保存的拓展名不会因为文件被删空而丢失」与需点保存生效。两个按钮分别调用 `openScopeSelector("extensions" | "folders")`，用最新快照与 `cloneSettings(settings)` 创建 `RecordScopeModal`；`onSave` 调用 `plugin.updateScopeSettings(selection)` 后 `refreshScopeSection()`。外部设置刷新（含保留输入分支）会重绘该只读摘要区域，不修改其他输入框。
- **实时状态**：概览卡与「数据与多端同步」状态卡通过 `renderOverview` / `renderDataStatus` / `refreshAutoInfo` 局部刷新；`refreshSettingsTabIfOpen()` 在插件提交/丢弃/冲突解决/自动记录后调用：有未保存输入时只刷新状态区（`refreshAfterExternalSettingsChange({preserveLocalInput:true})`），否则 `display()` 重绘。
- **保存与防抖**：根目录/AI 字段等文本输入 300ms 防抖保存；样式开关与关闭引导立即调用 `saveSettings()`；API Key 500ms 防抖写入密钥存储（`ApiKeyStore`），不写 `data.json`；自动小时数输入 650ms 防抖并校验（不合法不保存）；失焦/离开/重绘前 `flushPending()` 落盘；「记录范围」选择器由 `RecordScopeModal` 点「保存」时立即调用 `plugin.updateScopeSettings()` 写入（取消/关闭不写入）。`hasPendingLocalEdits()` 汇报任一防抖计时器未落盘（`saveTimer` / `secretTimer` / `autoTimer`）。
- **样式预览**：`updateStylePreview` 是独立 DOM 构建，但使用与真实渲染相同的统计/百分比/比例条数学与 D4 摘要格式：AI 关闭时显示无摘要样例并提示默认关闭；配置完整且无测试失败时展示无前缀 AI 成功样例；未配置/格式无效/测试失败时展示带原因的 `本地回退（…）` 样例，不把回退伪装成 AI。
- **AI 设置**：`computeBaseAiState` 计算 off / checking-key / unconfigured（缺字段/缺 Key/非法 URL）/ ready；连接测试使用 `OpenAiCompatibleSummarizer.testConnection`（16 token 极短请求，不发送笔记）；测试状态变化时清理旧测试结果并局部更新徽标与预览。隐私说明明确只发统计、笔记名与截断 diff；Key 只在本机。内部旧合并摘要能力不在 UI 暴露。
- **数据与多端同步**：本机待记录状态卡、打开面板/回顾/刷新状态/清空待记录按钮、折叠的同步边界与两类副本说明、单文件限制提示更新为按月存放在 `YYYY-MM.md`，单月接近上限（约超过 4 MB）建议手动归档或整理已有记录（静态文字，无实时检测）。
- **外部设置刷新**：`refreshAfterExternalSettingsChange({preserveLocalInput})`：保留输入时只刷新自动信息、概览、引导、数据状态、样式预览、AI 状态与记录范围摘要；否则整页 `display()`。不主动保存或覆盖用户输入。

### 8.4 弹窗（`modals.ts` 与 `ui/scope-modal.ts`）

- 保持导出 `ConflictModalInfo`、`ConflictModalHost`（`getConflictInfo`、`resolveConflict`，可选 `openPath`）、`ConflictModal`、`ConfirmModalOptions`、`ConfirmModal`。
- `ConflictModal`：将 `target-drift` / `target-missing` / `target-unstable` / `verify-failed` / `write-failed` 映射为人话标题与原因，保留原始细节作次要说明；展示目标路径（或「当前不存在」）、发生时间、本地保留数量与字数及「已保留」徽标、可聚焦滚动的完整待记录路径列表；两个选择卡片「追加到最新笔记（推荐）」「另存为副本」带后果说明（追加模式按固定月记写入，副本含日期标题）；弱化的「稍后处理」只关窗；「打开目标笔记」支持 Ctrl/Cmd 新标签打开；操作时就地显示忙碌、成功或失败信息（错误不清空上下文）；成功后的结果/收尾视图可关闭。窄屏下卡片堆叠，键盘焦点可见。
- `ConfirmModal`：保持现有 API 与确认/取消/错误语义，带忙碌态、警告提示与键盘/aria 文本；用于清空全部、按笔记丢弃待记录等不可恢复操作的二次确认。两者不使用 `alert`/`confirm`/`prompt`。
- `RecordScopeModal`（`src/ui/scope-modal.ts`，2026-12-28 新增）：独立于冲突/确认弹窗的 `Modal` 子类，入口只来自设置页「记录范围」。它不直接读写 Vault 或持久化设置：快照与保存回调均由设置页/插件宿主注入；保存成功后关闭，失败时保留并就地报错。DOM/交互细节见 §3.8；不提供弹窗 `alert`/`confirm`/`prompt`。

### 8.5 v1.3.1 真实使用修复

- **问题（真实 Obsidian 1.15 使用 v1.3.0 反馈）**：① 打开回顾视图一直显示“暂时无法读取记录”；② 设置页显示不全/缺项，且实际已打开设置却提示“无法自动打开设置页”。
- **回顾模型重建时机**：旧流程在 `initialize()` / `loadScope()` 加载完成把 `this.model = null` 后再 `render()`，而旧 `render()` 只在 `this.model` 非空时 `rebuildModel()`，空模型直接落入错误态。修复：当 `hasLoadedOnce && !loading && !loadError` 时，`render()` 始终从 `currentEntries` 重建模型（首次加载、切换范围/筛选、刷新都走同一路径），并给 `buildFullBody` 加错误兜底。纯模型单测覆盖不到 `ItemView.onOpen()` 的 DOM 渲染路径。v1.4.0 回顾按新模型读取，仍保留这一重建与兜底逻辑。
- **`addClass` token 语义（设置页缺项根因）**：真实 Obsidian 的 `HTMLElement.addClass(...classes)` 把每个参数直接传给 `classList.add`，不按空格拆分；v1.3.0 的 `settings-tab.ts` 两处 `addClass("a b")`（其中一处是当时的模板输入框 `ncl-settings-input ncl-settings-input--mono`，v1.4.0 已随模板移除；另一处是排除目录文本域 `ncl-settings-input ncl-settings-textarea`）在真实 Obsidian 抛 `DOMTokenList` 错误，中断 `renderLocationSection` 之后的分区。修复：改为 `addClass("a", "b")` 分开传参，v1.4.0 继续保持。只有 `Setting.setClass("a b")` 与 `createEl({ cls: "a b" })` 接受带空格字符串；DOM mock 必须不拆分空格，否则会漏掉此类问题。
- **设置分区容错与诊断**：各分区渲染经 `safeRender` 错误隔离，单分区失败不拖垮整页；补充状态兜底与诊断摘要；`Setting.setHeading()` 真实类名为 `.setting-item-heading`，根 `styles.css` 与 `src/ui/styles/settings.css` 同时匹配 `.setting-item:is(.set-heading, .setting-item-heading)`。v1.4.0 每个分区（含重写后的「记录位置与周期笔记」与只读预览）仍经 `safeRender`。
- **`openSettings` 在 `Modal.open()` 已打开时不误报**：Obsidian 的 `Modal.open()` 先挂载并置 `isOpen = true`，再同步调用 `onOpen()`（设置页 `display()`）；渲染异常冒泡到 `openSettings()` 的 catch。修复：分开捕获设置打开路径的异常，并在设置 modal 已打开时不弹“无法自动打开设置页”失败 Notice（保留必要的错误日志/诊断）。
- **验证边界**：v1.3.1 当时经真实 Chromium + 忠实 Obsidian DOM harness（`addClass` 不拆空格、mock API）验证回顾四视图与设置页 17 项/5 标题无诊断错误。v1.4.0 子任务再次在临时 Chromium DOM + mock Obsidian API harness 中验证**设置页 25/25、回顾视图 71/71**；仍是模拟 DOM/mock API，不等同真实 Obsidian 1.15 实机复验（待用户），也不涉及真实双端 Sync 验收。

## 9. 回顾视图与活跃记录（v1.4.0）

### 9.1 只读数据流、缓存与生命周期

- 纯模型集中在 `src/core/record-history.ts`（无运行时 `obsidian`）；解析入口 `parseHistoryFile`（基于 `parseRecordFile` + `monthly-note.ts#parseDayHeading`），时间线构建入口 `buildRecordTimeline(files, { mode, anchor, today, filters, root | settings, limit })`。索引与缓存只在内存，不落盘、不新增同步文件、不调用 AI 或网络。
- `ReviewView extends ItemView` 在 `main.ts` 通过 `registerView(REVIEW_VIEW_TYPE, leaf => new ReviewView(leaf, host))` 注册；`createReviewHost()` 提供 `getSettings`、`openRecordNote(path, line, newTab?)`、`openSourceNote`、`openRecordPanel`、`openTodayRecord`、`openSettings`。`openReviewView()` 在主工作区用 `getLeaf("tab")` 新建页签（已有则直接显示），不新增存储。
- **只列根目录直属月记**：`ReviewView.listRootFiles(settings)` 用 `normalizeHistoryRoot(destinationRoot)` 后从 `vault.getMarkdownFiles()` 仅保留 `isMonthlyRecordInRoot(file.path, root)` 的文件（即直接位于 `<root>/` 下、文件名严格 `^(\d{4})-(0[1-9]|1[0-2])\.md$`），按路径排序。旧版按日/周/月/季/年/自定义模板文件、两类冲突副本、嵌套子目录文件、未知文件**根本不会进入读取列表**（不调用 `cachedRead`、不展示、不计数、不计读取失败）。`rootMarkdownCount` 等于月记文件数（不是根内全部 Markdown 数）。
- **初始化与默认月份**：`initialize()` 清空状态后取 `allFiles = listRootFiles(settings)`；先读取当前自然月的月记并判断是否有 `recordCount > 0` 的月记记录；若当前月没有，则按月份起点倒序遍历更早的月记（仅 `period.kind === "month" && dateKnown && !isConflictCopy` 且 `start < currentMonth`），读取并取第一个 `recordCount > 0` 的过去月份作为初始 anchor，同时把 `currentEntries` 设为该月条目；仍无则留在当前月。默认显示月视图。
- **读取与缓存**：`vault.cachedRead` 最多 3 路并发；缓存键 `path|mtime|size`，命中复用 `ParsedHistoryFile`；`pruneCache` 清理已不在当前读取集合（仅月记）的文件；加载版本号 `loadVersion` 丢弃过期异步结果；`selectFilesForRange` 对周/月/年按 `periodMatchesRange(parseRecordPeriod(file.path), mode, anchor)` 只挑选月份有交集的月记文件（`all` 返回全部月记），具体日期过滤由历史模型按每条记录的 `dayKey` 完成。
- **事件**：监听 `create` / `modify` / `delete` / `rename`，只处理记录根内 Markdown 对应缓存；300ms 防抖后按 dirty 路径失效缓存并刷新；加载中收到事件时标记 `pendingVaultRefresh`，完成后补刷。手动「刷新」清空缓存并保留筛选/滚动/焦点；普通刷新保留滚动与焦点（`data-ncl-focus`），切换范围重新渲染，初始化重置滚动。
- **关闭**：`onClose` 递增版本、清理事件定时器与搜索定时器、`vault.offref` 解除所有监听、断开 ResizeObserver、清空缓存/当前条目/模型引用与 DOM。
- **读失败**：单文件读取异常计入 `readFailureCount` 并跳过，页脚显示「有 N 篇记录笔记暂时无法读取，刷新重试。」与重试按钮；根目录非法或整体异常显示错误态「暂时无法读取记录」+ 刷新重试 / 检查记录位置。全程不写回、不删除、不自动修复。v1.3.1 的「加载完成始终从 currentEntries 重建模型（`hasLoadedOnce && !loading && !loadError`）+ `buildFullBody` 渲染兜底」保留，`initialize()`/`loadScope()` 的 catch 分支也有安全状态与提示。

### 9.2 月记与日期识别口径（`parseRecordPeriod` / `parseHistoryFile`）

| 文件名（根目录直属，去 `.md` 前完整匹配） | `kind` | 区间（本地时区） | 校验与说明 |
| --- | --- | --- | --- |
| `YYYY-MM.md`（如 `2026-12.md`） | `month` | `[当月 1 日 00:00, 下月 1 日 00:00)`，`dateKnown: true`，`dateKey: null` | 四位年、两位月 01–12；`label = "YYYY 年 M 月"`。记录日期放在每条记录的 `dayKey` 上，不放在 period 上 |
| 其他文件名（`YYYY-MM-DD.md`、`YYYY-Www.md`、`YYYY-Qn.md`、`YYYY.md`、自定义、任意副本、嵌套等） | `unknown` | 无区间、`dateKnown: false`、`start/endExclusive: null` | 若文件名含 `.冲突副本-` 或 `.sync-conflict-`，`isConflictCopy` 为 true；模型/视图均**忽略** unknown 与副本，不把它们计入任何计数 |

- `parseRecordPeriod` 只按文件名识别；**只有 `YYYY-MM.md` 返回 `month`**，旧的按日/ISO 周/季/年解析分支已从记录周期模型移除（旧的 ISO 周/季/年周期解析辅助不再用于识别）。`isMonthlyRecordInRoot(path, root)` 进一步要求 `path === root + "/" + fileName`（根目录直属，不在子目录中）。
- `parseHistoryFile(input)` 流程：
  1. 规范化路径、取 `fileName`、`period = parseRecordPeriod(path)`；用 `parseRecordFile(raw)` 解析所有源码行与记录行（保留 `raw/text/eol/index`，供打开定位与既有行解析复用）。
  2. 只为 `monthPrefixOf(period)` 非空（`period.kind === "month" && dateKnown && !isConflictCopy`，取 `YYYY-MM`）的月记扫描每日标题：`currentDayKey = null`；逐 `base.lines`：
     - `parseHistoryDayHeading(fileLine.text)`（即 `monthly-note.ts#parseDayHeading`，容忍行首 BOM；仅精确 `## YYYY-MM-DD` 合法日期）非空时：只有 `headingDay.startsWith(monthPrefix + "-")`（属于文件当月）才令 `currentDayKey = headingDay`，跨月日期标题令 `currentDayKey = null`；继续下一行。
     - 否则若 `HISTORY_ATX_HEADING_RE`（`^\\uFEFF?#{1,6}(?:\\s+|$)`，任意 1–6 级 ATX 标题，包括无效日期、手工其它标题）命中：`currentDayKey = null`（关闭当前日期区块）；继续。
     - 否则若 `currentDayKey !== null && fileLine.record`（该行被 `parseRecordFile` 解析为有效单行记录）：把 `{ ...fileLine.record, dayKey: currentDayKey }` 放入 `datedRecords`（按行索引）。
  3. `buildFilteredParsedFile(base, datedRecords)`：保留原始行号与行结构，但 `parsed.recordLines`、`parsed.groups` 只包含带 `dayKey` 的有效记录；`ParsedHistoryFile.recordLines = parsed.recordLines`、`recordCount = parsed.recordLines.length`。**有效日期区块之外的记录（标题之前、无标题/无效标题/其它标题/跨月标题下）全部不计入**；`ParsedHistoryFile.raw` 仍保留原文。
- **范围与过滤**：`createHistoryRange(mode, anchor)` 周 = `getWeekStart(anchor)` 起 7 天（周一起始）、月 = 自然月、年 = 自然年、全部 = 无界。`buildRecordTimeline` 先按根目录直属月记且 `period.kind === "month" && dateKnown && !isConflictCopy` 过滤（若提供 `options.root`/`settings.destinationRoot`，要求 `path === root/fileName`），再选 `recordCount > 0` 且 `periodMatchesRange(entry.period, mode, anchor)`（月份区间相交）的候选月记；对每个候选月记的每条带 `dayKey` 记录用 `isDayKeyInRange(dayKey, range)` 按**记录日期局部公历日**过滤（`all` 无界）——因此周/年跨月文件只显示范围内的日期，同一天多条记录全部保留。`periodMatchesRange` 仅决定是否读取该月记文件，不会把整月记录带进更细范围。
- **日期区块分组**：`buildDayGroupsForEntry(entry, range)` 对每条带 `dayKey` 且在范围内的记录构造 item（`id = "${entry.path}|${record.lineIndex}"`、`targetPath = entry.path`、`fileName`、`lineIndex`、`record`、`periodInfo = entry.period`（月周期）、`dateKey = dayKey`、`isMerged = isMergedRecord(record)`、`normalizedSourceKey`、`sourceDisplayName` 等），按 `targetPath#dayKey` 分组；组对象含 `groupKey`、`targetPath`、`fileName`、`dayKey`、`displayLabel = "${dayKey} · 周${HISTORY_WEEKDAY_LABELS[weekday]}"`、`dateKnown: true`、`isConflictCopy: false`、`periodInfo`、`records`、`recordCount`、`shownCount`。组内记录按 `lineIndex` 降序（同索引按 id），组间按 `dayKey` 字典序降序、同日按 `targetPath` 升序；筛选后 `regroupFiltered` 保持组顺序与组内顺序，只保留有匹配项的组。
- **活跃计数 `buildActivityCounts(files, year?)`**：仅处理 `isMarkdown` 且 `period.kind === "month" && !isConflictCopy` 的文件；遍历其 `recordLines` 的 `dayKey`，合法日期则在 `counts[dayKey]` 上加 1（同一日期所有月记文件的记录相加；无 `dayKey` 不计；按 `year` 过滤 `dateKey` 年份）。旧文件/副本根本不进入 `recordLines`；`Month`/`Year` 日历纯函数（`buildWeekActivity` / `buildMonthActivity` / `buildYearActivity`）逻辑保持。
- **模型兼容字段**：`scopeNonDayRecordCount = 0`、`hasNonDayRecordFiles = false`、`unknownDateFileCount = 0`、`conflictCopyFileCount = 0`、`unrecognizedAndCopyFileCount = 0`、`scopeUnknownOrCopyRecordCount = 0`、`scopeDayRecordCount = scopeItems.length`、`scopeDayFilesWithRecords = scopeItems 涉及的不同月记数`、`filesInRootWithRecords` / `rootRecordCount` 基于根目录直属月记有效记录；`scopeCount = scopeItems.length`。旧版「未知/副本仅在全部展示」的模型字段保留为 0，但 UI 不再展示对应提示。

### 9.3 活跃记录口径（GitHub 风格，`--ncl-activity-0..4`）

- 强度分档 `activityLevel(value, max)`：`max <= 0` 或 `value <= 0` → 0；否则 `ceil(value / max * 4)` 截断到 1–4。周/月视图的 `max` 取该周/该月内所有日期的最大计数；年视图取全年 12 个月共用的年度最大计数，使 12 个迷你月历强度可横向比较。全部范围不画日历，只统计总计数与有记录天数。
- `buildWeekActivity(anchor, counts, today)`：周一至周日固定 7 天，含日期、星期索引、计数、强度、`isToday`；返回合计与有记录天数。`buildMonthActivity(year, month, counts, today)`：7 列（周一为首列）、行数 = `ceil((月首偏移 + 天数) / 7)`（4–6 行）、含前后补位（`isPadding`）；闰年 2 月 29 天。`buildYearActivity(year, counts, today)`：固定 12 个迷你月历，含年度合计与有记录天数。所有日期计算用本地时区与可注入 `today`；今天格在周/月/年视图中标识。
- **默认月份锚点**：`ReviewView.initialize` 当前月有已识别记录则保持当前月，否则向前找最近有记录的月记月份（纯函数 `pickDefaultMonthAnchor` 同样供纯模型/单测使用）；「今天」回到今天所在周期。
- **日期归属与计数**：日格计数来自 `buildActivityCounts`（按每条记录所在当月合法 `## YYYY-MM-DD` 区块的 `dayKey` 累计，旧式合并行若存在也计 1 条）；无标题旧行、跨月/无效标题下的行、旧格式文件、副本、嵌套/未知文件均不计数。活跃卡副注/aria 为「按每日标题统计」，提示 title 说明按月记内每日标题归属日期、标题之前或不属于当月内容不计入日格。
- **点击日格下钻**：`filters.dayKey` 只匹配 `item.dateKey === dayKey` 的记录（不再要求 `periodInfo.kind === "day"`；月记内跨日期区块时只筛选当天记录）。再次点击同格或移除筛选清除；年视图点击月份标题切到该月「月」视图；日格按钮采用 roving tabindex（仅当前日期 tab 停靠），方向键按 ±1 天/±7 天移动，`Home`/`End` 到范围首/末日期，年视图中 `PageUp`/`PageDown` 跳到上/下月同一天（不跨出本年度）并移动焦点；`Enter`/`Space` 保留按钮原生激活；每个日格带完整 `aria-label`（日期、星期、条数）。
- 不再绘制/提示旧版「当前记录模板不按天拆分，活跃图无法按天统计」：模型 `hasNonDayRecordFiles=false`、`scopeNonDayRecordCount=0`，旧模板文件已被忽略；「全部」说明行显示全部时间总记录数并提示切换到周 / 月 / 年查看活跃记录，不再显示未知/副本计数。筛选不改变活跃计数（活跃图与范围统计使用同一时间范围切片的全部有效记录，不因搜索/来源/状态/日期筛选变化）。

### 9.4 时间线、统计、筛选、搜索与分批

- **排序与分组**：时间线按日期区块分组（同一月记同一天为一个 `RecordTimelineGroup`，`displayLabel = YYYY-MM-DD · 周X`）；组按日期倒序，同日按 `targetPath` 升序；组内按源文件行号倒序（最新记录在前），旧式合并行若存在仍在原位置并作为 1 条记录。每张卡片保留 `lineIndex` 用于打开并定位。
- **统计 `computeRecordStats`**：记录条数（旧合并行计 1）、涉及笔记数（规范化 `linkTarget` 去重）、净变化字数（只累加有合法 `stats.total` 的行）、`missingStatsCount`（缺统计行数）、已删除/封存/合并计数。概览在 `missingStatsCount > 0` 时注明「不含 N 条缺少统计的记录」。
- **筛选**：`statuses` 多选 `deleted | merged | sealed`，组内 OR；不同维度之间 AND（状态、来源笔记、搜索、指定日期）。AI 摘要、本地回退、旧本地合并与无摘要记录都进入同一时间线，摘要正文仍参与搜索语料。`isMergedRecord` 以 `merge-` 标记前缀（或旧 `merged: true` 兼容）判定，仅在旧式合并行存在时命中，新写入不会产生。`normalizeHistoryFilters` 去重、规范化来源键与空值。
- **来源笔记**：`buildSourceRanking(items, 5)` 按规范化来源键聚合，显示别名或链接末段名，降序取前 5；排名基于所选范围（并只受 `dayKey` 限定，不受其他筛选影响），使侧栏选项不会因选中而消失；选中来源后按 `normalizedSourceKey` 精确匹配，即使不在前 5 也保留已选来源描述。
- **搜索**：`searchText` 小写语料包含别名、链接目标、规范化路径、显示名、摘要正文、记录文件名、月记 baseName、月标签、完整路径以及记录日期 `dayKey`；`query = search.trim().toLowerCase()` 作为字面子串 `includes`（不是正则）；UI 输入 150ms 防抖（IME 组合输入期间不触发），`Enter` 立即应用，`Esc` 清空。
- **分批**：`sliceTimelineForDisplay(groups, 30)` 按日期区块组顺序截取前 `limit` 条记录（可以截断在某组内，保留分组结构为前缀切片）；返回 `shownCount/totalCount/hasMore/remainingCount`；UI「加载更早记录 · 剩余 N 条」每次把可见上限 +30 并保留滚动；筛选、搜索、切换范围/周期或清空条件将上限重置为 30。
- **打开行为**：卡片与时间按钮调用 `host.openRecordNote(targetPath, lineIndex, newTab)`；`main.openRecordNote` 用 `getLeaf(newTab ? "tab" : false)` 打开对应月记，源码模式将光标移到目标行并滚动，阅读模式用临时状态 `{line: lineIndex}` 尽力定位，定位失败只记录警告不阻断打开；`↗` 按钮调用 `openSourceNote` 并阻止冒泡，已删除来源禁用。`main.openPath` 复用同一逻辑供冲突弹窗打开目标。
- **UI 结构**：窄屏单栏（概览在结果上方），宽度 ≥ 820px 时左侧 240px 粘性侧栏（概览 + 只读页脚）+ 右侧主栏（搜索、筛选摘要/清除、结果元信息、时间线、读取失败提示）；`ResizeObserver` 更新宽度档位。筛选清除芯片、状态筛选、来源按钮、摘要展开/收起、分页按钮均带 focus key 保持键盘焦点；另有一个 `aria-live="polite"` 状态区播报当前显示条数。v1.3.1 的加载后重建与渲染兜底保留。

## 10. 阅读视图记录增强（v1.4.0）

- **纯模型 `src/core/reading-model.ts`（v1.3 起，v1.4.0 保留并继续只读识别旧合并行）**：
  - `buildRecordViewMeta(rawLine)` 识别单行记录：时间/范围、wikilink 别名、已删除/封存状态、`merge-` 合并标记（旧合并行只读识别）、统计、比例（含真实内联条 HTML 或省略）、摘要类型（`ai-legacy` / `ai-plain` / `local-fallback` / `local-merge` / `none`）与 `kind`；对损坏/不确定/多行/非法标记返回 `null`。
  - `findRecordSourceLines(sectionText)` 逐物理行分类，代码围栏（反引号/波浪线）内一律 `other`；记录候选必须从列 0 以 `- ` 开头并带合法行尾标记（`## YYYY-MM-DD` 标题行本身不是记录候选）。
  - `planRecordListMapping(sectionText, renderedItemCount)` 保守全有或全无：节内必须含 `%% ncl:`；节内除有效记录外不得出现任何会产生额外列表项的来源结构（手写/有序/任务/嵌套列表、引用块、缩进代码、代码围栏、HTML 块/列表标签、脚注、分隔线、游离标记）；有效记录数必须等于渲染的 `li` 数量且 `> 0`；全部满足时按文档顺序一对一映射，否则返回 `null`。
  - `buildRecordClassNames(meta)`：`ncl-record-item`、`ncl-record-kind-<kind>`、`ncl-record-has-summary|no-summary`、`has-stats|no-stats`、`has-ratio|no-ratio`、`ncl-record-deleted`、`ncl-record-sealed`、`ncl-record-merged`、`ncl-record-snapshot-some`；`buildRecordDataAttributes(meta)` 输出 `data-ncl-kind/-summary-format/-deleted/-sealed/-merged/-snapshot/-has-stats/-has-ratio/-time`。
- **`src/ui/reading-view.ts`**：`registerReadingEnhancer(plugin)` 调用一次 `plugin.registerMarkdownPostProcessor`（随插件卸载由 Obsidian 注销）；`enhanceReadingElement` 是导出给隔离调试的纯 DOM 入口。只对已匹配的 `li` 添加 class 与 `data-ncl-*` 属性，不 wrap、不移动、不删除、不改文本、不加事件/定时器/子组件；已处理元素幂等跳过；所有异常捕获后 `console.warn` 并保持 DOM 原样，先校验全部目标再一次性写入避免半处理。它只作用于打开笔记的展示 DOM，不会让插件读取旧格式文件参与回顾或写入，也不改写任何旧行。
- **样式 `src/ui/styles/reading.css`**：所有选择器限定在 `.markdown-preview-view` / `.markdown-rendered` 下的 `li.ncl-record-item` 或 `.ncl-ratio-bar`；卡片层次、AI/本地来源左边色、删除虚线、旧合并行双线左边、封存点线右边、长链接/摘要换行、比例条 72px 圆角条；`@supports selector(:has(*))` 内为含 `.ncl-ratio-bar` 的 `li` 提供 CSS-only 渐进兜底卡片样式（嵌入/悬停预览拿不到节信息时仍可受益）；打印保留比例条颜色并避免拆行；无动画，`prefers-reduced-motion` 下禁过渡。未改动根 `styles.css` 之外的运行时结构（根文件已整合本片段）。
- **降级路径**：`getSectionInfo` 不存在/返回 null/文本不含 `%% ncl:`/含手写列表等不安全结构/`li` 数量不符 → 该节不做任何增强，保持 Obsidian 原生渲染；不支持 `:has()` 的浏览器只跳过兜底规则；未来阅读视图 DOM 结构变化最多导致不再添加样式，源 Markdown 与记录本身始终可读、可用。
- **验证状态**：`reading-model.test.ts`（28 用例）覆盖纯模型；v1.4.0 **尚未在真实 Obsidian 1.15 阅读视图做界面冒烟**（含嵌入、悬停预览、打印、主题切换与日标题下的列表分区映射）。现有 v1.2 截图中的阅读样式是旧按日文件与旧摘要前缀，不是 v1.4.0 验证。

## 11. 同步数据安全与并发加固（D5，v1.4.0）

### 11.1 数据归属与 Sync 边界

| 数据 | 位置 | 随官方 Sync 同步？ | 设计约束 |
| --- | --- | --- | --- |
| 待记录 diff | `local/pending/` | 否（插件子目录被跳过） | 只在本机；不进 `data.json`/笔记；外部源覆盖/删除时封存保留；旧 pending 仍可提交到固定月记 |
| 目标指纹 / 运行态 | `local/targets.json`、`local/runtime.json` | 否 | 各设备独立校验与计时；targets 键为月记路径，旧路径条目保留无害 |
| API Key | `app.secretStorage`（旧版回退 `local/secrets.json`） | 否 | 按设备；不进 `data.json`、日志、文档；缺失时不冒用他机 Key |
| 插件设置 | 顶层 `data.json` | 是（需开启社区插件同步） | 只放跨设备共用设置（12 个字段：`destinationRoot`、`autoCommitHours`、`excludedFolders`、`includedExtensions`、`excludedExtensions`、`showWordCount`、`showRatioBar`、`showAiSummary`、`aiBaseUrl`、`aiModel`、`aiTimeoutSec`、`onboardingDismissed`；无 `pathTemplate`）；外部改写重载合并；不放 pending/缓存/临时 UI 状态 |
| 固定月度记录 | `<destinationRoot>/YYYY-MM.md`（根目录直属） | 是（受 Sync 设置与单文件上限约束） | 每日 `## YYYY-MM-DD` 标题 + 独立单行记录；正常 append、异常乱序才精确插入（modify 保留其余字节）；指纹校验、稳定性复读、独立行回读、冲突保留 pending、不自动拆分；旧版记录文件不再读取（原文件保留磁盘） |
| 两类冲突副本 | 记录根目录 Markdown | 是（普通 Markdown） | 永不自动删除/改写/合并；插件副本含日期标题；回顾忽略所有副本（不读取/不展示/不计数） |
| 回顾缓存 / 面板最近结果 | 内存 | 否 | 只读/会话内；关闭即清空 |

- 官方 Sync 对插件目录只同步顶层 `manifest.json`、`main.js`、`styles.css`、`data.json`；`data.json` 的 `onExternalSettingsChange()` 在类型声明中自 1.5.7 可用，`minAppVersion: 1.6.0` 可安全使用。设备本地存储 API（如 `App.saveLocalStorage`，1.8.7+）未被用作必要依赖：v1.3 的记录面板最近结果与回顾视图状态都只在内存中。
- 单文件同步上限（Standard 5 MB / Plus 200 MB）：插件不会自动拆分、删除或迁移记录笔记。**当前只在设置页的同步说明中静态提示**「记录按月存放在 `YYYY-MM.md`；单月笔记接近上限时（约超过 4 MB）建议手动归档或整理已有记录，避免单个同步文件过大」，**没有**按实际文件大小实时检测、阈值警告或面板提示的实现，也不会自动把一个月拆成多个文件（与计划 S8 的理想提示有差距，列为待办/已知边界）。
- 官方 Markdown 冲突处理（自动合并或 `.sync-conflict-YYYYMMDD-HHMMSS.md` 冲突文件）由 Sync 与各设备同步设置决定，插件无法控制；真实行为依赖 §8.6 双端验收（当前未执行）。若自动合并把月记记录行拼到别的行、破坏日期标题或插入到非预期位置，回读/写入校验会按冲突或失败处理并保留 pending，不静默修复/去重。
- 旧版记录文件与新固定月记并存于记录根目录时，Sync 仍会同步这些旧 Markdown，但插件不读取、不迁移、不删除、不计入回顾/活跃；是否保留/清理由用户自行决定（建议先备份）。

### 11.2 外部设置重载与键级三方合并

- **纯函数 `src/settings-merge.ts`**：
  - `cloneSettings` 复制 12 个当前字段并复制 `excludedFolders`、`includedExtensions`、`excludedExtensions` 三个数组；`settingsEqual` 比较全部 12 个字段（含三个数组逐项与 `onboardingDismissed`）；不再有 `pathTemplate`。`normalizeSettings` 对旧数据中的 `pathTemplate` 直接丢弃、不写回，新拓展名字段缺失时给默认 `includedExtensions: [".md"]` / `excludedExtensions: []`。
  - `applySettingsInPlace(target, source)` 逐字段拷贝到现有对象（保持设置页闭包引用的对象身份，避免外部刷新后输入绑定失效）；
  - `mergeExternalSettings(baseline, current, remote)`：以 `remote` 为底；对每个键，若 `current` 与 `baseline` 不同（本地已改，包括改成 `false` 或清空为 `null`/空数组/空字符串）则保留 `current` 值，否则采用 `remote` 值；不修改任何输入对象（返回新对象）；旧 `pathTemplate` 不参与。
- **`main.ts#onExternalSettingsChange()`**：
  1. `service` 尚未创建时直接返回（加载早期安全）；`try` 中 `loadData()` + `normalizeSettings` 得到 `remote`（旧 `pathTemplate` 被忽略），读取/归一化异常只 `console.warn` 并返回，不抛未处理错误。
  2. `baseline = persistedSettings ?? cloneSettings(settings)`；`merged = mergeExternalSettings(baseline, settings, remote)`；`applySettingsInPlace(settings, merged)` 原地更新；`persistedSettings = cloneSettings(remote)` 作为新的持久化基线。
  3. 不调用 `saveData`，不把内存写回磁盘；若 `destinationRoot` 相对 `persistedTargetConfig` 有变化（v1.4.0 只跟踪 `{ root }`，不再有 template），清除旧目标冲突并更新 `persistedTargetConfig`、按新根目录重算固定月记路径；`scheduler?.reschedule()`；若 `includedExtensions`/`excludedExtensions`/`excludedFolders` 在合并前后有变化，异步执行 `reconcileScope()` + 重建立打开笔记与非 Markdown 文件基线（失败只警告）；`refreshStatus()`、`refreshReviewViews()` 刷新界面。不删除旧月记/旧记录文件、旧 pending，也不因设置变化自动写入或迁移文件。
  4. 设置页若打开：`preserveLocalInput = tab.hasPendingLocalEdits() || !settingsEqual(merged, remote)`；调用 `tab.refreshAfterExternalSettingsChange({preserveLocalInput})`（保留输入时只刷状态区并提示已保留正在编辑的输入与载入其余更新；否则重绘并提示已载入）。`refreshSettingsTabIfOpen()` 在内部提交/丢弃/解决冲突后也遵循同样保护。
- 初始 `onload` 时 `persistedSettings = cloneSettings(settings)`；每次 `saveSettings()` 成功后同步 `persistedSettings = cloneSettings(settings)`，因此下一次外部重载能精确识别本地未保存的改动。
- 设置保存/变更遵循 `persistedTargetConfig` 的「换根目录清除旧冲突」逻辑，不删除旧目标笔记、旧 pending，也不因配置变化触发写入或迁移旧文件。

### 11.3 并发与安全加固

- **独立记录行回读（`hasStandaloneCommitLines`）**：除幂等判定用的 `hasCommitLines`（标记存在即可）外，写入后的回读要求每个本批标记位于独立记录行（该行 `startsWith("- ")` 且 `trimEnd()` 以标记结尾）。若 Sync 自动合并把记录拼到其他文本上，返回 `verify-failed` 并保留 pending，避免在记录已损坏时错误清空待记录。`modify` 精确插入后的回读同样使用该检查。
- **创建竞态**：新文件（新月份或首次写入）在 `create` 前先 `ensureParentFolders` 并再次检查 `exists`；若已被外部创建，读当前内容：已含本批全部标记 → 幂等成功；否则 `target-unstable`（不覆盖）。`create` 抛错后同样重读目标区分「外部已创建（含/不含本批标记）」与真实写入失败；已有目标仍只走 `append`/必要 `modify`，不整文件覆盖。
- **读取异常**：写入前读取目标失败时按文件是否仍存在返回 `target-unstable` 或 `target-missing`，保留 pending；追加/插入前目标消失 `target-missing`；写入后目标消失或读取失败 `verify-failed`。
- **稳定性复读**：已有目标读取后等待 `stabilityDelayMs` 再读，期间变化若已含本批标记 → 幂等成功，否则 `target-unstable`；`merge` 冲突解决模式也执行该复读。异常乱序 `modify` 同样先做稳定性复读，避免覆盖同时到达的外部修改。
- **月记写入失败与重试**：`create`/`append`/`modify` 抛错（读后确认目标不含本批标记）→ `write-failed`，pending 保留；`modify` 成功后回读失败 → `verify-failed`，pending 保留；`modify` 或 `append` 已写入但 pending 清理失败 → 重试先检查 `hasCommitLines`，全部标记已在则幂等成功，不重复写入；单测覆盖 CRLF 插入、写入失败后重试、清理失败后幂等。
- **外部源笔记**：
  - `noteDeleted(path, {external?})`：无 pending 时仅清理/重设干净基线；有 pending 且近期无本地编辑活动（10 秒编辑窗口）时按外部删除封存保留旧片段（`applyCaptureToPending` 外部处理），`deleted` 标记只用于本地删除；显式 `external` 可由调用方指定。近期的本地删除仍按删除记录处理。
  - 外部重命名：`noteRenamed` 迁移 pending、干净基线与 targets 路径；`folderRenamed` 迁移目录前缀下所有路径；随后 `main.ts` 清理旧路径的捕获计时器与提示，避免旧路径定时捕获写入错误 pending。
  - 外部覆盖：已有 pending 且无近期本地编辑时封存旧片段并从新内容继续；无 pending 的干净笔记外部变化只重设基线，不产生虚假待记录。
- **按笔记丢弃**：见 §4.3（`discardPending` 互斥执行，逐条安全删除，失败保留该项与冲突，不影响其他笔记与目标/副本/源笔记）。
- **冲突副本只读**：`isConflictCopyPath` 识别 `.冲突副本-` 与 `.sync-conflict-` 两类；`copy` 模式写入的插件副本含日期标题（ledger 传 `dayKey`），遇同名副本/冲突文件检查其是否已含本批全部标记（复用）否则递增序号另选文件名，不覆盖；记录根内的副本因记录根目录始终排除而不会被当作待记录源跟踪；回顾的 `listRootFiles`/模型只接受根目录直属月记，副本被忽略（不读/不展示/不计数）。内部旧 `mergeCurrentRecordFile` 仍拒绝副本（无命令入口）。
- **旧数据隔离**：旧 targets 条目与旧模板文件在 v1.4.0 月记写入后保持原样（`ledger.test.ts` 有断言）；`normalizeSettings` / `settings-merge` 丢弃旧 `pathTemplate`，不写回；旧 pending 可提交到新固定月记（目标由提交时设置与时间决定）。

### 11.4 D5 未验证边界（发布门槛）

- **真实双端 Obsidian Sync 验收未执行**：`docs/PLAN.md` §8.6 的 SY-1 至 SY-11（两套隔离仓库 + 独立 `--user-data-dir` + 专用 Sync 测试远端；自动合并与创建冲突文件两种模式）全部未执行；当前只有 `ledger-sync.test.ts`（21）、`ledger.test.ts`（60）、`monthly-note.test.ts`（38）、`settings-merge.test.ts`（10）、`settings-model.test.ts`（16）、`record-history.test.ts`（30）、`extensions.test.ts`（5）、`scope.test.ts`（14）等内存模拟单测（2026-12-28 口径）。
- 因此 **D5 发布门槛未关闭**，不得宣称「已兼容 Obsidian Sync」；SY-1 外部设置重载、SY-4/SY-5 双端并发追加/首次创建（现在还有同日续写与异常乱序 modify 的并发场景）、SY-7 副本、SY-9 回顾刷新、SY-10 设置页未保存输入、SY-11 单文件上限提示等都需真实环境或界面冒烟确认。
- 单文件大小提示目前只是设置页静态说明（按月存 `YYYY-MM.md`，接近约 4 MB 建议手动归档/整理），没有活动监测；未执行真实大文件与 Sync 跳过同步的验证。
- **v1.4.0 完整真实 Obsidian 1.15 实机复验未完成（待用户）**：目前只有自动单测、类型/构建检查与子任务临时 Chromium DOM + mock Obsidian API harness（设置页 25/25、回顾视图 71/71；模拟 DOM，mock API）；记录面板、阅读增强、首次引导、状态栏键盘可访问性、真实固定月记写入链路等均未经 v1.4.0 实机验证。v1.2.0 的隔离冒烟是旧按日格式与旧合并命令的历史记录，不适用于 v1.4.0；v1.3.x 的真实 Obsidian 反馈热修经验保留但不等同 v1.4.0 实机通过。

## 12. 测试策略与已知边界（v1.4.0）

- 纯核心模块（`monthly-note`、`extensions`、`scope`、`diff`、`paths`、`render`、`pending`、`ai`、`scheduler`、`settings-model`、`settings-merge`、`panel-model`、`record-history`、`reading-model`、`record-merge`、`ledger` 等）用 Vitest 单元测试覆盖边界；UI 类（`ItemView`/`PostProcessor`/Modal/设置页）依赖 `obsidian` 运行时不直接进入 Vitest 导入链，其可测规则拆到无运行时 `obsidian` 的纯模型文件。`tests/obsidian-stub.ts` 只提供 `moment`；生产 bundle 仅 external `obsidian`（及编辑器相关可选 peer），其余逻辑打包进 `dist/main.js`。
- **v1.4.0 新增/重写测试重点**：`monthly-note.test.ts`（38）覆盖日期 key/标题解析/新文件内容/`planMonthlyInsertion` 新日期区块、同日末尾追加、异常乱序 modify 的字节/EOL 保留与确定性；`record-history.test.ts`（30）按新模型覆盖根目录直属月记识别、每日标题归属、跨月/跨年日期范围过滤、日期区块分组、旧文件/副本/嵌套/未知忽略、活跃按 dayKey 计数、统计/筛选/搜索/分页；`ledger.test.ts`（60）新增固定月记路由、同日独立行、跨日/跨月、更晚日期标题存在时 modify 精确插入、CRLF 插入、modify 失败保留 pending 与重试、清理失败幂等、旧 targets/旧模板文件不受影响，以及 2026-12-28 范围追踪专项；`paths.test.ts`（10）覆盖固定月记解析/根目录校验/冲突副本命名与拓展名/目录排除；`render.test.ts`（19）新增传入 `dayKey` 的冲突副本含日期标题与非 Markdown wikilink；`settings-model.test.ts`（16）与 `settings-merge.test.ts`（10）验证无 `pathTemplate` 字段并忽略旧字段，以及两个拓展名数组的归一化/合并；`panel-model.test.ts`（31）验证固定月记目标解析。**2026-12-28 新增** `extensions.test.ts`（5）与 `scope.test.ts`（14）覆盖拓展名、范围条目、文件树、排除继承与二进制保护。
- **内部旧代码回归**：`record-merge.test.ts`（23）、`ai.test.ts`（15）中合并摘要部分与 `ledger.test.ts` 的旧合并事务用例保留，用于覆盖内部旧解析/旧合并代码不破坏安全边界与既有解析；它们不对应任何用户命令或当前宣传功能。`render.test.ts` 仍测试旧 `composeNewTargetContent`/`composeAppendPayload`（内部旧函数保留）与冲突副本旧 3 参数输出。
- **当前自动验证口径（2026-12-30 实测，v1.5.0）**：**16 个测试文件、340 个用例全部通过**；`tsc --noEmit` 0 错误；esbuild 生产构建成功（本沙箱经同版本 esbuild CLI 按 `esbuild.config.mjs` 同一配置执行，banner `record-my-learning v1.5.0`，`dist/main.js` **316,591 字节**；回顾视图悬浮提示修正在隔离测试仓库 + 真实 Obsidian 1.15.0 自测 34/34；新增 Ribbon 按钮按用户指示未再测试；随后 `normalize-eol dist/main.js`，UTF-8 无 BOM + CRLF）。2026-12-25 v1.4.0 发布时曾为 14 文件 302 用例、`dist/main.js` 285,419 字节与 `release/record-my-learning-1.4.0.zip`（12 条目、420,539 字节、四项 SHA-256 匹配）；**本轮未重建 `release/`**，旧包不含本次记录范围改动。精确命令、沙箱 `spawn EPERM` 说明与结果见 [使用手册 · 验证记录](guide.md#验证记录) 与 [README · 开发与验证](../README.md#开发与验证)。
- **模拟 DOM harness 补充验证**：历史上临时真实 Chromium + 忠实 Obsidian DOM mock + mock Obsidian API harness 验证设置页 25/25、回顾视图 71/71；2026-12-28 另用临时 Chromium 夹具（实际 `src/ui/scope-modal.ts` + 生产 `styles.css` + mock Obsidian `Modal`/`setIcon`/DOM helper）验证**记录范围选择器 20/20**（拓展名切换、保存互斥数组、文件夹展开/继承/悬浮红色胶囊/排除保存）。均为模拟 DOM/mock API 环境，不等同真实 Obsidian 1.15 实机复验，也未连接真实 AI 或真实 Sync；临时夹具已清理。
- **未验证（不得当作已通过）**：
  - **v1.4.0 完整真实 Obsidian 1.15.0 隔离仓库桌面复验与冒烟**（待用户）：固定月记创建/同日续写/跨日/跨月/异常乱序精确插入、设置页（根目录/只读预览/规则/**记录范围选择器**/无模板输入）、回顾视图（按日期区块、旧文件/副本忽略）、记录面板、首次引导、阅读增强、外部设置重载、状态栏键盘操作等只有纯模型单测与模拟 DOM harness，未经实机确认；新增的 Canvas/Excalidraw 等非 Markdown 文件在真实 Obsidian 中的修改捕获、保存/外部重载后的范围基线与真实 Modal 外观/焦点/键盘同样未实机验证；
  - 真实双端 Obsidian Sync 验收（`docs/PLAN.md` §8.6 SY-1–SY-11），D5 门槛未关闭；
  - 真实第三方 AI 服务（只有单测 mock；不连接真实服务）；
  - 移动端、Obsidian 1.6.0 最低版本实机；
  - 主题/窄屏/高对比/200% 缩放的视觉实测矩阵（样式与纯模型测试不能替代实机视觉确认）；
  - `docs/images/` 旧截图仍为 v1.2 期间旧界面/旧格式（按日文件、旧设置页模板区、旧合并结果与旧摘要前缀），待重拍 v1.4.0 新界面与新格式。
- **已知边界**：旧版按日/周/月/季/年/自定义模板记录文件全部忽略（不读、不迁移、不展示、不计活跃、不自动删除，需自行备份/清理）；旧文件若与新固定月记同名 `YYYY-MM.md` 且无日期标题，新提交会在 EOF 追加日期区块，旧无标题行被回顾忽略但保留原文件；旧 `pathTemplate` 被忽略不写回；旧 pending 可提交、旧 targets 条目无害；旧合并行/旧 `AI 总结：`/旧 `本地合并` 仅在可识别月记有效日期标题下被只读解析，不产生新合并行；记录面板预览大文件时有界降级可能省略逐行预览；回顾只识别根目录直属 `YYYY-MM.md` 与当月合法 `## YYYY-MM-DD` 标题下的记录（手工改坏标题会使相关记录不被归属/定位）；阅读增强对混合手写列表/嵌入/悬停预览等保守回退；设置页单文件大小仅静态文字提示；内部旧合并代码无用户命令入口、不保留插件级撤销；最近结果与回顾缓存只在内存；Sync 自动合并产生的重复/格式问题需用户手动整理，插件不静默去重或改写。
