---
title: 发布与文档维护清单
when: 当修改源码/文档/版本号、准备打包发布或交接时
tags: [发布, 文档, 检查清单]
updated: 2026-12-30
source: 2026-12-25 v1.4.0 发布流程（manifest.json、scripts/package.mjs、scripts/normalize-eol.mjs、CHANGELOG.md）+ 2026-12-28 记录范围选择器 + 2026-12-30 v1.5.0 发布（悬浮提示修正 + 回顾 Ribbon 入口）+ 2026-12-30 v2.0.0 复合拓展名与时间线右键删除
---

## v2.0.0 发布记录（2026-12-30，当前实现，已本地提交，未推送/发布）
- 版本：**v2.0.0**（`manifest.json`/`package.json`/`package-lock.json` 根版本/`versions.json` 新增 `"2.0.0": "1.6.0"`/esbuild banner 全部同步）；`minAppVersion` 1.6.0。
- 内容：按月 gzip 压缩 JSON 同步月片 `YYYY-MM.ncl.json.gz`（`record-store.ts`、`record-migrate.ts`、`record-export.ts`）、旧月记迁移归档与缓存清理、重命名跟随、回顾直接读月片、卡片长摘要点击展开/短摘要无动作、Markdown 导出弹窗（仓库外强制校验）、面板/设置/冲突弹窗文案与入口；2026-12-30 增量：复合拓展名（`.mtn.md`/`.excalidraw.md` 等）独立识别与范围继承/显式排除、回顾卡片右键菜单删除单条记录（`LedgerService.deleteRecord`，回读校验与目标哈希刷新）、AI 回顾寄语（`src/core/review-motto.ts`，范围 × 本机自然周缓存于 `local/review-motto-cache.json`，每周自动一次、`换一句`立即刷新、本地回退明确标注、效果图在 `docs/mockups/`）。
- 验证：`tsc --noEmit` 0 错误；**19 个测试文件、345 个用例通过**（`vitest run --pool=threads`）；真实 Obsidian 1.15.0 隔离测试覆盖迁移、回顾、卡片点击、导出弹窗（独立 about:blank 窗口）、仓库内目录拒绝、仓库外导出、重启后归档路径 resolvedLinks 无目标；增量自测（`.tmp/ncl-selftest` + CDP 真实鼠标事件）覆盖复合拓展名范围选择器与右键删除记录；回顾寄语自测（`.tmp/ncl-motto-selftest` + 本地 mock AI，浅/深色各 60 项断言）覆盖本地回退、AI 生成清洗、周缓存复用/重启/过期重生、换一句、缓存边界；测试后关闭实例并清理临时目录。
- 关键坑：Obsidian 渲染进程不支持动态 `import("node:path")`，桌面文件操作必须 `window.require("path"/"fs/promises"/"os")`；Obsidian 1.15 的 Modal/Settings 在独立 about:blank 窗口，CDP 需按新 page target 查询；旧 `metadataCache.resolvedLinks` 需迁移后 `deletePath`/重启才彻底清空。真实双端 Sync 仍未验收（D5 未关闭）。
- 产物：增量改动后 `dist/main.js` 已重建为 **384,264 字节**（v2.0.0 banner，normalize-eol 后 UTF-8 无 BOM + CRLF）；此前本地打包的 `release/record-my-learning-2.0.0.zip` 为 **12 个条目、367,234 字节**（对应较早 351,750 字节构建），本次**未重新打包 release**；已本地 git commit，未 push/打 tag/发布 GitHub Release。

