---
title: 隔离 Obsidian 实测与 mock AI 经验
when: 当需要真实 Obsidian 验证插件、调试阅读视图或模拟 AI 时
tags: [测试, Obsidian, 环境坑]
updated: 2026-12-30
source: 2026-12-25 v1.0–v1.2 隔离 Obsidian 1.15.0 冒烟实测；v1.3.1 真实使用热修；v1.4.0 固定月度记录发布整理；2026-12-30 回顾视图悬浮提示自建隔离测试仓库实机自测 34/34 与自测规则；2026-12-30 复合拓展名范围选择器与右键删除自测
---

## v2.0.0 实测经验（2026-12-30）
- **回顾寄语实测（2026-12-30，`.tmp/ncl-motto-selftest` 已清理）**：① 本地 mock OpenAI 服务仅返回固定寄语，按 prompt 中 `（本周）/（这一年）/（全部时间）` 区分范围、按 `第 N 次改写` 区分「换一句」；② AI 关闭时卡片 `data-source="local"`、kicker「回顾寄语」、caption「每周更新 · 本地生成」且 HTTP 计数 0；③ 写 `data.json` 后调用 `app.plugins.plugins["record-my-learning"].onExternalSettingsChange()` 会刷新打开的回顾视图并走 AI；④ 寄语缓存位于 `.obsidian/plugins/record-my-learning/local/review-motto-cache.json`（`format="record-my-learning-review-motto-cache"`），不写 `data.json`；⑤ 模拟跨周：关闭隔离实例后把某条缓存 `weekKey` 改为上周日期，重启后仅该范围自动重生一次，其它同周范围继续命中缓存；⑥ 浅色主题可写 vault `.obsidian/appearance.json` 为 `{"theme":"moonstone"}`，深色为 `{"theme":"obsidian"}`；两种主题下均无运行期异常。
- 压缩月片（`.ncl.json.gz`）不受 Obsidian Markdown 索引/链接解析；旧 `YYYY-MM.md` 迁移归档为 `legacy/*.md.bak` 后重启或调用 `app.metadataCache.deletePath(path)`，`resolvedLinks` 中归档路径目标为空（不产生出链）。
- **Obsidian 1.15 的 Modal/Settings 打开在独立 `about:blank` page target**（标题可能显示“设置 - vault”），CDP 先在 `http://127.0.0.1:9341/json/list` 查找新的 about:blank target 再操作 `.modal`；不能在主窗口 DOM 中找弹窗。导出弹窗找到后默认目录、范围单选、仓库内路径错误提示、仓库外导出均可在该 target 用 `Runtime.evaluate` 驱动验证。
- **不要把 `import("node:path")` 打进插件 bundle 供 Obsidian 桌面运行时使用**：会报 `Failed to fetch dynamically imported module: node:path`；改用 `(window as any).require("path")`、`require("fs/promises")`、`require("os")`，并用 `FileSystemAdapter.getBasePath()` 判断桌面路径；移动端无 base path 时提示仅桌面端导出。
- 验证点：旧 `YYYY-MM.md` 自动迁移+归档；回顾从月片显示 2 条记录且无“打开记录笔记”按钮；短摘要卡片点击无动作、长摘要卡片点击展开/再次点击收起、active file 不变化；导出默认仓库外路径、仓库内目录被拒绝并保留弹窗、仓库外导出文件内容为 `## YYYY-MM-DD` + 单行记录；重启后归档不产生链接。测试结束用 `Browser.close` 关闭隔离实例并清理 `.tmp/obsidian-smoke`。
- **2026-12-30 增量自测经验**：① 在独立 user-data-dir + 真实 Obsidian 1.15.0 + CDP 真实鼠标事件下，`openSettings()` 打开的设置 Modal 位于独立 `about:blank` 页面，但点击「设置拓展名」后 `RecordScopeModal` 渲染在**主窗口**（`app://obsidian.md`）页面，`ConfirmModal`（删除确认）也在主窗口；查找弹窗时需遍历 `/json/list` 所有 page target 再操作。② 范围选择器实测：仓库放 `普通笔记.md`、`2026.01.01.md`、`思维树/项目.mtn.md`、`画板/图.excalidraw.md`，快照得到 `.md`(2)、`.excalidraw.md`(1)、`.gz`(1，来自根内月片)、`.mtn.md`(1)；`.mtn.md` 与 `.excalidraw.md` 初始继承 `.md` 为包含（`is-include`），点击 `.mtn.md` 胶囊变 `is-exclude`，保存后 `data.json` 为 `includedExtensions:[".excalidraw.md",".md"]`、`excludedExtensions:[".gz",".mtn.md"]`。③ 运行期捕获验证需要 `service.markLocalEdit(path)` 后再 `vault.modify`（否则非活动文件 `modify` 被视作 external 只更新基线不生成 pending）：被包含 `.excalidraw.md` 生成 1 条 pending，被排除 `.mtn.md` 不生成。④ 右键删除：`Input.dispatchMouseEvent` 在卡片中心派发 `mousePressed/mouseReleased button:"right"` 后出现 `.menu`（菜单项 `.menu-item tappable is-warning` 文本「删除记录」）；真实左键点击菜单项后主窗口出现 `.ncl-confirm-modal`，确认按钮为 `.ncl-confirm-confirm`；确认后 `.notice` 显示「已删除记录。」，时间线卡片 2→1，解码 `.ncl.json.gz` 只剩另一条 id，来源笔记内容未变。⑤ 临时目录 `.tmp/ncl-selftest` 已清理；只关闭隔离实例（Browser.close），不动用户已有 Obsidian 进程。

