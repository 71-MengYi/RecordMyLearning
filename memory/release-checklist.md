---
title: 发布与文档维护清单
when: 当修改源码/文档/版本号、准备打包发布或交接时
tags: [发布, 文档, 检查清单]
updated: 2026-12-25
source: 2026-12-25 v1.3.1 发布流程（manifest.json、scripts/package.mjs、scripts/normalize-eol.mjs、CHANGELOG.md）
---

## 发布步骤
1. 核对作者统一为 `Meng Yi`，版本以 `manifest.json`/`package.json` 为准（当前 **1.3.1**，`minAppVersion` 1.6.0）；命名必须区分**显示名** `manifest.name = Record My Learning`（各单词首字母大写、以空格分隔，与文件夹名不同）与**插件 id** `manifest.id = record-my-learning`（安装目录、包名、发布目录/zip、命令前缀与视图 id 均按 id）。
2. 升版本时同步：`manifest.json`（version/description）、`package.json`、`package-lock.json` 根版本（仅 `version` 与 `packages[""].version` 两行，不动依赖树——其中 `source-map-js` 等依赖的 `1.3.0` 不得改）、`versions.json` 保留旧条并新增 `"1.3.1": "1.6.0"`、`esbuild.config.mjs` banner（`record-my-learning v1.3.1`）、根 `CHANGELOG.md`、README、docs/guide.md、docs/DESIGN.md、docs/index.md 与 PLAN 顶部状态。`versions.json` 旧条（1.0.0–1.3.0）保留。
3. 全部文本修改完成后先跑全量规范化（默认范围覆盖源码、测试、脚本、文档、配置、`styles.css`、`src/ui/styles` 片段、根 `CHANGELOG.md`、`memory/`，跳过 `release/`、`.tmp/`、`node_modules/`）：`<NODE> scripts/normalize-eol.mjs`（UTF-8 无 BOM + CRLF）。
4. 验证（受限沙箱使用绝对路径 Node 与 `--pool=threads`）：
   - `<NODE> node_modules/typescript/bin/tsc --noEmit`
   - `<NODE> node_modules/vitest/vitest.mjs run --pool=threads`（v1.3.1：13 个测试文件 / 257 个用例；热修未新增用例）
   - `<NODE> esbuild.config.mjs production`，随后 `<NODE> scripts/normalize-eol.mjs dist/main.js`。**沙箱坑**：`node esbuild.config.mjs production` 因 esbuild JS API spawn 二进制的子进程限制报 `spawn EPERM`（exit 1），且 `scripts/package.mjs` 本身不会重新构建，若不检查会把旧 `dist/main.js` 打进 release。实际解决方案：用同版本 `node_modules/@esbuild/win32-x64/esbuild.exe` CLI 按 `esbuild.config.mjs` 同一生产配置直接构建：
     - 入口 `src/main.ts`，`--bundle --format=cjs --target=es2020 --tree-shaking=true --minify --legal-comments=none --outfile=dist/main.js`（生产不生成 sourcemap）；
     - `--external:` 为 `obsidian`、`electron`、`@codemirror/autocomplete`、`@codemirror/collab`、`@codemirror/commands`、`@codemirror/language`、`@codemirror/lint`、`@codemirror/search`、`@codemirror/state`、`@codemirror/view`、`@lezer/common`、`@lezer/highlight`、`@lezer/lr`，加 `node:module` 的 `builtinModules` 全列表（Node 24.22.3 共 85 个 `--external:` 参数）；
     - `--banner:js` 为 `/*\n * record-my-learning v1.3.1\n * Local-first note change tracking for Obsidian.\n * Built from TypeScript source in src/.\n */`（与 `esbuild.config.mjs` 一致）；
     - 产出 `dist/main.js` **288,832 字节**（raw 为 LF，normalize 后为 CRLF；44 个 CRLF 换行，无裸 LF/CR）。之后照常 normalize-eol 与 package。普通环境仍用 `npm run build`。
   - `<NODE> scripts/package.mjs` 生成 `release/record-my-learning/`、`release/record-my-learning-1.3.1.zip`（12 个条目、399197 字节）、`release/SHA256SUMS.txt`（四项：zip、`record-my-learning/manifest.json`、`record-my-learning/main.js`、`record-my-learning/styles.css`）。脚本会先清空 `release/`，旧 1.3.0 zip 被清掉属正常。
   - 校验：`dist/main.js` 存在、无 BOM、仅 CRLF；bundle 含 `v1.3.1` 且不含 `v1.3.0`、显示名 `Record My Learning`、`open-record-panel`、`open-review-view`、`record-my-learning-panel`、`record-my-learning-review`、`ncl-settings-input--mono`、`ncl-settings-textarea`；根 `styles.css` 与 `src/ui/styles/settings.css` 同时含 `.set-heading` 与 `.setting-item-heading`；`manifest.json` 的 `id` 仍为 `record-my-learning`、`name` 为 `Record My Learning`、version 1.3.1；zip 条目完整且关键项 CRLF/无 BOM；用 Python/Node 重算 `SHA256SUMS.txt` 中 zip、`manifest.json`、`main.js`、`styles.css` 四项 SHA-256 逐项匹配；`release/record-my-learning/main.js` 与 `dist/main.js` 字节一致；从 zip 读出的 manifest version=1.3.1；Markdown 相对链接/锚点存在、索引版本一致。细节见 `docs/guide.md`「验证记录」。
