# 设计说明：压缩 JSON 记录同步、回顾与导出（v2.0.0）

> 返回：[文档索引](index.md) · [使用手册](guide.md) · [项目入口](../README.md) · 作者：Meng Yi

本文件说明 v2.0.0 的存储模型、写入/冲突协议、旧数据迁移、导出与回顾卡片行为。只有实际执行过的检查才写成已验证，未验证项列在末尾。

## 1. 为什么从 Markdown 月记切换为压缩 JSON

旧版每条记录是 `- HH:mm [[来源|别名]] … %% ncl:id:index %%`，每月一个 `YYYY-MM.md`。每条记录的来源都是 Obsidian 内部链接，导致月记产生大量出链、给来源笔记增加反向链接，并进入关系图/元数据解析，带来明显负担。Obsidian 的链接自动重命名机制也依赖这些内部链接。

v2.0.0 将记录改为 `<记录根目录>/YYYY-MM.ncl.json.gz`：

- 结构化 JSON 保存在 gzip 文件中，来源路径只是字符串字段，Obsidian 不解析其中任何 `[[…]]`，因此不产生出链/反向链接/图谱边。
- 回顾视图直接读取结构化字段；原生 Markdown 仅作为显式导出的快照，通过 Vault API 写入仓库内固定文件夹 `Record My Learning Export`，导出内容转义方括号，因此不产生 Obsidian 链接。
- 重命名跟随由插件自己维护（更新月片 `sourcePath`/`sourceName`，失败队列重试），不再依赖 Obsidian 内部链接。

## 2. 压缩月片格式

由纯模块 `src/core/record-store.ts` 实现（不运行时 import `obsidian`，使用已打包的 `fflate`）。

- 文件名：`YYYY-MM.ncl.json.gz`，记录根目录直属；冲突副本：`YYYY-MM.冲突副本-YYYYMMDD-HHmmss.ncl.json.gz`（同名递增 `-2`…）。
- 顶层：`format="record-my-learning-store"`、`schemaVersion=1`、`kind="month-records"`、`month`、`updatedAt`、`records[]`。
- `StoredRecord` 字段：`id`、`markerId`、`markerIndex`、`createdAt`、`dayKey`、`sourcePath`、`sourceName`、`timeStart`、`timeEnd`、`merged`、`deleted`、`sealedMode`、`stats?`、`style{showWordCount,showRatioBar}`、`summary?{source,text,label?}`。
- 编码：固定字段顺序的紧凑 JSON、UTF-8、`gzipSync(..., { mtime: 0, level: 6 })`；同一文档重复编码字节一致。
- 解码：校验 gzip 完整性、JSON、格式标识、`schemaVersion`、月份、每条记录结构、统计自洽、`id` 唯一；支持 `expectedMonth` 与文件名月份比对。压缩文件上限 32 MB，解压 JSON 上限 64 MB；未知版本、损坏数据抛出 `RecordStoreError`，写入路径绝不覆盖损坏文件。
- 并集合并 `mergeRecordStores`：同 id 同内容去重；同 id 不同内容保留双方，后出现者以内容哈希生成确定性后缀 id；结果按 `dayKey/timeStart/createdAt/markerId/markerIndex/id` 排序。
- 来源重命名 `renameSourceReferences`：文件重命名匹配旧路径（兼容旧记录无 `.md` 的目标形式）；文件夹重命名按前缀替换；更新 `sourceName` 为路径 basename，保留统计/摘要/时间/标记。

## 3. 写入、幂等与冲突协议

`LedgerService`（`src/core/ledger.ts`）使用 `VaultIO` 的二进制接口：`readBytes/createBytes/modifyBytes`，以及 `rename/list/read` 供迁移使用。`src/obsidian-io.ts` 用 `vault.adapter.readBinary`、`vault.createBinary`、`vault.modifyBinary`、`vault.rename` 实现。

提交流程：

1. 建立/更新捕获计划，AI 摘要缓存逻辑不变；
2. `buildStoredRecords` 把每个变更块转为 `StoredRecord`（时间取提交时刻 `plan.createdAt`，日期取提交本地日期 `dayKey`，样式快照来自当时设置，AI/本地摘要转为结构字段）；
3. 读月片（若存在）并解压校验；先检查幂等：月片中已包含本次 `markerId` 的全部 `markerIndex` 则直接成功；
4. 规范化校验：`targets[targetPath].lastHash` 是上月片字节哈希；若月片缺失且此前有哈希 → `target-missing`；当前字节哈希不等于 `lastHash` → `target-drift`；
5. 稳定性窗口后重新读取并比较字节哈希；变化则再次检查幂等或返回 `target-unstable`；
6. `appendRecordsToStore` 在当前文档基础上并集追加（正常/合并）或只写入本次记录（副本）；`encodeRecordStore` 编码；
7. `createBytes` 或 `modifyBytes` 整片写入；首次创建前再次检查目标是否被并发创建（含本提交则成功，否则 `target-unstable`）；
8. 回读解压校验本次全部记录标记；通过则更新 `targets` 哈希并清理 pending，否则 `verify-failed`/`write-failed` 保留 pending 与旧 targets。

