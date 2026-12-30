# 插件使用手册 · Record My Learning v2.0.0

> 返回文档索引：[index.md](index.md) · 项目入口：[../README.md](../README.md) · 设计说明：[DESIGN.md](DESIGN.md) · 作者：Meng Yi

一个本地优先的 Obsidian 插件：用字符级 diff 记录笔记修改，待记录 diff 暂存在本机隐藏目录；确认后写入**按月 gzip 压缩 JSON 同步月片**。记录只作为同步与回顾数据，不会再给 Obsidian 制造一堆出链。日常直接看**回顾**时间线；需要原生 Markdown 时再显式导出。

## v2.0.0 重点变更（破坏性存储变更）

1. **记录文件改为压缩 JSON**：`<记录根目录>/YYYY-MM.ncl.json.gz`。每月一片、直接位于记录根目录；gzip 压缩的紧凑 JSON，包含 schema 版本、月份、更新时间和结构化记录数组。它不是加密文件，敏感度与旧月记相同。
2. **不再生成 Markdown 月记**：新记录不写入 `YYYY-MM.md`。因此不会产生 `[[…]]` 出链、反向链接与图谱边，也不会被 Obsidian 当作笔记索引。
3. **旧数据自动迁移**：启动时扫描记录根目录直属 `YYYY-MM.md`，只提取合法的插件记录行并写入压缩月片；原文件移动到 `<记录根目录>/legacy/YYYY-MM.md.bak`（非 `.md` 后缀、保留原始内容与手写正文、不自动删除）。旧冲突副本（`.冲突副本-*`、`.sync-conflict-*`）保持只读不动。
4. **查看原生文件改为导出**：命令、回顾视图、记录面板与设置页的“打开当前/今日记录”入口已替换为「导出记录为 Markdown」。导出目录**必须在当前 Obsidian 仓库之外**，避免导出 Markdown 中的 `[[…]]` 又被 Obsidian 索引。
5. **回顾卡片不再跳转记录文件**：点击卡片空白处只在摘要被截断或已展开时切换展开/收起；短摘要卡片点击无动作。卡片上的「打开来源笔记」按钮仍打开真正的来源笔记。
6. **来源重命名跟随**：重命名/移动文件或文件夹时，插件更新受影响月片中的 `sourcePath` 与 `sourceName`；更新失败会记入 `local/rename-patches.json`，在下次提交、回顾刷新或导出前重试。

## 安装与升级

1. 解压 `record-my-learning-2.0.0.zip`（或使用 `release/record-my-learning/` 文件夹）。
2. 复制到 `<你的仓库>/.obsidian/plugins/record-my-learning/`。
3. 重启 Obsidian 或重新加载仓库，在「设置 → 第三方插件」启用「Record My Learning」。
4. 升级用户：工作区就绪后自动迁移旧 `YYYY-MM.md`；会弹出迁移结果提示。旧版插件与新版本不要在两端长期混用，建议各端一起升级。

命名：插件显示名 `manifest.name = Record My Learning`；插件 id、安装目录、命令前缀、视图 id 为 `record-my-learning`。

## 压缩同步月片格式

路径固定为 `<记录根目录>/<YYYY-MM>.ncl.json.gz`，按提交时刻本地月份归档。

顶层字段：

```json
{
  "format": "record-my-learning-store",
  "schemaVersion": 1,
  "kind": "month-records",
  "month": "2026-12",
  "updatedAt": 1767070000000,
  "records": []
}
```

每条 `StoredRecord`：

- `id`：月片内稳定唯一标识（通常 `<markerId>:<markerIndex>`）；
- `markerId` / `markerIndex`：原提交或旧合并标记 id 与序号；
- `createdAt`：提交时间戳；
- `dayKey`：提交时本地日期 `YYYY-MM-DD`；
- `sourcePath` / `sourceName`：来源笔记路径与显示名；
- `timeStart` / `timeEnd`：单条记录时间或旧合并行时间范围；
- `merged` / `deleted` / `sealedMode`（`none | some | all`）：旧合并行、已删除、同步前快照标记；
- `stats`：`added/removed/modified/total` 字数统计（可选）；
- `style`：`showWordCount` / `showRatioBar` 导出样式快照；
- `summary`：`source` 为 `ai` 或 `local`、`text`、本地摘要的 `label`（可选）。

编解码特性：

- 紧凑 JSON + gzip；固定字段顺序与固定 gzip 头，同一数据重复编码字节稳定。
- 读取时校验格式标识、schema 版本、月份一致性、记录结构、统计一致性与 id 唯一；未知版本或损坏文件拒绝读取/覆盖。
- 防御性体积上限：压缩文件 32 MB、解压后 JSON 64 MB。