## v1.5.0 发布记录（2026-12-30，当前版本）
- 版本：**v1.5.0**（`manifest.json`/`package.json`/`package-lock.json` 根版本/`versions.json` 新增 `"1.5.0": "1.6.0"`/esbuild banner 全部同步）。
- 内容：记录范围选择器（设置字段 12 个）+ Obsidian 1.16.2 弹窗兼容修复 + 回顾视图悬浮提示修正 + **左侧 Ribbon 日历图标直接打开回顾视图**（命令仍 7 个）。
- 验证：`tsc --noEmit` 0 错误；**16 个测试文件、340 个用例全部通过**（`vitest run --pool=threads`）；回顾视图悬浮提示修正在隔离测试仓库 + 真实 Obsidian 1.15.0 中 34/34（CDP 真实鼠标事件）；**新增回顾 Ribbon 按钮按用户 2026-12-30 指示「不用测试了，提交新版本」未测试**；完整实机冒烟与真实双端 Sync 仍未执行（D5 未关闭）。
- 构建：`dist/main.js` **316,591 字节**（banner `record-my-learning v1.5.0`，UTF-8 无 BOM + CRLF）。
- 打包：`release/record-my-learning-1.5.0.zip` **12 个条目、450,505 字节**，SHA-256 `6870ce7e8f763ca0f8e860d69910089aca65b2f73c5a727918bae92dd756a912`；`release/record-my-learning/` 与 zip 条目一致，`SHA256SUMS.txt` 四项重算匹配；zip 内 manifest version 1.5.0。
- 发布：由 root 提交到 `main`、打 annotated tag `v1.5.0`、推送 `main` 与 tag，并创建 GitHub Release 上传 `release/record-my-learning-1.5.0.zip`。以下第 0–8 条为 v1.4.0 发布时历史步骤与口径，不再代表当前版本。

