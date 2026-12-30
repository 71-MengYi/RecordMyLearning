# 设计说明：压缩 JSON 记录同步、回顾与导出（v2.0.0）

> 返回：[文档索引](index.md) · [使用手册](guide.md) · [项目入口](../README.md) · 作者：Meng Yi

本文件说明 v2.0.0 的存储模型、写入/冲突协议、旧数据迁移、导出与回顾卡片行为。只有实际执行过的检查才写成已验证，未验证项列在末尾。

## 1. 为什么从 Markdown 月记切换为压缩 JSON

旧版每条记录是 `- HH:mm [[来源|别名]] … %% ncl:id:index %%`，每月一个 `YYYY-MM.md`。每条记录的来源都是 Obsidian 内部链接，导致月记产生大量出链、给来源笔记增加反向链接，并进入关系图/元数据解析，带来明显负担。Obsidian 的链接自动重命名机制也依赖这些内部链接。

v2.0.0 将记录改为 `<记录根目录>/YYYY-MM.ncl.json.gz`：

- 结构化 JSON 保存在 gzip 文件中，来源路径只是字符串字段，Obsidian 不解析其中任何 `[[…]]`，因此不产生出链/反向链接/图谱边。
- 回顾视图直接读取结构化字段；原生 Markdown 仅作为显式导出的快照，默认放到仓库外。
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
- `buildExportMarkdownFiles` 输出每月 `YYYY-MM.md`；桌面端导出由 `main.ts#exportRecords` 执行：`node:path/fs/promises/os` 通过 `window.require` 获取（不用动态 import，避免 Obsidian 渲染进程无法解析）；
- 路径校验：解析后目标目录不得等于或位于当前 vault 内；默认 `<vault 父目录>/Record My Learning Export`；覆盖需显式勾选；先写临时文件再重命名；
- 移动端无 Node 文件系统路径时提示仅桌面端导出；同步存储与回顾不受影响。

## 7. 回顾视图与卡片

- `review-view.ts` 通过 `vault.getFiles()` 列出记录根目录直属 `YYYY-MM.ncl.json.gz`（以及压缩月片缺失时的旧 `YYYY-MM.md` 回退；同月有月片时忽略旧 md）；读取二进制、`decodeRecordStore` 校验、`parseHistoryStore` 转为既有 `ParsedHistoryFile` 模型。
- 缓存键 `path|mtime|size`；失败计入读失败提示并从 UI 排除该月片，不展示半截数据。
- `parseHistoryStore` 由 `StoredRecord` 生成 `ParsedRecordLine`（`dayKey` 直接取字段，摘要 kind/label 按来源映射，sealed 取 `sealedMode !== "none"`），复用既有时间线、活跃计数、统计、筛选与排序。
- 卡片：移除 `tabIndex`、Enter/Space 打开记录与时间按钮点击；`article` 点击空白处在摘要被截断或已展开时切换展开/收起（`toggleSummaryCard`），否则无动作；`syncSummaryClamps` 维护 `.ncl-record-card--expandable` 与按钮可见性，仅可展开卡片显示可点击态；`展开/收起` 按钮仍键盘可达。来源打开按钮保留。
- 回顾头部/空状态“打开今日记录”改为“导出记录”；分组头“打开记录笔记”移除；`ReviewViewHost` 不再暴露打开记录月片，改为 `openExport(scope)`。

## 8. 界面、命令与设置调整

- 新增 `src/ui/export-modal.ts#ExportRecordsModal`：范围单选（仅本月/全部）、仓库外目录输入、覆盖复选框、错误就地提示、默认路径；在 Obsidian 1.15 中弹窗位于独立 about:blank 窗口（真实自测时已验证）。
- `RecordPanelHost.openExportRecords` 打开当前月导出；结果卡片不再有“打开记录/副本笔记”链接，仅显示路径与状态；面板提示更新为压缩同步月片。
- `settings-tab.ts`：分区标题改为「记录位置与同步存储」，只读预览显示本月/下月 `.ncl.json.gz` 路径与导出格式示例，规则说明更新为压缩 JSON/导出/迁移；同步边界与单文件限制文本更新；设置字段仍 12 个。
- 命令替换：`open-current-period-note` → `export-records-markdown`（导出记录为 Markdown），命令总数仍 7。
- 冲突弹窗移除“打开目标笔记”，文案改为记录月片/合并到最新记录；`ConflictModalHost` 移除 `openPath`。
- 样式：`src/ui/styles/review.css` 与根 `styles.css` 同步移除卡片默认可点击态，新增 `.ncl-record-card--expandable`；`modals.css` 与根 `styles.css` 同步新增 `.ncl-export-*` 样式。
- 阅读视图增强代码保留，仅对导出的 Markdown 或旧存档手动打开时生效；新流程不再生成 Markdown 记录月记。

## 9. 测试策略与已知边界

已执行（2026-12-30）：

- `tsc --noEmit` 0 错误；
- **18 个测试文件、313 个用例全部通过**（`vitest run --pool=threads`）：
  - 新增 `tests/record-store.test.ts`（9）：编解码确定性、错误版本/损坏/重复 id、并集、重命名、迁移、导出、历史模型；
  - 新增 `tests/record-storage-ledger.test.ts`（7）：月片创建/追加/跨月、drift+merge、copy、损坏拒绝、重命名跟随、旧月记迁移归档幂等；
  - 重写 `tests/ledger-sync.test.ts`（6）：月片同步安全（外部记录保留、并发创建、写失败重试、回读覆盖、drift 合并、冲突副本命名与只读）；
  - 其余测试更新路径期望与面板 result 字段（不再有打开记录链接），删除已被替代的旧 Markdown 追加/合并/旧版插入测试。
- 真实 Obsidian 1.15.0 隔离自测（`.tmp/obsidian-smoke/vault` + 独立 user-data-dir + CDP）：
  - 旧 `YYYY-MM.md` 自动迁移为 `.ncl.json.gz`，原文件归档 `legacy/2026-12.md.bak`；
  - 回顾从压缩月片呈现 2 条记录；无“打开记录笔记”按钮；短摘要卡片点击无动作、长摘要卡片点击展开/再次点击收起、不切换活动文件；
  - 导出命令打开弹窗（独立 about:blank 窗口），默认目录与范围正确；仓库内目录被拒绝并保留弹窗；仓库外导出 `2026-12.md` 成功且内容为现行格式；
  - 重启后 `metadataCache.resolvedLinks` 中归档路径没有任何出链目标；
  - 测试实例关闭后清理 `.tmp/obsidian-smoke`。
- 构建与打包产物见 CHANGELOG / README / memory；最终版本 2.0.0。

未验证/边界：

- 真实双端 Obsidian Sync（`docs/PLAN.md` §8.6 SY-1–SY-11）未执行，D5 门槛未关闭，不得宣称已通过 Sync 验收；仅做了本地冲突夹具与真实单机 Obsidian 测试。
- 真实第三方 AI、移动端导出与最低版本 1.6.0 实机、浅/深色/高对比/窄屏/200% 缩放视觉矩阵未验证。
- 旧冲突副本未自动清理；归档 `legacy/*.md.bak` 不参与后续重命名跟随。
- 导出仅桌面端；`.ncl.json.gz` 不加密；默认导出到仓库外，若用户手动把导出文件拷回仓库，Obsidian 会重新索引其中链接。