## 首次使用与记录面板

1. 编辑任意被记录范围包含的笔记，改动先暂存在 `.obsidian/plugins/record-my-learning/local/`（本机隐藏、不同步）。
2. 点击左侧历史图标、状态栏或命令「打开记录面板」。
3. 面板展示待记录卡片、行级 diff 预览、将写入的月片路径。
4. 点击「记录全部（N 篇）」或单篇「仅记录此笔记」写入压缩月片；写入成功后清理 pending。
5. 有冲突时主按钮变为「处理冲突」，可合并到最新记录（保留双方）或另存冲突副本。

记录面板次按钮为「导出本月记录」；上次结果卡片只显示写入路径，不再提供“打开记录笔记”按钮。

## 旧 Markdown 迁移细节

- 只处理记录根目录直属的 `YYYY-MM.md` 且能识别为插件记录行的内容；按 `## YYYY-MM-DD` 标题归属日期。
- 同日/跨日记录保留原顺序；旧合并行、AI/本地摘要、已删除/快照标记、字数与比例条样式按原行推断并转为结构字段。
- 迁移是幂等的：若压缩月片已存在，按记录 id 做并集（同 id 不同内容不会丢记录）。
- 写入月片并回读校验后才归档原文件；归档名为 `legacy/YYYY-MM.md.bak`（重名时递增 `.bak-2` 等）。手写正文与原始字节留在归档中。
- 迁移失败时原 `.md` 保持不动并提示；下次启动重试。回顾在月片缺失时仍可只读回退解析旧 `.md`。
- 迁移完成会清理 Obsidian 对归档路径的元数据缓存；重启后旧归档不产生任何链接记录。
- 旧冲突副本不会自动删除或改名；如仍含 `[[…]]`，需用户自行清理（插件不修改只读副本）。

## 导出原生 Markdown

入口：

- 命令「导出记录为 Markdown」（id `export-records-markdown`）；
- 回顾视图顶部「导出记录」、空状态「导出记录」；
- 记录面板「导出本月记录」；
- 设置页状态卡「导出记录为 Markdown」。

弹窗选项：

- 范围：仅本月（当前日期所在月份）或全部记录；
- 导出目录：默认 `<仓库父目录>/Record My Learning Export`，可填任意仓库外的绝对路径；
- 覆盖已有同名文件：默认关闭；不勾选时若目标已存在会报错并保留原文件。

导出输出 `<导出目录>/YYYY-MM.md`，每月一个文件，格式与旧月记一致：按日期升序排列 `## YYYY-MM-DD` 标题、空行、单行记录（来源链接、字数、比例条、摘要、状态标记、`%% ncl:… %%`）。导出使用 UTF-8 与 CRLF，临时文件写入后重命名。导出只包含插件记录，不包含归档中的手写正文。

**安全限制**：若导出目录解析后位于当前仓库内（含仓库根），直接拒绝并提示。这样可避免 Obsidian 再次索引导出 Markdown 中的 `[[…]]`。导出功能仅桌面端可用；移动端可正常同步与查看回顾，但暂不支持原生 Markdown 导出。

## 回顾视图

- 通过左侧 Ribbon 日历图标、命令「打开回顾」或记录面板「回顾」打开；除用户确认的右键删除单条记录外保持只读，不调用 AI。
- 直接读取记录根目录直属 `YYYY-MM.ncl.json.gz`；不再解析 Markdown 月记。范围选择按月份分片读取，缓存键为路径 + mtime + size。
- 活跃记录按 `dayKey` 归属日期；支持周/月/年/全部、搜索、状态（已删除/合并/同步前快照）与来源笔记筛选、加载更早。
- **卡片交互**：卡片本身无跳转；时间戳为普通文本；长摘要被截断时卡片空白处可点击展开/收起，也可用「展开/收起」按钮（键盘可达）；摘要完整显示时点击卡片无动作、不显示可点击态。来源笔记打开按钮保留，已删除记录按钮禁用。
- **右键删除记录**：在时间线卡片上右键打开菜单，选择「删除记录」后需在确认弹窗再次确认；确认后从对应压缩月片中永久移除该条记录并刷新时间线与统计。只删这一条，不修改来源笔记、本地待记录或其它记录；写入前后执行稳定性等待、回读校验并更新目标哈希，避免后续记录误报漂移。旧 Markdown 回退记录为只读，菜单项显示为禁用。
- 读取失败（损坏、同步中）显示“有 N 个记录月片暂时无法读取，刷新重试”，不显示半截数据，不修改损坏文件。

