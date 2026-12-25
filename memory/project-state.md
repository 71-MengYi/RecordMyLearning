---
title: 项目现状与交付边界
when: 当接手本项目、需要确认插件定位/当前版本/作者与交付边界时
tags: [项目概览, 交付]
updated: 2026-12-25
source: 2026-12-25 v1.3.1 发布整理（manifest.json、docs/index.md、docs/guide.md、docs/DESIGN.md、CHANGELOG.md）
---

## 事实
- 插件：显示名 **Record My Learning**（各单词首字母大写、以空格分隔；与文件夹名不同）；插件 id、安装目录、项目目录、包名、发布目录/zip、命令 id 前缀与视图 id 沿用 **`record-my-learning`**。当前 **v1.3.1**，作者 Meng Yi；旧 id `note-change-ledger`/「笔记变更记录」与历史旧安装目录 `RecordMyLearning/` 已停用。行尾 `%% ncl:… %%`、`ncl-*` CSS 与 SecretStorage id `record-my-learning-api-key` 保留以兼容既有记录。
- 功能：本地隐藏 pending diff、一行一条增量追加到 moment 周期笔记、字数/黄绿红比例条/可选 AI 总结（新装默认关闭 D2；成功摘要无前缀、本地回退/本地合并保留标签 D4）、自动小时调度、同步冲突保护、按来源笔记合并记录文件；v1.3.0 新增**记录面板**（状态栏/Ribbon 打开面板 D1、行级 diff 预览、按笔记记录或丢弃、最近结果与冲突反馈）、只读**回顾视图**（周/月/年/全部活跃记录 + 时间线/搜索/筛选/日格下钻/加载更早）、**阅读视图记录增强**、设置页分区重构与首次引导、**D5 Sync 数据安全加固**（外部设置键级三方合并/重载、创建竞态保护、独立记录行回读、两类副本只读、`discardPending`）；共 8 个命令。v1.3.1 为基于真实 Obsidian 1.15 使用反馈的热修发布，不新增功能、不改记录格式与存储边界。
- 仓库与版本管理：Git 仓库 remote `origin` = `https://github.com/71-MengYi/RecordMyLearning.git`，默认分支 `main`，SemVer，当前 **v1.3.1**；每个发布版本打 annotated tag `vX.Y.Z` 并在 GitHub Release 附 `release/record-my-learning-X.Y.Z.zip`。源码/文档/配置入 git；`dist/`、`release/`、`node_modules/`、`.tmp/`、`.dsh/`、`coverage/` 不入 git（`.dsh/` 为本机 AI/harness 状态，已列入 `.gitignore`；`.agents/`、`memory/`、`AGENTS.md` 保留在仓库）。git init/commit/tag/push 与 GitHub Release 由 root 执行，发布 agent 不执行任何 git 命令。
- 文档统一在 `docs/`：总索引 `docs/index.md`，使用手册 `docs/guide.md`，设计 `docs/DESIGN.md`，计划 `docs/PLAN.md`（仅顶部实施状态，主体保留规划原文），截图 `docs/images/`（仍为 v1.2 期间旧图，待重拍）；根 `README.md` 只做入口；根 `CHANGELOG.md` 记录发布变更、实测与未验收项（不随安装包分发；README/docs 里的 CHANGELOG 入口用 GitHub 绝对 URL，避免安装包内断链）。

## 边界
- 只交付到工作区并（经用户明确授权）发布到上述 GitHub 公共仓库；未安装到用户真实仓库 `D:\program-readable\MyObsidianSync`，未经明确要求不得写入；不连接真实第三方 AI、真实 Sync 账号或远端。不提交真实密钥、真实 vault 数据或 `.dsh/`。
- v1.3.1 验证口径：`tsc --noEmit` 0 错误；**13 个测试文件、257 个用例**全通过（受限沙箱用 `--pool=threads`，热修未新增用例）；生产构建（esbuild CLI 同配置，banner `record-my-learning v1.3.1`，`dist/main.js` **288,832 字节**，再 normalize-eol）与 `scripts/package.mjs` 打包通过：`release/record-my-learning-1.3.1.zip`（12 个条目、399197 字节；zip SHA-256 见 `CHANGELOG.md`）、`release/record-my-learning/`、`release/SHA256SUMS.txt` 四项重算匹配、`release/record-my-learning/main.js` 与 `dist/main.js` 字节一致，zip/关键文本均为 UTF-8 无 BOM + CRLF。
- **2026-12-25 真实使用热修 → 已作为 v1.3.1 发布**：用户在自己的真实 Obsidian 1.15 使用 v1.3.0 时报告设置页缺项、回顾始终“无法读取记录”、设置误报无法打开。根因：① `src/ui/review-view.ts` 加载后把 model 置 null 而旧 render 只在 model 非空时重建；② `src/settings-tab.ts` 两处 `addClass("a b")` 多 token 字符串在真实 Obsidian 抛 DOMTokenList 错误中断设置页，并沿 `Modal.open()` 的 onOpen 冒到 `openSettings` catch 造成误报。已修复：加载完成始终从 `currentEntries` 重建模型并加渲染兜底；两处 `addClass` 分开传参；分区 `safeRender` 错误隔离/状态兜底/诊断摘要；`openSettings` 分开捕获且 modal 已打开时不误报；设置 heading 样式同时兼容真实 `.setting-item-heading`。已重新构建 `dist/`（288,832 字节）与 `release/record-my-learning-1.3.1.zip`（12 个条目）；自动测试仍 13 文件 257 用例；临时真实 Chromium + 忠实 Obsidian DOM harness（addClass 不拆空格、mock API）验证回顾 ready/周月年全部四视图正常与设置 17 项/5 标题无缺失/无诊断错误（harness 为模拟 DOM，用完已清理）。
- **未验证 / 待办**：v1.3.1 在真实 Obsidian 1.15 覆盖 1.3.0 后的完整实机复验仍待用户完成（用户反馈的两个问题已修并经模拟 DOM harness 复测，但不得写成已在真实 Obsidian 实机通过）；真实双端 Obsidian Sync 验收（`docs/PLAN.md` §8.6 SY-1–SY-11）未执行——D5 发布门槛未关闭，不得宣称已通过 Sync 兼容验收；真实第三方 AI、移动端、Obsidian 1.6.0 最低版本实机、视觉矩阵、新截图均未验证/未重拍（`docs/images/` 仍为 v1.2 期间旧图）。
- 待 root 执行：v1.3.1 的 git commit/tag/push 与 GitHub Release 上传 `release/record-my-learning-1.3.1.zip`。

## 来源
2026-12-25 v1.2 文档归档与 v1.3.0 精品化实施发布整理；2026-12-25 v1.3.1 真实使用热修发布整理。