冲突解决：

- `resolveConflict("merge")`：重新读取最新月片，按记录 id 并集合并；保留双方，不丢记录；
- `resolveConflict("copy")`：写入新的冲突副本月片，不修改主月片；
- 冲突副本只读保留、不自动清理、回顾忽略。

## 4. 旧 Markdown 迁移

模块 `src/core/record-migrate.ts` 与 `LedgerService.migrateLegacyRecords()`：

1. `layoutReady` 后进入服务互斥锁；列出记录根目录直属 `YYYY-MM.md`（跳过冲突副本/归档）；
2. 用现有 `parseHistoryFile`/`parseRecordLine` 解析合法日期标题下的插件记录；手写内容/无法识别行不转换；
3. 转换为 `StoredRecord`：来源路径/别名、时间起止、已删除/快照（旧合并行区分 all/some）、摘要标签、字数/比例条样式（按原行推断）、本地 `createdAt`；同 marker 冲突 id 生成哈希后缀；
4. 若已有压缩月片则按 id 并集合并；写入后回读确认迁移记录的 `markerId+markerIndex` 存在；更新 targets；
5. 成功后把原文件重命名为 `legacy/YYYY-MM.md.bak`（重名递增 `-2` 等），内容字节不变；
6. 主进程 `handleLayoutReady` 对每个归档路径调用 `metadataCache.deletePath` 最佳努力清理缓存，避免旧索引残留；
7. 任何读取/解码/写入/校验失败都保留原 `.md` 不覆盖并提示错误；迁移幂等，重复执行不会重复追加。回顾视图在对应压缩月片存在时忽略旧 `.md`，否则只读回退解析旧月记。

## 5. 来源重命名跟随

- `main.ts` 监听 `vault.on("rename")`；先忽略记录根目录内部（含迁移归档/月片）的改名，避免产生无意义补丁。
- `LedgerService.noteRenamed` / `folderRenamed` 在迁移 pending/baseline/targets 后调用 `enqueueRenamePatch`，写入 `local/rename-patches.json`，并立即尝试扫描根目录月片；
- `renameSourceReferences` 只改受影响的月片；写回后回读验证不再残留旧来源路径，并更新 target 哈希；
- 失败保留补丁；后续 `migrateLegacyRecords`、`commitAll`、重启迁移路径会再次调用 `applyRenamePatchesLocked` 重放。

## 6. 导出 Markdown

模块 `src/core/record-export.ts`：`renderStoredMonthMarkdown(month, records)` 按 `dayKey` 升序分组，输出：

```md
## YYYY-MM-DD

- HH:mm [[来源|别名]] · 改 N 字（+a / -r / ~m） · 🟨… 🟩… 🟥… <span class="ncl-ratio-bar">…</span> · 摘要 %% ncl:id:index %%
```

- 单条记录渲染复用 `src/core/render.ts#renderStoredRecordLine`：AI 摘要无前缀、本地摘要保留标签、旧合并行支持时间范围/混合快照标记；
- `buildExportMarkdownFiles` 输出每月 `YYYY-MM.md`，内容经 `escapeMarkdownLinksForVault` 把所有 `[` / `]` 转义为 `\[` / `\]`，导出的来源引用、摘要方括号都只能是字面文本，Obsidian 无法将其解析为内部链接；
- `main.ts#exportRecords` 全程使用 Obsidian Vault API（`adapter.list/readBinary` 读取月片，`vault.createFolder`、`vault.create`、`vault.process` 写入导出文件），不使用 Node.js `fs/path/os` 或 `window.require`，桌面端与移动端共用同一实现（`isDesktopOnly: false`）；
- 导出位置固定为仓库内 `EXPORT_DIR = "Record My Learning Export"`，每月一个 `YYYY-MM.md`；覆盖需显式勾选；未勾选且目标已存在时在任何写入前报错；`EXPORT_DIR` 在 `paths.ts#isAutoExcludedPath` 中自动排除，且 `validateDestinationRoot` 禁止把它作为记录根目录，避免导出触发待记录或污染回顾；
- 导出使用 UTF-8 与 CRLF；导出只包含插件记录，不包含归档中的手写正文。

