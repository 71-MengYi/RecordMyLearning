# 更新日志

Record My Learning 的版本变更记录。格式参考 Keep a Changelog，版本号遵循 [Semantic Versioning](https://semver.org/lang/zh-CN/)；仓库地址 <https://github.com/71-MengYi/RecordMyLearning>。安装包见各版本 GitHub Release 附件 `release/record-my-learning-X.Y.Z.zip`。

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
