# AGENTS.md — record-my-learning（常驻规则）

<!-- workspace-init:begin -->
## 工作区约定（常驻规则）

> 本区块由 `workspace-init` 维护，重跑整体替换。项目自己的规则写在下方「项目规则」区。

### 分层判据

- **常驻规则**（本文件）：任何时候都成立，每次会话都在场。
- **记忆**（`memory/`）：用到才需要。先看 `memory/index.md` 的「何时读」，命中才打开文件，不要整目录通读。
- **一次性产物**：报告、日志、中间文件。不进规则也不进记忆。

判据：下次不一定用得上 → 别写进常驻；每次都必须知道 → 别只躺在记忆里。

### 记忆协议

- **写前查重**：`python .agents/scripts/memory.py find "<关键词>"`；同主题改原文件，不建第二份。
- **只记耐久**：决策及理由、硬约束、环境坑、用户偏好、踩过的坑。不记流水账，不抄代码。
- **格式**：frontmatter 必带 `title` / `when` / `updated`；`when` 写触发情境（"当要改 CI 时"），不是主题名。
- **索引派生**：表格由脚本从 frontmatter 生成，不要手改；改完文件跑 `python .agents/scripts/memory.py index`。

### 纪律

- 改文件前先读；不确定先查，查不到写「待确认」，不编造事实与 API。
- 破坏性操作先讲清影响范围；同一结论只留一处，其他地方放指针。
- 密钥、token、连接串不写进本文件和记忆，只写"去哪拿"。

| 路径 | 职责 |
|---|---|
| `AGENTS.md` | 常驻规则 |
| `memory/index.md` | 记忆索引（路由） |
| `memory/*.md` | 单条记忆，按需展开 |
| `.agents/scripts/` | 部署 / 索引 / 自检 |
<!-- workspace-init:end -->

## 项目规则（人工维护）

<!-- 本区由 workspace-init 创建一次，之后不再改写。项目专属规则写在这里。 -->

### 本项目是什么

Obsidian 插件 **Record My Learning**（插件**显示名**，各单词首字母大写、以空格分隔；插件 id、安装/项目目录与包名仍为 `record-my-learning`），作者 **Meng Yi**，当前版本 **v1.4.0**。面向 Obsidian 用户：用类似 Git 的字符级 diff 跟踪笔记修改，待记录 diff 暂存在不同步的隐藏目录 `local/`；在右侧**记录面板**查看待记录统计、行级 diff 预览与将写入目标（D1：状态栏 / Ribbon 打开面板），手动或按小时自动（默认关闭）写入**固定月度记录**：每月一篇 `<destinationRoot>/YYYY-MM.md`（直接放在记录根目录下），月记内每天一个二级标题 `## YYYY-MM-DD`（标题下空一行），每条记录仍是原来的独立单行 `- HH:mm … %% ncl:… %%`；同一天多次提交自动进入同一日期标题下、每条记录保持独立一行（不折叠摘要、不生成 merge 行）。支持字数、黄绿红三色比例条、可选 AI 总结（新安装默认关闭 D2；成功 AI 摘要无前缀 D4；本地回退保留标签）、只读**回顾**视图（按记录日期统计的 GitHub 风格周/月/年/全部活跃记录 + 按日期区块分组的可搜索时间线）、阅读视图记录增强、设置页重构与首次引导，以及 D5 Sync 数据安全加固（外部设置键级三方合并/重载、创建竞态保护、独立记录行回读、冲突副本只读、`discardPending`）。当前共 **7 个命令**：记录全部待记录变更到周期笔记、仅记录当前笔记的变更、处理周期记录笔记的同步冲突、清空本地待记录变更（不可恢复）、打开当前周期记录笔记、打开记录面板、打开回顾。**v1.4.0 破坏性变更**：移除自定义路径模板设置与 `LedgerSettings.pathTemplate`（旧 `data.json` 忽略、不写回；`destinationRoot` 保留）；删除命令 `merge-current-record-file`（「合并当前记录文件记录」）及主入口处理函数；旧版按日/周/月/季度/年/自定义模板生成的记录文件直接舍弃（不读取、不迁移、不展示、不计入回顾/活跃，**不自动删除磁盘旧文件**）；内部旧 merge 服务/解析仅保留作非用户入口代码，不是可用功能。v1.3.1 的真实使用修复（回顾模型重建时机与渲染兜底、设置分区 `safeRender` 错误隔离/状态兜底/诊断摘要、`addClass` 分开传参、`openSettings` 已打开不误报、`.setting-item-heading` 兼容）保留。