## 发布步骤
0. **历史（2026-12-28 未发布阶段；v1.5.0 已发布）**：v1.4.0 已发布旧包之上存在「记录范围选择器」改动（设置字段 12 个、新增 `extensions.ts`/`scope.ts`/`scope-vault.ts`/`ui/scope-modal.ts` 与样式；主体已提交到本地 `main`；**后续 Obsidian 1.16.2 弹窗兼容修复——隐藏 `.modal-header-button` 等原生关闭元素、覆盖 modal 85vh 上限、文件夹树桌面端 flex 自适应——仍在工作区未提交**；均未推送、未打 tag、未打包发布）；当前 `tsc --noEmit` 0 错误、**16 个测试文件 340 个用例**、`dist/main.js` **317,866 字节**（banner 仍 v1.4.0），`release/` **未重建**（仍是旧 v1.4.0 包，不含新功能），版本未升。准备发布新版本时必须先升版本/更新 banner 与元数据、按最新口径更新本文档的 count/尺寸、重新构建并运行 `scripts/package.mjs` 校验 zip。以下第 1–8 条中的 14 文件 302 用例、285,419 字节与 420,539 字节为 v1.4.0 发布时历史口径。
1. 核对作者统一为 `Meng Yi`，版本以 `manifest.json`/`package.json` 为准（当前 **1.4.0**，`minAppVersion` 1.6.0）；命名必须区分**显示名** `manifest.name = Record My Learning`（各单词首字母大写、以空格分隔，与文件夹名不同）与**插件 id** `manifest.id = record-my-learning`（安装目录、包名、发布目录/zip、命令前缀与视图 id 均按 id）。当前 7 个命令（`merge-current-record-file` 已在 v1.4.0 移除；内部 `mergeCurrentRecordFile` 仅旧代码，无用户入口）。
2. 升版本时同步：`manifest.json`（version/description 准确反映固定月度记录/每日标题/同日自动归并，不写合并命令/按模板）、`package.json`（version/description；不改 scripts/依赖）、`package-lock.json` 根版本（仅 `version` 与 `packages[""].version` 两行，不动依赖树——其中 `source-map-js` 等依赖的 `1.3.0` 不得改）、`versions.json` 保留旧条并新增 `"1.4.0": "1.6.0"`、`esbuild.config.mjs` banner（`record-my-learning v1.4.0`）、根 `CHANGELOG.md`、README、docs/guide.md、docs/DESIGN.md、docs/index.md、docs/PLAN.md 顶部两处状态、AGENTS 项目规则与 memory。`versions.json` 旧条（1.0.0–1.3.1）保留。
3. 全部文本修改完成后先跑全量规范化（默认范围覆盖源码、测试、脚本、文档、配置、`styles.css`、`src/ui/styles` 片段、根 `CHANGELOG.md`、`memory/`，跳过 `release/`、`.tmp/`、`node_modules/`）：`<NODE> scripts/normalize-eol.mjs`（UTF-8 无 BOM + CRLF）。
4. 验证（受限沙箱使用绝对路径 Node 与 `--pool=threads`）：
   - `<NODE> node_modules/typescript/bin/tsc --noEmit` → 0 错误。
   - `<NODE> node_modules/vitest/vitest.mjs run --pool=threads` → v1.4.0：**14 个测试文件 / 302 个用例全部通过**（monthly-note 38、record-history 30、ledger 55、ledger-sync 21、paths 9、render 18、settings-model 14、settings-merge 9、panel-model 27、reading-model 28、record-merge 23、ai 15、diff 8、scheduler 7）。
   - `<NODE> esbuild.config.mjs production`，随后 `<NODE> scripts/normalize-eol.mjs dist/main.js`。**沙箱坑**：`node esbuild.config.mjs production` 因 esbuild JS API spawn 二进制的子进程限制报 `spawn EPERM`（exit 1），且 `scripts/package.mjs` 本身不会重新构建，若不检查会把旧 `dist/main.js` 打进 release。实际解决方案：用同版本 `node_modules/@esbuild/win32-x64/esbuild.exe` CLI 按 `esbuild.config.mjs` 同一生产配置直接构建：
     - 入口 `src/main.ts`，`--bundle --format=cjs --target=es2020 --tree-shaking=true --minify --legal-comments=none --outfile=dist/main.js`（生产不生成 sourcemap）；
     - `--external:` 为 `obsidian`、`electron`、`@codemirror/*`、`@lezer/*`（配置中列出具体 `@codemirror/autocomplete|collab|commands|language|lint|search|state|view` 与 `@lezer/common|highlight|lr`），加 `node:module` 的 `builtinModules`（普通环境直接用 `npm run build`，无需手工列）；
     - `--banner:js` 为 `/*\n * record-my-learning v1.4.0\n * Local-first note change tracking for Obsidian.\n * Built from TypeScript source in src/.\n */`（与 `esbuild.config.mjs` 一致）；
     - 产出 `dist/main.js` **285,419 字节**（raw 为 LF，normalize 后为 CRLF；**52 个 CRLF 换行**，无裸 LF/CR、无 BOM）。之后照常 normalize-eol 与 package。普通环境仍用 `npm run build`。
   - `<NODE> scripts/package.mjs` 生成 `release/record-my-learning/`、`release/record-my-learning-1.4.0.zip`（**12 个条目、420,539 字节**；zip SHA-256 `dbba45fa0dd96437e5087fc8b8c8f3791f1bc1139b07c29904908a86fa4e9ea0`）、`release/SHA256SUMS.txt`（四项：zip、`record-my-learning/manifest.json`、`record-my-learning/main.js`、`record-my-learning/styles.css`）。脚本会先清空 `release/`（本地 1.3.1 旧 release 文件被清掉属正常，v1.3.1 已在 GitHub Release）。
   - 校验：`dist/main.js` 存在、无 BOM、仅 CRLF；bundle 含 `v1.4.0` 且不含 `v1.3.1`/`v1.3.0`（当前实测 0/0 次）、显示名 `Record My Learning`、`open-record-panel`、`open-review-view`、`record-my-learning-panel`、`record-my-learning-review`、`ncl-settings-render-diagnostics`、`YYYY-MM-DD`；**不含命令 id `merge-current-record-file` 与 `pathTemplate`**（旧 `mergeCurrentRecordFile` 内部方法字符串仍存在，属保留的旧代码，不要求全删）；`release/record-my-learning/manifest.json` 的 `version` 为 `1.4.0`；zip 12 条目完整（7 个 docs 文件 + README/LICENSE/main.js/manifest.json/styles.css + 3 张旧 png）；zip 条目与 release 目录逐字节一致；用 Python/Node 重算 `SHA256SUMS.txt` 四项 SHA-256 逐项匹配；`release/record-my-learning/main.js` 与 `dist/main.js` 字节一致；zip 内 manifest version=1.4.0；关键文本与 zip 内文本 UTF-8 无 BOM + CRLF；Markdown 相对链接/锚点校验通过，索引版本一致。
