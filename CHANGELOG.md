# 更新日志

Record My Learning 的版本变更记录。格式参考 Keep a Changelog，版本号遵循 [Semantic Versioning](https://semver.org/lang/zh-CN/)；仓库地址 <https://github.com/71-MengYi/RecordMyLearning>。安装包见各版本 GitHub Release 附件 `release/record-my-learning-X.Y.Z.zip`。

## [2.0.0 合规改造] - 2026-12-30（官方插件商店上架）

### Changed
- **官方 ESLint 与代码合规**：新增 `eslint.config.mjs`（`eslint-plugin-obsidianmd` 0.6.0 推荐配置）与 `npm run lint`；修复全部 24 个 error（`innerHTML` 赋值改为 DOM 构建 `src/ui/ratio-bar.ts`、`no-base-to-string`、控制字符正则、iOS 不兼容的 lookbehind、`no-unsafe-assignment`、无必要类型断言、移除未直接使用的 `moment` 开发依赖等）；`prefer-window-timers`、`prefer-active-doc`、`hardcoded-config-path`（运行时传 `Vault#configDir`）、`prefer-instanceof`（跨窗口安全 `src/ui/dom.ts` 辅助，兼容 Obsidian <1.16）均已处理。最终 **0 error、1 条非阻断建议**（`settings-tab/prefer-setting-definitions`：仍使用自定义设置页，未采用 1.13+ 声明式设置搜索）。
- **跨平台 Markdown 导出**：移除 `window.require("path"/"fs/promises"/"os")` 等全部 Node.js API，`main.ts#exportRecords` 改用 Obsidian Vault API（`adapter.list/readBinary`、`vault.createFolder/create/process`）写入仓库内固定文件夹 `Record My Learning Export/YYYY-MM.md`；`src/core/record-export.ts#escapeMarkdownLinksForVault` 转义方括号，导出文件不产生 Obsidian 链接；`EXPORT_DIR` 自动排除在记录范围外并禁止充当记录根目录；`ExportRecordsModal` 移除仓库外目录输入，改为只读位置说明；桌面端与移动端均可使用，`isDesktopOnly` 保持 `false`。新增 `tests/record-export.test.ts`（4 例）。
- **清单与密钥合规**：`manifest.json` 描述改为英文、250 字符内并以句点结尾（不再含 "Obsidian"）；`minAppVersion` 由 1.6.0 升至 **1.11.5**（`versions.json` 同步 `"2.0.0": "1.11.5"`）；API Key 仅存 Obsidian SecretStorage（1.11.5+ 加密落盘），移除 `local/secrets.json` 明文回退及相关读写方法与设置文案。
- **许可证与发布流程**：新增 `THIRD_PARTY_NOTICES.md`（`diff` 8.0.4 BSD-3-Clause、`fflate` 0.8.2 MIT），其全文写入 `main.js` banner；`esbuild.config.mjs` 输出仓库根目录 `main.js`（不再输出 `dist/main.js`，`main.js` 不提交），`npm run build` 先类型检查再生产构建并规范 CRLF；`scripts/package.mjs` 与 `scripts/normalize-eol.mjs` 适配；新增 `.github/workflows/release.yml`：仅当 tag 与 `manifest.json` 版本完全一致时运行 lint/test/build，生成 `main.js`/`manifest.json`/`styles.css` 的构建溯源证明（actions/attest@v4）并创建 GitHub Release（tag 无 `v` 前缀，v2.0.0 为 `2.0.0`）。
- **文档与披露**：新增英文主文档 `README.md`（功能、安装、网络访问与发送数据、API Key、无仓库外文件访问、同步边界、费用、构建与第三方许可证）与 `README.zh-CN.md`；同步 `docs/guide.md`、`docs/DESIGN.md`、`docs/index.md`、`docs/PLAN.md` 顶部与规则文件。

### Verification（2026-12-30 实际执行）
- `tsc --noEmit` 0 错误；`npm run lint` 0 error、1 warning；`vitest run --pool=threads`：**20 个测试文件、349 个用例全部通过**。
- `npm run build` 成功生成根目录 `main.js`（386,758 字节，含第三方许可证 banner、UTF-8 无 BOM + CRLF）；bundle 不含 `window.require`/`fs`/`path`/`os`/`child_process`/`electron` 引用。
- **真实 Obsidian 1.15.0 隔离冒烟 14/14 通过**（独立 `--user-data-dir` + `.tmp/ncl-compliance-smoke` vault + CDP，测试后已关闭隔离实例并清理；未触碰用户现有 Obsidian 进程）：`minAppVersion: 1.11.5`、`isDesktopOnly: false` 插件加载成功；7 个命令注册；旧 `YYYY-MM.md` 迁移为压缩月片并归档 `legacy/2026-12.md.bak`；API Key 写入 `app.secretStorage`，未生成 `local/secrets.json`，`data.json` 不含 Key；导出弹窗（独立 about:blank 窗口）仅显示仓库内固定位置 `Record My Learning Export` 与范围/覆盖选项，无目录输入框；导出生成 `Record My Learning Export/2026-12.md`，内容为 `## 2026-12-25` + `\[\[项目/计划|计划\]\]` 转义引用；索引完成后 `links=0`、`embeds=0`、`resolvedLinks[导出路径]={}` 且归档路径无出链；通过 `vault.modify` 修改导出文件后待记录数量不变（`isTrackableVaultFile=false`）；回顾视图渲染迁移后的记录；主页面无运行期异常。

## [Unreleased] - 2026-12-30

### Added
- **AI 回顾寄语（按自然周更新）**：回顾视图「活跃记录」卡片下方新增寄语区，周 / 月 / 年 / 全部各有一句；采用效果图的淡紫 → 暖杏渐变底、衬线体主标语、实时统计证据（活跃日 / 记录数 / 笔记数）与「换一句」；顶部新增 `REVIEW · 回顾` 眉题与衬线体标题。新增纯模块 `src/core/review-motto.ts`：`buildReviewMottoContext` 使用未过滤的 `scopeItems/scopeStats` 构建事实摘要（统计、最多 4 篇主要笔记与 4 条已有摘要片段，不发送笔记正文）；`OpenAiCompatibleSummarizer.generateReviewMotto` 在 AI 开启且配置可用时请求一句不超过 26 个汉字（清洗后最多 36 字）的寄语（temperature 0.8、max_tokens 120）；未开启 / 未配置 / 调用失败 / 空范围明确使用本地生成文案，不伪装成 AI。自动生成按**本地自然周（周一 00:00 起）**判定：每个所选范围（`week:周一日期` / `month:YYYY-MM` / `year:YYYY` / `all`）在同一周内至多自动请求一次并复用缓存，跨周后自动刷新；「换一句」立即刷新当前范围并递增 revision。缓存写插件本机 `local/review-motto-cache.json`（`format="record-my-learning-review-motto-cache"`、`schemaVersion=1`、最多 48 条），不写入 `data.json`、月片或来源笔记，不随 Sync 同步；AI 开关 / Base URL / 模型变化或本机 API Key 修改会令旧缓存失效。视图打开跨周时用定时器重新校验；`main.ts` 新增 `ReviewMottoService` 与 `ReviewViewHost.peekReviewMotto/getReviewMotto`。设置页 AI 分区、回顾只读侧栏与说明文案同步更新；`src/ui/styles/review.css` 与根 `styles.css` 同步新增寄语样式（浅 / 深色主题变量，窄屏换行，打印隐藏按钮）。
- **时间线记录右键删除**：回顾视图时间线卡片支持右键菜单「删除记录」；确认后调用 `LedgerService.deleteRecord` 从对应压缩月片永久移除该条记录。只删指定 `record.id`，来源笔记、本地待记录、其它记录与冲突副本均不改动；写入前做稳定性等待、读取最新月片合并外部记录，写入后回读校验目标已移除且其余记录完整，并刷新 `targets.json` 哈希与清除同目标冲突态；删除最后一条时保留合法空月片，后续记录不会误报 `target-missing`。旧 Markdown 回退记录无存储 id，菜单项禁用并标明只读。`ParsedRecordLine` 增加可选 `storedId`，`RecordTimelineItem` 增加 `storedRecordId`；`ReviewViewHost` 增加可选 `deleteRecord`，`main.ts#requestDeleteRecord` 用现有 `ConfirmModal` 二次确认。
- **复合拓展名识别**：`src/core/extensions.ts` 新增 `COMPOUND_EXTENSIONS`（`.mtn.md`、`.excalidraw.md`、`.tar.gz` 等），`extensionFromPath` 优先匹配最长已知复合后缀，普通多点文件名仍取最后一段（如 `2026.01.01.md` → `.md`）；`normalizeExtension` 保留多段 token；`isExtensionIncluded` 支持第三个 `excludedExtensions` 参数并按最长后缀匹配，显式排除 `.mtn.md` 优先于包含 `.md`；`buildExtensionScopeEntries` 让未显式配置的复合拓展名继承父级（`.md`）状态而不标「新」；`isLikelyBinaryExtension` 递归检查复合后缀；`collectScopeVaultSnapshot` 接收已保存的已知复合 token；范围选择器说明文案补充复合拓展名。

### Tests / Verification（2026-12-30 实际执行）
- `tsc --noEmit` 0 错误；**19 个测试文件、345 个用例全部通过**（`vitest run --pool=threads`）：extensions 7、scope 16、paths 11、monthly-note 38、record-history 30、ledger 32、ledger-sync 6、render 19、settings-model 16、settings-merge 10、panel-model 31、reading-model 28、record-merge 23、ai 19、diff 12、scheduler 7、record-store 9、record-storage-ledger 11、**review-motto 20**。新增覆盖：范围键 / 周一跨周、未过滤事实摘要（筛选后仍按完整范围）、提示词与本地回退多态轮换、清洗与截断、配置指纹、同周缓存复用、跨周自动刷新、手动「换一句」、并发去重、分范围缓存、错误回退、本机持久化与重载、48 条上限、缓存损坏 / 写盘失败容忍、AI 开关 / URL / 模型失效、AI 请求参数与失败回退。
- 真实 Obsidian 1.15.0 隔离自测（`.tmp/ncl-selftest` + 独立 `--user-data-dir` + CDP 真实鼠标事件）：范围选择器列出 `.mtn.md` / `.excalidraw.md` 独立胶囊并继承 `.md` 包含状态；切换排除 `.mtn.md` 保存后 `data.json` 正确写入 `includedExtensions`/`excludedExtensions`；运行期修改被包含的 `.excalidraw.md` 生成 pending、被排除的 `.mtn.md` 不生成 pending；回顾卡片真实右键菜单出现「删除记录」，点击弹出确认弹窗，确认后时间线由 2 条刷新为 1 条，月片只保留另一条 id，来源笔记未改动。测试实例已关闭并清理临时目录。
- **AI 回顾寄语真实 Obsidian 1.15.0 隔离自测（浅色 moonstone 与深色各完整通过一次，60 项断言；`.tmp/ncl-motto-selftest`，已清理；本地 mock OpenAI 服务仅临时使用，不连接真实第三方 AI）**：验证 AI 关闭时回顾寄语走本地回退（kicker 不写 AI、无 HTTP 请求、`换一句`轮换本地文案并写缓存）；外部设置重载启用 AI 后生成一次 AI 寄语并清洗前缀与 emoji，请求仅含范围统计、笔记名与已有摘要片段；周视图单独生成、切回月复用缓存不增请求；「换一句」立即请求并带改写提示；年 / 全部各自生成且全部视图新增统计脚注；重启后缓存复用，手动把月缓存 `weekKey` 改为上周后重启仅自动重生该范围一次（周缓存仍复用）；确认缓存仅落在 `local/review-motto-cache.json`、不进入 `data.json`；运行期无异常。实机浅 / 深色截图均确认渐变、衬线体标语与按钮布局正常。
- 构建：`dist/main.js` 使用同版本 esbuild CLI 生产构建并 normalize-eol，当前 **384,264 字节**（banner `record-my-learning v2.0.0`，UTF-8 无 BOM + CRLF）；`release/` 仍是此前本地打包产物，本次未重新打包。

### Known / Not Verified
- 真实双端 Obsidian Sync（`docs/PLAN.md` §8.6 SY-1–SY-11）仍未执行，D5 发布门槛未关闭；真实第三方 AI、移动端、Obsidian 1.6.0 最低版本实机与视觉矩阵未验证。

## [2.0.0] - 2026-12-30

破坏性存储变更：记录从 Markdown 月记 `YYYY-MM.md` 改为按月 gzip 压缩 JSON 同步月片 `YYYY-MM.ncl.json.gz`。记录仅作为同步与回顾数据存在，不再在 Obsidian 中产生出链、反向链接或图谱连接；需要原生 Markdown 时改为导出到仓库外。

### Added
- **压缩 JSON 月片**：`src/core/record-store.ts` 实现 `format="record-my-learning-store"`、`schemaVersion=1` 的紧凑 JSON + gzip 编解码、结构/版本/月份/统计/唯一 id 校验、确定性编码、按记录 id 并集合并与来源引用重命名。记录保存 `markerId/markerIndex/createdAt/dayKey/sourcePath/sourceName/timeStart/timeEnd/merged/deleted/sealedMode/stats/style/summary`。
- **旧月记自动迁移**：`src/core/record-migrate.ts` 与 `LedgerService.migrateLegacyRecords()` 在启动时把记录根目录直属 `YYYY-MM.md` 中可识别插件记录迁入压缩月片（幂等并集），原文件归档为 `legacy/YYYY-MM.md.bak`（保留手写内容与原始字节，不自动删除），主进程清理归档路径元数据缓存；旧冲突副本只读不动。回顾在月片缺失时可只读回退旧月记。
- **Markdown 导出**：`src/core/record-export.ts` 按旧格式生成 `## YYYY-MM-DD` 标题 + 空行 + 单行记录（来源链接、字数、三色比例条、摘要、状态标记、`%% ncl:… %%`）。新增 `src/ui/export-modal.ts`，支持仅本月/全部、默认仓库旁 `Record My Learning Export`、强制导出目录在仓库外、覆盖确认与错误提示；桌面端使用 `window.require` 的 `path/fs/promises/os` 写入（临时文件 + rename）。命令 `export-records-markdown` 替换原 `open-current-period-note`（命令仍 7 个）；回顾顶部/空状态、记录面板、设置页快捷入口均接入导出。
- **来源重命名跟随**：`vault.on("rename")` 时更新受影响月片的 `sourcePath/sourceName`；失败写入 `local/rename-patches.json` 供后续重放。

### Changed
- `LedgerService` 写入路径改为二进制读写月片（`readBytes/createBytes/modifyBytes`），保留 `targets.json` 字节哈希、稳定性等待、写入前 drift 检查与回读解压校验；合并冲突改为记录 id 并集（同 id 不同内容不丢记录），副本写入 `YYYY-MM.冲突副本-*.ncl.json.gz`。
- 回顾视图直接读取 `YYYY-MM.ncl.json.gz`（`parseHistoryStore`），不再依赖 Markdown 月记解析；时间线/活跃记录/搜索筛选保持原语义。
- **回顾卡片交互**：移除卡片整体跳转记录文件、时间按钮点击与 Enter 打开行为；点击卡片空白处仅在摘要被截断或已展开时切换展开/收起，短摘要点击无动作；保留来源笔记打开按钮。`review.css` 与根 `styles.css` 同步。
- 面板结果卡片移除“打开记录/副本笔记”链接；冲突弹窗改为“合并到最新记录”/“另存为副本”文案并移除“打开目标笔记”；设置页标题改为「记录位置与同步存储」，预览、规则、同步边界与文件限制说明改为压缩月片与导出；设置字段仍 12 个。
- 版本元数据升至 2.0.0：`manifest.json`、`package.json`、`package-lock.json` 根版本、`versions.json` 新增 `"2.0.0": "1.6.0"`、esbuild banner。

### Tests / Verification（2026-12-30 实际执行）
- `tsc --noEmit` 0 错误。
- 自动化测试：**18 个测试文件、313 个用例全部通过**（`vitest run --pool=threads`）。新增 `record-store.test.ts` 9 例、`record-storage-ledger.test.ts` 7 例，重写 `ledger-sync.test.ts` 6 例；其余更新路径与结果卡片断言，移除已被替代的旧 Markdown 追加/合并/插入测试。
- 真实 Obsidian 1.15.0 隔离自测（`.tmp/obsidian-smoke/vault` + 独立 `--user-data-dir` + CDP）：旧 `YYYY-MM.md` 迁移并归档成功；回顾读取压缩月片 2 条记录且无“打开记录笔记”按钮；短摘要卡片点击无动作、长摘要展开/收起且不切换活动文件；导出弹窗位于独立 about:blank 窗口，默认目录/范围正确，仓库内路径被拒绝，仓库外导出 `2026-12.md` 成功；迁移后归档路径 `resolvedLinks` 即时为空，重启后再次确认无出链。测试实例已关闭并清理 `.tmp/obsidian-smoke`。
- 构建：`dist/main.js` 使用同版本 esbuild CLI 生产构建并 normalize-eol；最终大小见文末发布状态。

### Known / Not Verified
- 真实双端 Obsidian Sync（`docs/PLAN.md` §8.6 SY-1–SY-11）尚未执行，D5 发布门槛未关闭，不得宣称已通过 Sync 验收。
- 真实第三方 AI、移动端（原生导出仅桌面端）、Obsidian 1.6.0 最低版本实机与视觉矩阵未验证。
- 旧冲突副本不自动清理；归档 `legacy/*.md.bak` 不随来源重命名更新；`.ncl.json.gz` 非加密文件。
- 本次实现未自动执行 git commit/push 或 GitHub Release（除非用户另行要求）；发布包为本地 `release/record-my-learning-2.0.0.zip`。

### 发布产物（本地，2026-12-30）
- `dist/main.js`：**351,750 字节**（banner `record-my-learning v2.0.0`，UTF-8 无 BOM + CRLF）。
- `release/record-my-learning-2.0.0.zip`：**12 个条目、367,234 字节**，SHA-256 `db9533eb071bfd7407b098f557303e4ad48a6f3461f207c4c691fb1cfed9f707`；`release/SHA256SUMS.txt` 四项重算匹配，zip 内 manifest version 2.0.0。
- 仅本地打包与校验，未 git commit/push 或创建 GitHub Release。

## [1.5.0] - 2026-12-30

v1.5.0 汇总 v1.4.0 之后的改动：新增**记录范围选择器**（拓展名胶囊与文件夹树）与**左侧 Ribbon 直接打开回顾视图**按钮；修复回顾视图悬浮提示重复/位置错位，以及 Obsidian 1.16.2 下记录范围选择器弹窗关闭按钮重复、底部操作栏被裁的问题。

### Added
- **回顾视图 Ribbon 入口**：左侧功能区保留历史图标（打开/聚焦记录面板），新增日历图标（`calendar-days`）按钮，提示「打开回顾」，点击直接在主工作区打开/聚焦只读回顾视图，与命令「打开回顾」同效；不新增命令，当前仍为 7 个命令。
- **记录范围设置分区**：在 Obsidian 原生设置 → 第三方插件 → Record My Learning 中新增「记录范围」分区，位于「记录位置与周期笔记」之后；包含「拓展名」「文件夹」两张摘要卡与「设置拓展名」「打开文件夹树」两个入口。旧版折叠的「高级：排除目录」文本框移除，已有 `excludedFolders` 自动迁移为已排除文件夹。
- **拓展名选择器**：从 Obsidian `Modal` 打开，自动读取当前仓库全部文件的拓展名；胶囊按内容自然换行（非等宽网格）；绿色=包含、红色=排除，单击切换；新出现且未配置的拓展名默认排除并显示「新」标记；文件删空后已保存的拓展名以 0 文件状态保留；支持搜索与空态。初始仅包含 `.md`，其余现有拓展名默认排除。
- **文件夹文件树**：选择器可切换「文件夹」页签；显示当前仓库文件夹/文件树、空文件夹与记录根目录自动排除徽标。单击文件夹行只展开/收起（支持键盘 Enter/Space 与全部展开/收起）；鼠标悬浮/键盘聚焦时行尾出现红色「排除」胶囊，点击切换「排除 / 已排除」。父文件夹排除后整行红色，其下所有子文件夹与文件变淡并继承排除，不为子级提供单独排除按钮；已保存但当前不存在的排除路径仍会保留。**文件夹只做排除，默认全部包含，不做子级反向包含**。
- **统一草稿提交**：选择器内点选只改草稿，底部「取消 / 保存」统一提交；关闭（含 Esc）或取消不写入；保存失败时保留弹窗并就地提示错误。
- **纯模块**：新增 `src/core/extensions.ts`（扩展名提取/归一化/清单计数）、`src/core/scope.ts`（快照、拓展名合并与保存选择、文件树构建、父级排除汇总、二进制扩展/内容猜测）、`src/scope-vault.ts`（从 Obsidian Vault 读取扁平快照）、`src/ui/scope-modal.ts`（选择器 Modal）。

### Changed
- **设置模型**：`LedgerSettings` 新增 `includedExtensions`（默认 `[".md"]`）与 `excludedExtensions`（默认 `[]`），当前共 **12 个字段**；`normalizeSettings` 归一化为小写单点扩展名、去重排序，包含优先于排除，旧 `data.json` / 旧数据自动得到 `.md` 包含默认值；外部设置键级三方合并同步支持两个新数组。
- **通用拓展名过滤**：`isExcludedBySettings` 现在同时检查自动排除目录（记录根目录、`.obsidian`、`.trash`）、`excludedFolders` 及其子目录与 `includedExtensions`；`paths.ts` 新增 `isAutoExcludedPath` / `isPathExcludedBySettings`，`displayNameFromPath` 支持任意扩展名显示名。`LedgerService` 不再硬编码只处理 `.md`，会追踪被包含的文本类文件（`.txt`/`.canvas`/`.excalidraw` 等）；重命名/删除/文件夹重命名沿用既有迁移语义。文件夹排除设置变更后，`reconcileScope()` 清理范围外的干净基线，但**不清空已捕获的待记录 diff**。
- **基线、事件与二进制保护**：`main.ts` 在布局就绪、保存记录范围与外部设置变更后为非 `.md` 的已包含文件建立文本基线；`file-open` / `create` / `modify` / `delete` / `rename` 事件按新范围工作；对当前活动文件的 `modify` 记为本地编辑。已知二进制扩展（图片、PDF、音频视频、压缩包、Office 等）和文本嗅探发现 NUL / 大量替换字符或控制字符的内容不会生成 diff；选择器与设置说明均标注按文本内容记录。`.md` 仍保持打开时建立基线的原有行为。
- **选择器弹窗样式**：新增 `.ncl-scope-modal` / `.ncl-scope-*` 样式（`src/ui/styles/modals.css` 追加）与设置页 `.ncl-settings-scope-*` 样式（`src/ui/styles/settings.css` 追加），并同步整合进根 `styles.css`；支持 Obsidian 主题变量、窄屏与减少动画。

### Fixed
- **回顾视图悬浮提示重复与位置错位（2026-12-30）**：Obsidian 会为所有带 `[aria-label]` 的元素显示圆角提示，原生 `title` 又会额外弹出浏览器方框提示，而卡片/月份区块等容器上的 `aria-label` 会把提示定位到容器底部。现统一只保留 Obsidian 圆角提示：移除天格、月份标题、顶部翻页/今天、来源笔记筛选、记录时间/来源笔记、统计药丸、筛选芯片关闭与搜索清除等元素上重复的 `title`；把用户确认保留的月份条数、图例色块、底部统计口径、来源路径、回退/合并徽标、比例条提示统一改为 `aria-label`（圆角样式）；移除活跃记录卡片、月份区块、周/月/年网格、图例容器、时间线日期分组、记录卡片、筛选摘要、侧栏/结果区等容器空白处会导致错位或大范围弹出的 `aria-label`（记录卡片改用 `aria-describedby` + 隐藏说明保留读屏语义）；去掉顶部范围标签与文字重复的 `title`。保留月份标题、顶部视图切换与导航、月份条数与图例色块、底部统计口径、记录详情与统计等提示。
- **Obsidian 1.16.2 弹窗出现两个关闭按钮**：真实 Obsidian 1.16.2 的内置关闭按钮类名由旧版 `.modal-close-button` 改为 `.modal-header-button`（外层新增 `.modal-header`），旧隐藏规则未覆盖。现同时隐藏 `.modal-header`、`.modal-title`、`.modal-header-button`、`.modal-close-button`，只保留选择器自己的关闭按钮（`src/ui/styles/modals.css` 与根 `styles.css` 同步）。
- **文件夹页签排除文件夹后底部「取消 / 保存」消失**：Obsidian 默认 `.modal` 最大高度为 `85vh`，用户 900×699 窗口中约 594px；文件夹页签设计的 708px 内容超出后被裁切，底部操作栏落在可视区外。现由选择器自行控制视口内高度（覆盖原生 modal 的 `max-height`），`.modal-content` 改为可收缩的纵向 flex，桌面端文件夹树改为 `flex: 1 1 auto` 在面板内伸缩滚动，底部操作栏保持固定可见；窄屏布局不变。

### Tests / Verification（2026-12-28 实际执行）
- 类型检查：`tsc --noEmit` 0 错误。
- 自动化测试：**16 个测试文件、340 个用例全部通过**（`vitest run --pool=threads`）。新增 `tests/extensions.test.ts`（5）、`tests/scope.test.ts`（14）；`tests/ledger.test.ts` 增至 60；`tests/settings-model.test.ts` 16、`tests/settings-merge.test.ts` 10、`tests/paths.test.ts` 10、`tests/render.test.ts` 19，其余文件数不变。
- 临时 Chromium 夹具（实际 `src/ui/scope-modal.ts` + 生产 `styles.css` + mock Obsidian `Modal`/`setIcon`/DOM helper）：20 项检查通过（拓展名切换、保存返回完整互斥数组、文件夹展开/继承/悬浮胶囊/排除保存）；**模拟环境，不等同真实 Obsidian 实机**。交付的高保真预览原型另有 94 项交互检查（非插件源码）。
- 构建（当时未发布阶段）：`dist/main.js` 已按当前源码重建，**317,866 字节**（banner 仍 `record-my-learning v1.4.0`，UTF-8 无 BOM + CRLF）。`release/` 当时未重建；最终 v1.5.0 产物见下方 2026-12-30 最终构建/打包记录。

### Tests / Verification（2026-12-30 实际执行）
- 类型检查：`tsc --noEmit` 0 错误。
- 自动化测试：**16 个测试文件、340 个用例全部通过**（`vitest run --pool=threads`）。
- 构建（悬浮提示修正阶段）：本沙箱 `node esbuild.config.mjs production` 仍因 esbuild JS API `spawn EPERM` 受限，改用同版本 `node_modules/@esbuild/win32-x64/esbuild.exe` CLI 按 `esbuild.config.mjs` 同一生产配置构建；`dist/main.js` 当时重建为 **316,338 字节**（banner `record-my-learning v1.4.0`，UTF-8 无 BOM + CRLF）；最终 v1.5.0 产物见下。
- 真实 Obsidian 实机自测（**Agent 自建隔离测试仓库 + 独立 `--user-data-dir` + 真实 Obsidian 1.15.0 + CDP 真实鼠标事件**，1024×800）：在 `.tmp` 测试仓库准备示例笔记与 `变更记录/2026-11.md`、`2026-12.md`（3 条记录）并用当前 `dist/main.js` 加载插件；先点击信任并启用插件，打开回顾视图，逐项验证 **34/34 通过**：年/月/周视图天格悬浮只有 1 个 Obsidian 圆角 `.tooltip` 且文本匹配 `aria-label`（无原生 `title` 属性）；「活跃记录」标题、范围标签、月份空白区与图例标签无提示；月份标题、月份条数、图例色块、底部统计口径、上一年/下一年/今天、模式切换、记录时间/路径/统计药丸提示均保留；记录卡片使用 `aria-describedby` 且说明文本存在；截图确认年视图单提示。测试后已关闭隔离实例并清理 `.tmp` 临时目录；用户原 Obsidian 进程未受影响。**结论：不再把基础实机验证交给用户；自测流程已写入 AGENTS.md『真实 Obsidian 自测规则』与 memory/obsidian-smoke-testing.md。**

### Tests / Verification（2026-12-30 v1.5.0 最终执行）
- 类型检查：`tsc --noEmit` 0 错误。
- 自动化测试：**16 个测试文件、340 个用例全部通过**（`vitest run --pool=threads`）。
- 构建：banner 更新为 `record-my-learning v1.5.0`，用同版本 esbuild CLI 生产构建并 normalize-eol；`dist/main.js` **316,591 字节**（UTF-8 无 BOM + CRLF）。
- 打包：`scripts/package.mjs` 生成 `release/record-my-learning-1.5.0.zip`（**12 个条目、450,505 字节**，SHA-256 `6870ce7e8f763ca0f8e860d69910089aca65b2f73c5a727918bae92dd756a912`）与 `release/SHA256SUMS.txt`；`release/record-my-learning/` 与 zip 条目一致（main.js 316,591 字节、manifest.json version 1.5.0、styles.css、README、LICENSE、3 张旧 png 与 4 份 docs），SHA256SUMS 四项重算匹配。
- 真实 Obsidian 实机自测：回顾视图悬浮提示修正已在自建隔离测试仓库 + 真实 Obsidian 1.15.0 中通过 **34/34**（CDP 真实鼠标事件 + DOM 属性/提示数量文本位置核对 + 截图）。**新增的回顾 Ribbon 按钮按用户 2026-12-30 指示「不用测试了，提交新版本」未再执行真实 Obsidian 点击测试**；其回调直接复用已验证的 `openReviewView()` 命令逻辑与 `addRibbonIcon` API，仅做类型检查与构建验证。

### 已知未验收 / 说明
- 真实 Obsidian 1.16.2 实机由用户截图确认并暴露了两处弹窗问题（双关闭按钮、文件夹页签底部操作栏被裁），已按真实 1.16.2 的 Modal DOM/CSS 修复并在临时 Chromium 夹具复测（见 `docs/guide.md` 验证记录）；仍需用户在真实 Obsidian 中刷新插件后复核外观与交互。完整实机复验（设置页「记录范围」、真实 `Modal` 焦点/键盘、Canvas/Excalidraw 等非 Markdown 文件实际追踪、Obsidian Sync 对外部设置与新增范围的实机行为、新增 Ribbon 入口点击）尚未执行。
- 选中扩展名只对文本类文件生成字符级 diff；二进制文件即使被包含也不会产生记录。非 Markdown 文件首次纳入范围时由主进程建立文本基线，并在文件打开/创建时继续维护；处于非活动状态的外部写入仍按既有外部变化策略处理（不记录为本地编辑）。
- 本次发布将版本号升至 **v1.5.0**，重建 `dist/main.js` 与 `release/record-my-learning-1.5.0.zip`；`docs/images/` 仍为 v1.2 旧图，未重拍。

### 发布状态
- v1.5.0 由 root 提交到 `main`、打 annotated tag `v1.5.0`、推送 `main` 与 tag，并在 GitHub Release 上传 `release/record-my-learning-1.5.0.zip`（450,505 字节，SHA-256 `6870ce7e8f763ca0f8e860d69910089aca65b2f73c5a727918bae92dd756a912`）；`dist/` 与 `release/` 不入 git，由 GitHub Release 分发。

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