当前阶段：v1.4.0 代码、自动测试、构建与打包已完成（产物在 `dist/`、`release/`）；文档、README、CHANGELOG、AGENTS 与 memory 已同步到 v1.4.0。**未发布改动（2026-12-25）**：① 已按用户要求从源码移除回顾视图的「摘要来源」筛选（`RecordHistoryFilters.summarySource`、UI 单选组与筛选条芯片、对应样式、相关测试与现行文档同步清理；摘要本身解析、徽标展示与摘要正文搜索保留）；② 修复行级 diff 误判：仅删除相邻标题时，保留正文的最后一行因旧/新文本末尾换行状态不同会被标成“删除 B、新增 B”（行级预览与发给 AI 的 diff 片段因此失真）。`src/core/diff.ts#buildLinePatch` 现在对非空文本补齐末尾换行后再做行级 diff（仅忽略 EOF 换行差异，不改变字符统计口径），`src/ui/panel-model.ts#buildLargePreview` 同口径；新增 9 个回归用例。`tsc --noEmit` 0 错误、14 个测试文件 311 个用例通过；版本号未升（仍 v1.4.0），`dist/main.js` 已按当前源码重建（**283,684 字节**，banner 仍 `record-my-learning v1.4.0`，UTF-8 无 BOM + CRLF，供本地验证，未发布），`release/` 未重建（仍是 v1.4.0 已发布旧 zip），待决定版本与发布。v1.3.1 已由 root 提交、打 tag、推送并创建 GitHub Release；**v1.4.0 已由 root 提交、打 annotated tag `v1.4.0`、推送（main 与 tag）并创建 GitHub Release（附 zip 420,539 字节）**。验证口径：`tsc --noEmit` 0 错误；**14 个测试文件、302 个用例**全部通过；生产构建 `dist/main.js` **285,419 字节**（banner `record-my-learning v1.4.0`）；`release/record-my-learning-1.4.0.zip`（12 个条目、**420,539 字节**）。子任务在临时真实 Chromium DOM + 忠实 Obsidian DOM mock + mock Obsidian API harness 中验证设置页 25/25、回顾视图 71/71，**仍是模拟 DOM/mock API，不等同真实 Obsidian 实机**；**v1.4.0 在真实 Obsidian 1.15 的实机复验与完整桌面隔离冒烟待用户完成**；**真实双端 Obsidian Sync 验收（`docs/PLAN.md` §8.6）尚未执行，D5 发布门槛未关闭**；`docs/images/` 仍为 v1.2 期间旧界面/旧格式截图，待重拍。工作区交付并授权发布到 GitHub 公共仓库 `https://github.com/71-MengYi/RecordMyLearning.git`，未安装到用户真实 Obsidian 仓库。

### 技术栈与命令