5. 同步 `memory/project-state.md` 与本文件；仅当有新实测事实时才更新 `memory/obsidian-smoke-testing.md`；运行 `<PY> .agents/scripts/memory.py index` 重建索引（不要手改 `memory/index.md`）。
6. 若新增/改动文档章节或截图：同步更新 `docs/index.md` 主题链接与截图表；DESIGN 章节标题版本变化时一并更新索引锚点（v1.3.1：`#8-界面与视图架构v131`、`#9-回顾视图与活跃记录v131`、`#10-阅读视图记录增强v131`、`#11-同步数据安全与并发加固d5v131`、`#12-测试策略与已知边界v131`、`#85-v131-真实使用修复`）；旧截图须标注为 v1.2 期间截图。
7. Git 发布（由 root 执行，发布 agent 不执行 git）：remote `origin` = `https://github.com/71-MengYi/RecordMyLearning.git`，默认分支 `main`；确认 `.gitignore` 含 `node_modules/`、`dist/`、`release/`、`coverage/`、`.tmp/`、`.dsh/`、`*.log`、`.DS_Store`（`.agents/`、`memory/`、`AGENTS.md` 保留在仓库）；确认待提交内容不含 `.dsh/`、真实密钥或真实 vault 数据；`git push origin main`、推送 annotated tag `v1.3.1`（`git tag -a v1.3.1 -m "Record My Learning v1.3.1"`），并在 GitHub Release 选择该 tag、上传 `release/record-my-learning-1.3.1.zip`。版本遵循 SemVer；`dist/`/`release/` 不入 git，由本地/CI 构建与 GitHub Release 分发。

## 约定与坑
- 2026-12-25 v1.3.1 最终口径：`dist/main.js` 与 `release/record-my-learning/main.js` 为 **288,832 字节**；`release/record-my-learning-1.3.1.zip` 为 **399197 字节**（12 个条目；zip SHA-256 见根 `CHANGELOG.md` 与本次发布报告）。根 `CHANGELOG.md` 不随安装包分发，因此 zip 自身大小/SHA 记录在 CHANGELOG 与 memory；README/guide 内若写入 zip 大小，改后必须重新打包并确认仍与最终包一致（zip 内文件不能记录自身的 SHA-256）。修改 `src/ui/styles/settings.css` 等片段须同步根 `styles.css`；`Setting.setHeading()` 真实类名为 `.setting-item-heading`；发布前务必重新运行 tsc、Vitest、生产构建、normalize-eol 与 `scripts/package.mjs`。
- 样式：`src/ui/styles/*.css`（00-tokens/panel/review/settings/modals/reading）是模块化片段；根 `styles.css` 是运行时唯一加载的整合单文件（按 01–09 节顺序人工拼装，**没有**自动拼接脚本）。改片段必须同步根 `styles.css`，两处都 normalize-eol；打包只读取根 `styles.css`。
- esbuild 会把中文压缩为 `\uXXXX`，校验 bundle 时搜 ASCII 的命令/视图 id 而不是中文字面量；发布目录/zip/校验和路径由 `manifest.id` 生成，打包脚本会先清空 `release/`。
- `release/` 和 `dist/` 是生成物，不手改；打包脚本会把 `docs/**/*.md` 与 `.png` 图片一起放进插件目录，并对 README 做链接改写（`AGENTS.md` 不随包分发；根 `CHANGELOG.md` 也不随包分发，所以文档里对它的入口用 GitHub 绝对 URL）。不要修改打包脚本的版本校验（manifest/package/versions 必须一致）。
- 受限沙箱中 Vitest 默认 forks 会 `spawn EPERM`，必须 `--pool=threads`；esbuild 构建同样可能因 Node 子进程限制 `spawn EPERM`，见上。当前工作区已由 root 初始化为 git 仓库，但发布 agent **不执行任何 git 命令**（git init/commit/tag/push 由 root 负责）、不安装依赖。
- `docs/PLAN.md` 只在顶部维护实施状态，不改 137KB 计划正文；文末保留规划时旧状态句，由顶部说明覆盖。
- 编码：根 `CHANGELOG.md` 已加入 `scripts/normalize-eol.mjs` 默认列表；所有文本 UTF-8 无 BOM + CRLF。

## D5 发布门槛（未关闭）
- 真实 Obsidian Sync 双端验收（`docs/PLAN.md` §8.6 SY-1–SY-11，自动合并与创建冲突文件两种模式、两套隔离仓库/用户目录与专用测试远端）**尚未执行**；自动测试只做内存模拟（`ledger-sync.test.ts` 等）。未通过前不得宣称兼容 Sync、不得写为已验证。
- v1.3.1 完整真实 Obsidian 桌面隔离实机复验同样尚未完成：用户真实 Obsidian 1.15 反馈的两个问题（回顾读取、设置页缺项/误报）已在本版修复并经临时 Chromium DOM harness（mock API）复测，但**不得把模拟 DOM harness 或 v1.2.0 的历史冒烟记录当作 v1.3.1 真实 Obsidian 验证**；覆盖 1.3.1 后的实机复测待用户完成。
- 单文件 5MB/200MB 上限目前仅有设置页静态文字提示，无实时大小检测/警告。

## 来源
2026-12-25 v1.3.1 打包与校验流程（含 v1.3.0 发布流程）。
