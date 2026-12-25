# 更新日志

Record My Learning 的版本变更记录。格式参考 Keep a Changelog，版本号遵循 [Semantic Versioning](https://semver.org/lang/zh-CN/)；仓库地址 <https://github.com/71-MengYi/RecordMyLearning>。安装包见各版本 GitHub Release 附件 `release/record-my-learning-X.Y.Z.zip`。

## [1.4.0] - 2026-12-25

固定月度记录改造（破坏性变更）：按用户确认的新语义重做记录格式与回顾口径。记录固定写入 `<记录根目录>/YYYY-MM.md`，月记内每天一个二级标题 `## YYYY-MM-DD`，同一天的多次提交自动归到同一日期标题下且每条记录保持独立一行；删除路径模板设置与「合并当前记录文件记录」命令，旧版记录文件直接舍弃（不读取、不迁移、不自动删除）。

### Breaking / Changed
- **固定月度记录**：记录目标固定为 `${destinationRoot}/YYYY-MM.md`（直接位于记录根目录下，例如 `变更记录/2026-12.md`；按提交时刻的本地月份命名，不再生成 `YYYY/YYYY-MM/YYYY-MM-DD.md` 等按日/周/季/年文件）。记录根目录 `destinationRoot` 仍可配置，默认 `变更记录`，校验与自动排除不变。
- **每天一个日期标题**：月记内每天一个 Markdown 二级标题 `## YYYY-MM-DD`（提交时刻的本地日期），标题下空一行，再接原来的单行记录格式 `- HH:mm … %% ncl:<commitId>:<index> %%`；记录行本身格式、行尾标记与 D4 摘要规则不变。
- **同一天记录自动归并**：同一天多次提交都进入同一个 `## YYYY-MM-DD` 标题下，每条记录仍是独立一行，**不折叠摘要、不生成旧式 merge 行**。新文件 `vault.create`；已有月记正常 `vault.append`（当天是最后一个日期标题时追加记录行；新的一天追加空行 + 新日期标题；跨月创建新月记）。只有异常/手工场景中当天标题之后还有其它 `## YYYY-MM-DD` 日期标题（按位置判定）时，才用 `vault.modify` 在当天区块末尾精确插入新记录行，保留其余内容、手写、换行风格与字节。
- **删除路径模板设置**：移除设置页的路径模板输入、常用预设、token 帮助与相关校验/预览；`LedgerSettings.pathTemplate`、`DEFAULT_SETTINGS.pathTemplate` 移除，`settings-merge.ts` 不再比较/合并该字段；`paths.ts` 的 `resolvePeriodicPath(settings, ts)` 只接收 `destinationRoot` 并固定月记，删除 `validatePathTemplate` / `templatePreview` / `normalizeRelativeTemplate`。
- **删除合并记录命令**：移除命令 `merge-current-record-file`（「合并当前记录文件记录」）及 `main.ts` 主入口处理函数，设置页页脚与其它 UI 文案不再宣传合并命令；当前共 **7 个命令**（记录全部待记录变更到周期笔记、仅记录当前笔记的变更、处理周期记录笔记的同步冲突、清空本地待记录变更（不可恢复）、打开当前周期记录笔记、打开记录面板、打开回顾；原合并命令 id 已移除）。内部 `LedgerService.mergeCurrentRecordFile`、`record-merge.ts` 的旧解析/旧合并算法与 `mergeSummaries` 仅保留作非用户入口内部旧代码，不是可用命令或功能。
- **旧版记录文件舍弃**：旧版按日/周/月/季度/年或自定义模板生成的记录文件**不读取、不迁移、不展示、不计入回顾/活跃**；插件**不会自动删除磁盘上的旧文件**，旧文件原样保留，可自行清理。回顾视图只识别记录根目录直属 `YYYY-MM.md`，按当月合法 `## YYYY-MM-DD` 标题把记录归属到日期；旧文件、两类冲突副本、嵌套文件、未知文件全部忽略。
- **设置页、首次引导与概览同步**：「记录位置与周期笔记」分区改为记录根目录输入（保留校验与防抖）+ 固定月记规则说明 + 本月/下月月记路径与今日标题、同日再次记录的只读预览（标注示例数据）+ 高级折叠的「排除目录」；首次引导第 1 步、状态概览、页脚快捷入口与「数据与多端同步」中单文件上限提示（按月存放在 `YYYY-MM.md`，接近约 4 MB 时建议手动归档/整理）同步更新。保留 v1.3.1 的分区 `safeRender` 错误隔离/状态兜底/诊断摘要与 `addClass` 分开传参修复。

### Added / Internal
- 新增纯模块 `src/core/monthly-note.ts`：`MONTHLY_PERIOD_TEMPLATE = "YYYY-MM"`、`formatMonthKey`、`formatDayKey`、`dayHeadingLine`、`parseDayHeading`（仅接受 `## YYYY-MM-DD` 合法日期，兼容行首 BOM）、`composeMonthlyNewContent`、`planMonthlyInsertion`（返回 `append` payload 或 `modify` 全文；按文件主导 EOL 生成新行，保留未插入部分字节）。
- `src/core/ledger.ts` 的 `writeTargetLocked` 接入月记写入：目标缺失时 `create`（含日期标题的新内容），已有目标时 `planMonthlyInsertion` → 正常 `append`、异常乱序 `modify`；幂等判定、稳定性复读、写入后独立记录行回读、targets 指纹更新、pending 清理与冲突保留语义保持。写入失败/校验失败保留 pending，重试幂等。
- `src/core/render.ts` 的 `composeConflictCopyContent(originalTargetPath, createdAt, lines, dayKey?)` 支持在冲突副本中输出 `## YYYY-MM-DD` 日期标题（ledger 在新副本路径传入 `dayKey`；不传时保留旧 3 参数输出供内部旧代码/旧测试使用）。两类冲突副本仍只读保留。
- `src/core/record-history.ts` 新模型：`RecordPeriodKind = "month" | "unknown"`，`parseRecordPeriod` 只把 `YYYY-MM` 月记识别为 `month`；`parseHistoryFile` 按行扫描，仅当月合法 `## YYYY-MM-DD` 标题下的插件记录行获得 `dayKey`（其它 ATX 标题、跨月标题、无标题/无效标题下内容忽略），`recordLines`/`recordCount` 只含带有效 `dayKey` 的记录；`buildActivityCounts` 按记录 `dayKey` 计数；`buildRecordTimeline` 按记录日期范围过滤、按 `targetPath#dayKey` 日期区块分组（显示如 `2026-12-25 · 周四`），组按日期倒序、组内按行号倒序；旧文件/副本/嵌套/未知文件不计入，相关旧计数恒为 0。`src/core/record-merge.ts` 仅给 `ParsedRecordLine` 增加可选 `dayKey?: string`，解析语义未改。
- `src/ui/review-view.ts` 只列出记录根目录直属月记（`isMonthlyRecordInRoot`），默认定位当前月或最近有记录的历史月份；活跃卡副注改为「按每日标题统计」，移除旧模板/未知副本提示的展示条件；保留 v1.3.1 加载后始终重建模型与渲染兜底。
- 测试：新增 `tests/monthly-note.test.ts`（38 用例）；重写 `tests/record-history.test.ts`（30）；`tests/ledger.test.ts` 增至 55（新增固定月记路由、同日独立行、跨日/跨月、异常乱序 `modify` 精确插入并保留字节、CRLF 插入、`modify` 失败保留 pending 与重试幂等、旧 targets/旧模板文件不受影响等）；`ledger-sync.test.ts` 21、`paths.test.ts` 9、`render.test.ts` 18、`settings-model.test.ts` 14、`settings-merge.test.ts` 9、`panel-model.test.ts` 27 等同步到新口径。

### Migration / 旧数据兼容
- 旧 `data.json` 中的 `pathTemplate` 在 `normalizeSettings` 时被忽略，不再要求/校验，也不会写回；`destinationRoot` 保留并继续生效。已有显式 `showAiSummary` 等设置保持原有语义。
- 本地 `pending/`、`targets.json`、`runtime.json` 数据结构未改：旧 pending 仍可提交到固定月度新笔记；旧 targets 条目保留无害（其中旧路径条目不会被清理，也不影响新目标校验）；`local/` 仍不同步。
- 旧的按日/周/月/季度/年/自定义模板记录文件保留在磁盘上，但插件不读取、不迁移、不自动删除；如需保留请自行备份/整理，如不需要请手动清理（插件不会代删）。回顾视图只显示根目录直属 `YYYY-MM.md` 中当月有效 `## YYYY-MM-DD` 标题下的记录。
- **旧文件恰好与新固定文件名相同（例如旧自定义模板生成了无日期标题的 `2026-12.md`）**：升级后新提交会把它当作已有月记，在文件末尾追加新的日期标题区块（`append`）；回顾只显示带当月 `## YYYY-MM-DD` 标题的新记录，旧的无标题行/无有效日标题的行被忽略（原文件字节仍在磁盘上）。如旧同名文件含需要保留的内容，建议升级前先备份/重命名/清理；若旧内容可能影响追加位置或指纹校验，请先备份再整理。旧版在异常场景下手工构造的乱序日期标题也按同一规则处理（当天标题后有其它日期标题时精确插入）。
- 插件冲突副本（`.冲突副本-*`）与 Sync 冲突文件（`.sync-conflict-*`）继续只读保留、永不自动删除/改写/合并；v1.4.0 起插件另存的副本内容包含日期标题，回顾视图不再读取或展示任何副本（不再出现「仅在全部中显示副本」）；内部旧合并代码仍拒绝处理副本，但已无用户命令入口。

### 验证（2026-12-25 实际执行）
- 类型检查：`tsc --noEmit` 通过（0 错误）。
- 自动化测试：**14 个测试文件、302 个用例全部通过**（`vitest run --pool=threads`）：monthly-note 38、record-history 30、ledger 55、ledger-sync 21、paths 9、render 18、settings-model 14、settings-merge 9、panel-model 27、reading-model 28、record-merge 23、ai 15、diff 8、scheduler 7。
- 模拟 DOM 复测（子任务执行，模拟环境）：临时真实 Chromium + 忠实 Obsidian DOM mock + mock Obsidian API harness 验证设置页 25/25、回顾视图 71/71；不等同真实 Obsidian 1.15 实机，也未连接真实 AI 或 Sync。
- 构建：因本沙箱 esbuild JS API `spawn EPERM`，用同版本 `node_modules/@esbuild/win32-x64/esbuild.exe` CLI 按 `esbuild.config.mjs` 同一生产配置（入口 `src/main.ts`、bundle、CJS、es2020、tree shaking、minify、`legalComments: none`、external 列表、banner `record-my-learning v1.4.0`）构建成功；`dist/main.js` **285,419 字节**，经 `normalize-eol` 后 UTF-8 无 BOM + CRLF（52 个 CRLF 换行，无裸 LF/CR）；bundle 含 `v1.4.0`、`Record My Learning`、`record-my-learning-panel`、`record-my-learning-review`、`open-review-view`、`open-record-panel`、`ncl-settings-render-diagnostics` 等，不含命令 id `merge-current-record-file` 与 `pathTemplate`（不要求删除内部旧 `mergeCurrentRecordFile` 代码字符串）。
- 打包：`scripts/package.mjs` 生成 `release/record-my-learning-1.4.0.zip`（**12 个条目、420,539 字节**）、`release/record-my-learning/` 与 `release/SHA256SUMS.txt`（四项：zip、`record-my-learning/manifest.json`、`record-my-learning/main.js`、`record-my-learning/styles.css`，重算全部匹配）；zip SHA-256：`dbba45fa0dd96437e5087fc8b8c8f3791f1bc1139b07c29904908a86fa4e9ea0`。`release/record-my-learning/manifest.json` 的 version 为 `1.4.0`；zip 条目与 release 目录逐字节一致；zip 内 `README.md`/`docs/**`/关键文本与 release 文本均为 UTF-8 无 BOM + CRLF（`docs/images/*.png` 为未改动的 v1.2 旧图）。
- 文档与元数据：`manifest.json`/`package.json`/`package-lock.json` 根版本（仅根 `version` 与 `packages[""].version`）/`versions.json`（新增 `"1.4.0": "1.6.0"`）/esbuild banner/README/docs/AGENTS/memory 同步到 v1.4.0；README、guide、DESIGN、index、PLAN（仅顶部状态）与 memory 的本地 Markdown 链接/锚点校验通过（校验脚本为发布临时脚本，已清理）；详见 `docs/guide.md`「验证记录」。

### 已知未验收（如实标注）
- **真实 Obsidian 1.15 对 v1.4.0 的实机复测与完整桌面隔离冒烟尚未执行（待用户）**：目前只有纯模型单测、类型/构建检查与子任务的临时 Chromium DOM + mock API harness（设置页 25/25、回顾视图 71/71），模拟 DOM 不等同实机；不得写成已在真实 Obsidian 验证。
- **真实双端 Obsidian Sync 验收（`docs/PLAN.md` §8.6 SY-1–SY-11）尚未执行**：D5 发布门槛未关闭，不得宣称已通过 Sync 兼容验收；v1.4.0 只经内存单测模拟（ledger-sync 21 等）。
- 移动端、Obsidian 1.6.0 最低版本实机、真实第三方 AI 服务、浅/深色/高对比/窄屏/200% 缩放视觉矩阵：未验证。
- 新截图：`docs/images/` 仍为 v1.2 期间旧图（旧界面/旧格式：按日文件、旧设置页模板区、旧合并结果与旧摘要前缀），待重拍；不是 v1.4.0 界面或格式。

### 发布状态（交接）
- v1.3.1 已由 root 提交、打 annotated tag `v1.3.1`、推送并创建 GitHub Release；**v1.4.0 已由 root 提交、打 annotated tag `v1.4.0`、推送（main 与 tag）并创建 GitHub Release（附 `release/record-my-learning-1.4.0.zip`）**。每个版本 tag `vX.Y.Z` + GitHub Release 附件 `release/record-my-learning-X.Y.Z.zip`。

## [1.3.1] - 2026-12-25

真实使用热修：基于用户在真实 Obsidian 1.15 中使用 v1.3.0 的反馈。本版不新增功能、不改变记录格式与存储边界，自动测试未新增用例。

### 修复
- **回顾视图打开后一直显示“暂时无法读取记录”**：加载完成后旧逻辑把模型置为 `null`，而旧的 `render()` 只在模型非空时才重建模型，导致空模型落入错误态。现在只要已加载完成、不在加载中且无加载错误，`render()` 始终从 `currentEntries` 重建模型，并给完整主体构建加渲染兜底。
- **设置页缺项的真实根因**：`src/settings-tab.ts` 两处 `input.addClass("a b")` 把多个 class token 放进一个字符串；真实 Obsidian 的 `HTMLElement.addClass(...args)` 不按空格拆分，直接传给 `classList.add` 会抛 `DOMTokenList` 错误并中断后续分区渲染。已改为 `addClass("a", "b")` 分开传参。
- **设置页分区容错与诊断**：每个设置分区经 `safeRender` 错误隔离，单分区异常不再拖垮整页；补充状态兜底与诊断摘要，便于定位真实环境问题。
- **设置页标题样式兼容**：真实 Obsidian 1.15 的 `Setting.setHeading()` 使用 `.setting-item-heading`（不是旧样式里的 `.set-heading`）；CSS 同时匹配 `.setting-item:is(.set-heading, .setting-item-heading)`。
- **已打开设置却提示“无法自动打开设置页”**：Obsidian `Modal.open()` 会先挂载并置 `isOpen`，再同步执行 `onOpen()`；`onOpen()` 内设置页渲染异常会沿 `openTabById()` 冒泡到 `openSettings()` 的 catch。现在 `openSettings` 分开捕获，并检查设置 modal 已打开时不误报失败。

### 验证（2026-12-25 实际执行）
- 类型检查：`tsc --noEmit` 通过（0 错误）。
- 自动化测试：**13 个测试文件、257 个用例全部通过**（`vitest run --pool=threads`）；与 v1.3.0 相同，未新增用例。
- 构建：esbuild 生产构建（本沙箱经同版本 esbuild CLI 按 `esbuild.config.mjs` 同一配置，banner `record-my-learning v1.3.1`）成功，`dist/main.js` **288,832 字节**；`normalize-eol` 后为 UTF-8 无 BOM + CRLF。
- 打包：`scripts/package.mjs` 生成 `release/record-my-learning-1.3.1.zip`（12 个条目）、`release/record-my-learning/` 与 `release/SHA256SUMS.txt`；四项 SHA-256 重算匹配，`release/record-my-learning/main.js` 与 `dist/main.js` 字节一致。
  - zip 大小：**399197 字节**；zip SHA-256：`455510d90871f933d08e23ee04d58db05085d4eabdd4d7e7405caba057840418`。
- 临时 Chromium DOM harness（真实 Chromium + 忠实 Obsidian DOM mock，`addClass` 不拆空格，mock API）：回顾视图周/月/年/全部四视图正常渲染；设置页 17 项、5 个分区标题无缺失，无诊断错误。该 harness 为临时模拟环境，不等同于真实 Obsidian 实机验证，用完已清理。

### 已知未验收（如实标注）
- **真实双端 Obsidian Sync**（`docs/PLAN.md` §8.6 SY-1–SY-11）：未执行，D5 发布门槛未关闭，不得宣称已通过 Sync 兼容验收。
- **真实 Obsidian 1.15 覆盖 1.3.1 后的复测**：待用户完成；v1.3.1 尚未经过真实 Obsidian 实机复验，完整桌面隔离冒烟仍待补。
- 移动端、Obsidian 1.6.0 最低版本实机、真实第三方 AI 服务、浅/深色/高对比/窄屏/200% 缩放视觉矩阵：未验证。
- 新截图：`docs/images/` 仍为 v1.2 期间旧图（旧界面与旧摘要前缀样式），待重拍。

## [1.3.0] - 2026-12-25

首次精品化发布（v1.3 系列基线）：

### 新增与改进
- **记录面板（D1）**：状态栏、Ribbon 与命令打开右侧记录面板（不再直接提交）；待记录统计、行级 diff 预览、将写入目标、按笔记记录/丢弃、冲突入口与本次会话最近结果。
- **只读回顾视图**：GitHub 风格周/月/年/全部活跃记录 + 倒序时间线、搜索、摘要来源/状态/来源笔记筛选、日格下钻与「加载更早」；只读、内存缓存、不调用 AI。
- **阅读视图记录增强**：仅为可可靠匹配的记录行添加展示类与属性，匹配不可靠时整段回退，不改写内容。
- **设置页重构与首次引导**：状态概览、三步引导卡、五个分区；新安装默认关闭 AI 总结（D2）。
- **摘要格式（D4）**：成功 AI 摘要不再带「AI 总结：」前缀；本地回退/本地合并保留标签；旧前缀记录不改写并继续兼容解析。
- **Sync 数据安全加固（D5）**：外部设置键级三方合并与重载、首次创建竞态保护、独立记录行回读校验、两类冲突副本只读、`discardPending` 按笔记丢弃。
- **命名**：插件显示名改为 `Record My Learning`；插件 id、安装目录、包名、命令前缀仍为 `record-my-learning`，记录标记 `%% ncl:… %%` 与 `ncl-*` 类名保持兼容。

### 验证与边界
- 自动测试 13 个测试文件、257 个用例通过；`tsc --noEmit` 0 错误；生产构建 `dist/main.js` 284,410 字节；`release/record-my-learning-1.3.0.zip`（12 个条目）与 `SHA256SUMS.txt` 校验通过（v1.3.0 历史实测）。
- **未验收**：真实双端 Obsidian Sync 验收未执行（D5 门槛未关闭）；真实 Obsidian 1.15 实机复验当时未完成（后续用户真实使用反馈的回顾读取与设置页问题见 1.3.1）；真实第三方 AI、移动端、新截图待补。