- TypeScript + esbuild（CJS，仅 `obsidian` external）+ Vitest；Node.js 20+（本轮实测 Node 24.22.3）；`minAppVersion` 1.6.0，真实冒烟环境 Obsidian 1.15.0（Windows，隔离测试仓库）只在 v1.2.0 期间执行过；v1.3.x 与 v1.4.0 均尚未完成真实 Obsidian 实机复验（v1.3.0 真实使用反馈的两个问题已在 v1.3.1 修复并经模拟 DOM harness 复测；v1.4.0 只有纯模型单测与模拟 DOM harness）。
- 常用命令：`npm run check`（`tsc --noEmit` + Vitest）、`npm run build`、`npm run package`（生成 `release/record-my-learning/`、zip、`SHA256SUMS.txt`）、`npm run format:eol`。受限沙箱中 Vitest 默认 forks 可能 `spawn EPERM`，此时用 `node node_modules/vitest/vitest.mjs run --pool=threads`（本轮实测使用绝对路径 Node：`tsc --noEmit`、`vitest run --pool=threads`、`scripts/normalize-eol.mjs dist/main.js`、`scripts/package.mjs`）。**esbuild 环境坑**：本沙箱中 `node esbuild.config.mjs production` 因 esbuild JS API 无法 spawn 二进制而报 `spawn EPERM`（退出码 1）；本轮改用同版本 `node_modules/@esbuild/win32-x64/esbuild.exe` CLI 按配置文件的同一生产参数（入口/外部列表/banner/CJS/es2020/tree shaking/minify/legalComments none/outfile）直接构建成功（v1.4.0：`dist/main.js` 285,419 字节，banner `record-my-learning v1.4.0`；`release/record-my-learning-1.4.0.zip` 12 个条目、420,539 字节），普通环境仍应使用 `npm run build` / `esbuild.config.mjs production`；`scripts/package.mjs` 本身不重新构建，不要用旧 `dist/main.js` 打包（会误把旧产物打进 release）。
- 完成口径：类型检查通过（0 错误）；全部测试通过（v1.4.0 为 **14 个测试文件、302 个用例**）；esbuild 生产构建成功且 `dist/main.js` 经 `scripts/normalize-eol.mjs dist/main.js` 统一为 CRLF；`npm run package` 生成的 zip 条目、`SHA256SUMS.txt`、关键文本 UTF-8 无 BOM + CRLF 校验通过；文档本地链接/锚点与索引版本一致；bundle 含 `v1.4.0` 与固定月记/诊断/视图标记，不含命令 id `merge-current-record-file` 与 `pathTemplate`（内部旧 `mergeCurrentRecordFile` 代码字符串可保留）。真实 Obsidian 冒烟与双端 Sync 未完成时必须在交付说明中如实标注，不得写成已验证。
- `dist/`、`release/`、`node_modules/` 为生成物，不手改；`release/` 由 `npm run package` 重建；`.tmp/` 是临时实测/对比目录，用完清理；v1.4.0 发布流程使用的临时契约/发布脚本已清理。`.dsh/` 是本地 AI/harness 状态，已列入 `.gitignore`，不提交；`.agents/`、`memory/`、`AGENTS.md` 保留在仓库（见「版本管理」）。

### 硬约束与禁止项