## 7. 回顾视图与卡片

- `review-view.ts` 通过 `vault.getFiles()` 列出记录根目录直属 `YYYY-MM.ncl.json.gz`（以及压缩月片缺失时的旧 `YYYY-MM.md` 回退；同月有月片时忽略旧 md）；读取二进制、`decodeRecordStore` 校验、`parseHistoryStore` 转为既有 `ParsedHistoryFile` 模型。
- 缓存键 `path|mtime|size`；失败计入读失败提示并从 UI 排除该月片，不展示半截数据。
- `parseHistoryStore` 由 `StoredRecord` 生成 `ParsedRecordLine`（`dayKey` 直接取字段，摘要 kind/label 按来源映射，sealed 取 `sealedMode !== "none"`），复用既有时间线、活跃计数、统计、筛选与排序。
- 卡片：移除 `tabIndex`、Enter/Space 打开记录与时间按钮点击；`article` 点击空白处在摘要被截断或已展开时切换展开/收起（`toggleSummaryCard`），否则无动作；`syncSummaryClamps` 维护 `.ncl-record-card--expandable` 与按钮可见性，仅可展开卡片显示可点击态；`展开/收起` 按钮仍键盘可达。来源打开按钮保留。
- **记录删除**：`parseHistoryStore` 把 `StoredRecord.id` 带入 `ParsedRecordLine.storedId` → `RecordTimelineItem.storedRecordId`；卡片 `contextmenu` 用 Obsidian `Menu` 显示「删除记录」（旧 Markdown 回退无 `storedRecordId` 时禁用并标明只读）。`ReviewViewHost.deleteRecord` 只传 `{ targetPath, recordId, sourceDisplayName, timeLabel, dayKey }`；`main.ts#requestDeleteRecord` 用 `ConfirmModal` 二次确认并调用 `LedgerService.deleteRecord(targetPath, recordId)`。
- `LedgerService.deleteRecord` 在互斥锁内校验路径位于配置的记录根目录直属、文件名是合法非副本 `YYYY-MM.ncl.json.gz`，读取最新月片并仅过滤指定 `record.id`；稳定性等待期间若月片被外部改写则重新读取最新内容合并（保留外部新增记录），编码后 `modifyBytes` 并回读解压校验目标已消失、其余记录数量与 id 完整；成功后更新 `targets[path].lastHash` 并保存，清除同目标冲突态，通知变更。删除最后一条记录时保留合法的空月片文件，避免下次提交触发 `target-missing`。不触碰来源笔记、pending、其它记录或冲突副本。失败返回 `invalid-path | not-found | unreadable | write-failed | verify-failed` 且不静默丢数据。
- 回顾头部/空状态“打开今日记录”改为“导出记录”；分组头“打开记录笔记”移除；`ReviewViewHost` 不再暴露打开记录月片，改为 `openExport(scope)`。
- **AI 回顾寄语**：`RecordTimelineModel` 增加未受筛选影响的 `scopeItems` / `scopeStats`，`src/core/review-motto.ts#buildReviewMottoContext` 据此构造事实摘要（记录数、活跃日、笔记数、净变化、增/删/改、最多 4 篇主要笔记及最多 4 条已有摘要片段，不携带笔记正文）。`ReviewMottoService` 按范围键（`week:周一日期` / `month:YYYY-MM` / `year:YYYY` / `all`）与本机自然周键（`getReviewMottoWeekKey`，本地周一 00:00 起）缓存：自动请求同周同范围复用，跨周或 AI 配置指纹变化时重生；手动「换一句」绕过当周缓存并递增 `revision`；并发自动请求按范围键合并。缓存写 `local/review-motto-cache.json`（`format="record-my-learning-review-motto-cache"`、`schemaVersion=1`、最多 48 条），读写失败仅警告、不阻塞视图。`OpenAiCompatibleSummarizer.generateReviewMotto` 复用统一 OpenAI 兼容通道（temperature 0.8、max_tokens 120），提示词要求一句不超过 26 个汉字、不写具体数字、不编造、不使用标题/列表/引号/emoji；`sanitizeReviewMotto` 去除前缀/引号/emoji/Markdown 并截断至最多 36 字。AI 关闭 / 未配置 / 失败 / 空范围均使用 `localReviewMotto` 的确定性轮换文案，卡片明确显示「本地生成」。`ReviewView` 在活跃记录卡片脚注后渲染寄语卡片（周 / 月 / 年 / 全部），提供实时证据行、「换一句」按钮与跨周定时重验；`main.ts` 在 AI 开关 / Base URL / 模型变化、外部设置重载与 API Key 保存时刷新或失效缓存。`review.css` 与根 `styles.css` 同步新增 `.ncl-motto-*` 样式，支持浅 / 深色主题与窄屏。

