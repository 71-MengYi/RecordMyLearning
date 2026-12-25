---
title: 隔离 Obsidian 实测与 mock AI 经验
when: 当需要真实 Obsidian 验证插件、调试阅读视图或模拟 AI 时
tags: [测试, Obsidian, 环境坑]
updated: 2026-12-25
source: 2026-12-25 v1.0–v1.2 隔离 Obsidian 1.15.0 冒烟实测；v1.3.1 真实使用热修发布整理
---

## 状态
- **v1.3.1 尚未完成真实 Obsidian 1.15 实机复验（待用户覆盖 1.3.0 后复测）**：记录面板、回顾视图、阅读增强、设置页/首次引导、外部设置重载、状态栏键盘操作均未完成 v1.3.x 实机冒烟；以下隔离方法与环境坑来自 v1.0–v1.2 实测，不代表 v1.3.1 已验证。
- **v1.3.0 真实使用反馈（2026-12-25，用户真实 Obsidian 1.15）→ 已作为 v1.3.1 热修发布**：用户报告回顾视图始终报“暂时无法读取记录”、设置页显示不全/缺项、以及“实际已打开设置却提示无法自动打开设置页”。修复已构建 `dist/main.js`（288,832 字节）并打包 `release/record-my-learning-1.3.1.zip`（12 个条目）；**修复版仅经临时 Chromium DOM harness（mock API）复测，完整真实 Obsidian 实机复验仍待用户完成，真实双端 Sync 验收未执行**。教训与修复见下。

## v1.3.0 真实使用暴露的坑（已修，v1.3.1 发布）
- **回顾视图初次加载必报读取错误**：`initialize()`/`loadScope()` 加载完把 `this.model = null` 再 `render()`，而旧 `render()` 只在 `this.model` 已为真时才 `rebuildModel()`，结果空模型直接落到错误态并显示“暂时无法读取记录”。修复：当 `hasLoadedOnce && !loading && !loadError` 时始终在 `render()` 里从 `currentEntries` 重建模型（过滤/切换/刷新都走同一路径），并给 `buildFullBody` 加错误兜底。**纯模型单测完全测不到这个 bug**——必须实际执行 `ItemView.onOpen()` 的 DOM 渲染（可用真实 Chromium + 轻量 Obsidian mock，一次性 harness 用完清理）。v1.3.1 打包前已用该方式复测（周/月/年/全部四视图正常），但不等同真实 Obsidian 实机复验。
- **设置页缺项 + openSettings 误报的真实根因（真实 Obsidian 反馈截图确认）**：`src/settings-tab.ts` 对真实 DOM 元素调用了 `.addClass("ncl-settings-input ncl-settings-input--mono")`（模板输入框）和 `.addClass("ncl-settings-input ncl-settings-textarea")`（排除目录）。Obsidian 的 `HTMLElement.addClass(...classes)` **不会按空格拆分**，每个参数直接传给 `classList.add`，多 token 字符串会抛 `Failed to execute 'add' on 'DOMTokenList' ... contains HTML space characters`（`Setting.setClass` 才会 split）。该异常中断 `renderLocationSection` 之后的内容；且 Obsidian `Modal.open()` 先挂载并置 `isOpen=true` 再同步 `onOpen()`（→ tab.renderTab → `display()`），异常沿 `setting.open()/openTabById()` 冒到 `main.openSettings()` 的 catch，于是“设置已打开却弹无法自动打开设置页”。修复（已随 v1.3.1 发布）：两处改为 `addClass("a", "b")` 分开传参；每个分区 `safeRender` 错误隔离与诊断摘要/兜底；`openSettings()` 分开捕获并保留“modal 已打开不弹失败 Notice”的防御。**模拟 DOM 必须让 `addClass/removeClass/toggleClass` 像真实 Obsidian 一样不拆分空格**，否则会漏掉这类 bug（第一次 mock 拆分了空格，导致误判通过）。
- **Obsidian 1.15 `Setting.setHeading()` 的真实类名是 `.setting-item-heading`**（不是旧代码/模拟里的 `.set-heading`）。样式写成 `.setting-item:is(.set-heading, .setting-item-heading)`（根 `styles.css` 与 `src/ui/styles/settings.css` 同步）；真实 Obsidian 1.15 的 `Setting`/组件方法可从 `C:\Program Files\Obsidian\resources\obsidian.asar` 只读核对（如 Modal.open、Setting、PluginSettingTab）。**DOM 类操作规则**：真实 Obsidian 的 `el.addClass(...args)` / `removeClass` / `toggleClass` 每个参数必须是单个 class token，多个 class 要么传多个参数要么用 `classList.add("a","b")`；只有 `Setting.setClass("a b")` 与 `createEl({ cls: "a b" })` 接受带空格字符串。
- **v1.3.1 验证边界**：打包前用临时真实 Chromium + 忠实 Obsidian DOM harness（`addClass` 不拆空格、mock API；一次性临时环境，已清理）复测：回顾视图周/月/年/全部四视图正常渲染、设置页 17 项/5 个分区标题无缺失且无诊断错误。它是模拟 DOM 与 mock API，**不能替代真实 Obsidian 1.15 实机复测与真实双端 Sync 验收**。