- **只交付到工作区**：禁止写入、启用或改动用户真实 Obsidian 仓库（`D:\program-readable\MyObsidianSync` 等）；真实 Obsidian 验证必须用隔离 `--user-data-dir` + `.tmp` 测试仓库，并清理临时文件/进程；不访问真实第三方 AI，不连接真实 Obsidian Sync 账号或真实远端。用户已明确授权将本项目源码/文档/配置发布到 GitHub 公共仓库（见「版本管理」）；这是唯一允许的对外发布，不包含真实 vault 数据、真实密钥或 `.dsh/`。
- **编码与换行**：所有工作区文本文件使用 UTF-8（无 BOM）+ CRLF；改完跑 `npm run format:eol`（`scripts/normalize-eol.mjs` 默认覆盖源码、测试、脚本、文档、配置、`styles.css`、`dist/main.js`、`src/ui/styles` 片段与 `memory/`）。本轮发布后包内 README/guide/DESIGN/index/PLAN 与 release 文本也须无 BOM + CRLF。
- **作者与版本**：作者统一为 `Meng Yi`（`manifest.json`、`package.json`、`LICENSE`、文档）。升版本时同步 `manifest.json`（version/description）、`package.json`、`package-lock.json` 根版本（仅 `version` 与 `packages[""].version` 两行，不动依赖树中 `source-map-js` 等依赖的版本）、`versions.json`、esbuild banner 与 README/docs；当前 **v1.4.0**（`minAppVersion` 1.6.0；`versions.json` 保留旧条并新增 `"1.4.0": "1.6.0"`）。每次发布同步更新根 `CHANGELOG.md` 并在 `docs/index.md` 登记入口。
- **版本管理**：Git 仓库 remote `origin` = `https://github.com/71-MengYi/RecordMyLearning.git`，默认分支 `main`；版本号遵循 SemVer（当前 **v1.4.0**）。v1.3.1 已由 root 完成 commit、annotated tag `v1.3.1`、push（main 与 tag）和 GitHub Release（zip 399,197 字节）；**v1.4.0 已由 root 完成 commit、annotated tag `v1.4.0`、push（main 与 tag）和 GitHub Release（zip 420,539 字节）**。每个发布版本必须打 annotated tag `vX.Y.Z`（如 `git tag -a v1.4.0 -m "Record My Learning v1.4.0"`）并在 GitHub Release 附 `release/record-my-learning-X.Y.Z.zip`。发布流程（仅由 root 执行 git）：确认工作树只含应提交的源码/文档/配置 → commit → `git tag -a vX.Y.Z -m "Record My Learning vX.Y.Z"` → `git push origin main` → `git push origin vX.Y.Z` → 在 GitHub Release 选择该 tag、上传本地 `npm run package` 生成并校验过的 zip。源码/文档/配置入 git；`dist/`、`release/`、`node_modules/`、`.tmp/`、`.dsh/`、`coverage/` 不入 git（见 `.gitignore`），由 CI/本地构建与 GitHub Release 分发。不要提交真实密钥、token、真实 vault 数据或 `.dsh/` 本地 AI/harness 状态；`.agents/`、`memory/`、`AGENTS.md` 保留在仓库。**发布/文档 agent 不执行任何 git 命令**。
- **命名规范**：插件**显示名** `manifest.name` 为 **`Record My Learning`**（各单词首字母大写、以空格分隔；用于插件列表、设置页标题、用户 Notice、AI 提示与冲突副本标题，UI 优先取 `this.manifest.name` / `this.plugin.manifest.name`）；插件 **id** 为 **`record-my-learning`**（Obsidian 要求 id 仅小写字母与连字符），安装目录、项目目录、包名、发布目录/zip、完整命令 id 前缀（`record-my-learning:`）与视图 id 沿用 `record-my-learning`，**显示名与文件夹名不同，不得把目录改成显示名**。行尾标记 `%% ncl:… %%`、`ncl-*` CSS 前缀与 SecretStorage id `record-my-learning-api-key` 是既有兼容格式，禁止随更名或版本改动；旧 id `note-change-ledger` 与历史旧安装目录 `RecordMyLearning/` 不再使用。当前 **7 个命令 id**：`record-all-changes`、`record-current-note`、`resolve-sync-conflict`、`discard-pending-changes`、`open-current-period-note`、`open-record-panel`、`open-review-view`；`merge-current-record-file` 已移除，禁止重新注册为命令或 UI 入口。视图 id 为 `record-my-learning-panel`、`record-my-learning-review`。
- **记录格式（v1.4.0 固定月记 + D4）**：目标文件固定为 `<destinationRoot>/YYYY-MM.md`（直接位于记录根目录下，按提交时刻本地月份命名；`destinationRoot` 可配置、默认 `变更记录`）。月记内每天一个二级标题 `## YYYY-MM-DD`（提交时刻本地日期），标题下空一行，再接记录行；一条记录严格占一个 Markdown 列表行 `- HH:mm … %% ncl:<commitId>:<index> %%`，无加粗/多行 Callout。同一天多次提交自动进入同一个日期标题下，每条记录仍为独立一行，**禁止折叠摘要或生成旧式 merge 行**。写入：新文件 `Vault.create`（`## 日期` + 空行 + 记录行）；已有月记正常 `Vault.append`（当天为最后一个日期标题时追加记录行；新的一天先确保恰有一个空行再追加 `## 日期` + 空行 + 记录行；跨月创建新月记）；**只有**异常/手工场景中当天标题之后还存在其它 `## YYYY-MM-DD` 日期标题（按位置判定，取最后一个匹配标题为当天区块）时，才允许 `Vault.modify` 在当天区块末尾精确插入新记录行，且必须保留所有其它字节、手写内容与换行风格（插入行用文件主导 EOL）。禁止再提供路径模板设置、预设、校验或模板 UI；`LedgerSettings.pathTemplate` 已移除，旧 `data.json` 的 `pathTemplate` 被忽略、不写回。**旧版记录文件舍弃**：按日/周/月/季度/年/自定义模板生成的旧文件不读取、不迁移、不展示、不计入回顾/活跃，**不自动删除磁盘旧文件**（可自行清理）；回顾只识别记录根目录直属 `YYYY-MM.md`，只把当月合法 `## YYYY-MM-DD` 标题下的记录归属日期，旧文件/副本/嵌套/未知文件全部忽略。`renderRecordLine` / `renderMergedRecordLine` 对成功 AI 摘要（`summary.source === "ai"`）只输出正文、不加「AI 总结：」前缀；本地回退保留 `本地回退（原因）：`，旧本地合并保留 `本地合并（原因）：`；旧 `AI 总结：` 前缀行与旧合并行不改写、仅只读兼容解析，不再产生新的合并行。`ParsedRecordLine.merged` 必填，只按行尾标记 id 的 `merge-` 前缀判定；不引入不可见类型标记；解析按结构（时间/链接/统计/比例/尾部）判定，损坏或无法区分的行保守按手写行处理。`mergeCurrentRecordFile` 服务、`record-merge.ts` 旧合并算法与 `mergeSummaries` 仅作内部旧代码保留，**不是用户命令、不得重新暴露或写入功能宣传**；`record-merge.ts` 的行解析/分组仍是回顾与阅读增强的依赖，并为月度解析给 `ParsedRecordLine` 增加可选 `dayKey`。两类冲突副本（`.冲突副本-*`、`.sync-conflict-*`）只读保留，永不自动删除/改写/合并，内部旧合并代码也必须拒绝副本；插件另存的冲突副本内容包含 `## YYYY-MM-DD` 日期标题，回顾忽略所有副本。注意区分：冲突处理弹窗里的 `resolution: "merge"`（「追加到最新笔记（保留双方）」）是冲突解决选项，不是已移除的「合并当前记录文件记录」命令。
- **中间数据、密钥与 D5 同步边界**：改动记录（pending/targets/runtime）只放插件 `local/` 隐藏子目录；`data.json` 只存跨设备共用设置（当前 10 个字段：`destinationRoot`、`autoCommitHours`、`excludedFolders`、`showWordCount`、`showRatioBar`、`showAiSummary`、`aiBaseUrl`、`aiModel`、`aiTimeoutSec`、`onboardingDismissed`；不再有 `pathTemplate`），不得写入 pending、回顾缓存、最近结果或设备临时状态；官方 Sync 只同步插件顶层四个文件（`manifest.json`、`main.js`、`styles.css`、`data.json`），`local/` 不同步。API Key 存 `app.secretStorage`（旧版回退 `local/secrets.json`），按设备保存，绝不写入 `data.json`、文档、测试或记忆；AI 请求只发 diff/摘要/统计，未配置或失败必须明确标注本地回退。`onExternalSettingsChange` 必须重载 `loadData()` + `normalizeSettings`，经 `src/settings-merge.ts` 的键级三方合并（本地已改键优先、其余采用远端）原地更新设置，不写回旧内存；设置页有未保存输入时只刷新状态不覆盖输入；不删除旧目标、旧 pending 或副本。旧 `pathTemplate` 被忽略。记录根目录变化时清除指向旧目标的已知冲突并重算固定月记路径，不删除旧月记、旧 pending，也不自动写入。`discardPending(paths)` 只移除指定 pending 并重置对应基线，不触碰目标/副本/源笔记。旧 pending 仍可提交到固定月记；旧 targets 条目保留无害。内部旧合并代码不是用户入口，不得修改 pending 与源笔记（已完成写入但清理失败的 pending 可先做幂等收尾）。`docs/PLAN.md` §8.6 真实双端 Sync 验收（SY-1–SY-11）是发布门槛：未完成前不得宣称已通过 Sync 兼容验收；单文件 5 MB/200 MB 上限只在设置页作静态文字提示（当前文案：记录按月存放在 `YYYY-MM.md`，单月笔记接近约 4 MB 时建议手动归档或整理已有记录），没有实时大小检测/警告，不自动拆分/删除大文件；不得混用第三方同步与官方 Sync；不得使用真实 Sync 账号/远端。
- **界面模块约定**：新 UI 放 `src/ui/`（`record-panel-view.ts`、`review-view.ts`、`reading-view.ts`、纯模型 `panel-model.ts`）、纯回顾/阅读模型放 `src/core/record-history.ts`、`src/core/reading-model.ts`，设置合并纯函数放 `src/settings-merge.ts`。**新增 `src/core/monthly-note.ts` 模块约定**：纯模块（可进 Vitest，不得运行时 import `obsidian`），导出 `MONTHLY_PERIOD_TEMPLATE = "YYYY-MM"`、`formatMonthKey`、`formatDayKey`、`dayHeadingLine`、`parseDayHeading`、`composeMonthlyNewContent`、`planMonthlyInsertion`；只接受合法 `## YYYY-MM-DD`（容忍行首 BOM），按原文件 EOL 生成新行、保留未插入部分字节；`ledger.ts` / `paths.ts` / `record-history.ts` 应复用这些纯函数，不要在别处复制粘贴另一套日期标题解析口径。`src/core/paths.ts` 的 `resolvePeriodicPath(settings, ts)` 固定返回 `${root}/YYYY-MM.md`（`relativeLabel`/`basename` 为 `YYYY-MM`），不再导出售模板/校验模板函数。`src/core/record-history.ts` 只识别记录根目录直属月记（根目录直属 `^(\d{4})-(0[1-9]|1[0-2])\.md$`），旧格式文件/副本/嵌套/未知文件全部忽略；按当月合法日标题归属 `dayKey`，活跃计数按 `dayKey`，时间线按日期区块 `targetPath#dayKey` 分组（`YYYY-MM-DD · 周X`），周/月/年按记录日期范围过滤。可进 Vitest 的纯模块禁止运行时 import `obsidian`（测试 stub 只导出 `moment`）；依赖 `ItemView`/`Plugin`/Modal 的 UI 不进入 Vitest 导入链。新增 DOM 用 `createEl`/`textContent`，禁止把用户笔记/路径/摘要拼进 `innerHTML`（仅 `renderRatioBar()` 生成的受控 HTML 可用于比例条容器）。记录面板只通过 `RecordPanelHost` 回调读写状态，不直接写文件/调 AI；回顾视图只读、不落盘、不调 AI/网络；阅读增强只添加 `ncl-record-*` 类与 `data-ncl-*` 属性，匹配不可靠时整节回退、不改写/包裹/重排内容。设置页「记录位置与周期笔记」只有记录根目录输入、固定月记规则说明、只读路径/标题预览与高级折叠的「排除目录」，不得恢复模板输入/预设/校验或合并命令文案；使用 `collector/owner` 等安全 DOM 构建方式并保留 v1.3.1 的分区 `safeRender` 错误隔离/状态兜底/诊断摘要；`addClass` 多个 class 必须分开传参。不使用弹窗组件的 `alert`/`confirm`/`prompt`。
- **样式约定**：`src/ui/styles/*.css`（`00-tokens`、`panel`、`review`、`settings`、`modals`、`reading`）是模块化片段，全部作用域限定在 `.ncl-*` 或受控记录选择器；根 `styles.css` 是插件运行时唯一加载的整合单文件，当前**没有**自动拼接脚本，修改片段必须同步根 `styles.css` 相应章节（按 01–09 节顺序），两处都需 UTF-8 无 BOM + CRLF；不要硬编码大面积颜色、不要覆盖 Obsidian 全局元素，优先主题变量与 `--ncl-*` token，支持浅/深色、高对比、`prefers-reduced-motion` 与 `:focus-visible`。
- **文档组织**：插件文档统一放 `docs/`：使用手册 `docs/guide.md`、设计说明 `docs/DESIGN.md`、优化计划 `docs/PLAN.md`（仅顶部维护实施状态，不改计划主体；v1.4.0 仅更新顶部两处状态，正文保留规划原文，实施状态以顶部为准）、截图 `docs/images/`、总索引 `docs/index.md`；根 `README.md` 只做项目简介与入口；根 `CHANGELOG.md` 记录每个发布版本的变更、实测与未验收项（不随安装包分发；README/docs 里的 CHANGELOG 入口用 GitHub 绝对 URL，避免安装包内断链）。新增/改章节或截图后同步更新 `docs/index.md` 的链接；旧截图须如实标注为 v1.2 期间旧界面/旧格式（不是 v1.4.0），待重拍。当前已同步 `docs/guide.md`、`docs/DESIGN.md`、`docs/index.md`、`docs/PLAN.md` 顶部、`CHANGELOG.md` 与 memory。记忆写 `memory/`，规则写本文件，不混放。
- **测试与实测**：提交事务、月记创建/同日/跨日/跨月/CRLF/异常乱序 modify、冲突/旧合并内部代码、D5 时序与 UI 纯模型用内存 Vault/Adapter/mock 单测覆盖；真实 Obsidian 冒烟不连接真实第三方 AI，用本地 mock OpenAI 兼容服务（地址与返回仅用于临时测试，不写入生产配置）。测试数变化时同步更新 README、guide、DESIGN、index、本文件与 memory 中的口径。当前 **14 个测试文件 / 311 个用例**：monthly-note 38、record-history 30、ledger 55、ledger-sync 21、paths 9、render 18、settings-model 14、settings-merge 9、panel-model 31、reading-model 28、record-merge 23、ai 16、diff 12、scheduler 7。临时 Chromium DOM + mock API harness（设置页 25/25、回顾视图 71/71）是模拟环境，不得写成真实 Obsidian 实机验证。