## 状态
- **2026-12-30 起执行「Agent 自建隔离测试仓库 + 真实 Obsidian 自测」规则（用户明确要求，已写入 AGENTS.md）**：凡涉及 Obsidian UI/插件运行时行为的改动，Agent 必须在 `.tmp/` 下自建测试仓库与独立 `--user-data-dir`，启动真实 Obsidian 自测，不得把基础实机验证推给用户，也不得用「待用户实机复核」作为默认交付缺口；只有用户账号/真实 vault/真实 Sync 远端/真实 AI 密钥类验收才交用户。本次回顾视图悬浮提示修正已在真实 Obsidian 1.15.0 隔离测试仓库中通过 **34/34**（CDP 真实鼠标事件 + DOM 属性/提示数量文本位置断言 + 截图；测试后已关闭实例并清理 `.tmp`）。**v1.5.0 新增的回顾 Ribbon 按钮按用户 2026-12-30 指示「不用测试了，提交新版本」未再执行真实 Obsidian 点击测试**；v1.5.0 已发布（dist 316,591 字节、zip 450,505 字节）。
- **完整 v1.4.0 / 记录范围桌面隔离冒烟仍未完成**：记录面板、设置页/真实 Modal、首次引导、阅读增强、外部设置重载、状态栏键盘操作、固定月记写入链路、非 Markdown 文件追踪、设置页「记录范围」等完整实机冒烟需按新规则由 Agent 在隔离测试仓库继续补做；**真实双端 Obsidian Sync 验收（D5）与真实第三方 AI 仍未执行/仍待用户**。
- **v1.4.0 已有纯模型单测 + 模拟 DOM harness**：子任务在临时真实 Chromium + 忠实 Obsidian DOM mock + mock Obsidian API harness（mock API，`addClass` 不拆空格）中验证**设置页 25/25、回顾视图 71/71**；临时环境已清理，**不是真实 Obsidian 1.15 实机**。2026-12-30 工具提示修正另经真实 Obsidian 1.15.0 自测 34/34（见上）；真实双端 Sync 验收未执行（D5 未关闭）。
- **v1.3.0 真实使用反馈（2026-12-25，用户真实 Obsidian 1.15）→ 已作为 v1.3.1 热修发布并保留在 v1.4.0**：用户报告回顾视图始终报“暂时无法读取记录”、设置页显示不全/缺项、以及“实际已打开设置却提示无法自动打开设置页”。修复已随 v1.3.1 发布（dist 288,832 字节、zip 399,197 字节，历史）；v1.4.0 保留这些修复（当前 dist 316,338 字节、zip 12 条目 420,539 字节，见 release-checklist）。教训与修复见下。