5. 同步 `memory/project-state.md`、`memory/obsidian-smoke-testing.md` 与本文件；运行 `<PY> .agents/scripts/memory.py index` 重建 `memory/index.md`（不要手改索引表格）。
6. 文档内写入的 `dist/main.js` 尺寸与 zip 大小必须与最终产物一致：zip 包含 README/docs，**修改文档里的 zip 大小/正文后必须重新 normalize-eol + package**，读取新 zip 字节数回填全部文档与 memory，再重复直到数字稳定（固定点迭代；CHANGELOG 根文件不随包分发，不造成自引用；zip 自身 SHA-256 只写入 CHANGELOG 与 memory，不能写进 zip 内文档）。当前 v1.4.0 最终：dist 285,419 字节，zip 12 条目、420,539 字节，zip SHA-256 `dbba45fa0dd96437e5087fc8b8c8f3791f1bc1139b07c29904908a86fa4e9ea0`。
7. v1.4.0 章节/锚点（已同步 docs/index）：guide `#2-月度记录格式与写入规则`、`#4-固定月度记录与记录位置`、`#7-v140-移除合并命令与旧数据兼容`、`#自动化测试覆盖302-个用例`；DESIGN `#37-月记写入协议v140`、`#6-合并命令历史v140-已移除`、`#8-界面与视图架构v140`、`#85-v131-真实使用修复`（标题保持不变）、`#9-回顾视图与活跃记录v140`、`#10-阅读视图记录增强v140`、`#11-同步数据安全与并发加固d5v140`、`#12-测试策略与已知边界v140`。旧截图须标注为 v1.2 期间旧界面/旧格式（按日文件、旧设置页模板区、旧合并结果与旧摘要前缀），不是 v1.4.0。
8. Git 发布（由 root 执行，发布/文档 agent 不执行任何 git 命令）：remote `origin` = `https://github.com/71-MengYi/RecordMyLearning.git`，默认分支 `main`；确认 `.gitignore` 含 `node_modules/`、`dist/`、`release/`、`coverage/`、`.tmp/`、`.dsh/`、`*.log`、`.DS_Store`（`.agents/`、`memory/`、`AGENTS.md` 保留在仓库）；确认待提交内容不含 `.dsh/`、真实密钥或真实 vault 数据；**v1.3.1 已发布（main/tag/Release）无需重复**；v1.4.0 由 root：`git commit` → `git tag -a v1.4.0 -m "Record My Learning v1.4.0"` → `git push origin main` → `git push origin v1.4.0` → 在 GitHub Release 选择该 tag、上传 `release/record-my-learning-1.4.0.zip`。版本遵循 SemVer；`dist/`/`release/` 不入 git，由本地/CI 构建与 GitHub Release 分发。**不得把 v1.4.0 写成已推送/已发布**；`.tmp/v1.4-contract.md`、`.tmp/publish-release.mjs` 留给 root 使用，`.tmp/notes-v1.3.1.md` 由 root 清理，发布 agent 不动它们。