## 8. 界面、命令与设置调整

- 新增 `src/ui/export-modal.ts#ExportRecordsModal`：范围单选（仅本月/全部）、只读导出位置说明（`Record My Learning Export`）、覆盖复选框、错误就地提示；桌面端与移动端可用；在 Obsidian 1.15 中弹窗位于独立 about:blank 窗口（真实自测时已验证）。
- `RecordPanelHost.openExportRecords` 打开当前月导出；结果卡片不再有“打开记录/副本笔记”链接，仅显示路径与状态；面板提示更新为压缩同步月片。
- `settings-tab.ts`：分区标题改为「记录位置与同步存储」，只读预览显示本月/下月 `.ncl.json.gz` 路径与导出格式示例，规则说明更新为压缩 JSON/导出/迁移；同步边界与单文件限制文本更新；设置字段仍 12 个。
- **复合拓展名范围模型**：`extensions.ts` 新增 `COMPOUND_EXTENSIONS`（`.mtn.md`、`.excalidraw.md` 及常见 `.tar.*`）并允许通过设置中的已知复合 token 扩展；`extensionFromPath` 先匹配最长已知复合后缀，否则回退最后一段（`2026.01.01.md` 仍为 `.md`）。`normalizeExtension` 保留多段 token；`isExtensionIncluded(path, included, excluded)` 按最长后缀匹配，显式排除 `.mtn.md` 优先于包含 `.md`，同一 token 包含优先；`buildExtensionScopeEntries` 对未显式配置的复合拓展名继承父级后缀（`.md`）的包含状态且不标「新」；`isLikelyBinaryExtension` 逐级回退检查复合后缀（`.tar.gz` → `.gz`）。`collectScopeVaultSnapshot(app, knownExtensions)` 接收已保存的复合 token。
- 命令替换：`open-current-period-note` → `export-records-markdown`（导出记录为 Markdown），命令总数仍 7。
- 冲突弹窗移除“打开目标笔记”，文案改为记录月片/合并到最新记录；`ConflictModalHost` 移除 `openPath`。
- 样式：`src/ui/styles/review.css` 与根 `styles.css` 同步移除卡片默认可点击态，新增 `.ncl-record-card--expandable`；`modals.css` 与根 `styles.css` 同步新增 `.ncl-export-*` 样式。
- 阅读视图增强代码保留，仅对导出的 Markdown 或旧存档手动打开时生效；新流程不再生成 Markdown 记录月记。

## 9. 测试策略与已知边界

已执行（2026-12-30）：

- `tsc --noEmit` 0 错误；
- **20 个测试文件、349 个用例全部通过**（`vitest run --pool=threads`）：
  - `tests/extensions.test.ts`（7）、`tests/scope.test.ts`（16）、`tests/paths.test.ts`（11）：复合拓展名提取/归一化/计数、继承与显式排除、范围快照区分 `.mtn.md` / `.excalidraw.md`、二进制复合后缀、路径包含/排除；
  - `tests/record-store.test.ts`（9）：编解码确定性、错误版本/损坏/重复 id、并集、重命名、迁移、导出、历史模型（含 `storedId` / `storedRecordId`）；
  - `tests/record-export.test.ts`（4）：旧格式导出、方括号转义防止链接、导出文件夹自动排除且禁止作为记录根目录、自定义配置目录；
  - `tests/record-storage-ledger.test.ts`（11）：月片创建/追加/跨月、drift+merge、copy、损坏拒绝、重命名跟随、旧月记迁移归档幂等，以及单条记录删除（保留他条、空月片保持合法、保留外部新增、更新目标哈希使后续提交成功、非法路径/缺失/损坏/写入失败拒绝且字节不变）；
  - 重写 `tests/ledger-sync.test.ts`（6）：月片同步安全（外部记录保留、并发创建、写失败重试、回读覆盖、drift 合并、冲突副本命名与只读）；
  - `tests/review-motto.test.ts`（20）：范围键与周一跨周、未过滤事实摘要、提示词 / 清洗 / 本地回退轮换、配置指纹、周缓存复用与过期重生、手动「换一句」、并发去重、分范围缓存、写入失败容忍、本机缓存持久化与重载、48 条上限、缓存序列化校验；`tests/ai.test.ts` 增至 19 例覆盖寄语请求禁用 / 未配置 / 回环无 Key / 成功清洗 / 失败回退与请求参数；
  - 其余测试更新路径期望与面板 result 字段（不再有打开记录链接），删除已被替代的旧 Markdown 追加/合并/旧版插入测试。