## v1.4.0 待实机复验的重点（真实验证时优先覆盖）
- 固定月记：首次提交创建 `<根目录>/YYYY-MM.md`（`## YYYY-MM-DD` + 空行 + 独立记录行）；同一天再次提交追加到同一标题下、不新增标题/不合并行；跨日追加空行 + 新日期标题；跨月新建 `YYYY-MM.md`；异常乱序（当天标题后已有其它日期标题，例如手工准备的文件）用 `modify` 精确插入当天区块末尾，逐字节保留其它日期记录、手写、空行、CRLF/LF；写入失败/回读失败保留 pending 并可幂等重试。自动单测覆盖见 `monthly-note.test.ts` 38、`ledger.test.ts` 55，但不能替代真实 Obsidian Vault 写入与 UI 反馈验证。
- 设置页：记录根目录输入与校验/错误提示、只读预览（本月/下月路径、今日标题、同日再次记录）、固定月记规则、折叠的排除目录；**不再有路径模板输入/预设/token 帮助**；旧 `data.json` 含 `pathTemplate` 时可正常加载且不报错、不写回；旧 pending 仍可提交；首次引导第 1 步文案/只读预览；分区 `safeRender` 诊断无错误。
- 回顾视图：仅列根目录直属 `YYYY-MM.md`；按当月合法 `## YYYY-MM-DD` 标题归属日期；周/月/年按记录日期范围过滤（跨月文件只显示范围内日期）、时间线按日期区块 `YYYY-MM-DD · 周X` 分组；日格下钻、旧版日/周/月/季/年文件与两类副本/嵌套/未知文件不读取/不显示/不计数；旧同名 `YYYY-MM.md` 的无标题行忽略；默认月份定位（当前月无记录回退最近有记录月份）；空态/读取失败。自动单测 `record-history.test.ts` 30 与模拟 harness 71/71，仍非实机。
- 冲突与副本：冲突弹窗「追加到最新笔记（保留双方）」按固定月记写入并保留外部内容；「另存为副本」的插件副本含 `## YYYY-MM-DD` 日期标题、只读保留、不覆盖已存在副本/Sync 冲突文件；回顾忽略所有副本。
- 阅读增强：新格式每天 `## YYYY-MM-DD` 标题下的记录列表节能否被 `:has`/getSectionInfo 可靠匹配并获得卡片样式（尤其一个笔记内多个日期标题、空行、手写内容/标题混合）——当前只有 `reading-model.test.ts` 28 与构建检查，**未在任何真实 Obsidian 或模拟阅读视图 DOM 冒烟中验证**。
- 旧数据：升级前备份；真实 Obsidian 升级后确认旧版记录文件仍在磁盘但不再被读取/展示，插件未自动删除任何旧文件；若旧文件同名 `YYYY-MM.md` 且无标题，新提交在 EOF 追加日期区块、旧无标题行被回顾忽略。