## 约定与坑
- **zip SHA-256 与打包时刻绑定（v1.4.0 实测坑）**：`scripts/package.mjs` 使用 `fflate.zipSync` 默认条目 mtime（当前时间），内容完全相同但隔时重新打包会使 zip 的字节 SHA-256 变化（大小 420,539 字节与内部条目不变）。本次交付 zip 的 SHA-256 为 `dbba45fa0dd96437e5087fc8b8c8f3791f1bc1139b07c29904908a86fa4e9ea0`（16:49:22 生成），与 CHANGELOG/memory 一致。root 发布前**不要重新运行 package**，直接上传当前 `release/record-my-learning-1.4.0.zip`；若确需重打，必须用新 zip 重算 SHA 并更新 CHANGELOG/memory（或同时固定脚本 mtime，但本轮发布未改脚本）。
- 2026-12-25 v1.4.0 最终口径：`dist/main.js` 与 `release/record-my-learning/main.js` 为 **285,419 字节**；`release/record-my-learning-1.4.0.zip` 为 **420,539 字节**（12 个条目；zip SHA-256 `dbba45fa0dd96437e5087fc8b8c8f3791f1bc1139b07c29904908a86fa4e9ea0` 见根 `CHANGELOG.md` 与本文件）。根 `CHANGELOG.md` 不随安装包分发，因此 zip 自身大小/SHA 记录在 CHANGELOG 与 memory；README/guide/DESIGN/index/PLAN/AGENTS 中写入的 zip 大小必须与最终包一致（改后必须重新 normalize + package 并复核，zip 内文件不能记录自身 SHA-256）。修改文档/版本后务必重新运行 tsc、Vitest、生产构建、normalize-eol 与 `scripts/package.mjs`。
- 编码：所有工作区文本 UTF-8 无 BOM + CRLF；`scripts/normalize-eol.mjs` 默认列表含根 `CHANGELOG.md`、`AGENTS.md`、`memory/`。`release/` 由 `scripts/package.mjs` 强制 CRLF 写出；`dist/main.js` 需手动 normalize 后再打包。**不要改 `src/` 业务逻辑**（发布 agent 只改版本元数据、文档、CHANGELOG、AGENTS、memory、构建产物）；`styles.css` 与 `src/ui/styles/*.css` 保持同步（当前 v1.4.0 未改样式）。
- 样式：`src/ui/styles/*.css`（00-tokens/panel/review/settings/modals/reading）是模块化片段；根 `styles.css` 是运行时唯一加载的整合单文件（按 01–09 节顺序人工拼装，**没有**自动拼接脚本）。打包只读取根 `styles.css`。
- esbuild 会把中文压缩为 `\uXXXX`，校验 bundle 时搜 ASCII 的命令/视图 id 而不是中文字面量；发布目录/zip/校验和路径由 `manifest.id` 生成，打包脚本会先清空 `release/`。bundle 含 `v1.4.0` 仅 banner 一处（1 次），不含 `v1.3.1`/`v1.3.0`；含 `mergeCurrentRecordFile` 3 次、`mergeSummaries` 2 次（内部旧代码，无命令 id `merge-current-record-file`，无 `pathTemplate`）。
- `release/` 和 `dist/` 是生成物，不手改；打包脚本会把 `docs/**/*.md` 与 `.png` 图片一起放进插件目录，并对 README 做链接改写（`AGENTS.md` 不随包分发；根 `CHANGELOG.md` 也不随包分发，所以文档里对它的入口用 GitHub 绝对 URL）。不要修改打包脚本的版本校验（manifest/package/versions 必须一致）。原规划正文 `docs/PLAN.md` 内的工作区相对链接（`../src/...`、`../tests/...`、`../memory/...`、`../AGENTS.md`；`../README.md`/`../LICENSE` 在包内可解析）在安装包中会指向包外源码/记忆（共 25 条，属已知边界，按任务要求不改 137KB+ 规划正文）；包内 README、docs/index、docs/guide、docs/DESIGN 的本地链接/锚点全部通过，工作区全部 Markdown（含 PLAN 正文）的 173 条本地链接/锚点也全部通过。
- 受限沙箱中 Vitest 默认 forks 会 `spawn EPERM`，必须 `--pool=threads`；esbuild 构建同样可能因 Node 子进程限制 `spawn EPERM`，见上。发布/文档 agent **不执行任何 git 命令**（git init/commit/tag/push/GitHub Release 由 root 负责）、不安装依赖。
- `docs/PLAN.md` 只在顶部维护实施状态：v1.4.0 只更新顶部第 3 行状态引语与第 7 行实施状态段（942 行保持不变），不改正文；正文（含旧模板/合并命令设计）与文末规划时状态句保留为规划原文，由顶部说明覆盖。
- 临时脚本：v1.4.0 发布期间创建的临时校验/改写脚本与 `.tmp` 契约、发布脚本已用后清理。

## D5 发布门槛（未关闭）
- 真实 Obsidian Sync 双端验收（`docs/PLAN.md` §8.6 SY-1–SY-11，自动合并与创建冲突文件两种模式、两套隔离仓库/用户目录与专用测试远端）**尚未执行**；自动测试只做内存模拟（`ledger-sync.test.ts` 21、`ledger.test.ts` 55、`monthly-note.test.ts` 38、`settings-merge.test.ts` 9、`settings-model.test.ts` 14、`record-history.test.ts` 30 等）。未通过前不得宣称兼容 Sync、不得写为已验证。
- v1.4.0 完整真实 Obsidian 桌面隔离实机复验同样尚未完成：只有纯模型单测、类型/构建检查与子任务临时 Chromium DOM + mock Obsidian API harness（设置页 25/25、回顾视图 71/71，mock API，模拟 DOM），**不得把模拟 DOM harness 或 v1.2.0 的历史冒烟记录当作 v1.4.0 真实 Obsidian 验证**；待用户完成。
- 单文件 5MB/200MB 上限目前仅有设置页静态文字提示（当前文案：记录按月存放在 `YYYY-MM.md`，单月笔记接近约 4 MB 建议手动归档或整理已有记录），无实时大小检测/警告，不自动拆分/删除大文件。

## 来源
2026-12-25 v1.3.1 打包与校验流程（含 v1.3.0 发布流程）；2026-12-25 v1.4.0 固定月度记录改造发布整理。