## 记录范围选择器

入口在 Obsidian 设置 → 第三方插件 → Record My Learning →「记录范围」，位于「记录位置与同步存储」分区之后。

- **拓展名**：自然换行胶囊，绿色=包含、红色=排除，单击切换；初始仅 `.md` 包含；仓库当前已有与新出现但未保存的拓展名默认排除；保存过的拓展名在文件删空后仍保留；支持搜索。`.mtn.md`、`.excalidraw.md`、`.tar.gz` 等复合拓展名会作为独立拓展名识别并计数；未显式配置时先沿用父级后缀（如 `.md`）的包含状态，显式排除 `.mtn.md` 只影响该复合类型，不影响普通 `.md`。
- **文件夹**：默认全部包含；鼠标悬浮/键盘聚焦时行尾显示红色「排除」胶囊；父级排除后整行变红、子项变淡并继承；只做排除，不支持子级反向包含；单击行只展开/收起；记录根目录始终自动排除。
- 「取消 / 保存」统一提交草稿；关闭或 Esc 不写入；保存失败保留弹窗并就地提示。
- 设置字段共 12 个：`destinationRoot`、`autoCommitHours`、`excludedFolders`、`includedExtensions`、`excludedExtensions`、`showWordCount`、`showRatioBar`、`showAiSummary`、`aiBaseUrl`、`aiModel`、`aiTimeoutSec`、`onboardingDismissed`。旧 `excludedFolders` 自动迁移；旧 `pathTemplate` 忽略不写回。
- 被包含的文本类拓展名（如 `.canvas`、`.txt`）可生成字符级 diff；二进制扩展与二进制样内容不生成文本 diff。

## 样式与 AI 总结

- 字数开关与三色比例条开关决定**导出 Markdown**时是否显示 `改 N 字（+新增 / -删除 / ~改写）` 与 `🟨改写% 🟩新增% 🟥删除%` + 比例条；回顾卡片始终展示统计与摘要。
- AI 总结默认关闭；成功 AI 摘要直接写摘要正文（无「AI 总结：」前缀）；本地回退保留「本地回退（原因）：」；导入与解析兼容旧前缀；AI 仅在配置可用时调用，失败明确回退。
- API Key 存系统密钥存储（旧版回退 `local/secrets.json`），不写入 `data.json`、不同步；每台设备分别配置。

## 同步边界与冲突模型

- 同步文件：`<记录根目录>/YYYY-MM.ncl.json.gz`、设置 `data.json`（12 字段）、插件顶层 `manifest.json/main.js/styles.css` 由 Obsidian Sync/社区插件同步管理；待记录、目标指纹、重命名重试队列、API Key 留在 `local/` 或系统密钥存储。
- 写入月片前校验 `lastHash`（字节哈希）；读取前后有稳定性窗口，写入后回读解压并校验本次所有记录标记存在；全部通过才清理 pending，否则保留并返回冲突。
- 冲突弹窗：`target-drift`（月片被外部修改）、`target-missing`、`target-unstable`、`verify-failed`、`write-failed` 等。选择「合并到最新记录」会重新读取最新月片，按记录 id 并集合并（同 id 同内容去重，同 id 不同内容两条都保留并给冲突条目分配确定性后缀 id），按日期/时间/标记稳定排序后写回；「另存为副本」只写 `YYYY-MM.冲突副本-<时间>.ncl.json.gz`，不改主月片。
- 冲突副本只读保留，不自动删除/改写/合并，回顾忽略冲突副本；现有 Sync 生成的冲突文件同样只保留不自动合并。
- 单文件受 Sync 订阅档位限制（Standard 5 MB / Plus 200 MB）；压缩月片接近约 4 MB 时建议先导出归档再手动整理。
- **真实双端 Obsidian Sync 验收（`docs/PLAN.md` §8.6 SY-1–SY-11）尚未执行，D5 发布门槛未关闭，不得宣称已通过 Sync 兼容验收**。

## 命令与快捷入口

当前共 **7 个命令**：