### 待确认

- 待执行：**v1.4.0 在真实 Obsidian 1.15 的实机复验与完整桌面隔离冒烟（待用户完成）**：覆盖升级后固定月记创建、同日多次提交、跨日（空行 + 新日期标题）、跨月新文件、异常乱序精确插入并保留手写/换行、设置页（根目录/只读预览/规则/排除目录/无模板输入）、回顾视图（按日期标题归属与分组、旧文件/副本忽略）、记录面板、首次引导、阅读增强、外部设置重载与状态栏键盘操作——目前只有纯模型单测与临时 Chromium DOM harness（mock API）模拟验证（设置 25/25、回顾 71/71），不等同实机验证。
- 待执行：真实双端 Obsidian Sync 验收（`docs/PLAN.md` §8.6 SY-1–SY-11，自动合并与创建冲突文件两种模式）——D5 发布门槛未关闭，不得写成已验证。
- 未验证：真实第三方 AI 服务、移动端、Obsidian 1.6.0 最低版本实机、浅/深色/高对比/窄屏/200% 缩放视觉矩阵。
- 待补拍：`docs/images/` 的 v1.4.0 新界面/新格式截图（现有 3 张仍为 v1.2 期间旧图：旧按日文件/旧设置页模板区/旧合并结果与旧摘要前缀，不是 v1.4.0）。
- 已发布：v1.4.0 的 git commit、annotated tag `v1.4.0`、push（main 与 tag）与 GitHub Release 上传 `release/record-my-learning-1.4.0.zip` 已由 root 完成（v1.3.1 亦已发布）。
