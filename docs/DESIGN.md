# 设计说明：单行记录、记录面板、回顾视图与同步数据安全（v1.3.1）

> 返回文档索引：[index.md](index.md) · 使用手册：[guide.md](guide.md) · 项目入口：[../README.md](../README.md) · 作者：Meng Yi

本文件解释「Record My Learning」为什么这样拆分、待记录 diff 如何变成周期笔记里的一行记录，以及 v1.3 系列（当前 v1.3.1）的记录面板、回顾视图、阅读增强与多端同步数据安全边界。涉及可验证结果时只写实际执行过的检查，未验证项在[第 12 节](#12-测试策略与已知边界v131)单独列出。

> **命名约定（v1.3 起）**：插件显示名 `manifest.name` 为 **`Record My Learning`**（各单词首字母大写、以空格分隔，用于插件列表、设置页标题、用户提示与冲突副本标题）；插件 id 为 **`record-my-learning`**（Obsidian Manifest 要求 id 仅使用小写字母与连字符），安装目录、项目目录、包名、发布目录与 zip、命令 id 前缀与视图 id 沿用 `record-my-learning`，**显示名与文件夹名不同**。行尾 `%% ncl:… %%` 标记与 `ncl-*` CSS 类名属于已落盘的兼容格式，故意保留旧前缀，不随更名或版本升级变化。

## 1. 核心原则

1. **目标笔记是唯一的持久化出口**：pending、targets、runtime 都只在本机隐藏目录；记录内容只有提交成功后才进入周期笔记。
2. **一行一条记录**：每篇有净变化的笔记（或封存片段）只渲染为一个 Markdown 列表行，不含标题、加粗、空行或多行 Callout。
3. **只追加，不改写**：已有目标通过 Obsidian `Vault.append` 只追加本次新行，原有字节不动；连续记录之间不插入空行或标题。
   - 唯一例外是用户显式执行的「合并当前记录文件记录」命令（见第 6 节），它会替换/删除被合并来源组的旧记录行。
   - 两类冲突副本（`.冲突副本-*` 与 `.sync-conflict-*`）不是可合并来源：插件永不自动删除、改写或合并它们。
4. **本地 pending 只增不丢**：源笔记被外部覆盖/删除时，已经捕获的片段会被封存（`sealed`），不会被新内容覆盖掉。
5. **清空 pending 必须晚于写入校验**：任何冲突、写入错误、回读失败都不清空。
6. **重复执行安全**：每个提交的每一行带唯一 `%% ncl:<commitId>:<index> %%` 行尾标记，清理失败后的重放不会重复追加。
7. **展示层只读**：记录面板、回顾视图、阅读增强只读取本机状态或笔记，不写文件、不调用 AI、不联网、不新增存储。记录面板的动作全部通过宿主接口交给服务层；回顾视图只在内存中缓存；阅读增强只添加 CSS 类与 `data-ncl-*` 属性。
8. **格式唯一变化是 D4**：成功 AI 摘要不再写「AI 总结：」前缀；本地回退/本地合并保留标签；旧格式只读兼容不改写（见 §3.6）。其余字段、分隔符、行尾标记与追加协议不变。
9. **D5 数据归属不可越界**：设备本机数据（pending/targets/runtime/密钥）只在本机；`data.json` 只放跨设备设置；周期笔记只追加/校验/保留；冲突副本只读保留；真实双端 Sync 验收完成前不宣称兼容 Sync（见第 11 节）。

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

- **净变化**：每个片段的统计都重新计算 `diffStats(baseText, headText)`，而不是把每一步的统计相加；反复增删、改完又改回不会虚增。
- **多片段**：通常只有一个活跃片段；外部同步覆盖一个已有本地修改的片段时，旧片段变成 `sealed`，并从同步后的内容开始一个新的活跃片段。提交时每个有净变化的片段各占一行，封存片段带 `（同步前快照）`。
- **零净变化**：只有无净变化片段的笔记不写目标，只清掉 pending churn；若同批还有别的笔记，其他笔记照常提交。
- **v1.3 新增 `discardPending(paths)`**：只移除给定路径的 pending（走互斥锁与安全删除），不新增任何持久化字段，也不改 pending 文件 schema；详见 §4.3。

### TargetRecord（`local/targets.json`）

```text
targets[targetPath] = {
  lastHash: string,       # 上次成功写入（或显式接受）后的目标原文 hash，raw 文本
  lastCommitAt: number,
  lastCommitId?: string
}
```

Hash 使用 cyrb53（53-bit，base36）。冲突检测比较目标笔记原文 hash；正常追加后，下一次读取的 hash 与回读时保存的 hash 一致。

### 本地目录为何不参与 Obsidian Sync

Obsidian Sync 在开启「已安装的社区插件」时只处理插件顶层四个文件 `manifest.json`、`main.js`、`styles.css`、`data.json`；子目录、临时文件、点文件不会同步。`local/` 是 `record-my-learning/` 的普通子目录，所有 pending、校验状态、运行状态都放在这里。API Key 不写入 `data.json`，而是用 `app.secretStorage`（旧版回退 `local/secrets.json`）。v1.3 的回顾缓存与记录面板最近结果只在内存中，不落盘、不进 `data.json`。数据归属完整表见 §11.1。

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
- `entryKeys = sourcePath \0 segment.id \0 stepIds...`；`commitId = hash(sorted(entryKeys)).slice(0,14)`。同一批 pending 步骤重试得到相同 `commitId`；加入新步骤后会产生新的 `commitId`。
- 目标路径由**本次提交时刻**经 moment 模板解析。`sourcePath === targetPath` 的 pending 会被跳过并列入 `skippedTargetNotes`。
- 零净变化笔记在此阶段被清理并记入 `clearedNotes`；若没有任何有净变化的块，返回 `nothing`，不会触碰目标。
- `plan.notes` 按源路径排序，块内按时间顺序；最终展平为 `blocks`，索引 `0..N-1` 对应行尾标记序号。

### 3.5 摘要

- 仅在 `showAiSummary` 为真时为每个块生成摘要，最多 3 路并发。**新安装默认 `showAiSummary = false`（D2）**；已有显式设置保留，缺失时回退为关闭。
- 缓存 key = `hash(baseText) | hash(headText) | aiBaseUrl | aiModel`；命中则直接复用，不发请求。
- 成功 AI 摘要（`SummaryRecord.source === "ai"`）和「未配置 AI」本地回退（`source === "local"`）写入 `segment.summary` 并尽快持久化；临时失败（HTTP/超时/空响应）只在本次块内使用，不写缓存，下次提交可重试。
- 关闭「AI 总结」时不给块附加 summary，不改历史缓存；重新打开且 key 未变时可复用旧缓存。
- 摘要文本经 `sanitizeSummary` 清洗为单行并截断长度，避免把一条记录拆成多行。摘要输出格式按 D4：AI 成功只写正文，本地回退保留 `本地回退（原因）：` 前缀。

### 3.6 单行渲染与 D4 摘要格式

`src/core/render.ts` 的 `renderCommitLines({ plan, style })` 为每个 block 生成且仅生成一个字符串，内部不含 `\n` / `\r`：

```text
- <HH:mm> [[源路径|别名]] [（同步前快照）] [ · 改 N 字（+A / -D / ~M）] [ · 🟨x% 🟩y% 🟥z% <inline bar>] [ · 摘要段] %% ncl:<commitId>:<index> %%
```

- 时间统一取 `plan.createdAt`（提交时刻，本地时区 `HH:mm`）。
- `~~[[源路径|别名]]~~（已删除）` 表示删除。
- 字数样式：`改 N 字（+A / -D / ~M）`，`N = A + D + M`。
- 比例样式：三色按 黄（改写）→ 绿（新增）→ 红（删除）；百分比保留一位小数，最大余数法保证合计 `100.0%`；`renderRatioBar` 输出内联 `inline-flex` 的 `<span class="ncl-ratio-bar">`（CSS 宽度 64px，阅读视图细化为 72px），适合嵌在单行列表项里。
- 摘要段（D4）：
  - `summary.source === "ai"`：只输出 `summary.text`，直接在 ` · ` 后作为正文；空正文不输出摘要段（不留悬挂前缀）；
  - `source === "local"`：`本地回退（未配置 AI / 调用失败 / 空响应）：…`；
  - 合并行 `renderMergedRecordLine`：`summary.source === "ai"`（或未显式给 `source` 且 `label === "AI 总结"` 的兼容调用）只输出正文；其他标签输出 `标签：正文`（如 `本地合并（原因）：…`），空正文不输出。
- 标记：`%% ncl:<commitId>:<index> %%` 是 Obsidian 注释，阅读视图和 Live Preview 不显示；位于行末，与记录同一行，不新增标记行。
- 所有样式均关闭时，行仍保留 `- HH:mm [[笔记]]` + 行尾标记；若 AI 摘要成功且有正文，仍会在链接后以 ` · 正文` 出现（这是 D4 规定的成功摘要位置）。

**D4 解析策略（`parseRecordLine`，`src/core/record-merge.ts`）**：

1. 行尾必须是合法标记 `%% ncl:<id>:<index> %%`（允许行尾有空格）；去掉标记后校验开头 `- HH:mm[–HH:mm]`（合法时钟）与 wikilink 主体及已知修饰（`（已删除）`、`（同步前快照）`、`（含同步前快照）`）；未知修饰或结构不符返回 `null`（按手写/损坏行原样保留）。
2. 剩余部分按精确分隔符 ` · ` 切分：先尝试消费开头的**统计**段（`改 N 字（+… / -… / ~…）`，必须 `N = A + D + M`），再尝试消费**比例**段（`🟨…% 🟩…% 🟥…%` 加可选的内联比例条 HTML）；剩余部分按原分隔符拼回，作为摘要候选尾部（因此摘要正文中的 ` · `、冒号、括号不会破坏解析）。
3. 尾部非空时分类：
   - 以 `本地回退（…）：` 开头 → `kind: "local-fallback"`，保留 `label` 与 `reason`，正文原样；
   - 以 `本地合并（…）：` 开头 → `kind: "local-merge"`，保留 `label` 与 `reason`；
   - 以旧前缀 `AI 总结：` 开头 → `kind: "ai"`，内部 `label` 为 `"AI 总结"`，`text` 为去掉旧前缀后的正文（界面只展示 `summary.text`）；
   - 其余非空尾部（不以上述本地标签开头）→ 新格式成功 AI 摘要：`kind: "ai"`，`label: "AI 总结"`，`text` 为尾部全文；
   - 尾部为空 → 无摘要；
   - 带标签但正文为空、或旧格式外的损坏结构 → 返回 `null`。
   历史宽容分支：若尾部是「未知文本 + 已明确的历史标签」（旧版曾容忍的形态），按原逻辑保留并尽量从标签前文本补回 `stats`。
4. **`ParsedRecordLine.merged: boolean`（必填）**：只根据行尾标记 id 是否以保留前缀 `merge-` 开头判定（`isMergeMarkerId`），不根据摘要前缀或时间区间判断；普通提交为 `false`，旧合并行为 `true`。
5. **不引入不可见类型标记**：本地生成的两类结果都带可见标签，成功 AI 摘要位于结构化的统计/比例段之后；测试夹覆盖旧格式、无统计/无比例、含分隔符/冒号/括号的摘要、损坏行与手写夹杂，结构无法确认的行保守返回 `null`、绝不改写。旧记录不迁移、不改写；只有在显式合并命令生成的新替换行里才按 D4 重写该组。
6. 其他字段、分隔符、时间/来源/字数/比例格式、行尾标记格式与 `Vault.append` 提交协议均不变。

`renderCommitLines` 的行顺序与 `plan.notes.flatMap(note => note.blocks)` 一致；行尾标记 index 从 0 递增。`hasCommitLines(raw, commitId, count)` 检查全部 `count` 个标记是否存在于目标原文（归一化换行后），用于幂等判定；写入后的**回读校验**使用更严格的 `hasStandaloneCommitLines`（见 §3.7 与 §11.3）。

### 3.7 目标写入协议（只追加）

```text
        读取 pending & 最终捕获
                 │
                 ▼
        计算摘要 & 渲染 lines（每块一行）
                 │
                 ▼
     目标已存在同 commitId 的全部行标记? ──是──▶ 幂等成功（不重复追加）
                 │否
                 ▼
   normal 模式且上次 hash 存在 → 与目标当前 hash 比较 ──不同──▶ target-drift 冲突
                 │相同 / 首次
                 ▼
      等 stabilityDelayMs(180ms) 再读一次 ──变化──▶ target-unstable / target-missing
                 │稳定（或已含全部标记则幂等成功）
                 ▼
   ┌─────────────┴──────────────────────────────┐
   │ 新目标 / 冲突副本：exists 复检 → create      │
   │ 已有目标：仅 append 新行（不重写旧内容）     │
   └─────────────┬──────────────────────────────┘
                 ▼
      等 verifyDelayMs(120ms) 回读
                 │
     全部行尾标记位于独立记录行? ──否──▶ verify-failed 冲突（pending 保留）
                 │是
                 ▼
  更新 targets.lastHash / lastCommitId
                 │
                 ▼
  把这批笔记重置为干净基线、删除 pending 文件
```

- `composeNewTargetContent(lines)`：`lines.join("\n") + "\n"`，无 H1、无空行。
- `composeAppendPayload(existingRaw, lines)` **只返回要追加的字节**：沿用目标主导换行符（LF / CRLF）；若已有内容最后一个字符不是换行，则 payload 先补一个换行；否则直接追加记录行。不添加空行或分隔符。
- 已有目标（包括首次写入已存在的日记、空文件、仅空白文件）通过 `vault.append(file, payload)` 写入；只有 `create` 新文件和 `create` 冲突副本走文件创建。
- **创建竞态保护（v1.3）**：新文件写入前先 `ensureParentFolders` 并再次 `exists`；若文件已被外部（其他设备/Sync）创建，读取后若已含本批全部标记则幂等成功，否则返回 `target-unstable` 且不覆盖；`create` 抛错后再读一次目标，已存在且含全部标记则幂等成功、已存在但不含标记则 `target-unstable`，否则 `write-failed`。`targetState?.lastHash` 存在但目标消失时返回 `target-missing`。
- **回读校验（v1.3）**：写入/等待后若目标消失或读取失败 → `verify-failed`；读取成功后用 `hasStandaloneCommitLines` 要求每个 `%% ncl:<commitId>:<i> %%` 位于以 `- ` 开头、行尾为该标记的独立行上；若 Sync 自动合并把记录拼接到其他文本上，按 `verify-failed` 保留 pending，不清空也不静默改写。
- `merge` 模式（用户显式选择合并）跳过 hash 漂移检查，但仍执行稳定性二次读取、只追加写入、回读与幂等检查；`copy` 模式写入同目录冲突副本并校验，然后接受原目标当前内容为新基线。已有冲突副本或 Sync 冲突文件同名时会检查内容：含本批全部标记则复用（幂等成功），否则递增序号另选文件名，绝不覆盖已有副本。
- 冲突副本文件名的时间后缀取 pending 中最早步骤的时间（`firstStepAt`），使路径在重试时稳定；副本内容为精简的两行标题/说明加记录行：

  ```markdown
  # Record My Learning · 冲突副本
  > 原目标：[[路径|别名]] · 另存于 YYYY-MM-DD HH:mm:ss

  - 记录行…
  ```

- 因为追加不会覆盖已有字节，二次读取与 `append` 之间即使外部写入了新内容，也会保留在本次记录行之前；回读校验仅确认本批全部行标记位于独立记录行，不要求目标与某个完整快照相等（允许外部同时追加其他记录）。

## 4. 冲突分类与恢复

| `kind` | 触发条件 | 默认动作 | 用户可选 |
| --- | --- | --- | --- |
| `target-drift` | 上次写入 hash 与当前目标 hash 不同 | 不写、不清 pending | 追加到最新笔记（`merge`）/ 另存为副本（`copy`）/ 稍后处理 |
| `target-missing` | 有上次 hash，但目标消失（或读取/复读时不存在） | 不写、不清 pending | 合并模式重新创建 / 另存副本 |
| `target-unstable` | 首次写入或 `merge` 时两次读取之间目标变化；或首次创建前/创建时发现目标已被外部创建且不含本批标记；或读取报错但文件仍存在 | 不写、不清 pending | 稍后重试 / 另存副本 |
| `write-failed` | `vault.create/append` 抛错（且重读确认目标不含本批标记） | 不写、不清 pending | 稍后重试；若实际已有同 commit 全部行标记则按幂等成功处理 |
| `verify-failed` | 写入后目标消失/读取失败，或不含本批全部独立记录行标记 | 保留 pending | 追加到最新笔记（保留覆盖后的内容）/ 另存副本 / 稍后处理 |

冲突对象记录在 `LedgerService.lastConflict`，状态栏变红色并显示「记录冲突 · 待记录 N 篇」；记录面板显示冲突条与「处理冲突」；自动记录检测到 `lastConflict` 时不再自动尝试，直到用户处理。`ConflictModal` 负责显式 `merge`/`copy`，界面把技术错误转换为日常语言说明（标题/原因），同时展示目标路径、本地保留数量与全部待记录路径、两个带后果说明的选择卡片与就地反馈（详见 §8.4）。

### 4.1 幂等重放

如果记录写入目标成功但 `local/pending` 清理失败（模拟崩溃），重启后：

1. 重新加载相同步骤与 segment id → 生成相同 `commitId` 与相同行数；
2. 检查到目标已包含该 commitId 的**全部行标记** → 直接返回成功，不再追加；
3. 更新目标 hash（保持实际内容）并完成 pending 清理。

冲突副本同理：副本文件路径稳定（基于最早步骤时间），重试时检测到副本已含全部行标记即复用该副本，不创建第二份。

### 4.2 冲突副本只读

- 插件冲突副本 `.冲突副本-*` 与 Sync 冲突文件 `.sync-conflict-*` 都被 `isConflictCopyPath`（ledger）与 `isConflictCopyFileName`（record-history）识别为只读副本。
- `LedgerService` 的捕获/清理/提交路径永不把副本当作 pending 源或目标；`mergeCurrentRecordFile` 遇到副本路径直接返回错误（「冲突副本只读保留，不能被合并或改写；请在主记录笔记上执行合并」）；冲突副本写入时不会覆盖已有副本/Sync 冲突文件。
- 回顾视图把两类副本作为 `unknown` 周期展示在「全部」时间线中并标「副本」，不参与日格/活跃图，也不参与日期分桶与默认月份定位。

### 4.3 按笔记丢弃待记录（`discardPending`，v1.3）

- 签名：`LedgerService.discardPending(paths: string[]): Promise<{ removed: number; removedPaths: string[] }>`，在既有互斥锁内执行。
- 对传入路径做规范化与去重；只处理当前 pending 中存在的路径；逐条通过 `removePendingSafe` 安全删除本地 pending 文件（失败则记录警告并跳过，保留内存中的 pending 供重试，其他路径不受影响）。
- 成功删除后调用 `resetDiscardBaselineLocked`：源文件仍存在则把干净基线重置为当前源文件内容；源文件不存在则删除基线。**不触碰**目标周期笔记、冲突副本或源笔记内容。
- 若清理后 `pending.size === 0` 则清除 `lastConflict`；否则保留冲突状态（仍需用户显式解决其余待记录对应冲突）。最后 `notifyChanged()`。
- 与 `discardAllPending` 的区别：后者清空全部 pending 并总是清除冲突；两者入口在设置页/命令与记录面板单篇卡片，均先经确认弹窗。

## 5. 自动记录调度

- 设置值以小时为单位（`0.01–720`，可小数），默认 `null` 关闭；设置页提供预设（关闭 / 30 分钟 / 1 小时 / 2 小时）与自定义小时数输入。
- 调度器每次用 `lastAutoCommitAt + interval` 计算到期时间；`lastAutoCommitAt` 持久化于 `local/runtime.json`；`updateAutoCommitHours` 在间隔变化时保存并从当前时刻重新计时。
- 到期：先检查是否有 pending 与已知冲突；有 pending 且无冲突则 `commitAll({trigger:"auto"})`（同样只追加单行记录）；无 pending 或已有冲突则跳过（不写入、不重复通知）；无论结果都记录本次尝试时间并安排下一轮。
- 超长间隔（最大 720 小时）超过浏览器计时器上限（约 24.8 天）时分段等待，醒来若未到期则重新计算剩余时间；首次没有历史执行时间时，首轮到期时间在分段等待期间保持不变。
- 调度器支持注入 `TimerApi`、`now`，`tests/scheduler.test.ts` 手动推进时间验证；外部设置重载会调用 `scheduler.reschedule()`。

## 6. 合并当前记录文件记录（v1.2.0）

### 6.1 纯算法：`src/core/record-merge.ts`

- **行解析 `parseRecordLine`**：识别 `- HH:mm[–HH:mm] [[目标路径|别名]][（已删除）][（同步前快照/含同步前快照）]` + 可选字数 + 可选比例片段 + 可选摘要 + 行尾 `%% ncl:<id>:<index> %%`。D4 解析细则见 §3.6：旧 `AI 总结：` 与新无前缀 AI 摘要得到相同的 `kind: "ai"` 元数据（旧前缀从 `text` 去除），本地回退/本地合并保留 `kind`、`label` 与 `reason`；`merged` 只由标记 id 的 `merge-` 前缀判定。标记缺失、总字数与拆分不一致、未知修饰、带标签但正文为空、普通文字等返回 `null`，原样保留。
- **分组 `parseRecordFile`**：键为归一化 wikilink 目标路径（去 `.md`、反斜杠转 `/`），按首次出现顺序维护 `RecordGroup[]`；别名不同的同一路径归入同组。同时保留源码行的 `raw/text/eol/index`，供字节级重建。
- **聚合 `aggregateRecordGroup`**：
  - 时间：`timeStart = 首条.timeStart`，`timeEnd = 末条.timeEnd`，相同则单时间，否则 `HH:mm–HH:mm`；
  - 统计：仅当组内每条记录都有可解析 `stats` 时用 `sumStats` 相加；否则 `stats = undefined`，合并行不显示字数/比例；
  - 删除/封存：`deletedAll = every(deleted)`；`sealedMode = none | some | all`；
  - 摘要：按文件顺序收集，按 `text.trim()` 去重，保留时间、`kind`、`label`、`reason` 与正文；别名取组内首个存在的别名。
- **字节保留改写 `applyRecordGroupMerges(raw, replacements)`**：
  - 对每个 `records.length ≥ 2` 且有替换文本的组，首条记录行替换为 `replacement + 原行 EOL`，组内其余记录行整行（含 EOL）移除；
  - 其他所有行（手写文字、空行、单条记录、损坏/旧格式行）直接输出原始 `raw`，不做任何规范化；
  - 返回 `originalRecordLines / mergedSourceLines / mergedGroups / removedLines / resultRecordLines`。
- **合并行渲染 `renderMergedRecordLine`**（`render.ts`）：与普通行同一套 `statsText`/`ratioText`/内联 `renderRatioBar`，标签规则：
  - `deletedAll`：`~~[[链接]]~~（已删除）`；否则普通链接；
  - `sealedMode=some`：加 `（含同步前快照）`；`all`：加 `（同步前快照）`；
  - 摘要：AI 来源（`source: "ai"`，或兼容旧调用 `label === "AI 总结"`）只输出正文；本地标签（如 `本地合并（原因）`、单条沿用的 `本地回退（原因）`）保留 `标签：正文`；空正文省略摘要段；
  - 新标记 `%% ncl:<mergeId>:0 %%`，`mergeId = idFactory("merge", at)` 并做唯一性兜底。

### 6.2 AI 合并摘要：`src/core/ai.ts`

- `AiSummaryClient.mergeSummaries(input, settings)` 为新增接口；`MergeSummaryInput { noteName, stats?, items: {time?, label?, text}[] }`。
- `OpenAiCompatibleSummarizer.mergeSummaries` 复用 `callChat` 与 Key/回环地址/超时逻辑：
  - `buildMergeSummaryMessages`：system 要求把同一篇笔记的多条总结合并为一句客观简体中文（保留主要变化、不编造、≤60 汉字、只输出一句）；user 仅含笔记名、聚合统计（若有）和带时间的编号摘要列表；
  - `temperature 0.2`、`max_tokens 160`；返回前 `sanitizeSummary` 清洗为单行；
  - 未配置 / 非法 URL / 缺 Key（非回环）/ HTTP 错误 / 空响应 / 超时 → `{source:"local", text: localMergedSummary(items), reason}`。
- `localMergedSummary`：逐条 `sanitizeSummary`，去重后按序用 `；` 连接，超过 180 字符截断加 `…`。

### 6.3 服务事务：`LedgerService.mergeCurrentRecordFile`

与 `commitAll` 共用互斥锁，流程如下：

1. 先校验 `recordPath` 是 Markdown 且不是冲突副本（`.冲突副本-` / `.sync-conflict-`），否则直接返回错误，不读写。
2. 读取磁盘原文；若调用方（插件命令）传入活动编辑器 `content` 且与磁盘内容（忽略换行差异）不同，则以编辑器缓冲区为准并标记 `fromEditor=true`；否则使用磁盘原文。
3. **pending 幂等收尾**：对每个 pending note 构造单笔记 `CommitPlan`；若其全部行标记已存在于当前记录文件，先删除该 pending、重置干净基线（与提交成功后的清理一致）。这样旧标记被合并行替换后，残留 pending 重试不会重复追加。
4. 解析并筛出 `records.length ≥ 2` 的组；没有可识别行或没有重复组时返回 `nothing`，不写文件；此时若步骤 3 清理过 pending 会通知 UI。
5. 生成 `MergeGroupPlan[]`（聚合数据、唯一 mergeId）。若当前 `showAiSummary`：
   - 0 条摘要：跳过；
   - 去重后 1 条：直接沿用其标签与文本（`reusedSummaryGroups++`），不调用 AI；渲染时 AI 来源按 D4 输出正文，本地标签保留；
   - ≥2 条：最多 3 路并发调用 `mergeSummaries`；AI 成功记 `AI 总结`（渲染为无前缀正文，`aiMergedGroups++`），否则 `本地合并（summaryReasonLabel(reason)）`（`localMergedGroups++`），异常也按 `failed` 本地回退。
6. 用当前 `styleOptionsFromSettings` 渲染各组替换行，`applyRecordGroupMerges` 得到 `transformed.content`。
7. **乐观写入**：
   - `fromEditor=false` 时先等待 `stabilityDelayMs`（默认 180ms）并复读；时间戳/内容变化则中止并提示，不写文件；
   - `vault.modify(recordPath, transformed.content)`（这是唯一会重写记录文件的显式命令；普通提交仍只 `append`）；
   - 等待 `verifyDelayMs`（默认 120ms）后回读；仅比较 `normalizeEol(postRaw) === normalizeEol(transformed.content)`，因为 Obsidian 或同步可能统一换行风格；不一致返回失败且不更新目标指纹。
8. 成功后更新 `targets[recordPath] = {lastHash: hashText(postRaw), lastCommitAt: at, 保留原 lastCommitId}`；若 `lastConflict.targetPath === recordPath` 清除冲突；`notifyChanged()`；不触碰其他目标、不修改源笔记 pending 或设置。
9. 返回 `MergeRecordFileSuccess` 统计并供命令 Notice 展示；所有错误路径返回 `{ok:false, reason:"error"|"nothing", message}`，主进程统一转 Notice。

### 6.4 命令接入（`main.ts`）

- 注册 `id: "merge-current-record-file"`，`name: "合并当前记录文件记录"`。
- 无活动 Markdown 视图时 Notice 提示先打开记录笔记；`recordMergeInFlight` 防连点；传入 `view.getViewData()`。
- 成功 Notice 示例：`已按来源笔记合并 3 条重复记录为 1 行（当前共 2 条记录；AI 合并 1 组）。`；`nothing` 直接展示原因；错误展示 `合并记录失败：…`。
- 命令立即执行，无预览/确认 Modal；不新增 Ribbon/状态栏入口。

### 6.5 已知边界

- 手工改坏标记或字数的行不参与合并，保持原样；组内混合缺字数的行时合并行省略字数/比例。
- 仅合并当前打开的单个记录文件，不跨文件汇总；无选区合并模式；冲突副本拒绝合并。
- 合并行替换旧行尾标记；通过步骤 3 的 pending 幂等收尾覆盖“已写入但清理失败”的极端场景。
- 合并是显式用户操作，不保留插件级撤销快照；合并前内容依赖 Obsidian 文件恢复/版本历史。

## 7. 版本 1.1.0 的取舍

- 上一版的多行记录块（H2 标题、H3 笔记链接、加粗项目、折叠 `<details>` / Callout 逐行 diff）全部移除；`showDiffDetails` 设置项与 `ncl-diff` Callout 样式一并删除。
- 目标是让周期笔记像流水账一样紧凑：每篇笔记每次提交只有一行，追加成本低、便于人眼扫读，也减少对目标笔记的改写。
- 行尾 Obsidian 注释保留了回读与幂等能力，但在阅读视图中完全不可见；代价是源码/Live Preview 的光标在行尾能看到一段标记文字。
- AI 总结仍可关闭；关闭后单行更短，更容易在窄窗口中保持单视觉行。

## 8. 界面与视图架构（v1.3.1）

### 8.1 模块落点与边界

| 模块 | 职责 | 运行时依赖 |
| --- | --- | --- |
| `src/ui/record-panel-view.ts` | 右侧记录面板 `RecordPanelView extends ItemView`，`RECORD_PANEL_VIEW_TYPE = "record-my-learning-panel"`；导出 `RecordPanelHost` | `obsidian`（ItemView / setIcon） |
| `src/ui/panel-model.ts` | 记录面板纯视图模型：卡片、徽标、目标解析、自动记录标签、行级 diff 预览与限额/降级、提交结果映射与展示 | 无运行时 `obsidian`（可进 Vitest） |
| `src/ui/review-view.ts` | 主工作区只读 `ReviewView extends ItemView`，`REVIEW_VIEW_TYPE = "record-my-learning-review"`；导出 `ReviewViewHost` | `obsidian` |
| `src/core/record-history.ts` | 回顾纯模型：日期识别、范围与活跃日历、时间线/筛选/搜索/统计/分批 | 无运行时 `obsidian`（可进 Vitest） |
| `src/ui/reading-view.ts` | `registerReadingEnhancer(plugin)` 注册 Markdown 后处理器；只加类/属性、可安全回退 | `obsidian`（Plugin / MarkdownPostProcessorContext） |
| `src/core/reading-model.ts` | 阅读增强纯模型：记录行元数据、源码行分类、保守映射、类名/属性 | 无运行时 `obsidian`（可进 Vitest） |
| `src/settings-tab.ts` / `src/modals.ts` | 设置页（引导、概览、五分区、外部刷新保护）/ 冲突与确认弹窗 | `obsidian` |
| `src/settings-merge.ts` | 外部设置键级三方合并纯函数（`cloneSettings` / `settingsEqual` / `applySettingsInPlace` / `mergeExternalSettings`） | 无运行时 `obsidian`（可进 Vitest） |
| `src/settings-model.ts` | `LedgerSettings`、`DEFAULT_SETTINGS`、`normalizeSettings`（D2 默认、引导兼容） | 无运行时 `obsidian`（可进 Vitest） |
| `src/ui/styles/*.css` | 模块化样式片段：`00-tokens`、`panel`、`review`、`settings`、`modals`、`reading`（均以 `.ncl-*` 作用域、Obsidian 主题变量与 `--ncl-*` 语义 token） | 无 |
| 根 `styles.css` | 插件运行时唯一加载的样式表：由 CSS 集成者把片段与状态栏/功能区等基础规则按节（01–09）**人工整合**进根文件，**没有**构建脚本自动拼接；修改片段后必须同步根文件，`scripts/normalize-eol.mjs` 同时覆盖两者 | 无 |

- 纯模型（`panel-model.ts`、`record-history.ts`、`reading-model.ts`、`settings-merge.ts`、`settings-model.ts` 等）不得运行时 import `obsidian`，因为 `tests/obsidian-stub.ts` 只导出 `moment`；依赖 `ItemView` / `MarkdownView` / `Plugin` 的 UI 文件不直接进入 Vitest 导入链。
- DOM 构建统一用 `createEl` / `createDiv` / `createSpan` / `textContent`、`text` 属性；仅 `renderRatioBar()` 生成的受控 HTML（数字统计与内联样式）允许用于比例条容器。
- 所有动画/过渡仅使用 `--ncl-transition`，在 `prefers-reduced-motion: reduce` 下置 0；可交互元素具备 `:focus-visible` 与禁用态；不重绘 Obsidian 全局元素。

### 8.2 记录面板（`record-panel-view.ts` + `panel-model.ts`）

- **宿主契约 `RecordPanelHost`**：同步只读 getter（`getSettings`、`getPendingSnapshot`、`getAutoScheduleInfo`、`getConflictInfo`、`getLastOperationResult`，可选 `getTargetInfo`、`getActiveEditorOverride`）；副作用回调（`commitAll`、`requestDiscard`、`openConflictModal`、`openSettings`、`openReview`、`openTodayRecord`、`openSourceNote`、`openRecordNote`）。视图本身不读写文件、不清 pending、不调用 AI/网络、不使用 alert/confirm/prompt。
- **`main.ts` 集成**：`createPanelHost()` 把宿主回调映射到 service/插件方法；`registerView(RECORD_PANEL_VIEW_TYPE, leaf => new RecordPanelView(leaf, host))` 只注册一次（Obsidian 管理视图生命周期与卸载清理）；`openRecordPanel()` 查找/创建右侧叶子（优先 `getRightLeaf(false)`，兜底 `getRightLeaf(true)` 或 `getLeaf("tab")`），`setViewState({type, active:true})` 后 `revealLeaf`。
- **D1 入口**：状态栏项与 Ribbon 历史图标点击改为 `openRecordPanel()`；状态栏设置 `role="button"`、`tabindex="0"`、`click` 打开面板，并注册 `keydown`：`Enter` / `Space`（兼容旧 `Spacebar`）在非重复、非输入法组合时 `preventDefault()`（Space 防止滚动）后打开面板，不合成 `click` 事件所以不会与鼠标点击重复触发；`refreshStatus()` 每次重算待记录/冲突/空闲状态时更新图标、文案、`aria-label` 与 `title`。当前笔记动作按钮（`view.addAction("history", …)`）仍只记录当前笔记。
- **刷新与状态**：`refresh()` 重新读取宿主 getter，保留已展开卡片集合、滚动位置与 `data-ncl-focus` 焦点键；提交忙碌期间禁用操作并显示忙碌条（`aria-busy`）。
- **卡片模型**：`buildPanelCards(pending, now)` 过滤无可记录步骤的笔记、按 `updatedAt` 降序、截断超长标题、聚合有效片段统计与比例；徽标区分已删除、单段/多段封存、多段混合。`buildDiffPreview(baseText, headText, limits)` 对常规输入用 `buildLinePatch`（2 行上下文）生成 hunk/add/remove/context 行；默认限额 `maxLines 80 / maxChars 9000 / maxLineChars 320 / maxInputChars 120000 / maxInputLines 1000`；超限时标注截断与「已截断，打开笔记看全文。」；超大输入走有界快速行级预览（`diffArrays` 带超时/编辑长度预算），失败时省略逐行预览并提示打开笔记。预览文本仅作 `textContent` 渲染。
- **动作语义**：`recordAll` 检查冲突/目标路径后 `commitAll({trigger:"manual"})`；`recordSingle(path)` 传 `paths:[path]` 并在宿主提供时附加该笔记的编辑器未保存内容；冲突结果由视图调用 `openConflictModal()` 一次（宿主 `commitFromPanel` 不会自己弹冲突窗，避免叠加）。`requestDiscard([path])` 由宿主弹确认后调用 `service.discardPending`。失败时不误标成功，反馈/结果卡保留可重试信息。
- **最近结果 `lastOperationResult`**：仅保存在 `main.ts` 内存（本次会话），在面板提交、命令提交、冲突解决、冲突尝试（`rememberConflictAttempt`）、自动记录等路径写入；`resultFromCommit` 把 `CommitResult` 映射为 `RecordPanelOperationResult`（`ok:false` 的 conflict/nothing/error 绝不冒充成功；部分失败带 `notesCommitted>0` 时为 warning）。`describePanelResult` 生成标题、badge（`AI 使用 N 次`、`本地回退 N 次`、`未使用 AI`）、写入路径与打开链接（副本结果打开副本；常规结果若有 `copyPath` 给次要副本链接；冲突结果给「处理冲突」）。`pickLatestPanelResult` 比较宿主结果与面板本地兜底结果的时间取最新。重启/重载后不保留（符合不新增持久化状态）。
- **错误与空态**：读取宿主数据异常显示错误块与重试；目标路径无效展示原因与「去设置」；空列表显示「全部已记录」；无目标笔记提示首次记录会自动创建。

### 8.3 设置页、首次引导与外部刷新（`settings-tab.ts`）

- 页面结构：标题/简介 → 引导卡容器 → 状态概览卡容器 → 「记录位置与周期笔记」「什么时候记录」「记录成什么样」「AI 总结（可选）」「数据与多端同步」→ 页脚快捷入口提示。使用 Obsidian 原生 `Setting` 组件，保留设置搜索可发现性。
- **首次引导**：仅当 `settings.onboardingDismissed === false` 渲染「三步开始使用」卡（确认记录位置并显示实时目标路径、修改笔记并到记录面板看预览、点击「记录全部」）；「知道了」/关闭按钮调用 `saveSettings()` 持久化 `onboardingDismissed: true`，保存失败时回滚为 `false` 并显示错误。`normalizeSettings` 对任何已有键的旧 `data.json` 在缺字段时归一化为 `true`（升级不打扰），显式布尔值保留，空/非对象输入为新装 `false`。
- **实时状态**：概览卡与「数据与多端同步」状态卡通过 `renderOverview` / `renderDataStatus` / `refreshAutoInfo` 局部刷新；`refreshSettingsTabIfOpen()` 在插件提交/丢弃/冲突解决/自动记录后调用：有未保存输入时只刷新状态区（`refreshAfterExternalSettingsChange({preserveLocalInput:true})`），否则 `display()` 重绘。
- **保存与防抖**：根目录/路径模板/排除目录/AI 字段等文本输入 300ms 防抖保存；样式开关与关闭引导立即调用 `saveSettings()`；API Key 500ms 防抖写入密钥存储（`ApiKeyStore`），不写 `data.json`；自动小时数输入 650ms 防抖并校验（不合法不保存）；失焦/离开/重绘前 `flushPending()` 落盘。`hasPendingLocalEdits()` 汇报任一防抖计时器未落盘（`saveTimer` / `secretTimer` / `autoTimer`）。
- **样式预览**：`updateStylePreview` 是独立 DOM 构建，但使用与真实渲染相同的统计/百分比/比例条数学与 D4 摘要格式：AI 关闭时显示无摘要样例并提示默认关闭；配置完整且无测试失败时展示无前缀 AI 成功样例；未配置/格式无效/测试失败时展示带原因的 `本地回退（…）` 样例，不把回退伪装成 AI。
- **AI 设置**：`computeBaseAiState` 计算 off / checking-key / unconfigured（缺字段/缺 Key/非法 URL）/ ready；连接测试使用 `OpenAiCompatibleSummarizer.testConnection`（16 token 极短请求，不发送笔记）；测试状态变化时清理旧测试结果并局部更新徽标与预览。隐私说明明确只发统计、笔记名与截断 diff；Key 只在本机。
- **外部设置刷新**：`refreshAfterExternalSettingsChange({preserveLocalInput})`：保留输入时只刷新自动信息、概览、引导、数据状态、样式预览、AI 状态；否则整页 `display()`。不主动保存或覆盖用户输入。

### 8.4 弹窗（`modals.ts`）

- 保持导出 `ConflictModalInfo`、`ConflictModalHost`（`getConflictInfo`、`resolveConflict`，可选 `openPath`）、`ConflictModal`、`ConfirmModalOptions`、`ConfirmModal`。
- `ConflictModal`：将 `target-drift` / `target-missing` / `target-unstable` / `verify-failed` / `write-failed` 映射为人话标题与原因，保留原始细节作次要说明；展示目标路径（或「当前不存在」）、发生时间、本地保留数量与字数及「已保留」徽标、可聚焦滚动的完整待记录路径列表；两个选择卡片「追加到最新笔记（推荐）」「另存为副本」带后果说明；弱化的「稍后处理」只关窗；「打开目标笔记」支持 Ctrl/Cmd 新标签打开；操作时就地显示忙碌、成功或失败信息（错误不清空上下文）；成功后的结果/收尾视图可关闭。窄屏下卡片堆叠，键盘焦点可见。
- `ConfirmModal`：保持现有 API 与确认/取消/错误语义，带忙碌态、警告提示与键盘/aria 文本；用于清空全部、按笔记丢弃待记录等不可恢复操作的二次确认。

### 8.5 v1.3.1 真实使用修复

- **问题（真实 Obsidian 1.15 使用 v1.3.0 反馈）**：① 打开回顾视图一直显示“暂时无法读取记录”；② 设置页显示不全/缺项，且实际已打开设置却提示“无法自动打开设置页”。
- **回顾模型重建时机**：旧流程在 `initialize()` / `loadScope()` 加载完成把 `this.model = null` 后再 `render()`，而旧 `render()` 只在 `this.model` 非空时 `rebuildModel()`，空模型直接落入错误态。修复：当 `hasLoadedOnce && !loading && !loadError` 时，`render()` 始终从 `currentEntries` 重建模型（首次加载、切换范围/筛选、刷新都走同一路径），并给 `buildFullBody` 加错误兜底。纯模型单测覆盖不到 `ItemView.onOpen()` 的 DOM 渲染路径。
- **`addClass` token 语义（设置页缺项根因）**：真实 Obsidian 的 `HTMLElement.addClass(...classes)` 把每个参数直接传给 `classList.add`，不按空格拆分；`src/settings-tab.ts` 两处 `addClass("a b")`（模板输入框 `ncl-settings-input ncl-settings-input--mono`、排除目录文本域 `ncl-settings-input ncl-settings-textarea`）在真实 Obsidian 抛 `DOMTokenList` 错误，中断 `renderLocationSection` 之后的分区。修复：改为 `addClass("a", "b")` 分开传参。只有 `Setting.setClass("a b")` 与 `createEl({ cls: "a b" })` 接受带空格字符串；DOM mock 必须不拆分空格，否则会漏掉此类问题。
- **设置分区容错与诊断**：各分区渲染经 `safeRender` 错误隔离，单分区失败不拖垮整页；补充状态兜底与诊断摘要；`Setting.setHeading()` 真实类名为 `.setting-item-heading`，根 `styles.css` 与 `src/ui/styles/settings.css` 同时匹配 `.setting-item:is(.set-heading, .setting-item-heading)`。
- **`openSettings` 在 `Modal.open()` 已打开时不误报**：Obsidian 的 `Modal.open()` 先挂载并置 `isOpen = true`，再同步调用 `onOpen()`（设置页 `display()`）；渲染异常冒泡到 `openSettings()` 的 catch。修复：分开捕获设置打开路径的异常，并在设置 modal 已打开时不弹“无法自动打开设置页”失败 Notice（保留必要的错误日志/诊断）。
- **验证边界**：以上经真实 Chromium + 忠实 Obsidian DOM harness（`addClass` 不拆空格、mock API）验证回顾四视图与设置页 17 项/5 标题无诊断错误；该 harness 是模拟 DOM，不等同于真实 Obsidian 1.15 实机复验（仍待用户），也不涉及真实双端 Sync 验收。

## 9. 回顾视图与活跃记录（v1.3.1）

### 9.1 只读数据流、缓存与生命周期

- 纯模型集中在 `src/core/record-history.ts`（无运行时 `obsidian`）；解析复用 `parseRecordFile`，时间线构建入口 `buildRecordTimeline(files, { mode, anchor, today, filters, root | settings, limit })`。索引与缓存只在内存，不落盘、不新增同步文件、不调用 AI 或网络。
- `ReviewView extends ItemView` 在 `main.ts` 通过 `registerView(REVIEW_VIEW_TYPE, leaf => new ReviewView(leaf, host))` 注册；`createReviewHost()` 提供 `getSettings`、`openRecordNote(path, line, newTab?)`、`openSourceNote`、`openRecordPanel`、`openTodayRecord`、`openSettings`。`openReviewView()` 在主工作区用 `getLeaf("tab")` 新建页签（已有则直接显示），不新增存储。
- `onOpen` 重置状态、绑定 vault 事件、挂 ResizeObserver 并初始化；默认月视图的当前月，若当前月没有按日记录（非副本且有记录）则向前扫描最近有按日记录的历史月份作为初始定位，否则保持当前月。
- 读取：`vault.getMarkdownFiles()` 过滤记录根目录（`normalizeHistoryRoot` + `isMarkdownInRecordRoot`，仅路径以 `<root>/` 开头的 `.md`，不读取 `local/` 与根外笔记）；`vault.cachedRead` 最多 3 路并发；缓存键 `path|mtime|size`，命中复用 `ParsedHistoryFile`；`pruneCache` 清理已不在根的文件；加载版本号 `loadVersion` 丢弃过期异步结果。
- 事件：监听 `create` / `modify` / `delete` / `rename`，只处理记录根内 Markdown；300ms 防抖后按 dirty 路径失效缓存并刷新；加载中收到事件时标记 `pendingVaultRefresh`，完成后补刷。手动「刷新」清空缓存并保留筛选/滚动/焦点；普通刷新保留滚动与焦点（`data-ncl-focus`），切换范围重新渲染，初始化重置滚动。
- 关闭：`onClose` 递增版本、清理事件定时器与搜索定时器、`vault.offref` 解除所有监听、断开 ResizeObserver、清空缓存/当前条目/模型引用与 DOM。
- 读失败：单文件读取异常计入 `readFailureCount` 并跳过，页脚显示「有 N 篇记录笔记暂时无法读取，刷新重试。」与重试按钮；根目录非法或整体异常显示错误态「暂时无法读取记录」+ 刷新重试 / 检查记录位置。全程不写回、不删除、不自动修复。

### 9.2 日期与周期识别口径（`parseRecordPeriod`）

| 文件名（去 `.md`） | `kind` | 区间（本地时区） | 校验 |
| --- | --- | --- | --- |
| `YYYY-MM-DD` | day | `[当天 00:00, 次日 00:00)`，带 `dateKey` | 合法公历日期（含闰年） |
| `YYYY-Www`（如 `2026-W52`） | week | 该 ISO 周周一 00:00 起 7 天 | ISO 周年内合法周数（52/53），跨年周按 ISO 周年归属 |
| `YYYY-MM` | month | 自然月 `[1 日 00:00, 下月 1 日 00:00)` | 月 1–12 |
| `YYYY-Q1`…`YYYY-Q4` | quarter | 自然季度 | 季度 1–4 |
| `YYYY` | year | 自然年 | 四位年 |
| 其他 / 非法日期 / 周期笔记冲突副本 | unknown | 无区间、`dateKnown:false` | 副本由文件名包含 `.冲突副本-` 或 `.sync-conflict-` 判定并标记 `isConflictCopy` |

- 只按文件名识别，不解析笔记标题或内容；模板 `GGGG/[W]WW` 输出 `2026-W52` 形态；固定名称/自定义模板为 `unknown`。
- 范围：`createHistoryRange(mode, anchor)` 周 = `getWeekStart(anchor)` 起 7 天（周一起始）、月 = 自然月、年 = 自然年、全部 = 无界；`periodMatchesRange` 对周/月/年用 `isRangeIntersecting` 判断文件覆盖周期与范围是否相交；`all` 不过滤（副本与未知日期文件只在此范围出现）。
- 时间线范围纳入所有相交的日期已知文件（含周/月/季/年文件），但活跃记录（`buildActivityCounts`）只统计记录根内**非副本、日粒度**的 Markdown 文件，按 `dateKey` 累加每个文件的 `recordLines.length`（合并行计 1）；同一天多个文件求和。

### 9.3 活跃记录口径（GitHub 风格，`--ncl-activity-0..4`）

- 强度分档 `activityLevel(value, max)`：`max <= 0` 或 `value <= 0` → 0；否则 `ceil(value / max * 4)` 截断到 1–4。周/月视图的 `max` 取该周/该月内所有日期的最大计数；年视图取全年 12 个月共用的年度最大计数，使 12 个迷你月历强度可横向比较。全部范围不画日历，只统计总计数与有记录天数。
- `buildWeekActivity(anchor, counts, today)`：周一至周日固定 7 天，含日期、星期索引、计数、强度、`isToday`；返回合计与有记录天数。
- `buildMonthActivity(year, month, counts, today)`：7 列（周一为首列）、行数 = `ceil((月首偏移 + 天数) / 7)`（4–6 行）、含前后补位（补位格 `isPadding`）；闰年 2 月 29 天（`daysInLocalMonth` / `isLeapYear`）。
- `buildYearActivity(year, counts, today)`：固定 12 个迷你月历（同 7 列行结构），含年度合计与有记录天数。
- 所有日期计算用本地时区与可注入的 `today`，不依赖真实当前时间；今天格在周/月/年视图中标识。`pickDefaultMonthAnchor` 提供当前月为空时回退最近有按日记录的过去月份的选择逻辑。
- 点击日格：`filters.dayKey` 只匹配 `periodInfo.kind === "day"` 且非副本、`dateKey === dayKey` 的记录（不匹配覆盖该日的周/月文件）；再次点击同格或移除筛选清除。年视图点击月份标题切到该月「月」视图；日格按钮采用 roving tabindex（仅当前日期 tab 停靠），方向键按 ±1 天/±7 天移动，`Home`/`End` 到范围首/末日期，年视图中 `PageUp`/`PageDown` 跳到上/下月同一天（不跨出本年度），并移动到目标日格；`Enter`/`Space` 保留按钮原生激活。每个日格带完整 `aria-label`（日期、星期、条数）。
- 非按日模板提示数据：`hasNonDayRecordFiles`、`scopeNonDayRecordCount`、`scopeDayRecordCount`；范围为全部时的说明数据 `scopeCount`、`scopeUnknownOrCopyRecordCount`；根目录未知/副本文件计数 `rootUnknownOrCopyFileCount`。当范围内只有非按日记录且活跃合计为 0 时，UI 显示模板提示而不绘制误导性的空白图。

### 9.4 时间线、统计、筛选、搜索与分批

- **排序与分组**：范围文件按周期起点降序，`unknown`/副本排在最后（同类按文件名/路径）；同一文件内按源行号倒序生成卡片（最新行在前），合并行仍在原位置并作为 1 条记录。每张卡片保留 `lineIndex` 用于打开并定位。
- **统计 `computeRecordStats`**：记录条数（合并行计 1）、涉及笔记数（规范化 `linkTarget` 去重）、净变化字数（只累加有合法 `stats.total` 的行）、`missingStatsCount`（缺统计行数）、已删除/封存/合并计数。概览在 `missingStatsCount > 0` 时注明「不含 N 条缺少统计的记录」。
- **筛选**：`summarySource` 单选 `all | ai | local-fallback`（`ai` 只匹配有效 AI 摘要，包含新无前缀与旧 `AI 总结：`；`local-fallback` 值在 UI 标为「本地回退」并同时包含 `local-fallback` 与 `local-merge`，无摘要的记录仅「全部」可见）；`statuses` 多选 `deleted | merged | sealed`，组内 OR；不同维度之间 AND（摘要来源、状态、来源笔记、搜索、指定日期）。`isMergedRecord` 以 `merge-` 标记前缀（或旧 `merged: true` 兼容）判定。`normalizeHistoryFilters` 去重、规范化来源键与空值。
- **来源笔记**：`buildSourceRanking(items, 5)` 按规范化来源键聚合，显示别名或链接末段名，降序取前 5；排名基于所选范围（并只受 `dayKey` 限定，不受其他筛选影响），使侧栏选项不会因选中而消失；选中来源后按 `normalizedSourceKey` 精确匹配，即使它不在前 5 也保留已选来源描述。
- **搜索**：`searchText` 小写语料，包含别名、链接目标、规范化路径、显示名、摘要正文、记录文件名、周期 baseName、周期标签、完整路径；`query = search.trim().toLowerCase()` 作为字面子串 `includes`（不是正则）；UI 输入 150ms 防抖（IME 组合输入期间不触发），`Enter` 立即应用，`Esc` 清空。
- **分批**：`sliceTimelineForDisplay(groups, 30)` 按分组顺序截取前 `limit` 条记录（可以截断在某个文件分组内，保留分组结构为前缀切片）；返回 `shownCount/totalCount/hasMore/remainingCount`；UI「加载更早记录 · 剩余 N 条」每次把可见上限 +30 并保留滚动；筛选、搜索、切换范围/周期或清空条件将上限重置为 30。
- **打开行为**：卡片与时间按钮调用 `host.openRecordNote(targetPath, lineIndex, newTab)`；`main.openRecordNote` 用 `getLeaf(newTab ? "tab" : false)` 打开文件，源码模式将光标移到目标行并滚动，阅读模式用临时状态 `{line: lineIndex}` 尽力定位，定位失败只记录警告不阻断打开；`↗` 按钮调用 `openSourceNote` 并阻止冒泡，已删除来源禁用。`main.openPath` 复用同一逻辑供冲突弹窗打开目标。
- **UI 结构**：窄屏单栏（概览在结果上方），宽度 ≥ 820px 时左侧 240px 粘性侧栏（概览 + 只读页脚）+ 右侧主栏（搜索、筛选摘要/清除、结果元信息、时间线、读取失败提示）；`ResizeObserver` 更新宽度档位。筛选清除芯片、状态筛选、摘要来源 radio、来源按钮、摘要展开/收起、分页按钮均带 focus key 保持键盘焦点；另有一个 `aria-live="polite"` 状态区播报当前显示条数。

## 10. 阅读视图记录增强（v1.3.1）

- **纯模型 `src/core/reading-model.ts`**：
  - `buildRecordViewMeta(rawLine)` 识别单行记录：时间/范围、wikilink 别名、已删除/封存状态、`merge-` 合并标记、统计、比例（含真实内联条 HTML 或省略）、摘要类型（`ai-legacy` / `ai-plain` / `local-fallback` / `local-merge` / `none`）与 `kind`；对损坏/不确定/多行/非法标记返回 `null`。
  - `findRecordSourceLines(sectionText)` 逐物理行分类，代码围栏（反引号/波浪线）内一律 `other`；记录候选必须从列 0 以 `- ` 开头并带合法行尾标记。
  - `planRecordListMapping(sectionText, renderedItemCount)` 保守全有或全无：节内必须含 `%% ncl:`；节内除有效记录外不得出现任何会产生额外列表项的来源结构（手写/有序/任务/嵌套列表、引用块、缩进代码、代码围栏、HTML 块/列表标签、脚注、分隔线、游离标记）；有效记录数必须等于渲染的 `li` 数量且 `> 0`；全部满足时按文档顺序一对一映射，否则返回 `null`。
  - `buildRecordClassNames(meta)`：`ncl-record-item`、`ncl-record-kind-<kind>`、`ncl-record-has-summary|no-summary`、`has-stats|no-stats`、`has-ratio|no-ratio`、`ncl-record-deleted`、`ncl-record-sealed`、`ncl-record-merged`、`ncl-record-snapshot-some`；`buildRecordDataAttributes(meta)` 输出 `data-ncl-kind/-summary-format/-deleted/-sealed/-merged/-snapshot/-has-stats/-has-ratio/-time`。
- **`src/ui/reading-view.ts`**：`registerReadingEnhancer(plugin)` 调用一次 `plugin.registerMarkdownPostProcessor`（随插件卸载由 Obsidian 注销）；`enhanceReadingElement` 是导出给隔离调试的纯 DOM 入口。只对已匹配的 `li` 添加 class 与 `data-ncl-*` 属性，不 wrap、不移动、不删除、不改文本、不加事件/定时器/子组件；已处理元素幂等跳过；所有异常捕获后 `console.warn` 并保持 DOM 原样，先校验全部目标再一次性写入避免半处理。
- **样式 `src/ui/styles/reading.css`**：所有选择器限定在 `.markdown-preview-view` / `.markdown-rendered` 下的 `li.ncl-record-item` 或 `.ncl-ratio-bar`；卡片层次、AI/本地来源左边色、删除虚线、合并双线左边、封存点线右边、长链接/摘要换行、比例条 72px 圆角条；`@supports selector(:has(*))` 内为含 `.ncl-ratio-bar` 的 `li` 提供 CSS-only 渐进兜底卡片样式（嵌入/悬停预览拿不到节信息时仍可受益）；打印保留比例条颜色并避免拆行；无动画，`prefers-reduced-motion` 下禁过渡。未改动根 `styles.css` 之外的运行时结构（根文件已整合本片段）。
- **降级路径**：`getSectionInfo` 不存在/返回 null/文本不含 `%% ncl:`/含手写列表等不安全结构/`li` 数量不符 → 该节不做任何增强，保持 Obsidian 原生渲染；不支持 `:has()` 的浏览器只跳过兜底规则；未来阅读视图 DOM 结构变化最多导致不再添加样式，源 Markdown 与记录本身始终可读、可用。

## 11. 同步数据安全与并发加固（D5，v1.3.1）

### 11.1 数据归属与 Sync 边界

| 数据 | 位置 | 随官方 Sync 同步？ | 设计约束 |
| --- | --- | --- | --- |
| 待记录 diff | `local/pending/` | 否（插件子目录被跳过） | 只在本机；不进 `data.json`/笔记；外部源覆盖/删除时封存保留 |
| 目标指纹 / 运行态 | `local/targets.json`、`local/runtime.json` | 否 | 各设备独立校验与计时 |
| API Key | `app.secretStorage`（旧版回退 `local/secrets.json`） | 否 | 按设备；不进 `data.json`、日志、文档；缺失时不冒用他机 Key |
| 插件设置 | 顶层 `data.json` | 是（需开启社区插件同步） | 只放跨设备共用设置；外部改写重载合并；不放 pending/缓存/临时 UI 状态 |
| 周期记录笔记 | 记录根目录 Markdown | 是（受 Sync 设置与单文件上限约束） | 只追加、指纹校验、稳定性复读、独立行回读、冲突保留 pending、不自动拆分 |
| 两类冲突副本 | 记录根目录 Markdown | 是（普通 Markdown） | 永不自动删除/改写/合并；回顾仅「全部」中标「副本」 |
| 回顾缓存 / 面板最近结果 | 内存 | 否 | 只读/会话内；关闭即清空 |

- 官方 Sync 对插件目录只同步顶层 `manifest.json`、`main.js`、`styles.css`、`data.json`；`data.json` 的 `onExternalSettingsChange()` 在类型声明中自 1.5.7 可用，`minAppVersion: 1.6.0` 可安全使用。设备本地存储 API（如 `App.saveLocalStorage`，1.8.7+）未被用作必要依赖：v1.3 的记录面板最近结果与回顾视图状态都只在内存中。
- 单文件同步上限（Standard 5 MB / Plus 200 MB）：插件不会自动拆分、删除或迁移记录笔记。**当前只在设置页的同步说明中静态提示**「接近上限时（约超过 4 MB）改用更细的周期模板」，**没有**按实际文件大小实时检测、阈值警告或面板提示的实现（与计划 S8 的理想提示有差距，列为待办/已知边界）。
- 官方 Markdown 冲突处理（自动合并或 `.sync-conflict-YYYYMMDD-HHMMSS.md` 冲突文件）由 Sync 与各设备同步设置决定，插件无法控制；真实行为依赖 §8.6 双端验收。

### 11.2 外部设置重载与键级三方合并

- **纯函数 `src/settings-merge.ts`**：
  - `cloneSettings` 复制设置并复制 `excludedFolders` 数组；`settingsEqual` 比较全部 11 个字段（含 `excludedFolders` 逐项与 `onboardingDismissed`）；
  - `applySettingsInPlace(target, source)` 逐字段拷贝到现有对象（保持设置页闭包引用的对象身份，避免外部刷新后输入绑定失效）；
  - `mergeExternalSettings(baseline, current, remote)`：以 `remote` 为底；对每个键，若 `current` 与 `baseline` 不同（本地已改，包括改成 `false` 或清空为 `null`/空数组/空字符串）则保留 `current` 值，否则采用 `remote` 值；不修改任何输入对象（返回新对象）。
- **`main.ts#onExternalSettingsChange()`**：
  1. `service` 尚未创建时直接返回（加载早期安全）；`try` 中 `loadData()` + `normalizeSettings` 得到 `remote`，读取/归一化异常只 `console.warn` 并返回，不抛未处理错误。
  2. `baseline = persistedSettings ?? cloneSettings(settings)`；`merged = mergeExternalSettings(baseline, settings, remote)`；`applySettingsInPlace(settings, merged)` 原地更新；`persistedSettings = cloneSettings(remote)` 作为新的持久化基线。
  3. 不调用 `saveData`，不把内存写回磁盘；若 `destinationRoot`/`pathTemplate` 相对 `persistedTargetConfig` 有变化，清除旧目标冲突并更新 `persistedTargetConfig`；`scheduler?.reschedule()`；`refreshStatus()`、`refreshReviewViews()` 刷新界面。
  4. 设置页若打开：`preserveLocalInput = tab.hasPendingLocalEdits() || !settingsEqual(merged, remote)`；调用 `tab.refreshAfterExternalSettingsChange({preserveLocalInput})`（保留输入时只刷状态区并提示已保留正在编辑的输入与载入其余更新；否则重绘并提示已载入）。`refreshSettingsTabIfOpen()` 在内部提交/丢弃/解决冲突后也遵循同样保护。
- 初始 `onload` 时 `persistedSettings = cloneSettings(settings)`；每次 `saveSettings()` 成功后同步 `persistedSettings = cloneSettings(settings)`，因此下一次外部重载能精确识别本地未保存的改动。
- 设置保存/变更遵循 `persistedTargetConfig` 的现有「换目标配置清除旧冲突」逻辑，不删除旧目标笔记、旧 pending，也不因配置变化触发写入。

### 11.3 并发与安全加固

- **独立记录行回读（`hasStandaloneCommitLines`）**：除幂等判定用的 `hasCommitLines`（标记存在即可）外，写入后的回读要求每个本批标记位于独立记录行（该行 `startsWith("- ")` 且 `trimEnd()` 以标记结尾）。若 Sync 自动合并把记录拼到其他文本上，返回 `verify-failed` 并保留 pending，避免在记录已损坏时错误清空待记录。
- **创建竞态**：新文件在 `create` 前先 `ensureParentFolders` 并再次检查 `exists`；若已被外部创建，读当前内容：已含本批全部标记 → 幂等成功；否则 `target-unstable`（不覆盖）。`create` 抛错后同样重读目标区分「外部已创建（含/不含本批标记）」与真实写入失败；已有目标仍只走 `append`，绝不重写。
- **读取异常**：写入前读取目标失败时按文件是否仍存在返回 `target-unstable` 或 `target-missing`，保留 pending；追加前删除/消失目标时 `target-missing`；写入后目标消失或读取失败 `verify-failed`。
- **稳定性复读**：已有目标读取后等待 `stabilityDelayMs` 再读，期间变化若已含本批标记 → 幂等成功，否则 `target-unstable`；`merge` 模式也执行该复读。
- **外部源笔记**：
  - `noteDeleted(path, {external?})`：无 pending 时仅清理/重设干净基线；有 pending 且近期无本地编辑活动（10 秒编辑窗口）时按外部删除封存保留旧片段（`applyCaptureToPending` 外部处理），`deleted` 标记只用于本地删除；显式 `external` 可由调用方指定。近期的本地删除仍按删除记录处理。
  - 外部重命名：`noteRenamed` 迁移 pending、干净基线与 targets 路径；`folderRenamed` 迁移目录前缀下所有路径；随后 `main.ts` 清理旧路径的捕获计时器与提示，避免旧路径定时捕获写入错误 pending。
  - 外部覆盖：已有 pending 且无近期本地编辑时封存旧片段并从新内容继续；无 pending 的干净笔记外部变化只重设基线，不产生虚假待记录。
- **按笔记丢弃**：见 §4.3（`discardPending` 互斥执行，逐条安全删除，失败保留该项与冲突，不影响其他笔记与目标/副本/源笔记）。
- **冲突副本只读**：`isConflictCopyPath` 识别 `.冲突副本-` 与 `.sync-conflict-` 两类；合并命令拒绝副本；`copy` 模式遇同名副本/冲突文件检查其是否已含本批全部标记（复用）否则递增序号另选文件名，不覆盖；记录根内的副本因记录根目录始终排除而不会被当作待记录源跟踪，单测覆盖了记录根内两类副本在丢弃、清空、正常提交、外部更新与合并命令下的零改动。`record-history` 的 `isConflictCopyFileName` 同样识别两类，仅用于展示。

### 11.4 D5 未验证边界（发布门槛）

- **真实双端 Obsidian Sync 验收未执行**：`docs/PLAN.md` §8.6 的 SY-1 至 SY-11（两套隔离仓库 + 独立 `--user-data-dir` + 专用 Sync 测试远端；自动合并与创建冲突文件两种模式）全部未执行；当前只有 `ledger-sync.test.ts`、`settings-merge.test.ts`、`settings-model.test.ts`、`record-history.test.ts` 等内存模拟单测。
- 因此 **D5 发布门槛未关闭**，不得宣称「已兼容 Obsidian Sync」；SY-1 外部设置重载、SY-4/SY-5 双端并发追加/首次创建、SY-7 副本、SY-9 回顾刷新、SY-10 设置页未保存输入、SY-11 单文件上限提示等都需真实环境或界面冒烟确认。
- 单文件大小提示目前只是设置页静态说明，没有活动监测；未执行真实大文件与 Sync 跳过同步的验证。
- v1.3.1 完整真实 Obsidian 1.15 实机复验未完成：用户已在真实 Obsidian 1.15 使用 v1.3.0 并反馈回顾读取与设置页问题，v1.3.1 已修复且经临时 Chromium DOM harness（mock API）复测，但尚未在真实 Obsidian 中复验；记录面板/阅读增强/首次引导/状态栏键盘可访问性等 UI 目前仍仅通过类型检查、构建与纯模型单测，未经实机验证。

## 12. 测试策略与已知边界（v1.3.1）

- 纯核心模块（diff、paths、render、pending、ai、scheduler、settings-model、settings-merge、panel-model、record-history、reading-model、record-merge）用 Vitest 单元测试覆盖边界；UI 类（`ItemView`/`PostProcessor`/Modal/设置页）依赖 `obsidian` 运行时不直接进入 Vitest 导入链，其可测规则拆到无运行时 `obsidian` 的纯模型文件。`tests/obsidian-stub.ts` 只提供 `moment`；生产 bundle 仅 external `obsidian`（及编辑器相关可选 peer），其余逻辑打包进 `dist/main.js`。
- 记录合并用字节级精确断言覆盖解析（含 D4 旧/新）、分组、聚合、替换与重复合并；`LedgerService.mergeCurrentRecordFile` 覆盖 AI/本地/单条沿用、目标指纹、冲突清理、pending 幂等收尾、失败分支、编辑器缓冲区与副本拒绝；`ai.test.ts` 覆盖合并提示词与回退；`render.test.ts` 覆盖 D4 输出矩阵。
- `LedgerService` 通过内存 Vault/Adapter 与可控时钟测试完整提交协议，并模拟同步竞态（读后变更、写后覆盖/拼接、清理失败重启、首次创建竞态、外部源笔记覆盖/删除/重命名、两类副本只读）；断言已有目标写入只调用 `append`、不重写旧内容。`settings-model.test.ts` / `settings-merge.test.ts` 覆盖 D2 默认、老用户引导归一化与外部设置键级三方合并。
- 当前自动验证口径（v1.3.1）：**13 个测试文件、257 个用例全部通过**（热修未新增用例）；`tsc --noEmit` 0 错误；esbuild 生产构建成功（本沙箱经同版本 esbuild CLI 按 `esbuild.config.mjs` 同一配置执行，banner `record-my-learning v1.3.1`，`dist/main.js` 288,832 字节，随后 `normalize-eol dist/main.js`）；`scripts/package.mjs` 生成 `release/record-my-learning-1.3.1.zip`（12 个条目、399197 字节）、release 目录与 `SHA256SUMS.txt`，四项 SHA-256 重算匹配。精确命令、沙箱 `spawn EPERM` 说明与结果见 [使用手册 · 验证记录](guide.md#验证记录) 与 [README · 开发与验证](../README.md#开发与验证)。
- **v1.3.1 真实使用热修（§8.5）的补充验证**：临时真实 Chromium + 忠实 Obsidian DOM harness（`addClass` 不拆空格，mock API）复测：回顾视图周/月/年/全部四视图正常渲染，设置页 17 项、5 个分区标题无缺失且无诊断错误。这是临时模拟 DOM 环境，不等同真实 Obsidian 1.15 实机复验；harness 用完已清理。
- **未验证（不得当作已通过）**：
  - v1.3.1 完整真实 Obsidian 1.15.0 隔离仓库桌面复验与冒烟（用户反馈的回顾读取、设置页缺项/误报已修复，但覆盖 1.3.1 后的实机复测仍待用户完成；记录面板、阅读增强、首次引导、外部设置重载、状态栏键盘操作等仍未经实机验证）；
  - 真实双端 Obsidian Sync 验收（§8.6 SY-1–SY-11），D5 门槛未关闭；
  - 真实第三方 AI 服务（只有单测 mock；不连接真实服务）；
  - 移动端、Obsidian 1.6.0 最低版本实机；
  - 主题/窄屏/高对比/200% 缩放的视觉实测矩阵（样式与纯模型测试不能替代实机视觉确认）；
  - `docs/images/` 旧截图仍为 v1.2 期间界面，待重拍 v1.3 新界面。
- 已知边界：记录面板预览大文件时有界降级可能省略逐行预览；回顾只识别严格文件名日期，固定/自定义模板仅「全部」可见；阅读增强对混合手写列表/嵌入/悬停预览等保守回退；设置页单文件大小仅静态文字说明；合并命令无撤销快照；最近结果与回顾缓存只在内存；Sync 自动合并产生的重复/格式问题需用户手动整理，插件不静默去重。