| 入口 | 动作 |
| --- | --- |
| 左侧 Ribbon 历史图标 / 右下角状态栏 | 打开 / 聚焦记录面板 |
| 左侧 Ribbon 日历图标（提示「打开回顾」） | 直接打开 / 聚焦只读回顾视图 |
| 命令 `record-my-learning:record-all-changes`（记录全部待记录变更到周期笔记） | 将全部待记录变更写入当月压缩同步月片；存在冲突时打开冲突处理 |
| 命令 `record-my-learning:record-current-note`（仅记录当前笔记的变更） | 仅记录当前活动笔记的变更 |
| 命令 `record-my-learning:resolve-sync-conflict`（处理记录月片的同步冲突） | 打开冲突处理弹窗 |
| 命令 `record-my-learning:discard-pending-changes`（清空本地待记录变更（不可恢复）） | 二次确认后清空本机 pending，不删除月片/副本/源笔记 |
| 命令 `record-my-learning:export-records-markdown`（导出记录为 Markdown） | 打开导出弹窗，选择仅本月/全部与仓库外目录 |
| 命令 `record-my-learning:open-record-panel`（打开记录面板） | 打开记录面板 |
| 命令 `record-my-learning:open-review-view`（打开回顾） | 打开回顾视图 |

> 说明：表中列出 9 行入口，其中命令为 7 个（两个 Ribbon 入口不是命令）；旧 `merge-current-record-file` 已在 v1.4.0 移除；`open-current-period-note` 已在 v2.0.0 被 `export-records-markdown` 替换。

## 开发与测试

```powershell
npm run typecheck
npm test
npm run build
npm run package
```

- 自动化测试：**18 个测试文件、322 个用例**（`vitest run --pool=threads`），覆盖：
  - 压缩月片编解码、确定性、损坏/版本/重复 id 拒绝、并集合并、来源重命名；
  - 旧 Markdown 迁移与导出格式；
  - Ledger 提交/冲突/副本/迁移/重命名跟随/损坏文件拒绝覆盖；
  - 回顾模型直接从月片构建时间线、活跃计数、筛选；
  - 复合拓展名识别、继承与显式排除、二进制复合后缀、范围选择器计数；
  - 时间线记录单条删除（保留其它记录、空月片、外部新增记录、目标哈希刷新、非法路径/缺失/损坏/写入失败拒绝）；
  - 设置/范围/路径/面板/同步等既有纯模型。
- 构建：esbuild 同配置生产构建，`dist/main.js` 经 `scripts/normalize-eol.mjs` 统一为 UTF-8 无 BOM + CRLF。
- 真实 Obsidian 1.15.0 隔离测试（独立 `--user-data-dir` + `.tmp` vault + CDP）已执行：旧月记迁移、旧文件归档、回顾读取压缩月片、短/长摘要卡片点击、无“打开记录笔记”按钮、导出弹窗默认路径与范围、仓库内目录拒绝、仓库外导出成功、重启后旧归档无内部链接；2026-12-30 增量自测验证范围选择器将 `.mtn.md` / `.excalidraw.md` 列为独立胶囊、保存后运行期包含/排除行为正确，以及卡片右键菜单 → 确认弹窗 → 单条记录从月片删除并刷新时间线；结果记录于 CHANGELOG 与 memory。
- 未验证：真实双端 Obsidian Sync、真实第三方 AI、移动端、Obsidian 1.6.0 最低版本实机与浅/深色/高对比/窄屏/200% 缩放视觉矩阵。

## 常见问题

**为什么记录文件变成 `.ncl.json.gz`？** 为了不再让每条记录里的 `[[来源笔记]]` 被 Obsidian 识别为内部链接，同时减小同步体积；需要阅读原生 Markdown 时用导出。

**旧月记去哪了？** 迁入压缩月片后归档在 `<记录根目录>/legacy/YYYY-MM.md.bak`，内容完整保留，不会自动删除。如旧月记中还有手写正文，请到归档文件查看。

**导出的 Markdown 放哪？** 必须放在仓库外（默认仓库父目录下 `Record My Learning Export`）；放回仓库会让 Obsidian 重新索引 `[[…]]`，弹窗会直接拒绝仓库内路径。

**以后怎么打开某条记录？** 看回顾时间线即可；点击卡片只会展开/收起长摘要，不会跳转记录文件。需要来源笔记时点卡片上的来源打开按钮。

**如何删除一条记录？** 在回顾时间线的对应卡片上右键，选择「删除记录」并在确认弹窗中确认。只移除这一条并更新月片；来源笔记、本地待记录和其它记录都不会被改动，操作不可恢复。

**重命名来源笔记后旧记录会失效吗？** 插件会更新受影响月片中的来源路径与名称；写入失败会在下次操作前重试。归档中的旧 Markdown 不随重命名更新。

## 许可

[MIT](../LICENSE) © 2026 Meng Yi