## v1.3.0 真实使用暴露的坑（已修，v1.3.1 发布，v1.4.0 保留）
- **回顾视图初次加载必报读取错误**：`initialize()`/`loadScope()` 加载完把 `this.model = null` 再 `render()`，而旧 `render()` 只在 `this.model` 已为真时才 `rebuildModel()`，结果空模型直接落到错误态并显示“暂时无法读取记录”。修复：当 `hasLoadedOnce && !loading && !loadError` 时始终在 `render()` 里从 `currentEntries` 重建模型（过滤/切换/刷新都走同一路径），并给 `buildFullBody` 加错误兜底。**纯模型单测完全测不到这个 bug**——必须实际执行 `ItemView.onOpen()` 的 DOM 渲染（可用真实 Chromium + 轻量 Obsidian mock，一次性 harness 用完清理）。v1.4.0 新模型继续保留该修复；v1.4.0 模拟 harness 验证回顾 71/71，但不等同真实 Obsidian 实机复验。
- **设置页缺项 + openSettings 误报的真实根因（真实 Obsidian 反馈确认）**：`src/settings-tab.ts` 对真实 DOM 元素调用了 `.addClass("ncl-settings-input ncl-settings-input--mono")`（v1.3.0 的模板输入框，v1.4.0 已随模板移除）和 `.addClass("ncl-settings-input ncl-settings-textarea")`（排除目录文本域）。Obsidian 的 `HTMLElement.addClass(...classes)` **不会按空格拆分**，每个参数直接传给 `classList.add`，多 token 字符串会抛 `Failed to execute 'add' on 'DOMTokenList' ... contains HTML space characters`（`Setting.setClass` 才会 split）。该异常中断 `renderLocationSection` 之后的内容；且 Obsidian `Modal.open()` 先挂载并置 `isOpen=true` 再同步 `onOpen()`（→ tab.renderTab → `display()`），异常沿 `setting.open()/openTabById()` 冒到 `main.openSettings()` 的 catch，于是“设置已打开却弹无法自动打开设置页”。修复并保留：两处改为 `addClass("a", "b")` 分开传参（排除目录文本域仍在，必须继续分参）；每个分区 `safeRender` 错误隔离与诊断摘要/兜底；`openSettings()` 分开捕获并保留“modal 已打开不弹失败 Notice”的防御。**模拟 DOM 必须让 `addClass/removeClass/toggleClass` 像真实 Obsidian 一样不拆分空格**，否则会漏掉这类 bug（第一次 mock 拆分了空格，导致误判通过）。
- **Obsidian 1.15 `Setting.setHeading()` 的真实类名是 `.setting-item-heading`**（不是旧代码/模拟里的 `.set-heading`）。样式写成 `.setting-item:is(.set-heading, .setting-item-heading)`（根 `styles.css` 与 `src/ui/styles/settings.css` 同步）；真实 Obsidian 1.15 的 `Setting`/组件方法可从 `C:\Program Files\Obsidian\resources\obsidian.asar` 只读核对（如 Modal.open、Setting、PluginSettingTab）。**DOM 类操作规则**：真实 Obsidian 的 `el.addClass(...args)` / `removeClass` / `toggleClass` 每个参数必须是单个 class token，多个 class 要么传多个参数要么用 `classList.add("a","b")`；只有 `Setting.setClass("a b")` 与 `createEl({ cls: "a b" })` 接受带空格字符串。
- **v1.3.1 验证边界（历史）**：打包前用临时真实 Chromium + 忠实 Obsidian DOM harness（`addClass` 不拆空格、mock API；一次性临时环境，已清理）复测：回顾视图周/月/年/全部四视图正常渲染、设置页 17 项/5 个分区标题无缺失且无诊断错误。它是模拟 DOM 与 mock API，**不能替代真实 Obsidian 1.15 实机复测与真实双端 Sync 验收**；v1.4.0 设置页结构与项数已变化（设置页 25/25 断言、回顾 71/71 断言，仍为模拟环境）。

## 隔离方法（2026-12-30 实测修订）
- 在 `.tmp/<name>/vault` 构建测试仓库：放示例笔记、`变更记录/YYYY-MM.md`（示例记录）、`.obsidian/community-plugins.json`（`["record-my-learning"]`）与 `.obsidian/plugins/record-my-learning/{manifest.json,main.js,styles.css}`（从当前 `dist/main.js` 复制，不能用旧产物）。
- 写 `.tmp/<name>/userdata/obsidian.json`：`{"vaults":{"smoketest":{"path":"<vault绝对路径>","ts":1700000000000,"open":true}}}`（路径按 JSON 转义）。
- **启动方式（关键坑）**：DSH shell 进程处于 **Low Mandatory Level**，直接启动 Electron 会 FATAL `mojo\public\cpp\platform\platform_channel.cc:108 Check failed ... 拒绝访问 (0x5)`；启动命令必须使用 `pwsh` 工具的 `sandbox_permissions: "danger-full-access"` 一次性提权到 **Medium** 后再用官方 `C:\Program Files\Obsidian\Obsidian.exe --user-data-dir=<workspace>\.tmp\<name>\userdata --remote-debugging-port=9341`。不同 `--user-data-dir` 可与用户正在运行的 Obsidian 并存（单实例锁按用户数据目录隔离）；日志里 `\\.\pipe\obsidian-cli-Dayiy` 的 EADDRINUSE 只是 CLI 监听失败，可忽略。**不要复制 Obsidian 目录或编译自定义启动器**（会被系统拦截或无法启动）。
- 绝不使用真实仓库/真实 `%APPDATA%\Obsidian`；用 Node（`C:\Program Files\nodejs\node.exe`，内置 fetch/WebSocket）通过 CDP 驱动：连接 `http://127.0.0.1:9341/json/list` 中 `url` 以 `app://obsidian.md` 开头的 page；首次打开会弹「你是否信任这个仓库的作者？」，先用 `Runtime.evaluate` 点击文本含「信任仓库作者并启用插件」的按钮，等待重载后确认 `app.plugins.plugins["record-my-learning"]` 存在。
- 打开回顾：`app.commands.executeCommandById("record-my-learning:open-review-view")`；`Runtime.evaluate` 读取 DOM/属性/调用插件；`Input.dispatchMouseEvent` 派发真实 `mouseMoved` 触发悬浮；`Page.captureScreenshot` 截图。
- 悬浮测试要点：先 `el.scrollIntoView({block:"center", inline:"center", behavior:"instant"})` 并等位置稳定（用 `document.elementFromPoint` 确认命中目标或其子元素，必要时重试）；Obsidian 全局对 `[aria-label]` 显示圆角 `.tooltip`，**默认延迟约 1000ms**（`fd=1e3`），mousemove 后至少等 1.3s 再断言；原生 `title` 由浏览器绘制、不进入 DOM，需直接检查 `getAttribute("title")` 是否为 null。断言 `.tooltip` 数量/文本/位置。
- 测完用 `/json/version` 的 `webSocketDebuggerUrl` 发送 `Browser.close` 关闭隔离实例（确认用户原 Obsidian 进程仍在、调试端口关闭），删除整个 `.tmp/<name>`（vault/userdata/脚本/截图）；若使用本地 mock AI，测试后一并关闭并删除。
- AI 用本地 `127.0.0.1:18080` mock `/v1/chat/completions`，通过插件 `data.json` 指向它；密钥不写文档与仓库。