## 隔离方法
- 用 `Start-Process Obsidian.exe -ArgumentList "--user-data-dir=<workspace>/.tmp/smoke/userdata","--remote-debugging-port=9333"` 启动独立实例；`obsidian.json` 指向 `.tmp/smoke/vault`。
- 绝不使用真实仓库/真实 `%APPDATA%\Obsidian`；测完 `Browser.close`、关闭 mock 服务并删除 `.tmp`。
- 可用 Node CDP（WebSocket）驱动：`Runtime.evaluate` 调 `app.plugins.plugins["record-my-learning"]`，必要时临时覆写 `service.now` 控制提交时间，验证完不用还原（临时仓库）。
- AI 用本地 `127.0.0.1:18080` mock `/v1/chat/completions`，通过插件 `data.json` 指向它；密钥不写文档与仓库。

## 测试环境坑（v1.3.0/v1.3.1 实测）
- Vitest 的 `obsidian` stub（`tests/obsidian-stub.ts`）只导出 `moment`；`ItemView`/`Plugin`/Modal 等 UI 文件不直接进单测导入链，可测规则放 `src/core/` 或 `src/ui/*model*.ts` 等纯模块。v1.3.1 自动测试仍为 13 个测试文件、257 个用例（热修未新增用例），`tsc --noEmit` 0 错误。
- 当前受限沙箱中 Vitest 默认 forks 会 `spawn EPERM`，需 `<NODE> node_modules/vitest/vitest.mjs run --pool=threads`；Node 用绝对路径 `C:/Users/Dayiy/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/node/bin/node.exe`（实测 v24.22.3）。
- 同一沙箱中 esbuild 的 JS API（`node esbuild.config.mjs production`）也会因 spawn 子进程 `spawn EPERM` 失败；可运行同版本 `node_modules/@esbuild/win32-x64/esbuild.exe` CLI 并按配置文件同一参数直接构建（详见 `memory/release-checklist.md`），避免旧 `dist/main.js` 被打包。v1.3.1 实测产出 `dist/main.js` 288,832 字节（normalize 后 CRLF），`release/record-my-learning-1.3.1.zip` 12 个条目、SHA256SUMS.txt 四项重算匹配。

## 环境坑
- 反复新建 tab/toggle preview 可能把该实例的 workspace/阅读视图状态弄乱，表现为 `.markdown-preview-view` 为空；删除临时 vault 的 `.obsidian/workspace.json` 重启即可恢复，非插件内容问题。
- 首次信任仓库需点“信任仓库作者并启用插件”，页面会重载；之后等 `app` 就绪再操作。
- 用 `editor.setValue` 前先确认 `activeLeaf.view.getMode()==="source"` 且 active 文件正确，避免误写到别的笔记。

## 来源
2026-12-25 v1.0–v1.2 隔离冒烟实测；2026-12-25 v1.3.0 发布整理；2026-12-25 v1.3.1 真实使用热修发布整理。