- 真实 Obsidian 1.15.0 隔离自测（`.tmp/ncl-compliance-smoke` + 独立 `--user-data-dir` + CDP，**14/14 通过**，已清理）：`minAppVersion: 1.11.5` / `isDesktopOnly: false` 插件在 1.15.0 加载成功；7 个命令注册；旧 `YYYY-MM.md` 自动迁移为 `.ncl.json.gz` 并归档 `legacy/2026-12.md.bak`；API Key 仅存 `app.secretStorage`（`local/secrets.json` 不存在、`data.json` 不含 Key）；导出弹窗（独立 about:blank 窗口）显示仓库内固定位置 `Record My Learning Export`、无目录文本输入；点击导出生成 `Record My Learning Export/2026-12.md`（`## 2026-12-25` + `\[\[项目/计划|计划\]\]` 转义引用 + 原标记）；索引完成后 `links=0`、`embeds=0`、`resolvedLinks[导出路径]={}`；修改导出文件后待记录数量不变且 `isTrackableVaultFile=false`；回顾视图渲染迁移后的 1 条记录；主页面无运行期异常。更早的迁移、卡片点击、悬浮提示、范围选择器、右键删除与回顾寄语实测仍保留记录。
- 2026-12-30 增量真实 Obsidian 1.15.0 自测（`.tmp/ncl-selftest` + 独立 user-data-dir + CDP 真实鼠标事件，已清理）：
  - 范围选择器在「设置」弹窗中显示 `.mtn.md` / `.excalidraw.md` / `.md` 独立胶囊且继承为包含；点击 `.mtn.md` 切换为排除并「保存」后 `data.json` 为 `includedExtensions: [".excalidraw.md", ".md"]`、`excludedExtensions: [".gz", ".mtn.md"]`；运行期修改 `.excalidraw.md` 生成 pending，而被排除的 `.mtn.md` 修改不生成 pending；
  - 回顾时间线卡片真实右键弹出 `.menu` 菜单项「删除记录」（`.is-warning`）；点击弹出确认弹窗；确认后页面提示「已删除记录。」、卡片由 2 条刷新为 1 条，解码月片只剩另一条 id，来源笔记字节未变；
  - `Modal`（确认框、范围选择器）渲染在主窗口，设置页在独立 about:blank 页面；测试实例关闭并清理 `.tmp/ncl-selftest`。
- 2026-12-30 回顾寄语增量真实 Obsidian 1.15.0 自测（`.tmp/ncl-motto-selftest` + 独立 user-data-dir + 本地 mock OpenAI 服务，浅色 moonstone 与深色主题各完整通过一次，60 项断言，已清理）：AI 关闭时本地回退且无 HTTP 请求；外部设置重载启用 AI 后生成并清洗单条范围寄语；周 / 月 / 年 / 全部各自生成一次并在同周复用，切换返回不增请求；「换一句」立即刷新并带改写提示；重启后周缓存复用，手动过期月缓存后仅该范围重生一次；缓存仅落 `local/review-motto-cache.json`、未进入 `data.json`；运行期无异常；浅 / 深色截图确认布局与对比度。
- 构建与打包产物见 CHANGELOG / README / memory；当前版本 2.0.0（未升版本）。
- `npm run lint`（官方 `eslint-plugin-obsidianmd` 推荐配置）：0 error、1 条 advisory warning（1.13+ 声明式设置搜索）；构建输出根目录 `main.js`（含第三方许可证 banner），`main.js` 不提交，由发布工作流上传到 GitHub Release。

未验证/边界：

- 真实双端 Obsidian Sync（`docs/PLAN.md` §8.6 SY-1–SY-11）未执行，D5 门槛未关闭，不得宣称已通过 Sync 验收；仅做了本地冲突夹具与真实单机 Obsidian 测试。
- 真实第三方 AI、移动端实机与最低版本 1.11.5 实机、浅/深色/高对比/窄屏/200% 缩放视觉矩阵未验证。
- 旧冲突副本未自动清理；归档 `legacy/*.md.bak` 不参与后续重命名跟随。
- `.ncl.json.gz` 不加密；导出固定到仓库内 `Record My Learning Export` 并转义方括号；API Key 仅存 Obsidian SecretStorage（1.11.5+）。