## 测试环境坑（v1.3.0/v1.3.1/v1.4.0 实测）
- **2026-12-30**：真实 Obsidian 自测的两个关键点——启动必须 `danger-full-access` 摆脱 Low 完整性（否则 Electron FATAL `platform_channel.cc` 拒绝访问；复制 Obsidian 可执行文件/编译启动器也被系统拦截）；悬浮断言要等 Obsidian 圆角提示约 **1000ms** 延迟，且 `title` 属性位于 DOM 但原生方框提示不进入 DOM，需用属性断言校验无重复提示。
- Vitest 的 `obsidian` stub（`tests/obsidian-stub.ts`）只导出 `moment`；`ItemView`/`Plugin`/Modal 等 UI 文件不直接进单测导入链，可测规则放 `src/core/` 或 `src/ui/*model*.ts` 等纯模块。v1.4.0 自动测试为 **14 个测试文件、302 个用例**，`tsc --noEmit` 0 错误；含纯模块 `monthly-note.ts`（38 用例）。
- 当前受限沙箱中 Vitest 默认 forks 会 `spawn EPERM`，需 `<NODE> node_modules/vitest/vitest.mjs run --pool=threads`；Node 用绝对路径 `C:/Users/Dayiy/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/node/bin/node.exe`（实测 v24.22.3）。
- 同一沙箱中 esbuild 的 JS API（`node esbuild.config.mjs production`）也会因 spawn 子进程 `spawn EPERM` 失败；可运行同版本 `node_modules/@esbuild/win32-x64/esbuild.exe` CLI 并按配置文件同一参数直接构建（详见 `memory/release-checklist.md`），避免旧 `dist/main.js` 被打包。v1.4.0 实测产出 `dist/main.js` **285,419 字节**（normalize 后 CRLF、52 个 CRLF 换行、无 BOM），`release/record-my-learning-1.4.0.zip` **12 个条目、420,539 字节**，SHA256SUMS.txt 四项重算匹配。esbuild 会把中文压缩为 `\uXXXX`，bundle 关键词检查用 ASCII 命令/视图 id（如 `open-review-view`、`record-my-learning-panel`），并确认 `merge-current-record-file` 不在 bundle 中（内部旧 `mergeCurrentRecordFile` 字符串仍存在，属预期）；`v1.4.0` 仅在 banner 出现 1 次，不含 `v1.3.1`/`v1.3.0`。

## 环境坑
- 反复新建 tab/toggle preview 可能把该实例的 workspace/阅读视图状态弄乱，表现为 `.markdown-preview-view` 为空；删除临时 vault 的 `.obsidian/workspace.json` 重启即可恢复，非插件内容问题。
- 首次信任仓库需点“信任仓库作者并启用插件”，页面会重载；之后等 `app` 就绪再操作。
- 用 `editor.setValue` 前先确认 `activeLeaf.view.getMode()==="source"` 且 active 文件正确，避免误写到别的笔记。

## 来源
2026-12-25 v1.0–v1.2 隔离冒烟实测；2026-12-25 v1.3.0 发布整理；2026-12-25 v1.3.1 真实使用热修发布整理；2026-12-25 v1.4.0 固定月度记录改造发布整理；2026-12-30 回顾视图悬浮提示自建隔离测试仓库实机自测 34/34 与自测规则。
